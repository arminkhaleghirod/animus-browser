// Launches the built desktop app, drives its window over the WebView2 debugging port, and reports
// what it finds. This is the end-to-end check of the packaged app: bundled database, bundled images,
// the Rust commands behind the window, and the screens that sit on them.
//
// Usage: node tools/dev/app_check.mjs <path-to-exe> <out-dir> [--port 9333] [--keep]
//
// Needs Node 22 or later (built-in WebSocket and fetch). Exits 0 when every check passes.

import { spawn } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const args = process.argv.slice(2);
const exe = args[0];
const outDir = resolve(args[1] ?? "app-check");
const port = Number(args.includes("--port") ? args[args.indexOf("--port") + 1] : 9333);
const keep = args.includes("--keep");
// A folder holding <entity id>/<image> to stand in for the reader's captures folder.
const capturesDir = args.includes("--captures") ? resolve(args[args.indexOf("--captures") + 1]) : null;
const openFolder = args.includes("--open-folder");
// Ask the assistant one real question. Needs Claude Code signed in on this PC, and uses its allowance.
const askAssistant = args.includes("--assistant");
if (!exe) {
  console.error("usage: node tools/dev/app_check.mjs <path-to-exe> <out-dir> [--port 9333] [--keep]");
  process.exit(2);
}
mkdirSync(outDir, { recursive: true });
// Every run starts as a first-time reader: the check's own user database is thrown away.
for (const tail of ["", "-shm", "-wal"]) rmSync(join(outDir, "check-user.db" + tail), { force: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const record = (name, ok, detail = "") => {
  results.push({ name, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? "  " + detail : ""}`);
};

const child = spawn(resolve(exe), [], {
  env: {
    ...process.env,
    WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port}`,
    // Its own browser profile: a copy of the app that is already open keeps its profile to itself,
    // and WebView2 refuses a second process that asks for different browser options on the same one.
    WEBVIEW2_USER_DATA_FOLDER: join(outDir, "webview-profile"),
    // Its own user database too, so the check never touches the reader's theme, progress or history.
    ANIMUS_USER_DB: join(outDir, "check-user.db"),
    ...(capturesDir ? { ANIMUS_CAPTURES_DIR: capturesDir } : {}),
  },
  stdio: "ignore",
  detached: false,
});
let exited = null;
child.on("exit", (code) => (exited = code));

async function target() {
  for (let i = 0; i < 80; i++) {
    if (exited !== null) throw new Error(`the app exited early with code ${exited}`);
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      const page = list.find((t) => t.type === "page" && t.webSocketDebuggerUrl);
      if (page) return page;
    } catch {
      /* not listening yet */
    }
    await sleep(250);
  }
  throw new Error("no window appeared on the debugging port within 20 s");
}

function connect(url) {
  return new Promise((resolveWs, reject) => {
    const ws = new WebSocket(url);
    let id = 0;
    const waiting = new Map();
    ws.onopen = () =>
      resolveWs({
        send(method, params = {}) {
          return new Promise((res, rej) => {
            const n = ++id;
            waiting.set(n, { res, rej });
            ws.send(JSON.stringify({ id: n, method, params }));
          });
        },
        close: () => ws.close(),
      });
    ws.onerror = (e) => reject(new Error("could not connect to the window: " + (e.message ?? "socket error")));
    ws.onmessage = (ev) => {
      const msg = JSON.parse(ev.data);
      const w = waiting.get(msg.id);
      if (!w) return;
      waiting.delete(msg.id);
      if (msg.error) w.rej(new Error(msg.error.message));
      else w.res(msg.result);
    };
  });
}

async function main() {
  const page = await target();
  const cdp = await connect(page.webSocketDebuggerUrl);
  await cdp.send("Page.enable");
  await cdp.send("Runtime.enable");

  /** Evaluate an expression in the window; promises are awaited and the value comes back as JSON. */
  const evaluate = async (expression) => {
    const r = await cdp.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    return r.result.value;
  };
  const until = async (expression, ms = 15000) => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      try {
        if (await evaluate(expression)) return true;
      } catch {
        /* the page may be between documents */
      }
      await sleep(200);
    }
    return false;
  };
  const shot = async (name) => {
    const r = await cdp.send("Page.captureScreenshot", { format: "png" });
    writeFileSync(join(outDir, name + ".png"), Buffer.from(r.data, "base64"));
  };
  const go = async (hash, ready) => {
    await evaluate(`location.hash = ${JSON.stringify(hash)}`);
    const ok = await until(ready);
    await sleep(700); // let the scan-in motion finish before the picture
    return ok;
  };
  const invoke = (cmd, a) =>
    evaluate(
      `window.__TAURI_INTERNALS__.invoke("lore", { cmd: ${JSON.stringify(cmd)}, args: ${JSON.stringify(a)} })` +
        `.then((v) => JSON.stringify(v))`,
    ).then((s) => JSON.parse(s));

  // 1. The window loads the bundled interface.
  const loaded = await until(`document.querySelector("#root")?.children.length > 0`);
  record("window renders the interface", loaded, await evaluate("location.href"));
  record("runs inside Tauri", await evaluate(`typeof window.__TAURI_INTERNALS__?.invoke === "function"`));

  // 1b. A new reader is asked about spoilers once, in a popup, and the answer sets the clearance.
  try {
    const asked = await until(`document.querySelector("dialog.firstrun[open]") !== null`, 8000);
    record("first open asks about spoilers", asked);
    if (asked) {
      await shot("first-open");
      await evaluate(`[...document.querySelectorAll("dialog.firstrun button")].find((b) => /hide spoilers/i.test(b.textContent)).click()`);
      const closed = await until(`document.querySelector("dialog.firstrun") === null`, 5000);
      const state = await invoke("user.get", {});
      record("the answer sets the clearance and closes the popup", closed && state?.spoilerMode === "gated", `spoilerMode=${state?.spoilerMode}`);
    }
  } catch (e) {
    record("first open asks about spoilers", false, String(e.message ?? e));
  }

  // 2. The bundled database answers through the Rust command.
  try {
    const stats = await invoke("stats", {});
    const written = stats.full ?? stats.entitiesFull ?? stats.counts?.full;
    record("bundled database answers", true, JSON.stringify(stats).slice(0, 220));
    void written;
  } catch (e) {
    record("bundled database answers", false, String(e.message ?? e));
  }

  // 3. A lookup, a search and a scoped list straight through the command layer.
  try {
    const ezio = await invoke("entity.get", { id: "ezio-auditore-da-firenze" });
    record("entity.get returns a written profile", ezio?.status === "full" && ezio.sections?.length > 0, `${ezio?.name}, ${ezio?.sections?.length} sections, ${ezio?.moments?.length} moments`);
  } catch (e) {
    record("entity.get returns a written profile", false, String(e.message ?? e));
  }
  try {
    const found = await invoke("search", { q: "apple of eden", limit: 5 });
    record("search returns hits", (found?.hits?.length ?? 0) > 0, `${found?.hits?.length} hits, first: ${found?.hits?.[0]?.title ?? found?.hits?.[0]?.name ?? ""}`);
  } catch (e) {
    record("search returns hits", false, String(e.message ?? e));
  }
  try {
    const world = await invoke("media.world", { id: "assassin-s-creed-ii" });
    record("a game opens as its own world", Boolean(world), Object.keys(world ?? {}).join(","));
  } catch (e) {
    record("a game opens as its own world", false, String(e.message ?? e));
  }
  try {
    const caps = await invoke("captures.list", { entityId: "florence" });
    record("captures folder resolves", typeof caps?.folder === "string", caps?.folder);
  } catch (e) {
    record("captures folder resolves", false, String(e.message ?? e));
  }

  // 4. The screens.
  const screens = [
    ["home", "#/", `document.querySelector(".file__sheet h1") !== null`],
    ["saga", "#/saga", `document.querySelectorAll("a[href*='/saga/']").length > 0`],
    ["chapter", "#/saga/tour-assassin-s-creed-ii", `document.querySelectorAll(".prose p").length > 2`],
    ["file-ezio", "#/file/ezio-auditore-da-firenze", `document.querySelector("h1")?.textContent.includes("Ezio")`],
    ["world-ac2", "#/file/assassin-s-creed-ii", `document.querySelector("h1")?.textContent.includes("Assassin")`],
    ["files", "#/files", `document.querySelectorAll("a[href*='/file/']").length > 5`],
    ["network", "#/network?focus=ezio-auditore-da-firenze", `document.querySelectorAll("svg circle, svg path, canvas").length > 5`],
    ["timeline", "#/timeline", `document.querySelector(".file__sheet h1") !== null`],
    ["search", "#/search?q=apple", `document.querySelectorAll("a[href*='/file/'], a[href*='/saga/']").length > 2`],
    ["about", "#/about", `document.querySelector(".file__sheet h1") !== null`],
  ];
  for (const [name, hash, ready] of screens) {
    const ok = await go(hash, ready);
    await shot(name);
    const errorShown = await evaluate(`document.querySelector(".file__notice") !== null`);
    record(`screen: ${name}`, ok && !errorShown, ok ? "" : "its content never appeared");
  }

  // 4b. Inside a chapter the story bar leads on to the next chapter, and a linked file leads back.
  try {
    await go("#/saga/tour-assassin-s-creed-ii", `document.querySelector(".storybar") !== null`);
    const next = await evaluate(`document.querySelector(".storybar__turn--next")?.getAttribute("href") ?? ""`);
    record("a chapter offers the next chapter", /saga\/tour-/.test(next), next);
    await evaluate(`document.querySelector("#memory-02 .prose a").click()`);
    const back = await until(`document.querySelector(".storybar--return a") !== null`, 6000);
    const href = back ? await evaluate(`document.querySelector(".storybar--return a").getAttribute("href")`) : "";
    record("a linked file offers the way back to the memory", back && /at=02/.test(href), href);
    await shot("back-to-the-story");
  } catch (e) {
    record("story bar", false, String(e.message ?? e));
  }

  // 5. A bundled image loads through the app's own media route. Exhibits load lazily, so bring
  //    the picture into view first, and ask the route for the bytes directly as well.
  await go("#/file/leonardo-da-vinci", `document.querySelector("h1")?.textContent.includes("Leonardo")`);
  const isStored = `(i) => /media/.test(new URL(i.src).host + new URL(i.src).protocol) && !/wikia|fandom/.test(i.src)`;
  await evaluate(`[...document.querySelectorAll("img")].find(${isStored})?.scrollIntoView({ block: "center" })`);
  const stored = await until(`[...document.querySelectorAll("img")].some((i) => (${isStored})(i) && i.complete && i.naturalWidth > 0)`, 8000);
  const srcs = await evaluate(`JSON.stringify([...document.querySelectorAll("img")].map((i) => [i.src.slice(0, 90), i.naturalWidth]))`);
  record("a bundled image shows on its file", stored, srcs.slice(0, 300));
  await sleep(500);
  await shot("file-leonardo-exhibit");
  // An image outside the media folder must not come back. The route is cross-origin to the page, so
  // this is asked the way the page asks: as an image, which either decodes or fails.
  try {
    const leak = await evaluate(
      `new Promise((res) => { const base = [...document.querySelectorAll("img")].find(${isStored}).src; ` +
        `const probe = new Image(); probe.onload = () => res("loaded"); probe.onerror = () => res("refused"); ` +
        `probe.src = base.slice(0, base.indexOf("commons/") + 8) + "..%2f..%2f..%2f..%2f..%2ficons%2f128x128.png"; setTimeout(() => res("no answer"), 4000); })`,
    );
    record("the media route refuses a path that climbs out of its folder", leak !== "loaded", leak);
  } catch (e) {
    record("the media route refuses a path that climbs out of its folder", false, String(e.message ?? e));
  }

  // 5b. The reader's own screenshots: an image dropped in an entry's folder shows on that entry's file.
  if (capturesDir) {
    try {
      const caps = await invoke("captures.list", { entityId: "florence" });
      record("a dropped capture is listed", caps?.files?.length > 0, `${caps?.folder} -> ${JSON.stringify(caps?.files)}`.slice(0, 260));
      await go("#/file/florence", `document.querySelector("h1")?.textContent.includes("Florence")`);
      const mine = `(i) => decodeURIComponent(i.src).includes("capture/")`;
      await until(`[...document.querySelectorAll("img")].some(${mine})`, 8000);
      await evaluate(`[...document.querySelectorAll("img")].find(${mine})?.scrollIntoView({ block: "center" })`);
      const shown = await until(`[...document.querySelectorAll("img")].some((i) => (${mine})(i) && i.complete && i.naturalWidth > 0)`, 8000);
      record("a dropped capture shows on its file", shown, await evaluate(`[...document.querySelectorAll("img")].filter(${mine}).map((i) => i.src + " " + i.naturalWidth).join(" | ")`));
      await sleep(400);
      await shot("file-florence-captures");
      if (openFolder) {
        const opened = await evaluate(`window.__TAURI_INTERNALS__.invoke("open_captures_folder", { entityId: "florence" })`);
        record("the folder button opens the entry's folder", typeof opened === "string" && opened.length > 0, String(opened));
      }
    } catch (e) {
      record("captures on a file", false, String(e.message ?? e));
    }
  }

  // 5c. The assistant answers a real question from the archive and opens the entry it is asked for.
  if (askAssistant) {
    try {
      await go("#/", `document.querySelector(".file__sheet h1") !== null`);
      await evaluate(`[...document.querySelectorAll("button")].find((b) => /^ask$/i.test(b.textContent.trim()) || /Ask the archive/i.test((b.getAttribute("aria-label") ?? "") + (b.title ?? ""))).click()`);
      await until(`document.querySelector("textarea") !== null`, 5000);
      await evaluate(
        `(() => { const t = document.querySelector("textarea"); const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set; ` +
          `set.call(t, "Who was Ezio Auditore's father? Open his file."); t.dispatchEvent(new Event("input", { bubbles: true })); ` +
          `t.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); })()`,
      );
      const opened = await until(`location.hash.includes("giovanni-auditore")`, 150000);
      await sleep(4000);
      const text = await evaluate(`document.body.innerText`);
      const failed = /could not be found|not answering|not signed in/i.test(text);
      // While the answer is still streaming the drawer lists its steps; once done it counts the lookups.
      const looked = /LOOKUP|SEARCHING THE ARCHIVE|PULLING FILE/i.test(text);
      record("the assistant answers from the archive and opens the file", opened && !failed && looked, opened ? await evaluate("location.hash") : text.slice(-300));
      await shot("assistant");
    } catch (e) {
      record("the assistant answers from the archive and opens the file", false, String(e.message ?? e));
    }
  }

  // 6. Night theme, then back.
  try {
    await evaluate(`window.__TAURI_INTERNALS__.invoke("lore", { cmd: "user.setSetting", args: { key: "theme", value: "night" } }).then(() => location.reload())`);
    await until(`document.documentElement.dataset.theme === "night" || document.documentElement.getAttribute("data-theme") === "night"`, 8000);
    await sleep(900);
    await shot("file-leonardo-night");
    const theme = await evaluate(`document.documentElement.getAttribute("data-theme")`);
    record("night theme applies and is remembered across a reload", theme === "night", `data-theme=${theme}`);
    await evaluate(`window.__TAURI_INTERNALS__.invoke("lore", { cmd: "user.setSetting", args: { key: "theme", value: "lab" } }).then(() => true)`);
  } catch (e) {
    record("night theme applies and is remembered across a reload", false, String(e.message ?? e));
  }

  cdp.close();
}

let failed = false;
try {
  await main();
} catch (e) {
  failed = true;
  record("check run", false, String(e.message ?? e));
} finally {
  if (!keep && exited === null) child.kill();
}

const bad = results.filter((r) => !r.ok);
writeFileSync(join(outDir, "report.json"), JSON.stringify(results, null, 2));
console.log(`\n${results.length - bad.length} of ${results.length} checks passed. Pictures and report in ${outDir}`);
process.exit(bad.length > 0 || failed ? 1 : 0);
