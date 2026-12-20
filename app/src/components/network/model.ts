import { useCallback } from "react";
import type { Certainty, EntityCard, EntityType, Graph, GraphEdge } from "../../lib/api-types";
import { RELATION_GROUPS, relationPhrase } from "../../lib/labels";
import { useUser } from "../../state/user";

/** The most files the chart will draw. More than this and the picture stops being readable. */
export const CHART_CAP = 80;

export const CERTAINTY_ORDER: Certainty[] = ["canon", "inferred", "theory", "disputed", "non-canon"];

/** Kinds of link that read the same both ways: no arrowhead. */
const SYMMETRIC = new Set([
  "sibling-of",
  "spouse-of",
  "partner-of",
  "relative-of",
  "ally-of",
  "friend-of",
  "rival-of",
  "enemy-of",
  "mention",
]);

const GROUP_OF = new Map<string, string>();
for (const g of RELATION_GROUPS) for (const k of g.kinds) GROUP_OF.set(k, g.id);

/** Relation group id for a kind; "mentions" for untyped links, "other" for kinds the labels do not know. */
export function groupOf(kind: string): string {
  if (kind === "mention") return "mentions";
  return GROUP_OF.get(kind) ?? "other";
}

export function groupLabel(id: string): string {
  if (id === "mentions") return "Plain mentions";
  if (id === "other") return "Other links";
  return RELATION_GROUPS.find((g) => g.id === id)?.label ?? id;
}

export const GROUP_ORDER = [...RELATION_GROUPS.map((g) => g.id), "other", "mentions"];

/** What a line says, read from its source to its target: "father", "member of", "mentions". */
export function edgePhrase(e: GraphEdge): string {
  if (e.kind === "mention") return "mentions";
  return e.label ?? relationPhrase(e.kind, "out").toLowerCase();
}

/**
 * Mirrors useSpoilerOpen for many releases at once: true when a spoiler from this release may be shown.
 * The graph carries a different release on every edge, so one hook per edge is not possible.
 */
export function useSpoilerCheck(): (mediaId: string | undefined) => boolean {
  const mode = useUser((s) => s.spoilerMode);
  const unlocked = useUser((s) => s.unlockedMedia);
  return useCallback(
    (mediaId: string | undefined) => mode === "full" || (mediaId !== undefined && unlocked.includes(mediaId)),
    [mode, unlocked],
  );
}

export interface ModelEdge {
  key: string;
  edge: GraphEdge;
  /** Drawn with a black bar instead of its label, in gated clearance. */
  classified: boolean;
  group: string;
  symmetric: boolean;
  /**
   * Drawn while nothing is selected. Around a focus that means the links that reach outward from it;
   * the links between its neighbours wait until one of them is selected or hovered.
   */
  resting: boolean;
}

export interface ModelNode {
  card: EntityCard;
  /** Steps from the focus; 0 for the focus. Undefined when there is no focus. */
  depth?: number;
  /** Reached only through classified links: drawn as a blank plate with no name. */
  hidden: boolean;
  /** For a direct neighbour of the focus: the kind of link that ties it to the focus. */
  group?: string;
}

export interface Model {
  nodes: ModelNode[];
  byId: Map<string, ModelNode>;
  edges: ModelEdge[];
  classifiedCount: number;
  /** Ids that are never hidden: the focus, or both ends of a traced chain. */
  anchors: string[];
}

/** A key that stays the same when the graph is trimmed, so a lifted bar stays lifted on the chart and in the list. */
export function edgeKey(e: GraphEdge, nth: number): string {
  return `${e.src}|${e.kind}|${e.dst}|${e.label ?? ""}|${nth}`;
}

/** Turn a graph from the core into what the chart and the list draw, after clearance is applied. */
export function buildModel(
  graph: Graph,
  opts: {
    anchors: string[];
    isOpen: (mediaId: string | undefined) => boolean;
    lifted: Set<string>;
    /** Draw the links between the focus's neighbours (or between a web's files) at rest too. */
    between?: boolean;
    /** With no focus: the files whose links rest on the chart, such as a release's leads. */
    hubs?: string[];
  },
): Model {
  const { anchors, isOpen, lifted, between = true, hubs } = opts;
  const present = new Set(graph.nodes.map((n) => n.id));
  const seenKeys = new Map<string, number>();

  const edges: ModelEdge[] = graph.edges
    .filter((e) => present.has(e.src) && present.has(e.dst) && e.src !== e.dst)
    .map((edge) => {
      const base = edgeKey(edge, 0);
      const nth = seenKeys.get(base) ?? 0;
      seenKeys.set(base, nth + 1);
      const key = edgeKey(edge, nth);
      return {
        key,
        edge,
        classified: edge.spoiler !== "none" && !isOpen(edge.spoilerMediaId) && !lifted.has(key),
        group: groupOf(edge.kind),
        symmetric: SYMMETRIC.has(edge.kind),
        resting: true,
      };
    });

  // Steps from the focus, over every drawn link.
  const focus = anchors.length === 1 ? anchors[0] : undefined;
  const depth = new Map<string, number>();
  const groupFor = new Map<string, string>();
  if (focus) {
    const adj = new Map<string, ModelEdge[]>();
    for (const e of edges) {
      (adj.get(e.edge.src) ?? adj.set(e.edge.src, []).get(e.edge.src)!).push(e);
      (adj.get(e.edge.dst) ?? adj.set(e.edge.dst, []).get(e.edge.dst)!).push(e);
    }
    depth.set(focus, 0);
    let frontier = [focus];
    while (frontier.length) {
      const next: string[] = [];
      for (const id of frontier) {
        for (const e of adj.get(id) ?? []) {
          const other = e.edge.src === id ? e.edge.dst : e.edge.src;
          if (!depth.has(other)) {
            depth.set(other, depth.get(id)! + 1);
            next.push(other);
          }
        }
      }
      frontier = next;
    }
    // The group of a direct neighbour: its most specific link to the focus (typed before mentions).
    for (const e of edges) {
      const other = e.edge.src === focus ? e.edge.dst : e.edge.dst === focus ? e.edge.src : null;
      if (!other) continue;
      const prev = groupFor.get(other);
      if (!prev || GROUP_ORDER.indexOf(e.group) < GROUP_ORDER.indexOf(prev)) groupFor.set(other, e.group);
    }
  }

  // Around a focus, only links that step outward (focus to neighbour, neighbour to the next ring) rest on the chart.
  if (focus && !between) {
    for (const e of edges) {
      const a = depth.get(e.edge.src) ?? 2;
      const b = depth.get(e.edge.dst) ?? 2;
      e.resting = e.edge.src === focus || e.edge.dst === focus || Math.abs(a - b) === 1;
    }
  } else if (!focus && !between && hubs && hubs.length > 0) {
    for (const e of edges) e.resting = hubs.includes(e.edge.src) || hubs.includes(e.edge.dst);
  }

  // A file is hidden when every resting link that reaches it is classified.
  const seenOpen = new Set<string>();
  const touched = new Set<string>();
  for (const e of edges) {
    if (!e.resting) continue;
    touched.add(e.edge.src);
    touched.add(e.edge.dst);
    if (!e.classified) {
      seenOpen.add(e.edge.src);
      seenOpen.add(e.edge.dst);
    }
  }

  const nodes: ModelNode[] = graph.nodes.map((card) => ({
    card,
    depth: focus ? (depth.get(card.id) ?? 2) : undefined,
    hidden: !anchors.includes(card.id) && touched.has(card.id) && !seenOpen.has(card.id),
    group: groupFor.get(card.id),
  }));

  return {
    nodes,
    byId: new Map(nodes.map((n) => [n.card.id, n])),
    edges,
    classifiedCount: edges.filter((e) => e.classified).length,
    anchors,
  };
}

/** Trim a graph to the chart's cap. Nodes arrive most prominent first; anchors are always kept. */
export function capGraph(graph: Graph, cap: number, keep: string[]): { graph: Graph; more: boolean } {
  if (graph.nodes.length <= cap) return { graph, more: false };
  const kept = new Set(keep.filter((id) => graph.nodes.some((n) => n.id === id)));
  for (const n of graph.nodes) {
    if (kept.size >= cap) break;
    kept.add(n.id);
  }
  return {
    graph: {
      nodes: graph.nodes.filter((n) => kept.has(n.id)),
      edges: graph.edges.filter((e) => kept.has(e.src) && kept.has(e.dst)),
    },
    more: true,
  };
}

/** The ids of a traced chain in order, walking the edges from `from`. */
export function chainOrder(graph: Graph, from: string): string[] {
  const order = [from];
  const used = new Set<number>();
  let at = from;
  for (;;) {
    const i = graph.edges.findIndex((e, j) => !used.has(j) && (e.src === at || e.dst === at));
    if (i === -1) break;
    used.add(i);
    const e = graph.edges[i];
    const next = e.src === at ? e.dst : e.src;
    if (order.includes(next)) continue;
    order.push(next);
    at = next;
  }
  // Anything the walk missed keeps the core's order.
  for (const n of graph.nodes) if (!order.includes(n.id)) order.push(n.id);
  return order;
}

export const FILE_KINDS: EntityType[] = ["character", "location", "faction", "artifact", "event", "concept", "thread", "theory"];
