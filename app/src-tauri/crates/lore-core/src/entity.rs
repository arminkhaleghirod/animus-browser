//! entity.get, entity.preview and the shared moment loader.

use crate::common::*;
use crate::error::{CoreError, CoreResult};
use crate::model::*;
use rusqlite::{Connection, OptionalExtension, Row};
use serde_json::Value;

pub const SYMMETRIC: &[&str] = &[
    "sibling-of", "spouse-of", "partner-of", "relative-of", "ally-of", "friend-of", "rival-of", "enemy-of",
];

pub fn is_symmetric(kind: &str) -> bool {
    SYMMETRIC.contains(&kind)
}

/// Display group of a relation kind: family, bonds, deeds, groups, places, things, then the rest.
pub fn kind_group(kind: &str) -> u8 {
    match kind {
        "child-of" | "parent-of" | "sibling-of" | "spouse-of" | "partner-of" | "ancestor-of" | "descendant-of"
        | "relative-of" => 0,
        "mentor-of" | "student-of" | "ally-of" | "friend-of" | "rival-of" | "enemy-of" | "served" | "commanded" => 1,
        "killed" | "betrayed" | "rescued" => 2,
        "member-of" | "leader-of" | "founder-of" | "part-of" | "successor-of" | "predecessor-of" => 3,
        "born-in" | "died-in" | "lived-in" | "ruled" | "based-in" | "located-in" | "occurred-at" => 4,
        "wielded" | "created" | "owner-of" => 5,
        "participated-in" => 6,
        "reincarnation-of" | "alias-of" => 7,
        "about" => 8,
        _ => 9,
    }
}

pub fn preview_by_id(conn: &Connection, id: &str) -> CoreResult<Option<EntityPreview>> {
    let mut st = conn.prepare_cached(&format!("SELECT {CARD_COLS}, e.summary FROM entity e WHERE e.id = ?1"))?;
    Ok(st
        .query_row([id], |r| Ok(EntityPreview { card: card_at(r, 0)?, summary: r.get(CARD_LEN)? }))
        .optional()?)
}

pub fn preview(conn: &Connection, ids: &[String]) -> CoreResult<Vec<EntityPreview>> {
    if ids.len() > 500 {
        return Err(CoreError::bad("entity.preview", "at most 500 ids per call"));
    }
    let mut out = Vec::with_capacity(ids.len());
    for id in ids {
        if let Some(p) = preview_by_id(conn, id)? {
            out.push(p);
        }
    }
    Ok(out)
}

// ---------------------------------------------------------------- moments

pub const MOMENT_COLS: &str = "m.id, m.owner_id, o.name, o.type, m.year, m.month, m.day, m.circa, m.label, m.text, \
     m.media_id, m.place_id, m.certainty, m.spoiler, m.spoiler_media";

struct RawMoment {
    id: i64,
    owner_id: String,
    owner_name: Option<String>,
    owner_type: Option<String>,
    year: Option<i64>,
    month: Option<i64>,
    day: Option<i64>,
    circa: i64,
    label: Option<String>,
    text: String,
    media_id: Option<String>,
    place_id: Option<String>,
    certainty: String,
    spoiler: String,
    spoiler_media: Option<String>,
}

fn raw_moment(r: &Row<'_>) -> rusqlite::Result<RawMoment> {
    Ok(RawMoment {
        id: r.get(0)?,
        owner_id: r.get(1)?,
        owner_name: r.get(2)?,
        owner_type: r.get(3)?,
        year: r.get(4)?,
        month: r.get(5)?,
        day: r.get(6)?,
        circa: r.get(7)?,
        label: r.get(8)?,
        text: r.get(9)?,
        media_id: r.get(10)?,
        place_id: r.get(11)?,
        certainty: r.get(12)?,
        spoiler: r.get(13)?,
        spoiler_media: r.get(14)?,
    })
}

fn finish_moment(conn: &Connection, m: RawMoment) -> CoreResult<Moment> {
    let mut st = conn.prepare_cached(
        "SELECT mr.entity_id, e.name, e.type FROM moment_ref mr LEFT JOIN entity e ON e.id = mr.entity_id \
         WHERE mr.moment_id = ?1 ORDER BY (mr.entity_id = ?2) DESC, e.tier, e.sort_name",
    )?;
    let refs = st
        .query_map(rusqlite::params![m.id, m.owner_id], |r| {
            let id: String = r.get(0)?;
            let name: Option<String> = r.get(1)?;
            let ty: Option<String> = r.get(2)?;
            Ok(Ref { name: name.unwrap_or_else(|| id.clone()), id: Some(id), ty })
        })?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(Moment {
        id: m.id,
        owner: Ref { name: m.owner_name.unwrap_or_else(|| m.owner_id.clone()), id: Some(m.owner_id), ty: m.owner_type },
        year: m.year,
        month: m.month,
        day: m.day,
        circa: m.circa != 0,
        label: m.label,
        text: m.text,
        media: opt_ref(conn, m.media_id)?,
        place: opt_ref(conn, m.place_id)?,
        certainty: m.certainty,
        spoiler: m.spoiler,
        spoiler_media: opt_ref(conn, m.spoiler_media)?,
        refs,
    })
}

/// Runs a moment query whose select list is `MOMENT_COLS` (with `moment m LEFT JOIN entity o`).
pub fn load_moments(conn: &Connection, sql: &str, params: &[rusqlite::types::Value]) -> CoreResult<Vec<Moment>> {
    let raws = {
        let mut st = conn.prepare_cached(sql)?;
        st.query_map(rusqlite::params_from_iter(params.iter()), raw_moment)?.collect::<Result<Vec<_>, _>>()?
    };
    raws.into_iter().map(|m| finish_moment(conn, m)).collect()
}

// ---------------------------------------------------------------- entity.get

struct RawEntity {
    preview: EntityPreview,
    facts: Option<String>,
    sections: Option<String>,
    trivia: Option<String>,
    sources: Option<String>,
    wiki_title: Option<String>,
    wiki_url: Option<String>,
    word_count: i64,
}

pub fn get(conn: &Connection, id: &str) -> CoreResult<EntityDetail> {
    let raw = {
        let mut st = conn.prepare_cached(&format!(
            "SELECT {CARD_COLS}, e.summary, e.facts, e.sections, e.trivia, e.sources, e.wiki_title, e.wiki_url, e.word_count \
             FROM entity e WHERE e.id = ?1"
        ))?;
        st.query_row([id], |r| {
            let b = CARD_LEN;
            Ok(RawEntity {
                preview: EntityPreview { card: card_at(r, 0)?, summary: r.get(b)? },
                facts: r.get(b + 1)?,
                sections: r.get(b + 2)?,
                trivia: r.get(b + 3)?,
                sources: r.get(b + 4)?,
                wiki_title: r.get(b + 5)?,
                wiki_url: r.get(b + 6)?,
                word_count: r.get(b + 7)?,
            })
        })
        .optional()?
        .ok_or_else(|| CoreError::NotFound(format!("no entity with id \"{id}\"")))?
    };

    let mut facts = parse_json(raw.facts.as_deref(), Value::Object(Default::default()));
    if !facts.is_object() {
        facts = Value::Object(Default::default());
    }
    resolve_refs_in(conn, &mut facts)?;

    let relations = relations(conn, id)?;
    let (mentioned_by, mentioned_by_total) = mentioned_by(conn, id)?;
    let (threads, theories) = threads_and_theories(conn, id)?;
    let (cast, cast_total) = if raw.preview.card.ty == "media" { cast(conn, id, 400)? } else { (Vec::new(), 0) };

    Ok(EntityDetail {
        aliases: aliases(conn, id, &raw.preview.card.name)?,
        facts,
        sections: sections(conn, raw.sections.as_deref())?,
        trivia: trivia(raw.trivia.as_deref()),
        moments: load_moments(
            conn,
            &format!(
                "SELECT {MOMENT_COLS} FROM moment m LEFT JOIN entity o ON o.id = m.owner_id \
                 WHERE m.owner_id = ?1 ORDER BY m.seq, m.id"
            ),
            &[id.to_string().into()],
        )?,
        relations,
        appearances: appearances(conn, id)?,
        cast,
        cast_total,
        mentioned_by,
        mentioned_by_total,
        tour_mentions: tour_mentions(conn, id)?,
        threads,
        theories,
        assets: assets(conn, id)?,
        sources: sources_from_json(raw.sources.as_deref()),
        wiki_title: raw.wiki_title,
        wiki_url: raw.wiki_url,
        word_count: raw.word_count,
        preview: raw.preview,
    })
}

fn aliases(conn: &Connection, id: &str, name: &str) -> CoreResult<Vec<String>> {
    let mut st = conn.prepare_cached(
        "SELECT alias FROM alias WHERE entity_id = ?1 AND kind <> 'name' \
         ORDER BY CASE kind WHEN 'alias' THEN 0 ELSE 1 END, norm",
    )?;
    let mut out: Vec<String> = Vec::new();
    for a in st.query_map([id], |r| r.get::<_, String>(0))? {
        let a = a?;
        if a != name && !out.contains(&a) {
            out.push(a);
        }
    }
    Ok(out)
}

fn sections(conn: &Connection, text: Option<&str>) -> CoreResult<Vec<Section>> {
    let Value::Array(items) = parse_json(text, Value::Array(vec![])) else { return Ok(vec![]) };
    let mut out = Vec::with_capacity(items.len());
    for it in &items {
        let Some(o) = it.as_object() else { continue };
        let s = |k: &str| o.get(k).and_then(Value::as_str).map(str::to_string);
        let mut media = Vec::new();
        if let Some(Value::Array(ms)) = o.get("media") {
            for m in ms {
                if let Some(r) = ref_from_value(conn, m)? {
                    media.push(r);
                }
            }
        }
        let spoiler_media = match o.get("spoiler_media").or_else(|| o.get("spoilerMedia")) {
            Some(v) => ref_from_value(conn, v)?,
            None => None,
        };
        out.push(Section {
            heading: s("heading").unwrap_or_default(),
            body: s("body").unwrap_or_default(),
            media,
            certainty: s("certainty").unwrap_or_else(|| "canon".into()),
            spoiler: s("spoiler").unwrap_or_else(|| "none".into()),
            spoiler_media,
        });
    }
    Ok(out)
}

fn trivia(text: Option<&str>) -> Vec<Trivia> {
    let Value::Array(items) = parse_json(text, Value::Array(vec![])) else { return vec![] };
    items
        .iter()
        .filter_map(|it| {
            let o = it.as_object()?;
            let s = |k: &str| o.get(k).and_then(Value::as_str).map(str::to_string);
            Some(Trivia {
                text: s("text")?,
                kind: s("kind").unwrap_or_else(|| "continuity".into()),
                certainty: s("certainty").unwrap_or_else(|| "canon".into()),
            })
        })
        .collect()
}

pub fn relations(conn: &Connection, id: &str) -> CoreResult<Vec<RelationView>> {
    struct Raw {
        view: RelationView,
        spoiler_media: Option<String>,
        sort_name: String,
    }
    let raws = {
        let cols = format!(
            "r.id, r.kind, r.src_label, r.dst_label, r.note, r.certainty, r.spoiler, r.spoiler_media, \
             r.from_year, r.until_year, r.origin, e.sort_name, {CARD_COLS}"
        );
        let mut st = conn.prepare_cached(&format!(
            "SELECT 1, {cols} FROM relation r JOIN entity e ON e.id = r.dst WHERE r.src = ?1 \
             UNION ALL \
             SELECT 0, {cols} FROM relation r JOIN entity e ON e.id = r.src WHERE r.dst = ?1 AND r.src <> ?1"
        ))?;
        st.query_map([id], |r| {
            let is_out: i64 = r.get(0)?;
            let kind: String = r.get(2)?;
            let src_label: Option<String> = r.get(3)?;
            let dst_label: Option<String> = r.get(4)?;
            let direction = if is_symmetric(&kind) {
                "both"
            } else if is_out == 1 {
                "out"
            } else {
                "in"
            };
            // From this entity's page, the label describes the other entity.
            let label = if is_out == 1 { dst_label } else { src_label };
            Ok(Raw {
                spoiler_media: r.get(8)?,
                sort_name: r.get(12)?,
                view: RelationView {
                    id: r.get(1)?,
                    kind,
                    direction,
                    other: card_at(r, 13)?,
                    label,
                    note: r.get(5)?,
                    certainty: r.get(6)?,
                    spoiler: r.get(7)?,
                    spoiler_media: None,
                    from_year: r.get(9)?,
                    until_year: r.get(10)?,
                    origin: r.get(11)?,
                },
            })
        })?
        .collect::<Result<Vec<_>, _>>()?
    };
    let mut keyed = Vec::with_capacity(raws.len());
    for mut raw in raws {
        raw.view.spoiler_media = opt_ref(conn, raw.spoiler_media.take())?;
        let key = (kind_group(&raw.view.kind), raw.view.other.tier, raw.sort_name, raw.view.kind.clone(), raw.view.id);
        keyed.push((key, raw.view));
    }
    keyed.sort_by(|a, b| a.0.cmp(&b.0));
    Ok(keyed.into_iter().map(|(_, v)| v).collect())
}

pub const ROLE_RANK: &str = "CASE a.role WHEN 'protagonist' THEN 0 WHEN 'antagonist' THEN 1 WHEN 'main-setting' THEN 2 \
     WHEN 'major' THEN 2 WHEN 'setting' THEN 3 WHEN 'supporting' THEN 3 WHEN 'minor' THEN 4 WHEN 'cameo' THEN 5 \
     WHEN 'mentioned' THEN 6 WHEN 'appears' THEN 7 ELSE 8 END";

fn appearances(conn: &Connection, id: &str) -> CoreResult<Vec<AppearanceView>> {
    let mut st = conn.prepare_cached(&format!(
        "SELECT a.role, a.note, {CARD_COLS} FROM appearance a JOIN entity e ON e.id = a.media_id \
         WHERE a.entity_id = ?1 \
         ORDER BY json_extract(e.facts, '$.released.year') IS NULL, json_extract(e.facts, '$.released.year'), \
                  json_extract(e.facts, '$.released.month'), json_extract(e.facts, '$.released.day'), e.sort_name"
    ))?;
    let rows = st.query_map([id], |r| Ok(AppearanceView { role: r.get(0)?, note: r.get(1)?, media: card_at(r, 2)? }))?;
    Ok(rows.collect::<Result<Vec<_>, _>>()?)
}

fn cast(conn: &Connection, media_id: &str, cap: i64) -> CoreResult<(Vec<CastMember>, i64)> {
    let total: i64 =
        conn.prepare_cached("SELECT count(*) FROM appearance WHERE media_id = ?1")?.query_row([media_id], |r| r.get(0))?;
    let mut st = conn.prepare_cached(&format!(
        "SELECT a.role, a.note, {CARD_COLS} FROM appearance a JOIN entity e ON e.id = a.entity_id \
         WHERE a.media_id = ?1 ORDER BY {ROLE_RANK}, e.tier, e.inlinks DESC, e.sort_name LIMIT ?2"
    ))?;
    let rows = st.query_map(rusqlite::params![media_id, cap], |r| {
        Ok(CastMember { role: r.get(0)?, note: r.get(1)?, entity: card_at(r, 2)? })
    })?;
    Ok((rows.collect::<Result<Vec<_>, _>>()?, total))
}

fn mentioned_by(conn: &Connection, id: &str) -> CoreResult<(Vec<EntityCard>, i64)> {
    const SET: &str = "WITH rel(oid) AS (SELECT dst FROM relation WHERE src = ?1 UNION SELECT src FROM relation WHERE dst = ?1), \
         m(sid) AS (SELECT DISTINCT src FROM mention WHERE dst = ?1 AND src <> ?1 AND src NOT IN (SELECT oid FROM rel))";
    let total: i64 = conn
        .prepare_cached(&format!("{SET} SELECT count(*) FROM m JOIN entity e ON e.id = m.sid"))?
        .query_row([id], |r| r.get(0))?;
    let mut st = conn.prepare_cached(&format!(
        "{SET} SELECT {CARD_COLS} FROM m JOIN entity e ON e.id = m.sid \
         ORDER BY e.tier, e.inlinks DESC, e.sort_name LIMIT 60"
    ))?;
    let items = st.query_map([id], |r| card_at(r, 0))?.collect::<Result<Vec<_>, _>>()?;
    Ok((items, total))
}

fn tour_mentions(conn: &Connection, id: &str) -> CoreResult<Vec<TourMention>> {
    let mut st = conn.prepare_cached(
        "SELECT s.id, s.chapter_id, c.title, s.title, s.seq, s.date_label \
         FROM tour_ref t JOIN tour_section s ON s.id = t.section_id JOIN tour_chapter c ON c.id = s.chapter_id \
         WHERE t.entity_id = ?1 ORDER BY c.chrono_sort, s.seq",
    )?;
    let rows = st.query_map([id], |r| tour_mention_from(r, 0))?;
    Ok(rows.collect::<Result<Vec<_>, _>>()?)
}

/// Reads `section id, chapter id, chapter title, section title, seq, date label` from column `b`.
pub fn tour_mention_from(r: &Row<'_>, b: usize) -> rusqlite::Result<TourMention> {
    Ok(TourMention {
        section_id: r.get(b)?,
        chapter_id: r.get(b + 1)?,
        chapter_title: r.get(b + 2)?,
        section_title: r.get(b + 3)?,
        seq: r.get(b + 4)?,
        date_label: r.get(b + 5)?,
    })
}

fn threads_and_theories(conn: &Connection, id: &str) -> CoreResult<(Vec<EntityCard>, Vec<EntityCard>)> {
    let mut st = conn.prepare_cached(&format!(
        "SELECT {CARD_COLS} FROM entity e WHERE e.type IN ('thread','theory') AND e.id <> ?1 AND e.id IN ( \
           SELECT src FROM relation WHERE dst = ?1 AND kind = 'about' \
           UNION SELECT dst FROM relation WHERE src = ?1 AND kind = 'about' \
           UNION SELECT m.owner_id FROM moment_ref mr JOIN moment m ON m.id = mr.moment_id WHERE mr.entity_id = ?1 \
           UNION SELECT src FROM mention WHERE dst = ?1) \
         ORDER BY e.tier, e.inlinks DESC, e.sort_name"
    ))?;
    let mut threads = Vec::new();
    let mut theories = Vec::new();
    for c in st.query_map([id], |r| card_at(r, 0))? {
        let c = c?;
        if c.ty == "thread" { threads.push(c) } else { theories.push(c) }
    }
    Ok((threads, theories))
}

fn assets(conn: &Connection, id: &str) -> CoreResult<Vec<Asset>> {
    let mut st = conn.prepare_cached(
        "SELECT id, path, title, author, license, license_url, source_url, width, height, caption \
         FROM asset WHERE entity_id = ?1 ORDER BY sort, id",
    )?;
    let rows = st.query_map([id], |r| {
        Ok(Asset {
            id: r.get(0)?,
            path: r.get(1)?,
            title: r.get(2)?,
            author: r.get(3)?,
            license: r.get(4)?,
            license_url: r.get(5)?,
            source_url: r.get(6)?,
            width: r.get(7)?,
            height: r.get(8)?,
            caption: r.get(9)?,
        })
    })?;
    Ok(rows.collect::<Result<Vec<_>, _>>()?)
}
