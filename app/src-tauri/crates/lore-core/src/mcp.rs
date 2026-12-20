//! The archive's MCP server: a newline-delimited JSON-RPC 2.0 server on stdio that gives the
//! in-app assistant (a Claude Code process) read-only tools over the lore database.
//!
//! It shares [`dispatch`](crate::dispatch) with the interface, so the assistant sees exactly
//! what the reader sees. Started as `<app exe> --lore-mcp --db <lore.db>`.

use crate::common::resolve_refs_in;
use crate::{Core, CoreError, CoreResult, LoreDb, UserDb, dispatch};
use serde_json::{Map, Value, json};
use std::io::{BufRead, Write};
use std::path::Path;

/// The server's name in the CLI's MCP config. Tools appear to the model as `mcp__lore__<tool>`.
pub const SERVER_NAME: &str = "lore";
/// The argument that turns the app's own executable into this server.
pub const MCP_FLAG: &str = "--lore-mcp";

const PROTOCOL_VERSIONS: &[&str] = &["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];

/// Every tool, in the order the model sees them.
pub const TOOL_NAMES: &[&str] =
    &["search_lore", "get_entry", "list_releases", "get_release", "get_story", "find_connection", "show_entry"];

/// Long text fields are cut to this many characters in tool results.
const CLIP_FIELD: usize = 700;
const CLIP_SECTION: usize = 1600;

// ---------------------------------------------------------------------------------------------
// Entry points

/// Runs the server for `--lore-mcp [--db <path>]` arguments (the program name and the flag
/// itself may be included). Returns the process exit code.
pub fn run_from_args(args: &[String], default_db: Option<&Path>) -> i32 {
    let mut db: Option<std::path::PathBuf> = None;
    let mut it = args.iter();
    while let Some(a) = it.next() {
        if a == "--db" {
            db = it.next().map(Into::into);
        }
    }
    let db = db.or_else(|| default_db.map(Path::to_path_buf));
    let lore = match db {
        Some(p) => LoreDb::open(&p).map_err(|e| e.to_string()),
        None => Err("no lore database given (use --db <path>)".to_string()),
    };
    let core = Core::from_parts(lore, Err::<UserDb, _>("the assistant tools do not read reader state".into()));
    let stdin = std::io::stdin();
    let stdout = std::io::stdout();
    match serve(&core, stdin.lock(), stdout.lock()) {
        Ok(()) => 0,
        Err(e) => {
            eprintln!("lore mcp: {e}");
            1
        }
    }
}

/// True when the process was started as the MCP server.
pub fn requested(args: &[String]) -> bool {
    args.iter().any(|a| a == MCP_FLAG)
}

/// Reads JSON-RPC messages, one per line, until end of input.
pub fn serve(core: &Core, input: impl BufRead, mut output: impl Write) -> std::io::Result<()> {
    for line in input.lines() {
        let line = line?;
        let line = line.trim();
        if line.is_empty() {
            continue;
        }
        let reply = match serde_json::from_str::<Value>(line) {
            Ok(msg) => handle_message(core, &msg),
            Err(e) => Some(rpc_error(Value::Null, -32700, &format!("parse error: {e}"))),
        };
        if let Some(reply) = reply {
            serde_json::to_writer(&mut output, &reply)?;
            output.write_all(b"\n")?;
            output.flush()?;
        }
    }
    Ok(())
}

fn rpc_error(id: Value, code: i64, message: &str) -> Value {
    json!({ "jsonrpc": "2.0", "id": id, "error": { "code": code, "message": message } })
}

fn rpc_ok(id: Value, result: Value) -> Value {
    json!({ "jsonrpc": "2.0", "id": id, "result": result })
}

/// Handles one message. Notifications (no `id`) never get a reply.
pub fn handle_message(core: &Core, msg: &Value) -> Option<Value> {
    let Some(obj) = msg.as_object() else {
        return Some(rpc_error(Value::Null, -32600, "invalid request: expected a JSON object"));
    };
    let id = obj.get("id").cloned();
    let Some(method) = obj.get("method").and_then(Value::as_str) else {
        // A response to something we never sent, or garbage: ignore responses, reject the rest.
        return match id {
            Some(id) if !obj.contains_key("result") && !obj.contains_key("error") => {
                Some(rpc_error(id, -32600, "invalid request: no method"))
            }
            _ => None,
        };
    };
    let params = obj.get("params").cloned().unwrap_or(Value::Null);
    let id = id?; // notifications/initialized, notifications/cancelled and the like

    let result = match method {
        "initialize" => {
            let asked = params.get("protocolVersion").and_then(Value::as_str).unwrap_or("");
            let version = if PROTOCOL_VERSIONS.contains(&asked) { asked } else { PROTOCOL_VERSIONS[1] };
            json!({
                "protocolVersion": version,
                "capabilities": { "tools": { "listChanged": false } },
                "serverInfo": { "name": "animus-lore", "title": "Animus Browser archive", "version": env!("CARGO_PKG_VERSION") },
                "instructions": "Read-only tools over the Animus Browser's Assassin's Creed archive. Ids in results are exact; link entries as [[id|name]]."
            })
        }
        "ping" => json!({}),
        "tools/list" => json!({ "tools": tool_defs() }),
        "tools/call" => {
            let name = params.get("name").and_then(Value::as_str).unwrap_or("");
            let args = params.get("arguments").cloned().unwrap_or(Value::Null);
            if !TOOL_NAMES.contains(&name) {
                return Some(rpc_error(id, -32602, &format!("unknown tool \"{name}\"")));
            }
            match call_tool(core, name, &args) {
                Ok(text) => json!({ "content": [{ "type": "text", "text": text }], "isError": false }),
                Err(text) => json!({ "content": [{ "type": "text", "text": text }], "isError": true }),
            }
        }
        "resources/list" => json!({ "resources": [] }),
        "prompts/list" => json!({ "prompts": [] }),
        _ => return Some(rpc_error(id, -32601, &format!("method not found: {method}"))),
    };
    Some(rpc_ok(id, result))
}

fn tool_defs() -> Value {
    let ro = json!({ "readOnlyHint": true, "openWorldHint": false });
    json!([
        {
            "name": "search_lore",
            "description": "Search the archive by name and full text. Returns matching entries (characters, locations, factions, artifacts, events, concepts, releases, fan theories, threads) and tour memories, each with its exact link markup. Use it first to find the id of anything the reader names.",
            "inputSchema": { "type": "object", "properties": {
                "query": { "type": "string", "description": "Words or a name to look for." },
                "kinds": { "type": "array", "items": { "type": "string", "enum": ["character","location","faction","artifact","event","concept","media","theory","thread"] }, "description": "Only these entry types. media = games, DLC, novels, comics, films." },
                "release": { "type": "string", "description": "Only entries from this release's world (a media id)." }
            }, "required": ["query"], "additionalProperties": false },
            "annotations": ro
        },
        {
            "name": "get_entry",
            "description": "One entry's file: summary, key facts, written sections, dated moments, relations, appearances, threads and theories, trimmed for reading. Spoiler-bearing items are marked with the release that reveals them.",
            "inputSchema": { "type": "object", "properties": {
                "id": { "type": "string", "description": "Entry id from a search result (a name also works)." }
            }, "required": ["id"], "additionalProperties": false },
            "annotations": ro
        },
        {
            "name": "list_releases",
            "description": "The releases in the archive in release order, with the facts for comparing them: kind, release date, setting, series role, modern-day story (extent, playable, lead), play (style, structure, hours, how well it stands alone, what it is known for) and reception in brief. Lists the games unless `kinds` names other kinds (DLC, novels, comics, films and so on). Use it for any 'which game should I play' question.",
            "inputSchema": { "type": "object", "properties": {
                "kinds": { "type": "array", "items": { "type": "string", "enum": ["game","dlc","novel","comic","film","short","audio","tabletop","other"] }, "description": "The kinds of release to list. Default: [\"game\"]." }
            }, "additionalProperties": false },
            "annotations": ro
        },
        {
            "name": "get_release",
            "description": "One release opened as its own world: premise, story chapters in order, protagonists and antagonists, how many characters and places it has, expansions, reception, modern-day and play facts, and notes on where it changed or left the lore.",
            "inputSchema": { "type": "object", "properties": {
                "id": { "type": "string", "description": "Media id (a title also works)." }
            }, "required": ["id"], "additionalProperties": false },
            "annotations": ro
        },
        {
            "name": "get_story",
            "description": "The tour's telling of the story. With only a chapter id: the chapter's synopsis and its memories (sections) with their briefs. With a section: that memory's full text.",
            "inputSchema": { "type": "object", "properties": {
                "chapter_id": { "type": "string", "description": "Tour chapter id, e.g. from get_release or search_lore." },
                "section": { "type": "string", "description": "Section id or its number within the chapter (1, 2, ...)." }
            }, "required": ["chapter_id"], "additionalProperties": false },
            "annotations": ro
        },
        {
            "name": "find_connection",
            "description": "The shortest chain of typed links (family, mentor, killer, member, ...) between two entries, or a note that none exists.",
            "inputSchema": { "type": "object", "properties": {
                "from": { "type": "string", "description": "Entry id (a name also works)." },
                "to": { "type": "string", "description": "Entry id (a name also works)." }
            }, "required": ["from", "to"], "additionalProperties": false },
            "annotations": ro
        },
        {
            "name": "show_entry",
            "description": "Open an entry, tour chapter or tour memory in the app for the reader. Use it when the reader asks to be taken to something.",
            "inputSchema": { "type": "object", "properties": {
                "id": { "type": "string", "description": "Entry id, tour chapter id or tour section id." }
            }, "required": ["id"], "additionalProperties": false },
            "annotations": { "readOnlyHint": true, "openWorldHint": false }
        }
    ])
}

// ---------------------------------------------------------------------------------------------
// Tools

/// Runs one tool. `Err` carries a message for the model (an "isError" result).
pub fn call_tool(core: &Core, name: &str, args: &Value) -> Result<String, String> {
    let r = match name {
        "search_lore" => search_lore(core, args),
        "get_entry" => get_entry(core, args),
        "list_releases" => list_releases(core, args),
        "get_release" => get_release(core, args),
        "get_story" => get_story(core, args),
        "find_connection" => find_connection(core, args),
        "show_entry" => show_entry(core, args),
        _ => return Err(format!("unknown tool {name}")),
    };
    r.map_err(|e| match e {
        CoreError::NotFound(m) | CoreError::BadArgs { message: m, .. } => m,
        other => format!("The archive could not answer: {other}"),
    })
}

fn arg_str<'a>(args: &'a Value, key: &str) -> Option<&'a str> {
    args.get(key).and_then(Value::as_str).map(str::trim).filter(|s| !s.is_empty())
}

fn need_str<'a>(args: &'a Value, key: &str) -> CoreResult<&'a str> {
    arg_str(args, key).ok_or_else(|| CoreError::bad("tool", format!("\"{key}\" is required")))
}

fn arg_list(args: &Value, key: &str) -> Option<Vec<String>> {
    let v: Vec<String> = args
        .get(key)?
        .as_array()?
        .iter()
        .filter_map(Value::as_str)
        .map(str::to_string)
        .collect();
    (!v.is_empty()).then_some(v)
}

/// Cuts text to `max` characters on a char boundary.
pub fn clip(s: &str, max: usize) -> String {
    if s.chars().count() <= max {
        return s.to_string();
    }
    let mut out: String = s.chars().take(max).collect();
    out.push_str(" [...]");
    out
}

/// `[[id|name]]`, the app's link markup.
fn link(id: &str, name: &str) -> String {
    format!("[[{id}|{name}]]")
}

/// Link markup for an EntityCard or Ref value; a ref with no id is just its name.
fn link_of(v: &Value) -> String {
    let name = v.get("name").and_then(Value::as_str).unwrap_or("?");
    match v.get("id").and_then(Value::as_str) {
        Some(id) => link(id, name),
        None => name.to_string(),
    }
}

/// Replaces every `{id?, name, type?}` reference inside a value with its link markup, and
/// clips long strings.
fn compact(v: Value) -> Value {
    match v {
        Value::Object(map) => {
            let is_ref = map.get("name").is_some_and(Value::is_string)
                && map.keys().all(|k| k == "id" || k == "name" || k == "type");
            if is_ref {
                return Value::String(link_of(&Value::Object(map)));
            }
            Value::Object(map.into_iter().map(|(k, v)| (k, compact(v))).collect())
        }
        Value::Array(items) => Value::Array(items.into_iter().map(compact).collect()),
        Value::String(s) => Value::String(clip(&s, CLIP_FIELD)),
        other => other,
    }
}

/// Note on an item that is a spoiler as a whole: "major, revealed in [[id|Title]]".
fn spoiler_note(item: &Value) -> Option<String> {
    let level = item.get("spoiler").and_then(Value::as_str).unwrap_or("none");
    if level == "none" {
        return None;
    }
    let media = item
        .get("spoilerMedia")
        .map(|m| match m.get("id").and_then(Value::as_str) {
            Some(id) => format!(" @{id}"),
            None => String::new(),
        })
        .or_else(|| item.get("spoilerMediaId").and_then(Value::as_str).map(|id| format!(" @{id}")))
        .unwrap_or_default();
    Some(format!("{level} spoiler{media}"))
}

fn certainty_note(item: &Value) -> Option<String> {
    match item.get("certainty").and_then(Value::as_str) {
        None | Some("canon") => None,
        Some("theory") => Some("FAN THEORY".into()),
        Some(c) => Some(c.to_string()),
    }
}

fn tags(item: &Value) -> String {
    let t: Vec<String> = [certainty_note(item), spoiler_note(item)].into_iter().flatten().collect();
    if t.is_empty() { String::new() } else { format!(" ({})", t.join("; ")) }
}

fn plain_snippet(s: &str) -> String {
    s.replace(['\u{1}', '\u{2}'], "")
}

fn entity_exists(core: &Core, id: &str) -> CoreResult<Option<(String, String)>> {
    core.lore()?.with(|c| crate::common::name_type(c, id))
}

/// Resolves an id or a name to an entity id. Names go through the name index.
fn resolve(core: &Core, wanted: &str) -> CoreResult<String> {
    if entity_exists(core, wanted)?.is_some() {
        return Ok(wanted.to_string());
    }
    let hits = dispatch(core, "suggest", json!({ "q": wanted, "limit": 5 }))?;
    let hits = hits.as_array().cloned().unwrap_or_default();
    match hits.first().and_then(|h| h.get("id")).and_then(Value::as_str) {
        Some(id) => Ok(id.to_string()),
        None => Err(CoreError::NotFound(format!(
            "No entry has the id or name \"{wanted}\". Use search_lore to find the right id."
        ))),
    }
}

fn search_lore(core: &Core, args: &Value) -> CoreResult<String> {
    let q = need_str(args, "query")?;
    let mut a = json!({ "q": q, "includeTour": true, "limit": 15 });
    if let Some(kinds) = arg_list(args, "kinds") {
        a["types"] = json!(kinds);
        a["includeTour"] = json!(false);
    }
    if let Some(release) = arg_str(args, "release") {
        a["mediaId"] = json!(resolve(core, release)?);
    }
    let r = dispatch(core, "search", a.clone())?;
    let total = r.get("total").and_then(Value::as_u64).unwrap_or(0);
    let hits = r.get("hits").and_then(Value::as_array).cloned().unwrap_or_default();

    let mut lines = Vec::new();
    for h in &hits {
        let snippet = clip(&plain_snippet(h.get("snippet").and_then(Value::as_str).unwrap_or("")), 220);
        if let Some(e) = h.get("entity") {
            let ty = e.get("subtype").or_else(|| e.get("type")).and_then(Value::as_str).unwrap_or("");
            let tagline = e.get("tagline").and_then(Value::as_str).unwrap_or("");
            let record = if e.get("status").and_then(Value::as_str) == Some("record") { ", facts only" } else { "" };
            let canon = match e.get("canon").and_then(Value::as_str) {
                Some("canon") | None => String::new(),
                Some(c) => format!(", {c}"),
            };
            lines.push(format!("- {} ({ty}{canon}{record}): {tagline}. Match: {snippet}", link_of(e)));
        } else if let Some(t) = h.get("tour") {
            let sid = t.get("sectionId").and_then(Value::as_str).unwrap_or("");
            let title = t.get("sectionTitle").and_then(Value::as_str).unwrap_or("");
            let chapter = t.get("chapterTitle").and_then(Value::as_str).unwrap_or("");
            lines.push(format!("- tour memory {} in chapter \"{chapter}\": {snippet}", link(sid, title)));
        }
    }

    // Nothing in the text index: fall back to the fuzzy name index.
    if lines.is_empty() {
        let mut s = json!({ "q": q, "limit": 8 });
        if let Some(m) = a.get("mediaId") {
            s["mediaId"] = m.clone();
        }
        let sugg = dispatch(core, "suggest", s)?;
        for e in sugg.as_array().into_iter().flatten() {
            let ty = e.get("type").and_then(Value::as_str).unwrap_or("");
            let tagline = e.get("tagline").and_then(Value::as_str).unwrap_or("");
            lines.push(format!("- {} ({ty}): {tagline}", link_of(e)));
        }
        if lines.is_empty() {
            return Ok(format!("Nothing in the archive matches \"{q}\"."));
        }
        return Ok(format!("No full-text match for \"{q}\". Closest names:\n{}", lines.join("\n")));
    }
    Ok(format!("{} of {total} matches for \"{q}\":\n{}", lines.len(), lines.join("\n")))
}

fn get_entry(core: &Core, args: &Value) -> CoreResult<String> {
    let id = resolve(core, need_str(args, "id")?)?;
    let d = dispatch(core, "entity.get", json!({ "id": id }))?;
    let get = |k: &str| d.get(k).cloned().unwrap_or(Value::Null);
    let arr = |k: &str| d.get(k).and_then(Value::as_array).cloned().unwrap_or_default();

    let mut o = Map::new();
    o.insert("link".into(), json!(link_of(&d)));
    for k in ["type", "subtype", "canon", "tagline", "eraLabel", "eraStart", "eraEnd"] {
        let v = get(k);
        if !v.is_null() {
            o.insert(k.into(), v);
        }
    }
    if d.get("status").and_then(Value::as_str) == Some("record") {
        o.insert("status".into(), json!("record: facts only, no written profile yet"));
    }
    if let Some(s) = d.get("summary").and_then(Value::as_str) {
        o.insert("summary".into(), json!(s));
    }
    let aliases = arr("aliases");
    if !aliases.is_empty() {
        o.insert("aliases".into(), Value::Array(aliases));
    }
    let facts = compact(get("facts"));
    if facts.as_object().is_some_and(|m| !m.is_empty()) {
        o.insert("facts".into(), facts);
    }

    let sections: Vec<Value> = arr("sections")
        .iter()
        .take(14)
        .map(|s| {
            let heading = s.get("heading").and_then(Value::as_str).unwrap_or("");
            let body = s.get("body").and_then(Value::as_str).unwrap_or("");
            json!(format!("{heading}{}: {}", tags(s), clip(body, CLIP_SECTION)))
        })
        .collect();
    if !sections.is_empty() {
        o.insert("sections".into(), Value::Array(sections));
    }

    let moments = arr("moments");
    if !moments.is_empty() {
        let lines: Vec<Value> = moments
            .iter()
            .take(40)
            .map(|m| {
                let label = m.get("label").and_then(Value::as_str).unwrap_or("undated");
                let text = m.get("text").and_then(Value::as_str).unwrap_or("");
                let media = m.get("media").map(|r| format!(" [{}]", link_of(r))).unwrap_or_default();
                json!(format!("{label}: {}{media}{}", clip(text, 360), tags(m)))
            })
            .collect();
        o.insert("moments".into(), Value::Array(lines));
        if moments.len() > 40 {
            o.insert("moments_not_shown".into(), json!(moments.len() - 40));
        }
    }

    let relations = arr("relations");
    if !relations.is_empty() {
        let name = d.get("name").and_then(Value::as_str).unwrap_or("this");
        let lines: Vec<Value> = relations
            .iter()
            .take(50)
            .map(|r| {
                let kind = r.get("kind").and_then(Value::as_str).unwrap_or("");
                let other = r.get("other").map(link_of).unwrap_or_default();
                let label = r.get("label").and_then(Value::as_str).map(|l| format!(" ({l})")).unwrap_or_default();
                let note = r.get("note").and_then(Value::as_str).map(|n| format!(". {}", clip(n, 200))).unwrap_or_default();
                let line = match r.get("direction").and_then(Value::as_str) {
                    Some("in") => format!("{other}{label} {kind} {name}"),
                    _ => format!("{name} {kind} {other}{label}"),
                };
                json!(format!("{line}{note}{}", tags(r)))
            })
            .collect();
        o.insert("relations".into(), Value::Array(lines));
        if relations.len() > 50 {
            o.insert("relations_not_shown".into(), json!(relations.len() - 50));
        }
    }

    let appearances: Vec<Value> = arr("appearances")
        .iter()
        .take(40)
        .map(|a| {
            let media = a.get("media").map(link_of).unwrap_or_default();
            let role = a.get("role").and_then(Value::as_str).unwrap_or("");
            let note = a.get("note").and_then(Value::as_str).map(|n| format!(": {}", clip(n, 200))).unwrap_or_default();
            json!(format!("{media} ({role}){note}"))
        })
        .collect();
    if !appearances.is_empty() {
        o.insert("appearances".into(), Value::Array(appearances));
    }

    let cast = arr("cast");
    if !cast.is_empty() {
        let lines: Vec<Value> = cast
            .iter()
            .take(40)
            .map(|c| {
                let who = c.get("entity").map(link_of).unwrap_or_default();
                let role = c.get("role").and_then(Value::as_str).unwrap_or("");
                json!(format!("{who} ({role})"))
            })
            .collect();
        o.insert("cast".into(), Value::Array(lines));
        o.insert("cast_total".into(), get("castTotal"));
    }

    for key in ["threads", "theories"] {
        let items: Vec<Value> = arr(key).iter().map(|c| json!(link_of(c))).collect();
        if !items.is_empty() {
            o.insert(if key == "theories" { "fan_theories".into() } else { key.into() }, Value::Array(items));
        }
    }

    let tour: Vec<Value> = arr("tourMentions")
        .iter()
        .take(10)
        .map(|t| {
            let sid = t.get("sectionId").and_then(Value::as_str).unwrap_or("");
            let ch = t.get("chapterTitle").and_then(Value::as_str).unwrap_or("");
            let st = t.get("sectionTitle").and_then(Value::as_str).unwrap_or("");
            json!(format!("{} (chapter \"{ch}\")", link(sid, st)))
        })
        .collect();
    if !tour.is_empty() {
        o.insert("tour_memories".into(), Value::Array(tour));
    }

    let mentioned: Vec<Value> = arr("mentionedBy").iter().take(12).map(|c| json!(link_of(c))).collect();
    if !mentioned.is_empty() {
        o.insert("mentioned_by".into(), Value::Array(mentioned));
        o.insert("mentioned_by_total".into(), get("mentionedByTotal"));
    }

    let trivia: Vec<Value> = arr("trivia")
        .iter()
        .take(10)
        .map(|t| {
            let kind = t.get("kind").and_then(Value::as_str).unwrap_or("");
            let text = t.get("text").and_then(Value::as_str).unwrap_or("");
            json!(format!("{kind}: {}{}", clip(text, 300), tags(t)))
        })
        .collect();
    if !trivia.is_empty() {
        o.insert("trivia".into(), Value::Array(trivia));
    }

    Ok(serde_json::to_string(&Value::Object(o))?)
}

/// Compact summary of a release's facts for comparison.
fn release_brief(id: &str, name: &str, subtype: Option<&str>, canon: &str, facts: &Value) -> Value {
    let f = |k: &str| facts.get(k).cloned().unwrap_or(Value::Null);
    let mut o = Map::new();
    o.insert("link".into(), json!(link(id, name)));
    if let Some(k) = subtype.or_else(|| facts.get("kind").and_then(Value::as_str)) {
        o.insert("kind".into(), json!(k));
    }
    if canon != "canon" {
        o.insert("canon".into(), json!(canon));
    }
    if let Some(r) = facts.get("released") {
        let label = r.get("label").and_then(Value::as_str).map(str::to_string).or_else(|| {
            r.get("year").and_then(Value::as_i64).map(|y| y.to_string())
        });
        if let Some(l) = label {
            o.insert("released".into(), json!(l));
        }
    }
    for k in ["series_role", "expands", "setting", "protagonists", "modern_day"] {
        let v = f(k);
        if !v.is_null() {
            o.insert(k.into(), compact(v));
        }
    }
    if let Some(play) = facts.get("play").and_then(Value::as_object) {
        let mut p = Map::new();
        for (k, v) in play {
            let v = match (k.as_str(), v) {
                ("standalone", Value::String(s)) => json!(clip(s, 260)),
                _ => compact(v.clone()),
            };
            p.insert(k.clone(), v);
        }
        o.insert("play".into(), Value::Object(p));
    }
    if let Some(rec) = facts.get("reception").and_then(Value::as_object) {
        let mut r = Map::new();
        if let Some(scores) = rec.get("scores").and_then(Value::as_array) {
            let s: Vec<String> = scores
                .iter()
                .take(3)
                .map(|s| {
                    let src = s.get("source").and_then(Value::as_str).unwrap_or("");
                    let plat = s.get("platform").and_then(Value::as_str).map(|p| format!(" {p}")).unwrap_or_default();
                    let score = match s.get("score") {
                        Some(Value::String(x)) => x.clone(),
                        Some(other) => other.to_string(),
                        None => String::new(),
                    };
                    format!("{src}{plat} {score}")
                })
                .collect();
            if !s.is_empty() {
                r.insert("scores".into(), json!(s.join("; ")));
            }
        }
        for (k, max) in [("standing", 260), ("players", 260), ("sales", 120)] {
            if let Some(Value::String(s)) = rec.get(k) {
                r.insert(k.into(), json!(clip(s, max)));
            }
        }
        if !r.is_empty() {
            o.insert("reception".into(), Value::Object(r));
        }
    }
    Value::Object(o)
}

/// The most text `list_releases` returns. Claude Code refuses a tool result past about 25,000 tokens,
/// and the archive holds over a thousand releases.
const RELEASE_LIST_BUDGET: usize = 60_000;

fn list_releases(core: &Core, args: &Value) -> CoreResult<String> {
    // With no kinds named, the games: the full list is far more than any reader's question needs.
    let kinds = arg_list(args, "kinds").or_else(|| Some(vec!["game".to_string()]));
    let lore = core.lore()?;
    let rows: Vec<(String, String, Option<String>, String, Value)> = lore.with(|c| {
        let mut st = c.prepare_cached(
            "SELECT id, name, subtype, canon, facts FROM entity WHERE type = 'media' \
             ORDER BY json_extract(facts, '$.released.year') IS NULL, json_extract(facts, '$.released.year'), \
                      json_extract(facts, '$.released.month'), json_extract(facts, '$.released.day'), sort_name",
        )?;
        let raw = st
            .query_map([], |r| {
                Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, Option<String>>(2)?, r.get::<_, String>(3)?, r.get::<_, Option<String>>(4)?))
            })?
            .collect::<Result<Vec<_>, _>>()?;
        let mut out = Vec::with_capacity(raw.len());
        for (id, name, sub, canon, facts) in raw {
            let mut f = crate::common::parse_json(facts.as_deref(), Value::Object(Default::default()));
            resolve_refs_in(c, &mut f)?;
            out.push((id, name, sub, canon, f));
        }
        Ok(out)
    })?;
    let items: Vec<Value> = rows
        .iter()
        .filter(|(_, _, sub, _, f)| match &kinds {
            None => true,
            Some(k) => {
                let kind = sub.as_deref().or_else(|| f.get("kind").and_then(Value::as_str)).unwrap_or("other");
                k.iter().any(|x| x == kind)
            }
        })
        .map(|(id, name, sub, canon, f)| release_brief(id, name, sub.as_deref(), canon, f))
        .collect();
    if items.is_empty() {
        return Ok("No releases of that kind are in the archive yet.".into());
    }
    let total = items.len();
    let mut lines = Vec::with_capacity(total);
    for it in &items {
        // A release with a written profile carries the facts a comparison needs; the rest are a name and a date.
        let written = ["modern_day", "play", "reception"].iter().any(|k| it.get(*k).is_some());
        lines.push((written, serde_json::to_string(it)?));
    }
    let mut out = format!("{total} releases, oldest first. One JSON object per line.\n");
    // When the list is too long, the written releases always stay and the bare ones give way.
    let mut written_left: usize = lines.iter().filter(|(w, _)| *w).map(|(_, l)| l.len() + 1).sum();
    let mut dropped = 0usize;
    for (written, line) in &lines {
        if *written {
            written_left -= line.len() + 1;
        } else if out.len() + line.len() + 1 + written_left > RELEASE_LIST_BUDGET {
            dropped += 1;
            continue;
        }
        out.push_str(line);
        out.push('\n');
    }
    if dropped > 0 {
        out.push_str(&format!(
            "{dropped} releases with no written profile are left out to keep this list readable. Ask for fewer kinds at a time, or use search_lore with kinds [\"media\"] to find one by name.\n"
        ));
    }
    Ok(out)
}

fn get_release(core: &Core, args: &Value) -> CoreResult<String> {
    let id = resolve(core, need_str(args, "id")?)?;
    let (_, ty) = entity_exists(core, &id)?.unwrap_or_default();
    if ty != "media" {
        return Err(CoreError::NotFound(format!(
            "{id} is a {ty}, not a release. Use get_entry for it, or search_lore with kinds [\"media\"] to find the release."
        )));
    }
    let w = dispatch(core, "media.world", json!({ "id": id }))?;
    let d = dispatch(core, "entity.get", json!({ "id": id }))?;
    let media = w.get("media").cloned().unwrap_or(Value::Null);
    let facts = d.get("facts").cloned().unwrap_or(Value::Null);
    let name = media.get("name").and_then(Value::as_str).unwrap_or(&id).to_string();
    let subtype = media.get("subtype").and_then(Value::as_str);
    let canon = media.get("canon").and_then(Value::as_str).unwrap_or("canon");

    let mut o = match release_brief(&id, &name, subtype, canon, &facts) {
        Value::Object(m) => m,
        _ => Map::new(),
    };
    if let Some(s) = media.get("summary").and_then(Value::as_str) {
        o.insert("premise".into(), json!(s));
    }
    for k in ["developer", "antagonists", "platforms"] {
        if let Some(v) = facts.get(k) {
            o.insert(k.into(), compact(v.clone()));
        }
    }
    if let Some(rec) = facts.get("reception").and_then(Value::as_object) {
        let mut r = o.get("reception").and_then(Value::as_object).cloned().unwrap_or_default();
        for k in ["critics", "players", "standing", "awards"] {
            if let Some(v) = rec.get(k) {
                r.insert(k.into(), compact(v.clone()));
            }
        }
        o.insert("reception".into(), Value::Object(r));
    }
    if let Some(notes) = facts.get("lore_notes").and_then(Value::as_array) {
        let lines: Vec<Value> = notes
            .iter()
            .map(|n| {
                let kind = n.get("kind").and_then(Value::as_str).unwrap_or("");
                let text = n.get("text").and_then(Value::as_str).unwrap_or("");
                json!(format!("{kind}: {}{}", clip(text, 400), tags(n)))
            })
            .collect();
        o.insert("lore_notes".into(), Value::Array(lines));
    }
    if let Some(p) = w.get("parent").filter(|p| !p.is_null()) {
        o.insert("expands".into(), json!(link_of(p)));
    }
    let exps: Vec<Value> = w.get("expansions").and_then(Value::as_array).into_iter().flatten().map(|e| json!(link_of(e))).collect();
    if !exps.is_empty() {
        o.insert("expansions".into(), Value::Array(exps));
    }
    let leads: Vec<Value> = w
        .get("leads")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .map(|c| {
            let who = c.get("entity").map(link_of).unwrap_or_default();
            let role = c.get("role").and_then(Value::as_str).unwrap_or("");
            json!(format!("{who} ({role})"))
        })
        .collect();
    if !leads.is_empty() {
        o.insert("leads".into(), Value::Array(leads));
    }
    if let Some(c) = w.get("counts") {
        o.insert("entries_in_this_world".into(), c.clone());
    }
    let chapters: Vec<Value> = w
        .get("chapters")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .map(|c| {
            let cid = c.get("id").and_then(Value::as_str).unwrap_or("");
            let title = c.get("title").and_then(Value::as_str).unwrap_or("");
            let period = c.get("periodLabel").and_then(Value::as_str).unwrap_or("");
            let syn = c.get("synopsis").and_then(Value::as_str).map(|s| clip(s, 500)).unwrap_or_default();
            let n = c.get("sectionCount").and_then(Value::as_u64).unwrap_or(0);
            json!(format!("{} ({period}, {n} memories): {syn}", link(cid, title)))
        })
        .collect();
    if !chapters.is_empty() {
        o.insert("story_chapters".into(), Value::Array(chapters));
    }
    let trivia: Vec<Value> = d
        .get("trivia")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .take(8)
        .map(|t| {
            let kind = t.get("kind").and_then(Value::as_str).unwrap_or("");
            let text = t.get("text").and_then(Value::as_str).unwrap_or("");
            json!(format!("{kind}: {}{}", clip(text, 300), tags(t)))
        })
        .collect();
    if !trivia.is_empty() {
        o.insert("trivia".into(), Value::Array(trivia));
    }
    Ok(serde_json::to_string(&Value::Object(o))?)
}

fn get_story(core: &Core, args: &Value) -> CoreResult<String> {
    let mut chapter_id = need_str(args, "chapter_id")?.to_string();
    let mut section = arg_str(args, "section").map(str::to_string);
    // A section id passed as the chapter: split it.
    if let Some((c, _)) = chapter_id.clone().split_once('#') {
        if section.is_none() {
            section = Some(chapter_id.clone());
        }
        chapter_id = c.to_string();
    }
    let ch = dispatch(core, "tour.chapter", json!({ "id": chapter_id })).map_err(|e| match e {
        CoreError::NotFound(_) => CoreError::NotFound(format!(
            "No tour chapter has the id \"{chapter_id}\". get_release lists a release's chapters."
        )),
        other => other,
    })?;
    let title = ch.get("title").and_then(Value::as_str).unwrap_or("");
    let sections = ch.get("sections").and_then(Value::as_array).cloned().unwrap_or_default();

    if let Some(want) = section {
        let found = sections.iter().find(|s| {
            let sid = s.get("id").and_then(Value::as_str).unwrap_or("");
            let seq = s.get("seq").and_then(Value::as_u64).map(|n| n.to_string()).unwrap_or_default();
            sid == want || seq == want.trim_start_matches('0') || sid.rsplit('#').next() == Some(want.as_str())
        });
        let Some(s) = found else {
            return Err(CoreError::NotFound(format!(
                "Chapter \"{title}\" has no memory \"{want}\". It has {} memories, numbered 1 to {}.",
                sections.len(),
                sections.len()
            )));
        };
        let sid = s.get("id").and_then(Value::as_str).unwrap_or("");
        let st = s.get("title").and_then(Value::as_str).unwrap_or("");
        let date = s.get("dateLabel").and_then(Value::as_str).unwrap_or("");
        let body = s.get("body").and_then(Value::as_str).unwrap_or("");
        let places: Vec<String> = s.get("places").and_then(Value::as_array).into_iter().flatten().map(link_of).collect();
        return Ok(format!(
            "Memory {} of chapter {} ({date}). Places: {}.\n\n{}",
            link(sid, st),
            link(&chapter_id, title),
            if places.is_empty() { "none given".into() } else { places.join(", ") },
            clip(body, 12000)
        ));
    }

    let mut out = format!(
        "Chapter {} ({}). Release: {}. Protagonists: {}.\nSynopsis: {}\n\nMemories:\n",
        link(&chapter_id, title),
        ch.get("periodLabel").and_then(Value::as_str).unwrap_or(""),
        ch.get("media").map(link_of).unwrap_or_else(|| "none".into()),
        ch.get("protagonists").and_then(Value::as_array).into_iter().flatten().map(link_of).collect::<Vec<_>>().join(", "),
        ch.get("synopsis").and_then(Value::as_str).unwrap_or(""),
    );
    let words: u64 = sections.iter().filter_map(|s| s.get("wordCount").and_then(Value::as_u64)).sum();
    let inline_bodies = words <= 1500;
    for s in &sections {
        let sid = s.get("id").and_then(Value::as_str).unwrap_or("");
        let seq = s.get("seq").and_then(Value::as_u64).unwrap_or(0);
        let st = s.get("title").and_then(Value::as_str).unwrap_or("");
        let date = s.get("dateLabel").and_then(Value::as_str).unwrap_or("");
        let brief = s.get("brief").and_then(Value::as_str).unwrap_or("");
        out.push_str(&format!("{seq}. {} ({date}): {brief}\n", link(sid, st)));
        if inline_bodies && let Some(b) = s.get("body").and_then(Value::as_str) {
            out.push_str(&format!("   {b}\n"));
        }
    }
    if !inline_bodies {
        out.push_str("\nAsk for one memory with the section argument to read its full text.\n");
    }
    let threads: Vec<String> = ch.get("threads").and_then(Value::as_array).into_iter().flatten().map(link_of).collect();
    if !threads.is_empty() {
        out.push_str(&format!("Threads through this chapter: {}\n", threads.join(", ")));
    }
    Ok(out)
}

fn find_connection(core: &Core, args: &Value) -> CoreResult<String> {
    let from = resolve(core, need_str(args, "from")?)?;
    let to = resolve(core, need_str(args, "to")?)?;
    let g = dispatch(core, "graph.path", json!({ "from": from, "to": to, "maxDepth": 6 }))?;
    if g.is_null() {
        return Ok(format!("No chain of typed links joins {from} and {to} within six steps."));
    }
    let names: std::collections::HashMap<String, String> = g
        .get("nodes")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|n| Some((n.get("id")?.as_str()?.to_string(), link_of(n))))
        .collect();
    let edges = g.get("edges").and_then(Value::as_array).cloned().unwrap_or_default();

    // Walk the chain from `from` to `to`.
    let mut order = Vec::new();
    let mut at = from.clone();
    let mut used = vec![false; edges.len()];
    while at != to {
        let next = edges.iter().enumerate().find(|(i, e)| {
            !used[*i]
                && (e.get("src").and_then(Value::as_str) == Some(at.as_str())
                    || e.get("dst").and_then(Value::as_str) == Some(at.as_str()))
        });
        let Some((i, e)) = next else { break };
        used[i] = true;
        let src = e.get("src").and_then(Value::as_str).unwrap_or("").to_string();
        let dst = e.get("dst").and_then(Value::as_str).unwrap_or("").to_string();
        order.push(e.clone());
        at = if src == at { dst } else { src };
    }
    if order.len() != edges.len() {
        order = edges;
    }
    let nm = |id: &str| names.get(id).cloned().unwrap_or_else(|| id.to_string());
    let lines: Vec<String> = order
        .iter()
        .enumerate()
        .map(|(i, e)| {
            let src = e.get("src").and_then(Value::as_str).unwrap_or("");
            let dst = e.get("dst").and_then(Value::as_str).unwrap_or("");
            let kind = e.get("kind").and_then(Value::as_str).unwrap_or("");
            let label = e.get("label").and_then(Value::as_str).map(|l| format!(" ({l})")).unwrap_or_default();
            format!("{}. {} {kind} {}{label}{}", i + 1, nm(src), nm(dst), tags(e))
        })
        .collect();
    Ok(format!("Chain of {} links from {} to {}:\n{}", lines.len(), nm(&from), nm(&to), lines.join("\n")))
}

fn show_entry(core: &Core, args: &Value) -> CoreResult<String> {
    let wanted = need_str(args, "id")?;
    if wanted.starts_with("tour-") {
        let chapter = wanted.split('#').next().unwrap_or(wanted);
        let ch = dispatch(core, "tour.chapter", json!({ "id": chapter }))
            .map_err(|_| CoreError::NotFound(format!("No tour chapter or memory has the id \"{wanted}\".")))?;
        let title = if wanted.contains('#') {
            ch.get("sections")
                .and_then(Value::as_array)
                .into_iter()
                .flatten()
                .find(|s| s.get("id").and_then(Value::as_str) == Some(wanted))
                .and_then(|s| s.get("title").and_then(Value::as_str))
                .ok_or_else(|| CoreError::NotFound(format!("No tour memory has the id \"{wanted}\".")))?
                .to_string()
        } else {
            ch.get("title").and_then(Value::as_str).unwrap_or(wanted).to_string()
        };
        return Ok(format!("Opened {} for the reader.", link(wanted, &title)));
    }
    let id = resolve(core, wanted)?;
    let (name, _) = entity_exists(core, &id)?.unwrap_or_else(|| (id.clone(), String::new()));
    Ok(format!("Opened {} for the reader.", link(&id, &name)))
}

/// Pulls the id out of a `show_entry` result ("Opened [[id|Name]] for the reader.").
pub fn opened_id(result_text: &str) -> Option<(String, String)> {
    let start = result_text.find("Opened [[")? + "Opened [[".len();
    let rest = &result_text[start..];
    let end = rest.find("]]")?;
    let (id, name) = rest[..end].split_once('|')?;
    Some((id.to_string(), name.to_string()))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn core() -> (Core, std::path::PathBuf) {
        let dir = std::env::temp_dir().join(format!("lore-mcp-test-{}-{}", std::process::id(), rand_suffix()));
        std::fs::create_dir_all(&dir).unwrap();
        let db = dir.join("lore.db");
        crate::sample::build(&db).unwrap();
        (Core::from_parts(LoreDb::open(&db).map_err(|e| e.to_string()), Err("none".into())), dir)
    }

    fn rand_suffix() -> u128 {
        std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos()
    }

    fn rpc(core: &Core, s: &str) -> Option<Value> {
        handle_message(core, &serde_json::from_str(s).unwrap())
    }

    #[test]
    fn protocol_handshake_and_listing() {
        let (core, _d) = core();
        let r = rpc(&core, r#"{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"t","version":"1"}}}"#).unwrap();
        assert_eq!(r["id"], 1);
        assert_eq!(r["result"]["protocolVersion"], "2025-06-18");
        assert!(r["result"]["capabilities"]["tools"].is_object());

        // Unknown version: the server answers with one it supports.
        let r = rpc(&core, r#"{"jsonrpc":"2.0","id":"a","method":"initialize","params":{"protocolVersion":"1999-01-01"}}"#).unwrap();
        assert!(PROTOCOL_VERSIONS.contains(&r["result"]["protocolVersion"].as_str().unwrap()));
        assert_eq!(r["id"], "a");

        assert!(rpc(&core, r#"{"jsonrpc":"2.0","method":"notifications/initialized"}"#).is_none());
        assert_eq!(rpc(&core, r#"{"jsonrpc":"2.0","id":2,"method":"ping"}"#).unwrap()["result"], json!({}));

        let r = rpc(&core, r#"{"jsonrpc":"2.0","id":3,"method":"tools/list"}"#).unwrap();
        let names: Vec<&str> = r["result"]["tools"].as_array().unwrap().iter().map(|t| t["name"].as_str().unwrap()).collect();
        assert_eq!(names, TOOL_NAMES);

        let r = rpc(&core, r#"{"jsonrpc":"2.0","id":4,"method":"nope"}"#).unwrap();
        assert_eq!(r["error"]["code"], -32601);
        let r = rpc(&core, r#"{"jsonrpc":"2.0","id":5,"method":"tools/call","params":{"name":"rm_rf","arguments":{}}}"#).unwrap();
        assert_eq!(r["error"]["code"], -32602);
        // A response from the client is ignored.
        assert!(rpc(&core, r#"{"jsonrpc":"2.0","id":9,"result":{}}"#).is_none());
    }

    #[test]
    fn serve_reads_lines_and_answers_parse_errors() {
        let (core, _d) = core();
        let input = "{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"ping\"}\n\nnot json\n{\"jsonrpc\":\"2.0\",\"method\":\"notifications/initialized\"}\n";
        let mut out = Vec::new();
        serve(&core, input.as_bytes(), &mut out).unwrap();
        let lines: Vec<Value> = String::from_utf8(out).unwrap().lines().map(|l| serde_json::from_str(l).unwrap()).collect();
        assert_eq!(lines.len(), 2);
        assert_eq!(lines[0]["id"], 1);
        assert_eq!(lines[1]["error"]["code"], -32700);
    }

    #[test]
    fn tools_answer_from_the_sample() {
        let (core, _d) = core();
        let call = |name: &str, args: Value| {
            let msg = json!({"jsonrpc":"2.0","id":7,"method":"tools/call","params":{"name":name,"arguments":args}});
            let r = handle_message(&core, &msg).unwrap();
            (r["result"]["content"][0]["text"].as_str().unwrap().to_string(), r["result"]["isError"].as_bool().unwrap())
        };

        let (t, err) = call("search_lore", json!({"query": "prism"}));
        assert!(!err, "{t}");
        assert!(t.contains("[[prism-of-ashes|Prism of Ashes]]"), "{t}");

        let (t, err) = call("get_entry", json!({"id": "corvin-ashgrove"}));
        assert!(!err);
        assert!(t.contains("[[mathis-ashgrove|Mathis Ashgrove]]"), "{t}");
        assert!(t.contains("major spoiler @shadows-of-velmire"), "{t}");
        assert!(t.contains("FAN THEORY"), "{t}");

        // A name resolves to its entry.
        let (t, err) = call("get_entry", json!({"id": "Corvin Ashgrove"}));
        assert!(!err && t.contains("corvin-ashgrove"), "{t}");

        let (t, err) = call("get_entry", json!({"id": "zzzz-nobody"}));
        assert!(err && t.contains("search_lore"), "{t}");

        // With no kinds named it lists the games and leaves the other kinds out.
        let (t, err) = call("list_releases", json!({}));
        assert!(!err && t.contains("[[shadows-of-velmire|Shadows of Velmire]]"), "{t}");
        assert!(!t.contains("ember-codex"), "{t}");
        let (t, _) = call("list_releases", json!({"kinds": ["novel"]}));
        assert!(t.contains("ember-codex") && !t.contains("shadows-of-velmire"), "{t}");

        let (t, err) = call("get_release", json!({"id": "shadows-of-velmire"}));
        assert!(!err && t.contains("tour-shadows-of-velmire") && t.contains("expansions"), "{t}");
        let (t, err) = call("get_release", json!({"id": "corvin-ashgrove"}));
        assert!(err && t.contains("not a release"), "{t}");

        let (t, err) = call("get_story", json!({"chapter_id": "tour-shadows-of-velmire"}));
        assert!(!err && t.contains("[[tour-shadows-of-velmire#02|The Spire]]"), "{t}");
        let (t, err) = call("get_story", json!({"chapter_id": "tour-shadows-of-velmire", "section": "2"}));
        assert!(!err && t.contains("Spire of Hollin"), "{t}");

        let (t, err) = call("find_connection", json!({"from": "mathis-ashgrove", "to": "tessaly-marr"}));
        assert!(!err && t.starts_with("Chain of 2 links"), "{t}");
        assert!(t.contains("1. [[corvin-ashgrove|Corvin Ashgrove]] child-of [[mathis-ashgrove|Mathis Ashgrove]]"), "{t}");

        let (t, err) = call("show_entry", json!({"id": "port-velmire"}));
        assert!(!err);
        assert_eq!(opened_id(&t), Some(("port-velmire".into(), "Port Velmire".into())));
        let (t, err) = call("show_entry", json!({"id": "tour-shadows-of-velmire#01"}));
        assert!(!err);
        assert_eq!(opened_id(&t).unwrap().0, "tour-shadows-of-velmire#01");
        let (_, err) = call("show_entry", json!({"id": "tour-nothing"}));
        assert!(err);
        let (t, err) = call("search_lore", json!({}));
        assert!(err && t.contains("query"), "{t}");
    }

    #[test]
    fn clip_respects_char_boundaries() {
        assert_eq!(clip("Élodie", 3), "Élo [...]");
        assert_eq!(clip("short", 10), "short");
    }
}
