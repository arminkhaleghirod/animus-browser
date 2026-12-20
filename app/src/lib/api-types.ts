// The contract between the Rust core (lore-core `dispatch`) and the interface.
// Every command takes one JSON object and returns one JSON value. Field names are camelCase.
// The Rust side mirrors these shapes with serde; change both together.

export type EntityType =
  | "character"
  | "location"
  | "faction"
  | "artifact"
  | "event"
  | "concept"
  | "media"
  | "theory"
  | "thread";

export type Certainty = "canon" | "inferred" | "theory" | "disputed" | "non-canon";
export type Spoiler = "none" | "minor" | "major";
export type Status = "full" | "record";
export type Canon = "canon" | "non-canon" | "disputed" | "mixed";

/** A reference to something that may or may not have an entry. No `id` means no entry exists. */
export interface Ref {
  id?: string;
  name: string;
  type?: EntityType;
}

export interface ImageRef {
  /** wiki = loaded live from the source wiki; commons = stored with the app; capture = the owner's own screenshot */
  kind: "wiki" | "commons" | "capture";
  /** Remote URL for wiki images; a path relative to the media root for commons and capture images. */
  url: string;
  credit?: string;
  sourceUrl?: string;
  license?: string;
}

/** The compact shape used for lists, link previews, graph nodes and search hits. */
export interface EntityCard {
  id: string;
  type: EntityType;
  subtype?: string;
  name: string;
  tagline?: string;
  status: Status;
  canon: Canon;
  /** 1 = S (central) … 4 = C (minor) */
  tier: number;
  eraStart?: number;
  eraEnd?: number;
  eraLabel?: string;
  image?: ImageRef;
}

/** Card plus the spoiler-safe summary, for hover previews. */
export interface EntityPreview extends EntityCard {
  summary?: string;
}

export interface Section {
  heading: string;
  /** Prose markup: [[id|text]] resolved links, [[?Title|text]] links with no entry, ||@media-id: text|| spoilers, *italic*. */
  body: string;
  media: Ref[];
  certainty: Certainty;
  spoiler: Spoiler;
  spoilerMedia?: Ref;
}

export interface Trivia {
  text: string;
  kind: "development" | "easter-egg" | "history" | "reception" | "continuity";
  certainty: Certainty;
}

export interface Source {
  title: string;
  url: string;
  site: string;
}

export interface Moment {
  id: number;
  owner: Ref;
  year?: number;
  month?: number;
  day?: number;
  circa: boolean;
  /** The date as shown to the reader. */
  label?: string;
  text: string;
  media?: Ref;
  place?: Ref;
  certainty: Certainty;
  spoiler: Spoiler;
  spoilerMedia?: Ref;
  refs: Ref[];
}

/** A typed link as seen from the entity whose page is open. */
export interface RelationView {
  id: number;
  /** Canonical kind, e.g. "child-of". */
  kind: string;
  /** out = this entity KIND other; in = other KIND this entity; both = symmetric. */
  direction: "out" | "in" | "both";
  other: EntityCard;
  /** How the other entity is described from here ("father"), when the writer gave one. */
  label?: string;
  note?: string;
  certainty: Certainty;
  spoiler: Spoiler;
  spoilerMedia?: Ref;
  fromYear?: number;
  untilYear?: number;
  origin: "written" | "infobox";
}

export interface AppearanceView {
  media: EntityCard;
  role: string;
  note?: string;
}

export interface CastMember {
  entity: EntityCard;
  role: string;
  note?: string;
}

/** Where the tour mentions an entity. */
export interface TourMention {
  sectionId: string;
  chapterId: string;
  chapterTitle: string;
  sectionTitle: string;
  seq: number;
  dateLabel?: string;
}

export interface Asset {
  id: number;
  path: string;
  title?: string;
  author?: string;
  license?: string;
  licenseUrl?: string;
  sourceUrl?: string;
  width?: number;
  height?: number;
  caption?: string;
}

export interface EntityDetail extends EntityPreview {
  aliases: string[];
  /** Type-specific facts. Reference values arrive as Ref objects. See docs/content-spec.md section 8. */
  facts: Record<string, unknown>;
  sections: Section[];
  trivia: Trivia[];
  moments: Moment[];
  relations: RelationView[];
  appearances: AppearanceView[];
  /** Media entities only: who and what appears in this release, most prominent first (capped at 400). */
  cast: CastMember[];
  castTotal: number;
  /** Entries whose text links here, most prominent first (capped at 60). */
  mentionedBy: EntityCard[];
  mentionedByTotal: number;
  tourMentions: TourMention[];
  /** Threads and theories that involve this entity. */
  threads: EntityCard[];
  theories: EntityCard[];
  assets: Asset[];
  sources: Source[];
  wikiTitle?: string;
  wikiUrl?: string;
  wordCount: number;
}

export interface ListQuery {
  type?: EntityType;
  subtype?: string;
  /** Only entities that appear in this release. */
  mediaId?: string;
  /** Only entities with a member-of, leader-of, founder-of or part-of relation to this faction. */
  factionId?: string;
  /** Overlap with a year range. */
  eraFrom?: number;
  eraTo?: number;
  /** 1 = only S, 2 = S and A, and so on. */
  tierMax?: number;
  status?: Status;
  canon?: Canon;
  /** First letter of sort_name, or "#" for anything that is not a letter. */
  letter?: string;
  /** Substring filter on names and aliases. */
  q?: string;
  sort?: "name" | "tier" | "era";
  offset?: number;
  limit?: number;
}

export interface ListResult {
  total: number;
  items: EntityCard[];
}

export interface Facets {
  subtypes: { value: string; count: number }[];
  media: { media: Ref; count: number }[];
  letters: { value: string; count: number }[];
  statuses: { value: Status; count: number }[];
  eraMin?: number;
  eraMax?: number;
}

export interface SearchHit {
  kind: "entity" | "tour";
  entity?: EntityCard;
  tour?: TourMention;
  /** Plain text with the matched words wrapped in \u0001 … \u0002. */
  snippet: string;
}

export interface SearchResult {
  total: number;
  hits: SearchHit[];
}

export interface GraphEdge {
  src: string;
  dst: string;
  /** Canonical relation kind, or "mention" for an untyped link. */
  kind: string;
  certainty: Certainty;
  spoiler: Spoiler;
  spoilerMediaId?: string;
  label?: string;
}

export interface Graph {
  nodes: EntityCard[];
  edges: GraphEdge[];
}

export interface TourChapterCard {
  id: string;
  title: string;
  kind: "isu" | "historical" | "modern";
  media?: Ref;
  periodLabel?: string;
  yearStart?: number;
  yearEnd?: number;
  released?: string;
  chronoSort: number;
  releaseSort: number;
  protagonists: Ref[];
  synopsis?: string;
  wordCount: number;
  sectionCount: number;
}

export interface TourSection {
  id: string;
  seq: number;
  title: string;
  dateLabel?: string;
  year?: number;
  brief?: string;
  body: string;
  places: Ref[];
  featured: Ref[];
  wordCount: number;
}

export interface TourChapter extends TourChapterCard {
  sections: TourSection[];
  threads: EntityCard[];
  sources: Source[];
}

/** One release opened as its own world: its story, its cast, its places. */
export interface MediaWorld {
  media: EntityPreview;
  /** The release this one expands, if it is a DLC or expansion. */
  parent?: EntityCard;
  /** Releases that expand this one, oldest first. */
  expansions: EntityCard[];
  /** Tour chapters for this release and its expansions, in story order. */
  chapters: TourChapterCard[];
  /** How many entities appear in this world, by entity type. */
  counts: Record<string, number>;
  /** Protagonists and antagonists. */
  leads: CastMember[];
}

export interface Stats {
  entities: number;
  full: number;
  records: number;
  byType: Record<string, { full: number; record: number }>;
  tourChapters: number;
  tourWords: number;
  moments: number;
  relations: number;
  builtAt: string;
  wave: number;
}

export interface CaptureList {
  /** Absolute path of the folder for this entry, whether or not it exists yet. */
  folder: string;
  /** Image files found there. `path` is relative to the media root: capture/<entity id>/<file name>. */
  files: { path: string; name: string }[];
}

export interface UserState {
  /** unset until the reader answers the question at the start of the tour */
  spoilerMode: "gated" | "full" | "unset";
  /** Releases whose spoilers are revealed in gated mode. */
  unlockedMedia: string[];
  bookmarks: { id: string; createdAt: string }[];
  /** Tour section ids the reader has finished. */
  readSections: string[];
  /** Free-form interface settings (theme, tour order, last position). */
  settings: Record<string, unknown>;
}

export interface TrailStep {
  id: number;
  /** An entity id or a tour section id. */
  target: string;
  kind: "entity" | "tour";
  name: string;
  visitedAt: string;
}

/** Every command the core understands: name -> [arguments, result]. */
export interface Commands {
  stats: [Record<string, never>, Stats];

  "entity.get": [{ id: string }, EntityDetail];
  "entity.preview": [{ ids: string[] }, EntityPreview[]];
  "entity.list": [ListQuery, ListResult];
  /** With `mediaId`, counts describe that world only. */
  "entity.facets": [{ type: EntityType; mediaId?: string }, Facets];

  // Scope: wherever a command takes `mediaId`, results are limited to that release's world,
  // meaning the release itself plus every release whose facts.expands points at it.

  /** Full-text search over entries and tour sections. */
  search: [
    {
      q: string;
      types?: EntityType[];
      includeTour?: boolean;
      mediaId?: string;
      /** Also match text that is classified (inside spoilers). Send true only when the reader's clearance is full. Default false. */
      spoilers?: boolean;
      offset?: number;
      limit?: number;
    },
    SearchResult,
  ];
  /** Fast name completion for the command palette. */
  suggest: [{ q: string; mediaId?: string; limit?: number }, EntityCard[]];

  /** The network around one entity. Depth 1 or 2. `mentions` adds untyped links. With `mediaId`, only nodes that appear in that world (the centre is always kept). */
  "graph.neighbors": [
    {
      id: string;
      depth?: number;
      kinds?: string[];
      certainty?: Certainty[];
      mentions?: boolean;
      mediaId?: string;
      limit?: number;
    },
    Graph,
  ];
  /** Shortest chain of typed links between two entities, or null. */
  "graph.path": [{ from: string; to: string; maxDepth?: number }, Graph | null];
  /** The web of one release: its most prominent entities (default limit 120) and the typed links among them. */
  "graph.media": [{ mediaId: string; types?: EntityType[]; limit?: number }, Graph];

  /** One release as a world. */
  "media.world": [{ id: string }, MediaWorld];

  /** All chapters, or with `mediaId` only that world's chapters. */
  "tour.index": [{ mediaId?: string }, TourChapterCard[]];
  "tour.chapter": [{ id: string }, TourChapter];

  /** Dated moments across all entities, oldest first. */
  timeline: [{ from?: number; to?: number; mediaId?: string; ownerType?: EntityType; offset?: number; limit?: number }, { total: number; moments: Moment[] }];

  /** The reader's own screenshots for one entry: image files in <captures folder>/<entity id>/. */
  "captures.list": [{ entityId: string }, CaptureList];

  "user.get": [Record<string, never>, UserState];
  "user.setSetting": [{ key: string; value: unknown }, null];
  "user.setSpoilerMode": [{ mode: "gated" | "full" }, null];
  "user.unlockMedia": [{ mediaId: string; on: boolean }, null];
  "user.bookmark": [{ id: string; on: boolean }, null];
  "user.markRead": [{ sectionId: string; read: boolean }, null];
  "user.trail": [{ limit?: number }, TrailStep[]];
  "user.visit": [{ target: string; kind: "entity" | "tour" }, null];
}

export type CommandName = keyof Commands;
export type Args<C extends CommandName> = Commands[C][0];
export type Result<C extends CommandName> = Commands[C][1];
