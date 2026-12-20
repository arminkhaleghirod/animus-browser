import { useState, type ReactNode } from "react";
import type { EntityDetail, Ref } from "../../lib/api-types";
import { formatSpan, formatYear } from "../../lib/prose";
import { RefLink } from "../RefLink";

// Reading the `facts` object of an entry (docs/content-spec.md section 8).
// Keys arrive in snake_case. Reference values are { id?, name }, dates are { year, month?, day?, circa?, label, place? }.

export interface FactDate {
  year?: number;
  month?: number;
  day?: number;
  circa?: boolean;
  label?: string;
  place?: Ref | string;
  cause?: string;
  killer?: Ref | string;
}

type Facts = Record<string, unknown>;

export function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

export function isRef(v: unknown): v is Ref {
  return isObject(v) && typeof v.name === "string" && !("year" in v) && !("label" in v);
}

export function isDate(v: unknown): v is FactDate {
  return isObject(v) && (typeof v.year === "number" || typeof v.label === "string");
}

/** A value that is there and says something. */
export function present(v: unknown): boolean {
  if (v === null || v === undefined || v === "") return false;
  if (Array.isArray(v)) return v.some(present);
  return true;
}

const WORDS: Record<string, string> = {
  "piece-of-eden": "Piece of Eden",
  "isu-technology": "Isu technology",
  isu: "Isu",
  hybrid: "Human and Isu",
  dlc: "DLC",
  vr: "VR",
  "action-rpg": "Action RPG",
  "stealth-action": "Stealth action",
  "action-adventure": "Action adventure",
  "side-scroller": "Side-scroller",
  mainline: "Main series",
  "spin-off": "Spin-off",
  expansion: "Expansion",
  transmedia: "Transmedia",
  "non-canon": "Outside continuity",
  "partly-confirmed": "Partly confirmed",
  "officially-denied": "Officially denied",
};

/** An authored enum value in words: "piece-of-eden" to "Piece of Eden". */
export function words(value: unknown): string {
  if (typeof value !== "string") return String(value ?? "");
  if (WORDS[value]) return WORDS[value];
  const s = value.replace(/[-_]/g, " ");
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** A key in words: "first_appearance" to "First appearance". */
export function keyWords(key: string): string {
  return words(key);
}

export function dateText(d: FactDate): string {
  if (d.label) return d.label;
  const y = formatYear(d.year);
  return d.circa && y ? `c. ${y}` : y;
}

function RefOrText({ v }: { v: Ref | string }) {
  return typeof v === "string" ? <>{v}</> : <RefLink item={v} />;
}

/** A date with its place: "4 March 1431, Port Velmire". */
export function DateValue({ d, withPlace = true }: { d: FactDate; withPlace?: boolean }) {
  const text = dateText(d);
  return (
    <>
      {text}
      {withPlace && d.place ? (
        <>
          {text ? ", " : null}
          <RefOrText v={d.place} />
        </>
      ) : null}
    </>
  );
}

function join(parts: ReactNode[]): ReactNode {
  return parts.map((p, i) => (
    <span key={i}>
      {i > 0 ? ", " : null}
      {p}
    </span>
  ));
}

function span(from: unknown, to: unknown): string {
  const f = typeof from === "number" ? from : isDate(from) ? from.year : undefined;
  const t = typeof to === "number" ? to : isDate(to) ? to.year : undefined;
  if (f === undefined && t === undefined) return "";
  if (f !== undefined && t === undefined) return `from ${formatYear(f)}`;
  if (f === undefined) return `until ${formatYear(t)}`;
  return formatSpan(f, t);
}

/** Any fact value, rendered plainly. Unknown shapes render nothing. */
export function Value({ v }: { v: unknown }): ReactNode {
  if (!present(v)) return null;
  if (typeof v === "string") return v;
  if (typeof v === "number") return String(v);
  if (typeof v === "boolean") return v ? "Yes" : "No";
  if (Array.isArray(v)) return join(v.filter(present).map((item, i) => <Value key={i} v={item} />));
  if (isDate(v)) return <DateValue d={v} />;
  if (isRef(v)) return <RefLink item={v} />;
  if (isObject(v)) {
    // { group, role?, from?, to? } and { who, from?, to? }
    const who = (v.group ?? v.who) as Ref | string | undefined;
    if (who) {
      const extra = [typeof v.role === "string" ? v.role : "", span(v.from, v.to)].filter(Boolean).join(", ");
      return (
        <>
          <RefOrText v={who} />
          {extra ? <span className="pin__aside"> ({extra})</span> : null}
        </>
      );
    }
  }
  return null;
}

/** How many items of a long list a pin opens with; the rest wait behind one control. */
const PIN_LIST_OPENS_WITH = 3;

/** A list on the plate. A long one opens short so the pins stay a glance, and opens out in place. */
function PinList({ items }: { items: unknown[] }) {
  const [open, setOpen] = useState(false);
  const all = open || items.length <= PIN_LIST_OPENS_WITH + 1;
  const shown = all ? items : items.slice(0, PIN_LIST_OPENS_WITH);
  const rest = items.length - shown.length;
  return (
    <>
      {join(shown.map((item, i) => <Value key={i} v={item} />))}
      {rest > 0 ? (
        <>
          {" "}
          <button type="button" className="pin__more" onClick={() => setOpen(true)}>
            and {rest} more
          </button>
        </>
      ) : null}
    </>
  );
}

export interface Pin {
  key: string;
  label: string;
  value: ReactNode;
  /** Gives away a fate: a death, a destruction, an ending. Classified in gated mode. */
  fate?: boolean;
  /** The label to show while the value is classified. */
  hiddenLabel?: string;
}

const PIN_LIMIT = 8;

/** Keys shown elsewhere on the file or handled by their own part of the page. */
const ELSEWHERE = new Set([
  "first_appearance",
  // media
  "released", "developer", "publisher", "platforms", "setting", "protagonists", "antagonists", "series_role",
  "expands", "modern_day", "play", "reception", "lore_notes",
  // theory and thread
  "claim", "popularity", "first_seen", "premise", "span",
]);

/** The facts pinned to the subject plate, chosen per type (content-spec section 8). */
export function pinsFor(entry: EntityDetail): Pin[] {
  const f = entry.facts as Facts;
  const pins: Pin[] = [];
  const used = new Set<string>();
  const add = (key: string, label: string, value: ReactNode, extra?: Partial<Pin>) => {
    used.add(key);
    if (value === null || value === undefined || value === "") return;
    pins.push({ key, label, value, ...extra });
  };
  const val = (key: string) => {
    const v = f[key];
    if (!present(v)) return null;
    return Array.isArray(v) ? <PinList items={v.filter(present)} /> : <Value v={v} />;
  };
  const enumVal = (key: string) => (typeof f[key] === "string" && f[key] ? words(f[key]) : null);

  switch (entry.type) {
    case "character": {
      if (isDate(f.born)) add("born", "Born", <DateValue d={f.born} />);
      if (isDate(f.died)) {
        const d = f.died;
        add(
          "died",
          "Died",
          <>
            <DateValue d={d} />
            {d.cause ? <span className="pin__aside">. {d.cause}</span> : null}
            {d.killer ? (
              <span className="pin__aside">
                . Killed by <RefOrText v={d.killer} />
              </span>
            ) : null}
          </>,
          { fate: true, hiddenLabel: "Fate" },
        );
      }
      add("affiliations", Array.isArray(f.affiliations) && f.affiliations.length > 1 ? "Allegiances" : "Allegiance", val("affiliations"));
      add("occupations", "Occupation", val("occupations"));
      add("nationality", "Nationality", val("nationality"));
      if (f.species && f.species !== "human") add("species", "Species", enumVal("species"));
      else used.add("species");
      if (typeof f.historical === "boolean") add("historical", "On record as", f.historical ? "A historical person" : "Written for the series");
      add("voice", "Voiced by", val("voice"));
      add("gender", "Gender", enumVal("gender"));
      break;
    }
    case "location": {
      add("kind", "Kind", enumVal("kind"));
      add("parent", "Within", val("parent"));
      if (typeof f.real_world === "boolean") add("real_world", "On the map", f.real_world ? "A real place" : "Invented for the series");
      if (isObject(f.coordinates) && typeof f.coordinates.lat === "number" && typeof f.coordinates.lon === "number") {
        const { lat, lon } = f.coordinates as { lat: number; lon: number };
        add(
          "coordinates",
          "Coordinates",
          <span className="pin__machine">
            {Math.abs(lat).toFixed(3)}° {lat >= 0 ? "N" : "S"}, {Math.abs(lon).toFixed(3)}° {lon >= 0 ? "E" : "W"}
          </span>,
        );
      } else used.add("coordinates");
      add("status", "Status", val("status"), { fate: true, hiddenLabel: "Status" });
      break;
    }
    case "faction": {
      add("kind", "Kind", enumVal("kind"));
      add("founded", "Founded", val("founded"));
      add("headquarters", "Based in", val("headquarters"));
      add("parent", "Branch of", val("parent"));
      add("leaders", "Led by", val("leaders"));
      add("creed", "Aims", val("creed"));
      add("dissolved", "Dissolved", val("dissolved"), { fate: true, hiddenLabel: "Fate" });
      break;
    }
    case "artifact": {
      add("kind", "Kind", enumVal("kind"));
      add("made_by", "Made by", val("made_by"));
      add("powers", "Powers", val("powers"));
      add("status", "Last known", val("status"), { fate: true, hiddenLabel: "Last known" });
      break;
    }
    case "event": {
      const start = f.start;
      const end = f.end;
      if (isDate(start) || isDate(end)) {
        const s = isDate(start) ? dateText(start) : "";
        const e = isDate(end) ? dateText(end) : "";
        add("start", "When", s && e && s !== e ? `${s} to ${e}` : s || e);
        used.add("end");
      }
      add("place", "Where", val("place"));
      add("part_of", "Part of", val("part_of"));
      add("outcome", "Outcome", val("outcome"), { fate: true, hiddenLabel: "Outcome" });
      break;
    }
    default:
      break;
  }

  // Anything else the writer recorded, in the order given.
  for (const [key, v] of Object.entries(f)) {
    if (used.has(key) || ELSEWHERE.has(key) || !present(v)) continue;
    if (entry.type === "theory" && (key === "status" || key === "popularity")) continue;
    if (entry.type === "thread" && key === "kind") continue;
    const rendered = Array.isArray(v) ? <PinList items={v.filter(present)} /> : <Value v={v} />;
    if (isObject(v) && !isRef(v) && !isDate(v) && !("group" in v) && !("who" in v)) continue;
    pins.push({ key, label: keyWords(key), value: rendered });
  }

  return pins.slice(0, PIN_LIMIT);
}

/** The release the entry first appears in, for the header. */
export function firstAppearance(entry: EntityDetail): Ref | undefined {
  const f = entry.facts as Facts;
  if (isRef(f.first_appearance)) return f.first_appearance;
  if (typeof f.first_appearance === "string") return { name: f.first_appearance };
  const first = entry.appearances[0]?.media;
  return first ? { id: first.id, name: first.name, type: first.type } : undefined;
}

/** A private release id for spoilers no single release owns (a fate fact): only full mode or a declassify lifts it. */
export function fateKey(entry: { id: string }): string {
  return `${entry.id}:fate`;
}
