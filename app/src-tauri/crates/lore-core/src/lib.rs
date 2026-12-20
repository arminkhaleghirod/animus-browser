//! lore-core: the Animus Browser's data core.
//!
//! Opens the read-only lore database and the reader's own state database, and answers every
//! command of the interface contract (`app/src/lib/api-types.ts`) through one entry point,
//! [`dispatch`].

pub mod assist;
pub mod captures;
mod common;
mod db;
mod entity;
mod error;
mod graph;
mod list;
pub mod mcp;
pub mod media;
pub mod model;
pub mod sample;
mod search;
pub mod text;
mod tour;
mod user;

pub use db::{LoreDb, UserDb};
pub use error::{CoreError, CoreResult};

use model::*;
use serde::Serialize;
use serde::de::DeserializeOwned;
use serde_json::Value;

/// Both databases. Either may be unavailable; commands that need a missing one fail with a
/// clear error instead of panicking.
pub struct Core {
    lore: Result<LoreDb, String>,
    user: Result<UserDb, String>,
    documents_dir: Option<std::path::PathBuf>,
    captures_dir: Option<std::path::PathBuf>,
}

impl Core {
    pub fn new(lore: LoreDb, user: UserDb) -> Self {
        Core { lore: Ok(lore), user: Ok(user), documents_dir: None, captures_dir: None }
    }

    /// Builds a core from whatever could be opened. The error strings are shown to the reader.
    pub fn from_parts(lore: Result<LoreDb, String>, user: Result<UserDb, String>) -> Self {
        Core { lore, user, documents_dir: None, captures_dir: None }
    }

    /// Tells the core where the user's Documents folder really is (it can be redirected);
    /// used for the default captures folder.
    pub fn with_documents_dir(mut self, dir: Option<std::path::PathBuf>) -> Self {
        self.documents_dir = dir;
        self
    }

    /// Pins the captures folder (the dev bridge's `--captures`), ahead of every other source.
    pub fn with_captures_dir(mut self, dir: Option<std::path::PathBuf>) -> Self {
        self.captures_dir = dir;
        self
    }

    /// The folder holding the reader's own screenshots, in order: a pinned folder, the `ANIMUS_CAPTURES_DIR`
    /// environment variable, the `capturesDir` user setting, then
    /// `<Documents>/Animus Browser/Captures`.
    pub fn captures_root(&self) -> std::path::PathBuf {
        if let Some(d) = &self.captures_dir {
            return d.clone();
        }
        let setting = self.user().ok().and_then(|u| {
            u.with(|c| {
                use rusqlite::OptionalExtension;
                Ok(c.query_row("SELECT value FROM setting WHERE key = 'capturesDir'", [], |r| r.get::<_, String>(0))
                    .optional()?)
            })
            .ok()
            .flatten()
        });
        // Settings are stored as JSON; only a string counts.
        let setting = setting.and_then(|t| match serde_json::from_str::<Value>(&t) {
            Ok(Value::String(s)) => Some(s),
            Ok(_) => None,
            Err(_) => Some(t),
        });
        captures::pick_root(std::env::var_os("ANIMUS_CAPTURES_DIR"), setting, self.documents_dir.as_deref())
    }

    /// Gives the two databases back (the web build swaps one while keeping the other).
    pub fn into_parts(self) -> (Result<LoreDb, String>, Result<UserDb, String>) {
        (self.lore, self.user)
    }

    pub fn lore(&self) -> CoreResult<&LoreDb> {
        self.lore.as_ref().map_err(|e| CoreError::LoreMissing(e.clone()))
    }

    pub fn user(&self) -> CoreResult<&UserDb> {
        self.user.as_ref().map_err(|e| CoreError::UserMissing(e.clone()))
    }

    /// The `meta` rows of the lore database.
    pub fn meta(&self) -> CoreResult<serde_json::Map<String, Value>> {
        self.lore()?.with(tour::meta)
    }
}

fn parse<T: DeserializeOwned>(cmd: &str, args: Value) -> CoreResult<T> {
    let args = if args.is_null() { Value::Object(Default::default()) } else { args };
    if !args.is_object() {
        return Err(CoreError::bad(cmd, "arguments must be a JSON object"));
    }
    serde_json::from_value(args).map_err(|e| CoreError::bad(cmd, e.to_string()))
}

fn out<T: Serialize>(v: T) -> CoreResult<Value> {
    Ok(serde_json::to_value(v)?)
}

/// The world of an optional release id.
fn scope(lore: &LoreDb, media_id: Option<&String>) -> Option<Vec<String>> {
    media_id.filter(|m| !m.is_empty()).map(|m| lore.world(m))
}

/// The one entry point: runs `cmd` with JSON `args` and returns the JSON result.
pub fn dispatch(core: &Core, cmd: &str, args: Value) -> CoreResult<Value> {
    match cmd {
        "stats" => {
            let _: NoArgs = parse(cmd, args)?;
            let lore = core.lore()?;
            if let Some(s) = lore.stats.get() {
                return out(s);
            }
            let s = lore.with(tour::stats)?;
            out(lore.stats.get_or_init(|| s))
        }
        "entity.get" => {
            let a: IdArgs = parse(cmd, args)?;
            out(core.lore()?.with(|c| entity::get(c, &a.id))?)
        }
        "entity.preview" => {
            let a: IdsArgs = parse(cmd, args)?;
            out(core.lore()?.with(|c| entity::preview(c, &a.ids))?)
        }
        "entity.list" => {
            let a: ListQuery = parse(cmd, args)?;
            let lore = core.lore()?;
            let w = scope(lore, a.media_id.as_ref());
            out(lore.with(|c| list::list(c, &a, w.as_deref()))?)
        }
        "entity.facets" => {
            let a: FacetsArgs = parse(cmd, args)?;
            let lore = core.lore()?;
            let w = scope(lore, a.media_id.as_ref());
            out(lore.with(|c| list::facets(c, &a.ty, w.as_deref()))?)
        }
        "search" => {
            let a: SearchArgs = parse(cmd, args)?;
            let lore = core.lore()?;
            let w = scope(lore, a.media_id.as_ref());
            let index = match lore.search_index.get() {
                Some(i) => i,
                None => {
                    let built = lore.with(search::SearchIndex::load)?;
                    lore.search_index.get_or_init(|| built)
                }
            };
            out(lore.with(|c| search::search(c, index, &a, w.as_deref()))?)
        }
        "suggest" => {
            let a: SuggestArgs = parse(cmd, args)?;
            let lore = core.lore()?;
            let w = scope(lore, a.media_id.as_ref());
            out(lore.with(|c| search::suggest(c, &a, w.as_deref()))?)
        }
        "graph.neighbors" => {
            let a: NeighborsArgs = parse(cmd, args)?;
            let lore = core.lore()?;
            let w = scope(lore, a.media_id.as_ref());
            out(lore.with(|c| graph::neighbors(c, &a, w.as_deref()))?)
        }
        "graph.path" => {
            let a: PathArgs = parse(cmd, args)?;
            out(core.lore()?.with(|c| graph::path(c, &a))?)
        }
        "graph.media" => {
            let a: MediaGraphArgs = parse(cmd, args)?;
            let lore = core.lore()?;
            let w = lore.world(&a.media_id);
            out(lore.with(|c| graph::media_graph(c, &a, &w))?)
        }
        "media.world" => {
            let a: IdArgs = parse(cmd, args)?;
            let lore = core.lore()?;
            let w = lore.world(&a.id);
            out(lore.with(|c| tour::world(c, &a.id, &w, lore.expands(&a.id), lore.expansions(&a.id)))?)
        }
        "tour.index" => {
            let a: TourIndexArgs = parse(cmd, args)?;
            let lore = core.lore()?;
            let w = scope(lore, a.media_id.as_ref());
            out(lore.with(|c| tour::index(c, w.as_deref()))?)
        }
        "tour.chapter" => {
            let a: IdArgs = parse(cmd, args)?;
            out(core.lore()?.with(|c| tour::chapter(c, &a.id))?)
        }
        "timeline" => {
            let a: TimelineArgs = parse(cmd, args)?;
            let lore = core.lore()?;
            let w = scope(lore, a.media_id.as_ref());
            out(lore.with(|c| tour::timeline(c, &a, w.as_deref()))?)
        }

        "captures.list" => {
            let a: CapturesArgs = parse(cmd, args)?;
            out(captures::list(&core.captures_root(), &a.entity_id)?)
        }

        "user.get" => {
            let _: NoArgs = parse(cmd, args)?;
            out(core.user()?.with(user::get)?)
        }
        "user.setSetting" => {
            let a: SetSettingArgs = parse(cmd, args)?;
            core.user()?.with(|c| user::set_setting(c, &a))?;
            Ok(Value::Null)
        }
        "user.setSpoilerMode" => {
            let a: SpoilerModeArgs = parse(cmd, args)?;
            core.user()?.with(|c| user::set_spoiler_mode(c, a.mode))?;
            Ok(Value::Null)
        }
        "user.unlockMedia" => {
            let a: UnlockArgs = parse(cmd, args)?;
            core.user()?.with(|c| user::unlock_media(c, &a))?;
            Ok(Value::Null)
        }
        "user.bookmark" => {
            let a: BookmarkArgs = parse(cmd, args)?;
            core.user()?.with(|c| user::bookmark(c, &a))?;
            Ok(Value::Null)
        }
        "user.markRead" => {
            let a: MarkReadArgs = parse(cmd, args)?;
            core.user()?.with(|c| user::mark_read(c, &a))?;
            Ok(Value::Null)
        }
        "user.trail" => {
            let a: TrailArgs = parse(cmd, args)?;
            out(core.user()?.with(|c| user::trail(c, a.limit))?)
        }
        "user.visit" => {
            let a: VisitArgs = parse(cmd, args)?;
            // The trail stores a display name; look it up while the lore is at hand.
            let name = match core.lore() {
                Ok(lore) => lore.with(|c| visit_name(c, &a.target, a.kind))?,
                Err(_) => None,
            }
            .unwrap_or_else(|| a.target.clone());
            core.user()?.with(|c| user::visit(c, &a.target, a.kind, &name))?;
            Ok(Value::Null)
        }
        _ => Err(CoreError::UnknownCommand(cmd.to_string())),
    }
}

fn visit_name(conn: &rusqlite::Connection, target: &str, kind: VisitKind) -> CoreResult<Option<String>> {
    use rusqlite::OptionalExtension;
    let sql = match kind {
        VisitKind::Entity => "SELECT name FROM entity WHERE id = ?1",
        VisitKind::Tour => "SELECT title FROM tour_section WHERE id = ?1 UNION ALL SELECT title FROM tour_chapter WHERE id = ?1",
    };
    Ok(conn.prepare_cached(sql)?.query_row([target], |r| r.get(0)).optional()?)
}

/// Every command name `dispatch` understands.
pub const COMMANDS: &[&str] = &[
    "stats",
    "entity.get",
    "entity.preview",
    "entity.list",
    "entity.facets",
    "search",
    "suggest",
    "graph.neighbors",
    "graph.path",
    "graph.media",
    "media.world",
    "tour.index",
    "tour.chapter",
    "timeline",
    "captures.list",
    "user.get",
    "user.setSetting",
    "user.setSpoilerMode",
    "user.unlockMedia",
    "user.bookmark",
    "user.markRead",
    "user.trail",
    "user.visit",
];
