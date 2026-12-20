import { useRef, useState, type ReactNode } from "react";
import { Link } from "react-router";
import { mediaUrl, openExternal } from "../../lib/api";
import type {
  AppearanceView,
  Asset,
  EntityCard,
  Moment,
  RelationView,
  Section,
  Source,
  TourMention,
  Trivia,
} from "../../lib/api-types";
import { RELATION_GROUPS, relationPhrase, roleLabel, TYPE_LABEL } from "../../lib/labels";
import { formatSpan, formatYear, plainText } from "../../lib/prose";
import { EntryLink } from "../EntryLink";
import { Row } from "../FileSheet";
import { Prose } from "../Prose";
import { RefLink, RefList } from "../RefLink";
import { Stamp } from "../Stamp";
import { Bar, ClassifiedBlock, liftProps, useClassified } from "./Classified";

function two(n: number): string {
  return String(n).padStart(2, "0");
}

/** The margin note that names a part of the file, with an optional count or date under it. */
export function PartNote({ label, sub }: { label: string; sub?: ReactNode }) {
  return (
    <>
      <span className="form-label note__label">{label}</span>
      {sub !== undefined && sub !== null && sub !== "" ? <span className="note__date">{sub}</span> : null}
    </>
  );
}

/** Ruled lines with a short label on the left and the text beside it. A list of facts, never a table. */
export function Ledger({ children, className }: { children: ReactNode; className?: string }) {
  return <ul className={className ? `ledger ${className}` : "ledger"}>{children}</ul>;
}

export function LedgerLine({
  label,
  children,
  stamp,
  className,
}: {
  label?: ReactNode;
  children: ReactNode;
  stamp?: ReactNode;
  className?: string;
}) {
  return (
    <li className={className ? `ledger__line ${className}` : "ledger__line"}>
      <span className="ledger__label">{label}</span>
      <div className="ledger__body">
        {children}
        {stamp ? <span className="ledger__stamp">{stamp}</span> : null}
      </div>
    </li>
  );
}

/* ---------- Long lists open short ---------- */

/**
 * A long ledger opens with its first lines and keeps the rest one press away, so a file with
 * sixty moments and a hundred links still reads as a file. Returns how many lines to draw and
 * the line that opens or closes the rest (null when the list is short enough to show whole).
 */
function useFold(total: number, opensWith: number): [number, ReactNode] {
  const [open, setOpen] = useState(false);
  const bar = useRef<HTMLParagraphElement>(null);
  // Folding away two or three lines costs the reader more than it saves.
  if (total <= opensWith + 3) return [total, null];
  const toggle = () => {
    const closing = open;
    setOpen(!open);
    // After closing, the lines above are gone: keep the reader at the control they just pressed.
    if (closing) requestAnimationFrame(() => bar.current?.scrollIntoView({ block: "center" }));
  };
  return [
    open ? total : opensWith,
    <p className="fold" ref={bar} key="fold">
      <span className="fold__count">{open ? `All ${total} shown` : `${opensWith} of ${total} shown`}</span>
      <button type="button" className="fold__btn" aria-expanded={open} onClick={toggle}>
        {open ? `Show the first ${opensWith} only` : `Show all ${total}`}
      </button>
    </p>,
  ];
}

/* ---------- Written sections ---------- */

function SectionBody({ section, fallbackMedia }: { section: Section; fallbackMedia?: string }) {
  const mediaId = section.spoilerMedia?.id ?? section.media[0]?.id ?? fallbackMedia;
  const words = plainText(section.body).split(/\s+/).length;
  return (
    <ClassifiedBlock
      mediaId={mediaId}
      mediaName={section.spoilerMedia?.name ?? section.media[0]?.name}
      spoiler={section.spoiler}
      what="section"
      lines={Math.ceil(words / 45) + 1}
    >
      <h2>
        {section.heading}
        <Stamp certainty={section.certainty} />
      </h2>
      <Prose text={section.body} />
    </ClassifiedBlock>
  );
}

/** The written profile: each section with the releases it draws on in the margin. */
export function Sections({ sections, fallbackMedia }: { sections: Section[]; fallbackMedia?: string }) {
  return (
    <>
      {sections.map((section, i) => (
        <Row
          key={`${i}-${section.heading}`}
          note={
            <PartNote
              label={section.media.length > 0 ? "Drawn from" : "Section"}
              sub={
                section.media.length > 0 ? (
                  <span className="note__list note__list--inline">
                    {section.media.map((m) => (
                      <RefLink key={m.id ?? m.name} item={m} />
                    ))}
                  </span>
                ) : undefined
              }
            />
          }
        >
          <SectionBody section={section} fallbackMedia={fallbackMedia} />
        </Row>
      ))}
    </>
  );
}

/* ---------- Chronology ---------- */

function momentDate(m: Moment): string {
  if (m.label) return m.label;
  if (m.year !== undefined && m.year !== null) return `${m.circa ? "c. " : ""}${formatYear(m.year)}`;
  return "Undated";
}

function MomentMeta({ m, ownerId }: { m: Moment; ownerId: string }) {
  const others = m.refs.filter((r) => r.id !== ownerId && r.id !== m.place?.id);
  const bits: ReactNode[] = [];
  if (m.place) bits.push(<RefLink key="p" item={m.place} quiet />);
  if (m.media) bits.push(<RefLink key="m" item={m.media} quiet />);
  if (bits.length === 0 && others.length === 0 && m.certainty === "canon") return null;
  return (
    <div className="moment__meta">
      {bits.map((b, i) => (
        <span key={i}>
          {i > 0 ? <span className="sep"> · </span> : null}
          {b}
        </span>
      ))}
      {others.length > 0 ? (
        <span className="moment__refs">
          {bits.length > 0 ? <span className="sep"> · </span> : null}
          With <RefList items={others} quiet />
        </span>
      ) : null}
      <Stamp certainty={m.certainty} />
    </div>
  );
}

function MomentLine({ m, ownerId, fallbackMedia }: { m: Moment; ownerId: string; fallbackMedia?: string }) {
  const [hidden, lift] = useClassified(m.spoilerMedia?.id ?? m.media?.id ?? fallbackMedia, m.spoiler);
  if (hidden) {
    return (
      <li className="moment is-classified" {...liftProps(lift, "moment")}>
        <span className="moment__date">{momentDate(m)}</span>
        <div>
          <Bar length={plainText(m.text).length / 2} />
          <div className="moment__meta">
            <span className="sealed__why">
              Classified{m.spoilerMedia ? ` for ${m.spoilerMedia.name}` : ""}
            </span>
          </div>
        </div>
      </li>
    );
  }
  return (
    <li className="moment">
      <span className="moment__date">{momentDate(m)}</span>
      <div>
        <Prose text={m.text} inline className="moment__text" />
        <MomentMeta m={m} ownerId={ownerId} />
      </div>
    </li>
  );
}

/** Dated moments, date in the margin of the list. Undated ones come last. */
export function Chronology({
  moments,
  ownerId,
  fallbackMedia,
}: {
  moments: Moment[];
  ownerId: string;
  fallbackMedia?: string;
}) {
  const dated = moments.filter((m) => m.year !== undefined && m.year !== null || m.label);
  const undated = moments.filter((m) => !(m.year !== undefined && m.year !== null || m.label));
  const [count, fold] = useFold(moments.length, 12);
  return (
    <>
      <ol className="chrono">
        {[...dated, ...undated].slice(0, count).map((m) => (
          <MomentLine key={m.id} m={m} ownerId={ownerId} fallbackMedia={fallbackMedia} />
        ))}
      </ol>
      {fold}
    </>
  );
}

/** A thread's moments, each a row of the file with its date pinned in the margin. */
export function ThreadMoments({ moments, ownerId }: { moments: Moment[]; ownerId: string }) {
  return (
    <>
      {moments.map((m, i) => (
        <ThreadMoment key={m.id} m={m} ownerId={ownerId} n={i + 1} />
      ))}
    </>
  );
}

function ThreadMoment({ m, ownerId, n }: { m: Moment; ownerId: string; n: number }) {
  const [hidden, lift] = useClassified(m.spoilerMedia?.id ?? m.media?.id, m.spoiler);
  return (
    <Row
      tight
      note={
        <>
          <span className="form-label note__label">Moment {two(n)}</span>
          <span className="note__date">{momentDate(m)}</span>
        </>
      }
    >
      {hidden ? (
        <div className="thread-moment is-classified" {...liftProps(lift, "moment")}>
          <Bar length={plainText(m.text).length / 2} />
          <div className="moment__meta">
            <span className="sealed__why">Classified{m.spoilerMedia ? ` for ${m.spoilerMedia.name}` : ""}</span>
          </div>
        </div>
      ) : (
        <div className="thread-moment">
          <Prose text={m.text} className="prose--moment" />
          <MomentMeta m={m} ownerId={ownerId} />
        </div>
      )}
    </Row>
  );
}

/* ---------- Links to other files ---------- */

function years(r: RelationView): string {
  if (r.fromYear === undefined && r.untilYear === undefined) return "";
  if (r.untilYear === undefined) return `from ${formatYear(r.fromYear)}`;
  if (r.fromYear === undefined) return `until ${formatYear(r.untilYear)}`;
  return formatSpan(r.fromYear, r.untilYear);
}

function capital(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function RelationLine({ r, fallbackMedia }: { r: RelationView; fallbackMedia?: string }) {
  const [hidden, lift] = useClassified(r.spoilerMedia?.id ?? fallbackMedia, r.spoiler);
  const phrase = relationPhrase(r.kind, r.direction);
  const label = r.label ? capital(r.label) : phrase;
  const when = years(r);

  if (hidden) {
    return (
      <li className="ledger__line rel is-classified" {...liftProps(lift, "link")}>
        <span className="ledger__label">
          <Bar length={label.length} />
        </span>
        <div className="ledger__body">
          <Bar length={r.other.name.length + 6} />
          <span className="rel__note sealed__why">Classified{r.spoilerMedia ? ` for ${r.spoilerMedia.name}` : ""}</span>
        </div>
      </li>
    );
  }

  return (
    <li className="ledger__line rel">
      <span className="ledger__label" title={r.label ? phrase : undefined}>
        {label}
      </span>
      <div className="ledger__body">
        <EntryLink id={r.other.id} className="link rel__name">
          {r.other.name}
        </EntryLink>
        {when ? <span className="rel__years">{when}</span> : null}
        {r.other.status === "record" ? <span className="rel__aside">no profile yet</span> : null}
        <Stamp certainty={r.certainty} />
        {r.note ? <Prose text={r.note} inline className="rel__note" /> : null}
      </div>
    </li>
  );
}

function RelationGroup({ items, fallbackMedia }: { items: RelationView[]; fallbackMedia?: string }) {
  const [count, fold] = useFold(items.length, 8);
  return (
    <>
      <Ledger className="ledger--rel">
        {items.slice(0, count).map((r) => (
          <RelationLine key={r.id} r={r} fallbackMedia={fallbackMedia} />
        ))}
      </Ledger>
      {fold}
    </>
  );
}

/** Typed links to other files, grouped by kind of relationship, one group per row. */
export function Relations({
  relations,
  fallbackMedia,
  aboutLabel,
}: {
  relations: RelationView[];
  fallbackMedia?: string;
  /** What to call the "about" group on this file. */
  aboutLabel?: string;
}) {
  const known = new Set(RELATION_GROUPS.flatMap((g) => g.kinds));
  const groups = [
    ...RELATION_GROUPS.map((g) => ({
      ...g,
      label: g.id === "theories" && aboutLabel ? aboutLabel : g.label,
      items: relations.filter((r) => g.kinds.includes(r.kind)),
    })),
    { id: "other", label: "Other links", kinds: [], items: relations.filter((r) => !known.has(r.kind)) },
  ].filter((g) => g.items.length > 0);

  return (
    <>
      {groups.map((g, gi) => (
        <Row
          key={g.id}
          tight={gi > 0}
          note={
            <>
              {gi === 0 ? <span className="form-label note__label">Links to other files</span> : null}
              <span className="note__date">
                {g.label}
                <span className="note__count"> {g.items.length}</span>
              </span>
            </>
          }
        >
          <RelationGroup items={g.items} fallbackMedia={fallbackMedia} />
        </Row>
      ))}
    </>
  );
}

/* ---------- Appearances ---------- */

export function Appearances({ items, place }: { items: AppearanceView[]; place: boolean }) {
  const [count, fold] = useFold(items.length, 10);
  return (
    <>
    <Ledger className="ledger--appear">
      {items.slice(0, count).map((a) => (
        <li key={a.media.id} className="ledger__line appear">
          <span className="ledger__label">{roleLabel(a.role)}</span>
          <div className="ledger__body">
            <EntryLink id={a.media.id} className="link appear__title">
              {a.media.name}
            </EntryLink>
            {a.media.subtype ? <span className="rel__aside">{a.media.subtype === "dlc" ? "DLC" : a.media.subtype}</span> : null}
            <Stamp certainty={a.media.canon === "non-canon" ? "non-canon" : a.media.canon === "disputed" ? "disputed" : "canon"} />
            {a.note ? <Prose text={a.note} className={place ? "appear__note appear__note--place" : "appear__note"} /> : null}
          </div>
        </li>
      ))}
    </Ledger>
    {fold}
    </>
  );
}

/* ---------- In the saga ---------- */

export function TourMentions({ items }: { items: TourMention[] }) {
  const [count, fold] = useFold(items.length, 10);
  return (
    <>
    <Ledger className="ledger--tour">
      {items.slice(0, count).map((t) => {
        const at = t.sectionId.includes("#") ? t.sectionId.split("#").pop()! : t.sectionId;
        return (
          <li key={t.sectionId} className="ledger__line">
            <span className="ledger__label ledger__label--machine">Memory {two(t.seq)}</span>
            <div className="ledger__body">
              <Link to={`/saga/${t.chapterId}?at=${encodeURIComponent(at)}`} className="link">
                {t.sectionTitle}
              </Link>
              <span className="tour__in">
                in {t.chapterTitle}
                {t.dateLabel ? `, ${t.dateLabel}` : ""}
              </span>
            </div>
          </li>
        );
      })}
    </Ledger>
    {fold}
    </>
  );
}

/* ---------- Threads and theories ---------- */

export function Involved({ threads, theories }: { threads: EntityCard[]; theories: EntityCard[] }) {
  return (
    <Ledger>
      {threads.map((t) => (
        <LedgerLine key={t.id} label={TYPE_LABEL.thread}>
          <EntryLink id={t.id} className="link">
            {t.name}
          </EntryLink>
          {t.tagline ? <span className="tour__in">{t.tagline}</span> : null}
        </LedgerLine>
      ))}
      {theories.map((t) => (
        <LedgerLine key={t.id} label={TYPE_LABEL.theory} stamp={<Stamp certainty="theory" always />}>
          <EntryLink id={t.id} className="link">
            {t.name}
          </EntryLink>
          {t.tagline ? <span className="tour__in">{t.tagline}</span> : null}
        </LedgerLine>
      ))}
    </Ledger>
  );
}

/* ---------- File notes ---------- */

const TRIVIA_KIND: Record<Trivia["kind"], string> = {
  development: "Development",
  "easter-egg": "Easter egg",
  history: "Real history",
  reception: "Reception",
  continuity: "Continuity",
};

export function FileNotes({ items }: { items: Trivia[] }) {
  return (
    <Ledger>
      {items.map((t, i) => (
        <LedgerLine key={i} label={TRIVIA_KIND[t.kind] ?? t.kind} stamp={<Stamp certainty={t.certainty} />}>
          <Prose text={t.text} inline className="ledger__prose" />
        </LedgerLine>
      ))}
    </Ledger>
  );
}

/* ---------- Exhibits ---------- */

function Exhibit({ asset, n }: { asset: Asset; n: number }) {
  const [failed, setFailed] = useState(false);
  const ratio = asset.width && asset.height && asset.width > 8 && asset.height > 8 ? asset.width / asset.height : undefined;
  const credit = [asset.author, asset.license].filter(Boolean).join(", ");
  return (
    <figure className="exhibit">
      <span className="exhibit__no">Exhibit {two(n)}</span>
      {failed ? (
        <div className="exhibit__missing">The stored image could not be found.</div>
      ) : (
        <img
          className="exhibit__image"
          src={mediaUrl(asset.path)}
          alt={asset.title ?? asset.caption ?? ""}
          loading="lazy"
          decoding="async"
          style={ratio ? { aspectRatio: String(ratio) } : undefined}
          onError={() => setFailed(true)}
        />
      )}
      <figcaption>
        {asset.caption || asset.title ? <span className="exhibit__caption">{asset.caption ?? asset.title}</span> : null}
        {credit ? (
          <span className="credit">
            {asset.sourceUrl ? (
              <a
                href={asset.sourceUrl}
                onClick={(e) => {
                  e.preventDefault();
                  void openExternal(asset.sourceUrl!);
                }}
              >
                {credit}
              </a>
            ) : (
              credit
            )}
          </span>
        ) : null}
      </figcaption>
    </figure>
  );
}

export function Exhibits({ assets }: { assets: Asset[] }) {
  return (
    <div className="exhibits">
      {assets.map((a, i) => (
        <Exhibit key={a.id} asset={a} n={i + 1} />
      ))}
    </div>
  );
}

/* ---------- Cross-references ---------- */

export function CrossRefs({ id, items, total }: { id: string; items: EntityCard[]; total: number }) {
  const more = total - items.length;
  return (
    <>
      <p className="xref">
        {items.map((c, i) => (
          <span key={c.id}>
            {i > 0 ? <span className="sep"> · </span> : null}
            <EntryLink id={c.id}>{c.name}</EntryLink>
          </span>
        ))}
        {more > 0 ? <span className="xref__more"> and {more.toLocaleString("en-US")} more</span> : null}
      </p>
      <p className="xref__onward">
        <Link to={`/network?focus=${encodeURIComponent(id)}`} className="link">
          See this file in the network
        </Link>
      </p>
    </>
  );
}

/* ---------- Sources ---------- */

export function Sources({ sources }: { sources: Source[] }) {
  return (
    <>
      <div className="note note--plain">
        <span className="form-label">Compiled from</span>
      </div>
      <ul className="sources">
        {sources.map((s) => (
          <li key={s.url}>
            <a
              href={s.url}
              onClick={(e) => {
                e.preventDefault();
                void openExternal(s.url);
              }}
            >
              {s.title}
            </a>
            <span className="sources__site"> {SITE[s.site] ?? s.site}</span>
          </li>
        ))}
      </ul>
    </>
  );
}

const SITE: Record<string, string> = {
  acwiki: "Assassin's Creed Wiki",
  wikipedia: "Wikipedia",
  ubisoft: "Ubisoft",
  reddit: "Reddit",
  press: "Press",
  fansite: "Fan site",
  other: "",
};
