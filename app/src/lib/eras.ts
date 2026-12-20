// The saga's index tabs: fixed buckets of in-universe time. Years are integers, BCE negative.

export interface Era {
  id: string;
  label: string;
  /** Short form for narrow windows. */
  short: string;
  from: number;
  to: number;
}

export const ERAS: Era[] = [
  { id: "isu", label: "Isu era", short: "Isu", from: -Infinity, to: -10001 },
  { id: "antiquity", label: "Antiquity", short: "Ant", from: -10000, to: 499 },
  { id: "middle-ages", label: "Middle Ages", short: "Mid", from: 500, to: 1399 },
  { id: "early-modern", label: "Early modern", short: "E.Mod", from: 1400, to: 1649 },
  { id: "revolutions", label: "Revolutions", short: "Rev", from: 1650, to: 1799 },
  { id: "industrial", label: "Industrial age", short: "Ind", from: 1800, to: 1949 },
  { id: "present", label: "Present day", short: "Now", from: 1950, to: Infinity },
];

export function eraOf(year: number | null | undefined): Era | undefined {
  if (year === null || year === undefined) return undefined;
  return ERAS.find((e) => year >= e.from && year <= e.to);
}

/** Eras touched by a span of years. */
export function erasOf(start?: number | null, end?: number | null): Era[] {
  if (start === null || start === undefined) return [];
  const last = end ?? start;
  return ERAS.filter((e) => e.to >= start && e.from <= last);
}

/**
 * The year a chapter sits at in story order: where its main story begins, not its earliest
 * prologue or flashback. The builder stores it as the whole part of the chapter's story sort key.
 */
export function storyYear(chapter: { kind: string; chronoSort: number; yearStart?: number }): number | undefined {
  if (chapter.kind === "isu") return chapter.yearStart;
  return Number.isFinite(chapter.chronoSort) ? Math.floor(chapter.chronoSort) : chapter.yearStart;
}
