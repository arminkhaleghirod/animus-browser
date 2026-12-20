//! Animus Browser: the Tauri shell around lore-core.

use lore_core::assist::{self, AssistEvent, AssistSetup, CancelHandle, TurnContext, TurnRequest};
use lore_core::{Core, LoreDb, UserDb, dispatch, media};
use serde_json::{Value, json};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use tauri::http::{Response, StatusCode, header};
use tauri::{AppHandle, Emitter, Manager, State};

/// Shared state: the data core and where stored images live.
struct AppCore {
    core: Arc<Core>,
    media_root: Option<PathBuf>,
}

/// The one command the interface calls: `invoke("lore", { cmd, args })`.
/// Errors come back as "<code>: <message>".
#[tauri::command]
async fn lore(state: State<'_, AppCore>, cmd: String, args: Value) -> Result<Value, String> {
    let core = Arc::clone(&state.core);
    tauri::async_runtime::spawn_blocking(move || dispatch(&core, &cmd, args))
        .await
        .map_err(|e| format!("internal: lore task failed: {e}"))?
        .map_err(|e| format!("{}: {}", e.code(), e))
}

/// Opens `<captures folder>/<entity id>/` in the system file manager, creating it first.
/// Returns the folder's path.
#[tauri::command]
fn open_captures_folder(app: AppHandle, state: State<'_, AppCore>, entity_id: String) -> Result<String, String> {
    use tauri_plugin_opener::OpenerExt;
    if !lore_core::captures::valid_id(&entity_id) {
        return Err("bad_args: entity_id may contain only letters, digits and hyphens".into());
    }
    let folder = state.core.captures_root().join(&entity_id);
    std::fs::create_dir_all(&folder).map_err(|e| format!("io: could not create {}: {e}", folder.display()))?;
    app.opener()
        .open_path(folder.to_string_lossy().into_owned(), None::<&str>)
        .map_err(|e| format!("io: could not open {}: {e}", folder.display()))?;
    Ok(folder.display().to_string())
}

/// The assistant: how to run Claude Code for it, and the turns in flight.
struct Assistant {
    setup: Result<AssistSetup, String>,
    turns: Mutex<HashMap<String, CancelHandle>>,
}

/// Starts one assistant turn. Its events arrive on the window as `assistant` events
/// (`{ turnId, event }`); the last one is always `done` or `error`.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
fn assistant_send(
    app: AppHandle,
    state: State<'_, Assistant>,
    turn_id: String,
    session_id: String,
    resume: bool,
    text: String,
    context: TurnContext,
    model: Option<String>,
) -> Result<(), String> {
    let send = {
        let app = app.clone();
        let turn_id = turn_id.clone();
        move |ev: AssistEvent| {
            let _ = app.emit("assistant", json!({ "turnId": turn_id, "event": ev }));
        }
    };
    let setup = match &state.setup {
        Ok(s) => s.clone(),
        Err(e) => {
            send(AssistEvent::error("setup", e.clone()));
            return Ok(());
        }
    };
    let cancel = CancelHandle::new();
    if let Ok(mut t) = state.turns.lock() {
        t.insert(turn_id.clone(), cancel.clone());
    }
    let req = TurnRequest { session_id, resume, text, context, model };
    std::thread::spawn(move || {
        let mut send = send;
        assist::run_turn(&setup, &req, &cancel, &mut send);
        if let Some(state) = app.try_state::<Assistant>()
            && let Ok(mut t) = state.turns.lock()
        {
            t.remove(&turn_id);
        }
    });
    Ok(())
}

/// Stops a running turn. Its stream ends with a `cancelled` error.
#[tauri::command]
fn assistant_cancel(state: State<'_, Assistant>, turn_id: String) -> bool {
    let handle = state.turns.lock().ok().and_then(|t| t.get(&turn_id).cloned());
    if let Some(h) = &handle {
        h.cancel();
    }
    handle.is_some()
}

/// First existing candidate for the lore database: $ANIMUS_LORE_DB, the bundled resource,
/// then (debug builds) the source tree's resources folder.
fn find_lore_db(resource_dir: Option<&Path>) -> Result<PathBuf, String> {
    let mut looked = Vec::new();
    if let Some(p) = std::env::var_os("ANIMUS_LORE_DB").filter(|p| !p.is_empty()) {
        let p = PathBuf::from(p);
        if p.is_file() {
            return Ok(p);
        }
        looked.push(p);
    }
    if let Some(dir) = resource_dir {
        let p = dir.join("resources").join("lore.db");
        if p.is_file() {
            return Ok(p);
        }
        looked.push(p);
    }
    if cfg!(debug_assertions) {
        let p = Path::new(env!("CARGO_MANIFEST_DIR")).join("resources").join("lore.db");
        if p.is_file() {
            return Ok(p);
        }
        looked.push(p);
    }
    let list = looked.iter().map(|p| p.display().to_string()).collect::<Vec<_>>().join("; ");
    Err(format!("lore database not found (looked in: {list})"))
}

/// The stored-media folder: $ANIMUS_MEDIA_DIR, the bundled resource, then (debug builds)
/// the source tree's resources folder.
fn find_media_root(resource_dir: Option<&Path>) -> Option<PathBuf> {
    let mut candidates = Vec::new();
    if let Some(p) = std::env::var_os("ANIMUS_MEDIA_DIR").filter(|p| !p.is_empty()) {
        candidates.push(PathBuf::from(p));
    }
    if let Some(dir) = resource_dir {
        candidates.push(dir.join("resources").join("media"));
    }
    if cfg!(debug_assertions) {
        candidates.push(Path::new(env!("CARGO_MANIFEST_DIR")).join("resources").join("media"));
    }
    candidates.into_iter().find(|p| p.is_dir())
}

fn not_found() -> Response<Vec<u8>> {
    Response::builder()
        .status(StatusCode::NOT_FOUND)
        .header(header::CONTENT_TYPE, "text/plain")
        .body(b"not found".to_vec())
        .expect("static response")
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        // media://localhost/<path> (http://media.localhost/<path> on Windows) serves files
        // from the bundled media folder (and capture/<entity id>/<file> from the captures folder).
        .register_uri_scheme_protocol("media", |ctx, request| {
            let Some(state) = ctx.app_handle().try_state::<AppCore>() else { return not_found() };
            // capture/<entity id>/<file> comes from the reader's captures folder, the rest from media.
            let Some(file) = media::resolve_any(state.media_root.as_deref(), &state.core.captures_root(), request.uri().path())
            else {
                return not_found();
            };
            match std::fs::read(&file) {
                Ok(bytes) => Response::builder()
                    .status(StatusCode::OK)
                    .header(header::CONTENT_TYPE, media::content_type(&file))
                    .header(header::CACHE_CONTROL, "max-age=86400")
                    .body(bytes)
                    .unwrap_or_else(|_| not_found()),
                Err(_) => not_found(),
            }
        })
        .setup(|app| {
            let resource_dir = app.path().resource_dir().ok();
            let lore_path = find_lore_db(resource_dir.as_deref());
            let lore = lore_path
                .clone()
                .and_then(|p| LoreDb::open(&p).map_err(|e| format!("lore database could not be opened: {e}")));
            if let Err(e) = &lore {
                eprintln!("Animus Browser: {e}");
            }
            let user = app
                .path()
                .app_data_dir()
                .map_err(|e| format!("no app data directory: {e}"))
                .and_then(|dir| {
                    // $ANIMUS_USER_DB keeps a test run's bookmarks, reading progress and settings
                    // out of the reader's own profile.
                    let path = std::env::var_os("ANIMUS_USER_DB")
                        .filter(|p| !p.is_empty())
                        .map(std::path::PathBuf::from)
                        .unwrap_or_else(|| dir.join("user.db"));
                    UserDb::open(path).map_err(|e| format!("user database: {e}"))
                });
            if let Err(e) = &user {
                eprintln!("Animus Browser: {e}");
            }
            app.manage(AppCore {
                core: Arc::new(Core::from_parts(lore, user).with_documents_dir(app.path().document_dir().ok())),
                media_root: find_media_root(resource_dir.as_deref()),
            });
            // The assistant's Claude Code process starts this same executable with --lore-mcp
            // as its only tool server (see main.rs).
            let setup = match (&lore_path, app.path().app_data_dir(), std::env::current_exe()) {
                (Err(e), _, _) => Err(format!("The archive is not connected, so the assistant has nothing to read: {e}")),
                (_, Err(e), _) => Err(format!("The app has no data folder for the assistant: {e}")),
                (_, _, Err(e)) => Err(format!("The app could not find its own executable: {e}")),
                (Ok(db), Ok(data), Ok(exe)) => Ok(AssistSetup {
                    cli: None,
                    state_dir: data.join("assistant"),
                    mcp_command: exe,
                    mcp_args: vec!["--lore-mcp".into(), "--db".into(), db.display().to_string()],
                }),
            };
            app.manage(Assistant { setup, turns: Mutex::new(HashMap::new()) });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![lore, assistant_send, assistant_cancel, open_captures_folder])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
