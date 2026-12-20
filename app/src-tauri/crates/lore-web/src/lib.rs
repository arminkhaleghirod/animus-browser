//! lore-web: the Animus Browser's data core compiled to WebAssembly for the static web build.
//!
//! It runs `lore_core::dispatch` unchanged inside a Web Worker. SQLite comes from rusqlite's
//! `sqlite-wasm-rs` backend. The lore database arrives as downloaded bytes: the page sizes a
//! buffer with [`lore_begin`], fills it with [`lore_write`] and opens it read-only with
//! [`lore_open`] (SQLite's `sqlite3_deserialize`, so no file system is involved). The reader's
//! own state is an in-memory SQLite database with the desktop schema; [`user_open`] loads a
//! saved copy and [`user_export`] returns the bytes to save after a change.
//!
//! On every other target this crate is empty, so the desktop workspace builds as before.

#[cfg(target_arch = "wasm32")]
mod web {
    use lore_core::{Core, LoreDb, UserDb, dispatch, mcp};
    use rusqlite::serialize::OwnedData;
    use rusqlite::{Connection, MAIN_DB, ffi};
    use serde_json::{Value, json};
    use std::cell::RefCell;
    use std::ptr::NonNull;
    use wasm_bindgen::prelude::*;

    /// A buffer from `sqlite3_malloc64`, being filled with the lore database.
    struct Pending {
        data: OwnedData,
        size: usize,
    }

    #[derive(Default)]
    struct State {
        pending: Option<Pending>,
        lore: Option<Result<LoreDb, String>>,
        user: Option<Result<UserDb, String>>,
        core: Option<Core>,
    }

    thread_local! {
        static STATE: RefCell<State> = RefCell::new(State::default());
    }

    fn err(e: impl std::fmt::Display) -> JsValue {
        JsValue::from_str(&e.to_string())
    }

    /// Rebuilds the core from the open databases. Called after either changes.
    fn rebuild(s: &mut State) {
        s.core = None;
        let lore = s.lore.take().unwrap_or_else(|| Err("the archive is not open yet".into()));
        let user = s.user.take().unwrap_or_else(|| Err("the reader's state is not open yet".into()));
        s.core = Some(Core::from_parts(lore, user));
    }

    /// Takes the databases back out of the core so one of them can be replaced.
    fn take_parts(s: &mut State) {
        if let Some(core) = s.core.take() {
            let (lore, user) = core.into_parts();
            s.lore = Some(lore);
            s.user = Some(user);
        }
    }

    /// Reserves room for a lore database of `size` bytes.
    #[wasm_bindgen]
    pub fn lore_begin(size: usize) -> Result<(), JsValue> {
        if size < 512 {
            return Err(err("the archive is too small to be a database"));
        }
        let ptr = unsafe { ffi::sqlite3_malloc64(size as u64) }.cast::<u8>();
        let ptr = NonNull::new(ptr).ok_or_else(|| err("there is not enough memory to open the archive"))?;
        let data = unsafe { OwnedData::from_raw_nonnull(ptr, size) };
        STATE.with_borrow_mut(|s| s.pending = Some(Pending { data, size }));
        Ok(())
    }

    /// Copies `bytes` into the reserved buffer at `offset`.
    #[wasm_bindgen]
    pub fn lore_write(offset: usize, bytes: &[u8]) -> Result<(), JsValue> {
        STATE.with_borrow_mut(|s| {
            let p = s.pending.as_mut().ok_or_else(|| err("lore_begin was not called"))?;
            let end = offset.checked_add(bytes.len()).filter(|e| *e <= p.size).ok_or_else(|| err("write past the end"))?;
            p.data[offset..end].copy_from_slice(bytes);
            Ok(())
        })
    }

    /// Opens the filled buffer as the read-only lore database. Returns its `meta` rows.
    #[wasm_bindgen]
    pub fn lore_open() -> Result<String, JsValue> {
        STATE.with_borrow_mut(|s| {
            let p = s.pending.take().ok_or_else(|| err("lore_begin was not called"))?;
            let mut conn = Connection::open_in_memory().map_err(err)?;
            conn.deserialize(MAIN_DB, p.data, true).map_err(err)?;
            let lore = LoreDb::from_connection(conn, "lore.db").map_err(err)?;
            take_parts(s);
            s.lore = Some(Ok(lore));
            rebuild(s);
            let meta = s.core.as_ref().map(Core::meta).transpose().map_err(err)?;
            Ok(serde_json::to_string(&meta).unwrap_or_default())
        })
    }

    /// Opens the reader's state: a saved copy when `saved` is given, otherwise a new empty one.
    /// A saved copy that cannot be read is replaced by an empty one; returns false then.
    #[wasm_bindgen]
    pub fn user_open(saved: Option<Vec<u8>>) -> Result<bool, JsValue> {
        let mut restored = true;
        let conn = match saved.filter(|b| !b.is_empty()) {
            Some(bytes) => match deserialize_writable(&bytes) {
                Ok(c) => c,
                Err(_) => {
                    restored = false;
                    Connection::open_in_memory().map_err(err)?
                }
            },
            None => Connection::open_in_memory().map_err(err)?,
        };
        let user = UserDb::from_connection(conn, "browser storage").map_err(err)?;
        STATE.with_borrow_mut(|s| {
            take_parts(s);
            s.user = Some(Ok(user));
            rebuild(s);
        });
        Ok(restored)
    }

    fn deserialize_writable(bytes: &[u8]) -> rusqlite::Result<Connection> {
        let mut conn = Connection::open_in_memory()?;
        let ptr = unsafe { ffi::sqlite3_malloc64(bytes.len() as u64) }.cast::<u8>();
        let ptr = NonNull::new(ptr).ok_or(rusqlite::Error::InvalidQuery)?;
        let mut data = unsafe { OwnedData::from_raw_nonnull(ptr, bytes.len()) };
        data.copy_from_slice(bytes);
        conn.deserialize(MAIN_DB, data, false)?;
        // Check it really is a database before trusting it.
        conn.query_row("SELECT count(*) FROM sqlite_master", [], |r| r.get::<_, i64>(0))?;
        Ok(conn)
    }

    /// The reader's state database as bytes, for saving in the browser.
    #[wasm_bindgen]
    pub fn user_export() -> Result<Vec<u8>, JsValue> {
        STATE.with_borrow(|s| {
            let core = s.core.as_ref().ok_or_else(|| err("nothing is open"))?;
            let user = core.user().map_err(err)?;
            user.with_mut(|c| Ok(c.serialize(MAIN_DB)?.to_vec())).map_err(err)
        })
    }

    /// Runs one interface command. Takes and returns JSON text; the reply is
    /// `{"ok":true,"data":...}` or `{"ok":false,"error":{"code","message"}}`, as on the dev bridge.
    #[wasm_bindgen]
    pub fn dispatch_json(cmd: &str, args: &str) -> String {
        let reply = STATE.with_borrow(|s| {
            let Some(core) = s.core.as_ref() else {
                return json!({ "ok": false, "error": { "code": "lore_missing", "message": "The archive is not open yet." } });
            };
            let args = if args.trim().is_empty() {
                Ok(Value::Null)
            } else {
                serde_json::from_str::<Value>(args)
            };
            match args {
                Err(e) => json!({ "ok": false, "error": { "code": "bad_args", "message": format!("arguments are not valid JSON: {e}") } }),
                Ok(a) => match dispatch(core, cmd, a) {
                    Ok(data) => json!({ "ok": true, "data": data }),
                    Err(e) => json!({ "ok": false, "error": { "code": e.code(), "message": e.to_string() } }),
                },
            }
        });
        reply.to_string()
    }

    /// Sends one JSON-RPC message to the lore tools server (the same handler the desktop
    /// assistant's MCP server uses) and returns the reply as JSON text, or an empty string for
    /// a notification.
    #[wasm_bindgen]
    pub fn mcp_json(message: &str) -> String {
        let msg: Value = match serde_json::from_str(message) {
            Ok(v) => v,
            Err(e) => {
                return json!({ "jsonrpc": "2.0", "id": null, "error": { "code": -32700, "message": format!("parse error: {e}") } })
                    .to_string();
            }
        };
        STATE.with_borrow(|s| match s.core.as_ref() {
            Some(core) => mcp::handle_message(core, &msg).map(|v| v.to_string()).unwrap_or_default(),
            None => json!({ "jsonrpc": "2.0", "id": msg.get("id").cloned().unwrap_or(Value::Null), "error": { "code": -32603, "message": "The archive is not open yet." } })
                .to_string(),
        })
    }
}

#[cfg(target_arch = "wasm32")]
pub use web::*;
