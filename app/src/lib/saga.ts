import { useMemo } from "react";
import type { TourChapterCard } from "./api-types";
import { useLore } from "./queries";
import { useTourOrder, useUser } from "../state/user";

/** One stop on the walk through the saga. */
export interface SagaStep {
  chapter: TourChapterCard;
  /** An expansion, spin-off, novel, comic or film: told between the main games' chapters. */
  side: boolean;
  /** The chapter's number among the main chapters. Side stories have none. */
  number?: number;
  /** For a side story: the number of the main chapter it follows in the current order. */
  after?: number;
}

export interface Saga {
  /** The stops the reader walks through, in the chosen order, with side stories in or out as set. */
  steps: SagaStep[];
  /** Every stop, side stories included, whatever the setting. */
  all: SagaStep[];
  mainCount: number;
  sideCount: number;
  showSides: boolean;
  ready: boolean;
  isError: boolean;
  error: Error | null;
}

/**
 * The saga as one ordered walk. The main chapters are the fifteen main games' historical and
 * present-day stories and the Isu opening; everything else on record is a side story that sits
 * between them. The reader can leave the side stories out and walk the main chapters alone.
 */
export function useSaga(mediaId?: string | null): Saga {
  const order = useTourOrder();
  const showSides = useUser((s) => s.settings.tourSides !== "hidden");
  const index = useLore("tour.index", mediaId ? { mediaId } : {});
  const games = useLore("entity.list", { type: "media", subtype: "game", tierMax: 1, limit: 60 });

  return useMemo(() => {
    const main = new Set((games.data?.items ?? []).map((g) => g.id));
    const sorted = [...(index.data ?? [])].sort((a, b) =>
      order === "release" ? a.releaseSort - b.releaseSort : a.chronoSort - b.chronoSort,
    );
    let n = 0;
    const all: SagaStep[] = sorted.map((chapter) => {
      // Until the list of main games arrives, nothing is called a side story.
      const side = games.data !== undefined && chapter.kind !== "isu" && !(chapter.media?.id && main.has(chapter.media.id));
      if (side) return { chapter, side, after: n };
      n += 1;
      return { chapter, side, number: n };
    });
    const sideCount = all.filter((s) => s.side).length;
    return {
      steps: showSides ? all : all.filter((s) => !s.side),
      all,
      mainCount: all.length - sideCount,
      sideCount,
      showSides,
      ready: index.data !== undefined && games.data !== undefined,
      isError: index.isError,
      error: index.error ?? null,
    };
  }, [index.data, index.isError, index.error, games.data, order, showSides]);
}

function two(n: number): string {
  return String(n).padStart(2, "0");
}

/** "Chapter 07" or "Side story", for labels and lists. */
export function stepName(step: SagaStep): string {
  return step.side ? "Side story" : `Chapter ${two(step.number ?? 0)}`;
}
