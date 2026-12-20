import { useContext, useState, type KeyboardEvent, type ReactNode } from "react";
import type { Spoiler } from "../../lib/api-types";
import { useSpoilerOpen } from "../../state/user";
import { RevealAll } from "../Prose";

/**
 * Whether something that spoils `mediaId` is hidden right now, and a way to lift it for this visit.
 * Open when the reader is in full mode, has declassified the release, declassified the whole file,
 * or lifted this one item.
 */
export function useClassified(mediaId: string | undefined, spoiler: Spoiler = "major"): [boolean, () => void] {
  const open = useSpoilerOpen(mediaId);
  const revealAll = useContext(RevealAll);
  const [lifted, setLifted] = useState(false);
  const hidden = spoiler !== "none" && !open && !revealAll && !lifted;
  return [hidden, () => setLifted(true)];
}

/** Click and keyboard handlers for an element that lifts its classification. */
export function liftProps(lift: () => void, what: string) {
  return {
    role: "button" as const,
    tabIndex: 0,
    "aria-label": `Classified ${what}. Press Enter to declassify it.`,
    title: "Classified. Click to declassify.",
    onClick: lift,
    onKeyDown: (e: KeyboardEvent) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        lift();
      }
    },
  };
}

/** A bar of solid ink standing in for a hidden value. Its width loosely follows the hidden text. */
export function Bar({ length = 12 }: { length?: number }) {
  const ch = Math.max(4, Math.min(28, Math.round(length * 0.9)));
  return <span className="bar" style={{ width: `${ch}ch` }} aria-hidden="true" />;
}

/**
 * A whole block (a written section) that spoils a release. In gated mode it shows as a sealed slab
 * that names the release it spoils, with a control to declassify it.
 */
export function ClassifiedBlock({
  mediaId,
  mediaName,
  spoiler,
  what,
  lines = 4,
  children,
}: {
  mediaId: string | undefined;
  mediaName?: string;
  spoiler: Spoiler;
  /** Words for what is hidden: "section", "chronology entry". */
  what: string;
  lines?: number;
  children: ReactNode;
}) {
  const [hidden, lift] = useClassified(mediaId, spoiler);
  if (!hidden) return <>{children}</>;

  const widths = [96, 88, 92, 71, 84, 58];
  return (
    <div className="sealed">
      <div className="sealed__head">
        <span className="sealed__mark">Classified</span>
        <span className="sealed__why">
          {spoiler === "minor" ? "Minor spoiler" : "Major spoiler"}
          {mediaName ? (
            <>
              {" "}for <em>{mediaName}</em>
            </>
          ) : null}
        </span>
      </div>
      <div className="sealed__bars" {...liftProps(lift, what)}>
        {Array.from({ length: Math.max(2, Math.min(6, lines)) }, (_, i) => (
          <span key={i} className="sealed__bar" style={{ width: `${widths[i % widths.length]}%` }} />
        ))}
      </div>
      <button type="button" className="btn btn--cell sealed__lift" onClick={lift}>
        Declassify this {what}
      </button>
    </div>
  );
}
