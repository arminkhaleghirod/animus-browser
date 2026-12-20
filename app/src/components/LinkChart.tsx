import { Crosshair, Maximize, Minus, Plus, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { Link } from "react-router";
import type { EntityType } from "../lib/api-types";
import { TYPE_LABEL, TYPE_ORDER } from "../lib/labels";
import { formatSpan } from "../lib/prose";
import { pathFor } from "./EntryLink";
import { bounds, LABEL_FONT, textWidth, type Layout, type Placed } from "./network/layout";
import { CERTAINTY_ORDER, edgePhrase, type Model, type ModelEdge } from "./network/model";
import { PlateMark } from "./network/PlateMark";
import { Stamp } from "./Stamp";

/** Below this many links every line carries its label; above it, labels wait for hover or selection. */
const LABEL_ALL_UNDER = 24;
/** Above this many files no line carries wording at rest; only the selected or hovered file's links do. */
const WORDS_AT_REST_UNDER = 30;
/** How far from the far plate's edge a classified link's bar sits. */
const BAR_OFFSET = 26;
/** The focus's own links stay labelled at rest while it has no more than this many. */
const FOCUS_LABELS_UNDER = 14;
const K_MIN = 0.3;
/** The smallest scale a fit will choose: 12.5px captions stay at about 7.5px. */
const FIT_FLOOR = 0.6;
const K_MAX = 2.6;

interface View {
  x: number;
  y: number;
  k: number;
}

interface LinkChartProps {
  model: Model;
  layout: Layout;
  /** Changes when the chart shows a different set of files; the view is refitted then. */
  layoutKey: string;
  /** Accessible name of the chart. */
  label: string;
  focusId?: string;
  /** Every line labelled whatever the density (a traced chain). */
  labelAll?: boolean;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  onRefocus: (id: string) => void;
  onTraceFrom: (id: string) => void;
  onLift: (keys: string[]) => void;
}

interface Geom {
  d: string;
  lx: number;
  ly: number;
  /** Arrowhead at the target end: tip and direction. */
  ax: number;
  ay: number;
  ux: number;
  uy: number;
  /** Each end of the drawn line and the direction it leaves in, for marks that sit near one end. */
  start: { x: number; y: number; ux: number; uy: number };
  end: { x: number; y: number; ux: number; uy: number };
}

function unit(x: number, y: number): [number, number] {
  const l = Math.hypot(x, y) || 1;
  return [x / l, y / l];
}

function geometry(a: Placed, b: Placed, offset: number, flip: boolean): Geom {
  const [nx0, ny0] = unit(-(b.y - a.y), b.x - a.x);
  // Offsets are measured on the pair's sorted direction, so two lines between the same files never swap sides.
  const nx = flip ? -nx0 : nx0;
  const ny = flip ? -ny0 : ny0;
  const mx = (a.x + b.x) / 2;
  const my = (a.y + b.y) / 2;
  const cx = mx + nx * offset * 2;
  const cy = my + ny * offset * 2;
  const ra = a.size / 2 + (a.focus ? 9 : 4);
  const rb = b.size / 2 + (b.focus ? 9 : 5);
  const [sx, sy] = unit(cx - a.x, cy - a.y);
  const [tx, ty] = unit(cx - b.x, cy - b.y);
  const s = { x: a.x + sx * ra, y: a.y + sy * ra };
  const t = { x: b.x + tx * rb, y: b.y + ty * rb };
  const curved = offset !== 0;
  const d = curved
    ? `M${s.x.toFixed(1)},${s.y.toFixed(1)} Q${cx.toFixed(1)},${cy.toFixed(1)} ${t.x.toFixed(1)},${t.y.toFixed(1)}`
    : `M${s.x.toFixed(1)},${s.y.toFixed(1)} L${t.x.toFixed(1)},${t.y.toFixed(1)}`;
  const lx = curved ? 0.25 * s.x + 0.5 * cx + 0.25 * t.x : (s.x + t.x) / 2;
  const ly = curved ? 0.25 * s.y + 0.5 * cy + 0.25 * t.y : (s.y + t.y) / 2;
  const [ux, uy] = unit(-tx, -ty);
  return { d, lx, ly, ax: t.x, ay: t.y, ux, uy, start: { ...s, ux: sx, uy: sy }, end: { ...t, ux: tx, uy: ty } };
}

function lineClass(e: ModelEdge): string {
  if (e.edge.kind === "mention") return "wire wire--mention";
  return `wire wire--${e.edge.certainty}`;
}

/** An investigator's link chart: files as small plates, links as ruled lines with their meaning written on them. */
export function LinkChart(props: LinkChartProps) {
  const { model, layout, layoutKey, focusId, selectedId, onSelect, onRefocus, onTraceFrom, onLift } = props;
  const frame = useRef<HTMLDivElement>(null);
  const svg = useRef<SVGSVGElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [view, setView] = useState<View>({ x: 0, y: 0, k: 1 });
  const [glide, setGlide] = useState(false);
  const [hoverId, setHoverId] = useState<string | null>(null);
  const [keyId, setKeyId] = useState<string | null>(null);
  const drag = useRef<{ px: number; py: number; x: number; y: number; moved: boolean } | null>(null);
  // Fingers on the chart, by pointer id, and the spread of the last two-finger pinch.
  const fingers = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef<number | null>(null);

  // The frame's size, kept current.
  useEffect(() => {
    const el = frame.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => {
      const r = entry.contentRect;
      setSize((s) => (Math.abs(s.w - r.width) < 1 && Math.abs(s.h - r.height) < 1 ? s : { w: r.width, h: r.height }));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const fitView = useCallback((floor: number): View => {
    const b = bounds(layout);
    const pad = 44;
    const bw = Math.max(1, b.x1 - b.x0);
    const bh = Math.max(1, b.y1 - b.y0);
    // Never fit so small that captions stop being legible; past that the reader pans or zooms out.
    const k = Math.max(floor, Math.min(1.2, (size.w - pad * 2) / bw, (size.h - pad * 2) / bh));
    return { k, x: size.w / 2 - ((b.x0 + b.x1) / 2) * k, y: size.h / 2 - ((b.y0 + b.y1) / 2) * k };
  }, [layout, size.w, size.h]);

  // A new set of files is fitted to the frame once, then the chart holds still.
  useEffect(() => {
    if (size.w === 0) return;
    setGlide(false);
    setView(fitView(FIT_FLOOR));
  }, [layoutKey, size.w, size.h]);

  const zoomAt = useCallback((factor: number, cx: number, cy: number) => {
    setView((v) => {
      const k = Math.min(K_MAX, Math.max(K_MIN, v.k * factor));
      const f = k / v.k;
      return { k, x: cx - (cx - v.x) * f, y: cy - (cy - v.y) * f };
    });
  }, []);

  // Wheel zoom around the pointer. Registered by hand: React's wheel listener is passive.
  useEffect(() => {
    const el = svg.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      setGlide(false);
      zoomAt(Math.exp(-e.deltaY * 0.0015), e.clientX - r.left, e.clientY - r.top);
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [zoomAt, size.w]);

  const spread = () => {
    const [a, b] = [...fingers.current.values()];
    return { d: Math.hypot(a.x - b.x, a.y - b.y), cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2 };
  };

  const onPointerDown = (e: PointerEvent<SVGSVGElement>) => {
    if (e.button !== 0) return;
    if (e.pointerType === "touch") {
      fingers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      // A second finger turns the drag into a pinch, which zooms and is never a tap.
      if (fingers.current.size === 2) {
        pinch.current = spread().d;
        drag.current = null;
        return;
      }
    }
    if ((e.target as Element).closest("[data-hit]")) return;
    drag.current = { px: e.clientX, py: e.clientY, x: view.x, y: view.y, moved: false };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e: PointerEvent<SVGSVGElement>) => {
    if (fingers.current.has(e.pointerId)) fingers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pinch.current !== null && fingers.current.size === 2) {
      const now = spread();
      const r = e.currentTarget.getBoundingClientRect();
      if (pinch.current > 0 && now.d > 0) {
        setGlide(false);
        zoomAt(now.d / pinch.current, now.cx - r.left, now.cy - r.top);
      }
      pinch.current = now.d;
      return;
    }
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.px;
    const dy = e.clientY - d.py;
    if (!d.moved && Math.hypot(dx, dy) < 3) return;
    if (!d.moved) setGlide(false);
    d.moved = true;
    setView((v) => ({ ...v, x: d.x + dx, y: d.y + dy }));
  };
  const liftFinger = (e: PointerEvent<SVGSVGElement>) => {
    fingers.current.delete(e.pointerId);
    if (fingers.current.size < 2) pinch.current = null;
  };
  const onPointerUp = (e: PointerEvent<SVGSVGElement>) => {
    liftFinger(e);
    const d = drag.current;
    drag.current = null;
    if (d && !d.moved) {
      onSelect(null);
      const el = document.activeElement;
      if (el instanceof SVGElement && el.closest("[data-node]")) el.blur();
    }
  };

  const step = (fn: (v: View) => View) => {
    setGlide(true);
    setView(fn);
  };
  const zoomBy = (factor: number) => {
    setGlide(true);
    zoomAt(factor, size.w / 2, size.h / 2);
  };
  const fit = () => step(() => fitView(K_MIN));
  const reset = () =>
    step(() => {
      const target = (focusId && layout.placed.get(focusId)) || layout.placed.get(layout.order[0]);
      return { k: 1, x: size.w / 2 - (target?.x ?? 0), y: size.h / 2 - (target?.y ?? 0) };
    });

  const onFrameKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget && !(e.target as Element).closest?.("[data-node]")) return;
    const pan = 60;
    if (e.key === "+" || e.key === "=") zoomBy(1.25);
    else if (e.key === "-" || e.key === "_") zoomBy(0.8);
    else if (e.key === "0") fit();
    else if (e.key === "ArrowLeft") step((v) => ({ ...v, x: v.x + pan }));
    else if (e.key === "ArrowRight") step((v) => ({ ...v, x: v.x - pan }));
    else if (e.key === "ArrowUp") step((v) => ({ ...v, y: v.y + pan }));
    else if (e.key === "ArrowDown") step((v) => ({ ...v, y: v.y - pan }));
    else return;
    e.preventDefault();
  };

  // ----- Lines

  const active = hoverId ?? keyId ?? selectedId;
  const neighbours = useMemo(() => {
    if (!active) return null;
    const set = new Set([active]);
    for (const e of model.edges) {
      if (e.edge.src === active) set.add(e.edge.dst);
      if (e.edge.dst === active) set.add(e.edge.src);
    }
    return set;
  }, [active, model.edges]);

  const geoms = useMemo(() => {
    const byPair = new Map<string, ModelEdge[]>();
    for (const e of model.edges) {
      const k = e.edge.src < e.edge.dst ? `${e.edge.src}|${e.edge.dst}` : `${e.edge.dst}|${e.edge.src}`;
      (byPair.get(k) ?? byPair.set(k, []).get(k)!).push(e);
    }
    const out = new Map<string, Geom>();
    for (const list of byPair.values()) {
      list.forEach((e, i) => {
        const a = layout.placed.get(e.edge.src);
        const b = layout.placed.get(e.edge.dst);
        if (!a || !b) return;
        const offset = (i - (list.length - 1) / 2) * 16;
        out.set(e.key, geometry(a, b, offset, e.edge.src > e.edge.dst));
      });
    }
    return out;
  }, [model.edges, layout]);

  // Resting links are always drawn; the selected or hovered file adds its own links to the others.
  const drawn = useMemo(
    () => model.edges.filter((e) => e.resting || (active !== null && (e.edge.src === active || e.edge.dst === active))),
    [model.edges, active],
  );

  // Several links between the same two files rest as one line; they fan out when either file is selected or hovered.
  const lines = useMemo(() => {
    const byPair = new Map<string, ModelEdge[]>();
    for (const e of drawn) {
      const k = e.edge.src < e.edge.dst ? `${e.edge.src}|${e.edge.dst}` : `${e.edge.dst}|${e.edge.src}`;
      (byPair.get(k) ?? byPair.set(k, []).get(k)!).push(e);
    }
    const out: { e: ModelEdge; g: Geom; count: number }[] = [];
    for (const list of byPair.values()) {
      const ends = [list[0].edge.src, list[0].edge.dst];
      if (list.length === 1 || (active !== null && ends.includes(active))) {
        for (const e of list) {
          const g = geoms.get(e.key);
          if (g) out.push({ e, g, count: 1 });
        }
        continue;
      }
      const best = [...list].sort(
        (x, y) => Number(x.classified) - Number(y.classified) || CERTAINTY_ORDER.indexOf(x.edge.certainty) - CERTAINTY_ORDER.indexOf(y.edge.certainty),
      )[0];
      const a = layout.placed.get(best.edge.src);
      const b = layout.placed.get(best.edge.dst);
      if (a && b) out.push({ e: best, g: geometry(a, b, 0, false), count: list.length });
    }
    return out;
  }, [drawn, geoms, active, layout]);

  const focusDegree = focusId ? drawn.filter((e) => e.edge.src === focusId || e.edge.dst === focusId).length : 0;
  const wordsAtRest = props.labelAll || model.nodes.length <= WORDS_AT_REST_UNDER;
  const labelAll = props.labelAll || drawn.length <= LABEL_ALL_UNDER;

  /** The end of a line away from the focus (or its target, with no focus): where a classified bar sits. */
  const farEnd = useCallback((e: ModelEdge) => (focusId && e.edge.dst === focusId ? e.edge.src : e.edge.dst), [focusId]);

  const labels = useMemo(() => {
    const touches = (e: ModelEdge, id: string) => e.edge.src === id || e.edge.dst === id;
    const wanted = lines.filter(({ e }) => {
      // A hidden far file is already a black plate; a second bar beside it says nothing more.
      if (e.classified) return !model.byId.get(farEnd(e))?.hidden;
      if (active) return touches(e, active);
      if (!wordsAtRest || e.edge.kind === "mention") return false;
      if (labelAll) return true;
      return Boolean(focusId && focusDegree <= FOCUS_LABELS_UNDER && touches(e, focusId));
    });
    // Place labels greedily, most telling first; a label that would sit on another waits for hover.
    const rank = (e: ModelEdge) =>
      (e.classified ? 0 : 2) + (focusId && touches(e, focusId) ? 0 : 1) + (e.edge.certainty === "canon" ? 0 : 0.5);
    wanted.sort((a, b) => rank(a.e) - rank(b.e));
    // Plates and their captions are already on the sheet; a label never covers one.
    const boxes: { x0: number; y0: number; x1: number; y1: number }[] = [...layout.placed.values()].map((p) => {
      const half = Math.max(p.size / 2, p.captionAtRest ? p.captionWidth / 2 : 0);
      return { x0: p.x - half, x1: p.x + half, y0: p.y - p.size / 2, y1: p.y + p.size / 2 + (p.captionAtRest ? (p.focus ? 26 : 17) : 0) };
    });
    const out: { e: ModelEdge; text: string; w: number; x: number; y: number }[] = [];
    for (const { e, g, count } of wanted) {
      const text = count > 1 ? `${edgePhrase(e.edge)} +${count - 1}` : edgePhrase(e.edge);
      const w = e.classified ? 26 : textWidth(text, LABEL_FONT) + 8;
      let x = g.lx;
      let y = g.ly;
      if (e.classified) {
        const end = farEnd(e) === e.edge.dst ? g.end : g.start;
        x = end.x + end.ux * BAR_OFFSET;
        y = end.y + end.uy * BAR_OFFSET;
      }
      const box = { x0: x - w / 2, y0: y - 8, x1: x + w / 2, y1: y + 8 };
      if (!active && !e.classified && boxes.some((o) => o.x0 < box.x1 && box.x0 < o.x1 && o.y0 < box.y1 && box.y0 < o.y1)) continue;
      boxes.push(box);
      out.push({ e, text, w, x, y });
    }
    return out;
  }, [lines, model.byId, active, wordsAtRest, labelAll, focusId, focusDegree, layout, farEnd]);

  // ----- Plates

  const types = useMemo(() => {
    const present = new Set<EntityType>(model.nodes.filter((n) => !n.hidden).map((n) => n.card.type));
    return TYPE_ORDER.filter((t) => present.has(t));
  }, [model.nodes]);

  const selected = selectedId ? model.byId.get(selectedId) : undefined;

  const liftFor = (id: string) =>
    onLift(model.edges.filter((e) => e.classified && (e.edge.src === id || e.edge.dst === id)).map((e) => e.key));

  const nodeKey = (id: string, hidden: boolean) => (e: KeyboardEvent<SVGGElement>) => {
    if (e.key === "Enter") {
      e.preventDefault();
      if (hidden) liftFor(id);
      else if (id !== focusId) onRefocus(id);
      else onSelect(id);
    } else if (e.key === " ") {
      e.preventDefault();
      if (!hidden) onSelect(selectedId === id ? null : id);
    } else if (e.key === "Escape") {
      onSelect(null);
    }
  };

  const describe = (id: string): string => {
    const n = model.byId.get(id);
    if (!n) return id;
    if (n.hidden) return "Classified file. Press Enter to declassify the links that reach it.";
    const parts = [n.card.name, TYPE_LABEL[n.card.type]];
    if (id === focusId) parts.push("Focus of the chart");
    const links = model.edges.filter((e) => e.edge.src === id || e.edge.dst === id).length;
    parts.push(`${links} ${links === 1 ? "link" : "links"} on the chart`);
    if (id !== focusId) parts.push("Press Enter to make it the focus");
    return parts.join(". ");
  };

  const ready = size.w > 0;

  return (
    <div
      className={selected && !selected.hidden ? "chart has-tab" : "chart"}
      ref={frame}
      onKeyDown={onFrameKey}
      tabIndex={-1}
    >
      {ready ? (
        <svg
          ref={svg}
          className="chart__svg"
          width={size.w}
          height={size.h}
          role="group"
          aria-label={props.label}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={(e) => {
            liftFinger(e);
            drag.current = null;
          }}
        >
          <g
            className={glide ? "chart__world is-gliding" : "chart__world"}
            style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.k})` }}
          >
            <g className="chart__links" aria-hidden="true">
              {lines.map(({ e, g, count }) => {
                const lit = !neighbours || (neighbours.has(e.edge.src) && neighbours.has(e.edge.dst) && (e.edge.src === active || e.edge.dst === active));
                const cls = `${lineClass(e)}${lit ? "" : " is-dim"}${active && lit ? " is-lit" : ""}`;
                // Arrowheads only where they can be read: a single link, in a sparse chart or on the active file.
                const arrow = !e.symmetric && !e.classified && count === 1 && (wordsAtRest || (active !== null && (e.edge.src === active || e.edge.dst === active)));
                const [px, py] = [-g.uy, g.ux];
                return (
                  <g key={e.key} className={cls}>
                    {e.edge.certainty === "disputed" && e.edge.kind !== "mention" ? (
                      <>
                        <path d={g.d} className="wire__outer" vectorEffect="non-scaling-stroke" />
                        <path d={g.d} className="wire__inner" vectorEffect="non-scaling-stroke" />
                      </>
                    ) : (
                      <path d={g.d} className="wire__line" vectorEffect="non-scaling-stroke" />
                    )}
                    {arrow ? (
                      <path
                        className="wire__arrow"
                        d={`M${g.ax},${g.ay} L${g.ax - g.ux * 7 + px * 3.2},${g.ay - g.uy * 7 + py * 3.2} L${g.ax - g.ux * 7 - px * 3.2},${g.ay - g.uy * 7 - py * 3.2} Z`}
                      />
                    ) : null}
                  </g>
                );
              })}
            </g>

            <g className="chart__labels">
              {labels.map(({ e, text, w, x, y }) =>
                e.classified ? (
                  <g key={e.key} transform={`translate(${x},${y})`} data-hit>
                    <rect
                      className="linkbar"
                      x={-w / 2}
                      y={-4.5}
                      width={w}
                      height={9}
                      onClick={() => onLift([e.key])}
                    >
                      <title>Classified link. Click to declassify it.</title>
                    </rect>
                  </g>
                ) : (
                  <g
                    key={e.key}
                    className={`linklabel${e.edge.kind === "mention" ? " linklabel--mention" : ""}${neighbours && !(e.edge.src === active || e.edge.dst === active) ? " is-dim" : ""}`}
                    transform={`translate(${x},${y})`}
                    aria-hidden="true"
                  >
                    <rect x={-w / 2} y={-8} width={w} height={16} />
                    <text y={4}>{text}</text>
                  </g>
                ),
              )}
            </g>

            <g className="chart__plates">
              {layout.order.map((id) => {
                const p = layout.placed.get(id);
                const n = model.byId.get(id);
                if (!p || !n) return null;
                const isActive = id === active;
                const showCaption = !n.hidden && (p.captionAtRest || isActive || id === selectedId);
                const dim = neighbours && !neighbours.has(id);
                const cls = [
                  "cnode",
                  p.focus ? "cnode--focus" : "",
                  n.hidden ? "cnode--hidden" : "",
                  n.card.status === "record" ? "cnode--record" : "",
                  id === selectedId ? "is-selected" : "",
                  id === keyId ? "is-keyed" : "",
                  dim ? "is-dim" : "",
                  n.card.tier <= 2 ? "cnode--major" : "",
                ]
                  .filter(Boolean)
                  .join(" ");
                return (
                  <g
                    key={id}
                    className={cls}
                    transform={`translate(${p.x},${p.y})`}
                    data-node
                    data-hit
                    role="button"
                    tabIndex={0}
                    aria-label={describe(id)}
                    aria-pressed={id === selectedId}
                    onClick={() => (n.hidden ? liftFor(id) : onSelect(id))}
                    onDoubleClick={() => !n.hidden && id !== focusId && onRefocus(id)}
                    onKeyDown={nodeKey(id, n.hidden)}
                    onFocus={() => {
                      setKeyId(id);
                      if (!n.hidden) onSelect(id);
                    }}
                    onBlur={() => setKeyId((k) => (k === id ? null : k))}
                    onMouseEnter={() => setHoverId(id)}
                    onMouseLeave={() => setHoverId((h) => (h === id ? null : h))}
                  >
                    <circle className="cnode__hit" r={Math.max(p.size / 2 + 6, 14)} />
                    {p.focus ? <circle className="cnode__reticle" r={p.size / 2 + 7} vectorEffect="non-scaling-stroke" /> : null}
                    {id === selectedId || id === keyId ? (
                      <circle className="cnode__ring" r={p.size / 2 + (p.focus ? 12 : 5)} vectorEffect="non-scaling-stroke" />
                    ) : null}
                    {n.hidden ? (
                      <rect className="cnode__bar" x={-16} y={-6} width={32} height={12}>
                        <title>Classified file. Click to declassify the links that reach it.</title>
                      </rect>
                    ) : (
                      <PlateMark
                        type={n.card.type}
                        size={p.size}
                        weight={p.focus ? 2 : [0, 2.2, 1.7, 1.25, 1][Math.min(4, Math.max(1, n.card.tier))]}
                      />
                    )}
                    {showCaption ? (
                      <text className={p.focus ? "cname cname--focus" : "cname"} y={p.size / 2 + (p.focus ? 22 : 14)}>
                        {isActive || id === selectedId ? (p.focus ? p.caption : n.card.name) : p.caption}
                      </text>
                    ) : null}
                  </g>
                );
              })}
            </g>
          </g>
        </svg>
      ) : null}

      <div className="chart__tools" role="group" aria-label="Chart view">
        <button type="button" className="chart__tool" onClick={() => zoomBy(1.25)} aria-label="Zoom in" title="Zoom in (+)">
          <Plus aria-hidden="true" />
        </button>
        <button type="button" className="chart__tool" onClick={() => zoomBy(0.8)} aria-label="Zoom out" title="Zoom out (-)">
          <Minus aria-hidden="true" />
        </button>
        <button type="button" className="chart__tool" onClick={fit} aria-label="Fit the whole chart" title="Fit the whole chart (0)">
          <Maximize aria-hidden="true" />
        </button>
        <button
          type="button"
          className="chart__tool"
          onClick={reset}
          aria-label={focusId ? "Back to the focus at full size" : "Back to full size"}
          title={focusId ? "Back to the focus at full size" : "Back to full size"}
        >
          <Crosshair aria-hidden="true" />
        </button>
      </div>

      {types.length > 0 ? (
        <ul className="chart__key" aria-label="Shapes on the chart">
          {types.map((t) => (
            <li key={t}>
              <svg width="16" height="16" viewBox="-8 -8 16 16" aria-hidden="true">
                <PlateMark type={t} size={t === "media" ? 9 : 11} weight={1.2} />
              </svg>
              {TYPE_LABEL[t]}
            </li>
          ))}
        </ul>
      ) : null}

      {selected && !selected.hidden ? (
        <aside className="filetab" aria-label={`File tab: ${selected.card.name}`}>
          <div className="filetab__tab">
            <span className="form-label">{TYPE_LABEL[selected.card.type]}</span>
            {selected.card.eraStart !== undefined ? (
              <span className="filetab__span">{formatSpan(selected.card.eraStart, selected.card.eraEnd)}</span>
            ) : null}
            <button type="button" className="filetab__close" onClick={() => onSelect(null)} aria-label="Close the file tab">
              <X aria-hidden="true" />
            </button>
          </div>
          <div className="filetab__body">
            <p className="filetab__name">{selected.card.name}</p>
            {selected.card.tagline ? <p className="filetab__tagline">{selected.card.tagline}</p> : null}
            {selected.card.canon === "non-canon" || selected.card.canon === "disputed" ? (
              <p className="filetab__stamp">
                <Stamp certainty={selected.card.canon} />
              </p>
            ) : null}
            {selected.card.status === "record" ? <p className="filetab__note">Facts on record; no written profile yet.</p> : null}
            <div className="filetab__actions">
              <Link to={pathFor(selected.card.id)} className="btn btn--solid btn--cell">
                Open file
              </Link>
              {selected.card.id !== focusId ? (
                <button type="button" className="btn btn--cell" onClick={() => onRefocus(selected.card.id)}>
                  Make this the focus
                </button>
              ) : null}
              <button type="button" className="btn btn--quiet btn--cell" onClick={() => onTraceFrom(selected.card.id)}>
                Trace a link from here
              </button>
            </div>
          </div>
        </aside>
      ) : null}
    </div>
  );
}
