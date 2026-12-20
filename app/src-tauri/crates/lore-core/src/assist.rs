//! The "Ask the archive" host: runs one Claude Code CLI process per chat turn, locked down to
//! the archive's own read-only MCP tools, and turns its stream-json output into a small event
//! vocabulary for the interface.
//!
//! Standard library only, so both hosts (the Tauri app and the dev bridge) share it.

use crate::mcp;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::collections::{HashMap, HashSet};
use std::io::{BufRead, BufReader, Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, mpsc};
use std::time::{Duration, Instant};

/// The archivist's instructions, kept in `app/src-tauri/resources/assistant/persona.md`.
pub const PERSONA: &str = include_str!("../../../resources/assistant/persona.md");

/// A turn that runs longer than this is stopped.
const TURN_TIMEOUT: Duration = Duration::from_secs(6 * 60);
/// Longest reader message accepted.
const MAX_MESSAGE: usize = 8000;
/// Most tool round trips in one turn.
const MAX_TURNS: &str = "16";

const MODELS: &[&str] = &["sonnet", "opus", "haiku", "fable"];

// ---------------------------------------------------------------------------------------------
// Events

/// What the interface hears during a turn.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum AssistEvent {
    /// More answer text (prose markup).
    Delta { text: String },
    /// The archivist is using a tool. `phrase` is for the reader.
    Tool { tool: String, phrase: String },
    /// Open this entry for the reader.
    Navigate { id: String, name: String },
    /// The turn finished.
    #[serde(rename_all = "camelCase")]
    Done {
        session_id: String,
        cost_usd: Option<f64>,
        input_tokens: u64,
        output_tokens: u64,
        cache_read_tokens: u64,
        cache_write_tokens: u64,
        duration_ms: u64,
    },
    /// The turn failed. `code` is one of: cli-missing, not-signed-in, usage-limit, max-turns,
    /// timeout, crashed, cancelled, bad-request, setup.
    Error { code: String, message: String },
}

impl AssistEvent {
    pub fn error(code: &str, message: impl Into<String>) -> Self {
        AssistEvent::Error { code: code.to_string(), message: message.into() }
    }
    pub fn is_terminal(&self) -> bool {
        matches!(self, AssistEvent::Done { .. } | AssistEvent::Error { .. })
    }
}

// ---------------------------------------------------------------------------------------------
// Requests

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NamedRef {
    pub id: String,
    #[serde(default)]
    pub name: Option<String>,
    #[serde(default)]
    pub kind: Option<String>,
}

/// Where the reader is when they ask.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TurnContext {
    /// "gated" or "full" ("unset" counts as gated).
    #[serde(default)]
    pub clearance: Option<String>,
    /// Releases whose spoilers the reader has declassified.
    #[serde(default)]
    pub unlocked: Vec<String>,
    /// The release whose world the reader is inside.
    #[serde(default)]
    pub world: Option<NamedRef>,
    /// The file open on screen.
    #[serde(default)]
    pub open: Option<NamedRef>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TurnRequest {
    /// The conversation's UUID; the CLI session id.
    pub session_id: String,
    /// True after the conversation's first completed turn.
    #[serde(default)]
    pub resume: bool,
    pub text: String,
    #[serde(default)]
    pub context: TurnContext,
    /// "", "sonnet", "opus", "haiku" or "fable". Empty means the reader's own default.
    #[serde(default)]
    pub model: Option<String>,
}

/// How a host runs the assistant.
#[derive(Debug, Clone)]
pub struct AssistSetup {
    /// Claude Code executable; found on PATH when None.
    pub cli: Option<PathBuf>,
    /// A folder the app owns for the config files; the CLI runs in `<state_dir>/cwd`, kept empty.
    pub state_dir: PathBuf,
    /// The program that serves the lore MCP server, and its arguments.
    pub mcp_command: PathBuf,
    pub mcp_args: Vec<String>,
}

/// Stops a running turn from another thread.
#[derive(Clone, Default)]
pub struct CancelHandle {
    cancelled: Arc<AtomicBool>,
    child: Arc<Mutex<Option<Child>>>,
}

impl CancelHandle {
    pub fn new() -> Self {
        Self::default()
    }
    pub fn cancel(&self) {
        self.cancelled.store(true, Ordering::SeqCst);
        if let Ok(mut g) = self.child.lock()
            && let Some(c) = g.as_mut()
        {
            let _ = c.kill();
        }
    }
    pub fn is_cancelled(&self) -> bool {
        self.cancelled.load(Ordering::SeqCst)
    }
}

/// True for a canonical lowercase or uppercase UUID.
pub fn is_uuid(s: &str) -> bool {
    let b = s.as_bytes();
    b.len() == 36
        && b.iter().enumerate().all(|(i, c)| match i {
            8 | 13 | 18 | 23 => *c == b'-',
            _ => c.is_ascii_hexdigit(),
        })
}

/// The first line of the message: the app's note on where the reader is.
pub fn session_note(ctx: &TurnContext) -> String {
    let full = ctx.clearance.as_deref() == Some("full");
    let mut parts = vec![if full {
        "clearance full".to_string()
    } else {
        "clearance gated".to_string()
    }];
    if !full && !ctx.unlocked.is_empty() {
        let ids: Vec<&str> = ctx.unlocked.iter().map(String::as_str).take(60).collect();
        parts.push(format!("declassified releases: {}", ids.join(", ")));
    }
    let named = |r: &NamedRef| match &r.name {
        Some(n) if !n.is_empty() => format!("[[{}|{}]]", r.id, n),
        _ => r.id.clone(),
    };
    match &ctx.world {
        Some(w) if !w.id.is_empty() => parts.push(format!("inside the world of {}", named(w))),
        _ => parts.push("not inside any one world".into()),
    }
    match &ctx.open {
        Some(o) if !o.id.is_empty() => {
            let kind = o.kind.as_deref().map(|k| format!(" ({k})")).unwrap_or_default();
            parts.push(format!("open file {}{kind}", named(o)))
        }
        _ => parts.push("no file open".into()),
    }
    format!("[Session note from the app: {}.]", parts.join("; "))
}

// ---------------------------------------------------------------------------------------------
// Finding the CLI

fn path_dirs() -> Vec<PathBuf> {
    std::env::var_os("PATH").map(|p| std::env::split_paths(&p).collect()).unwrap_or_default()
}

/// The real executable behind an npm `claude.cmd` shim.
fn exe_behind_shim(cmd: &Path) -> Option<PathBuf> {
    let dir = cmd.parent()?;
    if let Ok(text) = std::fs::read_to_string(cmd) {
        for part in text.split('"') {
            let lower = part.to_ascii_lowercase();
            if lower.ends_with("claude.exe") {
                let p = part.replace("%dp0%\\", "").replace("%dp0%", "").replace("%~dp0\\", "").replace("%~dp0", "");
                let candidate = if Path::new(&p).is_absolute() { PathBuf::from(p) } else { dir.join(p) };
                if candidate.is_file() {
                    return Some(candidate);
                }
            }
        }
    }
    let guess = dir.join("node_modules").join("@anthropic-ai").join("claude-code").join("bin").join("claude.exe");
    guess.is_file().then_some(guess)
}

/// Finds Claude Code: $ANIMUS_CLAUDE_CLI, `claude.exe` on PATH, the executable behind an npm
/// shim on PATH, the native installer's folder, then the shim itself as a last resort.
pub fn find_cli() -> Option<PathBuf> {
    if let Some(p) = std::env::var_os("ANIMUS_CLAUDE_CLI").map(PathBuf::from).filter(|p| p.is_file()) {
        return Some(p);
    }
    let dirs = path_dirs();
    let exe_name = if cfg!(windows) { "claude.exe" } else { "claude" };
    for d in &dirs {
        let p = d.join(exe_name);
        if p.is_file() {
            return Some(p);
        }
    }
    if cfg!(windows) {
        for d in &dirs {
            let shim = d.join("claude.cmd");
            if shim.is_file()
                && let Some(exe) = exe_behind_shim(&shim)
            {
                return Some(exe);
            }
        }
    }
    let mut known = Vec::new();
    if let Some(home) = std::env::var_os("USERPROFILE").or_else(|| std::env::var_os("HOME")) {
        known.push(PathBuf::from(&home).join(".local").join("bin").join(exe_name));
        known.push(PathBuf::from(&home).join(".claude").join("local").join(exe_name));
    }
    if let Some(appdata) = std::env::var_os("APPDATA") {
        known.push(
            PathBuf::from(appdata)
                .join("npm")
                .join("node_modules")
                .join("@anthropic-ai")
                .join("claude-code")
                .join("bin")
                .join(exe_name),
        );
    }
    if let Some(p) = known.into_iter().find(|p| p.is_file()) {
        return Some(p);
    }
    if cfg!(windows) {
        // Rust escapes arguments for .cmd files itself; ours are fixed flags and paths.
        for d in &dirs {
            let shim = d.join("claude.cmd");
            if shim.is_file() {
                return Some(shim);
            }
        }
    }
    None
}

// ---------------------------------------------------------------------------------------------
// The command line

/// Every tool the archivist may use, as the CLI names them.
pub fn allowed_tools() -> Vec<String> {
    mcp::TOOL_NAMES.iter().map(|t| format!("mcp__{}__{t}", mcp::SERVER_NAME)).collect()
}

/// The CLI arguments for one turn. The reader's message goes on stdin, never here.
pub fn cli_args(session_id: &str, resume: bool, model: Option<&str>, mcp_config: &Path, persona: &Path) -> Vec<String> {
    let mut a: Vec<String> = [
        "-p",
        "--output-format",
        "stream-json",
        "--verbose",
        "--include-partial-messages",
        // Nothing but the archive: no built-in tools, no other MCP servers, no user, project or
        // local settings (so no hooks or plugins), nothing that can ask for permission.
        "--restricted",
        "--tools",
        "",
        "--strict-mcp-config",
        "--mcp-config",
    ]
    .iter()
    .map(|s| s.to_string())
    .collect();
    a.push(mcp_config.display().to_string());
    a.push("--allowedTools".into());
    a.push(allowed_tools().join(","));
    for s in ["--permission-mode", "dontAsk", "--permission-prompts", "none", "--disable-slash-commands", "--max-turns", MAX_TURNS, "--system-prompt-file"] {
        a.push(s.into());
    }
    a.push(persona.display().to_string());
    if resume {
        a.push("--resume".into());
    } else {
        a.push("--session-id".into());
    }
    a.push(session_id.into());
    if let Some(m) = model.filter(|m| MODELS.contains(m)) {
        a.push("--model".into());
        a.push(m.into());
    }
    a
}

/// Environment the child must not inherit: an API key (the reader's subscription login is
/// used instead) and the variables a parent Claude Code session sets for its own children.
fn scrub_env(cmd: &mut Command) {
    for (k, _) in std::env::vars_os() {
        let Some(k) = k.to_str() else { continue };
        let upper = k.to_ascii_uppercase();
        let host_session = (upper.starts_with("CLAUDE_CODE_") || upper.starts_with("CLAUDE_AGENT_SDK"))
            && !matches!(
                upper.as_str(),
                "CLAUDE_CODE_USE_BEDROCK" | "CLAUDE_CODE_USE_VERTEX" | "CLAUDE_CODE_USE_FOUNDRY" | "CLAUDE_CODE_GIT_BASH_PATH" | "CLAUDE_CODE_OAUTH_TOKEN"
            );
        if host_session
            || matches!(upper.as_str(), "ANTHROPIC_API_KEY" | "ANTHROPIC_AUTH_TOKEN" | "CLAUDECODE" | "CLAUDE_PID" | "CLAUDE_EFFORT" | "AI_AGENT")
        {
            cmd.env_remove(k);
        }
    }
    // No CLAUDE.md files and no auto-memory: the archivist knows only the persona and the archive.
    cmd.env("CLAUDE_CODE_DISABLE_CLAUDE_MDS", "1");
    cmd.env("CLAUDE_CODE_DISABLE_AUTO_MEMORY", "1");
}

fn write_if_changed(path: &Path, contents: &str) -> std::io::Result<()> {
    if std::fs::read_to_string(path).ok().as_deref() != Some(contents) {
        std::fs::write(path, contents)?;
    }
    Ok(())
}

/// Writes the MCP config and persona into the state folder and makes the empty working folder.
/// Returns (mcp config, persona, working folder).
fn prepare(setup: &AssistSetup) -> std::io::Result<(PathBuf, PathBuf, PathBuf)> {
    let cwd = setup.state_dir.join("cwd");
    std::fs::create_dir_all(&cwd)?;
    let config = json!({
        "mcpServers": {
            mcp::SERVER_NAME: {
                "type": "stdio",
                "command": setup.mcp_command.display().to_string(),
                "args": setup.mcp_args,
                "env": {}
            }
        }
    });
    let config_path = setup.state_dir.join("mcp.json");
    write_if_changed(&config_path, &serde_json::to_string_pretty(&config).unwrap_or_default())?;
    let persona_path = setup.state_dir.join("persona.md");
    write_if_changed(&persona_path, PERSONA)?;
    Ok((config_path, persona_path, cwd))
}

// ---------------------------------------------------------------------------------------------
// Stream parsing

/// Short tool name: `mcp__lore__search_lore` -> `search_lore`.
fn short_tool(name: &str) -> &str {
    name.rsplit("__").next().unwrap_or(name)
}

fn s<'a>(v: &'a Value, key: &str) -> &'a str {
    v.get(key).and_then(Value::as_str).unwrap_or("")
}

/// The reader-facing phrase for a tool call.
pub fn tool_phrase(tool: &str, input: &Value) -> String {
    match tool {
        "search_lore" => {
            let q = s(input, "query");
            match input.get("release").and_then(Value::as_str) {
                Some(r) if !r.is_empty() => format!("Searching {r} for \u{201c}{q}\u{201d}"),
                _ => format!("Searching the archive for \u{201c}{q}\u{201d}"),
            }
        }
        "get_entry" => format!("Pulling file {}", s(input, "id")),
        "list_releases" => {
            let kinds: Vec<&str> = input.get("kinds").and_then(Value::as_array).into_iter().flatten().filter_map(Value::as_str).collect();
            if kinds == ["game"] {
                "Comparing every game".into()
            } else {
                "Comparing the releases".into()
            }
        }
        "get_release" => format!("Opening the world of {}", s(input, "id")),
        "get_story" => match input.get("section").and_then(Value::as_str).filter(|x| !x.is_empty()) {
            Some(sec) => format!("Reading memory {sec} of {}", s(input, "chapter_id")),
            None => format!("Reading memory log {}", s(input, "chapter_id")),
        },
        "find_connection" => format!("Tracing links from {} to {}", s(input, "from"), s(input, "to")),
        "show_entry" => format!("Opening {} for you", s(input, "id")),
        other => format!("Using {other}"),
    }
}

/// What the `result` event said.
#[derive(Debug, Clone, Default)]
pub struct TurnResult {
    pub subtype: String,
    pub is_error: bool,
    pub text: String,
    pub session_id: String,
    pub cost_usd: Option<f64>,
    pub input_tokens: u64,
    pub output_tokens: u64,
    pub cache_read_tokens: u64,
    pub cache_write_tokens: u64,
    pub duration_ms: u64,
}

/// Turns stream-json lines into [`AssistEvent`]s. Feed it every stdout line, then call
/// [`StreamParser::finish`].
#[derive(Debug, Default)]
pub struct StreamParser {
    /// tool_use id -> short tool name
    tools: HashMap<String, String>,
    /// tool_use ids already announced
    announced: HashSet<String>,
    /// message ids whose text arrived as deltas
    streamed: HashSet<String>,
    current_message: Option<String>,
    text_emitted: bool,
    pending_break: bool,
    api_error: Option<(String, String)>,
    /// Tools the CLI said it loaded (from the init event).
    pub init_tools: Option<Vec<String>>,
    pub init_mcp_servers: Option<Vec<String>>,
    pub session_id: Option<String>,
    pub result: Option<TurnResult>,
}

impl StreamParser {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn text_emitted(&self) -> bool {
        self.text_emitted
    }

    fn text(&mut self, text: &str, out: &mut Vec<AssistEvent>) {
        if text.is_empty() {
            return;
        }
        let mut t = String::new();
        if self.pending_break {
            t.push_str("\n\n");
            self.pending_break = false;
        }
        t.push_str(text);
        self.text_emitted = true;
        out.push(AssistEvent::Delta { text: t });
    }

    fn announce(&mut self, id: &str, name: &str, input: &Value, out: &mut Vec<AssistEvent>) {
        let tool = short_tool(name).to_string();
        self.tools.insert(id.to_string(), tool.clone());
        if self.announced.insert(id.to_string()) {
            out.push(AssistEvent::Tool { phrase: tool_phrase(&tool, input), tool });
        }
    }

    /// One line of the CLI's stdout.
    pub fn feed(&mut self, line: &str) -> Vec<AssistEvent> {
        let mut out = Vec::new();
        let Ok(v) = serde_json::from_str::<Value>(line.trim()) else { return out };
        if let Some(sid) = v.get("session_id").and_then(Value::as_str) {
            self.session_id = Some(sid.to_string());
        }
        match s(&v, "type") {
            "system" if s(&v, "subtype") == "init" => {
                self.init_tools = v.get("tools").and_then(Value::as_array).map(|a| a.iter().filter_map(Value::as_str).map(str::to_string).collect());
                self.init_mcp_servers = v
                    .get("mcp_servers")
                    .and_then(Value::as_array)
                    .map(|a| a.iter().map(|m| format!("{}:{}", s(m, "name"), s(m, "status"))).collect());
            }
            "stream_event" => {
                let ev = v.get("event").cloned().unwrap_or(Value::Null);
                match s(&ev, "type") {
                    "message_start" => {
                        self.current_message = ev.pointer("/message/id").and_then(Value::as_str).map(str::to_string);
                    }
                    "content_block_start" => {
                        if ev.pointer("/content_block/type").and_then(Value::as_str) == Some("text") && self.text_emitted {
                            self.pending_break = true;
                        }
                    }
                    "content_block_delta" if ev.pointer("/delta/type").and_then(Value::as_str) == Some("text_delta") => {
                        let t = ev.pointer("/delta/text").and_then(Value::as_str).unwrap_or("").to_string();
                        if let Some(m) = &self.current_message {
                            self.streamed.insert(m.clone());
                        }
                        self.text(&t, &mut out);
                    }
                    _ => {}
                }
            }
            "assistant" => {
                let msg = v.get("message").cloned().unwrap_or(Value::Null);
                let api_error = v.get("is_api_error_message").and_then(Value::as_bool).unwrap_or(false) || v.get("error").is_some_and(|e| !e.is_null());
                let mid = s(&msg, "id").to_string();
                let blocks = msg.get("content").and_then(Value::as_array).cloned().unwrap_or_default();
                if api_error {
                    let text: Vec<&str> = blocks.iter().filter(|b| s(b, "type") == "text").map(|b| s(b, "text")).collect();
                    self.api_error = Some((s(&v, "error").to_string(), text.join(" ")));
                    return out;
                }
                for b in &blocks {
                    match s(b, "type") {
                        "tool_use" => {
                            let input = b.get("input").cloned().unwrap_or(Value::Null);
                            self.announce(s(b, "id"), s(b, "name"), &input, &mut out);
                        }
                        // Text that never came as deltas (partial messages off or a synthetic message).
                        "text" if !self.streamed.contains(&mid) => {
                            if self.text_emitted {
                                self.pending_break = true;
                            }
                            let t = s(b, "text").to_string();
                            self.text(&t, &mut out);
                        }
                        _ => {}
                    }
                }
            }
            "user" => {
                let blocks = v.pointer("/message/content").and_then(Value::as_array).cloned().unwrap_or_default();
                for b in blocks.iter().filter(|b| s(b, "type") == "tool_result") {
                    let Some(tool) = self.tools.get(s(b, "tool_use_id")) else { continue };
                    if tool != "show_entry" || b.get("is_error").and_then(Value::as_bool).unwrap_or(false) {
                        continue;
                    }
                    let text = match b.get("content") {
                        Some(Value::String(t)) => t.clone(),
                        Some(Value::Array(parts)) => parts.iter().map(|p| s(p, "text")).collect::<Vec<_>>().join(""),
                        _ => String::new(),
                    };
                    if let Some((id, name)) = mcp::opened_id(&text) {
                        out.push(AssistEvent::Navigate { id, name });
                    }
                }
            }
            "result" => {
                let u = v.get("usage").cloned().unwrap_or(Value::Null);
                let n = |k: &str| u.get(k).and_then(Value::as_u64).unwrap_or(0);
                let mut text = s(&v, "result").to_string();
                if let Some(errs) = v.get("errors").and_then(Value::as_array) {
                    let e: Vec<&str> = errs.iter().filter_map(Value::as_str).collect();
                    if !e.is_empty() {
                        if !text.is_empty() {
                            text.push(' ');
                        }
                        text.push_str(&e.join(" "));
                    }
                }
                self.result = Some(TurnResult {
                    subtype: s(&v, "subtype").to_string(),
                    is_error: v.get("is_error").and_then(Value::as_bool).unwrap_or(false),
                    text,
                    session_id: s(&v, "session_id").to_string(),
                    cost_usd: v.get("total_cost_usd").and_then(Value::as_f64),
                    input_tokens: n("input_tokens"),
                    output_tokens: n("output_tokens"),
                    cache_read_tokens: n("cache_read_input_tokens"),
                    cache_write_tokens: n("cache_creation_input_tokens"),
                    duration_ms: v.get("duration_ms").and_then(Value::as_u64).unwrap_or(0),
                });
            }
            _ => {}
        }
        out
    }

    /// The closing event, once the process has ended.
    pub fn finish(&self, exit_ok: bool, stderr: &str, cancelled: bool, timed_out: bool) -> AssistEvent {
        if cancelled {
            return AssistEvent::error("cancelled", "Stopped. Ask again whenever you like.");
        }
        if timed_out {
            return AssistEvent::error(
                "timeout",
                "The archivist took more than six minutes and was stopped. Try a narrower question.",
            );
        }
        let failure_text = || {
            let mut t = String::new();
            if let Some((kind, text)) = &self.api_error {
                t.push_str(kind);
                t.push(' ');
                t.push_str(text);
            }
            if let Some(r) = &self.result {
                t.push(' ');
                t.push_str(&r.text);
            }
            t.push(' ');
            t.push_str(stderr);
            t
        };
        match &self.result {
            Some(r) if !r.is_error && r.subtype == "success" && self.api_error.is_none() => AssistEvent::Done {
                session_id: if r.session_id.is_empty() { self.session_id.clone().unwrap_or_default() } else { r.session_id.clone() },
                cost_usd: r.cost_usd,
                input_tokens: r.input_tokens,
                output_tokens: r.output_tokens,
                cache_read_tokens: r.cache_read_tokens,
                cache_write_tokens: r.cache_write_tokens,
                duration_ms: r.duration_ms,
            },
            Some(r) if r.subtype == "error_max_turns" => AssistEvent::error(
                "max-turns",
                "The question needed more archive lookups than one answer allows. Ask about one part of it at a time.",
            ),
            Some(_) => classify_failure(&failure_text()),
            None if self.api_error.is_some() || !exit_ok => classify_failure(&failure_text()),
            None => AssistEvent::error(
                "crashed",
                "Claude Code ended without finishing the answer. Ask again; if it keeps happening, run claude in a terminal to check it still works.",
            ),
        }
    }
}

/// Maps a failure message from the CLI to an error the reader can act on.
pub fn classify_failure(text: &str) -> AssistEvent {
    let t = text.to_ascii_lowercase();
    let has = |needles: &[&str]| needles.iter().any(|n| t.contains(n));
    if has(&["authentication_failed", "failed to authenticate", "not logged in", "/login", "please log in", "oauth", "invalid api key", "login required", "credentials"]) {
        return AssistEvent::error(
            "not-signed-in",
            "Claude Code is not signed in, or its sign-in has expired. Open a terminal, run claude, sign in with your Claude account, then ask again.",
        );
    }
    if has(&["usage limit", "limit reached", "rate_limit", "rate limit", "quota", "credit balance", "out of credits", "overloaded"]) {
        let overloaded = t.contains("overloaded");
        return AssistEvent::error(
            "usage-limit",
            if overloaded {
                "Claude is overloaded right now. Wait a minute and ask again."
            } else {
                "Your Claude usage limit has been reached. Ask again after it resets; claude in a terminal shows when."
            },
        );
    }
    let detail: String = text.split_whitespace().collect::<Vec<_>>().join(" ");
    let detail = mcp::clip(detail.trim(), 300);
    AssistEvent::error(
        "crashed",
        if detail.is_empty() {
            "Claude Code stopped with an error. Ask again; if it keeps happening, run claude in a terminal to check it still works.".to_string()
        } else {
            format!("Claude Code stopped with an error: {detail}")
        },
    )
}

// ---------------------------------------------------------------------------------------------
// Running a turn

enum Attempt {
    /// The turn ended; the terminal event has been emitted.
    Finished,
    /// --session-id was refused because the session exists, or --resume found none.
    RetryWithOtherMode,
}

/// Runs one turn and calls `emit` for every event. Always ends with a Done or Error event.
pub fn run_turn(setup: &AssistSetup, req: &TurnRequest, cancel: &CancelHandle, emit: &mut dyn FnMut(AssistEvent)) {
    if !is_uuid(&req.session_id) {
        return emit(AssistEvent::error("bad-request", "The conversation id is not a UUID. Start a new conversation."));
    }
    let text = req.text.trim();
    if text.is_empty() {
        return emit(AssistEvent::error("bad-request", "Type a question first."));
    }
    if text.chars().count() > MAX_MESSAGE {
        return emit(AssistEvent::error("bad-request", format!("That message is longer than {MAX_MESSAGE} characters. Shorten it and ask again.")));
    }
    let Some(cli) = setup.cli.clone().filter(|p| p.is_file()).or_else(find_cli) else {
        return emit(AssistEvent::error(
            "cli-missing",
            "Claude Code is not installed, or the app cannot find it. Install it (npm install -g @anthropic-ai/claude-code), run claude once in a terminal to sign in, then ask again.",
        ));
    };
    let (config, persona, cwd) = match prepare(setup) {
        Ok(p) => p,
        Err(e) => return emit(AssistEvent::error("setup", format!("The assistant's folder could not be prepared ({e}). Check that {} is writable.", setup.state_dir.display()))),
    };
    let message = format!("{}\n\n{}", session_note(&req.context), text);
    let model = req.model.as_deref().filter(|m| !m.is_empty());

    let mut resume = req.resume;
    for _ in 0..2 {
        let args = cli_args(&req.session_id, resume, model, &config, &persona);
        match attempt(&cli, &args, &cwd, &message, cancel, emit) {
            Attempt::Finished => return,
            Attempt::RetryWithOtherMode => resume = !resume,
        }
    }
    emit(AssistEvent::error("crashed", "Claude Code could not open this conversation. Start a new conversation and ask again."));
}

fn attempt(cli: &Path, args: &[String], cwd: &Path, message: &str, cancel: &CancelHandle, emit: &mut dyn FnMut(AssistEvent)) -> Attempt {
    if cancel.is_cancelled() {
        emit(AssistEvent::error("cancelled", "Stopped. Ask again whenever you like."));
        return Attempt::Finished;
    }
    let mut cmd = Command::new(cli);
    cmd.args(args).current_dir(cwd).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped());
    scrub_env(&mut cmd);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    let mut child = match cmd.spawn() {
        Ok(c) => c,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
            emit(AssistEvent::error(
                "cli-missing",
                "Claude Code is not installed, or the app cannot find it. Install it (npm install -g @anthropic-ai/claude-code), run claude once in a terminal to sign in, then ask again.",
            ));
            return Attempt::Finished;
        }
        Err(e) => {
            emit(AssistEvent::error("crashed", format!("Claude Code could not be started ({e}). Run claude in a terminal to check it works.")));
            return Attempt::Finished;
        }
    };

    let stdin = child.stdin.take();
    let stdout = child.stdout.take();
    let stderr = child.stderr.take();
    if let Ok(mut g) = cancel.child.lock() {
        *g = Some(child);
    }
    // A cancel that landed before the child was registered.
    if cancel.is_cancelled() {
        cancel.cancel();
    }

    // The message goes in on stdin, then stdin closes so the CLI starts.
    if let Some(mut stdin) = stdin {
        let msg = message.to_string();
        std::thread::spawn(move || {
            let _ = stdin.write_all(msg.as_bytes());
        });
    }
    // Drain stderr so the pipe never fills.
    let err_buf = Arc::new(Mutex::new(String::new()));
    let err_thread = stderr.map(|mut e| {
        let buf = Arc::clone(&err_buf);
        std::thread::spawn(move || {
            let mut chunk = [0u8; 4096];
            while let Ok(n) = e.read(&mut chunk) {
                if n == 0 {
                    break;
                }
                if let Ok(mut b) = buf.lock() {
                    b.push_str(&String::from_utf8_lossy(&chunk[..n]));
                    if b.len() > 16_384 {
                        let cut = b.len() - 8_192;
                        let cut = (cut..b.len()).find(|i| b.is_char_boundary(*i)).unwrap_or(0);
                        b.drain(..cut);
                    }
                }
            }
        })
    });
    // Lines arrive on a reader thread, so a stop or a timeout never waits on a pipe that a
    // grandchild process may still hold open.
    let (line_tx, line_rx) = mpsc::channel::<String>();
    if let Some(out) = stdout {
        std::thread::spawn(move || {
            for line in BufReader::new(out).lines() {
                let Ok(line) = line else { break };
                if line_tx.send(line).is_err() {
                    break;
                }
            }
        });
    }

    let started = Instant::now();
    let mut timed_out = false;
    let mut parser = StreamParser::new();
    let mut emitted_any = false;
    let mut ended = false;
    loop {
        match line_rx.recv_timeout(Duration::from_millis(150)) {
            Ok(line) => {
                for ev in parser.feed(&line) {
                    emitted_any = true;
                    emit(ev);
                }
            }
            Err(mpsc::RecvTimeoutError::Disconnected) => {
                ended = true;
                break;
            }
            Err(mpsc::RecvTimeoutError::Timeout) => {
                if cancel.is_cancelled() {
                    break;
                }
                if started.elapsed() > TURN_TIMEOUT {
                    timed_out = true;
                    break;
                }
            }
        }
    }
    let mut child = cancel.child.lock().ok().and_then(|mut g| g.take());
    if !ended && let Some(c) = child.as_mut() {
        let _ = c.kill();
    }
    let status = child.and_then(|mut c| c.wait().ok());
    if ended && let Some(t) = err_thread {
        // stderr closes with stdout once the CLI exits; wait briefly for its last words.
        let deadline = Instant::now() + Duration::from_secs(2);
        while !t.is_finished() && Instant::now() < deadline {
            std::thread::sleep(Duration::from_millis(20));
        }
    }
    let stderr_text = err_buf.lock().map(|b| b.clone()).unwrap_or_default();
    let exit_ok = status.is_some_and(|s| s.success());

    if !emitted_any && !cancel.is_cancelled() && !timed_out {
        let all = format!("{} {}", stderr_text, parser.result.as_ref().map(|r| r.text.as_str()).unwrap_or(""));
        if all.contains("is already in use") || all.contains("No conversation found") {
            return Attempt::RetryWithOtherMode;
        }
    }
    emit(parser.finish(exit_ok, &stderr_text, cancel.is_cancelled(), timed_out));
    Attempt::Finished
}

#[cfg(test)]
mod tests {
    use super::*;

    fn feed_all(lines: &[&str]) -> (StreamParser, Vec<AssistEvent>) {
        let mut p = StreamParser::new();
        let mut evs = Vec::new();
        for l in lines {
            evs.extend(p.feed(l));
        }
        (p, evs)
    }

    // Recorded from Claude Code 2.1.308 (trimmed): a signed-out run.
    const INIT: &str = r#"{"type":"system","subtype":"init","cwd":"C:\\x\\cwd","session_id":"70d5d718-195d-4e9e-bf20-2b00a4fc38ff","tools":["mcp__lore__find_connection","mcp__lore__get_entry","mcp__lore__get_release","mcp__lore__get_story","mcp__lore__list_releases","mcp__lore__search_lore","mcp__lore__show_entry"],"mcp_servers":[{"name":"lore","status":"connected","source":"dynamic"}],"model":"claude-opus-5-5","permissionMode":"dontAsk","slash_commands":[],"apiKeySource":"none","claude_code_version":"2.1.308"}"#;
    const AUTH_FAIL_ASSISTANT: &str = r#"{"type":"assistant","message":{"id":"9bd6ec49","model":"<synthetic>","role":"assistant","stop_reason":"stop_sequence","type":"message","content":[{"type":"text","text":"Failed to authenticate: OAuth session expired and could not be refreshed"}]},"parent_tool_use_id":null,"session_id":"70d5d718-195d-4e9e-bf20-2b00a4fc38ff","error":"authentication_failed","is_api_error_message":true}"#;
    const AUTH_FAIL_RESULT: &str = r#"{"duration_api_ms":0,"session_id":"70d5d718-195d-4e9e-bf20-2b00a4fc38ff","total_cost_usd":0,"usage":{"input_tokens":0,"output_tokens":0},"is_error":true,"num_turns":1,"subtype":"success","result":"Failed to authenticate: OAuth session expired and could not be refreshed","type":"result","duration_ms":216}"#;
    const NO_CONVERSATION: &str = r#"{"type":"result","subtype":"error_during_execution","is_error":true,"session_id":"0b8ad74f-26bd-44d4-9980-4bd294ace935","usage":{"input_tokens":0},"errors":["No conversation found with session ID: 0b8ad74f-26bd-44d4-9980-4bd294ace935"]}"#;

    // The documented stream-json shapes for a successful turn with one tool call.
    const OK_TURN: &[&str] = &[
        r#"{"type":"stream_event","event":{"type":"message_start","message":{"id":"msg_1"}},"session_id":"s1"}"#,
        r#"{"type":"stream_event","event":{"type":"content_block_start","index":0,"content_block":{"type":"tool_use","id":"toolu_1","name":"mcp__lore__search_lore","input":{}}},"session_id":"s1"}"#,
        r#"{"type":"stream_event","event":{"type":"content_block_delta","index":0,"delta":{"type":"input_json_delta","partial_json":"{\"query\":"}},"session_id":"s1"}"#,
        r#"{"type":"assistant","message":{"id":"msg_1","content":[{"type":"tool_use","id":"toolu_1","name":"mcp__lore__search_lore","input":{"query":"Corvin"}}]},"session_id":"s1"}"#,
        r#"{"type":"user","message":{"role":"user","content":[{"type":"tool_result","tool_use_id":"toolu_1","content":[{"type":"text","text":"1 of 1 matches"}]}]},"session_id":"s1"}"#,
        r#"{"type":"stream_event","event":{"type":"message_start","message":{"id":"msg_2"}},"session_id":"s1"}"#,
        r#"{"type":"stream_event","event":{"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}},"session_id":"s1"}"#,
        r#"{"type":"stream_event","event":{"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"[[corvin-ashgrove|Corvin]] is the son of "}},"session_id":"s1"}"#,
        r#"{"type":"stream_event","event":{"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"[[mathis-ashgrove|Mathis Ashgrove]]."}},"session_id":"s1"}"#,
        r#"{"type":"stream_event","event":{"type":"content_block_start","index":1,"content_block":{"type":"tool_use","id":"toolu_2","name":"mcp__lore__show_entry","input":{}}},"session_id":"s1"}"#,
        r#"{"type":"assistant","message":{"id":"msg_2","content":[{"type":"text","text":"[[corvin-ashgrove|Corvin]] is the son of [[mathis-ashgrove|Mathis Ashgrove]]."},{"type":"tool_use","id":"toolu_2","name":"mcp__lore__show_entry","input":{"id":"mathis-ashgrove"}}]},"session_id":"s1"}"#,
        r#"{"type":"user","message":{"role":"user","content":[{"type":"tool_result","tool_use_id":"toolu_2","content":"Opened [[mathis-ashgrove|Mathis Ashgrove]] for the reader."}]},"session_id":"s1"}"#,
        r#"{"type":"stream_event","event":{"type":"message_start","message":{"id":"msg_3"}},"session_id":"s1"}"#,
        r#"{"type":"stream_event","event":{"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}},"session_id":"s1"}"#,
        r#"{"type":"stream_event","event":{"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"I opened his file."}},"session_id":"s1"}"#,
        r#"{"type":"assistant","message":{"id":"msg_3","content":[{"type":"text","text":"I opened his file."}]},"session_id":"s1"}"#,
        r#"{"type":"result","subtype":"success","is_error":false,"result":"I opened his file.","session_id":"s1","total_cost_usd":0.0123,"duration_ms":4200,"usage":{"input_tokens":12,"output_tokens":80,"cache_read_input_tokens":9000,"cache_creation_input_tokens":3000}}"#,
    ];

    #[test]
    fn successful_turn_streams_text_tools_and_navigation() {
        let (p, evs) = feed_all(OK_TURN);
        assert_eq!(
            evs,
            vec![
                AssistEvent::Tool { tool: "search_lore".into(), phrase: "Searching the archive for \u{201c}Corvin\u{201d}".into() },
                AssistEvent::Delta { text: "[[corvin-ashgrove|Corvin]] is the son of ".into() },
                AssistEvent::Delta { text: "[[mathis-ashgrove|Mathis Ashgrove]].".into() },
                AssistEvent::Tool { tool: "show_entry".into(), phrase: "Opening mathis-ashgrove for you".into() },
                AssistEvent::Navigate { id: "mathis-ashgrove".into(), name: "Mathis Ashgrove".into() },
                AssistEvent::Delta { text: "\n\nI opened his file.".into() },
            ]
        );
        match p.finish(true, "", false, false) {
            AssistEvent::Done { session_id, cost_usd, output_tokens, cache_read_tokens, .. } => {
                assert_eq!(session_id, "s1");
                assert_eq!(cost_usd, Some(0.0123));
                assert_eq!(output_tokens, 80);
                assert_eq!(cache_read_tokens, 9000);
            }
            other => panic!("expected done, got {other:?}"),
        }
    }

    #[test]
    fn text_without_deltas_is_still_shown() {
        let (_, evs) = feed_all(&[r#"{"type":"assistant","message":{"id":"m9","content":[{"type":"text","text":"Hello."}]}}"#]);
        assert_eq!(evs, vec![AssistEvent::Delta { text: "Hello.".into() }]);
    }

    #[test]
    fn recorded_init_lists_only_the_lore_tools() {
        let (p, evs) = feed_all(&[INIT]);
        assert!(evs.is_empty());
        let mut tools = p.init_tools.unwrap();
        tools.sort();
        let mut want = allowed_tools();
        want.sort();
        assert_eq!(tools, want);
        assert_eq!(p.init_mcp_servers.unwrap(), vec!["lore:connected".to_string()]);
    }

    #[test]
    fn recorded_signed_out_run_maps_to_not_signed_in() {
        let (p, evs) = feed_all(&[INIT, AUTH_FAIL_ASSISTANT, AUTH_FAIL_RESULT]);
        assert!(evs.is_empty(), "the CLI's error text must not appear as an answer: {evs:?}");
        match p.finish(false, "", false, false) {
            AssistEvent::Error { code, message } => {
                assert_eq!(code, "not-signed-in");
                assert!(message.contains("run claude"));
            }
            other => panic!("{other:?}"),
        }
    }

    #[test]
    fn other_failures() {
        let (p, _) = feed_all(&[NO_CONVERSATION]);
        assert!(matches!(p.finish(false, "", false, false), AssistEvent::Error { ref code, .. } if code == "crashed"));
        let p = StreamParser::new();
        assert!(matches!(p.finish(false, "", true, false), AssistEvent::Error { ref code, .. } if code == "cancelled"));
        assert!(matches!(p.finish(false, "", false, true), AssistEvent::Error { ref code, .. } if code == "timeout"));
        assert!(matches!(p.finish(false, "boom", false, false), AssistEvent::Error { ref code, .. } if code == "crashed"));
        assert!(matches!(classify_failure("Claude usage limit reached. Your limit resets at 5pm"), AssistEvent::Error { ref code, .. } if code == "usage-limit"));
        let (p, _) = feed_all(&[r#"{"type":"result","subtype":"error_max_turns","is_error":true,"session_id":"s"}"#]);
        assert!(matches!(p.finish(true, "", false, false), AssistEvent::Error { ref code, .. } if code == "max-turns"));
        // Garbage lines are skipped.
        let mut p = StreamParser::new();
        assert!(p.feed("not json").is_empty());
    }

    #[test]
    fn command_line_is_locked_down() {
        let a = cli_args("70d5d718-195d-4e9e-bf20-2b00a4fc38ff", false, Some("opus"), Path::new("C:/s/mcp.json"), Path::new("C:/s/persona.md"));
        let joined = a.join(" ");
        for must in ["--restricted", "--strict-mcp-config", "--permission-mode dontAsk", "--permission-prompts none", "--disable-slash-commands", "--session-id 70d5d718", "--model opus", "--system-prompt-file C:/s/persona.md"] {
            assert!(joined.contains(must), "missing {must}: {joined}");
        }
        let i = a.iter().position(|x| x == "--tools").unwrap();
        assert_eq!(a[i + 1], "");
        assert!(!joined.contains("dangerously"));
        assert!(!joined.contains("--bare"));
        let a = cli_args("70d5d718-195d-4e9e-bf20-2b00a4fc38ff", true, Some("gpt-9"), Path::new("m"), Path::new("p"));
        assert!(a.contains(&"--resume".to_string()) && !a.contains(&"--model".to_string()));
    }

    #[test]
    fn session_note_and_uuid() {
        assert!(is_uuid("70d5d718-195d-4e9e-bf20-2b00a4fc38ff"));
        assert!(!is_uuid("70d5d718-195d-4e9e-bf20-2b00a4fc38f"));
        assert!(!is_uuid("70d5d718x195d-4e9e-bf20-2b00a4fc38ff"));
        let ctx = TurnContext {
            clearance: Some("gated".into()),
            unlocked: vec!["shadows-of-velmire".into()],
            world: Some(NamedRef { id: "shadows-of-velmire".into(), name: Some("Shadows of Velmire".into()), kind: None }),
            open: Some(NamedRef { id: "corvin-ashgrove".into(), name: Some("Corvin Ashgrove".into()), kind: Some("character".into()) }),
        };
        let n = session_note(&ctx);
        assert!(n.contains("clearance gated"));
        assert!(n.contains("declassified releases: shadows-of-velmire"));
        assert!(n.contains("inside the world of [[shadows-of-velmire|Shadows of Velmire]]"));
        assert!(n.contains("open file [[corvin-ashgrove|Corvin Ashgrove]] (character)"));
        assert!(session_note(&TurnContext::default()).contains("no file open"));
    }

    #[test]
    fn shim_parsing_finds_the_exe() {
        let dir = std::env::temp_dir().join(format!("animus-shim-test-{}", std::process::id()));
        let bin = dir.join("node_modules").join("@anthropic-ai").join("claude-code").join("bin");
        std::fs::create_dir_all(&bin).unwrap();
        std::fs::write(bin.join("claude.exe"), b"").unwrap();
        let shim = dir.join("claude.cmd");
        std::fs::write(&shim, "@ECHO off\r\n\"%dp0%\\node_modules\\@anthropic-ai\\claude-code\\bin\\claude.exe\"   %*\r\n").unwrap();
        assert_eq!(exe_behind_shim(&shim), Some(bin.join("claude.exe")));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn bad_requests_fail_before_spawning() {
        let setup = AssistSetup { cli: None, state_dir: std::env::temp_dir(), mcp_command: "x".into(), mcp_args: vec![] };
        let mut got = Vec::new();
        let req = TurnRequest { session_id: "nope".into(), resume: false, text: "hi".into(), context: TurnContext::default(), model: None };
        run_turn(&setup, &req, &CancelHandle::new(), &mut |e| got.push(e));
        assert!(matches!(&got[..], [AssistEvent::Error { code, .. }] if code == "bad-request"));
    }
}
