import { useEffect, useMemo } from "react";
import { Link, useSearchParams } from "react-router";
import { Cell, FileBlank, FileNotice, FileSheet, Row } from "../components/FileSheet";
import { Prose } from "../components/Prose";
import type { TourChapterCard } from "../lib/api-types";
import { ERAS, eraOf, storyYear } from "../lib/eras";
import { formatSpan } from "../lib/prose";
import { useLore } from "../lib/queries";
import { useSaga } from "../lib/saga";
import { useScope, useTourOrder, useUser } from "../state/user";

const WORDS_PER_MINUTE = 230;

function two(n: number): string {
  return String(n).padStart(2, "0");
}

export interface Line {
  chapter: TourChapterCard;
  number?: number;
  read: number;
  side?: boolean;
}

interface Group {
  id: string;
  label: string;
  sub?: string;
  lines: Line[];
}

export function LogLine({ line }: { line: Line }) {
  const { chapter, number, read } = line;
  const done = chapter.sectionCount > 0 && read >= chapter.sectionCount;
  const minutes = Math.max(1, Math.round(chapter.wordCount / WORDS_PER_MINUTE));
  const meta = [
    line.side ? "Side story" : chapter.kind === "modern" ? "Present day" : chapter.kind === "isu" ? "Before history" : null,
    chapter.periodLabel,
    chapter.media?.name,
    `${minutes} min`,
  ].filter(Boolean);

  return (
    <li className={`logline${done ? " is-done" : ""}${line.side ? " logline--side" : ""}`}>
      <span className="logline__no">{line.side ? "+" : two(number ?? 0)}</span>
      <div>
        <Link to={`/saga/${chapter.id}`} className="logline__title">
          {chapter.title}
        </Link>
        <div className="logline__meta">{meta.join(" · ")}</div>
        {chapter.synopsis ? (
          <p className="logline__synopsis">
            <Prose text={chapter.synopsis} inline />
          </p>
        ) : null}
      </div>
      <span className="logline__state">
        {done ? "Read" : read > 0 ? `${read} of ${chapter.sectionCount}` : "Unread"}
      </span>
    </li>
  );
}

/** The story tour's index: every chapter, in story order or in order of release. */
export function Saga() {
  const [params] = useSearchParams();
  const era = params.get("era");
  const scope = useScope();
  const order = useTourOrder();
  const setSetting = useUser((s) => s.setSetting);
  const readSections = useUser((s) => s.readSections);

  const saga = useSaga(scope);
  const scopeCard = useLore("entity.preview", { ids: scope ? [scope] : [] }, { enabled: scope !== null });

  const { groups, lines } = useMemo(() => {
    const all: Line[] = saga.steps.map((step) => ({
      chapter: step.chapter,
      number: step.number,
      side: step.side,
      read: readSections.filter((s) => s.startsWith(`${step.chapter.id}#`)).length,
    }));
    const out: Group[] = [];
    for (const line of all) {
      let id: string;
      let label: string;
      let sub: string | undefined;
      if (order === "release") {
        id = line.chapter.media?.id ?? line.chapter.id;
        label = line.chapter.released ? line.chapter.released.slice(0, 4) : "Undated";
        sub = line.chapter.media?.name;
      } else {
        const e = line.chapter.kind === "modern" ? ERAS[ERAS.length - 1] : eraOf(storyYear(line.chapter));
        id = e?.id ?? "undated";
        label = e?.label ?? "Undated";
      }
      const last = out[out.length - 1];
      if (last && last.id === id) last.lines.push(line);
      else out.push({ id, label, sub, lines: [line] });
    }
    if (order !== "release") {
      for (const g of out) {
        // The span runs from where the era's first story begins to where its last one ends. A flashback
        // or an epilogue outside the era does not stretch it.
        const starts = g.lines.map((l) => storyYear(l.chapter)).filter((y): y is number => typeof y === "number");
        const ends = g.lines
          .map((l) => l.chapter.yearEnd ?? l.chapter.yearStart)
          .filter((y): y is number => typeof y === "number");
        if (starts.length) g.sub = formatSpan(Math.min(...starts), Math.max(...ends, ...starts));
      }
    }
    return { groups: out, lines: all };
  }, [saga.steps, order, readSections]);

  // Arriving from an era tab: bring that era's logs to the top.
  useEffect(() => {
    if (!era || groups.length === 0) return;
    document.getElementById(`era-${era}`)?.scrollIntoView({ block: "start" });
  }, [era, groups.length]);

  if (saga.isError) {
    return (
      <FileNotice title="The saga index could not be read">
        <p>{saga.error?.message}</p>
      </FileNotice>
    );
  }
  if (!saga.ready) return <FileBlank label="The saga" />;

  const totalSections = lines.reduce((sum, l) => sum + l.chapter.sectionCount, 0);
  const readTotal = lines.reduce((sum, l) => sum + Math.min(l.read, l.chapter.sectionCount), 0);
  const totalWords = lines.reduce((sum, l) => sum + l.chapter.wordCount, 0);
  const hours = totalWords / WORDS_PER_MINUTE / 60;
  const next = lines.find((l) => l.read < l.chapter.sectionCount);
  const nextSection = next ? Math.min(next.read + 1, next.chapter.sectionCount) : 0;
  const scopeName = scopeCard.data?.[0]?.name;

  return (
    <FileSheet
      fileKey={`saga-${scope ?? "all"}`}
      indexLabel="Index"
      index={
        <>
          {two(saga.mainCount)}
          <span className="cell__of">
            chapters
            {saga.sideCount > 0 ? `, ${saga.sideCount} side ${saga.sideCount === 1 ? "story" : "stories"}` : ""}
          </span>
        </>
      }
      titleLabel="Tour"
      title={scope ? (scopeName ?? "One release") : "The Assassin's Creed saga"}
      subtitle={
        scope
          ? `The story of this release, start to finish, in ${lines.length} ${lines.length === 1 ? "part" : "parts"}.`
          : `The whole story of Assassin's Creed, start to finish, in ${saga.mainCount} chapters. Every main game has two: its historical story and its present-day story.${
              saga.sideCount > 0
                ? ` The ${saga.sideCount} side stories are the expansions, spin-off games, novels, comics and films, each placed where it happens.`
                : ""
            } Begin at chapter 01 and each one leads into the next.`
      }
      controlLabel="Order"
      control={
        <>
          <span className="seg" role="group" aria-label="Order of the chapters">
            <button type="button" aria-pressed={order === "chrono"} onClick={() => void setSetting("tourOrder", "chrono")}>
              Story
            </button>
            <button type="button" aria-pressed={order === "release"} onClick={() => void setSetting("tourOrder", "release")}>
              Release
            </button>
          </span>
          <span className="hint">
            {order === "chrono" ? "Chapters run by the date the events happen." : "Chapters run game by game, as they came out."}
          </span>
        </>
      }
      fields={
        <>
          <Cell label="Read">
            {readTotal} of {totalSections} memories
          </Cell>
          <Cell label="Length">
            {totalWords.toLocaleString("en-US")} words
            <span className="hint" style={{ display: "block" }}>
              about {hours < 1 ? `${Math.round(hours * 60)} min` : `${hours.toFixed(1)} hours`} of reading
            </span>
          </Cell>
          {saga.sideCount > 0 ? (
            <Cell label="Side stories">
              <span className="seg" role="group" aria-label="Side stories in the list">
                <button type="button" aria-pressed={saga.showSides} onClick={() => void setSetting("tourSides", "shown")}>
                  Shown
                </button>
                <button type="button" aria-pressed={!saga.showSides} onClick={() => void setSetting("tourSides", "hidden")}>
                  Hidden
                </button>
              </span>
            </Cell>
          ) : null}
          <Cell label="Scope">
            {scope ? (
              <span className="cell__pair">
                <span>Inside {scopeName ?? "one release"}</span>
                <button type="button" className="btn btn--cell" onClick={() => void setSetting("scope", null)}>
                  Show the whole saga
                </button>
              </span>
            ) : (
              "Every release on record"
            )}
          </Cell>
        </>
      }
    >
      {next ? (
        <Row note={<span className="form-label note__label">{readTotal > 0 ? "Continue" : "Start here"}</span>} plainNote>
          <div className="saga-start">
            <div>
              <h2>
                {next.side ? "Side story" : `Chapter ${two(next.number ?? 0)}`}: {next.chapter.title}
              </h2>
              <p className="hint">
                {[next.chapter.media?.name, next.chapter.periodLabel, next.read > 0 ? `memory ${two(nextSection)} next` : null]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
            </div>
            <Link className="btn btn--solid" to={`/saga/${next.chapter.id}${next.read > 0 ? `?at=${two(nextSection)}` : ""}`}>
              {readTotal > 0 ? "Continue reading" : "Begin reading"}
            </Link>
          </div>
        </Row>
      ) : null}

      {groups.map((group) => (
        <Row
          key={`${group.id}-${group.lines[0].number}`}
          id={order === "release" ? undefined : `era-${group.id}`}
          note={
            <>
              <span className="form-label note__label">{group.label}</span>
              {group.sub ? <span className="note__date">{group.sub}</span> : null}
            </>
          }
        >
          <ol className="loglist">
            {group.lines.map((line) => (
              <LogLine key={line.chapter.id} line={line} />
            ))}
          </ol>
        </Row>
      ))}

      {lines.length === 0 ? (
        <Row plainNote>
          <h2>No chapters yet</h2>
          <p className="onfile">The tour chapters for this part of the archive have not been written.</p>
        </Row>
      ) : null}
    </FileSheet>
  );
}
