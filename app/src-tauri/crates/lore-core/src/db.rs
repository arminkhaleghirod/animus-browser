//! Database handles: the read-only lore database (a small connection pool) and the
//! writable reader-state database.

use crate::error::{CoreError, CoreResult};
use crate::model::Stats;
use crate::search::SearchIndex;
use rusqlite::{Connection, OpenFlags};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Mutex, MutexGuard, OnceLock, TryLockError};

const LORE_POOL: usize = 4;

/// The lore database, opened read-only and immutable. Holds a few connections so
/// concurrent interface calls do not queue behind each other.
pub struct LoreDb {
    conns: Vec<Mutex<Connection>>,
    next: AtomicUsize,
    path: PathBuf,
    pub(crate) stats: OnceLock<Stats>,
    pub(crate) search_index: OnceLock<SearchIndex>,
    /// child release -> the release it expands
    expands: HashMap<String, String>,
    /// release -> releases that expand it
    expansions: HashMap<String, Vec<String>>,
}

type WorldMaps = (HashMap<String, String>, HashMap<String, Vec<String>>);

fn load_worlds(conn: &Connection) -> CoreResult<WorldMaps> {
    let mut expands = HashMap::new();
    let mut expansions: HashMap<String, Vec<String>> = HashMap::new();
    let mut st = conn.prepare(
        "SELECT id, json_extract(facts, '$.expands.id') FROM entity \
         WHERE type = 'media' AND json_valid(facts) AND json_extract(facts, '$.expands.id') IS NOT NULL",
    )?;
    let rows = st.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))?;
    for row in rows {
        let (child, parent) = row?;
        if child != parent {
            expansions.entry(parent.clone()).or_default().push(child.clone());
            expands.insert(child, parent);
        }
    }
    Ok((expands, expansions))
}

impl LoreDb {
    pub fn open(path: impl AsRef<Path>) -> CoreResult<Self> {
        let path = path.as_ref();
        if !path.is_file() {
            return Err(CoreError::LoreMissing(format!(
                "lore database not found at {}",
                path.display()
            )));
        }
        let mut conns = Vec::with_capacity(LORE_POOL);
        for _ in 0..LORE_POOL {
            conns.push(Mutex::new(open_readonly(path)?));
        }
        // Check that this is a lore database at all.
        {
            let c = conns[0].lock().unwrap_or_else(|p| p.into_inner());
            let ok: i64 = c.query_row(
                "SELECT count(*) FROM sqlite_master WHERE type='table' AND name IN ('meta','entity','relation','search')",
                [],
                |r| r.get(0),
            )?;
            if ok < 4 {
                return Err(CoreError::LoreMissing(format!(
                    "{} is not an Animus lore database (missing tables)",
                    path.display()
                )));
            }
        }
        Self::from_pool(conns, path.to_path_buf())
    }

    /// Wraps one already open connection to a lore database (the web build opens the archive in
    /// memory from downloaded bytes, so there is no file to open). `label` stands in for the path
    /// in messages.
    pub fn from_connection(conn: Connection, label: &str) -> CoreResult<Self> {
        conn.execute_batch("PRAGMA query_only = ON; PRAGMA temp_store = MEMORY;")?;
        conn.set_prepared_statement_cache_capacity(64);
        let ok: i64 = conn.query_row(
            "SELECT count(*) FROM sqlite_master WHERE type='table' AND name IN ('meta','entity','relation','search')",
            [],
            |r| r.get(0),
        )?;
        if ok < 4 {
            return Err(CoreError::LoreMissing(format!("{label} is not an Animus lore database (missing tables)")));
        }
        Self::from_pool(vec![Mutex::new(conn)], PathBuf::from(label))
    }

    fn from_pool(conns: Vec<Mutex<Connection>>, path: PathBuf) -> CoreResult<Self> {
        let (expands, expansions) = {
            let c = conns[0].lock().unwrap_or_else(|p| p.into_inner());
            load_worlds(&c)?
        };
        Ok(LoreDb {
            conns,
            next: AtomicUsize::new(0),
            path,
            stats: OnceLock::new(),
            search_index: OnceLock::new(),
            expands,
            expansions,
        })
    }

    /// The release ids that make up `media_id`'s world: the release itself plus every
    /// release that expands it (directly or through another expansion).
    pub fn world(&self, media_id: &str) -> Vec<String> {
        let mut out = vec![media_id.to_string()];
        let mut i = 0;
        while i < out.len() {
            if let Some(kids) = self.expansions.get(&out[i]) {
                for k in kids {
                    if !out.contains(k) {
                        out.push(k.clone());
                    }
                }
            }
            i += 1;
        }
        out
    }

    /// The release that `media_id` expands, if any.
    pub fn expands(&self, media_id: &str) -> Option<&str> {
        self.expands.get(media_id).map(String::as_str)
    }

    /// Direct expansions of a release.
    pub fn expansions(&self, media_id: &str) -> &[String] {
        self.expansions.get(media_id).map(Vec::as_slice).unwrap_or(&[])
    }

    pub fn path(&self) -> &Path {
        &self.path
    }

    /// Runs `f` on a free pooled connection.
    pub fn with<T>(&self, f: impl FnOnce(&Connection) -> CoreResult<T>) -> CoreResult<T> {
        for m in &self.conns {
            match m.try_lock() {
                Ok(g) => return f(&g),
                Err(TryLockError::Poisoned(p)) => return f(&p.into_inner()),
                Err(TryLockError::WouldBlock) => {}
            }
        }
        let i = self.next.fetch_add(1, Ordering::Relaxed) % self.conns.len();
        let g: MutexGuard<'_, Connection> = self.conns[i].lock().unwrap_or_else(|p| p.into_inner());
        f(&g)
    }
}

fn open_readonly(path: &Path) -> CoreResult<Connection> {
    let flags = OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_URI | OpenFlags::SQLITE_OPEN_NO_MUTEX;
    let conn = match Connection::open_with_flags(sqlite_uri(path), flags) {
        Ok(c) => c,
        Err(_) => Connection::open_with_flags(
            path,
            OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX,
        )?,
    };
    conn.execute_batch(
        "PRAGMA query_only = ON;
         PRAGMA cache_size = -32000;
         PRAGMA temp_store = MEMORY;
         PRAGMA mmap_size = 268435456;",
    )?;
    conn.set_prepared_statement_cache_capacity(64);
    Ok(conn)
}

/// `file:` URI with `immutable=1`, so SQLite skips locking entirely.
fn sqlite_uri(path: &Path) -> String {
    let abs = std::path::absolute(path).unwrap_or_else(|_| path.to_path_buf());
    let mut s = abs.to_string_lossy().replace('\\', "/");
    if let Some(rest) = s.strip_prefix("//?/") {
        s = rest.to_string();
    }
    let mut out = String::from("file:");
    out.push_str(if s.starts_with('/') { "//" } else { "///" });
    for b in s.bytes() {
        if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'.' | b'_' | b'~' | b'/' | b':') {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out.push_str("?immutable=1");
    out
}

// ---------------------------------------------------------------- user database

const USER_VERSION: i64 = 1;

/// The reader's own state: settings, spoiler mode, unlocked releases, bookmarks, read
/// tour sections and the visit trail.
pub struct UserDb {
    conn: Mutex<Connection>,
    path: PathBuf,
}

impl UserDb {
    pub fn open(path: impl AsRef<Path>) -> CoreResult<Self> {
        let path = path.as_ref();
        if let Some(dir) = path.parent()
            && !dir.as_os_str().is_empty()
        {
            std::fs::create_dir_all(dir)?;
        }
        let conn = Connection::open(path)?;
        conn.execute_batch(
            "PRAGMA journal_mode = WAL;
             PRAGMA synchronous = NORMAL;
             PRAGMA busy_timeout = 2000;",
        )?;
        migrate(&conn)?;
        Ok(UserDb { conn: Mutex::new(conn), path: path.to_path_buf() })
    }

    /// Wraps an already open connection (the web build keeps the reader's state in an in-memory
    /// database that it saves in the browser). Creates the tables if they are missing.
    pub fn from_connection(conn: Connection, label: &str) -> CoreResult<Self> {
        migrate(&conn)?;
        Ok(UserDb { conn: Mutex::new(conn), path: PathBuf::from(label) })
    }

    pub fn path(&self) -> &Path {
        &self.path
    }

    pub fn with<T>(&self, f: impl FnOnce(&Connection) -> CoreResult<T>) -> CoreResult<T> {
        let g = self.conn.lock().unwrap_or_else(|p| p.into_inner());
        f(&g)
    }

    /// Like [`with`](Self::with), with the connection mutable (for `serialize`).
    pub fn with_mut<T>(&self, f: impl FnOnce(&mut Connection) -> CoreResult<T>) -> CoreResult<T> {
        let mut g = self.conn.lock().unwrap_or_else(|p| p.into_inner());
        f(&mut g)
    }
}

fn migrate(conn: &Connection) -> CoreResult<()> {
    let version: i64 = conn.query_row("PRAGMA user_version", [], |r| r.get(0))?;
    if version > USER_VERSION {
        // Written by a newer build. Leave it alone; the tables we need still exist.
        return Ok(());
    }
    if version < 1 {
        conn.execute_batch(
            "BEGIN;
             CREATE TABLE IF NOT EXISTS state (
               key   TEXT PRIMARY KEY,
               value TEXT NOT NULL
             ) WITHOUT ROWID;
             CREATE TABLE IF NOT EXISTS setting (
               key   TEXT PRIMARY KEY,
               value TEXT NOT NULL
             ) WITHOUT ROWID;
             CREATE TABLE IF NOT EXISTS unlocked_media (
               media_id    TEXT PRIMARY KEY,
               unlocked_at TEXT NOT NULL
             ) WITHOUT ROWID;
             CREATE TABLE IF NOT EXISTS bookmark (
               id         TEXT PRIMARY KEY,
               created_at TEXT NOT NULL
             ) WITHOUT ROWID;
             CREATE TABLE IF NOT EXISTS read_section (
               section_id TEXT PRIMARY KEY,
               read_at    TEXT NOT NULL
             ) WITHOUT ROWID;
             CREATE TABLE IF NOT EXISTS trail (
               id         INTEGER PRIMARY KEY AUTOINCREMENT,
               target     TEXT NOT NULL,
               kind       TEXT NOT NULL,
               name       TEXT NOT NULL,
               visited_at TEXT NOT NULL
             );
             PRAGMA user_version = 1;
             COMMIT;",
        )?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn uri_escapes_spaces() {
        let u = sqlite_uri(Path::new("F:/Desktop/Claude Code/lore#1.db"));
        assert!(u.starts_with("file:///F:/Desktop/Claude%20Code/lore%231.db?immutable=1"), "{u}");
    }
}
