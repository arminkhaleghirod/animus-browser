/// <reference lib="webworker" />
/**
 * The archive worker (web build only). Runs the desktop app's Rust core, compiled to
 * WebAssembly, off the page's thread.
 *
 * Boot: load the core, open the reader's state from IndexedDB, read the manifest, then open
 * the lore database from this browser's Cache Storage copy, or download the parts, check them,
 * unpack them into the core and keep the assembled file for next time.
 */
import init, { dispatch_json, lore_begin, lore_open, lore_write, mcp_json, user_export, user_open } from "@lore-web/lore_web.js";
import wasmUrl from "@lore-web/lore_web_bg.wasm?url";
import type { BootProgress, FromWorker, Manifest, ToWorker } from "./protocol";

const ctx = self as unknown as DedicatedWorkerGlobalScope;

function post(msg: FromWorker) {
  ctx.postMessage(msg);
}

function progress(p: BootProgress) {
  post({ type: "progress", progress: p });
}

// ------------------------------------------------------------------ the reader's state

const IDB_NAME = "animus-browser";
const IDB_STORE = "user";
const IDB_KEY = "state";

interface SavedUser {
  rev: number;
  bytes: Uint8Array;
}

function idb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(IDB_STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

let dbPromise: Promise<IDBDatabase> | null = null;
function userStore(): Promise<IDBDatabase> {
  dbPromise ??= idb();
  return dbPromise;
}

async function loadUser(): Promise<SavedUser | null> {
  try {
    const db = await userStore();
    return await new Promise((resolve, reject) => {
      const req = db.transaction(IDB_STORE, "readonly").objectStore(IDB_STORE).get(IDB_KEY);
      req.onsuccess = () => resolve((req.result as SavedUser | undefined) ?? null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

async function saveUser(saved: SavedUser): Promise<void> {
  const db = await userStore();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(IDB_STORE, "readwrite");
    tx.objectStore(IDB_STORE).put(saved, IDB_KEY);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

/** The revision of the state this worker holds; another tab's save raises the stored one. */
let userRev = 0;
let userStale = false;
const channel = typeof BroadcastChannel === "function" ? new BroadcastChannel("animus-user") : null;
if (channel) {
  channel.onmessage = (e: MessageEvent<{ rev: number }>) => {
    if (e.data?.rev !== userRev) userStale = true;
  };
}

async function openUser(): Promise<void> {
  const saved = await loadUser();
  userRev = saved?.rev ?? 0;
  user_open(saved?.bytes ?? null);
  userStale = false;
}

const USER_WRITES = new Set([
  "user.setSetting",
  "user.setSpoilerMode",
  "user.unlockMedia",
  "user.bookmark",
  "user.markRead",
  "user.visit",
]);

/** Saves one at a time, in order. */
let saving: Promise<void> = Promise.resolve();
function persistUser() {
  const bytes = user_export();
  const rev = ++userRev;
  saving = saving
    .then(() => saveUser({ rev, bytes }))
    .then(() => channel?.postMessage({ rev }))
    .catch((err) => console.warn("Could not save the reader's state:", err));
}

// ------------------------------------------------------------------ the archive

const CACHE_NAME = "animus-archive";

/** The open archive's meta table, as JSON text. */
let meta = "{}";

function hex(buf: ArrayBuffer): string {
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, "0")).join("");
}

async function sha256(bytes: Uint8Array): Promise<string | null> {
  if (!crypto?.subtle) return null; // only in secure contexts
  return hex(await crypto.subtle.digest("SHA-256", bytes as BufferSource));
}

async function gunzip(bytes: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([bytes as BlobPart]).stream().pipeThrough(new DecompressionStream("gzip"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** Reads a response body to its end, calling `onBytes` as chunks arrive. */
async function readAll(res: Response, expected: number, onBytes: (n: number) => void): Promise<Uint8Array> {
  if (!res.body) {
    const b = new Uint8Array(await res.arrayBuffer());
    onBytes(b.length);
    return b;
  }
  const reader = res.body.getReader();
  let out = new Uint8Array(expected);
  let at = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (at + value.length > out.length) {
      const bigger = new Uint8Array(Math.max(out.length * 2, at + value.length));
      bigger.set(out.subarray(0, at));
      out = bigger;
    }
    out.set(value, at);
    at += value.length;
    onBytes(value.length);
  }
  return at === out.length ? out : out.slice(0, at);
}

function cacheKey(dataUrl: string, m: Manifest): string {
  return new URL(`lore.db?v=${encodeURIComponent(m.version)}`, dataUrl).href;
}

async function openCache(): Promise<Cache | null> {
  try {
    return typeof caches === "object" ? await caches.open(CACHE_NAME) : null;
  } catch {
    return null;
  }
}

/** Opens the archive from this browser's copy. Returns false when there is no usable copy. */
async function openFromCache(cache: Cache, key: string, m: Manifest): Promise<boolean> {
  const res = await cache.match(key);
  if (!res || Number(res.headers.get("x-archive-size")) !== m.size || !res.body) return false;
  progress({ phase: "local", loaded: 0, total: m.size });
  lore_begin(m.size);
  const reader = res.body.getReader();
  let at = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (at + value.length > m.size) return false;
    lore_write(at, value);
    at += value.length;
    progress({ phase: "local", loaded: at, total: m.size });
  }
  if (at !== m.size) return false;
  progress({ phase: "opening", loaded: m.size, total: m.size });
  meta = lore_open();
  return true;
}

/** Downloads, checks and unpacks every part into the core. Returns the parts, unpacked, in order. */
async function download(dataUrl: string, m: Manifest): Promise<Uint8Array[]> {
  let loaded = 0;
  progress({ phase: "downloading", loaded, total: m.compressedSize });
  lore_begin(m.size);
  const raw: Uint8Array[] = new Array(m.parts.length);
  let next = 0;
  const worker = async () => {
    while (next < m.parts.length) {
      const i = next++;
      const part = m.parts[i];
      const res = await fetch(new URL(part.name, dataUrl));
      if (!res.ok) throw new Error(`Part ${i + 1} of the archive could not be downloaded (the server answered ${res.status}).`);
      const body = await readAll(res, part.size, (n) => {
        loaded += n;
        progress({ phase: "downloading", loaded, total: m.compressedSize });
      });
      // A host may have unpacked the gzip already (Content-Encoding); then it is the raw part.
      const packed = body[0] === 0x1f && body[1] === 0x8b;
      if (packed) {
        const sum = await sha256(body);
        if (sum && sum !== part.sha256) throw new Error(`Part ${i + 1} of the archive arrived damaged. Reload the page to try again.`);
      }
      const bytes = packed ? await gunzip(body) : body;
      if (bytes.length !== part.rawSize) throw new Error(`Part ${i + 1} of the archive has the wrong size. Reload the page to try again.`);
      lore_write(part.offset, bytes);
      raw[i] = bytes;
    }
  };
  await Promise.all([worker(), worker(), worker()]);
  progress({ phase: "opening", loaded: m.compressedSize, total: m.compressedSize });
  meta = lore_open();
  return raw;
}

/** Keeps the assembled database for the next visit and drops copies of older versions. */
async function keep(cache: Cache, key: string, m: Manifest, parts: Uint8Array[]) {
  try {
    for (const req of await cache.keys()) if (req.url !== key) await cache.delete(req);
    const headers = { "content-type": "application/vnd.sqlite3", "x-archive-size": String(m.size) };
    await cache.put(key, new Response(new Blob(parts as BlobPart[]), { headers }));
  } catch (err) {
    console.warn("Could not keep the archive in this browser:", err);
  }
}

async function boot(dataUrl: string) {
  const t0 = performance.now();
  progress({ phase: "starting", loaded: 0, total: 0 });
  await init({ module_or_path: wasmUrl });
  await openUser();

  progress({ phase: "checking", loaded: 0, total: 0 });
  let m: Manifest;
  try {
    const res = await fetch(new URL("manifest.json", dataUrl), { cache: "no-cache" });
    if (!res.ok) throw new Error(String(res.status));
    m = (await res.json()) as Manifest;
  } catch {
    throw new Error("The archive's index could not be fetched. Check the connection and reload the page.");
  }

  const cache = await openCache();
  const key = cacheKey(dataUrl, m);
  let fromLocalCopy = false;
  let downloadedBytes = 0;
  if (cache) {
    try {
      fromLocalCopy = await openFromCache(cache, key, m);
    } catch (err) {
      console.warn("The copy kept in this browser could not be opened; downloading again.", err);
      fromLocalCopy = false;
    }
  }
  if (!fromLocalCopy) {
    const parts = await download(dataUrl, m);
    downloadedBytes = m.compressedSize;
    if (cache) void keep(cache, key, m, parts);
  }
  const info = JSON.parse(meta) as Record<string, string>;
  post({ type: "ready", meta: info, timings: { totalMs: performance.now() - t0, fromLocalCopy, downloadedBytes } });
}

// ------------------------------------------------------------------ messages

let ready = false;
const waiting: ToWorker[] = [];
/** Messages are handled strictly in order. */
let queue: Promise<void> = Promise.resolve();

async function handle(msg: ToWorker) {
  if (msg.type === "call") {
    if (msg.cmd.startsWith("user.") && userStale) await openUser();
    const json = dispatch_json(msg.cmd, msg.args);
    // Keys come out sorted, so a success ends with "ok":true.
    if (USER_WRITES.has(msg.cmd) && json.endsWith('"ok":true}')) persistUser();
    post({ type: "reply", id: msg.id, json });
  } else if (msg.type === "mcp") {
    post({ type: "reply", id: msg.id, json: mcp_json(msg.message) });
  }
}

function enqueue(msg: ToWorker) {
  queue = queue.then(() => handle(msg)).catch((err) => console.error(err));
}

ctx.onmessage = (e: MessageEvent<ToWorker>) => {
  const msg = e.data;
  if (msg.type === "boot") {
    boot(msg.dataUrl).then(
      () => {
        ready = true;
        for (const w of waiting.splice(0)) enqueue(w);
      },
      (err: unknown) => {
        const message = err instanceof Error ? err.message : String(err);
        progress({ phase: "failed", loaded: 0, total: 0, message });
      },
    );
    return;
  }
  if (!ready) waiting.push(msg);
  else enqueue(msg);
};
