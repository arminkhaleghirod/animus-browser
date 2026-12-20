/**
 * The web build's opening: a file sheet that says what the archive is doing and how far along it
 * is, shown until the core in the worker has the archive open. Also the plain notice for a
 * browser that cannot run it.
 */
import { useEffect, type ReactNode } from "react";
import { call } from "../lib/api";
import { loreToolDefs, runLoreTool } from "../lib/lore-tools";
import { startArchive, useBoot } from "./client";
import "../styles/web.css";

// A handle for the browser console and tools/dev/web_check.mjs: the same functions the
// interface uses, and how the archive opened.
(window as unknown as Record<string, unknown>).animusArchive = {
  call,
  loreToolDefs,
  runLoreTool,
  boot: () => {
    const { phase, meta, timings } = useBoot.getState();
    return { phase, meta, timings };
  },
};

const MB = 1_000_000;

function megabytes(n: number): string {
  return (n / MB).toLocaleString("en-US", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
}

/** What this browser lacks to run the archive, or null when it has everything. */
export function missingFeatures(): string | null {
  if (typeof WebAssembly !== "object") return "WebAssembly";
  if (typeof Worker !== "function") return "background workers";
  if (typeof DecompressionStream !== "function") return "gzip decompression";
  if (typeof indexedDB !== "object") return "IndexedDB storage";
  return null;
}

function Sheet({ title, status, children }: { title: string; status: ReactNode; children: ReactNode }) {
  return (
    <div className="shell">
      <main className="stage">
        <article className="file" aria-busy={status === "Failed" ? undefined : "true"}>
          <div className="file__sheet">
            <header className="file__head">
              <div className="cell cell--index">
                <span className="form-label">File</span>
                <div className="cell__value machine">00</div>
              </div>
              <div className="cell cell--title">
                <span className="form-label">Archive</span>
                <h1 className="cell__value">{title}</h1>
              </div>
              <div className="cell cell--control">
                <span className="form-label">Status</span>
                <div className="cell__value machine boot__status">{status}</div>
              </div>
            </header>
            <div className="boot">{children}</div>
          </div>
        </article>
      </main>
    </div>
  );
}

/** Shown in place of the archive when the browser cannot run it. */
export function Unsupported({ missing }: { missing: string }) {
  return (
    <Sheet title="This browser cannot open the archive" status="Stopped">
      <p className="boot__text">
        The archive runs entirely in your browser and needs {missing}, which this browser does not offer. Open this page in a
        current version of Chrome, Edge, Firefox or Safari.
      </p>
    </Sheet>
  );
}

const LABEL: Record<string, string> = {
  starting: "Starting the archive",
  checking: "Checking for a newer archive",
  downloading: "Downloading the archive",
  local: "Opening the copy kept in this browser",
  opening: "Opening the archive",
};

/** Renders `children` once the archive is open; until then, the loading sheet. */
export function WebBoot({ children }: { children: ReactNode }) {
  const boot = useBoot();

  useEffect(() => {
    startArchive();
  }, []);

  if (boot.phase === "ready") return <>{children}</>;

  if (boot.phase === "failed") {
    return (
      <Sheet title="The archive could not be opened" status="Failed">
        <p className="boot__text">{boot.message ?? "Something went wrong while opening the archive."}</p>
        <p>
          <button type="button" className="btn" onClick={() => window.location.reload()}>
            Try again
          </button>
        </p>
      </Sheet>
    );
  }

  const share = boot.total > 0 ? Math.min(1, boot.loaded / boot.total) : 0;
  const percent = `${Math.floor(share * 100)}%`;
  const showBytes = boot.phase === "downloading" || boot.phase === "local";

  return (
    <Sheet title="Opening the archive" status={boot.total > 0 ? percent : "Wait"}>
      <p className="form-label boot__label" id="boot-label">
        {LABEL[boot.phase] ?? "Opening the archive"}
      </p>
      <div
        className="boot__track"
        role="progressbar"
        aria-labelledby="boot-label"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.floor(share * 100)}
      >
        <div className="boot__fill" style={{ width: `${share * 100}%` }} />
      </div>
      <p className="machine boot__figure">
        {showBytes ? `${megabytes(boot.loaded)} of ${megabytes(boot.total)} MB` : "\u00a0"}
      </p>
      {boot.phase === "downloading" ? (
        <p className="hint boot__hint">
          The whole archive is downloaded once and kept in this browser, so later visits open straight away.
        </p>
      ) : null}
    </Sheet>
  );
}
