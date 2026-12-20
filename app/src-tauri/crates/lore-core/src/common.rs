//! Shared row mapping: entity cards, references and stored JSON values.

use crate::error::CoreResult;
use crate::model::{EntityCard, ImageRef, Ref, Source};
use rusqlite::{Connection, OptionalExtension, Row, params_from_iter};
use serde_json::Value;

/// Card columns of `entity e`, in the order `card_at` reads them (12 columns).
pub const CARD_COLS: &str =
    "e.id, e.type, e.subtype, e.name, e.tagline, e.status, e.canon, e.tier, e.era_start, e.era_end, e.era_label, e.image";
pub const CARD_LEN: usize = 12;

pub fn card_at(row: &Row<'_>, base: usize) -> rusqlite::Result<EntityCard> {
    let image: Option<String> = row.get(base + 11)?;
    Ok(EntityCard {
        id: row.get(base)?,
        ty: row.get(base + 1)?,
        subtype: row.get(base + 2)?,
        name: row.get(base + 3)?,
        tagline: row.get(base + 4)?,
        status: row.get(base + 5)?,
        canon: row.get(base + 6)?,
        tier: row.get(base + 7)?,
        era_start: row.get(base + 8)?,
        era_end: row.get(base + 9)?,
        era_label: row.get(base + 10)?,
        image: image.as_deref().and_then(parse_image),
    })
}

/// `{kind, url?, path?, credit, source_url, license?}` -> ImageRef. Returns None when there
/// is nothing to show.
pub fn parse_image(text: &str) -> Option<ImageRef> {
    let v: Value = serde_json::from_str(text).ok()?;
    let obj = v.as_object()?;
    let s = |k: &str| obj.get(k).and_then(Value::as_str).map(str::to_string);
    let url = s("url").or_else(|| s("path"))?;
    Some(ImageRef {
        kind: s("kind").unwrap_or_else(|| "wiki".to_string()),
        url,
        credit: s("credit"),
        source_url: s("source_url").or_else(|| s("sourceUrl")),
        license: s("license"),
    })
}

/// Parses stored JSON; damaged text degrades to `fallback` instead of failing the call.
pub fn parse_json(text: Option<&str>, fallback: Value) -> Value {
    text.and_then(|t| serde_json::from_str(t).ok()).unwrap_or(fallback)
}

pub fn card_by_id(conn: &Connection, id: &str) -> CoreResult<Option<EntityCard>> {
    let mut st = conn.prepare_cached(&format!("SELECT {CARD_COLS} FROM entity e WHERE e.id = ?1"))?;
    Ok(st.query_row([id], |r| card_at(r, 0)).optional()?)
}

/// Cards for a list of ids, in the given order, skipping ids with no entry.
pub fn cards_by_ids(conn: &Connection, ids: &[String]) -> CoreResult<Vec<EntityCard>> {
    let mut out = Vec::with_capacity(ids.len());
    for id in ids {
        if let Some(c) = card_by_id(conn, id)? {
            out.push(c);
        }
    }
    Ok(out)
}

/// Cards for a set of ids in one query (order unspecified).
pub fn cards_in(conn: &Connection, ids: &[String]) -> CoreResult<Vec<EntityCard>> {
    let mut out = Vec::with_capacity(ids.len());
    for chunk in ids.chunks(500) {
        let marks = vec!["?"; chunk.len()].join(",");
        let mut st = conn.prepare(&format!("SELECT {CARD_COLS} FROM entity e WHERE e.id IN ({marks})"))?;
        let rows = st.query_map(params_from_iter(chunk.iter()), |r| card_at(r, 0))?;
        for r in rows {
            out.push(r?);
        }
    }
    Ok(out)
}

/// Name and type of an entity, if it exists.
pub fn name_type(conn: &Connection, id: &str) -> CoreResult<Option<(String, String)>> {
    let mut st = conn.prepare_cached("SELECT name, type FROM entity WHERE id = ?1")?;
    Ok(st.query_row([id], |r| Ok((r.get(0)?, r.get(1)?))).optional()?)
}

pub fn entity_type(conn: &Connection, id: &str) -> CoreResult<Option<String>> {
    let mut st = conn.prepare_cached("SELECT type FROM entity WHERE id = ?1")?;
    Ok(st.query_row([id], |r| r.get(0)).optional()?)
}

/// A Ref for a bare entity id. Unknown ids keep the id as the name and get no type.
pub fn ref_for_id(conn: &Connection, id: &str) -> CoreResult<Ref> {
    Ok(match name_type(conn, id)? {
        Some((name, ty)) => Ref { id: Some(id.to_string()), name, ty: Some(ty) },
        None => Ref { id: Some(id.to_string()), name: id.to_string(), ty: None },
    })
}

pub fn opt_ref(conn: &Connection, id: Option<String>) -> CoreResult<Option<Ref>> {
    match id {
        Some(id) if !id.is_empty() => Ok(Some(ref_for_id(conn, &id)?)),
        _ => Ok(None),
    }
}

/// A stored reference value: a bare id string, or an object `{id?, name}`.
pub fn ref_from_value(conn: &Connection, v: &Value) -> CoreResult<Option<Ref>> {
    match v {
        Value::String(id) if !id.is_empty() => Ok(Some(ref_for_id(conn, id)?)),
        Value::Object(map) => {
            let id = map.get("id").and_then(Value::as_str).map(str::to_string);
            let name = map.get("name").and_then(Value::as_str).map(str::to_string);
            match (id, name) {
                (Some(id), Some(name)) => {
                    let ty = entity_type(conn, &id)?;
                    Ok(Some(Ref { id: Some(id), name, ty }))
                }
                (Some(id), None) => Ok(Some(ref_for_id(conn, &id)?)),
                (None, Some(name)) => Ok(Some(Ref { id: None, name, ty: None })),
                (None, None) => Ok(None),
            }
        }
        _ => Ok(None),
    }
}

pub fn refs_from_json(conn: &Connection, text: Option<&str>) -> CoreResult<Vec<Ref>> {
    let v = parse_json(text, Value::Array(vec![]));
    let mut out = Vec::new();
    if let Value::Array(items) = v {
        for item in &items {
            if let Some(r) = ref_from_value(conn, item)? {
                out.push(r);
            }
        }
    }
    Ok(out)
}

/// Walks a stored JSON value and adds `type` to every `{id, name}` reference whose id exists.
pub fn resolve_refs_in(conn: &Connection, v: &mut Value) -> CoreResult<()> {
    match v {
        Value::Object(map) => {
            let is_ref = map.get("name").is_some_and(Value::is_string)
                && map.keys().all(|k| k == "id" || k == "name" || k == "type");
            if is_ref {
                if let Some(id) = map.get("id").and_then(Value::as_str).map(str::to_string)
                    && let Some(ty) = entity_type(conn, &id)?
                {
                    map.insert("type".to_string(), Value::String(ty));
                }
            } else {
                for child in map.values_mut() {
                    resolve_refs_in(conn, child)?;
                }
            }
        }
        Value::Array(items) => {
            for child in items.iter_mut() {
                resolve_refs_in(conn, child)?;
            }
        }
        _ => {}
    }
    Ok(())
}

pub fn sources_from_json(text: Option<&str>) -> Vec<Source> {
    let v = parse_json(text, Value::Array(vec![]));
    let Value::Array(items) = v else { return vec![] };
    items
        .iter()
        .filter_map(|it| {
            let o = it.as_object()?;
            let s = |k: &str| o.get(k).and_then(Value::as_str).unwrap_or("").to_string();
            let url = s("url");
            let title = s("title");
            if url.is_empty() && title.is_empty() {
                return None;
            }
            Some(Source { title, url, site: s("site") })
        })
        .collect()
}

/// `col IN (entities appearing in any release of the world)`, pushing the bind values.
/// Uses plain `?` placeholders.
pub fn in_world_sql(col: &str, world: &[String], params: &mut Vec<rusqlite::types::Value>) -> String {
    let marks = vec!["?"; world.len().max(1)].join(",");
    if world.is_empty() {
        params.push(rusqlite::types::Value::Null);
    }
    for w in world {
        params.push(w.clone().into());
    }
    format!("{col} IN (SELECT entity_id FROM appearance WHERE media_id IN ({marks}))")
}

/// `col IN (?, ?, ...)` over the given values.
pub fn in_list_sql(col: &str, values: &[String], params: &mut Vec<rusqlite::types::Value>) -> String {
    let marks = vec!["?"; values.len().max(1)].join(",");
    if values.is_empty() {
        params.push(rusqlite::types::Value::Null);
    }
    for v in values {
        params.push(v.clone().into());
    }
    format!("{col} IN ({marks})")
}

/// Clamps an optional page size into `1..=max`.
pub fn clamp_limit(limit: Option<u32>, default: u32, max: u32) -> i64 {
    i64::from(limit.unwrap_or(default).clamp(1, max))
}
