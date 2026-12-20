import type { ReactNode } from "react";
import { relationPhrase } from "../../lib/labels";
import { EntryLink } from "../EntryLink";
import { Row } from "../FileSheet";
import { Stamp } from "../Stamp";
import { edgePhrase, GROUP_ORDER, groupLabel, type Model, type ModelEdge } from "./model";

function name(model: Model, id: string): ReactNode {
  const n = model.byId.get(id);
  return (
    <EntryLink id={id} quiet>
      {n?.card.name ?? id}
    </EntryLink>
  );
}

/** One classified link: a bar the reader can lift, here and on the chart at once. */
function Bar({ e, onLift, children }: { e: ModelEdge; onLift: (keys: string[]) => void; children: ReactNode }) {
  return (
    <button
      type="button"
      className="redact netlist__bar"
      onClick={() => onLift([e.key])}
      aria-label="Classified link. Press to declassify it."
      title="Classified. Click to declassify."
    >
      <span aria-hidden="true" className="redact__text">
        {children}
      </span>
    </button>
  );
}

function Grade({ e }: { e: ModelEdge }) {
  if (e.edge.kind === "mention") return <span className="netlist__grade">Mention</span>;
  return <Stamp certainty={e.edge.certainty} />;
}

/** A link read from the focus: "Child of  Mathis Ashgrove  (father)". */
function FocusLine({ model, e, focusId, onLift }: { model: Model; e: ModelEdge; focusId: string; onLift: (k: string[]) => void }) {
  const out = e.edge.src === focusId;
  const other = out ? e.edge.dst : e.edge.src;
  const phrase = e.edge.kind === "mention" ? (out ? "Mentions" : "Mentioned by") : relationPhrase(e.edge.kind, out ? "out" : "in");
  const note = out && e.edge.label && e.edge.label.toLowerCase() !== phrase.toLowerCase() ? e.edge.label : undefined;
  const body = (
    <>
      <span className="netlist__phrase">{phrase}</span>
      <span className="netlist__name">
        {name(model, other)}
        {note ? <span className="netlist__note"> ({note})</span> : null}
      </span>
    </>
  );
  return (
    <li className="netlist__line">
      {e.classified ? (
        <Bar e={e} onLift={onLift}>
          {phrase} {model.byId.get(other)?.card.name}
        </Bar>
      ) : (
        body
      )}
      <span className="netlist__stamp">{e.classified ? null : <Grade e={e} />}</span>
    </li>
  );
}

/** A link between two files, as a sentence: "Brenna Ashgrove  member of  Brotherhood of Ash". */
function SentenceLine({ model, e, onLift, step }: { model: Model; e: ModelEdge; onLift: (k: string[]) => void; step?: number }) {
  const phrase = edgePhrase(e.edge);
  return (
    <li className={step !== undefined ? "netlist__line netlist__line--step" : "netlist__line netlist__line--sentence"}>
      {step !== undefined ? <span className="netlist__step">{String(step).padStart(2, "0")}</span> : null}
      {e.classified ? (
        <Bar e={e} onLift={onLift}>
          {model.byId.get(e.edge.src)?.card.name} {phrase} {model.byId.get(e.edge.dst)?.card.name}
        </Bar>
      ) : (
        <span className="netlist__sentence">
          {name(model, e.edge.src)} <span className="netlist__verb">{phrase}</span> {name(model, e.edge.dst)}
        </span>
      )}
      <span className="netlist__stamp">{e.classified ? null : <Grade e={e} />}</span>
    </li>
  );
}

function byGroup(edges: ModelEdge[]): [string, ModelEdge[]][] {
  const map = new Map<string, ModelEdge[]>();
  for (const e of edges) (map.get(e.group) ?? map.set(e.group, []).get(e.group)!).push(e);
  return [...map.entries()].sort((a, b) => GROUP_ORDER.indexOf(a[0]) - GROUP_ORDER.indexOf(b[0]));
}

/** The chart's links as plain lines, so everything on the chart can be read without the picture. */
export function LinkList({
  model,
  focusId,
  chain,
  onLift,
}: {
  model: Model;
  focusId?: string;
  /** Ordered ids of a traced chain. */
  chain?: string[];
  onLift: (keys: string[]) => void;
}) {
  if (model.edges.length === 0) return null;

  if (chain) {
    const steps: ModelEdge[] = [];
    for (let i = 0; i < chain.length - 1; i++) {
      const e = model.edges.find(
        (x) => (x.edge.src === chain[i] && x.edge.dst === chain[i + 1]) || (x.edge.dst === chain[i] && x.edge.src === chain[i + 1]),
      );
      if (e) steps.push(e);
    }
    return (
      <Row note={<span className="form-label note__label">The chain</span>} plainNote>
        <ol className="netlist">
          {steps.map((e, i) => (
            <SentenceLine key={e.key} model={model} e={e} onLift={onLift} step={i + 1} />
          ))}
        </ol>
      </Row>
    );
  }

  if (focusId) {
    const own = model.edges.filter((e) => e.edge.src === focusId || e.edge.dst === focusId);
    const rest = model.edges.filter((e) => e.edge.src !== focusId && e.edge.dst !== focusId);
    return (
      <>
        {byGroup(own).map(([group, edges]) => (
          <Row key={group} tight note={<span className="form-label note__label">{groupLabel(group)}</span>} plainNote>
            <ul className="netlist">
              {edges.map((e) => (
                <FocusLine key={e.key} model={model} e={e} focusId={focusId} onLift={onLift} />
              ))}
            </ul>
          </Row>
        ))}
        {rest.length > 0 ? (
          <Row tight note={<span className="form-label note__label">Further out</span>} plainNote>
            <details className="netlist__more">
              <summary>
                {rest.length} {rest.length === 1 ? "link" : "links"} between the other files on the chart
              </summary>
              <ul className="netlist">
                {rest.map((e) => (
                  <SentenceLine key={e.key} model={model} e={e} onLift={onLift} />
                ))}
              </ul>
            </details>
          </Row>
        ) : null}
      </>
    );
  }

  return (
    <>
      {byGroup(model.edges).map(([group, edges]) => (
        <Row key={group} tight note={<span className="form-label note__label">{groupLabel(group)}</span>} plainNote>
          <ul className="netlist">
            {edges.map((e) => (
              <SentenceLine key={e.key} model={model} e={e} onLift={onLift} />
            ))}
          </ul>
        </Row>
      ))}
    </>
  );
}
