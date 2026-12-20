//! Every command, against the invented sample database built from the real schema.

use lore_core::{Core, LoreDb, UserDb, dispatch, sample};
use serde_json::{Value, json};
use std::path::PathBuf;
use std::sync::atomic::{AtomicUsize, Ordering};

static N: AtomicUsize = AtomicUsize::new(0);

fn temp_dir() -> PathBuf {
    let nanos = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos();
    let d = std::env::temp_dir().join(format!(
        "lore-core-test-{}-{}-{}",
        std::process::id(),
        N.fetch_add(1, Ordering::Relaxed),
        nanos
    ));
    std::fs::create_dir_all(&d).unwrap();
    d
}

struct Fx {
    dir: PathBuf,
    core: Core,
}

impl Fx {
    fn new() -> Self {
        let dir = temp_dir();
        sample::build(&dir.join("lore.db")).unwrap();
        let core = Self::open(&dir);
        Fx { dir, core }
    }
    fn open(dir: &std::path::Path) -> Core {
        Core::new(LoreDb::open(dir.join("lore.db")).unwrap(), UserDb::open(dir.join("user.db")).unwrap())
    }
    fn reopen(&mut self) {
        self.core = Self::open(&self.dir);
    }
    fn call(&self, cmd: &str, args: Value) -> Value {
        dispatch(&self.core, cmd, args).unwrap_or_else(|e| panic!("{cmd} failed: {e}"))
    }
    fn err(&self, cmd: &str, args: Value) -> String {
        dispatch(&self.core, cmd, args).expect_err("expected an error").code().to_string()
    }
}

fn ids(v: &Value) -> Vec<String> {
    v.as_array().unwrap().iter().map(|x| x["id"].as_str().unwrap().to_string()).collect()
}

fn rel<'a>(detail: &'a Value, kind: &str, other: &str) -> &'a Value {
    detail["relations"]
        .as_array()
        .unwrap()
        .iter()
        .find(|r| r["kind"] == kind && r["other"]["id"] == other)
        .unwrap_or_else(|| panic!("no {kind} relation to {other}"))
}

#[test]
fn errors_are_distinct() {
    let f = Fx::new();
    assert_eq!(f.err("no.such", json!({})), "unknown_command");
    assert_eq!(f.err("entity.get", json!({})), "bad_args");
    assert_eq!(f.err("entity.get", json!({"id": 3})), "bad_args");
    assert_eq!(f.err("entity.get", json!({"id": "x", "extra": 1})), "bad_args");
    assert_eq!(f.err("entity.get", json!([1])), "bad_args");
    assert_eq!(f.err("entity.get", json!({"id": "nobody"})), "not_found");
    assert_eq!(f.err("entity.list", json!({"type": "dragon"})), "bad_args");
    assert_eq!(f.err("entity.list", json!({"sort": "random"})), "bad_args");
    assert_eq!(f.err("graph.neighbors", json!({"id": "corvin-ashgrove", "depth": 3})), "bad_args");
    assert_eq!(f.err("user.setSpoilerMode", json!({"mode": "half"})), "bad_args");
    // null args are accepted for commands without arguments
    f.call("stats", Value::Null);
}

#[test]
fn missing_lore_database_is_reported() {
    let dir = temp_dir();
    let lore = LoreDb::open(dir.join("nope.db")).map_err(|e| e.to_string());
    assert!(lore.as_ref().err().unwrap().contains("lore database not found"));
    let core = Core::from_parts(lore, UserDb::open(dir.join("user.db")).map_err(|e| e.to_string()));
    let e = dispatch(&core, "stats", json!({})).unwrap_err();
    assert_eq!(e.code(), "lore_missing");
    assert!(e.to_string().contains("lore database not found"));
    // reader state still works, and visit falls back to the raw target as its name
    dispatch(&core, "user.visit", json!({"target": "corvin-ashgrove", "kind": "entity"})).unwrap();
    let t = dispatch(&core, "user.trail", json!({})).unwrap();
    assert_eq!(t[0]["name"], "corvin-ashgrove");
}

#[test]
fn stats_counts() {
    let f = Fx::new();
    let s = f.call("stats", json!({}));
    assert_eq!(s["entities"], 19);
    assert_eq!(s["full"].as_i64().unwrap() + s["records"].as_i64().unwrap(), 19);
    assert_eq!(s["byType"]["character"]["full"], 5);
    assert_eq!(s["byType"]["character"]["record"], 2);
    assert_eq!(s["tourChapters"], 3);
    assert_eq!(s["relations"], 17);
    assert_eq!(s["moments"], 9);
    assert_eq!(s["builtAt"], "2026-12-19T00:00:00Z");
    assert_eq!(s["wave"], 1);
    assert!(s["tourWords"].as_i64().unwrap() > 0);
    // cached second call is identical
    assert_eq!(f.call("stats", json!({})), s);
}

#[test]
fn entity_get_full_detail() {
    let f = Fx::new();
    let d = f.call("entity.get", json!({"id": "corvin-ashgrove"}));
    assert_eq!(d["name"], "Corvin Ashgrove");
    assert_eq!(d["type"], "character");
    assert_eq!(d["tier"], 1);
    assert_eq!(d["eraStart"], 1402);
    assert_eq!(d["image"]["kind"], "commons");
    assert_eq!(d["image"]["url"], "corvin/portrait.png");
    assert_eq!(d["image"]["sourceUrl"], "https://example.invalid/corvin");
    assert!(d["summary"].as_str().unwrap().contains("[[port-velmire|Port Velmire]]"));
    assert_eq!(d["aliases"], json!(["Corvin", "The Grey Lantern"]));
    assert!(d.get("subtype").is_none(), "absent optionals are omitted");

    // facts: refs gain a type; unresolved refs stay as {name}
    assert_eq!(d["facts"]["born"]["place"], json!({"id": "port-velmire", "name": "Port Velmire", "type": "location"}));
    assert_eq!(d["facts"]["affiliations"][0]["group"]["type"], "faction");
    assert_eq!(d["facts"]["first_appearance"]["type"], "media");
    assert_eq!(d["facts"]["unknown_ref"], json!({"name": "Somebody Unwritten"}));

    // sections: media ids become refs, spoiler and certainty pass through
    let secs = d["sections"].as_array().unwrap();
    assert_eq!(secs.len(), 3);
    assert_eq!(secs[0]["media"][0], json!({"id": "shadows-of-velmire", "name": "Shadows of Velmire", "type": "media"}));
    assert_eq!(secs[1]["spoiler"], "major");
    assert_eq!(secs[1]["spoilerMedia"]["id"], "shadows-of-velmire");
    assert_eq!(secs[2]["certainty"], "theory");
    assert_eq!(d["trivia"][0]["certainty"], "canon");
    assert_eq!(d["trivia"][1]["certainty"], "disputed");

    // moments in seq order with refs, owner first
    let ms = d["moments"].as_array().unwrap();
    assert_eq!(ms.len(), 4);
    assert_eq!(ms[0]["owner"], json!({"id": "corvin-ashgrove", "name": "Corvin Ashgrove", "type": "character"}));
    assert_eq!(ms[0]["place"]["id"], "port-velmire");
    assert_eq!(ms[0]["refs"][0]["id"], "corvin-ashgrove");
    assert_eq!(ms[0]["circa"], false);
    assert_eq!(ms[1]["month"], 3);
    assert_eq!(ms[2]["spoiler"], "major");
    assert_eq!(ms[2]["spoilerMedia"]["name"], "Shadows of Velmire");
    assert!(ms[3].get("year").is_none());

    // appearances, oldest release first
    let apps = d["appearances"].as_array().unwrap();
    assert_eq!(apps[0]["media"]["id"], "shadows-of-velmire");
    assert_eq!(apps[0]["role"], "protagonist");
    assert_eq!(apps[1]["media"]["id"], "velmire-drowned-bell");
    assert_eq!(d["cast"], json!([]));
    assert_eq!(d["castTotal"], 0);

    // mentionedBy excludes entities already in relations (mathis, theory)
    let mb: Vec<String> = ids(&d["mentionedBy"]);
    assert_eq!(mb, vec!["elodie-varenne", "old-wick"]);
    assert_eq!(d["mentionedByTotal"], 2);

    // tour mentions in story order
    let tm = d["tourMentions"].as_array().unwrap();
    assert_eq!(tm.len(), 3);
    assert_eq!(tm[0]["sectionId"], "tour-shadows-of-velmire#01");
    assert_eq!(tm[0]["chapterTitle"], "The harbour war");
    assert_eq!(tm[2]["chapterId"], "tour-ember-codex");

    // threads via moment refs, theories via `about`
    assert_eq!(ids(&d["threads"]), vec!["thread-prism-journey"]);
    assert_eq!(ids(&d["theories"]), vec!["theory-ashgrove-echo"]);

    assert_eq!(d["assets"][0]["path"], "corvin/portrait.png");
    assert_eq!(d["assets"][0]["licenseUrl"], "https://creativecommons.org/publicdomain/zero/1.0/");
    assert_eq!(d["sources"][0]["site"], "other");
    assert_eq!(d["wikiTitle"], "Corvin Ashgrove");
    assert!(d["wordCount"].as_i64().unwrap() > 0);
}

#[test]
fn relations_from_both_sides() {
    let f = Fx::new();
    let c = f.call("entity.get", json!({"id": "corvin-ashgrove"}));
    let m = f.call("entity.get", json!({"id": "mathis-ashgrove"}));

    let up = rel(&c, "child-of", "mathis-ashgrove");
    assert_eq!(up["direction"], "out");
    assert_eq!(up["label"], "father");
    assert_eq!(up["note"], "Raised alone by his father.");
    assert_eq!(up["origin"], "written");
    let down = rel(&m, "child-of", "corvin-ashgrove");
    assert_eq!(down["direction"], "in");
    assert_eq!(down["label"], "son");
    assert_eq!(up["id"], down["id"]);

    // symmetric: stored brenna -> corvin, seen as `both` from either side
    let b = f.call("entity.get", json!({"id": "brenna-ashgrove"}));
    let s1 = rel(&c, "sibling-of", "brenna-ashgrove");
    let s2 = rel(&b, "sibling-of", "corvin-ashgrove");
    assert_eq!(s1["direction"], "both");
    assert_eq!(s2["direction"], "both");
    assert_eq!(s1["label"], "sister");
    assert_eq!(s2["label"], "brother");

    // spoiler and certainty pass through
    let k = rel(&c, "killed", "tessaly-marr");
    assert_eq!(k["spoiler"], "major");
    assert_eq!(k["spoilerMedia"], json!({"id": "shadows-of-velmire", "name": "Shadows of Velmire", "type": "media"}));
    assert_eq!(rel(&c, "wielded", "prism-of-ashes")["certainty"], "inferred");
    assert_eq!(rel(&c, "about", "theory-ashgrove-echo")["certainty"], "theory");
    assert_eq!(rel(&c, "leader-of", "brotherhood-of-ash")["fromYear"], 1440);

    // order: family, bonds, deeds, groups, places, things, events, ..., about
    let kinds: Vec<&str> = c["relations"].as_array().unwrap().iter().map(|r| r["kind"].as_str().unwrap()).collect();
    assert_eq!(
        kinds,
        vec![
            "child-of", "sibling-of", "enemy-of", "mentor-of", "killed", "leader-of", "born-in", "wielded",
            "participated-in", "about"
        ]
    );
    // within family, by the other's tier: mathis (2) before brenna (3)
    assert_eq!(c["relations"][0]["other"]["id"], "mathis-ashgrove");
}

#[test]
fn media_detail_has_cast() {
    let f = Fx::new();
    let d = f.call("entity.get", json!({"id": "shadows-of-velmire"}));
    assert_eq!(d["castTotal"], 9);
    let cast = d["cast"].as_array().unwrap();
    assert_eq!(cast[0]["entity"]["id"], "corvin-ashgrove");
    assert_eq!(cast[0]["role"], "protagonist");
    assert_eq!(cast[1]["role"], "antagonist");
    let pv = cast.iter().find(|c| c["entity"]["id"] == "port-velmire").unwrap();
    assert_eq!(pv["note"], "Where the whole story takes place.");
}

#[test]
fn preview_keeps_order_and_skips_missing() {
    let f = Fx::new();
    let p = f.call("entity.preview", json!({"ids": ["tessaly-marr", "ghost", "corvin-ashgrove"]}));
    assert_eq!(ids(&p), vec!["tessaly-marr", "corvin-ashgrove"]);
    assert_eq!(p[0]["summary"], "Head of the Lantern Order in Port Velmire.");
}

#[test]
fn list_filters_combine() {
    let f = Fx::new();
    let all = f.call("entity.list", json!({}));
    assert_eq!(all["total"], 19);
    assert_eq!(all["items"][0]["tier"], 1);

    let chars = f.call("entity.list", json!({"type": "character", "tierMax": 2}));
    assert_eq!(chars["total"], 4);
    assert_eq!(ids(&chars["items"])[0], "corvin-ashgrove");

    let lantern = f.call("entity.list", json!({"factionId": "order-of-the-lantern", "type": "character"}));
    assert_eq!(ids(&lantern["items"]), vec!["elodie-varenne", "tessaly-marr"]);

    // world of the main game includes its DLC: Brother Quill only appears in the DLC
    let world = f.call("entity.list", json!({"mediaId": "shadows-of-velmire", "type": "character", "sort": "name"}));
    let w = ids(&world["items"]);
    assert!(w.contains(&"brother-quill".to_string()));
    assert!(!w.contains(&"old-wick".to_string()));
    // the DLC's own world does not include the parent
    let dlc = f.call("entity.list", json!({"mediaId": "velmire-drowned-bell"}));
    assert_eq!(dlc["total"], 3);

    let era = f.call("entity.list", json!({"type": "character", "eraFrom": 1448, "eraTo": 1500, "sort": "era"}));
    assert_eq!(ids(&era["items"]), vec!["corvin-ashgrove", "elodie-varenne", "old-wick"]);

    // diacritics-insensitive substring on names and aliases
    let q = f.call("entity.list", json!({"q": "ELODIE"}));
    assert_eq!(ids(&q["items"]), vec!["elodie-varenne"]);
    let q2 = f.call("entity.list", json!({"q": "lanterne", "type": "character"}));
    assert_eq!(ids(&q2["items"]), vec!["elodie-varenne"]);
    let q3 = f.call("entity.list", json!({"q": "100%_"}));
    assert_eq!(q3["total"], 0);

    let letter = f.call("entity.list", json!({"letter": "e", "sort": "name"}));
    assert_eq!(ids(&letter["items"]), vec!["elodie-varenne", "ember-codex"]);
    let status = f.call("entity.list", json!({"status": "record", "type": "location"}));
    assert_eq!(ids(&status["items"]), vec!["spire-of-hollin"]);
    let canon = f.call("entity.list", json!({"canon": "non-canon"}));
    assert_eq!(canon["total"], 2);
    let sub = f.call("entity.list", json!({"type": "media", "subtype": "dlc"}));
    assert_eq!(ids(&sub["items"]), vec!["velmire-drowned-bell"]);

    let page = f.call("entity.list", json!({"limit": 5, "offset": 5}));
    assert_eq!(page["total"], 19);
    assert_eq!(page["items"].as_array().unwrap().len(), 5);
    let big = f.call("entity.list", json!({"limit": 100000}));
    assert_eq!(big["items"].as_array().unwrap().len(), 19);
}

#[test]
fn facets_for_a_type() {
    let f = Fx::new();
    let fc = f.call("entity.facets", json!({"type": "character"}));
    assert_eq!(fc["eraMin"], 1370);
    assert_eq!(fc["eraMax"], 1470);
    assert_eq!(fc["media"][0]["media"]["id"], "shadows-of-velmire");
    assert_eq!(fc["media"][0]["count"], 5);
    let statuses = fc["statuses"].as_array().unwrap();
    assert_eq!(statuses.len(), 2);
    let letters: Vec<&str> = fc["letters"].as_array().unwrap().iter().map(|l| l["value"].as_str().unwrap()).collect();
    assert_eq!(letters, vec!["b", "c", "e", "m", "o", "t"]);
    let loc = f.call("entity.facets", json!({"type": "location"}));
    assert_eq!(loc["subtypes"].as_array().unwrap().len(), 2);
    assert!(loc.get("eraMin").is_none());
}

#[test]
fn search_ranks_and_is_safe() {
    let f = Fx::new();
    let r = f.call("search", json!({"q": "corvin"}));
    assert!(r["total"].as_i64().unwrap() >= 3);
    let first = &r["hits"][0];
    assert_eq!(first["kind"], "entity");
    assert_eq!(first["entity"]["id"], "corvin-ashgrove");
    assert!(first["snippet"].as_str().unwrap().contains('\u{1}'));
    assert!(first["snippet"].as_str().unwrap().contains('\u{2}'));
    assert!(r["hits"].as_array().unwrap().iter().any(|h| h["kind"] == "tour" && h["tour"]["chapterId"].is_string()));

    // diacritics either way, prefix on the last word
    let e1 = f.call("search", json!({"q": "élodie"}));
    let e2 = f.call("search", json!({"q": "elodi"}));
    assert_eq!(e1["hits"][0]["entity"]["id"], "elodie-varenne");
    assert_eq!(e2["hits"][0]["entity"]["id"], "elodie-varenne");

    // alias hit
    let a = f.call("search", json!({"q": "grey lantern"}));
    assert_eq!(a["hits"][0]["entity"]["id"], "corvin-ashgrove");

    // types filter drops tour hits unless asked
    let t = f.call("search", json!({"q": "corvin", "types": ["character"]}));
    assert!(t["hits"].as_array().unwrap().iter().all(|h| h["kind"] == "entity" && h["entity"]["type"] == "character"));
    let t2 = f.call("search", json!({"q": "corvin", "types": ["location"], "includeTour": true}));
    assert!(t2["hits"].as_array().unwrap().iter().all(|h| h["kind"] == "tour" || h["entity"]["type"] == "location"));

    // world scope: Old Wick's novel is outside the game's world
    let w = f.call("search", json!({"q": "wick", "mediaId": "shadows-of-velmire"}));
    assert_eq!(w["total"], 0);
    let w2 = f.call("search", json!({"q": "quill", "mediaId": "shadows-of-velmire"}));
    assert!(w2["hits"].as_array().unwrap().iter().any(|h| h["entity"]["id"] == "brother-quill"));
    assert!(w2["hits"].as_array().unwrap().iter().any(|h| h["tour"]["chapterId"] == "tour-drowned-bell"));

    // hostile input never errors
    let long = "x".repeat(500);
    for q in ["", "   ", "\"", "\"\"\"", "AND OR NOT", "corvin*", "NEAR(a b)", "a:b", "-corvin", "🔥🗡️", "(((", "'; DROP TABLE entity; --", long.as_str()] {
        let v = f.call("search", json!({"q": q}));
        assert!(v["total"].is_i64(), "{q}");
    }
    assert_eq!(f.call("search", json!({"q": "   "})), json!({"total": 0, "hits": []}));
    // operators are treated as words
    let ops = f.call("search", json!({"q": "corvin OR wick"}));
    assert_eq!(ops["total"], 0);

    let paged = f.call("search", json!({"q": "port", "limit": 1, "offset": 1}));
    assert_eq!(paged["hits"].as_array().unwrap().len(), 1);
}

#[test]
fn suggest_prefix_then_words() {
    let f = Fx::new();
    assert_eq!(f.call("suggest", json!({"q": ""})), json!([]));
    let s = f.call("suggest", json!({"q": "Él"}));
    assert_eq!(ids(&s), vec!["elodie-varenne"]);
    // prefix matches first, then word-start matches ("ash" -> Ashgrove names after)
    let t = f.call("suggest", json!({"q": "ash", "limit": 10}));
    let t = ids(&t);
    assert_eq!(t[0], "corvin-ashgrove"); // tier 1, word start
    assert!(t.contains(&"mathis-ashgrove".to_string()));
    let p = f.call("suggest", json!({"q": "port"}));
    assert_eq!(ids(&p)[0], "port-velmire");
    let v = f.call("suggest", json!({"q": "velmire"}));
    let v = ids(&v);
    assert_eq!(v[0], "port-velmire"); // alias "Velmire" prefix, tier 1
    assert!(v.contains(&"velmire-drowned-bell".to_string()));
    assert!(v.contains(&"shadows-of-velmire".to_string()));
    let lim = f.call("suggest", json!({"q": "a", "limit": 2}));
    assert!(lim.as_array().unwrap().len() <= 2);
    let w = f.call("suggest", json!({"q": "old", "mediaId": "shadows-of-velmire"}));
    assert_eq!(w, json!([]));
    let wild = f.call("suggest", json!({"q": "%"}));
    assert_eq!(wild, json!([]));
}

#[test]
fn graph_neighbors_depth_limit_and_mentions() {
    let f = Fx::new();
    let g = f.call("graph.neighbors", json!({"id": "corvin-ashgrove"}));
    let nodes = ids(&g["nodes"]);
    assert_eq!(nodes[0], "corvin-ashgrove");
    assert_eq!(nodes.len(), 10);
    assert!(!nodes.contains(&"order-of-the-lantern".to_string()));
    assert!(g["edges"].as_array().unwrap().iter().all(|e| e["kind"] != "mention"));
    let k = g["edges"].as_array().unwrap().iter().find(|e| e["kind"] == "killed").unwrap();
    assert_eq!(k["spoiler"], "major");
    assert_eq!(k["spoilerMediaId"], "shadows-of-velmire");
    assert_eq!(k["label"], "victim");

    let g2 = f.call("graph.neighbors", json!({"id": "corvin-ashgrove", "depth": 2}));
    let n2 = ids(&g2["nodes"]);
    assert!(n2.contains(&"order-of-the-lantern".to_string()));
    assert!(n2.contains(&"spire-of-hollin".to_string()));
    // depth 2 does not expand through mentions
    assert!(!n2.contains(&"old-wick".to_string()));

    let gm = f.call("graph.neighbors", json!({"id": "corvin-ashgrove", "mentions": true}));
    let nm = ids(&gm["nodes"]);
    assert!(nm.contains(&"old-wick".to_string()));
    assert!(gm["edges"].as_array().unwrap().iter().any(|e| e["kind"] == "mention" && e["src"] == "old-wick"));

    let lim = f.call("graph.neighbors", json!({"id": "corvin-ashgrove", "depth": 2, "limit": 3}));
    let nl = ids(&lim["nodes"]);
    assert_eq!(nl.len(), 3);
    assert_eq!(nl[0], "corvin-ashgrove");
    for e in lim["edges"].as_array().unwrap() {
        assert!(nl.contains(&e["src"].as_str().unwrap().to_string()));
        assert!(nl.contains(&e["dst"].as_str().unwrap().to_string()));
    }
    let one = f.call("graph.neighbors", json!({"id": "corvin-ashgrove", "limit": 1}));
    assert_eq!(ids(&one["nodes"]), vec!["corvin-ashgrove"]);

    let kinds = f.call("graph.neighbors", json!({"id": "corvin-ashgrove", "kinds": ["child-of", "sibling-of"]}));
    assert_eq!(ids(&kinds["nodes"]).len(), 3);
    let cert = f.call("graph.neighbors", json!({"id": "corvin-ashgrove", "certainty": ["inferred"]}));
    assert_eq!(ids(&cert["nodes"]), vec!["corvin-ashgrove", "prism-of-ashes"]);

    // world scope keeps the centre even when it does not appear there
    let w = f.call("graph.neighbors", json!({"id": "theory-ashgrove-echo", "mediaId": "velmire-drowned-bell"}));
    assert_eq!(ids(&w["nodes"]), vec!["theory-ashgrove-echo", "corvin-ashgrove"]);
    let w2 = f.call("graph.neighbors", json!({"id": "corvin-ashgrove", "mediaId": "velmire-drowned-bell"}));
    let n = ids(&w2["nodes"]);
    assert!(n.contains(&"brother-quill".to_string()));
    assert!(!n.contains(&"mathis-ashgrove".to_string()));

    let iso = f.call("graph.neighbors", json!({"id": "lantern-memory"}));
    assert_eq!(ids(&iso["nodes"]), vec!["lantern-memory"]);
    assert_eq!(iso["edges"], json!([]));
}

#[test]
fn graph_path_found_and_not_found() {
    let f = Fx::new();
    let p = f.call("graph.path", json!({"from": "mathis-ashgrove", "to": "order-of-the-lantern"}));
    let nodes = ids(&p["nodes"]);
    assert_eq!(nodes.first().unwrap(), "mathis-ashgrove");
    assert_eq!(nodes.last().unwrap(), "order-of-the-lantern");
    assert_eq!(nodes.len(), 4); // mathis - corvin - tessaly - order
    let edges = p["edges"].as_array().unwrap();
    assert_eq!(edges.len(), 3);
    for (i, e) in edges.iter().enumerate() {
        let pair = [e["src"].as_str().unwrap(), e["dst"].as_str().unwrap()];
        assert!(pair.contains(&nodes[i].as_str()) && pair.contains(&nodes[i + 1].as_str()));
    }
    assert_eq!(edges[0]["label"], "son");

    let none = f.call("graph.path", json!({"from": "corvin-ashgrove", "to": "lantern-memory"}));
    assert!(none.is_null());
    let mention_only = f.call("graph.path", json!({"from": "corvin-ashgrove", "to": "old-wick"}));
    assert!(mention_only.is_null());
    let short = f.call("graph.path", json!({"from": "mathis-ashgrove", "to": "order-of-the-lantern", "maxDepth": 2}));
    assert!(short.is_null());
    let same = f.call("graph.path", json!({"from": "corvin-ashgrove", "to": "corvin-ashgrove"}));
    assert_eq!(ids(&same["nodes"]), vec!["corvin-ashgrove"]);
    assert_eq!(f.err("graph.path", json!({"from": "corvin-ashgrove", "to": "ghost"})), "not_found");
}

#[test]
fn graph_media_world() {
    let f = Fx::new();
    let g = f.call("graph.media", json!({"mediaId": "shadows-of-velmire"}));
    let n = ids(&g["nodes"]);
    assert_eq!(n[0], "corvin-ashgrove");
    assert!(n[1..3].contains(&"tessaly-marr".to_string()));
    assert!(n.contains(&"brother-quill".to_string()), "expansion cast is part of the world");
    assert!(!n.contains(&"old-wick".to_string()));
    assert!(g["edges"].as_array().unwrap().iter().any(|e| e["kind"] == "mentor-of"));
    let chars = f.call("graph.media", json!({"mediaId": "shadows-of-velmire", "types": ["location"], "limit": 1}));
    assert_eq!(ids(&chars["nodes"]), vec!["port-velmire"]);
    assert_eq!(f.err("graph.media", json!({"mediaId": "ghost"})), "not_found");
}

#[test]
fn media_world() {
    let f = Fx::new();
    let w = f.call("media.world", json!({"id": "shadows-of-velmire"}));
    assert_eq!(w["media"]["id"], "shadows-of-velmire");
    assert_eq!(w["media"]["summary"], "An invented game.");
    assert!(w.get("parent").is_none());
    assert_eq!(ids(&w["expansions"]), vec!["velmire-drowned-bell"]);
    let ch: Vec<&str> = w["chapters"].as_array().unwrap().iter().map(|c| c["id"].as_str().unwrap()).collect();
    assert_eq!(ch, vec!["tour-shadows-of-velmire", "tour-drowned-bell"]);
    assert_eq!(w["counts"]["character"], 6);
    assert_eq!(w["counts"]["location"], 2);
    let leads: Vec<(String, String)> = w["leads"]
        .as_array()
        .unwrap()
        .iter()
        .map(|l| (l["entity"]["id"].as_str().unwrap().into(), l["role"].as_str().unwrap().into()))
        .collect();
    assert_eq!(
        leads,
        vec![
            ("corvin-ashgrove".into(), "protagonist".into()),
            ("tessaly-marr".into(), "antagonist".into()),
            ("brother-quill".into(), "antagonist".into())
        ]
    );

    let dlc = f.call("media.world", json!({"id": "velmire-drowned-bell"}));
    assert_eq!(dlc["parent"]["id"], "shadows-of-velmire");
    assert_eq!(dlc["expansions"], json!([]));
    assert_eq!(dlc["counts"]["character"], 2);
    assert_eq!(f.err("media.world", json!({"id": "corvin-ashgrove"})), "bad_args");
    assert_eq!(f.err("media.world", json!({"id": "ghost"})), "not_found");
}

#[test]
fn tour_index_and_chapter() {
    let f = Fx::new();
    let idx = f.call("tour.index", json!({}));
    let ch: Vec<&str> = idx.as_array().unwrap().iter().map(|c| c["id"].as_str().unwrap()).collect();
    assert_eq!(ch, vec!["tour-shadows-of-velmire", "tour-drowned-bell", "tour-ember-codex"]);
    let first = &idx[0];
    assert_eq!(first["media"], json!({"id": "shadows-of-velmire", "name": "Shadows of Velmire", "type": "media"}));
    assert_eq!(first["chronoSort"], 1402.0);
    assert_eq!(first["protagonists"][0]["type"], "character");
    assert_eq!(first["sectionCount"], 2);
    assert_eq!(idx[2]["protagonists"][1], json!({"name": "An Unwritten Child"}));

    let scoped = f.call("tour.index", json!({"mediaId": "shadows-of-velmire"}));
    assert_eq!(scoped.as_array().unwrap().len(), 2);
    let none = f.call("tour.index", json!({"mediaId": "ember-codex"}));
    assert_eq!(none.as_array().unwrap().len(), 1);

    let c = f.call("tour.chapter", json!({"id": "tour-shadows-of-velmire"}));
    assert_eq!(c["title"], "The harbour war");
    assert_eq!(c["periodLabel"], "Port Velmire, 1402 to 1447");
    let secs = c["sections"].as_array().unwrap();
    assert_eq!(secs.len(), 2);
    assert_eq!(secs[0]["seq"], 1);
    assert_eq!(secs[0]["places"][0]["type"], "location");
    assert_eq!(secs[0]["featured"][0]["id"], "corvin-ashgrove");
    assert!(secs[1]["body"].as_str().unwrap().contains("||"));
    assert_eq!(ids(&c["threads"]), vec!["thread-prism-journey"]);
    assert_eq!(c["sources"], json!([]));
    assert_eq!(f.err("tour.chapter", json!({"id": "nope"})), "not_found");
}

#[test]
fn timeline_ordering_and_filters() {
    let f = Fx::new();
    let t = f.call("timeline", json!({}));
    assert_eq!(t["total"], 8); // the undated moment is left out
    let years: Vec<i64> = t["moments"].as_array().unwrap().iter().map(|m| m["year"].as_i64().unwrap()).collect();
    let mut sorted = years.clone();
    sorted.sort();
    assert_eq!(years, sorted);
    assert_eq!(t["moments"][0]["owner"]["id"], "corvin-ashgrove");

    let r = f.call("timeline", json!({"from": 1425, "to": 1431}));
    let ys: Vec<i64> = r["moments"].as_array().unwrap().iter().map(|m| m["year"].as_i64().unwrap()).collect();
    assert_eq!(ys, vec![1425, 1430, 1431, 1431]);

    let thr = f.call("timeline", json!({"ownerType": "thread"}));
    assert_eq!(thr["total"], 2);
    assert_eq!(thr["moments"][1]["certainty"], "inferred");
    assert_eq!(thr["moments"][1]["spoiler"], "minor");

    // world: game + DLC moments, plus undated-release moments of owners in the world
    let w = f.call("timeline", json!({"mediaId": "shadows-of-velmire"}));
    assert_eq!(w["total"], 7);
    assert!(w["moments"].as_array().unwrap().iter().all(|m| m["owner"]["id"] != "old-wick"));
    let dlc = f.call("timeline", json!({"mediaId": "velmire-drowned-bell"}));
    assert_eq!(dlc["total"], 4);

    let pg = f.call("timeline", json!({"limit": 2, "offset": 1}));
    assert_eq!(pg["moments"].as_array().unwrap().len(), 2);
    assert_eq!(pg["total"], 8);
}

#[test]
fn user_state_persists_across_reopen() {
    let mut f = Fx::new();
    let fresh = f.call("user.get", json!({}));
    assert_eq!(
        fresh,
        json!({"spoilerMode": "unset", "unlockedMedia": [], "bookmarks": [], "readSections": [], "settings": {}})
    );

    assert!(f.call("user.setSetting", json!({"key": "theme", "value": {"accent": "cyan", "scan": true}})).is_null());
    f.call("user.setSetting", json!({"key": "tourOrder", "value": "chrono"}));
    f.call("user.setSetting", json!({"key": "gone", "value": 1}));
    f.call("user.setSetting", json!({"key": "gone", "value": null}));
    f.call("user.setSpoilerMode", json!({"mode": "gated"}));
    f.call("user.unlockMedia", json!({"mediaId": "shadows-of-velmire", "on": true}));
    f.call("user.unlockMedia", json!({"mediaId": "ember-codex", "on": true}));
    f.call("user.unlockMedia", json!({"mediaId": "ember-codex", "on": false}));
    f.call("user.bookmark", json!({"id": "corvin-ashgrove", "on": true}));
    f.call("user.bookmark", json!({"id": "tessaly-marr", "on": true}));
    f.call("user.bookmark", json!({"id": "tessaly-marr", "on": false}));
    f.call("user.markRead", json!({"sectionId": "tour-shadows-of-velmire#01", "read": true}));
    f.call("user.markRead", json!({"sectionId": "tour-shadows-of-velmire#02", "read": true}));
    f.call("user.markRead", json!({"sectionId": "tour-shadows-of-velmire#02", "read": false}));
    f.call("user.visit", json!({"target": "corvin-ashgrove", "kind": "entity"}));
    f.call("user.visit", json!({"target": "corvin-ashgrove", "kind": "entity"})); // same step refreshed
    f.call("user.visit", json!({"target": "tour-shadows-of-velmire#01", "kind": "tour"}));
    f.call("user.visit", json!({"target": "unknown-thing", "kind": "entity"}));

    f.reopen();
    let s = f.call("user.get", json!({}));
    assert_eq!(s["spoilerMode"], "gated");
    assert_eq!(s["unlockedMedia"], json!(["shadows-of-velmire"]));
    assert_eq!(s["bookmarks"].as_array().unwrap().len(), 1);
    assert_eq!(s["bookmarks"][0]["id"], "corvin-ashgrove");
    assert!(s["bookmarks"][0]["createdAt"].as_str().unwrap().ends_with('Z'));
    assert_eq!(s["readSections"], json!(["tour-shadows-of-velmire#01"]));
    assert_eq!(s["settings"], json!({"theme": {"accent": "cyan", "scan": true}, "tourOrder": "chrono"}));

    let t = f.call("user.trail", json!({}));
    let steps = t.as_array().unwrap();
    assert_eq!(steps.len(), 3);
    assert_eq!(steps[0]["target"], "unknown-thing");
    assert_eq!(steps[0]["name"], "unknown-thing");
    assert_eq!(steps[1]["kind"], "tour");
    assert_eq!(steps[1]["name"], "A rope-maker's son");
    assert_eq!(steps[2]["name"], "Corvin Ashgrove");
    assert!(steps[2]["visitedAt"].is_string());
    assert!(steps[0]["id"].as_i64().unwrap() > steps[1]["id"].as_i64().unwrap());
    assert_eq!(f.call("user.trail", json!({"limit": 1})).as_array().unwrap().len(), 1);

    f.call("user.setSpoilerMode", json!({"mode": "full"}));
    f.reopen();
    assert_eq!(f.call("user.get", json!({}))["spoilerMode"], "full");
    assert_eq!(f.err("user.setSetting", json!({"key": " ", "value": 1})), "bad_args");
    assert_eq!(f.err("user.visit", json!({"target": "x", "kind": "page"})), "bad_args");
}

#[test]
fn trail_is_capped_at_500() {
    let f = Fx::new();
    for i in 0..520 {
        f.call("user.visit", json!({"target": format!("t{i}"), "kind": "entity"}));
    }
    let t = f.call("user.trail", json!({"limit": 500}));
    let steps = t.as_array().unwrap();
    assert_eq!(steps.len(), 500);
    assert_eq!(steps[0]["target"], "t519");
    assert_eq!(steps[499]["target"], "t20");
}

#[test]
fn concurrent_reads_share_the_pool() {
    let f = std::sync::Arc::new(Fx::new());
    let handles: Vec<_> = (0..8)
        .map(|i| {
            let f = std::sync::Arc::clone(&f);
            std::thread::spawn(move || {
                for _ in 0..20 {
                    let id = if i % 2 == 0 { "corvin-ashgrove" } else { "port-velmire" };
                    f.call("entity.get", json!({"id": id}));
                    f.call("search", json!({"q": "velmire"}));
                }
            })
        })
        .collect();
    for h in handles {
        h.join().unwrap();
    }
}

#[test]
fn every_command_is_dispatchable() {
    let f = Fx::new();
    for cmd in lore_core::COMMANDS {
        let r = dispatch(&f.core, cmd, json!({"__probe": true}));
        // Unknown fields are rejected as bad arguments, never as an unknown command.
        assert_eq!(r.unwrap_err().code(), "bad_args", "{cmd}");
    }
}

#[test]
fn classified_text_is_searched_only_with_spoilers() {
    let f = Fx::new();
    let hit = |args: Value| -> Value { f.call("search", args) };

    // "killed" occurs only inside Corvin's classified section.
    assert_eq!(hit(json!({"q": "killed"}))["total"], 0);
    assert_eq!(hit(json!({"q": "killed", "spoilers": false}))["total"], 0);
    let on = hit(json!({"q": "killed", "spoilers": true}));
    assert_eq!(on["total"], 1);
    assert_eq!(on["hits"][0]["entity"]["id"], "corvin-ashgrove");
    assert!(on["hits"][0]["snippet"].as_str().unwrap().contains("\u{1}killed\u{2}"));
    // A prefix of the same word behaves the same.
    assert_eq!(hit(json!({"q": "kill"}))["total"], 0);
    assert_eq!(hit(json!({"q": "kill", "spoilers": true}))["total"], 1);

    // "falls" occurs only inside a ||...|| span of a tour section.
    assert_eq!(hit(json!({"q": "falls"}))["total"], 0);
    let tour = hit(json!({"q": "falls", "spoilers": true}));
    assert_eq!(tour["total"], 1);
    assert_eq!(tour["hits"][0]["kind"], "tour");
    assert_eq!(tour["hits"][0]["tour"]["sectionId"], "tour-shadows-of-velmire#02");
    assert!(tour["hits"][0]["snippet"].as_str().unwrap().contains("\u{1}falls\u{2}"));

    // Unclassified text of the same entries stays searchable either way.
    for spoilers in [false, true] {
        let r = hit(json!({"q": "rope", "spoilers": spoilers}));
        let hits = r["hits"].as_array().unwrap();
        assert!(hits.iter().any(|h| h["entity"]["id"] == "corvin-ashgrove"), "spoilers={spoilers}");
        let r = hit(json!({"q": "climbs", "spoilers": spoilers}));
        assert_eq!(r["hits"][0]["tour"]["sectionId"], "tour-shadows-of-velmire#02");
    }
    // Without spoilers the snippet never shows the classified words next to it.
    let snip = hit(json!({"q": "climbs"}))["hits"][0]["snippet"].as_str().unwrap().to_string();
    assert!(!snip.contains("falls"), "{snip}");

    // A query mixing a public word with a classified one matches only with spoilers on.
    assert_eq!(hit(json!({"q": "corvin killed"}))["total"], 0);
    assert!(hit(json!({"q": "corvin killed", "spoilers": true}))["total"].as_i64().unwrap() >= 1);

    // Scope and type filters still apply.
    assert_eq!(hit(json!({"q": "killed", "spoilers": true, "mediaId": "ember-codex"}))["total"], 0);
    assert_eq!(hit(json!({"q": "killed", "spoilers": true, "types": ["location"]}))["total"], 0);
    // suggest never reads classified text.
    assert!(f.call("suggest", json!({"q": "kill"})).as_array().unwrap().is_empty());
    assert_eq!(f.err("search", json!({"q": "x", "spoilers": "yes"})), "bad_args");
}

#[test]
fn facets_inside_a_world() {
    let f = Fx::new();
    let all = f.call("entity.facets", json!({"type": "character"}));
    let world = f.call("entity.facets", json!({"type": "character", "mediaId": "shadows-of-velmire"}));
    let count = |v: &Value, key: &str| -> i64 {
        v[key].as_array().unwrap().iter().map(|x| x["count"].as_i64().unwrap()).sum()
    };
    // Old Wick lives only in the novel, which is outside this game's world.
    assert_eq!(count(&all, "statuses"), count(&world, "statuses") + 1);
    assert_eq!(count(&all, "letters"), count(&world, "letters") + 1);
    let letters = |v: &Value| -> Vec<String> {
        v["letters"].as_array().unwrap().iter().map(|l| l["value"].as_str().unwrap().to_string()).collect()
    };
    assert!(letters(&all).contains(&"o".to_string()));
    assert!(!letters(&world).contains(&"o".to_string()));
    // Release counts only list the world's releases.
    let media: Vec<&str> =
        world["media"].as_array().unwrap().iter().map(|m| m["media"]["id"].as_str().unwrap()).collect();
    assert!(media.contains(&"shadows-of-velmire"));
    assert!(!media.contains(&"ember-codex"));
    assert!(all["media"].as_array().unwrap().iter().any(|m| m["media"]["id"] == "ember-codex"));
    // The novel's world holds only its own cast, and the era range narrows with it.
    let wick = f.call("entity.facets", json!({"type": "character", "mediaId": "ember-codex"}));
    assert_eq!(count(&wick, "statuses"), 3);
    assert_eq!(all["eraMin"], 1370);
    assert_eq!(wick["eraMin"], 1398);
    assert_eq!(wick["eraMax"], 1470);
    // An empty mediaId means no scope; an unknown release gives empty facets, not an error.
    assert_eq!(f.call("entity.facets", json!({"type": "character", "mediaId": ""})), all);
    let none = f.call("entity.facets", json!({"type": "character", "mediaId": "no-such-release"}));
    assert_eq!(count(&none, "statuses"), 0);
    assert!(none.get("eraMin").is_none());
    // Same scope rule as entity.list.
    let list = f.call("entity.list", json!({"type": "character", "mediaId": "shadows-of-velmire"}));
    assert_eq!(list["total"].as_i64().unwrap(), count(&world, "statuses"));
}

#[test]
fn appears_ranks_below_mentioned() {
    let f = Fx::new();
    let d = f.call("entity.get", json!({"id": "ember-codex"}));
    let roles: Vec<&str> = d["cast"].as_array().unwrap().iter().map(|c| c["role"].as_str().unwrap()).collect();
    assert_eq!(roles, vec!["protagonist", "mentioned", "appears"]);
    let b = f.call("entity.get", json!({"id": "brenna-ashgrove"}));
    assert!(b["appearances"].as_array().unwrap().iter().any(|a| a["role"] == "appears"));
}

#[test]
fn captures_list_and_serve() {
    use std::fs;
    let f = Fx::new();
    let root = f.dir.join("caps");
    f.call("user.setSetting", json!({"key": "capturesDir", "value": root.display().to_string()}));

    // Missing folder: empty list, folder path reported, nothing created.
    let r = f.call("captures.list", json!({"entityId": "ezio-auditore-da-firenze"}));
    assert_eq!(r["files"], json!([]));
    assert_eq!(std::path::Path::new(r["folder"].as_str().unwrap()), root.join("ezio-auditore-da-firenze"));
    assert!(!root.exists());

    // Images only, sorted by name, directly inside the folder.
    let dir = root.join("ezio");
    fs::create_dir_all(dir.join("nested")).unwrap();
    for n in ["b.png", "A.jpg", "c.WEBP", "d.jpeg", "notes.txt", "e.gif"] {
        fs::write(dir.join(n), sample::TINY_PNG).unwrap();
    }
    fs::write(dir.join("nested").join("x.png"), sample::TINY_PNG).unwrap();
    fs::create_dir_all(dir.join("folder.png")).unwrap();
    let r = f.call("captures.list", json!({"entityId": "ezio"}));
    let names: Vec<&str> = r["files"].as_array().unwrap().iter().map(|x| x["name"].as_str().unwrap()).collect();
    assert_eq!(names, vec!["A.jpg", "b.png", "c.WEBP", "d.jpeg"]);
    assert_eq!(r["files"][1]["path"], "capture/ezio/b.png");
    assert_eq!(f.call("captures.list", json!({"entityId": "altair"}))["files"], json!([]));

    // The id check.
    for bad in ["", "..", "../ezio", "ezio/nested", "ezio\\nested", "a.b", "a b", "ezio:", "é", "%2e%2e", "ezio\0"] {
        assert_eq!(f.err("captures.list", json!({"entityId": bad})), "bad_args", "{bad:?}");
    }
    assert_eq!(f.err("captures.list", json!({})), "bad_args");

    // Serving: capture/ comes from the captures folder, the rest from the media folder.
    let media_dir = f.dir.join("media");
    sample::build_media(&media_dir).unwrap();
    let get = |p: &str| lore_core::media::resolve_any(Some(&media_dir), &root, p);
    assert_eq!(get("capture/ezio/b.png").unwrap(), dir.join("b.png").canonicalize().unwrap());
    assert!(get("/capture/ezio/c.WEBP").is_some());
    assert!(get("capture/ezio/A.jpg?v=2").is_some());
    assert!(get("corvin/portrait.png").is_some());
    assert!(lore_core::media::resolve_any(None, &root, "capture/ezio/b.png").is_some());
    assert!(lore_core::media::resolve_any(None, &root, "corvin/portrait.png").is_none());
    // Not an image, not a file, wrong depth.
    for p in [
        "capture/ezio/notes.txt",
        "capture/ezio/e.gif",
        "capture/ezio/folder.png",
        "capture/ezio/nested/x.png",
        "capture/ezio",
        "capture/",
        "capture",
    ] {
        assert!(get(p).is_none(), "{p}");
    }
    // Traversal in every spelling.
    fs::write(f.dir.join("secret.png"), sample::TINY_PNG).unwrap();
    fs::write(root.join("top.png"), sample::TINY_PNG).unwrap();
    for p in [
        "capture/../secret.png",
        "capture/ezio/../top.png",
        "capture/ezio/../../secret.png",
        "capture/%2e%2e/secret.png",
        "capture/ezio/%2e%2e/top.png",
        "capture/ezio/%2E%2E%2Ftop.png",
        "capture/ezio%2F..%2Ftop.png",
        "capture/ezio/..%5Ctop.png",
        "capture/ezio\\..\\top.png",
        "capture/ezio/%252e%252e/top.png",
        "capture//top.png",
        "capture/ezio//b.png",
        "capture/C:/Windows/x.png",
        "capture/ezio/b.png%00.txt",
        "capture/ezio/b.png/../../top.png",
    ] {
        assert!(get(p).is_none(), "{p}");
    }
    // A path that only starts like the prefix is the media folder's business.
    assert!(get("captures/ezio/b.png").is_none());
}
