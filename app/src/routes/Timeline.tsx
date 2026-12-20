import { useQueries } from "@tanstack/react-query";
import { useVirtualizer } from "@tanstack/react-virtual";
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Link, useSearchParams } from "react-router";
import { Cell, FileNotice, FileSheet, Row } from "../components/FileSheet";
import { Clearance } from "../components/Clearance";
import { Prose, Redaction } from "../components/Prose";
import { RefLink } from "../components/RefLink";
import { Stamp } from "../components/Stamp";
import { call } from "../lib/api";
import type { EntityType, Moment } from "../lib/api-types";
import { ERAS, eraOf, type Era } from "../lib/eras";
import { TYPE_ORDER, TYPE_PLURAL } from "../lib/labels";
import { formatYear } from "../lib/prose";
import { useLore } from "../lib/queries";
import { useScope, useUser } from "../state/user";

const PAGE = 100;

function num(raw: string | null): number | undefined {
  if (raw === null || raw.trim() === "") return undefined;
  const n = Number(raw);
  return Number.isFinite(n) ? Math.trunc(n) : undefined;
}

/** "1476", "49 BCE", "-49", "49 bc" -> a year; anything else -> undefined. */
export function parseYear(text: string): number | undefined {
  const t = text.trim().replace(/,/g, "");
  const m = /^(-?\d{1,6})\s*(bce|bc|b\.c\.e?\.?|ce|ad|a\.d\.)?$/i.exec(t);
  if (!m) return undefined;
  let y = Number(m[1]);
  if (m[2] && /^b/i.test(m[2])) y = -Math.abs(y);
  return y;
}

function ordinal(n: number): string {
  const s = n % 100 >= 11 && n % 100 <= 13 ? "th" : (["th", "st", "nd", "rd"][n % 10] ?? "th");
  return `${n.toLocaleString("en-US")}${s}`;
}

/** The stretch of time a year falls in: a hundred years in the common era, a century or a millennium before it. */
export function turnOf(year: number): { key: string; label: string } {
  if (year >= 100) {
    const h = Math.floor(year / 100) * 100;
    return { key: `c${h}`, label: `${h}s` };
  }
  if (year >= 0) return { key: "c0", label: "1st century" };
  const before = -year;
  if (before > 1000) {
    const m = Math.floor((before - 1) / 1000) + 1;
    return { key: `m${m}`, label: `${ordinal(m)} millennium BCE` };
  }
  const c = Math.floor((before - 1) / 100) + 1;
  return { key: `b${c}`, label: `${ordinal(c)} century BCE` };
}

function eraSpan(era: Era): string {
  if (!Number.isFinite(era.from)) return `Before ${Math.abs(era.to + 1).toLocaleString("en-US")} BCE`;
  if (!Number.isFinite(era.to)) return `From ${formatYear(era.from)}`;
  const a = era.from < 0 ? `${Math.abs(era.from).toLocaleString("en-US")} BCE` : `${era.from}`;
  return `${a} to ${formatYear(era.to)}`;
}

function eraFromRange(from?: number, to?: number): Era | undefined {
  return ERAS.find(
    (e) => (Number.isFinite(e.from) ? e.from === from : from === undefined) && (Number.isFinite(e.to) ? e.to === to : to === undefined),
  );
}

function dateOf(m: Moment): string {
  if (m.label) return m.label;
  const y = formatYear(m.year);
  return m.circa && y ? `c. ${y}` : y;
}

/** One dated moment on the tline, with the turn of an era or a century above it when one falls here. */
const LedgerLine = memo(function LedgerLine({ moment, prev, first }: { moment: Moment; prev?: Moment | null; first: boolean }) {
  const year = moment.year;
  const known = first || prev !== undefined;
  const era = year !== undefined ? eraOf(year) : undefined;
  const prevEra = prev?.year !== undefined ? eraOf(prev.year) : undefined;
  const turn = year !== undefined ? turnOf(year) : undefined;
  const prevTurn = prev?.year !== undefined ? turnOf(prev.year) : undefined;
  const newEra = known && era && (first || era.id !== prevEra?.id);
  const newTurn = known && turn && (first || turn.key !== prevTurn?.key);
  const classified = moment.spoiler !== "none";
  const spoilerMedia = moment.spoilerMedia?.id ?? moment.media?.id ?? "unknown";

  return (
    <>
      {newEra ? (
        <div className="tline__era">
          <span className="form-label">Era</span>
          <div>
            <h2 className="tline__era-name">{era.label}</h2>
            <span className="tline__era-span">{eraSpan(era)}</span>
          </div>
        </div>
      ) : null}
      {newTurn ? (
        <div className="tline__turn">
          <span className="tline__turn-label">{turn.label}</span>
        </div>
      ) : null}
      <div className="tline__line">
        <div className="tline__date">{dateOf(moment)}</div>
        <div className={classified ? "tline__entry is-classified" : "tline__entry"}>
          <p className="tline__text">
            {classified ? (
              <Redaction mediaId={spoilerMedia}>
                <Prose text={moment.text} inline />
              </Redaction>
            ) : (
              <Prose text={moment.text} inline />
            )}
            {moment.certainty !== "canon" ? (
              <>
                {" "}
                <Stamp certainty={moment.certainty} />
              </>
            ) : null}
          </p>
          <p className="tline__meta">
            <span>
              From the file on <RefLink item={moment.owner} quiet />
            </span>
            {moment.place ? (
              <span>
                at <RefLink item={moment.place} quiet />
              </span>
            ) : null}
            {moment.media ? (
              <span>
                in <RefLink item={moment.media} quiet />
              </span>
            ) : null}
          </p>
        </div>
      </div>
    </>
  );
});

function BlankLine() {
  return (
    <div className="tline__line" aria-hidden="true">
      <div className="tline__date">
        <div className="blank-line" style={{ width: "4rem", marginLeft: "auto" }} />
      </div>
      <div className="tline__entry">
        <div className="blank-line" />
        <div className="blank-line" style={{ width: "40%", marginBottom: 0 }} />
      </div>
    </div>
  );
}

/** The chronology: every dated moment in the archive, oldest first, from the Isu era to the present day. */
export function Timeline() {
  const [params, setParams] = useSearchParams();
  const scope = useScope();
  const setSetting = useUser((s) => s.setSetting);

  const from = num(params.get("from"));
  const to = num(params.get("to"));
  const mediaParam = params.get("media");
  const mediaId = mediaParam ?? scope ?? undefined;
  const typeRaw = params.get("type");
  const ownerType = typeRaw && (TYPE_ORDER as string[]).includes(typeRaw) ? (typeRaw as EntityType) : undefined;

  const update = (changes: Record<string, string | null>) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(changes)) {
      if (v === null || v === "") next.delete(k);
      else next.set(k, v);
    }
    setParams(next);
  };

  const base = useMemo(() => ({ from, to, mediaId, ownerType }), [from, to, mediaId, ownerType]);
  const baseKey = JSON.stringify(base);

  // ----- Pages: the first one always, then whichever the reader has scrolled to.
  const [wanted, setWanted] = useState<number[]>([0]);
  useEffect(() => setWanted([0]), [baseKey]);

  const pageQueries = useQueries({
    queries: wanted.map((p) => {
      const args = { ...base, offset: p * PAGE, limit: PAGE };
      return { queryKey: ["timeline", args], queryFn: () => call("timeline", args) };
    }),
  });

  const first = pageQueries[0];
  const total = first?.data?.total;
  const pages = new Map<number, Moment[]>();
  wanted.forEach((p, i) => {
    const d = pageQueries[i]?.data;
    if (d) pages.set(p, d.moments);
  });
  const momentAt = (i: number): Moment | undefined => pages.get(Math.floor(i / PAGE))?.[i % PAGE];

  // ----- The list is windowed against the app's scrolling stage.
  const stage = useMemo(() => (typeof document !== "undefined" ? document.querySelector<HTMLElement>(".stage") : null), []);
  const listRef = useRef<HTMLDivElement>(null);
  const [margin, setMargin] = useState(0);
  useLayoutEffect(() => {
    if (!stage || !listRef.current) return;
    const m = listRef.current.getBoundingClientRect().top - stage.getBoundingClientRect().top + stage.scrollTop;
    if (Math.abs(m - margin) > 1) setMargin(m);
  });

  const virtual = useVirtualizer({
    count: total ?? 0,
    getScrollElement: () => stage,
    estimateSize: () => 96,
    overscan: 6,
    scrollMargin: margin,
  });
  const items = virtual.getVirtualItems();

  const lo = items.length ? Math.floor(items[0].index / PAGE) : 0;
  const hi = items.length ? Math.floor(items[items.length - 1].index / PAGE) : 0;
  useEffect(() => {
    const need = [0];
    for (let p = lo; p <= hi; p++) if (p !== 0) need.push(p);
    setWanted((w) => (w.length === need.length && w.every((v, i) => v === need[i]) ? w : need));
  }, [lo, hi]);

  // Where the reader is: the first moment under the capsule.
  const offset = (virtual.scrollOffset ?? 0) - margin + 140;
  const here = items.find((it) => it.end > offset) ?? items[0];
  const hereMoment = here ? momentAt(here.index) : undefined;
  const hereEra = hereMoment?.year !== undefined ? eraOf(hereMoment.year) : undefined;
  const hereTurn = hereMoment?.year !== undefined ? turnOf(hereMoment.year) : undefined;

  // ----- Header data
  const releases = useLore("entity.list", { type: "media", sort: "name", limit: 500 });
  const releaseCard = useLore("entity.preview", { ids: mediaId ? [mediaId] : [] }, { enabled: Boolean(mediaId) });
  const releaseName = releaseCard.data?.[0]?.name;
  const currentEra = eraFromRange(from, to);
  const [yearText, setYearText] = useState(from !== undefined && !currentEra ? formatYear(from) : "");
  const [yearError, setYearError] = useState(false);
  useEffect(() => {
    setYearText(from !== undefined && !eraFromRange(from, to) ? formatYear(from) : "");
    setYearError(false);
  }, [from, to]);

  const jumpToYear = (e: FormEvent) => {
    e.preventDefault();
    const y = parseYear(yearText);
    if (y === undefined) {
      setYearError(true);
      return;
    }
    setYearError(false);
    update({ from: String(y), to: null });
  };

  const filtered = from !== undefined || to !== undefined || ownerType !== undefined || mediaParam !== null;

  if (first?.isError) {
    return (
      <FileNotice title="The chronology could not be read">
        <p>{first.error.message}</p>
        <p>
          <Link to="/timeline" className="link">
            Open the whole chronology
          </Link>
        </p>
      </FileNotice>
    );
  }

  const rangeText =
    currentEra !== undefined
      ? `${currentEra.label}, ${eraSpan(currentEra).toLowerCase()}`
      : from !== undefined && to !== undefined
        ? `${formatYear(from)} to ${formatYear(to)}`
        : from !== undefined
          ? `From ${formatYear(from)} onward`
          : to !== undefined
            ? `Up to ${formatYear(to)}`
            : undefined;

  return (
    <FileSheet
      fileKey={`timeline-${baseKey}`}
      indexLabel="Moments"
      index={
        total !== undefined ? (
          <>
            {total.toLocaleString("en-US")}
            <span className="cell__of">{total === 1 ? "dated moment" : "dated moments"}, oldest first</span>
          </>
        ) : (
          "--"
        )
      }
      titleLabel="Record"
      title={mediaId ? (releaseName ?? "One release") : "The chronology"}
      subtitle={[rangeText, ownerType ? `${TYPE_PLURAL[ownerType]} only` : undefined].filter(Boolean).join(". ") || undefined}
      controlLabel="Clearance"
      control={<Clearance media={mediaId ? { id: mediaId, name: releaseName ?? "" } : undefined} />}
      years={{ start: hereMoment?.year ?? from, end: hereMoment?.year ?? to }}
      fields={
        <>
          <Cell label="Era">
            <select
              className="tline-select"
              aria-label="Show one era"
              value={currentEra?.id ?? (from !== undefined || to !== undefined ? "range" : "")}
              onChange={(e) => {
                const era = ERAS.find((x) => x.id === e.target.value);
                if (!era) update({ from: null, to: null });
                else
                  update({
                    from: Number.isFinite(era.from) ? String(era.from) : null,
                    to: Number.isFinite(era.to) ? String(era.to) : null,
                  });
              }}
            >
              <option value="">Every era</option>
              {from !== undefined || to !== undefined ? (
                currentEra ? null : (
                  <option value="range" disabled>
                    {rangeText}
                  </option>
                )
              ) : null}
              {ERAS.map((era) => (
                <option key={era.id} value={era.id}>
                  {era.label}
                </option>
              ))}
            </select>
          </Cell>
          <Cell label="Jump to a year">
            <form className="tline-jump" onSubmit={jumpToYear}>
              <input
                className="tline-input"
                type="text"
                inputMode="text"
                aria-label="Year to start from"
                aria-invalid={yearError}
                aria-describedby={yearError ? "tline-year-error" : undefined}
                placeholder="1476 or 49 BCE"
                value={yearText}
                onChange={(e) => setYearText(e.target.value)}
              />
              <button type="submit" className="btn btn--cell">
                Go
              </button>
            </form>
            {yearError ? (
              <span className="hint" id="tline-year-error">
                Write a year such as 1476 or 49 BCE.
              </span>
            ) : null}
          </Cell>
          <Cell label="Files">
            <select
              className="tline-select"
              aria-label="Only moments from one kind of file"
              value={ownerType ?? ""}
              onChange={(e) => update({ type: e.target.value || null })}
            >
              <option value="">Every kind of file</option>
              {TYPE_ORDER.map((t) => (
                <option key={t} value={t}>
                  {TYPE_PLURAL[t]}
                </option>
              ))}
            </select>
          </Cell>
          <Cell label="Release">
            <select
              className="tline-select"
              aria-label="Only moments from one release"
              value={mediaId ?? ""}
              onChange={(e) => {
                const v = e.target.value;
                if (!v && !mediaParam && scope) {
                  void setSetting("scope", null);
                  return;
                }
                update({ media: v || null });
              }}
            >
              <option value="">Every release</option>
              {mediaId && !releases.data?.items.some((r) => r.id === mediaId) ? (
                <option value={mediaId}>{releaseName ?? mediaId}</option>
              ) : null}
              {releases.data?.items.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </select>
            {scope && !mediaParam ? <span className="hint">The world you are inside.</span> : null}
          </Cell>
        </>
      }
    >
      {total === undefined ? (
        <div className="tline" aria-busy="true">
          {Array.from({ length: 6 }, (_, i) => (
            <BlankLine key={i} />
          ))}
        </div>
      ) : total === 0 ? (
        <Row note={<span className="form-label note__label">Nothing dated</span>} plainNote>
          <h2>{filtered ? "No dated moments match this view" : "No dated moments are on record yet"}</h2>
          <p className="onfile">
            {filtered
              ? "Widen the era, the kind of file or the release in the form above."
              : "Moments appear here once files carry dates: births, deaths, battles, discoveries."}
          </p>
          {filtered ? (
            <p>
              <Link to="/timeline" className="btn btn--cell">
                Show the whole chronology
              </Link>
            </p>
          ) : null}
        </Row>
      ) : (
        <>
          <div className="tline__where" aria-live="off">
            <span className="form-label">Now at</span>
            <span className="tline__where-era">{hereEra?.label ?? ""}</span>
            {hereTurn ? <span className="tline__where-turn">{hereTurn.label}</span> : null}
            {from !== undefined && !currentEra ? (
              <button type="button" className="btn btn--quiet btn--cell tline__earlier" onClick={() => update({ from: null })}>
                Show what came before {formatYear(from)}
              </button>
            ) : null}
          </div>
          <div className="tline" ref={listRef} style={{ height: virtual.getTotalSize() }} role="list" aria-label="Dated moments, oldest first">
            {items.map((it) => {
              const m = momentAt(it.index);
              const prev = it.index === 0 ? null : momentAt(it.index - 1);
              return (
                <div
                  key={it.key}
                  data-index={it.index}
                  ref={virtual.measureElement}
                  className="tline__item"
                  role="listitem"
                  style={{ transform: `translateY(${it.start - virtual.options.scrollMargin}px)` }}
                >
                  {m ? <LedgerLine moment={m} prev={prev} first={it.index === 0} /> : <BlankLine />}
                </div>
              );
            })}
          </div>
        </>
      )}
    </FileSheet>
  );
}
