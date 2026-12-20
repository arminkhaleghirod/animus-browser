//! Dev HTTP bridge: lets the interface run in an ordinary browser against the real queries.
//!
//! cargo run -p lore-core --features devserver --bin devserver -- --db <lore.db> --user-db <file> [--media <dir>] [--captures <dir>] [--port 1430]
//! cargo run -p lore-core --features devserver --bin devserver -- --sample
//!
//! Also serves the assistant: POST /assist/send streams one turn as NDJSON, POST /assist/cancel
//! stops it. `devserver --lore-mcp --db <lore.db>` runs the lore MCP server on stdio instead.

use lore_core::assist::{self, AssistEvent, AssistSetup, CancelHandle, TurnRequest};
use lore_core::{Core, CoreError, LoreDb, UserDb, dispatch, media, sample};
use serde_json::{Value, json};
use std::collections::HashMap;
use std::io::{Read, Write};
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use tiny_http::{Header, Method, Request, Response, Server};

const ALLOWED_ORIGIN: &str = "http://localhost:1420";
const MAX_BODY: usize = 1 << 20;

struct Opts {
    db: Option<PathBuf>,
    user_db: Option<PathBuf>,
    media: Option<PathBuf>,
    captures: Option<PathBuf>,
    port: u16,
    sample: bool,
}

fn usage() -> ! {
    eprintln!(
        "usage: devserver --db <lore.db> --user-db <file> [--media <dir>] [--captures <dir>] [--port 1430]\n       devserver --sample [--port 1430]"
    );
    std::process::exit(2)
}

fn parse_opts() -> Opts {
    let mut o = Opts { db: None, user_db: None, media: None, captures: None, port: 1430, sample: false };
    let mut it = std::env::args().skip(1);
    while let Some(a) = it.next() {
        match a.as_str() {
            "--db" => o.db = Some(it.next().unwrap_or_else(|| usage()).into()),
            "--user-db" => o.user_db = Some(it.next().unwrap_or_else(|| usage()).into()),
            "--media" => o.media = Some(it.next().unwrap_or_else(|| usage()).into()),
            "--captures" => o.captures = Some(it.next().unwrap_or_else(|| usage()).into()),
            "--port" => o.port = it.next().and_then(|p| p.parse().ok()).unwrap_or_else(|| usage()),
            "--sample" => o.sample = true,
            "-h" | "--help" => usage(),
            other => {
                eprintln!("unknown option {other}");
                usage()
            }
        }
    }
    if !o.sample && o.db.is_none() {
        usage();
    }
    o
}

fn header(k: &str, v: &str) -> Header {
    Header::from_bytes(k.as_bytes(), v.as_bytes()).expect("valid header")
}

fn with_cors<R: Read>(r: Response<R>) -> Response<R> {
    r.with_header(header("Access-Control-Allow-Origin", ALLOWED_ORIGIN))
        .with_header(header("Vary", "Origin"))
        .with_header(header("Access-Control-Allow-Methods", "GET, POST, OPTIONS"))
        .with_header(header("Access-Control-Allow-Headers", "Content-Type"))
}

fn json_response(status: u16, v: &Value) -> Response<std::io::Cursor<Vec<u8>>> {
    with_cors(
        Response::from_data(serde_json::to_vec(v).unwrap_or_default())
            .with_status_code(status)
            .with_header(header("Content-Type", "application/json; charset=utf-8")),
    )
}

fn error_json(code: &str, message: &str) -> Value {
    json!({ "ok": false, "error": { "code": code, "message": message } })
}

/// The assistant: how to run it, and the turns in flight (turn id -> cancel handle).
struct Assistant {
    setup: AssistSetup,
    turns: Mutex<HashMap<String, CancelHandle>>,
}

fn read_json_body(req: &mut Request) -> Result<Value, String> {
    let mut body = Vec::new();
    let read = req.as_reader().take(MAX_BODY as u64 + 1).read_to_end(&mut body);
    if read.is_err() || body.len() > MAX_BODY {
        return Err("request body unreadable or larger than 1 MiB".into());
    }
    serde_json::from_slice::<Value>(&body).map_err(|e| format!("body is not valid JSON: {e}"))
}

/// POST /assist/send: runs one turn and streams its events as NDJSON lines
/// (`{"turnId", "event"}`), one chunk per event. The body ends when the turn does.
fn assist_send(assistant: &Assistant, mut req: Request) -> std::io::Result<()> {
    let parsed = read_json_body(&mut req).and_then(|v| {
        let turn_id = v.get("turnId").and_then(Value::as_str).filter(|t| !t.is_empty()).map(str::to_string);
        let turn_id = turn_id.ok_or_else(|| "turnId is required".to_string())?;
        let r: TurnRequest = serde_json::from_value(v).map_err(|e| format!("bad turn request: {e}"))?;
        Ok((turn_id, r))
    });
    let (turn_id, turn) = match parsed {
        Ok(p) => p,
        Err(e) => return req.respond(json_response(400, &error_json("bad_args", &e))),
    };
    let mut w = req.into_writer();
    write!(
        w,
        "HTTP/1.1 200 OK\r\nContent-Type: application/x-ndjson; charset=utf-8\r\nCache-Control: no-cache\r\nTransfer-Encoding: chunked\r\nAccess-Control-Allow-Origin: {ALLOWED_ORIGIN}\r\nVary: Origin\r\n\r\n"
    )?;
    w.flush()?;

    let cancel = CancelHandle::new();
    if let Ok(mut t) = assistant.turns.lock() {
        t.insert(turn_id.clone(), cancel.clone());
    }
    let t0 = std::time::Instant::now();
    let mut gone = false;
    let mut last = String::new();
    assist::run_turn(&assistant.setup, &turn, &cancel, &mut |ev: AssistEvent| {
        if let AssistEvent::Error { code, .. } = &ev {
            last = code.clone();
        } else if let AssistEvent::Done { .. } = &ev {
            last = "done".into();
        }
        if gone {
            return;
        }
        let mut line = serde_json::to_vec(&json!({ "turnId": turn_id, "event": ev })).unwrap_or_default();
        line.push(b'\n');
        let ok = write_chunk(&mut w, &line).is_ok();
        if !ok {
            // The page went away: stop the turn.
            gone = true;
            cancel.cancel();
        }
    });
    if let Ok(mut t) = assistant.turns.lock() {
        t.remove(&turn_id);
    }
    if !gone {
        // The last chunk tells the client the stream is complete.
        let _ = w.write_all(b"0\r\n\r\n").and_then(|_| w.flush());
    }
    eprintln!("POST /assist/send {last} {:.1} s", t0.elapsed().as_secs_f64());
    Ok(())
}

/// One HTTP/1.1 chunk, flushed at once so each event reaches the page as it happens.
fn write_chunk(w: &mut dyn Write, data: &[u8]) -> std::io::Result<()> {
    write!(w, "{:x}\r\n", data.len())?;
    w.write_all(data)?;
    w.write_all(b"\r\n")?;
    w.flush()
}

fn assist_cancel(assistant: &Assistant, mut req: Request) -> std::io::Result<()> {
    let v = match read_json_body(&mut req) {
        Ok(v) => v,
        Err(e) => return req.respond(json_response(400, &error_json("bad_args", &e))),
    };
    let id = v.get("turnId").and_then(Value::as_str).unwrap_or("");
    let handle = assistant.turns.lock().ok().and_then(|t| t.get(id).cloned());
    if let Some(h) = &handle {
        h.cancel();
    }
    req.respond(json_response(200, &json!({ "ok": true, "data": { "cancelled": handle.is_some() } })))
}

fn handle(core: &Core, media_root: Option<&PathBuf>, assistant: &Assistant, mut req: Request) {
    let url = req.url().to_string();
    let path = url.split('?').next().unwrap_or("").to_string();
    let method = req.method().clone();

    let result = match (&method, path.as_str()) {
        (Method::Options, _) => req.respond(with_cors(Response::empty(204))),
        (Method::Get, "/health") => {
            let v = match core.meta() {
                Ok(m) => json!({ "ok": true, "data": m }),
                Err(e) => error_json(e.code(), &e.to_string()),
            };
            req.respond(json_response(200, &v))
        }
        (Method::Post, p) if p.starts_with("/api/") => {
            let cmd = lore_core::text::percent_decode(&p["/api/".len()..]).unwrap_or_default();
            let mut body = Vec::new();
            let read = req.as_reader().take(MAX_BODY as u64 + 1).read_to_end(&mut body);
            let v = if read.is_err() || body.len() > MAX_BODY {
                error_json("bad_request", "request body unreadable or larger than 1 MiB")
            } else {
                let args = if body.iter().all(u8::is_ascii_whitespace) {
                    Ok(Value::Null)
                } else {
                    serde_json::from_slice::<Value>(&body)
                };
                match args {
                    Err(e) => error_json("bad_args", &format!("body is not valid JSON: {e}")),
                    Ok(args) => {
                        let t = std::time::Instant::now();
                        let r = dispatch(core, &cmd, args);
                        let ms = t.elapsed().as_secs_f64() * 1000.0;
                        match r {
                            Ok(data) => {
                                eprintln!("POST /api/{cmd} ok {ms:.2} ms");
                                json!({ "ok": true, "data": data })
                            }
                            Err(e) => {
                                eprintln!("POST /api/{cmd} {} {ms:.2} ms: {e}", e.code());
                                error_json(e.code(), &e.to_string())
                            }
                        }
                    }
                }
            };
            req.respond(json_response(200, &v))
        }
        (Method::Post, "/assist/send") => assist_send(assistant, req),
        (Method::Post, "/assist/cancel") => assist_cancel(assistant, req),
        (Method::Get, p) if p.starts_with("/media/") => {
            let file = media::resolve_any(media_root.map(PathBuf::as_path), &core.captures_root(), &p["/media/".len()..]);
            match file.and_then(|f| std::fs::File::open(&f).ok().map(|h| (f, h))) {
                Some((f, h)) => req.respond(with_cors(
                    Response::from_file(h)
                        .with_header(header("Content-Type", media::content_type(&f)))
                        .with_header(header("Cache-Control", "no-cache")),
                )),
                None => req.respond(with_cors(Response::from_string("not found").with_status_code(404))),
            }
        }
        _ => req.respond(json_response(404, &error_json("not_found", &format!("no route for {method} {path}")))),
    };
    if let Err(e) = result {
        eprintln!("response failed: {e}");
    }
}

fn main() {
    // Started by the assistant's Claude Code process as its lore MCP server: serve stdio and exit.
    let args: Vec<String> = std::env::args().collect();
    if lore_core::mcp::requested(&args) {
        std::process::exit(lore_core::mcp::run_from_args(&args, None));
    }
    let o = parse_opts();
    let tmp = std::env::temp_dir().join(format!("animus-devserver-{}", std::process::id()));

    let (db_path, user_path, media_root) = if o.sample {
        std::fs::create_dir_all(&tmp).expect("create temp dir");
        let db = tmp.join("sample-lore.db");
        sample::build(&db).expect("build sample database");
        let media_dir = match o.media.clone() {
            Some(m) => m,
            None => {
                let m = tmp.join("media");
                sample::build_media(&m).expect("write sample media");
                m
            }
        };
        (db, o.user_db.clone().unwrap_or_else(|| tmp.join("user.db")), Some(media_dir))
    } else {
        let db = o.db.clone().unwrap_or_else(|| usage());
        let user = o.user_db.clone().unwrap_or_else(|| {
            eprintln!("--user-db is required unless --sample is given");
            usage()
        });
        (db, user, o.media.clone())
    };

    let lore = LoreDb::open(&db_path).map_err(|e: CoreError| e.to_string());
    if let Err(e) = &lore {
        eprintln!("warning: {e}");
    }
    let user = UserDb::open(&user_path).map_err(|e| e.to_string());
    if let Err(e) = &user {
        eprintln!("warning: user database: {e}");
    }
    let core = Arc::new(Core::from_parts(lore, user).with_captures_dir(o.captures.clone()));
    let media_root = Arc::new(media_root);
    // The assistant's Claude Code process starts this same binary as its lore MCP server.
    let assistant = Arc::new(Assistant {
        setup: AssistSetup {
            cli: None,
            state_dir: std::env::temp_dir().join("animus-assistant-dev"),
            mcp_command: std::env::current_exe().unwrap_or_else(|_| PathBuf::from("devserver")),
            // Claude Code starts the tool server from its own working folder, so the path must not
            // depend on where this bridge was started.
            mcp_args: vec!["--lore-mcp".into(), "--db".into(), absolute(&db_path).display().to_string()],
        },
        turns: Mutex::new(HashMap::new()),
    });

    let addr = format!("127.0.0.1:{}", o.port);
    let server = match Server::http(&addr) {
        Ok(s) => Arc::new(s),
        Err(e) => {
            eprintln!("could not bind {addr}: {e}");
            std::process::exit(1);
        }
    };
    eprintln!("Animus dev bridge on http://{addr}");
    eprintln!("  lore db : {}", db_path.display());
    eprintln!("  user db : {}", user_path.display());
    if let Some(m) = media_root.as_ref() {
        eprintln!("  media   : {}", m.display());
    }
    eprintln!("  captures: {}", core.captures_root().display());

    // Eight workers: an assistant turn holds one for as long as its answer streams.
    let workers: Vec<_> = (0..8)
        .map(|_| {
            let server = Arc::clone(&server);
            let core = Arc::clone(&core);
            let media_root = Arc::clone(&media_root);
            let assistant = Arc::clone(&assistant);
            std::thread::spawn(move || {
                while let Ok(req) = server.recv() {
                    handle(&core, media_root.as_ref().as_ref(), &assistant, req);
                }
            })
        })
        .collect();
    for w in workers {
        let _ = w.join();
    }
}

/// The path made absolute against the current folder, without touching the file system.
fn absolute(p: &std::path::Path) -> PathBuf {
    if p.is_absolute() {
        p.to_path_buf()
    } else {
        std::env::current_dir().map(|d| d.join(p)).unwrap_or_else(|_| p.to_path_buf())
    }
}
