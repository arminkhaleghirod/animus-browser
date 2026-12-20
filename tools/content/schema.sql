-- Animus Browser lore database (read-only at runtime).
-- Built by tools/content/build_db.py from data/**/*.json and research/registry.jsonl.
-- Read by the Rust crate app/src-tauri/crates/lore-core. Both sides treat this file as the contract.
--
-- Conventions
--   * Years are integers; BCE is negative (49 BCE = -49). There is no year 0 in the data.
--   * JSON columns hold UTF-8 JSON text.
--   * Prose columns keep the authoring markup: [[Target|text]] links already rewritten to
--     [[id|text]] (resolved) or [[?Title|text]] (no entry exists), and ||spoiler|| spans rewritten to
--     ||@media-id: text|| with the media id always present.
--   * certainty: canon | inferred | theory | disputed | non-canon
--   * spoiler:   none | minor | major

CREATE TABLE meta (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
) WITHOUT ROWID;
-- keys: schema_version, built_at, content_wave, entity_count, full_count, record_count

CREATE TABLE entity (
  id          TEXT PRIMARY KEY,
  type        TEXT NOT NULL,   -- character|location|faction|artifact|event|concept|media|theory|thread
  subtype     TEXT,            -- facts.kind for location/faction/artifact/media/thread; NULL otherwise
  name        TEXT NOT NULL,
  sort_name   TEXT NOT NULL,   -- lowercase, diacritics stripped, leading "the " removed
  tagline     TEXT,
  summary     TEXT,            -- prose markup, spoiler-safe
  status      TEXT NOT NULL,   -- 'full' = written profile; 'record' = facts only, not yet written
  canon       TEXT NOT NULL DEFAULT 'canon',  -- canon|non-canon|disputed|mixed
  tier        INTEGER NOT NULL DEFAULT 4,     -- 1 = S, 2 = A, 3 = B, 4 = C
  era_start   INTEGER,
  era_end     INTEGER,
  era_label   TEXT,
  facts       TEXT NOT NULL DEFAULT '{}',     -- JSON object; reference values resolved to {"id","name"} or {"name"}
  sections    TEXT NOT NULL DEFAULT '[]',     -- JSON array of {heading, body, media:[id], certainty, spoiler, spoiler_media}
  trivia      TEXT NOT NULL DEFAULT '[]',     -- JSON array of {text, kind, certainty}
  image       TEXT,                           -- JSON {kind:'wiki'|'commons', url?, path?, credit, source_url, license?} or NULL
  sources     TEXT NOT NULL DEFAULT '[]',     -- JSON array of {title, url, site}
  wiki_title  TEXT,
  wiki_url    TEXT,
  inlinks     INTEGER NOT NULL DEFAULT 0,     -- how many other entries link here (prominence)
  word_count  INTEGER NOT NULL DEFAULT 0,
  wave        INTEGER
) WITHOUT ROWID;
CREATE INDEX entity_browse_idx ON entity (type, tier, sort_name);
CREATE INDEX entity_era_idx    ON entity (era_start, era_end);

-- Every name an entity can be found under: its name, aliases and wiki redirects.
CREATE TABLE alias (
  entity_id TEXT NOT NULL REFERENCES entity (id),
  alias     TEXT NOT NULL,
  norm      TEXT NOT NULL,                    -- lowercase, diacritics stripped
  kind      TEXT NOT NULL DEFAULT 'alias',    -- name|alias|redirect
  PRIMARY KEY (entity_id, norm)
) WITHOUT ROWID;
CREATE INDEX alias_norm_idx ON alias (norm);

-- Typed, directed links. Each fact is stored once, in canonical direction.
-- Canonical kinds: child-of, sibling-of, spouse-of, partner-of, descendant-of, relative-of,
--   mentor-of, ally-of, friend-of, rival-of, enemy-of, served, commanded,
--   killed, betrayed, rescued, member-of, leader-of, founder-of, part-of, successor-of,
--   born-in, died-in, lived-in, ruled, based-in, located-in, occurred-at,
--   wielded, created, owner-of, participated-in, reincarnation-of, alias-of, about, related-to
-- Authoring inverses (parent-of, killed-by, ...) are flipped to these by the builder.
-- Symmetric kinds (sibling-of, spouse-of, partner-of, relative-of, ally-of, friend-of, rival-of, enemy-of, related-to)
-- are stored with src < dst.
CREATE TABLE relation (
  id            INTEGER PRIMARY KEY,
  src           TEXT NOT NULL REFERENCES entity (id),
  dst           TEXT NOT NULL REFERENCES entity (id),
  kind          TEXT NOT NULL,
  src_label     TEXT,      -- how src is described on dst's page ("son")
  dst_label     TEXT,      -- how dst is described on src's page ("father")
  note          TEXT,
  certainty     TEXT NOT NULL DEFAULT 'canon',
  spoiler       TEXT NOT NULL DEFAULT 'none',
  spoiler_media TEXT,      -- media entity id
  from_year     INTEGER,
  until_year    INTEGER,
  origin        TEXT NOT NULL DEFAULT 'written'   -- written|infobox
);
CREATE INDEX relation_src_idx ON relation (src, kind);
CREATE INDEX relation_dst_idx ON relation (dst, kind);

-- Untyped "this entry mentions that entry" graph, from prose links and wiki links.
CREATE TABLE mention (
  src    TEXT NOT NULL,
  dst    TEXT NOT NULL,
  weight INTEGER NOT NULL DEFAULT 1,
  origin TEXT NOT NULL,     -- prose|wiki
  PRIMARY KEY (src, dst, origin)
) WITHOUT ROWID;
CREATE INDEX mention_dst_idx ON mention (dst);

CREATE TABLE appearance (
  entity_id TEXT NOT NULL REFERENCES entity (id),
  media_id  TEXT NOT NULL REFERENCES entity (id),
  role      TEXT NOT NULL DEFAULT 'supporting',
  -- protagonist|antagonist|major|supporting|minor|cameo|mentioned|main-setting|setting
  -- 'appears' is used only by record entities (status = 'record'): the wiki lists the release but says no more.
  note      TEXT,
  PRIMARY KEY (entity_id, media_id)
) WITHOUT ROWID;
CREATE INDEX appearance_media_idx ON appearance (media_id, role);

-- Dated facts: a character's life events, an artifact changing hands, the steps of a thread.
CREATE TABLE moment (
  id            INTEGER PRIMARY KEY,
  owner_id      TEXT NOT NULL REFERENCES entity (id),
  seq           INTEGER NOT NULL,       -- order within the owner
  year          INTEGER,
  month         INTEGER,
  day           INTEGER,
  circa         INTEGER NOT NULL DEFAULT 0,
  sort_key      REAL,                   -- year + (month-1)/12 + (day-1)/372; NULL when undated
  label         TEXT,                   -- date as shown to the reader
  text          TEXT NOT NULL,          -- prose markup
  media_id      TEXT,
  place_id      TEXT,
  certainty     TEXT NOT NULL DEFAULT 'canon',
  spoiler       TEXT NOT NULL DEFAULT 'none',
  spoiler_media TEXT
);
CREATE INDEX moment_owner_idx ON moment (owner_id, seq);
CREATE INDEX moment_time_idx  ON moment (sort_key);

-- Every entity a moment involves (owner included).
CREATE TABLE moment_ref (
  moment_id INTEGER NOT NULL REFERENCES moment (id),
  entity_id TEXT NOT NULL,
  PRIMARY KEY (moment_id, entity_id)
) WITHOUT ROWID;
CREATE INDEX moment_ref_entity_idx ON moment_ref (entity_id);

CREATE TABLE tour_chapter (
  id            TEXT PRIMARY KEY,
  title         TEXT NOT NULL,
  kind          TEXT NOT NULL,          -- isu|historical|modern
  media_id      TEXT,
  period_label  TEXT,
  year_start    INTEGER,
  year_end      INTEGER,
  released      TEXT,                   -- ISO date of the release
  chrono_sort   REAL NOT NULL,          -- in-universe order
  release_sort  REAL NOT NULL,          -- order of release
  protagonists  TEXT NOT NULL DEFAULT '[]',   -- JSON array of {id?, name}
  synopsis      TEXT,
  threads       TEXT NOT NULL DEFAULT '[]',   -- JSON array of entity ids
  sources       TEXT NOT NULL DEFAULT '[]',
  word_count    INTEGER NOT NULL DEFAULT 0,
  section_count INTEGER NOT NULL DEFAULT 0
) WITHOUT ROWID;

CREATE TABLE tour_section (
  id         TEXT PRIMARY KEY,          -- <chapter id>#<nn>
  chapter_id TEXT NOT NULL REFERENCES tour_chapter (id),
  seq        INTEGER NOT NULL,
  title      TEXT NOT NULL,
  date_label TEXT,
  year       INTEGER,
  brief      TEXT,
  body       TEXT NOT NULL,             -- prose markup
  places     TEXT NOT NULL DEFAULT '[]',     -- JSON array of {id?, name}
  featured   TEXT NOT NULL DEFAULT '[]',     -- JSON array of {id?, name}
  word_count INTEGER NOT NULL DEFAULT 0
) WITHOUT ROWID;
CREATE INDEX tour_section_chapter_idx ON tour_section (chapter_id, seq);

-- Which tour sections mention which entity ("appears in the story at ...").
CREATE TABLE tour_ref (
  section_id TEXT NOT NULL,
  entity_id  TEXT NOT NULL,
  PRIMARY KEY (section_id, entity_id)
) WITHOUT ROWID;
CREATE INDEX tour_ref_entity_idx ON tour_ref (entity_id);

-- Freely licensed images stored with the app (Wikimedia Commons).
CREATE TABLE asset (
  id          INTEGER PRIMARY KEY,
  entity_id   TEXT NOT NULL REFERENCES entity (id),
  path        TEXT NOT NULL,            -- relative to the media folder
  title       TEXT,
  author      TEXT,
  license     TEXT,
  license_url TEXT,
  source_url  TEXT,
  width       INTEGER,
  height      INTEGER,
  caption     TEXT,
  sort        INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX asset_entity_idx ON asset (entity_id, sort);

-- Full-text search over entities and tour sections. Markup is stripped before indexing.
-- kind: 'entity' | 'tour'. For tour rows, id is the tour_section id and type is 'tour'.
--
-- Spoiler safety: the two text columns never overlap.
--   body    only text that is safe to show to a reader who has not cleared the spoilers: summary, section
--           and moment text whose spoiler is 'none' (with every inline ||...|| span cut out), and the same
--           treatment of prose facts (creed, outcome, claim, premise, first_seen, reception paragraphs, lore
--           notes, modern-day note, standalone advice).
--   secret  everything that is classified: the contents of inline ||...|| spans, and the whole text (heading
--           included) of any section or moment whose spoiler is 'minor' or 'major'.
-- An unqualified MATCH searches every column, secret included. A reader whose clearance does not allow
-- spoilers must be searched with the secret column excluded, for example
--   WHERE search MATCH '- secret : (ezio AND forli)'        or
--   WHERE search MATCH '{name aliases tagline body} : (ezio AND forli)'
-- and only readers who have cleared the spoilers may use an unqualified MATCH (or 'secret : ...').
CREATE VIRTUAL TABLE search USING fts5 (
  id UNINDEXED,
  kind UNINDEXED,
  type UNINDEXED,
  name,
  aliases,
  tagline,
  body,
  secret,
  tokenize = "unicode61 remove_diacritics 2",
  prefix = '2 3'
);
