//! Timing check on a synthetic database the size of the full lore (30,000 entities,
//! 100,000 relations, 100,000 mentions). Ignored by default; run with
//! `cargo test -p lore-core --release --test perf -- --ignored --nocapture`.

use lore_core::{Core, LoreDb, UserDb, dispatch, sample::SCHEMA_SQL};
use rusqlite::{Connection, params};
use serde_json::json;
use std::time::Instant;

fn build(path: &std::path::Path) {
    let _ = std::fs::remove_file(path);
    let mut c = Connection::open(path).unwrap();
    c.execute_batch(SCHEMA_SQL).unwrap();
    let tx = c.transaction().unwrap();
    {
        tx.execute("INSERT INTO meta VALUES ('built_at', 'now'), ('content_wave', '1')", []).unwrap();
        let types = ["character", "location", "faction", "artifact", "event", "concept", "media", "theory", "thread"];
        let words = ["ash", "lantern", "harbour", "spire", "velmire", "quill", "ember", "codex", "bell", "prism"];
        let mut e = tx
            .prepare("INSERT INTO entity (id, type, name, sort_name, tagline, status, tier, era_start, era_end, inlinks, facts) VALUES (?1, ?2, ?3, ?4, ?5, 'record', ?6, ?7, ?8, ?9, ?10)")
            .unwrap();
        let mut a = tx.prepare("INSERT INTO alias VALUES (?1, ?2, ?3, 'name')").unwrap();
        let mut s = tx.prepare("INSERT INTO search (id, kind, type, name, aliases, tagline, body) VALUES (?1, 'entity', ?2, ?3, '', ?4, ?5)").unwrap();
        for i in 0..30_000u64 {
            let ty = if i < 200 { "media" } else { types[(i % 9) as usize] };
            let name = format!("{} {} {}", words[(i % 10) as usize], words[((i / 10) % 10) as usize], i);
            let tier = 1 + (i % 4) as i64;
            let facts = if ty == "media" && i % 5 == 1 { json!({"expands": {"id": format!("e{}", i - 1), "name": "x"}}) } else { json!({}) };
            e.execute(params![format!("e{i}"), ty, name, name, format!("tagline {i}"), tier, 1000 + (i % 900) as i64, 1050 + (i % 900) as i64, (i * 7919 % 500) as i64, facts.to_string()]).unwrap();
            a.execute(params![format!("e{i}"), name, name]).unwrap();
            s.execute(params![format!("e{i}"), ty, name, format!("tagline {i}"), format!("{} body text about {} and {}", name, words[(i % 7) as usize], words[(i % 3) as usize])]).unwrap();
        }
        let mut r = tx.prepare("INSERT INTO relation (src, dst, kind) VALUES (?1, ?2, ?3)").unwrap();
        let kinds = ["child-of", "ally-of", "member-of", "killed", "located-in", "mentor-of"];
        let mut x: u64 = 12345;
        let mut next = || {
            x ^= x << 13;
            x ^= x >> 7;
            x ^= x << 17;
            x
        };
        for i in 0..100_000u64 {
            // Skewed toward low ids so a few hubs exist.
            let src = next() % 30_000;
            let dst = if i % 4 == 0 { next() % 300 } else { next() % 30_000 };
            if src != dst {
                r.execute(params![format!("e{src}"), format!("e{dst}"), kinds[(i % 6) as usize]]).unwrap();
            }
        }
        let mut m = tx.prepare("INSERT OR IGNORE INTO mention (src, dst, origin) VALUES (?1, ?2, 'wiki')").unwrap();
        for i in 0..100_000u64 {
            let src = next() % 30_000;
            let dst = if i % 3 == 0 { next() % 300 } else { next() % 30_000 };
            m.execute(params![format!("e{src}"), format!("e{dst}")]).unwrap();
        }
        let mut ap = tx.prepare("INSERT OR IGNORE INTO appearance (entity_id, media_id, role) VALUES (?1, ?2, 'supporting')").unwrap();
        for i in 200..30_000u64 {
            for k in 0..3 {
                ap.execute(params![format!("e{i}"), format!("e{}", (i * (k + 3)) % 200)]).unwrap();
            }
        }
        let mut mo = tx.prepare("INSERT INTO moment (owner_id, seq, year, sort_key, text) VALUES (?1, 0, ?2, ?2, 'x')").unwrap();
        for i in 0..20_000u64 {
            mo.execute(params![format!("e{}", i + 200), 1000 + (i % 900) as i64]).unwrap();
        }
    }
    tx.commit().unwrap();
    c.execute_batch("ANALYZE").unwrap();
}

#[test]
#[ignore]
fn commands_are_fast_on_a_full_size_database() {
    let dir = std::env::temp_dir().join(format!("lore-perf-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let db = dir.join("lore.db");
    let t = Instant::now();
    build(&db);
    eprintln!("built synthetic db in {:.1}s", t.elapsed().as_secs_f64());
    let core = Core::new(LoreDb::open(&db).unwrap(), UserDb::open(dir.join("user.db")).unwrap());

    let cases = [
        ("stats", json!({})),
        ("entity.get", json!({"id": "e5"})),
        ("entity.get", json!({"id": "e12345"})),
        ("entity.get", json!({"id": "e0"})),
        ("entity.list", json!({"type": "character"})),
        ("entity.list", json!({"q": "lantern spire", "tierMax": 2})),
        ("entity.list", json!({"mediaId": "e1", "type": "character"})),
        ("entity.facets", json!({"type": "character"})),
        ("search", json!({"q": "velmire"})),
        ("search", json!({"q": "ash"})),
        ("search", json!({"q": "harbour bell 12"})),
        ("search", json!({"q": "lantern", "mediaId": "e0"})),
        ("suggest", json!({"q": "a"})),
        ("suggest", json!({"q": "lan"})),
        ("suggest", json!({"q": "spire 9"})),
        ("graph.neighbors", json!({"id": "e5"})),
        ("graph.neighbors", json!({"id": "e5", "depth": 2})),
        ("graph.neighbors", json!({"id": "e12345", "depth": 2, "mentions": true})),
        ("graph.path", json!({"from": "e12345", "to": "e23456"})),
        ("graph.path", json!({"from": "e29999", "to": "e1001"})),
        ("graph.media", json!({"mediaId": "e0"})),
        ("media.world", json!({"id": "e0"})),
        ("timeline", json!({"from": 1400, "to": 1500})),
        ("timeline", json!({"mediaId": "e0"})),
    ];
    let mut worst = 0.0f64;
    for (cmd, args) in cases.iter() {
        dispatch(&core, cmd, args.clone()).unwrap(); // warm statement cache
        let t = Instant::now();
        let n = 5;
        for _ in 0..n {
            dispatch(&core, cmd, args.clone()).unwrap();
        }
        let ms = t.elapsed().as_secs_f64() * 1000.0 / n as f64;
        worst = worst.max(ms);
        eprintln!("{ms:8.2} ms  {cmd} {args}");
    }
    eprintln!("worst {worst:.2} ms");

    // Raw FTS cost for reference.
    let c = Connection::open(&db).unwrap();
    for sql in [
        "SELECT rowid FROM search WHERE search MATCH '\"velmire\"*'",
        "SELECT bm25(search) FROM search WHERE search MATCH '\"velmire\"*'",
        "SELECT id FROM search WHERE search MATCH '\"velmire\"*'",
        "SELECT bm25(search), e.tier FROM search LEFT JOIN entity e ON e.id = search.id WHERE search MATCH '\"velmire\"*'",
    ] {
        let run = || {
            let mut st = c.prepare(sql).unwrap();
            st.query_map([], |r| r.get::<_, rusqlite::types::Value>(0)).unwrap().count()
        };
        run();
        let t = Instant::now();
        let n = run();
        eprintln!("{:8.2} ms  raw ({n} rows): {sql}", t.elapsed().as_secs_f64() * 1000.0);
    }
    let _ = std::fs::remove_dir_all(&dir);
}
