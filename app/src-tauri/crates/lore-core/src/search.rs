//! search (FTS5) and suggest (alias prefix completion).

use crate::common::*;
use crate::entity::tour_mention_from;
use crate::error::{CoreError, CoreResult};
use crate::model::*;
use crate::text::{fold, fts_query, like_escape};
use rusqlite::types::Value as SqlValue;
use rusqlite::{Connection, OptionalExtension, params_from_iter};
use std::collections::{HashMap, HashSet};

/// bm25 weights for: id, kind, type (unindexed), name, aliases, tagline, body, secret.
/// Classified text counts a little less than body text, and far less than names.
const BM25: &str = "bm25(search, 0.0, 0.0, 0.0, 10.0, 6.0, 2.0, 1.0, 0.8)";

/// What ranking and filtering need to know about each FTS row, loaded once per database.
/// Reading this from memory instead of joining `entity` per match keeps searches for
/// common words (thousands of matches) in the low milliseconds.
pub struct SearchIndex {
    rows: HashMap<i64, IndexRow>,
}

struct IndexRow {
    tour: bool,
    /// Entity id, or tour section id.
    id: String,
    /// Entity type, or "tour".
    ty: String,
    /// Tier boost. bm25 is negative (lower is better), so a larger factor ranks higher.
    boost: f64,
    /// Tour rows: the chapter's release.
    media: Option<String>,
}

impl SearchIndex {
    pub fn load(conn: &Connection) -> CoreResult<Self> {
        let mut st = conn.prepare(
            "SELECT s.rowid, s.kind, s.id, s.type, e.tier, ts.id, tc.media_id FROM search s \
             LEFT JOIN entity e ON s.kind = 'entity' AND e.id = s.id \
             LEFT JOIN tour_section ts ON s.kind = 'tour' AND ts.id = s.id \
             LEFT JOIN tour_chapter tc ON tc.id = ts.chapter_id",
        )?;
        let mut rows = HashMap::new();
        let mapped = st.query_map([], |r| {
            Ok((
                r.get::<_, i64>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, String>(2)?,
                r.get::<_, Option<String>>(3)?,
                r.get::<_, Option<i64>>(4)?,
                r.get::<_, Option<String>>(5)?,
                r.get::<_, Option<String>>(6)?,
            ))
        })?;
        for row in mapped {
            let (rowid, kind, id, ty, tier, section, media) = row?;
            let entry = if kind == "tour" {
                // Skip index rows whose section is gone.
                if section.is_none() {
                    continue;
                }
                IndexRow { tour: true, id, ty: "tour".into(), boost: 1.1, media }
            } else {
                let Some(tier) = tier else { continue };
                let boost = match tier {
                    1 => 1.6,
                    2 => 1.35,
                    3 => 1.15,
                    _ => 1.0,
                };
                IndexRow { tour: false, id, ty: ty.unwrap_or_default(), boost, media: None }
            };
            rows.insert(rowid, entry);
        }
        Ok(SearchIndex { rows })
    }
}

pub fn search(
    conn: &Connection,
    index: &SearchIndex,
    a: &SearchArgs,
    world: Option<&[String]>,
) -> CoreResult<SearchResult> {
    if let Some(types) = &a.types {
        for t in types {
            if !is_entity_type(t) {
                return Err(CoreError::bad("search", format!("unknown entity type \"{t}\"")));
            }
        }
    }
    let Some(matcher) = fts_query(&a.q) else {
        return Ok(SearchResult { total: 0, hits: vec![] });
    };
    // Classified text lives in the `secret` column. Unless the reader has cleared spoilers it
    // is excluded from matching with an FTS5 column filter, so it can neither produce a hit
    // nor a snippet.
    let spoilers = a.spoilers.unwrap_or(false);
    let matcher = if spoilers { matcher } else { format!("- secret : ({matcher})") };
    let types: Option<HashSet<&str>> =
        a.types.as_ref().filter(|t| !t.is_empty()).map(|t| t.iter().map(String::as_str).collect());
    let include_tour = a.include_tour.unwrap_or(a.types.is_none());

    // World scope: the entities that appear in it, and its releases (for tour chapters).
    let world_entities: Option<HashSet<String>> = match world {
        Some(w) => {
            let mut p = Vec::new();
            let list = in_list_sql("media_id", w, &mut p);
            let mut st = conn.prepare(&format!("SELECT DISTINCT entity_id FROM appearance WHERE {list}"))?;
            Some(st.query_map(params_from_iter(p.iter()), |r| r.get(0))?.collect::<Result<_, _>>()?)
        }
        None => None,
    };

    // Phase 1: score every match from the index (this also gives the total); keep one page.
    let mut scored: Vec<(f64, i64)> = Vec::new();
    {
        let mut st = conn.prepare_cached(&format!("SELECT search.rowid, {BM25} FROM search WHERE search MATCH ?1"))?;
        let mut rows = st.query([&matcher])?;
        while let Some(r) = rows.next()? {
            let rowid: i64 = r.get(0)?;
            let Some(ix) = index.rows.get(&rowid) else { continue };
            let keep = if ix.tour {
                include_tour
                    && match world {
                        Some(w) => ix.media.as_ref().is_some_and(|m| w.contains(m)),
                        None => true,
                    }
            } else {
                types.as_ref().is_none_or(|t| t.contains(ix.ty.as_str()))
                    && world_entities.as_ref().is_none_or(|w| w.contains(&ix.id))
            };
            if keep {
                let bm25: f64 = r.get(1)?;
                scored.push((bm25 * ix.boost, rowid));
            }
        }
    }
    let total = scored.len() as i64;
    let limit = clamp_limit(a.limit, 30, 200) as usize;
    let offset = a.offset.unwrap_or(0) as usize;
    // Only the page needs ordering: select it, then sort just that slice.
    let cmp = |x: &(f64, i64), y: &(f64, i64)| x.0.total_cmp(&y.0).then(x.1.cmp(&y.1));
    let end = (offset + limit).min(scored.len());
    if end > 0 && end < scored.len() {
        scored.select_nth_unstable_by(end - 1, cmp);
        scored.truncate(end);
    }
    scored.sort_unstable_by(cmp);
    let page: Vec<i64> = scored.iter().skip(offset).take(limit).map(|s| s.1).collect();
    if page.is_empty() {
        return Ok(SearchResult { total, hits: vec![] });
    }

    // Phase 2: snippets and cards for that page only, one seek per row.
    // The snippet is cut here rather than with FTS5's snippet(), which re-runs the whole
    // match for every row and costs far more on prefix queries.
    let terms = crate::text::fts_terms(&a.q);
    let mut text_st = conn.prepare_cached(if spoilers {
        "SELECT name, aliases, tagline, body, secret FROM search WHERE rowid = ?1"
    } else {
        "SELECT name, aliases, tagline, body, NULL FROM search WHERE rowid = ?1"
    })?;
    let mut tour_st = conn.prepare_cached(
        "SELECT s.id, s.chapter_id, c.title, s.title, s.seq, s.date_label \
         FROM tour_section s JOIN tour_chapter c ON c.id = s.chapter_id WHERE s.id = ?1",
    )?;
    let mut hits = Vec::with_capacity(page.len());
    for rowid in page {
        let ix = &index.rows[&rowid];
        let cols: Option<[Option<String>; 5]> = text_st
            .query_row([rowid], |r| Ok([r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?]))
            .optional()?;
        let snippet = cols.map(|c| crate::text::snippet(&c, &terms, 16)).unwrap_or_default();
        if ix.tour {
            if let Some(t) = tour_st.query_row([&ix.id], |r| tour_mention_from(r, 0)).optional()? {
                hits.push(SearchHit { kind: "tour", entity: None, tour: Some(t), snippet });
            }
        } else if let Some(card) = card_by_id(conn, &ix.id)? {
            hits.push(SearchHit { kind: "entity", entity: Some(card), tour: None, snippet });
        }
    }
    Ok(SearchResult { total, hits })
}

pub fn suggest(conn: &Connection, a: &SuggestArgs, world: Option<&[String]>) -> CoreResult<Vec<EntityCard>> {
    let n = fold(&a.q);
    if n.is_empty() {
        return Ok(vec![]);
    }
    let limit = clamp_limit(a.limit, 10, 50);

    // 1. Names that start with the text. A range scan on alias_norm_idx.
    let mut p: Vec<SqlValue> = vec![n.clone().into(), format!("{n}\u{10FFFF}").into()];
    let world_sql = match world {
        Some(w) => format!("AND {}", in_world_sql("e.id", w, &mut p)),
        None => String::new(),
    };
    p.push(limit.into());
    let mut out: Vec<EntityCard> = {
        let mut st = conn.prepare_cached(&format!(
            "SELECT {CARD_COLS} FROM entity e WHERE e.id IN \
               (SELECT entity_id FROM alias WHERE norm >= ? AND norm < ?) {world_sql} \
             ORDER BY e.tier, e.inlinks DESC, e.sort_name LIMIT ?"
        ))?;
        st.query_map(params_from_iter(p.iter()), |r| card_at(r, 0))?.collect::<Result<Vec<_>, _>>()?
    };

    // 2. Names with a later word that starts with the text.
    if (out.len() as i64) < limit {
        let have: HashSet<String> = out.iter().map(|c| c.id.clone()).collect();
        let mut p: Vec<SqlValue> = vec![format!("% {}%", like_escape(&n)).into()];
        let world_sql = match world {
            Some(w) => format!("AND {}", in_world_sql("e.id", w, &mut p)),
            None => String::new(),
        };
        p.push((limit + have.len() as i64).into());
        let mut st = conn.prepare_cached(&format!(
            "SELECT {CARD_COLS} FROM entity e WHERE e.id IN \
               (SELECT entity_id FROM alias WHERE norm LIKE ? ESCAPE '\\') {world_sql} \
             ORDER BY e.tier, e.inlinks DESC, e.sort_name LIMIT ?"
        ))?;
        for c in st.query_map(params_from_iter(p.iter()), |r| card_at(r, 0))? {
            let c = c?;
            if (out.len() as i64) >= limit {
                break;
            }
            if !have.contains(&c.id) {
                out.push(c);
            }
        }
    }
    Ok(out)
}
