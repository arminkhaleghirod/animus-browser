/** Messages between the page and the archive worker (web build only). */

/** What the loading sheet shows. Byte counts are of what is being read in that phase. */
export type BootPhase = "starting" | "checking" | "downloading" | "local" | "opening" | "ready" | "failed";

export interface BootProgress {
  phase: BootPhase;
  loaded: number;
  total: number;
  /** Set when the phase is "failed". */
  message?: string;
}

export interface BootTimings {
  /** Milliseconds from the worker's start to the archive being open. */
  totalMs: number;
  /** True when the archive came from this browser's copy, false when it was downloaded. */
  fromLocalCopy: boolean;
  /** Compressed bytes fetched over the network (0 on a return visit). */
  downloadedBytes: number;
}

export type ToWorker =
  | { type: "boot"; dataUrl: string }
  | { type: "call"; id: number; cmd: string; args: string }
  | { type: "mcp"; id: number; message: string };

export type FromWorker =
  | { type: "progress"; progress: BootProgress }
  | { type: "ready"; meta: Record<string, string>; timings: BootTimings }
  | { type: "reply"; id: number; json: string };

/** The manifest written by app/scripts/build-web.mjs beside the parts. */
export interface Manifest {
  format: 1;
  /** From the database's meta table: schema version and build time. */
  version: string;
  /** Size of the assembled database in bytes. */
  size: number;
  /** SHA-256 of the assembled database, hex. */
  sha256: string;
  /** Sum of the parts' sizes. */
  compressedSize: number;
  parts: { name: string; size: number; sha256: string; offset: number; rawSize: number }[];
}
