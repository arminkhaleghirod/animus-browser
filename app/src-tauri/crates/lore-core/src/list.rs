//! entity.list and entity.facets.

use crate::common::*;
use crate::error::{CoreError, CoreResult};
use crate::model::*;
use crate::text::{fold, like_escape};
use rusqlite::types::Value as SqlValue;
use rusqlite::{Connection, params_from_iter};

const CMD: &str = "entity.list";

/// `world` is the resolved world of `q.media_id`, if one was given.
pub fn list(conn: &Connection, q: &ListQuery, world: Option<&[String]>) -> CoreResult<ListResult> {
    let mut wh: Vec<String> = Vec::new();
    let mut p: Vec<SqlValue> = Vec::new();

    if let Some(t) = &q.ty {
        if !is_entity_type(t) {
            return Err(CoreError::bad(CMD, format!("unknown entity type \"{t}\"")));
        }
        wh.push("e.type = ?".into());
        p.push(t.clone().into());
    }
    if let Some(s) = &q.subtype {
        wh.push("e.subtype = ?".into());
        p.push(s.clone().into());
    }
    if let Some(s) = &q.status {
        if s != "full" && s != "record" {
            return Err(CoreError::bad(CMD, format!("unknown status \"{s}\"")));
        }
        wh.push("e.status = ?".into());
        p.push(s.clone().into());
    }
    if let Some(c) = &q.canon {
        wh.push("e.canon = ?".into());
        p.push(c.clone().into());
    }
    if let Some(world) = world {
        wh.push(in_world_sql("e.id", world, &mut p));
    }
    if let Some(f) = &q.faction_id {
        wh.push(
            "e.id IN (SELECT src FROM relation WHERE dst = ? AND kind IN ('member-of','leader-of','founder-of','part-of'))"
                .into(),
        );
        p.push(f.clone().into());
    }
    if let Some(from) = q.era_from {
        wh.push("e.era_start IS NOT NULL AND COALESCE(e.era_end, e.era_start) >= ?".into());
        p.push(from.into());
    }
    if let Some(to) = q.era_to {
        wh.push("e.era_start IS NOT NULL AND e.era_start <= ?".into());
        p.push(to.into());
    }
    if let Some(t) = q.tier_max {
        wh.push("e.tier <= ?".into());
        p.push(t.into());
    }
    if let Some(l) = &q.letter {
        if l == "#" {
            wh.push("NOT (substr(e.sort_name, 1, 1) BETWEEN 'a' AND 'z')".into());
        } else {
            let folded = fold(l);
            let mut chars = folded.chars();
            match (chars.next(), chars.next()) {
                (Some(c), None) => {
                    wh.push("substr(e.sort_name, 1, 1) = ?".into());
                    p.push(c.to_string().into());
                }
                _ => return Err(CoreError::bad(CMD, "letter must be a single character or \"#\"")),
            }
        }
    }
    if let Some(text) = &q.q {
        let n = fold(text);
        if !n.is_empty() {
            wh.push("e.id IN (SELECT entity_id FROM alias WHERE norm LIKE ? ESCAPE '\\')".into());
            p.push(format!("%{}%", like_escape(&n)).into());
        }
    }

    let order = match q.sort.as_deref() {
        None | Some("tier") => "e.tier, e.sort_name, e.id",
        Some("name") => "e.sort_name, e.id",
        Some("era") => "e.era_start IS NULL, e.era_start, e.era_end, e.sort_name, e.id",
        Some(other) => return Err(CoreError::bad(CMD, format!("unknown sort \"{other}\""))),
    };
    let where_sql = if wh.is_empty() { String::new() } else { format!("WHERE {}", wh.join(" AND ")) };

    let total: i64 = conn
        .prepare_cached(&format!("SELECT count(*) FROM entity e {where_sql}"))?
        .query_row(params_from_iter(p.iter()), |r| r.get(0))?;

    let limit = clamp_limit(q.limit, 60, 500);
    let offset = i64::from(q.offset.unwrap_or(0));
    p.push(limit.into());
    p.push(offset.into());
    let mut st =
        conn.prepare_cached(&format!("SELECT {CARD_COLS} FROM entity e {where_sql} ORDER BY {order} LIMIT ? OFFSET ?"))?;
    let items = st.query_map(params_from_iter(p.iter()), |r| card_at(r, 0))?.collect::<Result<Vec<_>, _>>()?;
    Ok(ListResult { total, items })
}

/// `world` is the resolved world of the optional release: when given, every count and the era
/// range describe only entities that appear in it, and the release counts only its releases.
pub fn facets(conn: &Connection, ty: &str, world: Option<&[String]>) -> CoreResult<Facets> {
    if !is_entity_type(ty) {
        return Err(CoreError::bad("entity.facets", format!("unknown entity type \"{ty}\"")));
    }
    // `e.type = ?1`, plus the world condition with its parameters after the type.
    let mut p: Vec<SqlValue> = vec![ty.to_string().into()];
    let scope = match world {
        Some(w) => format!(" AND {}", in_world_sql("e.id", w, &mut p)),
        None => String::new(),
    };
    let vc = |sql: String| -> CoreResult<Vec<ValueCount>> {
        let mut st = conn.prepare_cached(&sql)?;
        let rows = st
            .query_map(params_from_iter(p.iter()), |r| Ok(ValueCount { value: r.get(0)?, count: r.get(1)? }))?;
        Ok(rows.collect::<Result<Vec<_>, _>>()?)
    };
    let subtypes = vc(format!(
        "SELECT e.subtype, count(*) c FROM entity e WHERE e.type = ?1 AND e.subtype IS NOT NULL{scope} \
         GROUP BY e.subtype ORDER BY c DESC, e.subtype"
    ))?;
    let letters = vc(format!(
        "SELECT CASE WHEN substr(e.sort_name, 1, 1) BETWEEN 'a' AND 'z' THEN substr(e.sort_name, 1, 1) ELSE '#' END l, count(*) \
         FROM entity e WHERE e.type = ?1{scope} GROUP BY l ORDER BY l = '#', l"
    ))?;
    let statuses =
        vc(format!("SELECT e.status, count(*) FROM entity e WHERE e.type = ?1{scope} GROUP BY e.status ORDER BY e.status"))?;

    let media_counts: Vec<(String, i64)> = {
        let mut mp = p.clone();
        let media_scope = match world {
            Some(w) => format!(" AND {}", in_list_sql("a.media_id", w, &mut mp)),
            None => String::new(),
        };
        let mut st = conn.prepare_cached(&format!(
            "SELECT a.media_id, count(*) c FROM appearance a JOIN entity e ON e.id = a.entity_id \
             WHERE e.type = ?1{scope}{media_scope} GROUP BY a.media_id ORDER BY c DESC, a.media_id"
        ))?;
        st.query_map(params_from_iter(mp.iter()), |r| Ok((r.get(0)?, r.get(1)?)))?.collect::<Result<Vec<_>, _>>()?
    };
    let mut media = Vec::with_capacity(media_counts.len());
    for (id, count) in media_counts {
        media.push(MediaCount { media: ref_for_id(conn, &id)?, count });
    }

    let (era_min, era_max): (Option<i64>, Option<i64>) = conn
        .prepare_cached(&format!(
            "SELECT min(e.era_start), max(COALESCE(e.era_end, e.era_start)) FROM entity e WHERE e.type = ?1{scope}"
        ))?
        .query_row(params_from_iter(p.iter()), |r| Ok((r.get(0)?, r.get(1)?)))?;

    Ok(Facets { subtypes, media, letters, statuses, era_min, era_max })
}
