import { useEffect, useRef } from "react";
import { useUser } from "../state/user";

/**
 * The first thing a new reader sees: one question, asked once, over everything else.
 * Yes opens the archive in full; no keeps every major spoiler under a black bar.
 * The lock in the navigation changes the answer at any time.
 */
export function ClearancePrompt() {
  const mode = useUser((s) => s.spoilerMode);
  const setSpoilerMode = useUser((s) => s.setSpoilerMode);
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const d = dialog.current;
    if (d && mode === "unset" && !d.open) d.showModal();
  }, [mode]);

  if (mode !== "unset") return null;

  return (
    <dialog
      ref={dialog}
      className="firstrun"
      aria-labelledby="firstrun-title"
      // The question has no neutral answer, so Escape does not dismiss it.
      onCancel={(e) => e.preventDefault()}
    >
      <span className="form-label">Before you begin</span>
      <h2 id="firstrun-title">Are you OK with spoilers?</h2>
      <p className="firstrun__lead">
        This archive tells every Assassin's Creed story to its end: who dies, who betrays whom, how each game finishes.
      </p>
      <div className="choice">
        <button type="button" className="choice__option" onClick={() => void setSpoilerMode("full")}>
          <span className="choice__name">Yes, show everything</span>
          <span className="choice__text">Full clearance. Nothing is held back.</span>
        </button>
        <button type="button" className="choice__option" onClick={() => void setSpoilerMode("gated")}>
          <span className="choice__name">No, hide spoilers</span>
          <span className="choice__text">
            Gated clearance. Every major spoiler stays under a black bar until you lift it, one bar or one game at a time.
          </span>
        </button>
      </div>
      <p className="hint firstrun__foot">You can change this at any time from the lock in the navigation.</p>
    </dialog>
  );
}
