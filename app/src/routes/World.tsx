import { useEffect, useState, type ReactNode } from "react";
import { Link } from "react-router";
import { Clearance } from "../components/Clearance";
import { dateText, isDate, isObject, present, Value, words, type FactDate } from "../components/entry/facts";
import { FileNotes, Ledger, LedgerLine, PartNote, Sections, Sources } from "../components/entry/parts";
import { EntryImage, ImageCredit } from "../components/EntryImage";
import { EntryLink } from "../components/EntryLink";
import { Cell, FileBlank, FileNotice, FileSheet, Row } from "../components/FileSheet";
import { Prose, RevealAll } from "../components/Prose";
import { RefLink } from "../components/RefLink";
import { Stamp } from "../components/Stamp";
import type { Certainty, EntityDetail, EntityType, MediaWorld, Ref } from "../lib/api-types";
import { roleLabel, TYPE_LABEL, TYPE_PLURAL } from "../lib/labels";
import { formatSpan } from "../lib/prose";
import { useLore } from "../lib/queries";
import { useScope, useUser } from "../state/user";
import { FileClearance, SetAside } from "../components/entry/controls";
import { LogLine } from "./Saga";

type Facts = Record<string, unknown>;

const KIND: Record<string, string> = {
  game: "Game",
  dlc: "DLC",
  novel: "Novel",
  comic: "Comic",
  film: "Film",
  short: "Short film",
  audio: "Audio drama",
  tabletop: "Tabletop game",
  other: "Release",
};

const ROLE: Record<string, string> = {
  mainline: "main series",
  "spin-off": "spin-off",
  expansion: "expansion",
  transmedia: "transmedia",
};

const EXTENT: { id: string; label: string }[] = [
  { id: "none", label: "None" },
  { id: "framing", label: "Framing only" },
  { id: "brief", label: "Brief" },
  { id: "moderate", label: "Moderate" },
  { id: "substantial", label: "Substantial" },
];

const LORE_KIND: { id: string; label: string }[] = [
  { id: "introduced", label: "What it introduced" },
  { id: "departure", label: "Where it steps outside" },
  { id: "retcon", label: "What it rewrote" },
  { id: "contradiction", label: "Contradictions" },
  { id: "canon-status", label: "Canon status" },
];

const COUNT_TYPES: EntityType[] = ["character", "location", "faction", "artifact", "event", "concept"];

function str(v: unknown): string | undefined {
  return typeof v === "string" && v.trim() ? v : undefined;
}

function refs(v: unknown): Ref[] {
  if (!Array.isArray(v)) return [];
  return v
    .map((x): Ref | null => (typeof x === "string" ? { name: x } : isObject(x) && typeof x.name === "string" ? (x as unknown as Ref) : null))
    .filter((x): x is Ref => x !== null);
}

function year(v: unknown): number | undefined {
  if (typeof v === "number") return v;
  if (isDate(v)) return v.year;
  return undefined;
}

function count(n: number, one: string, many: string): string {
  return `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
}

/** A release opened as its own world: its story, its cast, its places. */
export function World({ entry }: { entry: EntityDetail }) {
  const world = useLore("media.world", { id: entry.id });
  const visit = useUser((s) => s.visit);
  const [revealed, setRevealed] = useState(false);

  useEffect(() => {
    visit(entry.id, "entity");
  }, [entry.id, visit]);

  if (world.isError) {
    return (
      <FileNotice title="This world could not be opened">
        <p>{world.error.message}</p>
        <p>
          <Link to="/files?type=media" className="link">
            Back to the releases
          </Link>
        </p>
      </FileNotice>
    );
  }
  if (!world.data) return <FileBlank label="Release" />;

  return (
    <RevealAll.Provider value={revealed}>
      <WorldSheet entry={entry} world={world.data} revealed={revealed} onReveal={setRevealed} />
    </RevealAll.Provider>
  );
}

function ScopeControl({ id, name }: { id: string; name: string }) {
  const scope = useScope();
  const setSetting = useUser((s) => s.setSetting);
  const inside = scope === id;
  return inside ? (
    <>
      <span className="cell__value">Inside</span>
      <button type="button" className="btn btn--cell" onClick={() => void setSetting("scope", null)}>
        Leave this world
      </button>
      <span className="hint world-scope__hint">Lists, search, the network and the timeline show only {name}.</span>
    </>
  ) : (
    <>
      <button type="button" className="btn btn--solid btn--cell" onClick={() => void setSetting("scope", id)}>
        Enter this world
      </button>
      <span className="hint world-scope__hint">
        Lists, search, the network and the timeline will show only this release and its expansions.
      </span>
    </>
  );
}

function WorldSheet({
  entry,
  world,
  revealed,
  onReveal,
}: {
  entry: EntityDetail;
  world: MediaWorld;
  revealed: boolean;
  onReveal: (on: boolean) => void;
}) {
  const f = entry.facts as Facts;
  const readSections = useUser((s) => s.readSections);
  const mode = useUser((s) => s.spoilerMode);

  const released = isDate(f.released) ? (f.released as FactDate) : undefined;
  const releasedYear = released?.year;
  const kind = str(f.kind) ?? entry.subtype;
  const seriesRole = str(f.series_role);
  const setting = isObject(f.setting) ? f.setting : undefined;
  const settingSpan = setting ? formatSpan(year(setting.start), year(setting.end)) : formatSpan(entry.eraStart, entry.eraEnd);
  const settingPlaces = setting ? refs(setting.places) : [];
  const developer = f.developer;
  const publisher = f.publisher;
  const platforms = Array.isArray(f.platforms) ? f.platforms.filter((p): p is string => typeof p === "string") : [];

  const lines = world.chapters.map((chapter, i) => ({
    chapter,
    number: i + 1,
    read: readSections.filter((s) => s.startsWith(`${chapter.id}#`)).length,
  }));

  const counts = COUNT_TYPES.map((t) => ({ type: t, n: world.counts[t] ?? 0 })).filter((c) => c.n > 0);
  const id = entry.id;
  const media: Ref = { id, name: entry.name, type: "media" };

  return (
    <FileSheet
      fileKey={id}
      indexLabel="Released"
      index={
        <>
          {releasedYear ?? "----"}
          <span className="cell__of">
            {[kind ? (KIND[kind] ?? words(kind)) : null, seriesRole ? ROLE[seriesRole] ?? words(seriesRole) : null]
              .filter(Boolean)
              .join(", ")}
          </span>
        </>
      }
      titleLabel={world.parent ? "Expansion" : "Release"}
      title={entry.name}
      subtitle={
        entry.tagline || world.parent ? (
          <>
            {entry.tagline ? <span className="entry-tagline">{entry.tagline}</span> : null}
            {world.parent ? (
              <span className="entry-aliases">
                <span className="form-label">Expands</span> <EntryLink id={world.parent.id}>{world.parent.name}</EntryLink>
              </span>
            ) : null}
          </>
        ) : undefined
      }
      controlLabel="World"
      control={<ScopeControl id={id} name={entry.name} />}
      years={{ start: year(setting?.start) ?? entry.eraStart, end: year(setting?.end) ?? entry.eraEnd }}
      fields={
        <>
          <Cell label="Release date">{released ? dateText(released) : "Not recorded"}</Cell>
          <Cell label="Setting">
            {settingSpan || "Undated"}
            {settingPlaces.length > 0 ? (
              <span className="hint cell__line">
                {settingPlaces.map((p, i) => (
                  <span key={p.id ?? p.name}>
                    {i > 0 ? ", " : null}
                    <RefLink item={p} />
                  </span>
                ))}
              </span>
            ) : null}
          </Cell>
          <Cell label="Developer">
            {present(developer) ? <Value v={developer} /> : "Not recorded"}
            {present(publisher) ? (
              <span className="hint cell__line">
                Published by <Value v={publisher} />
              </span>
            ) : null}
          </Cell>
          <Cell label="Clearance">
            {mode === "full" ? <FileClearance revealed={revealed} onReveal={onReveal} /> : <Clearance media={media} />}
          </Cell>
          <Cell label="Set aside">
            <SetAside id={id} />
          </Cell>
        </>
      }
      foot={entry.sources.length > 0 ? <Sources sources={entry.sources} /> : undefined}
    >
      {/* Premise */}
      <Row note={<PartNote label="Premise" />}>
        <div className={entry.image ? "premise premise--with-image" : "premise"}>
          <div>
            {entry.summary ? (
              <Prose text={entry.summary} className="prose--lead" />
            ) : (
              <p className="record-notice">No premise has been written for this release yet.</p>
            )}
            {platforms.length > 0 ? (
              <p className="premise__platforms">
                <span className="form-label">Platforms</span> {platforms.join(", ")}
              </p>
            ) : null}
          </div>
          {entry.image ? (
            <figure className="premise__cover">
              <EntryImage image={entry.image} type="media" name={entry.name} className="premise__image" />
              <figcaption>
                <ImageCredit image={entry.image} />
              </figcaption>
            </figure>
          ) : null}
        </div>
      </Row>

      {/* The story */}
      <Row
        note={
          <PartNote
            label="The story"
            sub={lines.length > 0 ? count(lines.length, "chapter", "chapters") : undefined}
          />
        }
      >
        {lines.length > 0 ? (
          <ol className="loglist">
            {lines.map((line) => (
              <LogLine key={line.chapter.id} line={line} />
            ))}
          </ol>
        ) : (
          <p className="record-notice">
            The story of this release is not written yet. Its people and places are already on file below.
          </p>
        )}
      </Row>

      {/* Leads */}
      {world.leads.length > 0 ? (
        <Row note={<PartNote label="Leads" />}>
          <ul className="leads">
            {world.leads.map((lead) => (
              <li key={`${lead.entity.id}-${lead.role}`} className="lead">
                <EntryImage image={lead.entity.image} type={lead.entity.type} name={lead.entity.name} className="lead__image" />
                <div>
                  <EntryLink id={lead.entity.id} className="link lead__name">
                    {lead.entity.name}
                  </EntryLink>
                  {lead.entity.tagline ? <span className="lead__tagline">{lead.entity.tagline}</span> : null}
                </div>
                <span className="form-label lead__role">{roleLabel(lead.role)}</span>
              </li>
            ))}
          </ul>
        </Row>
      ) : null}

      {/* Inside this world */}
      <Row note={<PartNote label="Inside this world" />}>
        {counts.length > 0 ? (
          <ul className="manifest">
            {counts.map((c) => (
              <li key={c.type}>
                <Link to={`/files?type=${c.type}&media=${encodeURIComponent(id)}`} className="manifest__item">
                  <span className="manifest__n">{c.n.toLocaleString("en-US")}</span>
                  <span className="manifest__what">{(c.n === 1 ? TYPE_LABEL[c.type] : TYPE_PLURAL[c.type]).toLowerCase()}</span>
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <p className="record-notice">No people or places are filed against this release yet.</p>
        )}
        <p className="world-onward">
          <Link to={`/network?media=${encodeURIComponent(id)}`} className="link">
            Open its web of links
          </Link>
          <span className="sep"> · </span>
          <Link to={`/timeline?media=${encodeURIComponent(id)}`} className="link">
            Open its timeline
          </Link>
        </p>
      </Row>

      <PresentDay f={f} />
      <HowItPlays f={f} />
      <Reception f={f} />
      <LoreAudit f={f} />

      {/* Expansions, and the release this one expands */}
      {world.expansions.length > 0 || world.parent ? (
        <Row note={<PartNote label={world.parent ? "Part of" : "Expansions"} />}>
          <Ledger>
            {world.parent ? (
              <LedgerLine label="Expands">
                <EntryLink id={world.parent.id} className="link">
                  {world.parent.name}
                </EntryLink>
                {world.parent.tagline ? <span className="tour__in">{world.parent.tagline}</span> : null}
              </LedgerLine>
            ) : null}
            {world.expansions.map((x) => (
              <LedgerLine key={x.id} label={x.subtype ? (KIND[x.subtype] ?? words(x.subtype)) : "Expansion"}>
                <EntryLink id={x.id} className="link">
                  {x.name}
                </EntryLink>
                {x.tagline ? <span className="tour__in">{x.tagline}</span> : null}
              </LedgerLine>
            ))}
          </Ledger>
        </Row>
      ) : null}

      {entry.sections.length > 0 ? <Sections sections={entry.sections} fallbackMedia={id} /> : null}

      {entry.trivia.length > 0 ? (
        <Row note={<PartNote label="File notes" />}>
          <FileNotes items={entry.trivia} />
        </Row>
      ) : null}
    </FileSheet>
  );
}

/* ---------- The present day ---------- */

function PresentDay({ f }: { f: Facts }) {
  const md = isObject(f.modern_day) ? f.modern_day : undefined;
  if (!md) return null;
  const extent = str(md.extent);
  const at = EXTENT.findIndex((e) => e.id === extent);
  const playable = typeof md.playable === "boolean" ? md.playable : undefined;
  return (
    <Row note={<PartNote label="Present day" />}>
      {at >= 0 ? (
        <div className="extent" role="img" aria-label={`Present-day share: ${EXTENT[at].label}`}>
          <span className="extent__scale" aria-hidden="true">
            {EXTENT.map((e, i) => (
              <span key={e.id} className={i <= at && at > 0 ? "extent__step is-on" : "extent__step"} />
            ))}
          </span>
          <span className="extent__label">{EXTENT[at].label}</span>
        </div>
      ) : null}
      <Ledger>
        {playable !== undefined ? (
          <LedgerLine label="Playable">{playable ? "Yes, you control someone in the present day" : "No, it is only watched or heard"}</LedgerLine>
        ) : null}
        {present(md.lead) ? (
          <LedgerLine label="Present-day lead">
            <Value v={md.lead} />
          </LedgerLine>
        ) : null}
        {str(md.note) ? (
          <LedgerLine label="What it is">
            <Prose text={str(md.note)} inline className="ledger__prose" />
          </LedgerLine>
        ) : null}
      </Ledger>
    </Row>
  );
}

/* ---------- How it plays ---------- */

function HowItPlays({ f }: { f: Facts }) {
  const play = isObject(f.play) ? f.play : undefined;
  if (!play) return null;
  const hours = isObject(play.hours) ? play.hours : undefined;
  const knownFor = Array.isArray(play.known_for) ? play.known_for.filter((k): k is string => typeof k === "string") : [];
  return (
    <Row note={<PartNote label="How it plays" />}>
      <Ledger>
        {str(play.style) ? (
          <LedgerLine label="Style">
            {words(play.style)}
            {str(play.structure) ? <span className="tour__in">{str(play.structure)}</span> : null}
          </LedgerLine>
        ) : str(play.structure) ? (
          <LedgerLine label="Structure">{str(play.structure)}</LedgerLine>
        ) : null}
        {hours && (typeof hours.story === "number" || typeof hours.everything === "number") ? (
          <LedgerLine label="Length">
            {typeof hours.story === "number" ? (
              <>
                <span className="machine-num">{hours.story}</span> hours for the story
              </>
            ) : null}
            {typeof hours.story === "number" && typeof hours.everything === "number" ? ", " : null}
            {typeof hours.everything === "number" ? (
              <>
                <span className="machine-num">{hours.everything}</span> hours for everything
              </>
            ) : null}
          </LedgerLine>
        ) : null}
        {knownFor.length > 0 ? <LedgerLine label="Known for">{knownFor.join(", ")}</LedgerLine> : null}
        {str(play.standalone) ? (
          <LedgerLine label="On its own">
            <Prose text={str(play.standalone)} inline className="ledger__prose" />
          </LedgerLine>
        ) : null}
      </Ledger>
    </Row>
  );
}

/* ---------- Reception ---------- */

interface Score {
  source?: string;
  platform?: string;
  score?: string | number;
}

function Reception({ f }: { f: Facts }) {
  const r = isObject(f.reception) ? f.reception : undefined;
  if (!r) return null;
  const scores: Score[] = Array.isArray(r.scores) ? (r.scores.filter(isObject) as Score[]) : [];
  const said: { label: string; text?: string }[] = [
    { label: "Critics said", text: str(r.critics) },
    { label: "Players said", text: str(r.players) },
    { label: "Standing today", text: str(r.standing) },
  ];
  const awards = r.awards;
  return (
    <Row note={<PartNote label="Reception" />}>
      {scores.length > 0 ? (
        <ul className="scores">
          {scores.map((s, i) => (
            <li key={i} className="score">
              <span className="score__value">{String(s.score ?? "")}</span>
              <span className="score__source">
                {s.source}
                {s.platform ? <span className="score__platform">, {s.platform}</span> : null}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
      <Ledger>
        {present(r.sales) ? (
          <LedgerLine label="Sales">
            <Value v={r.sales} />
          </LedgerLine>
        ) : null}
        {present(awards) ? (
          <LedgerLine label="Awards">
            <Value v={awards} />
          </LedgerLine>
        ) : null}
        {said
          .filter((s) => s.text)
          .map((s) => (
            <LedgerLine key={s.label} label={s.label}>
              <Prose text={s.text} inline className="ledger__prose" />
            </LedgerLine>
          ))}
      </Ledger>
    </Row>
  );
}

/* ---------- The lore audit ---------- */

interface LoreNote {
  kind?: string;
  text?: string;
  certainty?: Certainty;
}

function LoreAudit({ f }: { f: Facts }) {
  const notes: LoreNote[] = Array.isArray(f.lore_notes) ? (f.lore_notes.filter(isObject) as LoreNote[]) : [];
  if (notes.length === 0) return null;
  const known = new Set(LORE_KIND.map((k) => k.id));
  const groups: { id: string; label: string; items: LoreNote[] }[] = [
    ...LORE_KIND.map((k) => ({ ...k, items: notes.filter((n) => n.kind === k.id) })),
    { id: "other", label: "Other notes", items: notes.filter((n) => !n.kind || !known.has(n.kind)) },
  ].filter((g) => g.items.length > 0);

  const out: ReactNode[] = [];
  for (const g of groups) {
    g.items.forEach((n, i) => {
      out.push(
        <LedgerLine
          key={`${g.id}-${i}`}
          label={i === 0 ? g.label : undefined}
          className={i === 0 ? "ledger__line--group" : "ledger__line--cont"}
          stamp={n.certainty ? <Stamp certainty={n.certainty} /> : undefined}
        >
          <Prose text={n.text} inline className="ledger__prose" />
        </LedgerLine>,
      );
    });
  }

  return (
    <Row note={<PartNote label="Lore audit" sub={count(notes.length, "note", "notes")} />}>
      <Ledger className="ledger--audit">{out}</Ledger>
    </Row>
  );
}
