//! Result and argument types. These mirror `app/src/lib/api-types.ts` field for field.
//! Optional TypeScript fields (`x?: T`) are `Option<T>` and are left out of the JSON when empty.

use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::BTreeMap;

pub const ENTITY_TYPES: &[&str] = &[
    "character", "location", "faction", "artifact", "event", "concept", "media", "theory", "thread",
];

pub fn is_entity_type(t: &str) -> bool {
    ENTITY_TYPES.contains(&t)
}

// ---------------------------------------------------------------- results

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Ref {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub id: Option<String>,
    pub name: String,
    #[serde(rename = "type", skip_serializing_if = "Option::is_none")]
    pub ty: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImageRef {
    pub kind: String,
    pub url: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub credit: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub source_url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub license: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EntityCard {
    pub id: String,
    #[serde(rename = "type")]
    pub ty: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub subtype: Option<String>,
    pub name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tagline: Option<String>,
    pub status: String,
    pub canon: String,
    pub tier: i64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub era_start: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub era_end: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub era_label: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub image: Option<ImageRef>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EntityPreview {
    #[serde(flatten)]
    pub card: EntityCard,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub summary: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Section {
    pub heading: String,
    pub body: String,
    pub media: Vec<Ref>,
    pub certainty: String,
    pub spoiler: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub spoiler_media: Option<Ref>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Trivia {
    pub text: String,
    pub kind: String,
    pub certainty: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct Source {
    pub title: String,
    pub url: String,
    pub site: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Moment {
    pub id: i64,
    pub owner: Ref,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub year: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub month: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub day: Option<i64>,
    pub circa: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub label: Option<String>,
    pub text: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub media: Option<Ref>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub place: Option<Ref>,
    pub certainty: String,
    pub spoiler: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub spoiler_media: Option<Ref>,
    pub refs: Vec<Ref>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RelationView {
    pub id: i64,
    pub kind: String,
    pub direction: &'static str,
    pub other: EntityCard,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub label: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub note: Option<String>,
    pub certainty: String,
    pub spoiler: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub spoiler_media: Option<Ref>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub from_year: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub until_year: Option<i64>,
    pub origin: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct AppearanceView {
    pub media: EntityCard,
    pub role: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub note: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct CastMember {
    pub entity: EntityCard,
    pub role: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub note: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TourMention {
    pub section_id: String,
    pub chapter_id: String,
    pub chapter_title: String,
    pub section_title: String,
    pub seq: i64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub date_label: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Asset {
    pub id: i64,
    pub path: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub author: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub license: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub license_url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub source_url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub width: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub height: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub caption: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EntityDetail {
    #[serde(flatten)]
    pub preview: EntityPreview,
    pub aliases: Vec<String>,
    pub facts: Value,
    pub sections: Vec<Section>,
    pub trivia: Vec<Trivia>,
    pub moments: Vec<Moment>,
    pub relations: Vec<RelationView>,
    pub appearances: Vec<AppearanceView>,
    pub cast: Vec<CastMember>,
    pub cast_total: i64,
    pub mentioned_by: Vec<EntityCard>,
    pub mentioned_by_total: i64,
    pub tour_mentions: Vec<TourMention>,
    pub threads: Vec<EntityCard>,
    pub theories: Vec<EntityCard>,
    pub assets: Vec<Asset>,
    pub sources: Vec<Source>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub wiki_title: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub wiki_url: Option<String>,
    pub word_count: i64,
}

#[derive(Debug, Clone, Serialize)]
pub struct ListResult {
    pub total: i64,
    pub items: Vec<EntityCard>,
}

#[derive(Debug, Clone, Serialize)]
pub struct ValueCount {
    pub value: String,
    pub count: i64,
}

#[derive(Debug, Clone, Serialize)]
pub struct CaptureFile {
    /// Relative to the media root: capture/<entity id>/<file name>.
    pub path: String,
    pub name: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct CaptureList {
    /// Absolute path of the folder, whether or not it exists yet.
    pub folder: String,
    pub files: Vec<CaptureFile>,
}

#[derive(Debug, Clone, Serialize)]
pub struct MediaCount {
    pub media: Ref,
    pub count: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Facets {
    pub subtypes: Vec<ValueCount>,
    pub media: Vec<MediaCount>,
    pub letters: Vec<ValueCount>,
    pub statuses: Vec<ValueCount>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub era_min: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub era_max: Option<i64>,
}

#[derive(Debug, Clone, Serialize)]
pub struct SearchHit {
    pub kind: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub entity: Option<EntityCard>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tour: Option<TourMention>,
    pub snippet: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct SearchResult {
    pub total: i64,
    pub hits: Vec<SearchHit>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GraphEdge {
    pub src: String,
    pub dst: String,
    pub kind: String,
    pub certainty: String,
    pub spoiler: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub spoiler_media_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub label: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct Graph {
    pub nodes: Vec<EntityCard>,
    pub edges: Vec<GraphEdge>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TourChapterCard {
    pub id: String,
    pub title: String,
    pub kind: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub media: Option<Ref>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub period_label: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub year_start: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub year_end: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub released: Option<String>,
    pub chrono_sort: f64,
    pub release_sort: f64,
    pub protagonists: Vec<Ref>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub synopsis: Option<String>,
    pub word_count: i64,
    pub section_count: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TourSection {
    pub id: String,
    pub seq: i64,
    pub title: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub date_label: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub year: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub brief: Option<String>,
    pub body: String,
    pub places: Vec<Ref>,
    pub featured: Vec<Ref>,
    pub word_count: i64,
}

#[derive(Debug, Clone, Serialize)]
pub struct TourChapter {
    #[serde(flatten)]
    pub card: TourChapterCard,
    pub sections: Vec<TourSection>,
    pub threads: Vec<EntityCard>,
    pub sources: Vec<Source>,
}

#[derive(Debug, Clone, Serialize)]
pub struct MediaWorld {
    pub media: EntityPreview,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub parent: Option<EntityCard>,
    pub expansions: Vec<EntityCard>,
    pub chapters: Vec<TourChapterCard>,
    pub counts: BTreeMap<String, i64>,
    pub leads: Vec<CastMember>,
}

#[derive(Debug, Clone, Serialize, Default)]
pub struct TypeCount {
    pub full: i64,
    pub record: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Stats {
    pub entities: i64,
    pub full: i64,
    pub records: i64,
    pub by_type: BTreeMap<String, TypeCount>,
    pub tour_chapters: i64,
    pub tour_words: i64,
    pub moments: i64,
    pub relations: i64,
    pub built_at: String,
    pub wave: i64,
}

#[derive(Debug, Clone, Serialize)]
pub struct Timeline {
    pub total: i64,
    pub moments: Vec<Moment>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Bookmark {
    pub id: String,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UserState {
    pub spoiler_mode: String,
    pub unlocked_media: Vec<String>,
    pub bookmarks: Vec<Bookmark>,
    pub read_sections: Vec<String>,
    pub settings: serde_json::Map<String, Value>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TrailStep {
    pub id: i64,
    pub target: String,
    pub kind: String,
    pub name: String,
    pub visited_at: String,
}

// ---------------------------------------------------------------- arguments

#[derive(Debug, Deserialize, Default)]
#[serde(deny_unknown_fields)]
pub struct NoArgs {}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct IdArgs {
    pub id: String,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct IdsArgs {
    pub ids: Vec<String>,
}

#[derive(Debug, Deserialize, Default)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct ListQuery {
    #[serde(rename = "type")]
    pub ty: Option<String>,
    pub subtype: Option<String>,
    pub media_id: Option<String>,
    pub faction_id: Option<String>,
    pub era_from: Option<i64>,
    pub era_to: Option<i64>,
    pub tier_max: Option<i64>,
    pub status: Option<String>,
    pub canon: Option<String>,
    pub letter: Option<String>,
    pub q: Option<String>,
    pub sort: Option<String>,
    pub offset: Option<u32>,
    pub limit: Option<u32>,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct CapturesArgs {
    pub entity_id: String,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct FacetsArgs {
    #[serde(rename = "type")]
    pub ty: String,
    pub media_id: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct SearchArgs {
    pub q: String,
    pub types: Option<Vec<String>>,
    pub include_tour: Option<bool>,
    pub media_id: Option<String>,
    /// Also match classified text. Default false.
    pub spoilers: Option<bool>,
    pub offset: Option<u32>,
    pub limit: Option<u32>,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
#[serde(rename_all = "camelCase")]
pub struct SuggestArgs {
    pub q: String,
    pub media_id: Option<String>,
    pub limit: Option<u32>,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
#[serde(rename_all = "camelCase")]
pub struct NeighborsArgs {
    pub id: String,
    pub media_id: Option<String>,
    pub depth: Option<u32>,
    pub kinds: Option<Vec<String>>,
    pub certainty: Option<Vec<String>>,
    pub mentions: Option<bool>,
    pub limit: Option<u32>,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct MediaGraphArgs {
    pub media_id: String,
    pub types: Option<Vec<String>>,
    pub limit: Option<u32>,
}

#[derive(Debug, Deserialize, Default)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct TourIndexArgs {
    pub media_id: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct PathArgs {
    pub from: String,
    pub to: String,
    pub max_depth: Option<u32>,
}

#[derive(Debug, Deserialize, Default)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct TimelineArgs {
    pub from: Option<i64>,
    pub to: Option<i64>,
    pub media_id: Option<String>,
    pub owner_type: Option<String>,
    pub offset: Option<u32>,
    pub limit: Option<u32>,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SetSettingArgs {
    pub key: String,
    #[serde(default)]
    pub value: Value,
}

#[derive(Debug, Deserialize, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum SpoilerMode {
    Gated,
    Full,
}

impl SpoilerMode {
    pub fn as_str(self) -> &'static str {
        match self {
            SpoilerMode::Gated => "gated",
            SpoilerMode::Full => "full",
        }
    }
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SpoilerModeArgs {
    pub mode: SpoilerMode,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct UnlockArgs {
    pub media_id: String,
    pub on: bool,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct BookmarkArgs {
    pub id: String,
    pub on: bool,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct MarkReadArgs {
    pub section_id: String,
    pub read: bool,
}

#[derive(Debug, Deserialize, Default)]
#[serde(deny_unknown_fields)]
pub struct TrailArgs {
    pub limit: Option<u32>,
}

#[derive(Debug, Deserialize, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum VisitKind {
    Entity,
    Tour,
}

impl VisitKind {
    pub fn as_str(self) -> &'static str {
        match self {
            VisitKind::Entity => "entity",
            VisitKind::Tour => "tour",
        }
    }
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct VisitArgs {
    pub target: String,
    pub kind: VisitKind,
}
