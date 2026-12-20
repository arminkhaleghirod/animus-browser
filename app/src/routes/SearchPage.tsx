import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router";
import { useQueries } from "@tanstack/react-query";
import { Cell, FileNotice, FileSheet, Row } from "../components/FileSheet";
import { EntryLink, pathFor } from "../components/EntryLink";
import { call } from "../lib/api";
import type { EntityType, SearchHit, SearchResult } from "../lib/api-types";
import { TYPE_LABEL, TYPE_ORDER, TYPE_PLURAL } from "../lib/labels";
import { useLore } from "../lib/queries";
import { useScope, useUser } from "../state/user";

const PAGE = 30;
const OPEN = "\u0001";
const CLOSE = "\u0002";

/**
 * Files that differ only by a closing number (Apple of Eden 1, 2, 3) rank almost alike, and relevance
 * alone lists them 3, 4, 5, 1. Within the places they already hold, put them in number order.
 */
function inNumberOrder(hits: SearchHit[]): SearchHit[] {
  const numbered = (h: SearchHit) => h.entity?.name.match(/^(.*\D)\s(\d+)$/);
  const slots = new Map<string, number[]>();
  hits.forEach((h, i) => {
    const m = numbered(h);
    if (!m) return;
    const at = slots.get(m[1]);
    if (at) at.push(i);
    else slots.set(m[1], [i]);
  });
  const out = [...hits];
  for (const at of slots.values()) {
    if (at.length < 2) continue;
    const ordered = at.map((i) => hits[i]).sort((a, b) => Number(numbered(a)![2]) - Number(numbered(b)![2]));
    at.forEach((slot, k) => {
      out[slot] = ordered[k];
    });
  }
  return out;
}

/** Plain text of a snippet, markers removed. */
function stripMarks(s: string): string {
  return s.split(OPEN).join("").split(CLOSE).join("");
}

/** A snippet with its matched words set in ink on a cyan wash. */
function Marked({ text }: { text: string }) {
  const parts: ReactNode[] = [];
  let rest = text;
  let n = 0;
  while (rest.length) {
    const a = rest.indexOf(OPEN);
    if (a === -1) {
      parts.push(<Fragment key={n++}>{rest}</Fragment>);
      break;
    }
    if (a > 0) parts.push(<Fragment key={n++}>{rest.slice(0, a)}</Fragment>);
    const b = rest.indexOf(CLOSE, a + 1);
    const end = b === -1 ? rest.length : b;
    parts.push(<mark key={n++}>{rest.slice(a + 1, end)}</mark>);
    rest = b === -1 ? "" : rest.slice(b + 1);
  }
  return <>{parts}</>;
}

function EntityResult({ hit }: { hit: SearchHit }) {
  const card = hit.entity;
  if (!card) return null;
  const plain = stripMarks(hit.snippet);
  const inName = plain === card.name;
  const inTag = !inName && card.tagline !== undefined && plain === card.tagline;
  return (
    <li className="hit">
      <div className="hit__top">
        <EntryLink id={card.id} className="hit__name" quiet>
          {inName ? <Marked text={hit.snippet} /> : card.name}
        </EntryLink>
        <span className="hit__kind">{TYPE_LABEL[card.type]}</span>
      </div>
      {inTag ? (
        <p className="hit__snippet">
          <Marked text={hit.snippet} />
        </p>
      ) : (
        <>
          {card.tagline ? <p className="hit__tag">{card.tagline}</p> : null}
          {!inName ? (
            <p className="hit__snippet">
              <Marked text={hit.snippet} />
            </p>
          ) : null}
        </>
      )}
      {card.status === "record" ? <span className="hit__mark">No profile yet</span> : null}
    </li>
  );
}

function PassageResult({ hit, held }: { hit: SearchHit; held: boolean }) {
  const t = hit.tour;
  if (!t) return null;
  return (
    <li className="hit">
      <div className="hit__top">
        <Link to={pathFor(t.sectionId)} className="hit__name">
          {t.sectionTitle}
        </Link>
        <span className="hit__kind">Memory {String(t.seq).padStart(2, "0")}</span>
      </div>
      <p className="hit__tag">
        {t.chapterTitle}
        {t.dateLabel ? ` · ${t.dateLabel}` : ""}
      </p>
      {held ? null : (
        <p className="hit__snippet">
          <Marked text={hit.snippet} />
        </p>
      )}
    </li>
  );
}

/** Full search: files and passages of the saga that match the words typed. */
export function SearchPage() {
  const [params, setParams] = useSearchParams();
  const q = (params.get("q") ?? "").trim();
  const rawType = params.get("type");
  const type = TYPE_ORDER.find((t) => t === rawType) as EntityType | undefined;
  const scopeId = useScope();
  const allArchive = params.get("scope") === "all";
  const mediaId = scopeId && !allArchive ? scopeId : undefined;

  const spoilerMode = useUser((s) => s.spoilerMode);
  const unlocked = useUser((s) => s.unlockedMedia);
  const scopeCard = useLore("entity.preview", { ids: scopeId ? [scopeId] : [] }, { enabled: scopeId !== null });
  const tourIndex = useLore("tour.index", {}, { enabled: type === undefined && q !== "" });

  const [input, setInput] = useState(q);
  useEffect(() => setInput(q), [q]);
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!q) field.current?.focus();
  }, [q]);

  // Results are fetched a page at a time and kept together; a new search starts again at page one.
  const base = useMemo(
    () => ({
      q,
      includeTour: type === undefined,
      ...(type ? { types: [type] } : {}),
      ...(mediaId ? { mediaId } : {}),
      // Classified text is searched only when nothing is being held back from the reader.
      ...(spoilerMode === "full" ? { spoilers: true } : {}),
    }),
    [q, type, mediaId, spoilerMode],
  );
  const sig = JSON.stringify(base);
  const [pageState, setPageState] = useState({ sig, count: 1 });
  const pageCount = pageState.sig === sig ? pageState.count : 1;

  const queries = useQueries({
    queries: Array.from({ length: pageCount }, (_, i) => ({
      queryKey: ["search", { ...base, offset: i * PAGE, limit: PAGE }],
      queryFn: () => call("search", { ...base, offset: i * PAGE, limit: PAGE }),
      enabled: q !== "",
    })),
  });

  function change(next: Record<string, string | null>, replace = false) {
    const p = new URLSearchParams(params);
    for (const [k, v] of Object.entries(next)) {
      if (v === null || v === "") p.delete(k);
      else p.set(k, v);
    }
    setParams(p, { replace });
  }

  const loaded = queries.filter((r) => r.data).map((r) => r.data as SearchResult);
  const firstDone = queries[0]?.data !== undefined;
  const failed = queries.find((r) => r.isError);
  const hits = loaded.flatMap((r) => r.hits);
  const total = loaded[0]?.total ?? 0;
  const pending = queries.some((r) => r.isFetching);
  const hasMore = loaded.length === pageCount && hits.length < total;

  const files = inNumberOrder(hits.filter((h) => h.kind === "entity"));
  const passages = hits.filter((h) => h.kind === "tour");

  // Passage text can carry spoilers. Hold it back unless clearance is full or the release is declassified.
  const mediaOfChapter = useMemo(() => {
    const m = new Map<string, string | undefined>();
    for (const c of tourIndex.data ?? []) m.set(c.id, c.media?.id);
    return m;
  }, [tourIndex.data]);
  const heldFor = (chapterId: string): boolean => {
    if (spoilerMode === "full") return false;
    const media = mediaOfChapter.get(chapterId);
    return !(media && unlocked.includes(media));
  };
  const anyHeld = passages.some((h) => h.tour && heldFor(h.tour.chapterId));

  const scopeName = scopeCard.data?.[0]?.name;

  if (failed && !firstDone) {
    return (
      <FileNotice title="The search could not run">
        <p>{failed.error instanceof Error ? failed.error.message : "The core did not answer."}</p>
        <p>Try the words again. If this keeps happening, restart the app.</p>
      </FileNotice>
    );
  }

  return (
    <FileSheet
      fileKey={`search-${scopeId ?? "all"}`}
      indexLabel="Found"
      index={
        q ? (
          <>
            {firstDone ? total.toLocaleString("en-US") : "--"}
            <span className="cell__of">{total === 1 ? "result" : "results"}</span>
          </>
        ) : (
          "--"
        )
      }
      titleLabel="Query"
      title={q ? `“${q}”` : "Search"}
      controlLabel="Where"
      control={
        scopeId ? (
          <>
            <span className="cell__value">{allArchive ? "Whole archive" : (scopeName ?? "This release")}</span>
            <button
              type="button"
              className="btn btn--cell"
              onClick={() => change({ scope: allArchive ? null : "all" })}
            >
              {allArchive ? `Search inside ${scopeName ?? "this release"}` : "Search the whole archive"}
            </button>
          </>
        ) : (
          <span className="cell__value">Whole archive</span>
        )
      }
      fields={
        <form
          className="sf"
          role="search"
          onSubmit={(e) => {
            e.preventDefault();
            change({ q: input.trim() });
          }}
        >
          <Cell label="Words" className="sf__words">
            <div className="sf__line">
              <input
                ref={field}
                className="sf__input"
                type="search"
                aria-label="Words to search for"
                value={input}
                autoComplete="off"
                spellCheck={false}
                placeholder="Names, places, things said in the memories"
                onChange={(e) => setInput(e.target.value)}
              />
              <button type="submit" className="btn btn--solid btn--cell">
                Search
              </button>
            </div>
          </Cell>
          <Cell label="Kind of file" className="sf__kind">
            <select
              className="sf__select"
              aria-label="Limit the search to one kind of file"
              value={type ?? ""}
              onChange={(e) => change({ type: e.target.value })}
            >
              <option value="">Files and saga passages</option>
              {TYPE_ORDER.map((t) => (
                <option key={t} value={t}>
                  {TYPE_PLURAL[t]} only
                </option>
              ))}
            </select>
            {type ? <span className="hint">Passages of the saga are not filed by kind, so they are left out.</span> : null}
          </Cell>
        </form>
      }
    >
      {!q ? (
        <Row note={<span className="form-label note__label">Nothing asked</span>} plainNote>
          <h2>Type words above to search</h2>
          <p className="onfile">
            The search reads every file and every memory of the saga. To pull one file by name, press Ctrl+K instead.
          </p>
        </Row>
      ) : !firstDone ? (
        <Row note={<span className="form-label note__label">Retrieving</span>} plainNote>
          <div aria-hidden="true">
            {Array.from({ length: 6 }, (_, i) => (
              <div key={i} className="blank-line" style={{ height: "0.9rem", width: i % 2 ? "58%" : "74%" }} />
            ))}
          </div>
        </Row>
      ) : hits.length === 0 ? (
        <Row note={<span className="form-label note__label">No results</span>} plainNote>
          <h2>Nothing on file matches “{q}”</h2>
          <p className="onfile">
            {mediaId ? `Only ${scopeName ?? "this release"} was searched. ` : ""}
            {type ? `Only ${TYPE_PLURAL[type].toLowerCase()} were searched. ` : ""}
            Check the spelling or try fewer words.
          </p>
          {mediaId || type ? (
            <p>
              <button
                type="button"
                className="btn btn--cell"
                onClick={() => change({ type: null, scope: scopeId ? "all" : null })}
              >
                Search everything
              </button>
            </p>
          ) : null}
        </Row>
      ) : (
        <>
          <Row
            note={
              <>
                <span className="form-label note__label">Files</span>
                <span className="note__date">{files.length.toLocaleString("en-US")} shown</span>
              </>
            }
          >
            {files.length > 0 ? (
              <ul className="hits" aria-busy={pending}>
                {files.map((h, i) => (
                  <EntityResult key={`${h.entity?.id}-${i}`} hit={h} />
                ))}
              </ul>
            ) : (
              <p className="onfile">None among the results shown so far.</p>
            )}
          </Row>

          {type === undefined ? (
            <Row
              note={
                <>
                  <span className="form-label note__label">Passages of the saga</span>
                  <span className="note__date">{passages.length.toLocaleString("en-US")} shown</span>
                </>
              }
            >
              {anyHeld ? (
                <p className="held">
                  Clearance is gated, so the words around each match are held back: a passage can give away the story.
                  Declassify its release from the file's header, or choose full clearance in the lock, to see them.
                </p>
              ) : null}
              {passages.length > 0 ? (
                <ul className="hits" aria-busy={pending}>
                  {passages.map((h, i) => (
                    <PassageResult key={`${h.tour?.sectionId}-${i}`} hit={h} held={h.tour ? heldFor(h.tour.chapterId) : true} />
                  ))}
                </ul>
              ) : (
                <p className="onfile">None among the results shown so far.</p>
              )}
            </Row>
          ) : null}

          <Row
            note={<span className="form-label note__label">{hasMore ? "More on file" : "End of results"}</span>}
            plainNote
            tight
          >
            <p className="onfile">
              Showing {hits.length.toLocaleString("en-US")} of {total.toLocaleString("en-US")}.
            </p>
            {hasMore ? (
              <button
                type="button"
                className="btn"
                disabled={pending}
                onClick={() => setPageState({ sig, count: pageCount + 1 })}
              >
                Show more results
              </button>
            ) : null}
          </Row>
        </>
      )}
    </FileSheet>
  );
}
