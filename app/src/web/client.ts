/**
 * The page's side of the archive worker (web build only). `call` in lib/api.ts and
 * lib/lore-tools.ts reach the Rust core through here.
 */
import { create } from "zustand";
import type { BootProgress, BootTimings, FromWorker, ToWorker } from "./protocol";

interface BootState extends BootProgress {
  meta: Record<string, string> | null;
  timings: BootTimings | null;
}

/** Where the archive is in opening; the loading sheet follows it. */
export const useBoot = create<BootState>(() => ({ phase: "starting", loaded: 0, total: 0, meta: null, timings: null }));

let worker: Worker | null = null;
let nextId = 1;
const pending = new Map<number, (json: string) => void>();

/** Starts the worker and the archive's download or local open. Safe to call more than once. */
export function startArchive(): void {
  if (worker) return;
  try {
    worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module", name: "archive" });
  } catch {
    useBoot.setState({ phase: "failed", message: "This browser could not start the archive's background worker." });
    return;
  }
  worker.onmessage = (e: MessageEvent<FromWorker>) => {
    const msg = e.data;
    if (msg.type === "progress") useBoot.setState(msg.progress);
    else if (msg.type === "ready") useBoot.setState({ phase: "ready", meta: msg.meta, timings: msg.timings });
    else if (msg.type === "reply") {
      const done = pending.get(msg.id);
      pending.delete(msg.id);
      done?.(msg.json);
    }
  };
  worker.onerror = (e) => {
    e.preventDefault();
    useBoot.setState({
      phase: "failed",
      message: "The archive's background worker stopped. This browser may be too old to run it.",
    });
  };
  // The data folder sits beside index.html, wherever the site is served from.
  const dataUrl = new URL("data/", document.baseURI).href;
  post({ type: "boot", dataUrl });
}

function post(msg: ToWorker) {
  worker?.postMessage(msg);
}

function ask(make: (id: number) => ToWorker): Promise<string> {
  startArchive();
  const id = nextId++;
  return new Promise((resolve) => {
    pending.set(id, resolve);
    post(make(id));
  });
}

/** Runs one core command. Resolves with the reply as JSON text, shaped as on the dev bridge. */
export function webDispatch(cmd: string, args: string): Promise<string> {
  return ask((id) => ({ type: "call", id, cmd, args }));
}

/** Sends one JSON-RPC message to the lore tools server. Resolves with the reply as JSON text. */
export function webMcp(message: unknown): Promise<string> {
  return ask((id) => ({ type: "mcp", id, message: JSON.stringify(message) }));
}
