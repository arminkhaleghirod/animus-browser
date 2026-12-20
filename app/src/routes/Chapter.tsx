import { useEffect, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router";
import { Cell, FileBlank, FileNotice, FileSheet, Row } from "../components/FileSheet";
import { Clearance } from "../components/Clearance";
import { Prose } from "../components/Prose";
import { RefLink, RefList } from "../components/RefLink";
import { Stamp } from "../components/Stamp";
import { openExternal } from "../lib/api";
import type { TourChapterCard, TourSection } from "../lib/api-types";
import { useLore } from "../lib/queries";
import { useSaga } from "../lib/saga";
import { useUi } from "../state/ui";
import { useTourOrder, useUser } from "../state/user";

const WORDS_PER_MINUTE = 230;

function two(n: number): string {
  return String(n).padStart(2, "0");
}

function Memory({
  section,
  number,
  brief,
  read,
}: {
  section: TourSection;
  number: number;
  brief: boolean;
  read: boolean;
}) {
  const [opened, setOpened] = useState(false);
  const showBrief = brief && !opened && Boolean(section.brief);

  return (
    <Row
      id={`memory-${two(number)}`}
      note={
        <>
          <span className="form-label note__label">Memory {two(number)}</span>
          {section.dateLabel ? <span className="note__date">{section.dateLabel}</span> : null}
          {section.places.length > 0 ? (
            <span className="note__list">
              {section.places.map((p) => (
                <RefLink key={p.id ?? p.name} item={p} />
              ))}
            </span>
          ) : null}
          <span className={read ? "note__check is-read" : "note__check"}>{read ? "Read" : "Unread"}</span>
        </>
      }
    >
      <h2>{section.title}</h2>
      {section.featured.length > 0 ? (
        <p className="onfile">
          On file: <RefList items={section.featured} />
        </p>
      ) : null}
      <Prose text={showBrief ? section.brief : section.body} />
      {showBrief ? (
        <p style={{ marginTop: "var(--s4)" }}>
          <button type="button" className="btn btn--cell" onClick={() => setOpened(true)}>
            Open the full memory
          </button>
        </p>
      ) : null}
      <span className="memory-end" data-section={section.id} aria-hidden="true" />
    </Row>
  );
}

/** How long a memory's last line must stay in view before the memory counts as read. */
const READ_DWELL_MS = 1500;

function Turn({ chapter, direction }: { chapter: TourChapterCard; direction: "prev" | "next" }) {
  return (
    <Link to={`/saga/${chapter.id}`} className={direction === "next" ? "turn turn--next" : "turn"}>
      <span className="form-label">{direction === "next" ? "Next chapter" : "Previous chapter"}</span>
      <span className="turn__title">{chapter.title}</span>
      <span className="turn__meta">{[chapter.media?.name, chapter.periodLabel].filter(Boolean).join(" · ")}</span>
    </Link>
  );
}

/** A tour chapter: one release's story, told in order, as a chapter. */
export function Chapter() {
  const { chapterId = "" } = useParams();
  const [params] = useSearchParams();
  const at = params.get("at");

  const order = useTourOrder();
  const depth = useUser((s) => (s.settings.tourDepth === "brief" ? "brief" : "full"));
  const setSetting = useUser((s) => s.setSetting);
  const readSections = useUser((s) => s.readSections);
  const markRead = useUser((s) => s.markRead);
  const visit = useUser((s) => s.visit);

  const chapter = useLore("tour.chapter", { id: chapterId });
  const saga = useSaga();
  // A side story opened while side stories are left out is still read in its place among them all.
  const ordered = saga.steps.some((s) => s.chapter.id === chapterId) ? saga.steps : saga.all;
  const position = ordered.findIndex((s) => s.chapter.id === chapterId);
  const here = position >= 0 ? ordered[position] : undefined;

  const data = chapter.data;

  // Jump to the memory named in the address, once the file is on screen.
  useEffect(() => {
    if (!data) return;
    visit(data.id, "tour");
    const seq = at ? data.sections.findIndex((s) => s.id === at || s.id.endsWith(`#${at}`)) : -1;
    // The story bar remembers this chapter, so a linked file can lead back to it.
    useUi.getState().setStory({ chapterId: data.id, title: data.title, memory: seq === -1 ? 1 : seq + 1 });
    if (seq === -1) return;
    document.getElementById(`memory-${two(seq + 1)}`)?.scrollIntoView({ block: "start" });
  }, [data, at, visit]);

  // A link followed from inside a memory leads back to that memory.
  useEffect(() => {
    if (!data) return;
    const onClick = (e: MouseEvent) => {
      const row = (e.target as HTMLElement | null)?.closest<HTMLElement>('[id^="memory-"]');
      const n = row ? Number(row.id.slice("memory-".length)) : NaN;
      if (Number.isInteger(n) && n > 0) useUi.getState().setStory({ chapterId: data.id, title: data.title, memory: n });
    };
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, [data]);

  // A memory counts as read when its last line has stayed on screen for a moment. Scrolling past it
  // on the way to somewhere else does not count.
  useEffect(() => {
    if (!data) return;
    const root = document.querySelector(".stage");
    const ends = document.querySelectorAll<HTMLElement>(".memory-end");
    const waiting = new Map<string, number>();
    const finish = (id: string) => {
      waiting.delete(id);
      void markRead(id, true);
      // The reader has finished this memory: the way back picks up at the next one.
      const done = data.sections.findIndex((s) => s.id === id);
      const place = useUi.getState().story;
      if (done !== -1 && place?.chapterId === data.id) {
        const upTo = Math.min(done + 2, data.sections.length);
        if (upTo > place.memory) useUi.getState().setStory({ ...place, memory: upTo });
      }
    };
    const seen = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const id = (entry.target as HTMLElement).dataset.section;
          if (!id) continue;
          if (entry.isIntersecting) {
            if (!waiting.has(id)) waiting.set(id, window.setTimeout(() => finish(id), READ_DWELL_MS));
          } else if (waiting.has(id)) {
            window.clearTimeout(waiting.get(id));
            waiting.delete(id);
          }
        }
      },
      { root, rootMargin: "0px 0px -25% 0px" },
    );
    ends.forEach((el) => seen.observe(el));
    return () => {
      seen.disconnect();
      waiting.forEach((t) => window.clearTimeout(t));
    };
  }, [data, depth, markRead]);

  if (chapter.isError) {
    return (
      <FileNotice title="This chapter is not on record">
        <p>{chapter.error.message}</p>
        <p>
          <Link to="/saga" className="link">
            Back to the saga
          </Link>
        </p>
      </FileNotice>
    );
  }
  if (!data) return <FileBlank label="Chapter" />;

  const readHere = data.sections.filter((s) => readSections.includes(s.id)).length;
  const minutes = Math.max(1, Math.round(data.wordCount / WORDS_PER_MINUTE));
  const prev = position > 0 ? ordered[position - 1].chapter : undefined;
  const next = position >= 0 && position < ordered.length - 1 ? ordered[position + 1].chapter : undefined;

  return (
    <FileSheet
      fileKey={data.id}
      indexLabel={here?.side ? "Side story" : "Chapter"}
      index={
        here?.side ? (
          <>
            +
            <span className="cell__of">
              after chapter {two(here.after ?? 0)}, {order === "release" ? "by release" : "in story order"}
            </span>
          </>
        ) : here ? (
          <>
            {two(here.number ?? 0)}
            <span className="cell__of">
              of {saga.mainCount}, {order === "release" ? "by release" : "in story order"}
            </span>
          </>
        ) : (
          "--"
        )
      }
      titleLabel="Title"
      title={data.title}
      control={<Clearance media={data.media} />}
      years={{ start: data.yearStart, end: data.yearEnd }}
      fields={
        <>
          <Cell label="Period">{data.periodLabel ?? "Undated"}</Cell>
          <Cell label="Source">
            {data.media ? <RefLink item={data.media} /> : "Several releases"}
            <span className="hint cell__line cell__line--stack">
              <Stamp certainty="canon" always />
              {data.sources.length > 0 ? (
                <a
                  className="link cell__sources"
                  href="#sources"
                  onClick={(e) => {
                    e.preventDefault();
                    document.getElementById("sources")?.scrollIntoView({ block: "start" });
                  }}
                >
                  {data.sources.length} source {data.sources.length === 1 ? "page" : "pages"}
                </a>
              ) : null}
            </span>
          </Cell>
          <Cell label={data.protagonists.length > 1 ? "Subjects" : "Subject"}>
            {data.protagonists.length > 0 ? <RefList items={data.protagonists} /> : "None named"}
          </Cell>
          <Cell label="Read">
            {readHere} of {data.sectionCount} memories
            <span className="hint" style={{ display: "block" }}>
              about {minutes} min in full
            </span>
          </Cell>
          <Cell label="Telling">
            <span className="seg" role="group" aria-label="How much of each memory to show">
              <button type="button" aria-pressed={depth === "full"} onClick={() => void setSetting("tourDepth", "full")}>
                Full
              </button>
              <button type="button" aria-pressed={depth === "brief"} onClick={() => void setSetting("tourDepth", "brief")}>
                Brief
              </button>
            </span>
          </Cell>
        </>
      }
      foot={
        data.sources.length > 0 ? (
          <>
            <div className="note note--plain" id="sources">
              <span className="form-label">Compiled from</span>
            </div>
            <ul className="sources">
              {data.sources.map((s) => (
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
                </li>
              ))}
            </ul>
          </>
        ) : undefined
      }
      after={
        prev || next ? (
          <div className="file__turn">
            {prev ? <Turn chapter={prev} direction="prev" /> : null}
            {next ? <Turn chapter={next} direction="next" /> : null}
          </div>
        ) : undefined
      }
    >
      {data.synopsis ? (
        <Row note={<span className="form-label note__label">Briefing</span>} plainNote>
          <Prose text={data.synopsis} className="prose--lead" />
        </Row>
      ) : null}

      {data.sections.map((section, i) => (
        <Memory
          key={section.id}
          section={section}
          number={i + 1}
          brief={depth === "brief"}
          read={readSections.includes(section.id)}
        />
      ))}

      {data.threads.length > 0 ? (
        <Row note={<span className="form-label note__label">Threads</span>} plainNote>
          <p className="onfile" style={{ marginBottom: 0 }}>
            This chapter advances: <RefList items={data.threads.map((t) => ({ id: t.id, name: t.name, type: t.type }))} />
          </p>
        </Row>
      ) : null}
    </FileSheet>
  );
}
