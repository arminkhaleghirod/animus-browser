import { useEffect, useMemo, useState } from "react";
import { Captures } from "../components/entry/Captures";
import { Link, useParams } from "react-router";
import { fateKey, firstAppearance, pinsFor, present, words } from "../components/entry/facts";
import {
  Appearances,
  Chronology,
  CrossRefs,
  FileNotes,
  Involved,
  Exhibits,
  PartNote,
  Relations,
  Sections,
  Sources,
  ThreadMoments,
  TourMentions,
} from "../components/entry/parts";
import { Cell, FileBlank, FileNotice, FileSheet, Row } from "../components/FileSheet";
import { Prose, RevealAll } from "../components/Prose";
import { RefLink } from "../components/RefLink";
import { Stamp } from "../components/Stamp";
import { SubjectPlate } from "../components/SubjectPlate";
import type { Canon, EntityDetail, Section } from "../lib/api-types";
import { onWeb } from "../lib/api";
import { TYPE_LABEL } from "../lib/labels";
import { formatSpan } from "../lib/prose";
import { useLore } from "../lib/queries";
import { useUser } from "../state/user";
import { World } from "./World";
import { FileClearance, SetAside } from "../components/entry/controls";

const STANDING: Record<number, string> = {
  1: "Central",
  2: "Major",
  3: "Supporting",
  4: "Minor",
};

export const CANON_WORDS: Record<Canon, string> = {
  canon: "Main continuity",
  "non-canon": "Outside continuity",
  disputed: "Records conflict",
  mixed: "Partly in continuity",
};

const THEORY_STATUS: Record<string, string> = {
  open: "Open",
  confirmed: "Confirmed by a later release",
  "partly-confirmed": "Partly confirmed",
  debunked: "Debunked by the releases",
  "officially-denied": "Officially denied",
};

const POPULARITY: Record<string, string> = {
  fringe: "Fringe: held by a few",
  known: "Known: a regular in fan discussion",
  widespread: "Widespread: most fans have met it",
};

const THEORY_ORDER = ["the theory", "evidence for", "evidence against", "where it stands"];

function sortTheorySections(sections: Section[]): Section[] {
  const rank = (s: Section) => {
    const i = THEORY_ORDER.indexOf(s.heading.trim().toLowerCase());
    return i === -1 ? THEORY_ORDER.length : i;
  };
  return [...sections].sort((a, b) => rank(a) - rank(b));
}

/** One entry's file. A release opens as its own world instead. */
export function FilePage() {
  const { id = "" } = useParams();
  const entity = useLore("entity.get", { id });

  if (entity.isError) {
    return (
      <FileNotice title="This file is not on record">
        <p>
          {entity.error.code === "bridge-offline"
            ? entity.error.message
            : `Nothing is filed under "${id}". The link may point at an entry that has not been written into this wave.`}
        </p>
        <p>
          <Link to="/files" className="link">
            Open the file index
          </Link>
        </p>
      </FileNotice>
    );
  }
  if (!entity.data) return <FileBlank label="Subject" />;
  if (entity.data.type === "media") return <World key={entity.data.id} entry={entity.data} />;
  return <EntryFile key={entity.data.id} entry={entity.data} />;
}

function EntryFile({ entry }: { entry: EntityDetail }) {
  const visit = useUser((s) => s.visit);
  const [revealed, setRevealed] = useState(false);

  useEffect(() => {
    visit(entry.id, "entity");
  }, [entry.id, visit]);

  const pins = useMemo(() => pinsFor(entry), [entry]);
  const first = firstAppearance(entry);
  const fallbackMedia = first?.id;
  const isThread = entry.type === "thread";
  const isTheory = entry.type === "theory";
  const isRecord = entry.status === "record";

  const sections = isTheory ? sortTheorySections(entry.sections) : entry.sections;
  // A theory that names this file is listed under fan theories; do not list it twice under links.
  const theoryIds = new Set(entry.theories.map((t) => t.id));
  const threadIds = new Set(entry.threads.map((t) => t.id));
  const relations = entry.relations.filter(
    (r) => !(r.kind === "about" && r.direction === "in" && (theoryIds.has(r.other.id) || threadIds.has(r.other.id))),
  );

  const span = formatSpan(entry.eraStart, entry.eraEnd);
  const aliases = entry.aliases.filter((a) => a !== entry.name).slice(0, 4);
  const showPlate = !isThread && !isTheory && (pins.length > 0 || Boolean(entry.image));

  const appearancesNote = entry.appearances.length > 0 ? `${entry.appearances.length} ${entry.appearances.length === 1 ? "release" : "releases"}` : undefined;

  return (
    <RevealAll.Provider value={revealed}>
      <FileSheet
        fileKey={entry.id}
        indexLabel="File"
        index={
          <>
            <span className="entry-kind">{TYPE_LABEL[entry.type]}</span>
            <span className="cell__of">
              Tier {entry.tier}, {(STANDING[entry.tier] ?? "Minor").toLowerCase()}
              {entry.subtype ? `. ${words(entry.subtype)}` : ""}
            </span>
          </>
        }
        titleLabel={isTheory ? "Claim" : "Subject"}
        title={entry.name}
        subtitle={
          entry.tagline || aliases.length > 0 ? (
            <>
              {entry.tagline ? <span className="entry-tagline">{entry.tagline}</span> : null}
              {aliases.length > 0 ? (
                <span className="entry-aliases">
                  <span className="form-label">Also filed as</span> {aliases.join(" · ")}
                </span>
              ) : null}
            </>
          ) : undefined
        }
        control={<FileClearance revealed={revealed} onReveal={setRevealed} />}
        years={{ start: entry.eraStart, end: entry.eraEnd }}
        fields={
          <>
            <Cell label="Period">
              {entry.eraLabel ?? (span || "Undated")}
              {entry.eraLabel && span ? <span className="hint cell__line">{span}</span> : null}
            </Cell>
            {isTheory ? (
              // A theory is not part of any continuity: its cell says what it is, not where its subjects sit.
              <Cell label="Standing">
                Not on record
                <span className="cell__line">
                  <Stamp certainty="theory" always />
                </span>
              </Cell>
            ) : (
              <Cell label="Canon">{CANON_WORDS[entry.canon]}</Cell>
            )}
            <Cell label="First appearance">{first ? <RefLink item={first} /> : "Not recorded"}</Cell>
            <Cell label="Profile">
              {isRecord ? "Record only" : "Written"}
              <span className="hint cell__line">
                {isRecord ? "No profile yet" : `${entry.wordCount.toLocaleString("en-US")} words`}
              </span>
            </Cell>
            <Cell label="Set aside">
              <SetAside id={entry.id} />
            </Cell>
          </>
        }
        foot={entry.sources.length > 0 ? <Sources sources={entry.sources} /> : undefined}
      >
        {isRecord ? (
          <Row note={<PartNote label="Record" />} plainNote>
            <p className="record-notice">
              No written profile exists for this file yet. What the index knows about {entry.name} is below: the
              facts, links and appearances gathered from the sources.
            </p>
          </Row>
        ) : null}

        {/* 1. The subject and the lead */}
        {isTheory ? <TheoryLead entry={entry} /> : null}
        {isThread ? <ThreadLead entry={entry} /> : null}

        {showPlate ? (
          <div className="plate-row">
            <SubjectPlate image={entry.image} type={entry.type} name={entry.name} pins={pins} fateKey={fateKey(entry)} />
          </div>
        ) : null}

        {entry.summary && !isTheory ? (
          <Row note={<PartNote label="Summary" />}>
            <Prose text={entry.summary} className="prose--lead" />
          </Row>
        ) : null}

        {/* 2. Written sections */}
        {sections.length > 0 ? <Sections sections={sections} fallbackMedia={fallbackMedia} /> : null}

        {/* 3. Chronology */}
        {entry.moments.length > 0 ? (
          isThread ? (
            <>
              <Row note={<PartNote label="Chronology" sub={`${entry.moments.length} moments`} />} plainNote>
                <h2 className="part-head">The thread, in story order</h2>
              </Row>
              <ThreadMoments moments={entry.moments} ownerId={entry.id} />
            </>
          ) : (
            <Row note={<PartNote label="Chronology" sub={`${entry.moments.length} ${entry.moments.length === 1 ? "moment" : "moments"}`} />}>
              <Chronology moments={entry.moments} ownerId={entry.id} fallbackMedia={fallbackMedia} />
            </Row>
          )
        ) : null}

        {/* 4. Links to other files */}
        {relations.length > 0 ? (
          <Relations relations={relations} fallbackMedia={fallbackMedia} aboutLabel={isTheory ? "Concerns" : undefined} />
        ) : null}

        {/* 5. Appearances */}
        {entry.appearances.length > 0 ? (
          <Row note={<PartNote label={entry.type === "location" ? "Where it appears" : "Appearances"} sub={appearancesNote} />}>
            <Appearances items={entry.appearances} place={entry.type === "location"} />
          </Row>
        ) : null}

        {/* 6. In the saga */}
        {entry.tourMentions.length > 0 ? (
          <Row note={<PartNote label="In the saga" sub={`${entry.tourMentions.length} ${entry.tourMentions.length === 1 ? "memory" : "memories"}`} />}>
            <TourMentions items={entry.tourMentions} />
          </Row>
        ) : null}

        {/* 7. Threads and fan theories */}
        {entry.threads.length + entry.theories.length > 0 ? (
          <Row note={<PartNote label={entry.theories.length > 0 ? "Threads and theories" : "Threads"} />}>
            <Involved threads={entry.threads} theories={entry.theories} />
          </Row>
        ) : null}

        {/* 8. File notes */}
        {entry.trivia.length > 0 ? (
          <Row note={<PartNote label="File notes" />}>
            <FileNotes items={entry.trivia} />
          </Row>
        ) : null}

        {/* 9. Exhibits */}
        {entry.assets.length > 0 ? (
          <Row note={<PartNote label="Exhibits" sub={`${entry.assets.length} stored`} />} plainNote>
            <Exhibits assets={entry.assets} />
          </Row>
        ) : null}

        {/* 9b. The reader's own screenshots (desktop only: the web build has no folder to read) */}
        {onWeb ? null : <Captures id={entry.id} name={entry.name} />}

        {/* 10. Cross-references */}
        {entry.mentionedByTotal > 0 ? (
          <Row note={<PartNote label="Mentioned in" sub={`${entry.mentionedByTotal.toLocaleString("en-US")} files`} />} plainNote>
            <CrossRefs id={entry.id} items={entry.mentionedBy} total={entry.mentionedByTotal} />
          </Row>
        ) : (
          <Row note={<PartNote label="Network" />} plainNote>
            <p className="xref__onward">
              No other file mentions this one yet.{" "}
              <Link to={`/network?focus=${encodeURIComponent(entry.id)}`} className="link">
                See its links in the network
              </Link>
            </p>
          </Row>
        )}
      </FileSheet>
    </RevealAll.Provider>
  );
}

/** A fan theory leads with its claim, how it stands and how widely it is held. */
function TheoryLead({ entry }: { entry: EntityDetail }) {
  const f = entry.facts as Record<string, unknown>;
  const claim = typeof f.claim === "string" ? f.claim : undefined;
  const status = typeof f.status === "string" ? f.status : undefined;
  const popularity = typeof f.popularity === "string" ? f.popularity : undefined;
  const firstSeen = present(f.first_seen) ? f.first_seen : undefined;
  return (
    <Row note={<PartNote label="The claim" />}>
      {claim ? <p className="claim">{claim}</p> : null}
      <ul className="ledger ledger--lead">
        {status ? (
          <li className="ledger__line">
            <span className="ledger__label">Status</span>
            <div className="ledger__body">{THEORY_STATUS[status] ?? words(status)}</div>
          </li>
        ) : null}
        {popularity ? (
          <li className="ledger__line">
            <span className="ledger__label">Held by</span>
            <div className="ledger__body">{POPULARITY[popularity] ?? words(popularity)}</div>
          </li>
        ) : null}
        {typeof firstSeen === "string" ? (
          <li className="ledger__line">
            <span className="ledger__label">First seen</span>
            <div className="ledger__body">{firstSeen}</div>
          </li>
        ) : null}
        <li className="ledger__line">
          <span className="ledger__label">Grade</span>
          <div className="ledger__body">
            <Stamp certainty="theory" always /> <span className="hint">Fan speculation. No release confirms it.</span>
          </div>
        </li>
      </ul>
      {entry.summary ? <Prose text={entry.summary} className="prose--lead claim__summary" /> : null}
    </Row>
  );
}

/** A thread leads with its premise, the kind of line it is and the years it spans. */
function ThreadLead({ entry }: { entry: EntityDetail }) {
  const f = entry.facts as Record<string, unknown>;
  const premise = typeof f.premise === "string" ? f.premise : undefined;
  const kind = typeof f.kind === "string" ? f.kind : entry.subtype;
  const spanFact = f.span as { start?: number; end?: number } | undefined;
  const spanText =
    spanFact && (typeof spanFact.start === "number" || typeof spanFact.end === "number")
      ? formatSpan(spanFact.start, spanFact.end)
      : formatSpan(entry.eraStart, entry.eraEnd);
  if (!premise && !kind && !spanText) return null;
  return (
    <Row note={<PartNote label="Premise" />}>
      {premise ? <p className="claim">{premise}</p> : null}
      <ul className="ledger ledger--lead">
        {kind ? (
          <li className="ledger__line">
            <span className="ledger__label">Kind of thread</span>
            <div className="ledger__body">{THREAD_KIND[kind] ?? words(kind)}</div>
          </li>
        ) : null}
        {spanText ? (
          <li className="ledger__line">
            <span className="ledger__label">Spans</span>
            <div className="ledger__body">{spanText}</div>
          </li>
        ) : null}
      </ul>
    </Row>
  );
}

const THREAD_KIND: Record<string, string> = {
  bloodline: "A bloodline",
  artifact: "A relic changing hands",
  conspiracy: "A conspiracy",
  figure: "A recurring figure",
  echo: "An echo between releases",
  retcon: "A rewrite between releases",
  motif: "A recurring motif",
};
