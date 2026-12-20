import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router";
import { useQueries } from "@tanstack/react-query";
import { useVirtualizer } from "@tanstack/react-virtual";
import { FileNotice, FileSheet, Row } from "../components/FileSheet";
import { EntryLink } from "../components/EntryLink";
import { call } from "../lib/api";
import type { EntityCard, EntityType, ListQuery, ListResult } from "../lib/api-types";
import { TYPE_ORDER, TYPE_PLURAL } from "../lib/labels";
import { formatSpan } from "../lib/prose";
import { useLore } from "../lib/queries";
import { useScope } from "../state/user";

const PAGE = 60;
const ROW_HEIGHT = 58;
const LETTERS = "abcdefghijklmnopqrstuvwxyz".split("");

type Sort = "name" | "tier" | "era";
const SORT_LABEL: Record<Sort, string> = { name: "Name", tier: "Standing", era: "Period" };
const TIER_LABEL: Record<string, string> = { "1": "Central figures only", "2": "Major and up" };

function isType(v: string | null): v is EntityType {
  return v !== null && (TYPE_ORDER as string[]).includes(v);
}

function periodOf(card: EntityCard): string {
  return card.eraLabel ?? formatSpan(card.eraStart, card.eraEnd);
}

function FileLine({ card, index }: { card: EntityCard; index: number }) {
  const period = periodOf(card);
  return (
    <div className={`fl fl--t${Math.min(card.tier, 4)}`} data-index={index}>
      <EntryLink id={card.id} className="fl__name" quiet>
        {card.name}
      </EntryLink>
      <span className="fl__period">{period || "Undated"}</span>
      <span className="fl__tag">{card.tagline ?? ""}</span>
      {card.status === "record" ? <span className="fl__mark">No profile yet</span> : null}
    </div>
  );
}

function BlankLine() {
  return (
    <div className="fl fl--blank" aria-hidden="true">
      <span className="blank-line" style={{ width: "34%", height: "0.8rem", marginBottom: 0 }} />
      <span />
      <span className="blank-line" style={{ width: "58%", height: "0.65rem", marginBottom: 0 }} />
    </div>
  );
}

/** The file index: every file of one kind, as ruled lines in a windowed list. */
export function Files() {
  const [params, setParams] = useSearchParams();
  const scope = useScope();
  const scopeCard = useLore("entity.preview", { ids: scope ? [scope] : [] }, { enabled: scope !== null });
  const stats = useLore("stats", {});

  const rawType = params.get("type");
  const type: EntityType = isType(rawType) ? rawType : "character";
  const q = params.get("q") ?? "";
  const letter = (params.get("letter") ?? "").toLowerCase();
  const writtenOnly = params.get("status") === "full";
  const tier = params.get("tier") === "1" ? 1 : params.get("tier") === "2" ? 2 : 0;
  const rawSort = params.get("sort");
  // Central figures first by default, so written profiles lead and bare records follow.
  const sort: Sort = rawSort === "name" || rawSort === "era" ? rawSort : "tier";
  const mediaParam = params.get("media") ?? "";
  const media = scope ?? mediaParam;
  const locked = scope !== null;

  const facets = useLore("entity.facets", { type });
  // The letter index describes whatever release is in force, a world or a chosen filter.
  const scopedFacets = useLore("entity.facets", { type, mediaId: media }, { enabled: media !== "", keep: true });

  function change(next: Record<string, string | null>, replace = false) {
    const p = new URLSearchParams(params);
    for (const [k, v] of Object.entries(next)) {
      if (v === null || v === "") p.delete(k);
      else p.set(k, v);
    }
    setParams(p, { replace });
  }

  // Text filter: typed locally, written to the address after a short pause.
  const [qInput, setQInput] = useState(q);
  const written = useRef(q);
  useEffect(() => {
    if (q !== written.current) {
      written.current = q;
      setQInput(q);
    }
  }, [q]);
  useEffect(() => {
    const trimmed = qInput.trim();
    if (trimmed === written.current) return;
    const t = window.setTimeout(() => {
      written.current = trimmed;
      change({ q: trimmed }, true);
    }, 220);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [qInput]);

  const base: ListQuery = useMemo(
    () => ({
      type,
      ...(media ? { mediaId: media } : {}),
      ...(q ? { q } : {}),
      ...(letter ? { letter } : {}),
      ...(writtenOnly ? { status: "full" as const } : {}),
      ...(tier ? { tierMax: tier } : {}),
      sort,
    }),
    [type, media, q, letter, writtenOnly, tier, sort],
  );
  const sig = JSON.stringify(base);

  // First page through useLore so the previous results stay up while a new set loads.
  const first = useLore("entity.list", { ...base, offset: 0, limit: PAGE }, { keep: true });
  const total = first.data && first.data.total >= 0 ? first.data.total : undefined;

  // The window: which pages the visible lines need.
  const stageRef = useRef<HTMLElement | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const [margin, setMargin] = useState(0);
  const [, setReady] = useState(false);

  useLayoutEffect(() => {
    stageRef.current = document.querySelector<HTMLElement>(".stage");
    setReady(true);
  }, []);

  useLayoutEffect(() => {
    const stage = stageRef.current;
    const list = listRef.current;
    if (!stage || !list) return;
    const measure = () => {
      const m = Math.round(list.getBoundingClientRect().top - stage.getBoundingClientRect().top + stage.scrollTop);
      setMargin((prev) => (Math.abs(prev - m) > 1 ? m : prev));
    };
    measure();
    const head = list.closest(".file__sheet")?.querySelector(".file__head");
    const ro = new ResizeObserver(measure);
    if (head) ro.observe(head);
    ro.observe(stage);
    return () => ro.disconnect();
  });

  // Settled state: what is on screen while a new set is on its way.
  const settled = useRef<{ sig: string; total: number; pages: Map<number, EntityCard[]> } | null>(null);
  const count = total ?? settled.current?.total ?? 0;
  const currentReady = first.data !== undefined && !first.isPlaceholderData;
  const showing = currentReady ? count : (settled.current?.total ?? count);

  const virtual = useVirtualizer({
    count: showing,
    getScrollElement: () => stageRef.current,
    estimateSize: () => ROW_HEIGHT,
    overscan: 10,
    scrollMargin: margin,
  });
  const items = virtual.getVirtualItems();

  const pageNumbers = useMemo(() => {
    const set = new Set<number>();
    for (const it of items) set.add(Math.floor(it.index / PAGE));
    return [...set].filter((n) => n > 0).sort((a, b) => a - b);
  }, [items]);

  const more = useQueries({
    queries: pageNumbers.map((n) => ({
      queryKey: ["entity.list", { ...base, offset: n * PAGE, limit: PAGE }],
      queryFn: () => call("entity.list", { ...base, offset: n * PAGE, limit: PAGE }),
      enabled: currentReady,
    })),
  });

  const pages = new Map<number, EntityCard[]>();
  if (currentReady && first.data) {
    pages.set(0, first.data.items);
    pageNumbers.forEach((n, i) => {
      const d = more[i]?.data as ListResult | undefined;
      if (d) pages.set(n, d.items);
    });
    settled.current = { sig, total: first.data.total, pages };
  }
  const source = currentReady ? pages : (settled.current?.pages ?? new Map<number, EntityCard[]>());
  const stale = !currentReady && settled.current !== null;

  // Return to the top of the list when the filters change.
  const lastSig = useRef(sig);
  useEffect(() => {
    if (lastSig.current === sig) return;
    lastSig.current = sig;
    const stage = stageRef.current;
    if (stage && stage.scrollTop > margin) stage.scrollTo({ top: Math.max(0, margin - 220) });
  }, [sig, margin]);

  // Arrow keys step through lines that may not be on the page yet.
  function onKeyDown(e: React.KeyboardEvent) {
    const active = document.activeElement as HTMLElement | null;
    const line = active?.closest<HTMLElement>("[data-index]");
    if (!line) return;
    const at = Number(line.dataset.index);
    let target = at;
    if (e.key === "ArrowDown") target = at + 1;
    else if (e.key === "ArrowUp") target = at - 1;
    else if (e.key === "PageDown") target = at + 10;
    else if (e.key === "PageUp") target = at - 10;
    else if (e.key === "Home") target = 0;
    else if (e.key === "End") target = showing - 1;
    else return;
    e.preventDefault();
    target = Math.max(0, Math.min(showing - 1, target));
    virtual.scrollToIndex(target, { align: "auto" });
    const focusLine = (tries: number) => {
      const el = listRef.current?.querySelector<HTMLElement>(`[data-index="${target}"] a`);
      if (el) el.focus({ preventScroll: true });
      else if (tries > 0) window.requestAnimationFrame(() => focusLine(tries - 1));
    };
    window.requestAnimationFrame(() => focusLine(8));
  }

  const scopeName = scopeCard.data?.[0]?.name;
  const counts = stats.data?.byType ?? {};
  const typeCount = (t: EntityType) => (counts[t] ? counts[t].full + counts[t].record : 0);
  const letterSource = media !== "" ? (scopedFacets.data ?? facets.data) : facets.data;
  const letterSet = new Set((letterSource?.letters ?? []).map((l) => l.value.toLowerCase()));
  const mediaOptions = [...(facets.data?.media ?? [])].sort((a, b) => a.media.name.localeCompare(b.media.name));
  const noun = TYPE_PLURAL[type].toLowerCase();

  const activeFilters: string[] = [];
  if (q) activeFilters.push(`a name containing “${q}”`);
  if (letter) activeFilters.push(`names starting with ${letter.toUpperCase()}`);
  if (media) {
    const found = facets.data?.media.find((m) => m.media.id === media)?.media.name ?? (locked ? scopeName : undefined);
    activeFilters.push(`appearing in ${found ?? "that release"}`);
  }
  if (writtenOnly) activeFilters.push("written profiles only");
  if (tier) activeFilters.push(TIER_LABEL[String(tier)].toLowerCase());

  function clearFilters() {
    setQInput("");
    written.current = "";
    change({ q: null, letter: null, status: null, tier: null, media: locked ? mediaParam : null });
  }

  if (first.isError && !settled.current) {
    return (
      <FileNotice title="The files could not be read">
        <p>{first.error.message}</p>
        <p>Reload the session. If the archive is connected and this keeps happening, rebuild the lore database.</p>
      </FileNotice>
    );
  }

  const empty = currentReady && count === 0;

  return (
    <FileSheet
      fileKey={`files-${scope ?? "all"}`}
      indexLabel="Match"
      index={
        <>
          {showing.toLocaleString("en-US")}
          <span className="cell__of">{showing === 1 ? "file" : "files"} on the drawer</span>
        </>
      }
      titleLabel="Drawer"
      title={scope ? `Files inside ${scopeName ?? "this release"}` : "The files"}
      controlLabel="Order"
      control={
        <>
          <span className="seg" role="group" aria-label="Order of the files">
            {(Object.keys(SORT_LABEL) as Sort[]).map((s) => (
              <button
                key={s}
                type="button"
                aria-pressed={sort === s}
                onClick={() => change({ sort: s === "tier" ? null : s })}
              >
                {SORT_LABEL[s]}
              </button>
            ))}
          </span>
          <span className="hint">
            {sort === "name" ? "Alphabetical." : sort === "tier" ? "Central figures first." : "Earliest period first."}
          </span>
        </>
      }
      fields={
        <form className="ff" onSubmit={(e) => e.preventDefault()} role="search" aria-label="Filter the files">
          <div className="cell ff__kind">
            <span className="form-label" id="ff-kind">
              Kind of file
            </span>
            <div className="ff__kinds" role="radiogroup" aria-labelledby="ff-kind">
              {TYPE_ORDER.map((t) => {
                const n = typeCount(t);
                const on = t === type;
                return (
                  <button
                    key={t}
                    type="button"
                    role="radio"
                    aria-checked={on}
                    className={on ? "ff__kindbtn is-on" : "ff__kindbtn"}
                    disabled={stats.data !== undefined && n === 0 && !on}
                    onClick={() => change({ type: t === "character" ? null : t, letter: null })}
                  >
                    {TYPE_PLURAL[t]}
                    <span className="ff__n">{stats.data ? n.toLocaleString("en-US") : ""}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="ff__row">
            <div className="cell">
              <label className="form-label" htmlFor="ff-q">
                Name contains
              </label>
              <input
                id="ff-q"
                className="ff__input"
                type="search"
                value={qInput}
                autoComplete="off"
                spellCheck={false}
                placeholder={`Filter ${noun}`}
                onChange={(e) => setQInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Escape" && qInput) {
                    e.preventDefault();
                    setQInput("");
                  }
                }}
              />
            </div>

            <div className="cell">
              <label className="form-label" htmlFor="ff-media">
                Release
              </label>
              {locked ? (
                <>
                  <span className="cell__value ff__fixed">{scopeName ?? "This release"}</span>
                  <span className="hint">You are inside this world, so only its files are listed.</span>
                </>
              ) : (
                <select
                  id="ff-media"
                  className="ff__select"
                  value={mediaParam}
                  disabled={type === "media"}
                  onChange={(e) => change({ media: e.target.value })}
                >
                  <option value="">Every release</option>
                  {mediaParam && !mediaOptions.some((m) => m.media.id === mediaParam) ? (
                    <option value={mediaParam}>{mediaParam}</option>
                  ) : null}
                  {mediaOptions.map((m) => (
                    <option key={m.media.id} value={m.media.id}>
                      {m.media.name} ({m.count.toLocaleString("en-US")})
                    </option>
                  ))}
                </select>
              )}
            </div>

            <div className="cell">
              <span className="form-label" id="ff-status">
                Profiles
              </span>
              <span className="seg" role="group" aria-labelledby="ff-status">
                <button type="button" aria-pressed={writtenOnly} onClick={() => change({ status: "full" })}>
                  Written
                </button>
                <button type="button" aria-pressed={!writtenOnly} onClick={() => change({ status: null })}>
                  Everything
                </button>
              </span>
            </div>

            <div className="cell">
              <label className="form-label" htmlFor="ff-tier">
                Standing
              </label>
              <select
                id="ff-tier"
                className="ff__select"
                value={tier ? String(tier) : ""}
                onChange={(e) => change({ tier: e.target.value })}
              >
                <option value="">Everyone</option>
                <option value="2">Major and up</option>
                <option value="1">Central figures only</option>
              </select>
            </div>
          </div>

          <div className="cell ff__letters">
            <span className="form-label" id="ff-letter">
              Letter
            </span>
            <div className="ff__alpha" role="group" aria-labelledby="ff-letter">
              <button
                type="button"
                className={letter === "" ? "ff__letter is-on" : "ff__letter"}
                aria-pressed={letter === ""}
                onClick={() => change({ letter: null })}
              >
                All
              </button>
              {[...LETTERS, ...(letterSet.has("#") ? ["#"] : [])].map((l) => {
                const has = letterSet.has(l);
                const on = letter === l;
                return (
                  <button
                    key={l}
                    type="button"
                    className={on ? "ff__letter is-on" : "ff__letter"}
                    aria-pressed={on}
                    disabled={!has && !on}
                    onClick={() => change({ letter: on ? null : l })}
                    aria-label={`Names starting with ${l.toUpperCase()}`}
                  >
                    {l.toUpperCase()}
                  </button>
                );
              })}
            </div>
          </div>
        </form>
      }
    >
      <Row
        note={
          <>
            <span className="form-label note__label">{TYPE_PLURAL[type]}</span>
            <span className="note__date">
              {showing.toLocaleString("en-US")} {showing === 1 ? "file" : "files"}
            </span>
          </>
        }
        plainNote
      >
        <div
          ref={listRef}
          className={stale ? "fl__list is-stale" : "fl__list"}
          aria-busy={stale}
          onKeyDown={onKeyDown}
        >
          {empty ? (
            <div className="fl__empty">
              <h2>No {noun} match</h2>
              {activeFilters.length > 0 ? (
                <p>
                  Nothing in this drawer fits {activeFilters.join(", ")}. Loosen one of those or clear them all.
                </p>
              ) : (
                <p>This drawer holds no {noun} yet. Files are added as the archive grows.</p>
              )}
              {activeFilters.length > 0 ? (
                <p>
                  <button type="button" className="btn btn--cell" onClick={clearFilters}>
                    Clear the filters
                  </button>
                </p>
              ) : null}
            </div>
          ) : (
            <>
              <p className="visually-hidden" role="status">
                {currentReady ? `${count.toLocaleString("en-US")} ${noun} match.` : "Retrieving files."}
              </p>
              {showing === 0 ? (
                <div aria-hidden="true">
                  {Array.from({ length: 10 }, (_, i) => (
                    <BlankLine key={i} />
                  ))}
                </div>
              ) : (
                <div className="fl__window" style={{ height: virtual.getTotalSize() }} role="list">
                  {items.map((it) => {
                    const card = source.get(Math.floor(it.index / PAGE))?.[it.index % PAGE];
                    return (
                      <div
                        key={it.key}
                        role="listitem"
                        className="fl__slot"
                        style={{ height: it.size, transform: `translateY(${it.start - margin}px)` }}
                      >
                        {card ? <FileLine card={card} index={it.index} /> : <BlankLine />}
                      </div>
                    );
                  })}
                </div>
              )}
            </>
          )}
        </div>
      </Row>
    </FileSheet>
  );
}
