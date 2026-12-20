import { useMemo } from "react";
import { Link } from "react-router";
import { Cell, FileBlank, FileNotice, FileSheet, Row } from "../components/FileSheet";
import { EntryLink } from "../components/EntryLink";
import type { EntityCard, TourChapterCard } from "../lib/api-types";
import { TYPE_ORDER, TYPE_PLURAL } from "../lib/labels";
import { formatSpan } from "../lib/prose";
import { useLore } from "../lib/queries";
import { useSaga } from "../lib/saga";
import { useScope, useUser } from "../state/user";

function two(n: number): string {
  return String(n).padStart(2, "0");
}

const CLEARANCE_WORD = { gated: "Gated", full: "Full", unset: "Not set" } as const;

/** The main games in order of release. Releases come from the tour's chapters; games with no chapter yet follow, by setting. */
function inReleaseOrder(games: EntityCard[], chapters: TourChapterCard[]): EntityCard[] {
  const released = new Map<string, number>();
  for (const c of chapters) {
    if (!c.media?.id) continue;
    const prev = released.get(c.media.id);
    if (prev === undefined || c.releaseSort < prev) released.set(c.media.id, c.releaseSort);
  }
  return [...games].sort((a, b) => {
    const ra = released.get(a.id);
    const rb = released.get(b.id);
    if (ra !== undefined && rb !== undefined) return ra - rb;
    if (ra !== undefined) return -1;
    if (rb !== undefined) return 1;
    return (a.eraStart ?? Infinity) - (b.eraStart ?? Infinity) || a.name.localeCompare(b.name);
  });
}

function Worlds() {
  const games = useLore("entity.list", { type: "media", subtype: "game", tierMax: 1, limit: 60 });
  const all = useLore("tour.index", {});

  const sorted = useMemo(
    () => (games.data ? inReleaseOrder(games.data.items, all.data ?? []) : []),
    [games.data, all.data],
  );
  // The year each game came out, read from its chapters.
  const releaseYear = useMemo(() => {
    const years = new Map<string, string>();
    for (const c of all.data ?? []) {
      if (c.media?.id && c.released && !years.has(c.media.id)) years.set(c.media.id, c.released.slice(0, 4));
    }
    return years;
  }, [all.data]);

  if (games.isError) {
    return (
      <p className="hint">
        The games could not be listed: {games.error.message} Open the file index to find a release.
      </p>
    );
  }
  if (!games.data) {
    return (
      <div className="home-worlds" aria-busy="true">
        {Array.from({ length: 5 }, (_, i) => (
          <span key={i} className="blank-line" style={{ width: "62%", height: "1.1rem", margin: "0.55rem 0" }} />
        ))}
      </div>
    );
  }
  if (sorted.length === 0) {
    return <p className="hint">No main games are on record yet. Releases will be listed here as they are filed.</p>;
  }
  return (
    <ul className="home-worlds">
      {sorted.map((game) => {
        const setting = game.eraLabel || formatSpan(game.eraStart, game.eraEnd);
        const year = releaseYear.get(game.id);
        return (
          <li key={game.id}>
            <Link to={`/file/${game.id}`} className="home-world">
              <span className="home-world__name">{game.name}</span>
              <span className="home-world__setting">{setting}</span>
              <span className="home-world__year">{year ?? ""}</span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

function Archive() {
  const stats = useLore("stats", {});
  if (stats.isError) return <p className="hint">The archive's counts could not be read: {stats.error.message}</p>;
  if (!stats.data) return <div className="blank-line" style={{ width: "70%" }} />;
  const kinds = TYPE_ORDER.filter((t) => {
    const c = stats.data.byType[t];
    return c && c.full + c.record > 0;
  });
  if (kinds.length === 0) return <p className="hint">The archive holds no files yet.</p>;
  return (
    <ul className="home-kinds">
      {kinds.map((t) => {
        const c = stats.data.byType[t];
        return (
          <li key={t}>
            <Link to={`/files?type=${t}`} className="home-kind">
              <span className="home-kind__name">{TYPE_PLURAL[t]}</span>
              <span className="home-kind__count">{(c.full + c.record).toLocaleString("en-US")}</span>
              <span className="home-kind__split">
                {c.full.toLocaleString("en-US")} written
                {c.record > 0 ? `, ${c.record.toLocaleString("en-US")} record only` : ""}
              </span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

function SetAside() {
  const bookmarks = useUser((s) => s.bookmarks);
  const ids = bookmarks.map((b) => b.id);
  const cards = useLore("entity.preview", { ids }, { enabled: ids.length > 0 });
  const names = new Map((cards.data ?? []).map((c) => [c.id, c.name]));

  return (
    <Row note={<span className="form-label note__label">Set aside</span>}>
      {ids.length === 0 ? (
        <p className="hint">
          Nothing is set aside. Open any file and use its set-aside control to keep it here.
        </p>
      ) : (
        <ul className="home-list">
          {ids.map((id) => (
            <li key={id}>
              <EntryLink id={id}>{names.get(id) ?? (cards.isError ? id : "Retrieving")}</EntryLink>
            </li>
          ))}
        </ul>
      )}
    </Row>
  );
}

function Recent() {
  const trail = useLore("user.trail", { limit: 12 });
  const steps = useMemo(() => {
    const seen = new Set<string>();
    return (trail.data ?? []).filter((s) => (seen.has(s.target) ? false : (seen.add(s.target), true))).slice(0, 6);
  }, [trail.data]);
  if (steps.length === 0) return null;
  return (
    <Row note={<span className="form-label note__label">Last opened</span>}>
      <ul className="home-list">
        {steps.map((s) => (
          <li key={s.target}>
            <EntryLink id={s.target}>{s.name}</EntryLink>
            <span className="home-list__kind">{s.kind === "tour" ? "Chapter" : "File"}</span>
          </li>
        ))}
      </ul>
    </Row>
  );
}

/** The session start: the calmest sheet in the app. Where the reader stopped, and the way into each game. */
export function Home() {
  const scope = useScope();
  const spoilerMode = useUser((s) => s.spoilerMode);
  const readSections = useUser((s) => s.readSections);
  const setSetting = useUser((s) => s.setSetting);

  const saga = useSaga(scope);
  const scopeCard = useLore("entity.preview", { ids: scope ? [scope] : [] }, { enabled: scope !== null });

  const lines = useMemo(
    () =>
      saga.steps.map((step) => ({
        chapter: step.chapter,
        side: step.side,
        number: step.number,
        read: Math.min(readSections.filter((s) => s.startsWith(`${step.chapter.id}#`)).length, step.chapter.sectionCount),
      })),
    [saga.steps, readSections],
  );

  if (saga.isError) {
    return (
      <FileNotice title="The session could not start">
        <p>{saga.error?.message}</p>
        <p>Restart the Animus Browser. If this repeats, the lore database may be missing from the app's folder.</p>
      </FileNotice>
    );
  }
  if (!saga.ready) return <FileBlank label="Session" />;

  const totalSections = lines.reduce((sum, l) => sum + l.chapter.sectionCount, 0);
  const readTotal = lines.reduce((sum, l) => sum + l.read, 0);
  const next = lines.find((l) => l.read < l.chapter.sectionCount);
  const nextSection = next ? Math.min(next.read + 1, next.chapter.sectionCount) : 0;
  const scopeName = scopeCard.data?.[0]?.name;
  const started = readTotal > 0;

  // The header's first cell already counts what has been read; this line says what is on record.
  const starts = lines.map((l) => l.chapter.yearStart).filter((y): y is number => typeof y === "number");
  const ends = lines.map((l) => l.chapter.yearEnd ?? l.chapter.yearStart).filter((y): y is number => typeof y === "number");
  const span = starts.length > 0 && ends.length > 0 ? formatSpan(Math.min(...starts), Math.max(...ends)) : "";
  const shownSides = lines.filter((l) => l.side).length;
  const mains = lines.length - shownSides;
  const logs = `${mains} ${mains === 1 ? "chapter" : "chapters"}${shownSides > 0 ? ` and ${shownSides} side ${shownSides === 1 ? "story" : "stories"}` : ""}`;
  const status =
    totalSections === 0
      ? "No chapters are on record yet."
      : scope
        ? `The story of ${scopeName ?? "this release"} in ${logs}${span ? `, ${span}` : ""}.`
        : `The whole story of Assassin's Creed in ${logs}${span ? `, ${span}` : ""}.`;

  return (
    <FileSheet
      fileKey="home"
      indexLabel="Memories read"
      index={
        <>
          {two(readTotal)}
          <span className="cell__of">of {totalSections} read</span>
        </>
      }
      titleLabel="Session"
      title="Animus Browser"
      subtitle={status}
      controlLabel="Clearance"
      control={
        <>
          <span className="cell__value">{CLEARANCE_WORD[spoilerMode]}</span>
          <Link to="/about" className="link hint">
            Change in settings
          </Link>
        </>
      }
      fields={
        scope ? (
          <Cell label="Scope">
            <span className="cell__pair">
              <span>Inside {scopeName ?? "one release"}</span>
            <button type="button" className="btn btn--cell" onClick={() => void setSetting("scope", null)}>
              Show the whole saga
            </button>
            </span>
          </Cell>
        ) : undefined
      }
    >
      <Row note={<span className="form-label note__label">The story</span>}>
        {next ? (
          <div className="home-resume">
            <div>
              <p className="home-resume__lead">
                {started
                  ? next.side
                    ? "You are in a side story."
                    : `You are in chapter ${two(next.number ?? 0)} of ${saga.mainCount}.`
                  : `The saga walks through the whole story, start to finish, in ${saga.mainCount} chapters. Each one leads into the next.`}
              </p>
              <h2>{next.chapter.title}</h2>
              <p className="hint">
                {[next.chapter.media?.name, next.chapter.periodLabel, started ? `memory ${two(nextSection)} next` : null]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
            </div>
            <Link
              className="btn btn--solid"
              to={`/saga/${next.chapter.id}${next.read > 0 ? `?at=${two(nextSection)}` : ""}`}
            >
              {started ? "Continue the story" : "Begin at chapter 01"}
            </Link>
          </div>
        ) : lines.length > 0 ? (
          <div className="home-resume">
            <div>
              <h2>Every memory is read</h2>
              <p className="hint">Open the saga to read any chapter again.</p>
            </div>
            <Link className="btn" to="/saga">
              Open the saga
            </Link>
          </div>
        ) : (
          <p className="hint">The tour has no chapters yet. The file index is still open to you.</p>
        )}
      </Row>

      <Row note={<span className="form-label note__label">Worlds</span>}>
        <h2 className="visually-hidden">Open one game as its own world</h2>
        <Worlds />
      </Row>

      <Row note={<span className="form-label note__label">The archive</span>}>
        <h2 className="visually-hidden">What the archive holds</h2>
        <Archive />
      </Row>

      <SetAside />
      <Recent />
    </FileSheet>
  );
}
