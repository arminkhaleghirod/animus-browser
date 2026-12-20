// End-to-end check of the static web build (app/dist-web). Serves it with a plain static file
// server, opens it in headless Edge with a fresh profile over the DevTools protocol, and checks
// that the archive downloads and opens, that the core in the browser answers exactly as the dev
// bridge does, and that the reader's state, the local copy, images and sub-path serving work.
//
// Usage: node tools/dev/web_check.mjs [out-dir] [--port 1440] [--cdp 9340] [--bridge http://127.0.0.1:1430]
//        [--edge <path to msedge.exe>] [--keep]
//
// Needs Node 22 or later (built-in WebSocket and fetch) and a dev bridge running on the same
// lore database for the parity checks. Writes report.json, report.txt and screenshots to the
// out folder (default app-check/web). Exits 0 when every check passes.

import { spawn } from "node:child_process";
import { createReadStream, existsSync, mkdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import http from "node:http";
import { extname, join, normalize, resolve, sep } from "node:path";

const argv = process.argv.slice(2);
const opt = (name, dflt) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : dflt);
const outDir = resolve(argv[0] && !argv[0].startsWith("--") ? argv[0] : "app-check/web");
const port = Number(opt("--port", 1440));
const cdpPort = Number(opt("--cdp", 9340));
const bridge = opt("--bridge", "http://127.0.0.1:1430");
const keep = argv.includes("--keep");
const siteDir = resolve(import.meta.dirname, "..", "..", "app", "dist-web");
const edgeCandidates = [
  opt("--edge", ""),
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  "C:/Program Files/Microsoft/Edge/Application/msedge.exe",
].filter(Boolean);
const edge = edgeCandidates.find((p) => existsSync(p));
if (!existsSync(join(siteDir, "index.html"))) {
  console.error("app/dist-web is missing; run pnpm -C app build:web first");
  process.exit(2);
}
if (!edge) {
  console.error("Microsoft Edge was not found; pass --edge <path>");
  process.exit(2);
}
mkdirSync(outDir, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const timings = {};
const record = (name, ok, detail = "") => {
  results.push({ name, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? "  " + detail : ""}`);
};

// ------------------------------------------------------------------ static server

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".wasm": "application/wasm",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".gz": "application/gzip",
};
/** Requests seen by the server, newest last: [path, status]. */
const served = [];
/** Serve the site at "/" and again under "/sub/dir/". Under /enc/ the parts go out with
 *  Content-Encoding: gzip, as some hosts do, so the browser unpacks them before the page sees them. */
const server = http.createServer((req, res) => {
  let p = decodeURIComponent(new URL(req.url, "http://x").pathname);
  let encode = false;
  if (p.startsWith("/sub/dir/")) p = p.slice("/sub/dir".length);
  else if (p.startsWith("/enc/")) {
    p = p.slice("/enc".length);
    encode = true;
  }
  if (p.endsWith("/")) p += "index.html";
  const file = normalize(join(siteDir, p));
  if (!file.startsWith(siteDir + sep) || !existsSync(file) || !statSync(file).isFile()) {
    served.push([req.url, 404]);
    res.writeHead(404, { "content-type": "text/plain" }).end("not found");
    return;
  }
  served.push([req.url, 200]);
  const headers = { "content-type": TYPES[extname(file)] ?? "application/octet-stream", "cache-control": "no-cache" };
  if (encode && extname(file) === ".gz") {
    headers["content-type"] = "application/octet-stream";
    headers["content-encoding"] = "gzip";
  }
  res.writeHead(200, headers);
  createReadStream(file).pipe(res);
});
await new Promise((r) => server.listen(port, "127.0.0.1", r));
const site = `http://127.0.0.1:${port}/`;

// ------------------------------------------------------------------ browser

const profile = join(outDir, "edge-profile");
rmSync(profile, { recursive: true, force: true });
const browser = spawn(
  edge,
  [
    "--headless=new",
    `--remote-debugging-port=${cdpPort}`,
    `--user-data-dir=${profile}`,
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-extensions",
    "--window-size=1440,900",
    "about:blank",
  ],
  { stdio: "ignore" },
);

function connect(url) {
  return new Promise((ok, fail) => {
    const ws = new WebSocket(url);
    let id = 0;
    const waiting = new Map();
    const listeners = [];
    ws.onopen = () =>
      ok({
        send(method, params = {}) {
          return new Promise((res, rej) => {
            const n = ++id;
            waiting.set(n, { res, rej });
            ws.send(JSON.stringify({ id: n, method, params }));
          });
        },
        on: (fn) => listeners.push(fn),
        close: () => ws.close(),
      });
    ws.onerror = () => fail(new Error("could not connect to Edge"));
    ws.onmessage = (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id === undefined) return listeners.forEach((fn) => fn(msg));
      const w = waiting.get(msg.id);
      if (!w) return;
      waiting.delete(msg.id);
      if (msg.error) w.rej(new Error(msg.error.message));
      else w.res(msg.result);
    };
  });
}

async function pageTarget() {
  for (let i = 0; i < 80; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${cdpPort}/json/list`)).json();
      const page = list.find((t) => t.type === "page" && t.webSocketDebuggerUrl);
      if (page) return page;
    } catch {
      /* not up yet */
    }
    await sleep(250);
  }
  throw new Error("Edge did not open a debugging port within 20 s");
}

// ------------------------------------------------------------------ comparison

/** Field-by-field differences between two JSON values, as "path: a != b" lines. */
function diff(a, b, path = "$", out = []) {
  if (out.length > 20) return out;
  if (typeof a !== typeof b || Array.isArray(a) !== Array.isArray(b) || (a === null) !== (b === null)) {
    out.push(`${path}: ${JSON.stringify(a)?.slice(0, 80)} != ${JSON.stringify(b)?.slice(0, 80)}`);
  } else if (Array.isArray(a)) {
    if (a.length !== b.length) out.push(`${path}: length ${a.length} != ${b.length}`);
    for (let i = 0; i < Math.min(a.length, b.length); i++) diff(a[i], b[i], `${path}[${i}]`, out);
  } else if (a && typeof a === "object") {
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
      if (!(k in a)) out.push(`${path}.${k}: missing on the web`);
      else if (!(k in b)) out.push(`${path}.${k}: missing on the bridge`);
      else diff(a[k], b[k], `${path}.${k}`, out);
    }
  } else if (a !== b) {
    out.push(`${path}: ${JSON.stringify(a)?.slice(0, 80)} != ${JSON.stringify(b)?.slice(0, 80)}`);
  }
  return out;
}

// ------------------------------------------------------------------ the run

async function main() {
  const page = await pageTarget();
  const cdp = await connect(page.webSocketDebuggerUrl);
  await cdp.send("Page.enable");
  await cdp.send("Runtime.enable");
  await cdp.send("Network.enable");
  await cdp.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  const requests = [];
  cdp.on((m) => {
    if (m.method === "Network.requestWillBeSent") requests.push(m.params.request.url);
  });
  const errors = [];
  cdp.on((m) => {
    if (m.method === "Runtime.exceptionThrown") errors.push(m.params.exceptionDetails?.exception?.description ?? "exception");
  });

  const evaluate = async (expression) => {
    const r = await cdp.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    return r.result.value;
  };
  const until = async (expression, ms = 30000, every = 50) => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      try {
        if (await evaluate(expression)) return true;
      } catch {
        /* between documents */
      }
      await sleep(every);
    }
    return false;
  };
  const shot = async (name) => {
    const r = await cdp.send("Page.captureScreenshot", { format: "png" });
    writeFileSync(join(outDir, name + ".png"), Buffer.from(r.data, "base64"));
  };
  /** Part files the server has sent since the last open() or reload(). Requests from the worker
   *  do not show on the page's own network log, so the server keeps count. */
  let servedMark = 0;
  const partsServed = () => served.slice(servedMark).filter(([u, st]) => st === 200 && /\/data\/lore-[^/]+\.gz$/.test(u)).length;
  const open = async (url) => {
    requests.length = 0;
    servedMark = served.length;
    await cdp.send("Page.navigate", { url });
  };
  const reload = async () => {
    requests.length = 0;
    servedMark = served.length;
    await cdp.send("Page.reload", {});
  };
  const go = async (hash, ready) => {
    await evaluate(`location.hash = ${JSON.stringify(hash)}`);
    const ok = await until(ready, 15000, 100);
    await sleep(800);
    return ok;
  };
  const webCall = (cmd, a) =>
    evaluate(`animusArchive.call(${JSON.stringify(cmd)}, ${JSON.stringify(a)}).then((v) => JSON.stringify(v))`).then(JSON.parse);
  const bridgeCall = async (cmd, a) => {
    const r = await (await fetch(`${bridge}/api/${cmd}`, { method: "POST", body: JSON.stringify(a) })).json();
    if (!r.ok) throw new Error(`bridge ${cmd}: ${r.error.message}`);
    return r.data;
  };
  /** Milliseconds since navigation start, in the page. */
  const pageNow = () => evaluate("performance.now()");
  const usable = `document.querySelector(".stage .file") !== null && !document.querySelector("[aria-busy='true']") && document.querySelector(".capsule, nav") !== null`;

  // 1. First visit: the loading sheet, the download, the archive opening.
  await open(site);
  const sheet = await until(`document.querySelector(".boot__track") !== null`, 15000, 20);
  if (sheet) {
    await until(`/Downloading/.test(document.querySelector(".boot__label")?.textContent ?? "")`, 5000, 20);
    await shot("01-loading");
  }
  record("loading sheet shows while the archive opens", sheet);
  const firstReady = await until(`window.animusArchive?.boot().phase === "ready"`, 120000);
  const boot1 = firstReady ? await evaluate("animusArchive.boot()") : null;
  const firstUsable = await until(usable, 30000);
  timings.firstLoadToUsableMs = firstUsable ? Math.round(await pageNow()) : null;
  timings.firstBootMs = boot1 ? Math.round(boot1.timings.totalMs) : null;
  const parts1 = partsServed();
  record(
    "archive downloads and opens",
    firstReady && boot1?.timings.fromLocalCopy === false && parts1 > 0,
    boot1 ? `${parts1} parts, ${(boot1.timings.downloadedBytes / 1e6).toFixed(1)} MB, version ${boot1.meta.built_at}` : "never ready",
  );

  // 2. The first-open spoiler question, and its answer stored as the clearance.
  const asked = await until(`document.querySelector("dialog.firstrun[open]") !== null`, 8000);
  if (asked) await shot("02-spoiler-question");
  let clearance = "";
  if (asked) {
    await evaluate(`[...document.querySelectorAll("dialog.firstrun button")].find((b) => /hide spoilers/i.test(b.textContent)).click()`);
    await until(`document.querySelector("dialog.firstrun") === null`, 5000);
    await sleep(300);
    clearance = (await webCall("user.get", {})).spoilerMode;
  }
  record("first-open spoiler question sets the clearance", asked && clearance === "gated", `spoilerMode=${clearance || "unset"}`);
  await shot("03-home");

  // 3. Parity with the dev bridge, field by field.
  const cases = [
    ["stats", {}],
    ["entity.get", { id: "ezio-auditore-da-firenze" }],
    ["search", { q: "apple of eden" }],
    ["media.world", { id: "assassin-s-creed-ii" }],
    ["tour.chapter", { id: "tour-assassin-s-creed-ii" }],
  ];
  let bridgeUp = true;
  try {
    await fetch(`${bridge}/health`);
  } catch {
    bridgeUp = false;
  }
  timings.commandsMs = {};
  for (const [cmd, a] of cases) {
    const t0 = await pageNow();
    const web = await webCall(cmd, a);
    timings.commandsMs[`${cmd} ${JSON.stringify(a)}`] = Math.round((await pageNow()) - t0);
    if (!bridgeUp) {
      record(`${cmd} matches the dev bridge`, false, `no dev bridge at ${bridge}`);
      continue;
    }
    const want = await bridgeCall(cmd, a);
    const d = diff(web, want);
    record(`${cmd} matches the dev bridge`, d.length === 0, d.length ? d.slice(0, 5).join("; ") : `${JSON.stringify(web).length} bytes identical`);
  }
  // A second run of the same commands, now warm.
  for (const [cmd, a] of cases) {
    const t0 = await pageNow();
    await webCall(cmd, a);
    timings.commandsMs[`${cmd} (warm)`] = Math.round((await pageNow()) - t0);
  }
  for (const [cmd, a] of [
    ["entity.list", { type: "character", limit: 50 }],
    ["timeline", {}],
    ["graph.neighbors", { id: "ezio-auditore-da-firenze" }],
  ]) {
    const t0 = await pageNow();
    try {
      await webCall(cmd, a);
      timings.commandsMs[`${cmd} ${JSON.stringify(a)}`] = Math.round((await pageNow()) - t0);
    } catch (e) {
      timings.commandsMs[`${cmd} ${JSON.stringify(a)}`] = `error: ${e.message}`;
    }
  }

  // 4. The lore tools for the assistant.
  const tools = await evaluate(`animusArchive.loreToolDefs().then((d) => d.map((t) => t.name))`);
  const found = await evaluate(`animusArchive.runLoreTool("search_lore", { query: "apple of eden" })`);
  const bad = await evaluate(`animusArchive.runLoreTool("no_such_tool", {})`);
  record(
    "lore tools answer in the page",
    tools.length === 7 && !found.isError && /\[\[apple-of-eden/.test(found.text) && bad.isError,
    `${tools.join(", ")}`,
  );

  // 5. A chapter shows the story bar.
  const chapter = await go("#/saga/tour-assassin-s-creed-ii", `document.querySelector(".storybar") !== null && document.querySelectorAll(".prose p").length > 2`);
  await shot("04-chapter");
  record("a chapter shows the story bar", chapter);

  // 6. A stored image loads, and the desktop-only captures row is absent.
  await go("#/file/adam", `[...document.images].some((i) => i.src.includes("media/commons/"))`);
  // Images below the fold load lazily; bring the first stored one into view.
  await evaluate(`[...document.images].find((i) => i.src.includes("media/commons/"))?.scrollIntoView({ block: "center" })`);
  const image = await until(
    `[...document.images].some((i) => i.src.includes("media/commons/") && i.complete && i.naturalWidth > 0)`,
    10000,
    100,
  );
  const captures = await evaluate(`document.body.innerText.includes("Your captures")`);
  await shot("05-stored-image");
  record("a stored image loads from media/commons", image, await evaluate(`[...document.images].find((i) => i.src.includes("media/commons/"))?.src ?? "none"`));
  record("no captures row on the web", !captures);

  // 7. A setting and a bookmark survive a reload; the reload opens the local copy.
  await webCall("user.setSetting", { key: "theme", value: "night" });
  await webCall("user.bookmark", { id: "adam", on: true });
  await sleep(500); // the save to IndexedDB is queued after the reply
  await evaluate(`location.hash = "#/"`);
  await sleep(300);
  await reload();
  const secondReady = await until(`window.animusArchive?.boot().phase === "ready"`, 60000);
  const second = await until(usable, 30000);
  timings.secondLoadToUsableMs = second ? Math.round(await pageNow()) : null;
  const boot2 = secondReady ? await evaluate("animusArchive.boot()") : null;
  timings.secondBootMs = boot2 ? Math.round(boot2.timings.totalMs) : null;
  const theme = await evaluate(`document.documentElement.dataset.theme`);
  const user2 = await webCall("user.get", {});
  record(
    "a setting survives a reload",
    theme === "night" && user2.settings.theme === "night" && user2.bookmarks.some((b) => b.id === "adam") && user2.spoilerMode === "gated",
    `theme=${theme}, bookmarks=${user2.bookmarks.map((b) => b.id).join(",")}, spoilerMode=${user2.spoilerMode}`,
  );
  const parts2 = partsServed();
  record(
    "second load opens the local copy without downloading the parts",
    boot2?.timings.fromLocalCopy === true && parts2 === 0,
    `fromLocalCopy=${boot2?.timings.fromLocalCopy}, part requests=${parts2}`,
  );
  await shot("06-second-load-night");
  await webCall("user.setSetting", { key: "theme", value: "lab" });

  // 8. Served from a sub-path, with a fresh archive store and the parts sent with
  //    Content-Encoding: gzip (the browser unpacks them, as on some hosts).
  await evaluate(`caches.delete("animus-archive")`);
  await open(`http://127.0.0.1:${port}/sub/dir/#/saga`);
  const subReady = await until(`window.animusArchive?.boot().phase === "ready"`, 120000);
  const subPage = await until(`document.querySelectorAll("a[href*='/saga/']").length > 0`, 20000);
  const sub404 = served.filter(([u, s]) => u.startsWith("/sub/dir/") && s === 404).map(([u]) => u);
  await shot("07-sub-path");
  record("works when served from a sub-path", subReady && subPage && sub404.length === 0, sub404.length ? `404: ${sub404.join(", ")}` : "/sub/dir/");

  await evaluate(`caches.delete("animus-archive")`);
  await open(`http://127.0.0.1:${port}/enc/#/`);
  const encReady = await until(`window.animusArchive?.boot().phase === "ready"`, 120000);
  const enc = encReady ? await evaluate(`animusArchive.call("stats", {}).then((s) => s.entities ?? Object.keys(s).length)`) : null;
  record("parts unpacked by the host still open", encReady && enc !== null, encReady ? "" : await evaluate(`document.body.innerText.slice(0, 200)`));

  record("no uncaught errors in the page", errors.length === 0, errors.slice(0, 3).join(" | "));

  // 9. A browser without WebAssembly gets a plain message, not a blank page.
  const { identifier } = await cdp.send("Page.addScriptToEvaluateOnNewDocument", { source: "delete globalThis.WebAssembly;" });
  await open(site);
  const told = await until(`/cannot open the archive/.test(document.body.innerText)`, 15000);
  await shot("08-unsupported");
  record("a browser that cannot run it gets a plain message", told);
  await cdp.send("Page.removeScriptToEvaluateOnNewDocument", { identifier });
  await cdp.send("Browser.close").catch(() => {});
  cdp.close();
}

let failed = false;
try {
  await main();
} catch (e) {
  record("run", false, String(e.stack ?? e));
  failed = true;
} finally {
  server.close();
  await sleep(500);
  if (browser.exitCode === null) browser.kill();
  await sleep(500);
  if (!keep) rmSync(join(outDir, "edge-profile"), { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
}

const ok = !failed && results.every((r) => r.ok);
const report = { when: new Date().toISOString(), ok, results, timings };
writeFileSync(join(outDir, "report.json"), JSON.stringify(report, null, 2) + "\n");
const lines = [
  `Web check ${report.when}: ${ok ? "all passed" : "FAILURES"}`,
  "",
  ...results.map((r) => `${r.ok ? "PASS" : "FAIL"}  ${r.name}${r.detail ? "  " + r.detail : ""}`),
  "",
  "Timings (ms):",
  `  first load to usable (with download)  ${timings.firstLoadToUsableMs}  (archive open after ${timings.firstBootMs})`,
  `  second load to usable (local copy)    ${timings.secondLoadToUsableMs}  (archive open after ${timings.secondBootMs})`,
  ...Object.entries(timings.commandsMs ?? {}).map(([k, v]) => `  ${k}  ${v}`),
];
writeFileSync(join(outDir, "report.txt"), lines.join("\n") + "\n");
console.log("\n" + lines.slice(-(3 + Object.keys(timings.commandsMs ?? {}).length)).join("\n"));
console.log(`\nReport and screenshots in ${outDir}`);
process.exit(ok ? 0 : 1);
