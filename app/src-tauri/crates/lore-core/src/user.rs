//! user.* commands: the reader's own state.

use crate::common::clamp_limit;
use crate::error::{CoreError, CoreResult};
use crate::model::*;
use rusqlite::{Connection, OptionalExtension, params};
use serde_json::Value;

pub const TRAIL_CAP: i64 = 500;
const NOW: &str = "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')";

pub fn get(conn: &Connection) -> CoreResult<UserState> {
    let spoiler_mode: String = conn
        .query_row("SELECT value FROM state WHERE key = 'spoiler_mode'", [], |r| r.get(0))
        .optional()?
        .unwrap_or_else(|| "unset".to_string());
    let strings = |sql: &str| -> CoreResult<Vec<String>> {
        let mut st = conn.prepare_cached(sql)?;
        Ok(st.query_map([], |r| r.get(0))?.collect::<Result<Vec<_>, _>>()?)
    };
    let unlocked_media = strings("SELECT media_id FROM unlocked_media ORDER BY unlocked_at, media_id")?;
    let read_sections = strings("SELECT section_id FROM read_section ORDER BY section_id")?;
    let bookmarks = {
        let mut st = conn.prepare_cached("SELECT id, created_at FROM bookmark ORDER BY created_at DESC, id")?;
        st.query_map([], |r| Ok(Bookmark { id: r.get(0)?, created_at: r.get(1)? }))?.collect::<Result<Vec<_>, _>>()?
    };
    let mut settings = serde_json::Map::new();
    {
        let mut st = conn.prepare_cached("SELECT key, value FROM setting ORDER BY key")?;
        for row in st.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))? {
            let (k, v) = row?;
            settings.insert(k, serde_json::from_str(&v).unwrap_or(Value::String(v)));
        }
    }
    Ok(UserState { spoiler_mode, unlocked_media, bookmarks, read_sections, settings })
}

/// Stores a setting. A null value removes it.
pub fn set_setting(conn: &Connection, a: &SetSettingArgs) -> CoreResult<()> {
    if a.key.trim().is_empty() {
        return Err(CoreError::bad("user.setSetting", "key must not be empty"));
    }
    if a.value.is_null() {
        conn.execute("DELETE FROM setting WHERE key = ?1", [&a.key])?;
    } else {
        let text = serde_json::to_string(&a.value)?;
        conn.execute(
            "INSERT INTO setting (key, value) VALUES (?1, ?2) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            params![a.key, text],
        )?;
    }
    Ok(())
}

pub fn set_spoiler_mode(conn: &Connection, mode: SpoilerMode) -> CoreResult<()> {
    conn.execute(
        "INSERT INTO state (key, value) VALUES ('spoiler_mode', ?1) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        [mode.as_str()],
    )?;
    Ok(())
}

pub fn unlock_media(conn: &Connection, a: &UnlockArgs) -> CoreResult<()> {
    if a.on {
        conn.execute(&format!("INSERT OR IGNORE INTO unlocked_media (media_id, unlocked_at) VALUES (?1, {NOW})"), [&a.media_id])?;
    } else {
        conn.execute("DELETE FROM unlocked_media WHERE media_id = ?1", [&a.media_id])?;
    }
    Ok(())
}

pub fn bookmark(conn: &Connection, a: &BookmarkArgs) -> CoreResult<()> {
    if a.on {
        conn.execute(&format!("INSERT OR IGNORE INTO bookmark (id, created_at) VALUES (?1, {NOW})"), [&a.id])?;
    } else {
        conn.execute("DELETE FROM bookmark WHERE id = ?1", [&a.id])?;
    }
    Ok(())
}

pub fn mark_read(conn: &Connection, a: &MarkReadArgs) -> CoreResult<()> {
    if a.read {
        conn.execute(&format!("INSERT OR IGNORE INTO read_section (section_id, read_at) VALUES (?1, {NOW})"), [&a.section_id])?;
    } else {
        conn.execute("DELETE FROM read_section WHERE section_id = ?1", [&a.section_id])?;
    }
    Ok(())
}

pub fn trail(conn: &Connection, limit: Option<u32>) -> CoreResult<Vec<TrailStep>> {
    let limit = clamp_limit(limit, 50, TRAIL_CAP as u32);
    let mut st = conn.prepare_cached("SELECT id, target, kind, name, visited_at FROM trail ORDER BY id DESC LIMIT ?1")?;
    let rows = st.query_map([limit], |r| {
        Ok(TrailStep { id: r.get(0)?, target: r.get(1)?, kind: r.get(2)?, name: r.get(3)?, visited_at: r.get(4)? })
    })?;
    Ok(rows.collect::<Result<Vec<_>, _>>()?)
}

/// Records a visit. Revisiting the newest step only refreshes its time. The trail keeps
/// the latest `TRAIL_CAP` rows.
pub fn visit(conn: &Connection, target: &str, kind: VisitKind, name: &str) -> CoreResult<()> {
    if target.is_empty() {
        return Err(CoreError::bad("user.visit", "target must not be empty"));
    }
    let last: Option<(i64, String, String)> = conn
        .query_row("SELECT id, target, kind FROM trail ORDER BY id DESC LIMIT 1", [], |r| {
            Ok((r.get(0)?, r.get(1)?, r.get(2)?))
        })
        .optional()?;
    match last {
        Some((id, t, k)) if t == target && k == kind.as_str() => {
            conn.execute(&format!("UPDATE trail SET visited_at = {NOW}, name = ?2 WHERE id = ?1"), params![id, name])?;
        }
        _ => {
            conn.execute(
                &format!("INSERT INTO trail (target, kind, name, visited_at) VALUES (?1, ?2, ?3, {NOW})"),
                params![target, kind.as_str(), name],
            )?;
            conn.execute(
                "DELETE FROM trail WHERE id <= (SELECT id FROM trail ORDER BY id DESC LIMIT 1 OFFSET ?1)",
                [TRAIL_CAP],
            )?;
        }
    }
    Ok(())
}
