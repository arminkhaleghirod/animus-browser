import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { Cell, FileBlank, FileNotice, FileSheet, Row } from "../components/FileSheet";
import { Clearance } from "../components/Clearance";
import { EntryLink } from "../components/EntryLink";
import { LinkChart } from "../components/LinkChart";
import { Checks, LineSample, type CheckOption } from "../components/network/Checks";
import { LinkList } from "../components/network/LinkList";
import {
  buildModel,
  capGraph,
  CERTAINTY_ORDER,
  chainOrder,
  CHART_CAP,
  FILE_KINDS,
  useSpoilerCheck,
  type Model,
} from "../components/network/model";
import { PlateMark } from "../components/network/PlateMark";
import { SubjectField } from "../components/network/SubjectField";
import type { Certainty, EntityCard, EntityType, Graph } from "../lib/api-types";
import { CERTAINTY_HELP, CERTAINTY_LABEL, RELATION_GROUPS, TYPE_LABEL, TYPE_PLURAL } from "../lib/labels";
import { useLore } from "../lib/queries";
import { useScope } from "../state/user";
import { layoutChain, layoutFocus, layoutHubs, layoutWeb, type Layout } from "../components/network/layout";

function two(n: number): string {
  return String(n).padStart(2, "0");
}

function list<T extends string>(raw: string | null, all: readonly T[]): T[] {
  if (raw === null) return [...all];
  if (raw === "") return [];
  return raw.split(",").filter((v): v is T => (all as readonly string[]).includes(v));
}

const GROUP_IDS = RELATION_GROUPS.map((g) => g.id);

const GRADE_OPTIONS: CheckOption<Certainty>[] = CERTAINTY_ORDER.map((c) => ({
  value: c,
  label: CERTAINTY_LABEL[c],
  title: CERTAINTY_HELP[c],
  sample: <LineSample certainty={c} />,
}));

const GROUP_OPTIONS: CheckOption<string>[] = RELATION_GROUPS.map((g) => ({ value: g.id, label: g.label }));

const FILE_OPTIONS: CheckOption<EntityType>[] = FILE_KINDS.map((t) => ({
  value: t,
  label: TYPE_PLURAL[t],
  sample: (
    <svg className="platesample" width="14" height="14" viewBox="-7 -7 14 14" aria-hidden="true">
      <PlateMark type={t} size={10} weight={1.2} />
    </svg>
  ),
}));

type Mode = "ask" | "focus" | "web" | "chain";

/** Around a focus with more linked files than this, the chart opens with only the most prominent. */
const OPEN_FOCUS = 40;
/** A release's web opens with its leads and this many of its most prominent files. */
const OPEN_WEB = 25;

/** The network: an investigator's link chart of how files connect. */
/** Below this window height the form above the chart leaves too little room for the chart itself. */
const SHORT_WINDOW = 820;

export function Network() {
  // In a short window the filter form opens folded away, so the chart is what the reader sees first.
  const shortWindow = typeof window !== "undefined" && window.innerHeight < SHORT_WINDOW;
  const [formOpen, setFormOpen] = useState(!shortWindow);
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const scope = useScope();
  const isOpen = useSpoilerCheck();

  const focus = params.get("focus");
  const mediaParam = params.get("media");
  const from = params.get("from");
  const to = params.get("to");
  const reach = params.get("reach") === "2" ? 2 : 1;
  const groups = list(params.get("links"), GROUP_IDS);
  const grades = list(params.get("grades"), CERTAINTY_ORDER);
  const mentions = params.get("mentions") === "1";
  const fileKinds = list(params.get("files"), FILE_KINDS);
  const between = params.get("between") === "1";
  const drawAll = params.get("all") === "1";

  const mediaId = mediaParam ?? scope ?? null;
  const mode: Mode = from && to ? "chain" : focus ? "focus" : from ? "ask" : mediaId ? "web" : "ask";

  /** Change some address fields in place (filters), keeping the rest. */
  const update = (changes: Record<string, string | null>) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(changes)) {
      if (v === null) next.delete(k);
      else next.set(k, v);
    }
    setParams(next, { replace: true });
  };
  const setList = (key: string, values: string[], all: readonly string[]) =>
    update({ [key]: values.length === all.length ? null : values.join(",") });

  /** A new subject is a new chart: a new entry in history, filters carried over. */
  const refocus = (id: string) => {
    const next = new URLSearchParams();
    next.set("focus", id);
    for (const k of ["reach", "links", "grades", "mentions", "between"]) {
      const v = params.get(k);
      if (v !== null) next.set(k, v);
    }
    navigate(`/network?${next.toString()}`);
  };
  const traceFrom = (id: string) => navigate(`/network?from=${encodeURIComponent(id)}`);
  const trace = (a: string, b: string) => navigate(`/network?from=${encodeURIComponent(a)}&to=${encodeURIComponent(b)}`);

  // ----- Queries. Each runs only in its own mode.

  const kinds = groups.length === GROUP_IDS.length ? undefined : RELATION_GROUPS.filter((g) => groups.includes(g.id)).flatMap((g) => g.kinds);
  const certainty = grades.length === CERTAINTY_ORDER.length ? undefined : grades;
  const focusEmpty = groups.length === 0 || grades.length === 0;

  const neighbors = useLore(
    "graph.neighbors",
    {
      id: focus ?? "",
      depth: reach,
      kinds,
      certainty,
      mentions: mentions || undefined,
      mediaId: scope ?? undefined,
      limit: CHART_CAP + 1,
    },
    { enabled: mode === "focus" && !focusEmpty, keep: true },
  );
  const web = useLore(
    "graph.media",
    { mediaId: mediaId ?? "", types: fileKinds.length === FILE_KINDS.length ? undefined : fileKinds, limit: CHART_CAP + 1 },
    { enabled: mode === "web" && fileKinds.length > 0, keep: true },
  );
  const world = useLore("media.world", { id: mediaId ?? "" }, { enabled: mode === "web" && Boolean(mediaId) });
  const leads = useMemo(() => world.data?.leads.map((l) => l.entity.id) ?? [], [world.data]);
  const path = useLore("graph.path", { from: from ?? "", to: to ?? "" }, { enabled: mode === "chain" });

  const namesWanted = [focus, mode === "web" ? mediaId : null, from, to].filter((v): v is string => Boolean(v));
  const names = useLore("entity.preview", { ids: namesWanted }, { enabled: namesWanted.length > 0 });
  const card = (id: string | null | undefined) => (id ? names.data?.find((c) => c.id === id) : undefined);

  // ----- The graph for this mode, capped.

  const raw: Graph | undefined | null =
    mode === "focus"
      ? neighbors.data && neighbors.data.nodes.some((n) => n.id === focus)
        ? neighbors.data
        : undefined
      : mode === "web"
        ? web.data
        : mode === "chain"
          ? path.data
          : undefined;

  const anchors = mode === "focus" && focus ? [focus] : mode === "chain" && from && to ? [from, to] : [];

  const { graph, more } = useMemo(() => {
    if (!raw) return { graph: undefined, more: false };
    const capped = capGraph(raw, CHART_CAP, anchors);
    if (mode !== "web") return capped;
    // A release's web is filtered by grade here; the core does not take grades for it.
    const g = capped.graph;
    return {
      more: capped.more,
      graph: grades.length === CERTAINTY_ORDER.length ? g : { nodes: g.nodes, edges: g.edges.filter((e) => grades.includes(e.certainty)) },
    };
  }, [raw, mode, anchors.join("|"), grades.join(",")]);

  // What the chart opens with: around a focus its most prominent neighbours, in a release its leads and
  // most prominent files. The list under the chart always holds everything fetched.
  const openCap = mode === "focus" ? OPEN_FOCUS : mode === "web" ? OPEN_WEB : Infinity;
  const linkedCount = graph ? graph.nodes.length - (mode === "focus" ? 1 : 0) : 0;
  const trimmed = !drawAll && linkedCount > openCap;
  const chartGraph = useMemo(
    () => (graph && trimmed ? capGraph(graph, openCap + (mode === "focus" ? 1 : 0), anchors).graph : graph),
    [graph, trimmed, openCap, mode, anchors.join("|")],
  );

  const layoutKey = chartGraph ? `${mode}:${chartGraph.nodes.map((n) => n.id).join(",")}:${chartGraph.edges.length}:${leads.length}:${between}` : "";

  const [lifted, setLifted] = useState<Set<string>>(new Set());
  const [selected, setSelected] = useState<string | null>(null);
  useEffect(() => {
    setLifted(new Set());
    setSelected(null);
  }, [layoutKey]);

  const listModel: Model | undefined = useMemo(
    () => (graph ? buildModel(graph, { anchors, isOpen, lifted }) : undefined),
    [graph, isOpen, lifted, anchors.join("|")],
  );
  const model: Model | undefined = useMemo(
    () => (chartGraph ? buildModel(chartGraph, { anchors, isOpen, lifted, between: mode === "chain" || between, hubs: leads }) : undefined),
    [chartGraph, isOpen, lifted, anchors.join("|"), mode, between, leads],
  );

  const chain = useMemo(() => (mode === "chain" && graph && from ? chainOrder(graph, from) : undefined), [mode, graph, from]);

  const layout: Layout | undefined = useMemo(() => {
    if (!model) return undefined;
    if (mode === "focus" && focus) return layoutFocus(model, focus);
    if (mode === "chain" && chain) return layoutChain(model, chain);
    return leads.length > 0 && !between ? layoutHubs(model, leads) : layoutWeb(model);
  }, [model, mode, focus, chain, leads, between]);

  const lift = (keys: string[]) => setLifted((s) => new Set([...s, ...keys]));

  // ----- Header pieces shared by the modes

  const gradeCell =
    mode === "chain" ? (
      <Cell label="Certainty">
        <ul className="wirekey" aria-label="How certainty is drawn">
          {GRADE_OPTIONS.map((o) => (
            <li key={o.value} title={o.title}>
              {o.sample}
              {o.label}
            </li>
          ))}
        </ul>
      </Cell>
    ) : (
      <Cell label="Certainty">
        <Checks legend="Grades of certainty to show" options={GRADE_OPTIONS} selected={grades} onChange={(v) => setList("grades", v, CERTAINTY_ORDER)} />
        {mode === "focus" ? (
          <label className="tick tick--mentions">
            <input type="checkbox" checked={mentions} onChange={() => update({ mentions: mentions ? null : "1" })} />
            <span className="tick__box" aria-hidden="true" />
            <LineSample mention />
            <span className="tick__label">Plain mentions</span>
          </label>
        ) : null}
      </Cell>
    );

  const findCell = (
    <Cell label="Find">
      <SubjectField label="Make another file the focus" placeholder="Focus on a file" onPick={(c) => refocus(c.id)} />
      {mode === "focus" && focus ? (
        <SubjectField label="Trace a link to another file" placeholder="Trace a link to…" onPick={(c) => trace(focus, c.id)} />
      ) : null}
    </Cell>
  );

  // ----- Ask: nothing chosen yet

  if (mode === "ask") {
    return (
      <AskSheet
        from={card(from)}
        fromId={from && (names.isPending || card(from)) ? from : null}
        fromLoading={Boolean(from) && names.isPending}
        onFocus={refocus}
        onTrace={trace}
        scope={scope}
      />
    );
  }

  // ----- Failure

  const failed = mode === "focus" ? neighbors.error : mode === "web" ? web.error : path.error;
  if (failed) {
    return (
      <FileNotice title={failed.code === "not_found" ? "No file to chart" : "The link chart could not be drawn"}>
        <p>{failed.code === "not_found" ? "Nothing is filed under that id, so it has no links to show." : failed.message}</p>
        <p>
          <Link to="/network" className="link">
            Choose another subject
          </Link>
        </p>
      </FileNotice>
    );
  }

  // ----- Header per mode

  const focusCard = graph?.nodes.find((n) => n.id === focus) ?? card(focus);
  const mediaCard = card(mediaId);
  const fromCard = card(from);
  const toCard = card(to);

  let header: {
    titleLabel: string;
    title: ReactNode;
    subtitle?: ReactNode;
    controlLabel: string;
    control: ReactNode;
    fields: ReactNode;
    key: string;
    years?: { start?: number; end?: number };
  };

  if (mode === "focus") {
    header = {
      key: `net-${focus}`,
      titleLabel: "Focus",
      title: focusCard?.name ?? "Retrieving",
      subtitle: focusCard?.tagline,
      years: { start: focusCard?.eraStart, end: focusCard?.eraEnd },
      controlLabel: "Reach",
      control: (
        <>
          <span className="seg" role="group" aria-label="How far the chart reaches">
            <button type="button" aria-pressed={reach === 1} onClick={() => update({ reach: null })}>
              One step
            </button>
            <button type="button" aria-pressed={reach === 2} onClick={() => update({ reach: "2" })}>
              Two steps
            </button>
          </span>
          <span className="hint">
            {reach === 1 ? "Direct links only." : "Links of links as well."}
            {scope ? " Only files from the world you are inside." : ""}
          </span>
        </>
      ),
      fields: (
        <div className="netform">
          <Cell label="Kinds of link">
            <Checks legend="Kinds of link to show" options={GROUP_OPTIONS} selected={groups} onChange={(v) => setList("links", v, GROUP_IDS)} />
            <label className="tick tick--between" title="Draw the links that run between the other files, not only those that reach the focus.">
              <input type="checkbox" checked={between} onChange={() => update({ between: between ? null : "1" })} />
              <span className="tick__box" aria-hidden="true" />
              <span className="tick__label">Links between these files</span>
            </label>
          </Cell>
          {gradeCell}
          {findCell}
        </div>
      ),
    };
  } else if (mode === "web") {
    header = {
      key: `net-media-${mediaId}`,
      titleLabel: "Release",
      title: mediaCard?.name ?? "One release",
      subtitle: mediaCard?.tagline,
      years: { start: mediaCard?.eraStart, end: mediaCard?.eraEnd },
      controlLabel: "Clearance",
      control: <Clearance media={mediaId ? { id: mediaId, name: mediaCard?.name ?? "" } : undefined} />,
      fields: (
        <div className="netform">
          <Cell label="Files">
            <Checks legend="Kinds of file to show" options={FILE_OPTIONS} selected={fileKinds} onChange={(v) => setList("files", v, FILE_KINDS)} />
            <label className="tick tick--between" title="Draw the links that run between the other files, not only those that reach the leads.">
              <input type="checkbox" checked={between} onChange={() => update({ between: between ? null : "1" })} />
              <span className="tick__box" aria-hidden="true" />
              <span className="tick__label">Links between these files</span>
            </label>
          </Cell>
          {gradeCell}
          {findCell}
        </div>
      ),
    };
  } else {
    const steps = graph ? Math.max(0, graph.nodes.length - 1) : 0;
    header = {
      key: `net-path-${from}-${to}`,
      titleLabel: "Path",
      title: (
        <>
          {fromCard?.name ?? "…"} <span className="nettitle__to">to</span> {toCard?.name ?? "…"}
        </>
      ),
      subtitle: path.data === null ? "No chain of links on record" : graph ? `${steps} ${steps === 1 ? "link" : "links"} apart` : undefined,
      controlLabel: "Links apart",
      control: <span className="cell__value netsteps">{graph ? two(steps) : "--"}</span>,
      fields: (
        <div className="netform netform--path">
          <Cell label="From">
            <SubjectField label="Trace from" value={fromCard ? { id: fromCard.id, name: fromCard.name } : null} onPick={(c) => to && trace(c.id, to)} />
          </Cell>
          <Cell label="To">
            <SubjectField label="Trace to" value={toCard ? { id: toCard.id, name: toCard.name } : null} onPick={(c) => from && trace(from, c.id)} />
          </Cell>
          {gradeCell}
        </div>
      ),
    };
  }

  const loading =
    (mode === "focus" && !focusEmpty && !raw) || (mode === "web" && fileKinds.length > 0 && !raw) || (mode === "chain" && path.isPending);

  const visible = model ? model.nodes.filter((n) => !n.hidden).length : 0;
  const allLinks = (listModel ?? model)?.edges.length ?? 0;
  const classified = (listModel ?? model)?.edges.filter((e) => e.classified) ?? [];
  const chartLabel =
    mode === "focus"
      ? `Link chart around ${focusCard?.name ?? "the focus"}`
      : mode === "web"
        ? `Link chart of ${mediaCard?.name ?? "one release"}`
        : `Chain of links from ${fromCard?.name ?? "one file"} to ${toCard?.name ?? "another"}`;

  return (
    <FileSheet
      fileKey={header.key}
      indexLabel="Chart"
      index={
        model ? (
          <>
            {two(visible)}
            <span className="cell__of">
              {trimmed ? `files drawn of ${graph?.nodes.length ?? 0}` : visible === 1 ? "file" : "files"}, {allLinks}{" "}
              {allLinks === 1 ? "link" : "links"}
              {more ? ", more held back" : ""}
            </span>
          </>
        ) : (
          "--"
        )
      }
      titleLabel={header.titleLabel}
      title={header.title}
      subtitle={header.subtitle}
      controlLabel={header.controlLabel}
      control={header.control}
      years={header.years}
      fields={
        formOpen ? (
          <>
            {header.fields}
            {shortWindow ? (
              <Cell label="Form">
                <button type="button" className="btn btn--cell" aria-expanded="true" onClick={() => setFormOpen(false)}>
                  Fold away
                </button>
              </Cell>
            ) : null}
          </>
        ) : (
          <Cell label="Filters">
            <span className="net-folded">
              <span className="hint">The filter form is folded away to leave room for the chart.</span>
              <button type="button" className="btn btn--cell" aria-expanded="false" onClick={() => setFormOpen(true)}>
                Show the form
              </button>
            </span>
          </Cell>
        )
      }
    >
      {mode === "focus" && focusEmpty ? (
        <Row note={<span className="form-label note__label">Nothing to draw</span>} plainNote>
          <h2>No {groups.length === 0 ? "kind of link" : "grade of certainty"} is ticked</h2>
          <p className="onfile">Tick at least one box in the form above and the chart will be drawn again.</p>
        </Row>
      ) : mode === "web" && fileKinds.length === 0 ? (
        <Row note={<span className="form-label note__label">Nothing to draw</span>} plainNote>
          <h2>No kind of file is ticked</h2>
          <p className="onfile">Tick at least one kind of file in the form above.</p>
        </Row>
      ) : loading ? (
        <div className="chart chart--blank" aria-busy="true">
          <span className="chart__wait form-label">Retrieving links</span>
        </div>
      ) : mode === "chain" && path.data === null ? (
        <NoChain from={fromCard} to={toCard} fromId={from!} toId={to!} />
      ) : model && layout ? (
        <>
          {model.edges.length === 0 && mode === "focus" ? (
            <Row note={<span className="form-label note__label">No links</span>} plainNote>
              <h2>{focusCard?.name ?? "This file"} has no links on record{kinds || certainty ? " of the ticked kinds" : ""}</h2>
              <p className="onfile">
                {kinds || certainty || !mentions
                  ? "Tick more boxes above, or add plain mentions, to look wider."
                  : "No other file names it, and its own file names no one."}{" "}
                {focus ? (
                  <EntryLink id={focus} quiet>
                    Open its file
                  </EntryLink>
                ) : null}
              </p>
            </Row>
          ) : model.nodes.length === 0 ? (
            <Row note={<span className="form-label note__label">No files</span>} plainNote>
              <h2>No files of the ticked kinds appear in this release</h2>
              <p className="onfile">Tick more kinds of file above.</p>
            </Row>
          ) : (
            <LinkChart
              model={model}
              layout={layout}
              layoutKey={layoutKey}
              label={chartLabel}
              focusId={mode === "focus" ? (focus ?? undefined) : undefined}
              labelAll={mode === "chain"}
              selectedId={selected}
              onSelect={setSelected}
              onRefocus={refocus}
              onTraceFrom={traceFrom}
              onLift={lift}
            />
          )}

          {trimmed ? (
            <Row tight note={<span className="form-label note__label">Opened with</span>} plainNote>
              <p className="netnote">
                {mode === "focus"
                  ? `${focusCard?.name ?? "This file"} has ${linkedCount}${more ? " or more" : ""} linked files. The chart opens with the ${OPEN_FOCUS} most prominent; every link is listed below it.`
                  : `This release has ${linkedCount}${more ? " or more" : ""} files on record. The chart opens with its leads and the ${OPEN_WEB} most prominent; every link is listed below it.`}{" "}
                <button type="button" className="btn btn--cell" onClick={() => update({ all: "1" })}>
                  Draw all {Math.min(linkedCount, CHART_CAP)}
                </button>
              </p>
            </Row>
          ) : drawAll && linkedCount > openCap ? (
            <Row tight note={<span className="form-label note__label">Drawn</span>} plainNote>
              <p className="netnote">
                Every file fetched is on the chart.{" "}
                <button type="button" className="btn btn--quiet btn--cell" onClick={() => update({ all: null })}>
                  Draw only the {mode === "focus" ? OPEN_FOCUS : OPEN_WEB} most prominent
                </button>
              </p>
            </Row>
          ) : null}

          {classified.length > 0 || more ? (
            <Row tight note={<span className="form-label note__label">On this chart</span>} plainNote>
              {classified.length > 0 ? (
                <p className="netnote">
                  {classified.length} {classified.length === 1 ? "link is" : "links are"} classified and kept under black bars.{" "}
                  <button
                    type="button"
                    className="btn btn--quiet btn--cell"
                    onClick={() => lift(classified.map((e) => e.key))}
                  >
                    Declassify every link on this chart
                  </button>
                </p>
              ) : null}
              {more ? (
                <p className="netnote">
                  More files are linked than the chart can hold, so only the {CHART_CAP} most prominent are drawn.{" "}
                  {mode === "focus"
                    ? "Untick some kinds of link or grades above to see the rest."
                    : "Untick some kinds of file above to see the rest."}
                  {mode === "focus" && reach === 2 ? (
                    <button type="button" className="btn btn--quiet btn--cell" onClick={() => update({ reach: null })}>
                      Reach one step only
                    </button>
                  ) : null}
                  {mode === "focus" && mentions ? (
                    <button type="button" className="btn btn--quiet btn--cell" onClick={() => update({ mentions: null })}>
                      Leave out plain mentions
                    </button>
                  ) : null}
                </p>
              ) : null}
            </Row>
          ) : null}

          <LinkList model={listModel ?? model} focusId={mode === "focus" ? (focus ?? undefined) : undefined} chain={chain} onLift={lift} />
        </>
      ) : (
        <FileBlankRows />
      )}
    </FileSheet>
  );
}

function FileBlankRows() {
  return (
    <div className="chart chart--blank" aria-busy="true">
      <span className="chart__wait form-label">Retrieving links</span>
    </div>
  );
}

function NoChain({ from, to, fromId, toId }: { from?: EntityCard; to?: EntityCard; fromId: string; toId: string }) {
  const a = from?.name ?? "the first file";
  const b = to?.name ?? "the second file";
  return (
    <Row note={<span className="form-label note__label">No chain</span>} plainNote>
      <h2>
        {fromId === toId ? `${a} is the same file at both ends` : `No chain of recorded links joins ${a} and ${b}`}
      </h2>
      <p className="onfile">
        {fromId === toId
          ? "Choose a different file for one end of the trace."
          : "Their files may still name each other in passing. Open either chart to look from one side."}
      </p>
      <p className="netactions">
        <Link to={`/network?focus=${encodeURIComponent(fromId)}`} className="btn btn--cell">
          Chart {a}
        </Link>
        <Link to={`/network?focus=${encodeURIComponent(toId)}`} className="btn btn--cell">
          Chart {b}
        </Link>
      </p>
    </Row>
  );
}

/** The chart with no subject: ask for one, or for two to trace between. */
function AskSheet({
  from,
  fromId,
  fromLoading,
  onFocus,
  onTrace,
  scope,
}: {
  from?: EntityCard;
  fromId: string | null;
  fromLoading: boolean;
  onFocus: (id: string) => void;
  onTrace: (a: string, b: string) => void;
  scope: string | null;
}) {
  const [a, setA] = useState<{ id: string; name: string } | null>(null);
  const [b, setB] = useState<{ id: string; name: string } | null>(null);
  useEffect(() => {
    if (from) setA({ id: from.id, name: from.name });
  }, [from]);

  const starts = useLore("entity.list", { tierMax: 1, sort: "tier", limit: 10, mediaId: scope ?? undefined });
  const scopeCard = useLore("entity.preview", { ids: scope ? [scope] : [] }, { enabled: scope !== null });
  const tracing = Boolean(fromId);

  if (fromLoading) return <FileBlank label="Link chart" />;

  return (
    <FileSheet
      fileKey={tracing ? `net-trace-${fromId}` : "net-ask"}
      indexLabel="Chart"
      index="--"
      titleLabel="Link chart"
      title={tracing ? `Trace a link from ${from?.name ?? a?.name ?? "one file"}` : "Choose a subject"}
      subtitle={tracing ? "Name the file at the other end." : "Every file on record, and how it connects to the rest."}
      controlLabel="Scope"
      control={
        <>
          <span className="cell__value">{scope ? (scopeCard.data?.[0]?.name ?? "One release") : "Every release"}</span>
          {scope ? (
            <Link to={`/network?media=${encodeURIComponent(scope)}`} className="btn btn--cell">
              Show this world's web
            </Link>
          ) : null}
        </>
      }
    >
      {!tracing ? (
        <Row note={<span className="form-label note__label">Subject</span>}>
          <h2>Whose links do you want to see?</h2>
          <SubjectField label="Subject of the chart" placeholder="A person, place, group or relic" onPick={(c) => onFocus(c.id)} autoFocus large />
        </Row>
      ) : null}

      <Row note={<span className="form-label note__label">Trace</span>}>
        <h2>How do two files connect?</h2>
        <div className="tracer">
          <SubjectField label="Trace from" placeholder="From" value={a} onPick={(c) => setA({ id: c.id, name: c.name })} />
          <span className="tracer__to form-label">to</span>
          <SubjectField
            label="Trace to"
            placeholder="To"
            value={b}
            autoFocus={tracing}
            onPick={(c) => {
              setB({ id: c.id, name: c.name });
              if (a) onTrace(a.id, c.id);
            }}
          />
          <button type="button" className="btn btn--solid" disabled={!a || !b} onClick={() => a && b && onTrace(a.id, b.id)}>
            Trace the link
          </button>
        </div>
        <p className="hint tracer__hint">The shortest chain of recorded links between them, drawn left to right.</p>
      </Row>

      {!tracing && starts.data && starts.data.items.length > 0 ? (
        <Row note={<span className="form-label note__label">Start from</span>} plainNote>
          <ul className="netstarts">
            {starts.data.items.map((c) => (
              <li key={c.id}>
                <Link
                  to={c.type === "media" ? `/network?media=${encodeURIComponent(c.id)}` : `/network?focus=${encodeURIComponent(c.id)}`}
                  className="netstarts__link"
                >
                  <svg width="18" height="18" viewBox="-9 -9 18 18" aria-hidden="true">
                    <PlateMark type={c.type} size={c.type === "media" ? 10 : 13} weight={1.4} />
                  </svg>
                  <span className="netstarts__name">{c.name}</span>
                  <span className="netstarts__kind">{TYPE_LABEL[c.type]}</span>
                </Link>
              </li>
            ))}
          </ul>
        </Row>
      ) : null}
    </FileSheet>
  );
}
