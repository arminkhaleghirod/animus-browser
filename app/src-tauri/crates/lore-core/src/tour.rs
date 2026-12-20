//! tour.index, tour.chapter, media.world, timeline and stats.

use crate::common::*;
use crate::entity::{MOMENT_COLS, ROLE_RANK, load_moments, preview_by_id};
use crate::error::{CoreError, CoreResult};
use crate::model::*;
use rusqlite::types::Value as SqlValue;
use rusqlite::{Connection, OptionalExtension, Row, params_from_iter};
use serde_json::Value;
use std::collections::BTreeMap;

const CHAPTER_COLS: &str = "c.id, c.title, c.kind, c.media_id, c.period_label, c.year_start, c.year_end, c.released, \
     c.chrono_sort, c.release_sort, c.protagonists, c.synopsis, c.word_count, c.section_count";

struct RawChapter {
    card: TourChapterCard,
    media_id: Option<String>,
    protagonists: Option<String>,
}

fn raw_chapter(r: &Row<'_>) -> rusqlite::Result<RawChapter> {
    Ok(RawChapter {
        media_id: r.get(3)?,
        protagonists: r.get(10)?,
        card: TourChapterCard {
            id: r.get(0)?,
            title: r.get(1)?,
            kind: r.get(2)?,
            media: None,
            period_label: r.get(4)?,
            year_start: r.get(5)?,
            year_end: r.get(6)?,
            released: r.get(7)?,
            chrono_sort: r.get(8)?,
            release_sort: r.get(9)?,
            protagonists: vec![],
            synopsis: r.get(11)?,
            word_count: r.get(12)?,
            section_count: r.get(13)?,
        },
    })
}

fn finish_chapter(conn: &Connection, raw: RawChapter) -> CoreResult<TourChapterCard> {
    let mut card = raw.card;
    card.media = opt_ref(conn, raw.media_id)?;
    card.protagonists = refs_from_json(conn, raw.protagonists.as_deref())?;
    Ok(card)
}

/// All chapters in story order, or only those whose release is in `world`.
pub fn index(conn: &Connection, world: Option<&[String]>) -> CoreResult<Vec<TourChapterCard>> {
    let mut p: Vec<SqlValue> = Vec::new();
    let wh = match world {
        Some(w) => format!("WHERE {}", in_list_sql("c.media_id", w, &mut p)),
        None => String::new(),
    };
    let raws = {
        let mut st = conn.prepare_cached(&format!(
            "SELECT {CHAPTER_COLS} FROM tour_chapter c {wh} ORDER BY c.chrono_sort, c.release_sort, c.id"
        ))?;
        st.query_map(params_from_iter(p.iter()), raw_chapter)?.collect::<Result<Vec<_>, _>>()?
    };
    raws.into_iter().map(|r| finish_chapter(conn, r)).collect()
}

pub fn chapter(conn: &Connection, id: &str) -> CoreResult<TourChapter> {
    let (raw, threads, sources): (RawChapter, Option<String>, Option<String>) = conn
        .prepare_cached(&format!("SELECT {CHAPTER_COLS}, c.threads, c.sources FROM tour_chapter c WHERE c.id = ?1"))?
        .query_row([id], |r| Ok((raw_chapter(r)?, r.get(14)?, r.get(15)?)))
        .optional()?
        .ok_or_else(|| CoreError::NotFound(format!("no tour chapter with id \"{id}\"")))?;
    let card = finish_chapter(conn, raw)?;

    #[allow(clippy::type_complexity)]
    let raw_sections: Vec<(TourSection, Option<String>, Option<String>)> = {
        let mut st = conn.prepare_cached(
            "SELECT id, seq, title, date_label, year, brief, body, places, featured, word_count \
             FROM tour_section WHERE chapter_id = ?1 ORDER BY seq, id",
        )?;
        st.query_map([id], |r| {
            Ok((
                TourSection {
                    id: r.get(0)?,
                    seq: r.get(1)?,
                    title: r.get(2)?,
                    date_label: r.get(3)?,
                    year: r.get(4)?,
                    brief: r.get(5)?,
                    body: r.get(6)?,
                    places: vec![],
                    featured: vec![],
                    word_count: r.get(9)?,
                },
                r.get(7)?,
                r.get(8)?,
            ))
        })?
        .collect::<Result<Vec<_>, _>>()?
    };
    let mut sections = Vec::with_capacity(raw_sections.len());
    for (mut s, places, featured) in raw_sections {
        s.places = refs_from_json(conn, places.as_deref())?;
        s.featured = refs_from_json(conn, featured.as_deref())?;
        sections.push(s);
    }

    let thread_ids: Vec<String> = match parse_json(threads.as_deref(), Value::Array(vec![])) {
        Value::Array(items) => items
            .iter()
            .filter_map(|v| match v {
                Value::String(s) => Some(s.clone()),
                Value::Object(o) => o.get("id").and_then(Value::as_str).map(str::to_string),
                _ => None,
            })
            .collect(),
        _ => vec![],
    };
    Ok(TourChapter {
        card,
        sections,
        threads: cards_by_ids(conn, &thread_ids)?,
        sources: sources_from_json(sources.as_deref()),
    })
}

// ---------------------------------------------------------------- media.world

pub fn world(
    conn: &Connection,
    id: &str,
    world: &[String],
    parent: Option<&str>,
    expansions: &[String],
) -> CoreResult<MediaWorld> {
    let media = preview_by_id(conn, id)?.ok_or_else(|| CoreError::NotFound(format!("no entity with id \"{id}\"")))?;
    if media.card.ty != "media" {
        return Err(CoreError::bad("media.world", format!("\"{id}\" is a {}, not a release", media.card.ty)));
    }
    let parent = match parent {
        Some(p) => card_by_id(conn, p)?,
        None => None,
    };

    // Expansions, oldest release first.
    let expansions: Vec<EntityCard> = if expansions.is_empty() {
        vec![]
    } else {
        let mut p = Vec::new();
        let w = in_list_sql("e.id", expansions, &mut p);
        let mut st = conn.prepare(&format!(
            "SELECT {CARD_COLS} FROM entity e WHERE {w} \
             ORDER BY json_extract(e.facts, '$.released.year') IS NULL, json_extract(e.facts, '$.released.year'), \
                      json_extract(e.facts, '$.released.month'), json_extract(e.facts, '$.released.day'), e.sort_name"
        ))?;
        st.query_map(params_from_iter(p.iter()), |r| card_at(r, 0))?.collect::<Result<Vec<_>, _>>()?
    };

    let chapters = index(conn, Some(world))?;

    let mut counts = BTreeMap::new();
    {
        let mut p = Vec::new();
        let w = in_list_sql("a.media_id", world, &mut p);
        let mut st = conn.prepare(&format!(
            "SELECT e.type, count(DISTINCT e.id) FROM appearance a JOIN entity e ON e.id = a.entity_id \
             WHERE {w} GROUP BY e.type"
        ))?;
        for row in st.query_map(params_from_iter(p.iter()), |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?)))? {
            let (t, c) = row?;
            counts.insert(t, c);
        }
    }

    let leads = {
        let mut p = Vec::new();
        let w = in_list_sql("a.media_id", world, &mut p);
        let mut st = conn.prepare(&format!(
            "SELECT a.role, a.note, {CARD_COLS} FROM appearance a JOIN entity e ON e.id = a.entity_id \
             WHERE {w} AND a.role IN ('protagonist', 'antagonist') \
             ORDER BY {ROLE_RANK}, e.tier, e.inlinks DESC, e.sort_name"
        ))?;
        let mut seen = std::collections::HashSet::new();
        let mut out = Vec::new();
        for row in st.query_map(params_from_iter(p.iter()), |r| {
            Ok(CastMember { role: r.get(0)?, note: r.get(1)?, entity: card_at(r, 2)? })
        })? {
            let m = row?;
            if seen.insert((m.entity.id.clone(), m.role.clone())) {
                out.push(m);
            }
        }
        out
    };

    Ok(MediaWorld { media, parent, expansions, chapters, counts, leads })
}

// ---------------------------------------------------------------- timeline

pub fn timeline(conn: &Connection, a: &TimelineArgs, world: Option<&[String]>) -> CoreResult<Timeline> {
    let mut wh = vec!["m.sort_key IS NOT NULL".to_string()];
    let mut p: Vec<SqlValue> = Vec::new();
    if let Some(from) = a.from {
        wh.push("m.sort_key >= ?".into());
        p.push((from as f64).into());
    }
    if let Some(to) = a.to {
        wh.push("m.sort_key < ?".into());
        p.push((to as f64 + 1.0).into());
    }
    if let Some(t) = &a.owner_type {
        if !is_entity_type(t) {
            return Err(CoreError::bad("timeline", format!("unknown entity type \"{t}\"")));
        }
        wh.push("o.type = ?".into());
        p.push(t.clone().into());
    }
    if let Some(w) = world {
        // A moment belongs to the world when its release is in the world, or when it names
        // no release and its owner appears in the world.
        let a_sql = in_list_sql("m.media_id", w, &mut p);
        let b_sql = in_world_sql("m.owner_id", w, &mut p);
        wh.push(format!("({a_sql} OR (m.media_id IS NULL AND {b_sql}))"));
    }
    let where_sql = wh.join(" AND ");
    let from = "FROM moment m LEFT JOIN entity o ON o.id = m.owner_id";
    let total: i64 = conn
        .prepare_cached(&format!("SELECT count(*) {from} WHERE {where_sql}"))?
        .query_row(params_from_iter(p.iter()), |r| r.get(0))?;
    let limit = clamp_limit(a.limit, 200, 1000);
    p.push(limit.into());
    p.push(i64::from(a.offset.unwrap_or(0)).into());
    let moments = load_moments(
        conn,
        &format!("SELECT {MOMENT_COLS} {from} WHERE {where_sql} ORDER BY m.sort_key, m.owner_id, m.seq LIMIT ? OFFSET ?"),
        &p,
    )?;
    Ok(Timeline { total, moments })
}

// ---------------------------------------------------------------- stats

pub fn stats(conn: &Connection) -> CoreResult<Stats> {
    let mut by_type: BTreeMap<String, TypeCount> = BTreeMap::new();
    let (mut entities, mut full, mut records) = (0, 0, 0);
    {
        let mut st = conn.prepare("SELECT type, status, count(*) FROM entity GROUP BY type, status")?;
        for row in st.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, i64>(2)?)))? {
            let (t, s, c) = row?;
            entities += c;
            let e = by_type.entry(t).or_default();
            if s == "full" {
                e.full += c;
                full += c;
            } else {
                e.record += c;
                records += c;
            }
        }
    }
    let one = |sql: &str| -> CoreResult<i64> { Ok(conn.query_row(sql, [], |r| r.get(0))?) };
    let meta = |k: &str| -> CoreResult<Option<String>> {
        Ok(conn.query_row("SELECT value FROM meta WHERE key = ?1", [k], |r| r.get(0)).optional()?)
    };
    Ok(Stats {
        entities,
        full,
        records,
        by_type,
        tour_chapters: one("SELECT count(*) FROM tour_chapter")?,
        tour_words: one("SELECT COALESCE(sum(word_count), 0) FROM tour_chapter")?,
        moments: one("SELECT count(*) FROM moment")?,
        relations: one("SELECT count(*) FROM relation")?,
        built_at: meta("built_at")?.unwrap_or_default(),
        wave: meta("content_wave")?.and_then(|v| v.trim().parse().ok()).unwrap_or(0),
    })
}

pub fn meta(conn: &Connection) -> CoreResult<serde_json::Map<String, Value>> {
    let mut st = conn.prepare("SELECT key, value FROM meta ORDER BY key")?;
    let mut out = serde_json::Map::new();
    for row in st.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))? {
        let (k, v) = row?;
        out.insert(k, Value::String(v));
    }
    Ok(out)
}
