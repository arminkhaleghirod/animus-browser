import {
  forceCollide,
  forceLink,
  forceManyBody,
  forceRadial,
  forceSimulation,
  forceX,
  forceY,
  type SimulationLinkDatum,
  type SimulationNodeDatum,
} from "d3-force";
import type { Model, ModelNode } from "./model";
import { GROUP_ORDER } from "./model";

export const CAPTION_FONT = `500 12.5px "Barlow Semi Condensed", "Arial Narrow", sans-serif`;
export const CAPTION_STRONG_FONT = `600 12.5px "Barlow Semi Condensed", "Arial Narrow", sans-serif`;
export const FOCUS_FONT = `650 17px "Bitter Variable", Bitter, Georgia, serif`;
export const LABEL_FONT = `500 11.5px "Barlow Semi Condensed", "Arial Narrow", sans-serif`;

let ctx: CanvasRenderingContext2D | null | undefined;

/** Width of a string in a canvas font, in pixels. Falls back to an estimate before a canvas exists. */
export function textWidth(text: string, font: string): number {
  if (ctx === undefined) ctx = typeof document !== "undefined" ? document.createElement("canvas").getContext("2d") : null;
  if (!ctx) return text.length * 6.4;
  ctx.font = font;
  return ctx.measureText(text).width;
}

/** Above this many files the chart counts as dense: minor captions and link labels wait for hover. */
export const DENSE_AT = 36;

export interface Placed {
  id: string;
  x: number;
  y: number;
  /** Size of the plate (its mark), in pixels. */
  size: number;
  caption: string;
  captionWidth: number;
  /** Caption drawn at rest. Hidden captions still appear on hover, focus and selection. */
  captionAtRest: boolean;
  focus: boolean;
}

export interface Layout {
  placed: Map<string, Placed>;
  /** Reading order for the keyboard: focus first, then round the rings. */
  order: string[];
  dense: boolean;
}

function plateSize(n: ModelNode, focus: boolean): number {
  if (focus) return 30;
  if (n.hidden) return 14;
  return [0, 21, 18, 15, 13][Math.min(4, Math.max(1, n.card.tier))];
}

function shorten(name: string, max: number): string {
  if (name.length <= max) return name;
  const cut = name.slice(0, max - 1);
  const space = cut.lastIndexOf(" ");
  return `${(space > max * 0.6 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

function caption(n: ModelNode, dense: boolean, focus: boolean): { text: string; width: number } {
  if (n.hidden) return { text: "", width: 0 };
  const text = focus ? shorten(n.card.name, 34) : shorten(n.card.name, dense ? 20 : 28);
  const font = focus ? FOCUS_FONT : n.card.tier <= 2 ? CAPTION_STRONG_FONT : CAPTION_FONT;
  return { text, width: textWidth(text, font) };
}

/** Perimeter of an ellipse with semi-axes a and b (Ramanujan). */
function perimeter(a: number, b: number): number {
  return Math.PI * (3 * (a + b) - Math.sqrt((3 * a + b) * (a + 3 * b)));
}

const ASPECT = 1.55;

/** A stable small number from a string, for files that have no other way to be ordered. */
function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return (h >>> 0) / 4294967295;
}

interface SimNode extends SimulationNodeDatum {
  id: string;
  tx: number;
  ty: number;
  r: number;
}

function collideRadius(p: Placed): number {
  const w = p.captionAtRest ? Math.min(p.captionWidth, 130) : 0;
  return Math.max(p.size / 2 + 7, w * 0.42 + 4, (p.size + 22) / 2);
}

/** The box a plate and its caption take up, as half-sizes around a centre offset below the mark. */
function boxOf(p: Placed): { hw: number; up: number; down: number } {
  const cap = p.captionAtRest ? p.captionWidth / 2 : 0;
  return {
    hw: Math.max(p.size / 2, cap) + 5,
    up: p.size / 2 + 4,
    down: p.size / 2 + (p.captionAtRest ? (p.focus ? 30 : 20) : 4),
  };
}

/**
 * Pull each plate towards its place and push apart any two whose boxes overlap, along the
 * shorter way out. Captions are wide and short, so boxes pack far tighter than circles would.
 */
function settle(nodes: SimNode[], boxes: Map<string, ReturnType<typeof boxOf>>, fixed: string | undefined, ticks: number, pull: number) {
  for (const n of nodes) {
    n.x = n.tx;
    n.y = n.ty;
  }
  for (let t = 0; t < ticks; t++) {
    const heat = 1 - t / ticks;
    for (const n of nodes) {
      if (n.id === fixed) continue;
      n.x! += (n.tx - n.x!) * pull * heat;
      n.y! += (n.ty - n.y!) * pull * heat;
    }
    for (let i = 0; i < nodes.length; i++) {
      const a = nodes[i];
      const ba = boxes.get(a.id)!;
      for (let j = i + 1; j < nodes.length; j++) {
        const b = nodes[j];
        const bb = boxes.get(b.id)!;
        const dx = b.x! - a.x!;
        const ox = ba.hw + bb.hw - Math.abs(dx);
        if (ox <= 0) continue;
        // Vertical extents: each box reaches `up` above and `down` below its centre.
        const dy = b.y! - a.y!;
        const oy = dy >= 0 ? ba.down + bb.up - dy : bb.down + ba.up + dy;
        if (oy <= 0) continue;
        const wa = a.id === fixed ? 0 : b.id === fixed ? 1 : 0.5;
        const wb = 1 - wa;
        if (ox * 0.55 < oy) {
          const s = (dx >= 0 ? 1 : -1) * ox;
          a.x! -= s * wa;
          b.x! += s * wb;
        } else {
          const s = (dy >= 0 ? 1 : -1) * oy;
          a.y! -= s * wa;
          b.y! += s * wb;
        }
      }
    }
  }
}

function base(model: Model, focusId: string | undefined, dense: boolean): Map<string, Placed> {
  const placed = new Map<string, Placed>();
  for (const n of model.nodes) {
    const focus = n.card.id === focusId;
    const c = caption(n, dense, focus);
    const minor = dense && !focus && (n.depth !== undefined ? n.depth >= 2 && n.card.tier >= 3 : n.card.tier >= 4);
    placed.set(n.card.id, {
      id: n.card.id,
      x: 0,
      y: 0,
      size: plateSize(n, focus),
      caption: c.text,
      captionWidth: c.width,
      captionAtRest: !n.hidden && !minor,
      focus,
    });
  }
  return placed;
}

/**
 * The web around one file. The focus sits at the centre; direct links sit on an inner ellipse,
 * grouped by kind of link so family, allies and places each keep to one side; links of links sit
 * on an outer ellipse near the neighbour that reaches them. A short collision pass clears overlaps.
 */
export function layoutFocus(model: Model, focusId: string): Layout {
  const dense = model.nodes.length > DENSE_AT;
  const placed = base(model, focusId, dense);

  const ring1 = model.nodes.filter((n) => n.card.id !== focusId && n.depth === 1);
  const ring2 = model.nodes.filter((n) => n.card.id !== focusId && n.depth !== 1);

  ring1.sort(
    (a, b) =>
      GROUP_ORDER.indexOf(a.group ?? "other") - GROUP_ORDER.indexOf(b.group ?? "other") ||
      a.card.tier - b.card.tier ||
      a.card.name.localeCompare(b.card.name),
  );

  // Inner ellipse: slots for every neighbour plus a gap between kinds of link.
  const groups = [...new Set(ring1.map((n) => n.group))];
  const gap = ring1.length > 4 && groups.length > 1 ? 0.6 : 0;
  const slots = ring1.length + gap * groups.length;
  // Many neighbours sit on two or three staggered rows so their captions clear each other.
  const rows1 = ring1.length > 28 ? 3 : ring1.length > 10 ? 2 : 1;
  const spacing1 = rows1 === 3 ? 34 : rows1 === 2 ? 50 : 78;
  const ry1 = Math.max(ring1.length <= 3 ? 130 : ring1.length <= 16 ? 165 : 125, (slots * spacing1) / perimeter(ASPECT, 1));
  const angle = new Map<string, number>();
  let slot = 0;
  let lastGroup: string | undefined;
  ring1.forEach((n, i) => {
    if (gap && lastGroup !== undefined && n.group !== lastGroup) slot += gap;
    lastGroup = n.group;
    const a = -Math.PI / 2 + (2 * Math.PI * slot) / Math.max(1, slots);
    slot += 1;
    angle.set(n.card.id, a);
    const r = ry1 * (1 + (i % rows1) * (rows1 === 3 ? 0.13 : 0.17));
    const p = placed.get(n.card.id)!;
    p.x = Math.cos(a) * r * ASPECT;
    p.y = Math.sin(a) * r;
  });

  // Outer ellipse: each file wants to sit beyond the neighbour that reaches it.
  const want = new Map<string, number>();
  for (const n of ring2) {
    let best: number | undefined;
    let bestTier = Infinity;
    for (const e of model.edges) {
      const other = e.edge.src === n.card.id ? e.edge.dst : e.edge.dst === n.card.id ? e.edge.src : null;
      if (!other || !angle.has(other)) continue;
      const tier = model.byId.get(other)?.card.tier ?? 9;
      if (tier < bestTier) {
        bestTier = tier;
        best = angle.get(other);
      }
    }
    want.set(n.card.id, best ?? hash(n.card.id) * 2 * Math.PI);
  }
  ring2.sort((a, b) => want.get(a.card.id)! - want.get(b.card.id)! || a.card.name.localeCompare(b.card.name));
  const stagger2 = ring2.length > 12;
  const spacing2 = stagger2 ? 46 : 74;
  const ry2 = Math.max(ry1 * (1 + (rows1 - 1) * (rows1 === 3 ? 0.13 : 0.17)) + 95, (ring2.length * spacing2) / perimeter(ASPECT, 1));
  if (ring2.length) {
    // Evenly spaced, rotated so the files sit as close as they can to where they want to be.
    const step = (2 * Math.PI) / ring2.length;
    let sx = 0;
    let sy = 0;
    ring2.forEach((n, j) => {
      const d = want.get(n.card.id)! - j * step;
      sx += Math.sin(d);
      sy += Math.cos(d);
    });
    const start = Math.atan2(sx, sy);
    ring2.forEach((n, j) => {
      const a = start + j * step;
      const r = stagger2 && j % 2 === 1 ? ry2 * 1.13 : ry2;
      const p = placed.get(n.card.id)!;
      p.x = Math.cos(a) * r * ASPECT;
      p.y = Math.sin(a) * r;
    });
  }

  const sim: SimNode[] = [...placed.values()].map((p) => ({ id: p.id, tx: p.x, ty: p.y, r: collideRadius(p) }));
  const boxes = new Map([...placed.values()].map((p) => [p.id, boxOf(p)]));
  settle(sim, boxes, focusId, 90, 0.12);
  for (const s of sim) {
    const p = placed.get(s.id)!;
    p.x = s.x ?? p.x;
    p.y = s.y ?? p.y;
  }

  return { placed, order: [focusId, ...ring1.map((n) => n.card.id), ...ring2.map((n) => n.card.id)], dense };
}

/**
 * The web of one release: no single centre. Leads gather in the middle, minor files drift outward,
 * linked files pull together. Starts from a fixed spiral so the same release always draws the same way.
 */
/**
 * The web of one release when its leads are known: the leads sit in a short row through the middle,
 * every other file on an ellipse round them, next to the lead it is tied to.
 */
export function layoutHubs(model: Model, hubIds: string[]): Layout {
  const hubs = hubIds.filter((id) => model.byId.has(id));
  if (hubs.length === 0) return layoutWeb(model);
  const dense = model.nodes.length > DENSE_AT;
  const placed = base(model, undefined, dense);

  // Leads on a horizontal line, spaced by their captions.
  const hubSet = new Set(hubs);
  const widths = hubs.map((id) => Math.max(placed.get(id)!.captionWidth, 60) + 26);
  const total = widths.reduce((a, b) => a + b, 0);
  let x = -total / 2;
  const hubX = new Map<string, number>();
  hubs.forEach((id, i) => {
    const p = placed.get(id)!;
    p.x = x + widths[i] / 2;
    p.y = i % 2 === 0 ? -18 : 18;
    hubX.set(id, p.x);
    x += widths[i];
  });

  // Everyone else on an ellipse wide enough to clear the row, near the lead they share most links with.
  const others = model.nodes.filter((n) => !hubSet.has(n.card.id));
  const half = total / 2;
  const want = new Map<string, number>();
  for (const n of others) {
    const tally = new Map<string, number>();
    for (const e of model.edges) {
      if (!e.resting) continue;
      const other = e.edge.src === n.card.id ? e.edge.dst : e.edge.dst === n.card.id ? e.edge.src : null;
      if (other && hubSet.has(other)) tally.set(other, (tally.get(other) ?? 0) + 1);
    }
    const best = [...tally.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
    // A file tied to a lead leans to that lead's side; one tied to none goes to the far ends.
    const lean = best ? (hubX.get(best)! / Math.max(1, half)) * 0.9 : hash(n.card.id) < 0.5 ? -1 : 1;
    const up = hash(`${n.card.id}#`) < 0.5;
    const a = Math.acos(Math.max(-1, Math.min(1, lean)));
    want.set(n.card.id, up ? -a : a);
  }
  others.sort((a, b) => want.get(a.card.id)! - want.get(b.card.id)! || a.card.name.localeCompare(b.card.name));
  const stagger = others.length > 12;
  const spacing = stagger ? 46 : 72;
  const ry = Math.max(135, (others.length * spacing) / perimeter(ASPECT, 1), (half + 60) / ASPECT);
  const step = (2 * Math.PI) / Math.max(1, others.length);
  let sx = 0;
  let sy = 0;
  others.forEach((n, j) => {
    const d = want.get(n.card.id)! - j * step;
    sx += Math.sin(d);
    sy += Math.cos(d);
  });
  const start = Math.atan2(sx, sy);
  others.forEach((n, j) => {
    const a = start + j * step;
    const r = stagger && j % 2 === 1 ? ry * 1.14 : ry;
    const p = placed.get(n.card.id)!;
    p.x = Math.cos(a) * r * ASPECT;
    p.y = Math.sin(a) * r;
  });

  const sim: SimNode[] = [...placed.values()].map((p) => ({ id: p.id, tx: p.x, ty: p.y, r: collideRadius(p) }));
  settle(sim, new Map([...placed.values()].map((p) => [p.id, boxOf(p)])), undefined, 90, 0.12);
  for (const n of sim) {
    const p = placed.get(n.id)!;
    p.x = n.x ?? p.x;
    p.y = n.y ?? p.y;
  }
  return { placed, order: [...hubs, ...others.map((n) => n.card.id)], dense };
}

export function layoutWeb(model: Model): Layout {
  const dense = model.nodes.length > DENSE_AT;
  const placed = base(model, undefined, dense);
  const golden = Math.PI * (3 - Math.sqrt(5));

  type WebNode = SimNode;
  const nodes: WebNode[] = model.nodes.map((n, i) => {
    const p = placed.get(n.card.id)!;
    const r = 46 * Math.sqrt(i + 0.5);
    return { id: n.card.id, tx: 0, ty: 0, r: collideRadius(p), x: Math.cos(i * golden) * r * 1.4, y: Math.sin(i * golden) * r };
  });
  const index = new Map(nodes.map((n) => [n.id, n]));
  const links: SimulationLinkDatum<WebNode>[] = model.edges.filter((e) => e.resting).map((e) => ({ source: index.get(e.edge.src)!, target: index.get(e.edge.dst)! }));
  const tierOf = (id: string) => model.byId.get(id)?.card.tier ?? 4;
  const spread = Math.max(1, Math.sqrt(model.nodes.length / 24));
  // A small web gets long lines, so every label has room to sit on its line.
  const small = model.nodes.length <= 24;

  const sim = forceSimulation<WebNode>(nodes)
    .stop()
    .force("link", forceLink<WebNode, SimulationLinkDatum<WebNode>>(links).distance(small ? 165 : 110).strength(0.3))
    .force("charge", forceManyBody<WebNode>().strength(small ? -520 : -240).distanceMax(600))
    .force("radial", forceRadial<WebNode>((d) => (tierOf(d.id) - 1) * 105 * spread, 0, 0).strength(0.07))
    .force("x", forceX<WebNode>(0).strength(0.03))
    .force("y", forceY<WebNode>(0).strength(0.05))
    .force("collide", forceCollide<WebNode>((d) => d.r * 0.8).strength(0.8).iterations(2));
  for (let i = 0; i < 320; i++) sim.tick();

  // Stretch to the sheet's landscape shape, then clear any caption that still sits on another.
  const after: SimNode[] = nodes.map((n) => ({ id: n.id, tx: (n.x ?? 0) * 1.2, ty: (n.y ?? 0) * 0.8, r: n.r }));
  settle(after, new Map([...placed.values()].map((p) => [p.id, boxOf(p)])), undefined, 70, 0.1);
  for (const n of after) {
    const p = placed.get(n.id)!;
    p.x = n.x ?? n.tx;
    p.y = n.y ?? n.ty;
  }
  const order = [...nodes].sort((a, b) => tierOf(a.id) - tierOf(b.id) || (a.x ?? 0) - (b.x ?? 0)).map((n) => n.id);
  return { placed, order, dense };
}

/** A traced chain, left to right. */
export function layoutChain(model: Model, order: string[]): Layout {
  const placed = base(model, undefined, false);
  const ids = order.filter((id) => placed.has(id));
  let x = 0;
  ids.forEach((id, i) => {
    const p = placed.get(id)!;
    p.captionAtRest = !model.byId.get(id)?.hidden;
    if (i > 0) {
      const prev = placed.get(ids[i - 1])!;
      x += Math.max(210, prev.captionWidth / 2 + p.captionWidth / 2 + 120);
    }
    p.x = x;
    p.y = 0;
  });
  return { placed, order: ids, dense: false };
}

/** The box that holds every plate and caption. */
export function bounds(layout: Layout): { x0: number; y0: number; x1: number; y1: number } {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const p of layout.placed.values()) {
    const half = Math.max(p.size / 2, (p.captionAtRest ? p.captionWidth : 0) / 2);
    x0 = Math.min(x0, p.x - half);
    x1 = Math.max(x1, p.x + half);
    y0 = Math.min(y0, p.y - p.size / 2);
    y1 = Math.max(y1, p.y + p.size / 2 + (p.focus ? 30 : 22));
  }
  if (!Number.isFinite(x0)) return { x0: -100, y0: -100, x1: 100, y1: 100 };
  return { x0, y0, x1, y1 };
}
