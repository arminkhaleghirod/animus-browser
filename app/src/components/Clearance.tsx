import type { Ref } from "../lib/api-types";
import { useSpoilerOpen, useUser } from "../state/user";

/**
 * The clearance cell of a file's header, for a file that belongs to one release:
 * full, gated, or declassified for this release only.
 */
export function Clearance({ media }: { media?: Ref }) {
  const mode = useUser((s) => s.spoilerMode);
  const unlockMedia = useUser((s) => s.unlockMedia);
  const open = useSpoilerOpen(media?.id);

  if (mode === "full") {
    return (
      <>
        <span className="cell__value">Full</span>
        <span className="hint">Nothing in this file is held back.</span>
      </>
    );
  }
  if (!media?.id) {
    return (
      <>
        <span className="cell__value">Gated</span>
        <span className="hint">Spoilers stay under black bars until you lift them.</span>
      </>
    );
  }
  if (open) {
    return (
      <>
        <span className="cell__value">Declassified</span>
        <button type="button" className="btn btn--cell" onClick={() => void unlockMedia(media.id!, false)}>
          Classify again
        </button>
      </>
    );
  }
  return (
    <>
      <span className="cell__value">Gated</span>
      <button type="button" className="btn btn--solid btn--cell" onClick={() => void unlockMedia(media.id!, true)}>
        Declassify this release
      </button>
    </>
  );
}
