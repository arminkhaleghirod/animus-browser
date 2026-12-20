import { useUser } from "../../state/user";

/** The clearance cell of a file: declassify everything on this page for this visit. */
export function FileClearance({ revealed, onReveal }: { revealed: boolean; onReveal: (on: boolean) => void }) {
  const mode = useUser((s) => s.spoilerMode);
  if (mode === "full") {
    return (
      <>
        <span className="cell__value">Full</span>
        <span className="hint">Nothing in this file is held back.</span>
      </>
    );
  }
  if (revealed) {
    return (
      <>
        <span className="cell__value">Declassified</span>
        <span className="hint">For this visit only.</span>
        <button type="button" className="btn btn--cell" onClick={() => onReveal(false)}>
          Classify again
        </button>
      </>
    );
  }
  return (
    <>
      <span className="cell__value">Gated</span>
      <button type="button" className="btn btn--solid btn--cell" onClick={() => onReveal(true)}>
        Declassify this file
      </button>
    </>
  );
}

/** The "Set aside" field: the reader's bookmark on a file. */
export function SetAside({ id }: { id: string }) {
  const on = useUser((s) => s.bookmarks.some((b) => b.id === id));
  const toggle = useUser((s) => s.toggleBookmark);
  return on ? (
    <>
      On your desk
      <button type="button" className="btn btn--cell btn--quiet setaside" aria-pressed="true" onClick={() => void toggle(id)}>
        Put it back
      </button>
    </>
  ) : (
    <button type="button" className="btn btn--cell setaside" aria-pressed="false" onClick={() => void toggle(id)}>
      Set aside
    </button>
  );
}

