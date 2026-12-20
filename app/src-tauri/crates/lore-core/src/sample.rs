//! A small invented sample lore database, built from the real schema. Used by the tests
//! and by `devserver --sample`. Every name here is made up.

use crate::error::CoreResult;
use crate::text::fold;
use rusqlite::{Connection, params};
use serde_json::json;
use std::path::Path;

/// The lore database contract, shared with the Python builder.
pub const SCHEMA_SQL: &str = include_str!("../../../../../tools/content/schema.sql");

struct E<'a> {
    id: &'a str,
    ty: &'a str,
    subtype: Option<&'a str>,
    name: &'a str,
    aliases: &'a [&'a str],
    tagline: &'a str,
    summary: &'a str,
    status: &'a str,
    canon: &'a str,
    tier: i64,
    era: (Option<i64>, Option<i64>, Option<&'a str>),
    facts: serde_json::Value,
    sections: serde_json::Value,
    trivia: serde_json::Value,
    image: Option<serde_json::Value>,
    inlinks: i64,
}

fn sort_name(name: &str) -> String {
    let n = fold(name);
    n.strip_prefix("the ").map(str::to_string).unwrap_or(n)
}

/// Strips `[[id|text]]` and `[[?Title|text]]` links down to their text.
fn strip_links(s: &str) -> String {
    let mut out = String::new();
    let mut rest = s;
    while let Some(i) = rest.find("[[") {
        out.push_str(&rest[..i]);
        let after = &rest[i + 2..];
        match after.find("]]") {
            Some(j) => {
                let inner = &after[..j];
                out.push_str(inner.rsplit('|').next().unwrap_or(inner));
                rest = &after[j + 2..];
            }
            None => {
                rest = after;
            }
        }
    }
    out.push_str(rest);
    out
}

/// Strips `[[id|text]]`, `[[?Title|text]]`, `||@media: text||` and `*` markup for indexing.
fn plain(s: &str) -> String {
    let (open, secret) = split_secret(s);
    format!("{open}{secret}")
}

/// Splits marked-up text the way the real builder does for the search table: the first part
/// is the text outside `||...||` spans (safe to show), the second the contents of the spans.
fn split_secret(s: &str) -> (String, String) {
    let linked = strip_links(s);
    let (mut open, mut secret) = (String::new(), String::new());
    for (i, part) in linked.split("||").enumerate() {
        if i % 2 == 1 {
            let part = if part.starts_with('@') { part.split_once(": ").map(|x| x.1).unwrap_or(part) } else { part };
            if !secret.is_empty() {
                secret.push(' ');
            }
            secret.push_str(part);
        } else {
            open.push_str(part);
        }
    }
    (open.replace('*', ""), secret.replace('*', ""))
}

fn entities() -> Vec<E<'static>> {
    let shadows = json!({"id": "shadows-of-velmire", "name": "Shadows of Velmire"});
    let velmire = json!({"id": "port-velmire", "name": "Port Velmire"});
    vec![
        E {
            id: "corvin-ashgrove",
            ty: "character",
            subtype: None,
            name: "Corvin Ashgrove",
            aliases: &["The Grey Lantern", "Corvin"],
            tagline: "Dockside orphan who rose to lead the Brotherhood of Ash in Port Velmire",
            summary: "Corvin Ashgrove was raised on the docks of [[port-velmire|Port Velmire]] by his father [[mathis-ashgrove|Mathis]].",
            status: "full",
            canon: "canon",
            tier: 1,
            era: (Some(1402), Some(1460), Some("Velmire, 15th century")),
            facts: json!({
                "born": {"year": 1402, "label": "1402", "place": velmire},
                "gender": "male",
                "affiliations": [{"group": {"id": "brotherhood-of-ash", "name": "Brotherhood of Ash"}, "role": "Mentor"}],
                "first_appearance": shadows,
                "voice": "An invented performer",
                "unknown_ref": {"name": "Somebody Unwritten"}
            }),
            sections: json!([
                {"heading": "Early life", "body": "Born in [[port-velmire|Port Velmire]], Corvin learned the rope trade.", "media": ["shadows-of-velmire"], "certainty": "canon", "spoiler": "none"},
                {"heading": "The fall of Tessaly Marr", "body": "||@shadows-of-velmire: Corvin killed [[tessaly-marr|Tessaly Marr]] on the Spire.||", "media": ["shadows-of-velmire"], "certainty": "canon", "spoiler": "major", "spoiler_media": "shadows-of-velmire"},
                {"heading": "The echo theory", "body": "Fans think Corvin and Élodie share an ancestor.", "media": [], "certainty": "theory", "spoiler": "none"}
            ]),
            trivia: json!([
                {"text": "His coat was redesigned twice during development.", "kind": "development"},
                {"text": "A disputed birth year appears in the novel.", "kind": "continuity", "certainty": "disputed"}
            ]),
            image: Some(json!({"kind": "commons", "path": "corvin/portrait.png", "credit": "Invented credit", "source_url": "https://example.invalid/corvin", "license": "CC0"})),
            inlinks: 40,
        },
        E {
            id: "mathis-ashgrove",
            ty: "character",
            subtype: None,
            name: "Mathis Ashgrove",
            aliases: &[],
            tagline: "Rope-maker of Port Velmire and father of Corvin",
            summary: "A rope-maker on the Velmire docks.",
            status: "full",
            canon: "canon",
            tier: 2,
            era: (Some(1370), Some(1431), None),
            facts: json!({}),
            sections: json!([]),
            trivia: json!([]),
            image: None,
            inlinks: 12,
        },
        E {
            id: "brenna-ashgrove",
            ty: "character",
            subtype: None,
            name: "Brenna Ashgrove",
            aliases: &[],
            tagline: "Corvin's elder sister",
            summary: "Corvin's elder sister.",
            status: "record",
            canon: "canon",
            tier: 3,
            era: (Some(1398), None, None),
            facts: json!({}),
            sections: json!([]),
            trivia: json!([]),
            image: None,
            inlinks: 5,
        },
        E {
            id: "elodie-varenne",
            ty: "character",
            subtype: None,
            name: "Élodie Varenne",
            aliases: &["La Lanterne"],
            tagline: "Lantern Order cartographer",
            summary: "A cartographer in the service of the [[order-of-the-lantern|Order of the Lantern]].",
            status: "full",
            canon: "canon",
            tier: 2,
            era: (Some(1405), Some(1470), None),
            facts: json!({}),
            sections: json!([]),
            trivia: json!([]),
            image: Some(json!({"kind": "wiki", "url": "https://example.invalid/elodie.png", "credit": "Invented wiki"})),
            inlinks: 20,
        },
        E {
            id: "tessaly-marr",
            ty: "character",
            subtype: None,
            name: "Tessaly Marr",
            aliases: &[],
            tagline: "Grand Lantern of Port Velmire",
            summary: "Head of the Lantern Order in Port Velmire.",
            status: "full",
            canon: "canon",
            tier: 2,
            era: (Some(1390), Some(1447), None),
            facts: json!({}),
            sections: json!([]),
            trivia: json!([]),
            image: None,
            inlinks: 18,
        },
        E {
            id: "brother-quill",
            ty: "character",
            subtype: None,
            name: "Brother Quill",
            aliases: &[],
            tagline: "Old Mentor of the Brotherhood of Ash",
            summary: "The Brotherhood's archivist.",
            status: "full",
            canon: "canon",
            tier: 3,
            era: (Some(1380), Some(1440), None),
            facts: json!({}),
            sections: json!([]),
            trivia: json!([]),
            image: None,
            inlinks: 6,
        },
        E {
            id: "old-wick",
            ty: "character",
            subtype: None,
            name: "Old Wick",
            aliases: &[],
            tagline: "Storyteller of the Ember Codex",
            summary: "Narrator of the novel, who tells of [[corvin-ashgrove|Corvin]].",
            status: "record",
            canon: "non-canon",
            tier: 4,
            era: (Some(1470), None, None),
            facts: json!({}),
            sections: json!([]),
            trivia: json!([]),
            image: None,
            inlinks: 1,
        },
        E {
            id: "port-velmire",
            ty: "location",
            subtype: Some("city"),
            name: "Port Velmire",
            aliases: &["Velmire"],
            tagline: "Harbour city of the invented north",
            summary: "A harbour city.",
            status: "full",
            canon: "canon",
            tier: 1,
            era: (None, None, None),
            facts: json!({"kind": "city", "real_world": false}),
            sections: json!([]),
            trivia: json!([]),
            image: None,
            inlinks: 50,
        },
        E {
            id: "spire-of-hollin",
            ty: "location",
            subtype: Some("landmark"),
            name: "Spire of Hollin",
            aliases: &[],
            tagline: "Bell tower over the Velmire harbour",
            summary: "A bell tower.",
            status: "record",
            canon: "canon",
            tier: 3,
            era: (None, None, None),
            facts: json!({"kind": "landmark", "parent": velmire}),
            sections: json!([]),
            trivia: json!([]),
            image: None,
            inlinks: 4,
        },
        E {
            id: "brotherhood-of-ash",
            ty: "faction",
            subtype: Some("brotherhood"),
            name: "Brotherhood of Ash",
            aliases: &[],
            tagline: "Secret society of Port Velmire",
            summary: "A secret society.",
            status: "full",
            canon: "canon",
            tier: 1,
            era: (Some(1300), Some(1500), None),
            facts: json!({"kind": "brotherhood"}),
            sections: json!([]),
            trivia: json!([]),
            image: None,
            inlinks: 30,
        },
        E {
            id: "order-of-the-lantern",
            ty: "faction",
            subtype: Some("order"),
            name: "Order of the Lantern",
            aliases: &["Lantern Order"],
            tagline: "Rival order that rules Port Velmire",
            summary: "A rival order.",
            status: "full",
            canon: "canon",
            tier: 1,
            era: (Some(1200), Some(1500), None),
            facts: json!({"kind": "order"}),
            sections: json!([]),
            trivia: json!([]),
            image: None,
            inlinks: 28,
        },
        E {
            id: "prism-of-ashes",
            ty: "artifact",
            subtype: Some("relic"),
            name: "Prism of Ashes",
            aliases: &[],
            tagline: "Smoky glass relic that shows old memories",
            summary: "A relic.",
            status: "full",
            canon: "canon",
            tier: 2,
            era: (None, None, None),
            facts: json!({"kind": "relic"}),
            sections: json!([]),
            trivia: json!([]),
            image: None,
            inlinks: 9,
        },
        E {
            id: "siege-of-port-velmire",
            ty: "event",
            subtype: None,
            name: "Siege of Port Velmire",
            aliases: &[],
            tagline: "Three-month siege of the harbour in 1431",
            summary: "A siege.",
            status: "record",
            canon: "canon",
            tier: 3,
            era: (Some(1431), Some(1431), None),
            facts: json!({}),
            sections: json!([]),
            trivia: json!([]),
            image: None,
            inlinks: 3,
        },
        E {
            id: "lantern-memory",
            ty: "concept",
            subtype: None,
            name: "Lantern Memory",
            aliases: &[],
            tagline: "Invented idea with no links at all",
            summary: "Isolated on purpose.",
            status: "record",
            canon: "canon",
            tier: 4,
            era: (None, None, None),
            facts: json!({}),
            sections: json!([]),
            trivia: json!([]),
            image: None,
            inlinks: 0,
        },
        E {
            id: "shadows-of-velmire",
            ty: "media",
            subtype: Some("game"),
            name: "Shadows of Velmire",
            aliases: &[],
            tagline: "Invented game set in Port Velmire",
            summary: "An invented game.",
            status: "full",
            canon: "canon",
            tier: 1,
            era: (Some(1402), Some(1447), None),
            facts: json!({"kind": "game", "released": {"year": 2031, "month": 3, "label": "March 2031"}, "series_role": "mainline"}),
            sections: json!([]),
            trivia: json!([]),
            image: None,
            inlinks: 60,
        },
        E {
            id: "velmire-drowned-bell",
            ty: "media",
            subtype: Some("dlc"),
            name: "Velmire: The Drowned Bell",
            aliases: &[],
            tagline: "Invented expansion",
            summary: "An expansion.",
            status: "full",
            canon: "canon",
            tier: 2,
            era: (Some(1430), Some(1431), None),
            facts: json!({"kind": "dlc", "released": {"year": 2032, "label": "2032"}, "expands": shadows}),
            sections: json!([]),
            trivia: json!([]),
            image: None,
            inlinks: 10,
        },
        E {
            id: "ember-codex",
            ty: "media",
            subtype: Some("novel"),
            name: "The Ember Codex",
            aliases: &[],
            tagline: "Invented novel",
            summary: "A novel.",
            status: "full",
            canon: "non-canon",
            tier: 3,
            era: (Some(1470), None, None),
            facts: json!({"kind": "novel", "released": {"year": 2033, "label": "2033"}}),
            sections: json!([]),
            trivia: json!([]),
            image: None,
            inlinks: 2,
        },
        E {
            id: "theory-ashgrove-echo",
            ty: "theory",
            subtype: None,
            name: "The Ashgrove Echo",
            aliases: &[],
            tagline: "Fan theory that Corvin and Élodie share an ancestor",
            summary: "Fans argue the two are distant cousins.",
            status: "full",
            canon: "canon",
            tier: 3,
            era: (None, None, None),
            facts: json!({"claim": "Corvin and Élodie share an ancestor.", "status": "open", "popularity": "known"}),
            sections: json!([]),
            trivia: json!([]),
            image: None,
            inlinks: 2,
        },
        E {
            id: "thread-prism-journey",
            ty: "thread",
            subtype: Some("artifact"),
            name: "The Prism's journey",
            aliases: &[],
            tagline: "How the Prism of Ashes changed hands",
            summary: "The Prism passes from Mathis to Corvin.",
            status: "full",
            canon: "canon",
            tier: 3,
            era: (Some(1420), Some(1447), None),
            facts: json!({"kind": "artifact"}),
            sections: json!([]),
            trivia: json!([]),
            image: None,
            inlinks: 2,
        },
    ]
}

#[allow(clippy::type_complexity)]
const RELATIONS: &[(&str, &str, &str, Option<&str>, Option<&str>, &str, &str, Option<&str>)] = &[
    // src, dst, kind, src_label, dst_label, certainty, spoiler, spoiler_media
    ("corvin-ashgrove", "mathis-ashgrove", "child-of", Some("son"), Some("father"), "canon", "none", None),
    ("brenna-ashgrove", "corvin-ashgrove", "sibling-of", Some("sister"), Some("brother"), "canon", "none", None),
    ("corvin-ashgrove", "tessaly-marr", "enemy-of", None, None, "canon", "none", None),
    ("corvin-ashgrove", "tessaly-marr", "killed", Some("killer"), Some("victim"), "canon", "major", Some("shadows-of-velmire")),
    ("brother-quill", "corvin-ashgrove", "mentor-of", Some("mentor"), Some("student"), "canon", "none", None),
    ("corvin-ashgrove", "brotherhood-of-ash", "leader-of", None, Some("led"), "canon", "minor", Some("shadows-of-velmire")),
    ("brenna-ashgrove", "brotherhood-of-ash", "member-of", None, None, "canon", "none", None),
    ("brother-quill", "brotherhood-of-ash", "member-of", None, None, "canon", "none", None),
    ("tessaly-marr", "order-of-the-lantern", "leader-of", None, None, "canon", "none", None),
    ("elodie-varenne", "order-of-the-lantern", "member-of", None, Some("employer"), "canon", "none", None),
    ("corvin-ashgrove", "port-velmire", "born-in", None, None, "canon", "none", None),
    ("spire-of-hollin", "port-velmire", "located-in", None, None, "canon", "none", None),
    ("corvin-ashgrove", "prism-of-ashes", "wielded", None, None, "inferred", "none", None),
    ("siege-of-port-velmire", "port-velmire", "occurred-at", None, None, "canon", "none", None),
    ("corvin-ashgrove", "siege-of-port-velmire", "participated-in", None, None, "canon", "none", None),
    ("theory-ashgrove-echo", "corvin-ashgrove", "about", None, None, "theory", "none", None),
    ("theory-ashgrove-echo", "elodie-varenne", "about", None, None, "theory", "none", None),
];

const MENTIONS: &[(&str, &str, &str)] = &[
    ("old-wick", "corvin-ashgrove", "prose"),
    ("elodie-varenne", "corvin-ashgrove", "wiki"),
    ("mathis-ashgrove", "corvin-ashgrove", "prose"),
    ("theory-ashgrove-echo", "corvin-ashgrove", "prose"),
    ("corvin-ashgrove", "port-velmire", "prose"),
    ("elodie-varenne", "order-of-the-lantern", "prose"),
];

const APPEARANCES: &[(&str, &str, &str)] = &[
    ("corvin-ashgrove", "shadows-of-velmire", "protagonist"),
    ("corvin-ashgrove", "velmire-drowned-bell", "major"),
    ("tessaly-marr", "shadows-of-velmire", "antagonist"),
    ("mathis-ashgrove", "shadows-of-velmire", "supporting"),
    ("brenna-ashgrove", "shadows-of-velmire", "minor"),
    ("elodie-varenne", "shadows-of-velmire", "major"),
    ("elodie-varenne", "ember-codex", "mentioned"),
    ("brother-quill", "velmire-drowned-bell", "antagonist"),
    ("old-wick", "ember-codex", "protagonist"),
    ("brenna-ashgrove", "ember-codex", "appears"),
    ("port-velmire", "shadows-of-velmire", "main-setting"),
    ("spire-of-hollin", "shadows-of-velmire", "setting"),
    ("brotherhood-of-ash", "shadows-of-velmire", "major"),
    ("order-of-the-lantern", "shadows-of-velmire", "major"),
    ("prism-of-ashes", "velmire-drowned-bell", "major"),
];

struct M {
    owner: &'static str,
    seq: i64,
    ymd: (Option<i64>, Option<i64>, Option<i64>),
    label: Option<&'static str>,
    text: &'static str,
    media: Option<&'static str>,
    place: Option<&'static str>,
    certainty: &'static str,
    spoiler: &'static str,
    spoiler_media: Option<&'static str>,
    refs: &'static [&'static str],
}

fn moments() -> Vec<M> {
    vec![
        M { owner: "corvin-ashgrove", seq: 0, ymd: (Some(1402), None, None), label: Some("1402"), text: "Born in [[port-velmire|Port Velmire]].", media: Some("shadows-of-velmire"), place: Some("port-velmire"), certainty: "canon", spoiler: "none", spoiler_media: None, refs: &["corvin-ashgrove", "mathis-ashgrove"] },
        M { owner: "corvin-ashgrove", seq: 1, ymd: (Some(1431), Some(3), Some(4)), label: Some("4 March 1431"), text: "Holds the harbour gate during the siege.", media: Some("velmire-drowned-bell"), place: Some("port-velmire"), certainty: "canon", spoiler: "none", spoiler_media: None, refs: &["corvin-ashgrove", "siege-of-port-velmire"] },
        M { owner: "corvin-ashgrove", seq: 2, ymd: (Some(1447), None, None), label: Some("1447"), text: "Kills Tessaly Marr on the Spire of Hollin.", media: Some("shadows-of-velmire"), place: Some("spire-of-hollin"), certainty: "canon", spoiler: "major", spoiler_media: Some("shadows-of-velmire"), refs: &["corvin-ashgrove", "tessaly-marr"] },
        M { owner: "corvin-ashgrove", seq: 3, ymd: (None, None, None), label: None, text: "Undated rumour of a second Prism.", media: None, place: None, certainty: "theory", spoiler: "none", spoiler_media: None, refs: &["corvin-ashgrove"] },
        M { owner: "thread-prism-journey", seq: 0, ymd: (Some(1420), None, None), label: Some("c. 1420"), text: "Mathis finds the Prism in the harbour mud.", media: Some("velmire-drowned-bell"), place: None, certainty: "canon", spoiler: "none", spoiler_media: None, refs: &["prism-of-ashes", "mathis-ashgrove"] },
        M { owner: "thread-prism-journey", seq: 1, ymd: (Some(1431), None, None), label: Some("1431"), text: "The Prism passes to Corvin.", media: Some("velmire-drowned-bell"), place: None, certainty: "inferred", spoiler: "minor", spoiler_media: None, refs: &["prism-of-ashes", "corvin-ashgrove"] },
        M { owner: "brother-quill", seq: 0, ymd: (Some(1430), None, None), label: Some("1430"), text: "Quill rings the drowned bell.", media: Some("velmire-drowned-bell"), place: Some("spire-of-hollin"), certainty: "canon", spoiler: "none", spoiler_media: None, refs: &["brother-quill"] },
        M { owner: "old-wick", seq: 0, ymd: (Some(1470), None, None), label: Some("1470"), text: "Old Wick begins his tale.", media: Some("ember-codex"), place: None, certainty: "non-canon", spoiler: "none", spoiler_media: None, refs: &["old-wick", "corvin-ashgrove"] },
        M { owner: "mathis-ashgrove", seq: 0, ymd: (Some(1425), None, None), label: Some("1425"), text: "Mathis teaches Corvin knots (no release given).", media: None, place: None, certainty: "canon", spoiler: "none", spoiler_media: None, refs: &["mathis-ashgrove", "corvin-ashgrove"] },
    ]
}

/// Builds the sample database at `path` (replacing any file there).
pub fn build(path: &Path) -> CoreResult<()> {
    if path.exists() {
        std::fs::remove_file(path)?;
    }
    let mut conn = Connection::open(path)?;
    conn.execute_batch(SCHEMA_SQL)?;
    let tx = conn.transaction()?;
    {
        let ents = entities();
        let mut meta = tx.prepare("INSERT INTO meta (key, value) VALUES (?1, ?2)")?;
        let full = ents.iter().filter(|e| e.status == "full").count();
        for (k, v) in [
            ("schema_version", "1".to_string()),
            ("built_at", "2026-12-19T00:00:00Z".to_string()),
            ("content_wave", "1".to_string()),
            ("entity_count", ents.len().to_string()),
            ("full_count", full.to_string()),
            ("record_count", (ents.len() - full).to_string()),
            ("sample", "true".to_string()),
        ] {
            meta.execute(params![k, v])?;
        }

        let mut ins = tx.prepare(
            "INSERT INTO entity (id, type, subtype, name, sort_name, tagline, summary, status, canon, tier, \
               era_start, era_end, era_label, facts, sections, trivia, image, sources, wiki_title, wiki_url, inlinks, word_count, wave) \
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20, ?21, ?22, 1)",
        )?;
        let mut alias = tx.prepare("INSERT OR IGNORE INTO alias (entity_id, alias, norm, kind) VALUES (?1, ?2, ?3, ?4)")?;
        let mut fts = tx.prepare(
            "INSERT INTO search (id, kind, type, name, aliases, tagline, body, secret) VALUES (?1, 'entity', ?2, ?3, ?4, ?5, ?6, ?7)",
        )?;
        for e in &ents {
            let sources = json!([{"title": e.name, "url": format!("https://example.invalid/wiki/{}", e.id), "site": "other"}]);
            let body_plain: String = {
                let mut b = plain(e.summary);
                if let Some(arr) = e.sections.as_array() {
                    for s in arr {
                        b.push_str("\n\n");
                        b.push_str(&plain(s["body"].as_str().unwrap_or("")));
                    }
                }
                b
            };
            // Search columns: `body` holds only unclassified text, `secret` everything classified
            // (inline spans, and whole sections whose spoiler is minor or major).
            let (mut fts_body, mut fts_secret) = split_secret(e.summary);
            if let Some(arr) = e.sections.as_array() {
                for s in arr {
                    let text = s["body"].as_str().unwrap_or("");
                    if matches!(s["spoiler"].as_str(), Some("minor" | "major")) {
                        fts_secret.push_str("\n\n");
                        fts_secret.push_str(&plain(s["heading"].as_str().unwrap_or("")));
                        fts_secret.push('\n');
                        fts_secret.push_str(&plain(text));
                    } else {
                        let (open, secret) = split_secret(text);
                        fts_body.push_str("\n\n");
                        fts_body.push_str(&open);
                        if !secret.is_empty() {
                            fts_secret.push_str("\n\n");
                            fts_secret.push_str(&secret);
                        }
                    }
                }
            }
            ins.execute(params![
                e.id,
                e.ty,
                e.subtype,
                e.name,
                sort_name(e.name),
                e.tagline,
                e.summary,
                e.status,
                e.canon,
                e.tier,
                e.era.0,
                e.era.1,
                e.era.2,
                e.facts.to_string(),
                e.sections.to_string(),
                e.trivia.to_string(),
                e.image.as_ref().map(|i| i.to_string()),
                sources.to_string(),
                e.name,
                format!("https://example.invalid/wiki/{}", e.id),
                e.inlinks,
                body_plain.split_whitespace().count() as i64,
            ])?;
            alias.execute(params![e.id, e.name, fold(e.name), "name"])?;
            for a in e.aliases {
                alias.execute(params![e.id, a, fold(a), "alias"])?;
            }
            fts.execute(params![e.id, e.ty, e.name, e.aliases.join(" | "), e.tagline, fts_body, fts_secret])?;
        }

        let mut rel = tx.prepare(
            "INSERT INTO relation (src, dst, kind, src_label, dst_label, note, certainty, spoiler, spoiler_media, from_year, until_year, origin) \
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, 'written')",
        )?;
        for (i, (s, d, k, sl, dl, c, sp, sm)) in RELATIONS.iter().enumerate() {
            let note = if *k == "child-of" { Some("Raised alone by his father.") } else { None };
            let from = if i == 5 { Some(1440) } else { None };
            rel.execute(params![s, d, k, sl, dl, note, c, sp, sm, from, Option::<i64>::None])?;
        }
        let mut men = tx.prepare("INSERT INTO mention (src, dst, weight, origin) VALUES (?1, ?2, 1, ?3)")?;
        for (s, d, o) in MENTIONS {
            men.execute(params![s, d, o])?;
        }
        let mut app = tx.prepare("INSERT INTO appearance (entity_id, media_id, role, note) VALUES (?1, ?2, ?3, ?4)")?;
        for (e, m, r) in APPEARANCES {
            let note = if *e == "port-velmire" { Some("Where the whole story takes place.") } else { None };
            app.execute(params![e, m, r, note])?;
        }

        let mut mom = tx.prepare(
            "INSERT INTO moment (owner_id, seq, year, month, day, circa, sort_key, label, text, media_id, place_id, certainty, spoiler, spoiler_media) \
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14)",
        )?;
        let mut mref = tx.prepare("INSERT INTO moment_ref (moment_id, entity_id) VALUES (?1, ?2)")?;
        for m in moments() {
            let (y, mo, d) = m.ymd;
            let sort_key = y.map(|y| {
                y as f64 + (mo.unwrap_or(1) - 1) as f64 / 12.0 + (d.unwrap_or(1) - 1) as f64 / 372.0
            });
            let circa = i64::from(m.label.is_some_and(|l| l.starts_with("c.")));
            mom.execute(params![
                m.owner, m.seq, y, mo, d, circa, sort_key, m.label, m.text, m.media, m.place, m.certainty, m.spoiler,
                m.spoiler_media
            ])?;
            let id = tx.last_insert_rowid();
            for r in m.refs {
                mref.execute(params![id, r])?;
            }
        }

        // Tour.
        let mut ch = tx.prepare(
            "INSERT INTO tour_chapter (id, title, kind, media_id, period_label, year_start, year_end, released, chrono_sort, release_sort, \
               protagonists, synopsis, threads, sources, word_count, section_count) \
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, '[]', ?14, ?15)",
        )?;
        let mut sec = tx.prepare(
            "INSERT INTO tour_section (id, chapter_id, seq, title, date_label, year, brief, body, places, featured, word_count) \
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
        )?;
        let mut tref = tx.prepare("INSERT INTO tour_ref (section_id, entity_id) VALUES (?1, ?2)")?;
        let mut tfts = tx.prepare(
            "INSERT INTO search (id, kind, type, name, aliases, tagline, body, secret) VALUES (?1, 'tour', 'tour', ?2, '', ?3, ?4, ?5)",
        )?;
        #[allow(clippy::type_complexity)]
        let chapters: &[(&str, &str, &str, &str, &str, i64, i64, &str, f64, f64, &[(&str, &str, i64, &str, &[&str])])] = &[
            (
                "tour-shadows-of-velmire", "The harbour war", "historical", "shadows-of-velmire", "Port Velmire, 1402 to 1447",
                1402, 1447, "2031-03-01", 1402.0, 2031.2,
                &[
                    ("tour-shadows-of-velmire#01", "A rope-maker's son", 1402, "Corvin grows up on the [[port-velmire|Port Velmire]] docks beside [[mathis-ashgrove|Mathis]].", &["corvin-ashgrove", "mathis-ashgrove", "port-velmire"]),
                    ("tour-shadows-of-velmire#02", "The Spire", 1447, "Corvin climbs the [[spire-of-hollin|Spire of Hollin]]. ||Tessaly Marr falls.||", &["corvin-ashgrove", "tessaly-marr", "spire-of-hollin"]),
                ],
            ),
            (
                "tour-drowned-bell", "The drowned bell", "historical", "velmire-drowned-bell", "Port Velmire, 1430 to 1431",
                1430, 1431, "2032-01-01", 1430.0, 2032.0,
                &[("tour-drowned-bell#01", "Bell under the water", 1430, "[[brother-quill|Brother Quill]] rings the drowned bell beneath the harbour.", &["brother-quill", "prism-of-ashes"])],
            ),
            (
                "tour-ember-codex", "Old Wick's tale", "historical", "ember-codex", "1470",
                1470, 1470, "2033-01-01", 1470.0, 2033.0,
                &[("tour-ember-codex#01", "By the fire", 1470, "[[old-wick|Old Wick]] tells the story of Corvin to children.", &["old-wick", "corvin-ashgrove"])],
            ),
        ];
        for (id, title, kind, media, period, ys, ye, rel_date, chrono, rsort, sections) in chapters {
            let words: i64 = sections.iter().map(|s| plain(s.3).split_whitespace().count() as i64).sum();
            let protagonists = if *media == "ember-codex" {
                json!([{"id": "old-wick", "name": "Old Wick"}, {"name": "An Unwritten Child"}])
            } else {
                json!([{"id": "corvin-ashgrove", "name": "Corvin Ashgrove"}])
            };
            let threads = if *media == "shadows-of-velmire" { json!(["thread-prism-journey", "missing-thread"]) } else { json!([]) };
            ch.execute(params![
                id, title, kind, media, period, ys, ye, rel_date, chrono, rsort,
                protagonists.to_string(), format!("Synopsis of {title}."), threads.to_string(), words, sections.len() as i64
            ])?;
            for (n, (sid, stitle, year, body, refs)) in sections.iter().enumerate() {
                let places = json!([{"id": "port-velmire", "name": "Port Velmire"}]);
                let featured: Vec<serde_json::Value> =
                    refs.iter().map(|r| json!({"id": r, "name": r})).collect();
                sec.execute(params![
                    sid, id, n as i64 + 1, stitle, format!("Port Velmire, {year}"), year, format!("Brief of {stitle}."),
                    body, places.to_string(), serde_json::Value::Array(featured).to_string(),
                    plain(body).split_whitespace().count() as i64
                ])?;
                for r in refs.iter() {
                    tref.execute(params![sid, r])?;
                }
                let (open, secret) = split_secret(body);
                tfts.execute(params![sid, stitle, title, open, secret])?;
            }
        }

        tx.execute(
            "INSERT INTO asset (entity_id, path, title, author, license, license_url, source_url, width, height, caption, sort) \
             VALUES ('corvin-ashgrove', 'corvin/portrait.png', 'Portrait', 'Invented artist', 'CC0', \
                     'https://creativecommons.org/publicdomain/zero/1.0/', 'https://example.invalid/portrait', 1, 1, 'A tiny portrait', 0)",
            [],
        )?;
    }
    tx.commit()?;
    Ok(())
}

/// A 1x1 PNG, so the sample media folder has something real to serve.
pub const TINY_PNG: &[u8] = &[
    0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0x00, 0x00, 0x00, 0x0D, 0x49, 0x48, 0x44, 0x52, 0x00, 0x00, 0x00,
    0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00, 0x00, 0x1F, 0x15, 0xC4, 0x89, 0x00, 0x00, 0x00, 0x0D, 0x49,
    0x44, 0x41, 0x54, 0x78, 0x9C, 0x63, 0xF8, 0xCF, 0xC0, 0xF0, 0x1F, 0x00, 0x05, 0x00, 0x01, 0xFF, 0x89, 0x99, 0x3D,
    0x1D, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4E, 0x44, 0xAE, 0x42, 0x60, 0x82,
];

/// Writes the sample media folder (one image) under `dir`.
pub fn build_media(dir: &Path) -> CoreResult<()> {
    std::fs::create_dir_all(dir.join("corvin"))?;
    std::fs::write(dir.join("corvin").join("portrait.png"), TINY_PNG)?;
    Ok(())
}
