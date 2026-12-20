//! graph.neighbors, graph.path and graph.media.

use crate::common::*;
use crate::entity::ROLE_RANK;
use crate::error::{CoreError, CoreResult};
use crate::model::*;
use rusqlite::types::Value as SqlValue;
use rusqlite::{Connection, OptionalExtension, params_from_iter};
use std::collections::{HashMap, HashSet, VecDeque};

/// kind / certainty filter on `relation r`, with plain `?` placeholders.
struct RelFilter {
    sql: String,
    params: Vec<SqlValue>,
}

impl RelFilter {
    fn new(kinds: Option<&Vec<String>>, certainty: Option<&Vec<String>>) -> Self {
        let mut parts = Vec::new();
        let mut params = Vec::new();
        if let Some(k) = kinds.filter(|k| !k.is_empty()) {
            parts.push(in_list_sql("r.kind", k, &mut params));
        }
        if let Some(c) = certainty.filter(|c| !c.is_empty()) {
            parts.push(in_list_sql("r.certainty", c, &mut params));
        }
        let sql = parts.iter().map(|p| format!(" AND {p}")).collect::<String>();
        RelFilter { sql, params }
    }
}

/// Typed neighbours of `id`, most prominent first, at most `limit`.
fn top_neighbours(
    conn: &Connection,
    id: &str,
    f: &RelFilter,
    world: Option<&[String]>,
    limit: i64,
) -> CoreResult<Vec<String>> {
    let mut p: Vec<SqlValue> = vec![id.to_string().into()];
    p.extend(f.params.iter().cloned());
    p.push(id.to_string().into());
    p.extend(f.params.iter().cloned());
    p.push(id.to_string().into());
    let world_sql = match world {
        Some(w) => format!("AND {}", in_world_sql("e.id", w, &mut p)),
        None => String::new(),
    };
    p.push(limit.into());
    let sql = format!(
        "SELECT e.id FROM ( \
           SELECT r.dst AS o FROM relation r WHERE r.src = ?{f} \
           UNION SELECT r.src FROM relation r WHERE r.dst = ?{f}) x \
         JOIN entity e ON e.id = x.o WHERE e.id <> ? {world_sql} \
         ORDER BY e.tier, e.inlinks DESC, e.sort_name LIMIT ?",
        f = f.sql
    );
    let mut st = conn.prepare_cached(&sql)?;
    let ids = st.query_map(params_from_iter(p.iter()), |r| r.get::<_, String>(0))?.collect::<Result<Vec<_>, _>>()?;
    Ok(ids)
}

/// Untyped mention neighbours of `id` (both directions), most prominent first.
fn mention_neighbours(conn: &Connection, id: &str, world: Option<&[String]>, limit: i64) -> CoreResult<Vec<String>> {
    let mut p: Vec<SqlValue> = vec![id.to_string().into(), id.to_string().into(), id.to_string().into()];
    let world_sql = match world {
        Some(w) => format!("AND {}", in_world_sql("e.id", w, &mut p)),
        None => String::new(),
    };
    p.push(limit.into());
    let sql = format!(
        "SELECT e.id FROM (SELECT dst AS o FROM mention WHERE src = ? UNION SELECT src FROM mention WHERE dst = ?) x \
         JOIN entity e ON e.id = x.o WHERE e.id <> ? {world_sql} \
         ORDER BY e.tier, e.inlinks DESC, e.sort_name LIMIT ?"
    );
    let mut st = conn.prepare_cached(&sql)?;
    let ids = st.query_map(params_from_iter(p.iter()), |r| r.get::<_, String>(0))?.collect::<Result<Vec<_>, _>>()?;
    Ok(ids)
}

/// Typed relations among a node set, as edges (labels from src's point of view).
fn edges_among(conn: &Connection, ids: &[String], f: &RelFilter) -> CoreResult<Vec<GraphEdge>> {
    let mut p: Vec<SqlValue> = Vec::new();
    let a = in_list_sql("r.src", ids, &mut p);
    let b = in_list_sql("r.dst", ids, &mut p);
    p.extend(f.params.iter().cloned());
    let sql = format!(
        "SELECT r.src, r.dst, r.kind, r.certainty, r.spoiler, r.spoiler_media, r.dst_label \
         FROM relation r WHERE {a} AND {b}{} ORDER BY r.id",
        f.sql
    );
    let mut st = conn.prepare(&sql)?;
    let edges = st
        .query_map(params_from_iter(p.iter()), |r| {
            Ok(GraphEdge {
                src: r.get(0)?,
                dst: r.get(1)?,
                kind: r.get(2)?,
                certainty: r.get(3)?,
                spoiler: r.get(4)?,
                spoiler_media_id: r.get(5)?,
                label: r.get(6)?,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(edges)
}

fn mention_edges_among(conn: &Connection, ids: &[String]) -> CoreResult<Vec<GraphEdge>> {
    let mut p: Vec<SqlValue> = Vec::new();
    let a = in_list_sql("src", ids, &mut p);
    let b = in_list_sql("dst", ids, &mut p);
    let sql = format!("SELECT src, dst FROM mention WHERE {a} AND {b} AND src <> dst GROUP BY src, dst ORDER BY src, dst");
    let mut st = conn.prepare(&sql)?;
    let edges = st
        .query_map(params_from_iter(p.iter()), |r| {
            Ok(GraphEdge {
                src: r.get(0)?,
                dst: r.get(1)?,
                kind: "mention".into(),
                certainty: "canon".into(),
                spoiler: "none".into(),
                spoiler_media_id: None,
                label: None,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(edges)
}

/// Cards for `ids`, returned in the order of `ids`.
fn ordered_cards(conn: &Connection, ids: &[String]) -> CoreResult<Vec<EntityCard>> {
    let mut by_id: HashMap<String, EntityCard> = cards_in(conn, ids)?.into_iter().map(|c| (c.id.clone(), c)).collect();
    Ok(ids.iter().filter_map(|i| by_id.remove(i)).collect())
}

pub fn neighbors(conn: &Connection, a: &NeighborsArgs, world: Option<&[String]>) -> CoreResult<Graph> {
    if card_by_id(conn, &a.id)?.is_none() {
        return Err(CoreError::NotFound(format!("no entity with id \"{}\"", a.id)));
    }
    let depth = a.depth.unwrap_or(1);
    if !(1..=2).contains(&depth) {
        return Err(CoreError::bad("graph.neighbors", "depth must be 1 or 2"));
    }
    let limit = clamp_limit(a.limit, 80, 500);
    let f = RelFilter::new(a.kinds.as_ref(), a.certainty.as_ref());

    // Ranked candidate list: centre, typed level 1, mention level 1, typed level 2.
    let mut kept: Vec<String> = vec![a.id.clone()];
    let mut seen: HashSet<String> = kept.iter().cloned().collect();
    let room = |kept: &Vec<String>| limit - kept.len() as i64;

    let level1 = top_neighbours(conn, &a.id, &f, world, limit)?;
    for id in &level1 {
        if room(&kept) <= 0 {
            break;
        }
        if seen.insert(id.clone()) {
            kept.push(id.clone());
        }
    }
    let typed_level1: Vec<String> = kept[1..].to_vec();

    if a.mentions.unwrap_or(false) && room(&kept) > 0 {
        for id in mention_neighbours(conn, &a.id, world, limit)? {
            if room(&kept) <= 0 {
                break;
            }
            if seen.insert(id.clone()) {
                kept.push(id);
            }
        }
    }

    if depth == 2 && room(&kept) > 0 {
        // Gather each typed neighbour's own top neighbours, then keep the most prominent.
        let mut cand: Vec<String> = Vec::new();
        let mut cand_seen: HashSet<String> = HashSet::new();
        for n in &typed_level1 {
            for id in top_neighbours(conn, n, &f, world, limit)? {
                if !seen.contains(&id) && cand_seen.insert(id.clone()) {
                    cand.push(id);
                }
            }
        }
        if !cand.is_empty() {
            let mut cards = cards_in(conn, &cand)?;
            let inl = inlinks(conn, &cand)?;
            cards.sort_by(|x, y| {
                x.tier
                    .cmp(&y.tier)
                    .then_with(|| inl.get(&y.id).unwrap_or(&0).cmp(inl.get(&x.id).unwrap_or(&0)))
                    .then_with(|| x.name.cmp(&y.name))
            });
            for c in cards {
                if room(&kept) <= 0 {
                    break;
                }
                if seen.insert(c.id.clone()) {
                    kept.push(c.id);
                }
            }
        }
    }

    // Every typed edge among the kept nodes, so neighbours that know each other are linked too.
    let mut edges = edges_among(conn, &kept, &f)?;
    if a.mentions.unwrap_or(false) {
        let typed_pairs: HashSet<(String, String)> = edges
            .iter()
            .flat_map(|e| [(e.src.clone(), e.dst.clone()), (e.dst.clone(), e.src.clone())])
            .collect();
        let mut seen_pairs: HashSet<(String, String)> = HashSet::new();
        for e in mention_edges_among(conn, &kept)? {
            let key = if e.src < e.dst { (e.src.clone(), e.dst.clone()) } else { (e.dst.clone(), e.src.clone()) };
            if typed_pairs.contains(&(e.src.clone(), e.dst.clone())) || !seen_pairs.insert(key) {
                continue;
            }
            edges.push(e);
        }
    }
    let nodes = ordered_cards(conn, &kept)?;
    Ok(Graph { nodes, edges })
}

fn inlinks(conn: &Connection, ids: &[String]) -> CoreResult<HashMap<String, i64>> {
    let mut p = Vec::new();
    let w = in_list_sql("id", ids, &mut p);
    let mut st = conn.prepare(&format!("SELECT id, inlinks FROM entity WHERE {w}"))?;
    let m = st
        .query_map(params_from_iter(p.iter()), |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?)))?
        .collect::<Result<HashMap<_, _>, _>>()?;
    Ok(m)
}

// ---------------------------------------------------------------- graph.path

/// Neighbours over typed relations in both directions: (other id, relation id).
fn adjacent(conn: &Connection, id: &str) -> CoreResult<Vec<(String, i64)>> {
    let mut st = conn.prepare_cached(
        "SELECT dst, id FROM relation WHERE src = ?1 UNION ALL SELECT src, id FROM relation WHERE dst = ?1",
    )?;
    let v = st.query_map([id], |r| Ok((r.get(0)?, r.get(1)?)))?.collect::<Result<Vec<_>, _>>()?;
    Ok(v)
}

pub fn path(conn: &Connection, a: &PathArgs) -> CoreResult<Option<Graph>> {
    for id in [&a.from, &a.to] {
        if card_by_id(conn, id)?.is_none() {
            return Err(CoreError::NotFound(format!("no entity with id \"{id}\"")));
        }
    }
    let max_depth = a.max_depth.unwrap_or(6).clamp(1, 12) as usize;
    if a.from == a.to {
        return Ok(Some(Graph { nodes: ordered_cards(conn, std::slice::from_ref(&a.from))?, edges: vec![] }));
    }

    // Bidirectional BFS. parent maps: node -> (previous node toward its root, relation id).
    let mut par_f: HashMap<String, Option<(String, i64)>> = HashMap::from([(a.from.clone(), None)]);
    let mut par_b: HashMap<String, Option<(String, i64)>> = HashMap::from([(a.to.clone(), None)]);
    let mut front_f: VecDeque<String> = VecDeque::from([a.from.clone()]);
    let mut front_b: VecDeque<String> = VecDeque::from([a.to.clone()]);
    let (mut depth_f, mut depth_b) = (0usize, 0usize);
    let mut meet: Option<String> = None;

    while meet.is_none() && depth_f + depth_b < max_depth && !front_f.is_empty() && !front_b.is_empty() {
        let forward = front_f.len() <= front_b.len();
        let (front, par, other) =
            if forward { (&mut front_f, &mut par_f, &par_b) } else { (&mut front_b, &mut par_b, &par_f) };
        let mut next = VecDeque::new();
        'level: for node in front.drain(..) {
            for (o, rel) in adjacent(conn, &node)? {
                if par.contains_key(&o) {
                    continue;
                }
                par.insert(o.clone(), Some((node.clone(), rel)));
                if other.contains_key(&o) {
                    meet = Some(o);
                    break 'level;
                }
                next.push_back(o);
            }
        }
        *front = next;
        if forward { depth_f += 1 } else { depth_b += 1 }
    }
    let Some(meet) = meet else { return Ok(None) };

    // from ... meet
    let mut chain: Vec<String> = vec![meet.clone()];
    let mut rels: Vec<i64> = Vec::new();
    let mut cur = meet.clone();
    while let Some(Some((prev, rel))) = par_f.get(&cur) {
        chain.push(prev.clone());
        rels.push(*rel);
        cur = prev.clone();
    }
    chain.reverse();
    rels.reverse();
    // meet ... to
    let mut cur = meet;
    while let Some(Some((next, rel))) = par_b.get(&cur) {
        chain.push(next.clone());
        rels.push(*rel);
        cur = next.clone();
    }

    let mut edges = Vec::with_capacity(rels.len());
    let mut st = conn.prepare_cached(
        "SELECT src, dst, kind, certainty, spoiler, spoiler_media, src_label, dst_label FROM relation WHERE id = ?1",
    )?;
    for (i, rel) in rels.iter().enumerate() {
        let row = st
            .query_row([rel], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, String>(2)?,
                    r.get::<_, String>(3)?,
                    r.get::<_, String>(4)?,
                    r.get::<_, Option<String>>(5)?,
                    r.get::<_, Option<String>>(6)?,
                    r.get::<_, Option<String>>(7)?,
                ))
            })
            .optional()?;
        if let Some((src, dst, kind, certainty, spoiler, sm, src_label, dst_label)) = row {
            // Label of the next node in the chain, as seen from the previous one.
            let label = if src == chain[i] { dst_label } else { src_label };
            edges.push(GraphEdge { src, dst, kind, certainty, spoiler, spoiler_media_id: sm, label });
        }
    }
    Ok(Some(Graph { nodes: ordered_cards(conn, &chain)?, edges }))
}

// ---------------------------------------------------------------- graph.media

pub fn media_graph(conn: &Connection, a: &MediaGraphArgs, world: &[String]) -> CoreResult<Graph> {
    if card_by_id(conn, &a.media_id)?.is_none() {
        return Err(CoreError::NotFound(format!("no entity with id \"{}\"", a.media_id)));
    }
    let limit = clamp_limit(a.limit, 120, 500);
    let mut p: Vec<SqlValue> = Vec::new();
    let in_world = in_list_sql("a.media_id", world, &mut p);
    let mut type_sql = String::new();
    if let Some(types) = a.types.as_ref().filter(|t| !t.is_empty()) {
        for t in types {
            if !is_entity_type(t) {
                return Err(CoreError::bad("graph.media", format!("unknown entity type \"{t}\"")));
            }
        }
        type_sql = format!("AND {}", in_list_sql("e.type", types, &mut p));
    }
    p.push(limit.into());
    let sql = format!(
        "SELECT e.id FROM appearance a JOIN entity e ON e.id = a.entity_id \
         WHERE {in_world} {type_sql} GROUP BY e.id \
         ORDER BY min({ROLE_RANK}), e.tier, e.inlinks DESC, e.sort_name LIMIT ?"
    );
    let ids: Vec<String> = {
        let mut st = conn.prepare(&sql)?;
        st.query_map(params_from_iter(p.iter()), |r| r.get(0))?.collect::<Result<Vec<_>, _>>()?
    };
    if ids.is_empty() {
        return Ok(Graph { nodes: vec![], edges: vec![] });
    }
    let edges = edges_among(conn, &ids, &RelFilter { sql: String::new(), params: vec![] })?;
    Ok(Graph { nodes: ordered_cards(conn, &ids)?, edges })
}
