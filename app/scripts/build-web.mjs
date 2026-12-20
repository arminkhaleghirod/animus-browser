// Builds the static web version of Animus Browser into app/dist-web/.
//
//   pnpm -C app build:web
//
// 1. Compiles crates/lore-web (lore-core plus SQLite) to wasm32-unknown-unknown and runs
//    wasm-bindgen on it (output in src-tauri/target/web/pkg).
// 2. Builds the interface with Vite in web mode (relative paths, VITE_TARGET=web).
// 3. Splits resources/lore.db into gzip parts of at most 20 MB under dist-web/data/, with
//    manifest.json, and copies resources/media/commons/ to dist-web/media/commons/.
//
// Needs: the wasm32-unknown-unknown Rust target, wasm-bindgen-cli at the version in Cargo.lock,
// and a C compiler for wasm32 (SQLite is C). It uses $CC_wasm32_unknown_unknown if set, else
// clang from PATH, else zig (from $ZIG, PATH, or `pip install ziglang`) through tools/web/zigcc.

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";

const appDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const rootDir = path.resolve(appDir, "..");
const tauriDir = path.join(appDir, "src-tauri");
const targetDir = path.join(tauriDir, "target", "web");
const pkgDir = path.join(targetDir, "pkg");
const outDir = path.join(appDir, "dist-web");
const dbPath = process.env.ANIMUS_LORE_DB || path.join(tauriDir, "resources", "lore.db");
const mediaDir = path.join(tauriDir, "resources", "media", "commons");

/** Raw bytes per part. Each part is gzipped on its own, so its file is never larger than this. */
const PART_RAW = 16 * 1024 * 1024;
const PART_LIMIT = 20 * 1000 * 1000;

const exe = process.platform === "win32" ? ".exe" : "";
const args = new Set(process.argv.slice(2));

function run(cmd, argv, opts = {}) {
  console.log(`> ${path.basename(cmd)} ${argv.join(" ")}`);
  const r = spawnSync(cmd, argv, { stdio: "inherit", ...opts });
  if (r.error) throw new Error(`could not run ${cmd}: ${r.error.message}`);
  if (r.status !== 0) throw new Error(`${path.basename(cmd)} failed (exit ${r.status})`);
}

function which(name) {
  const dirs = (process.env.PATH || "").split(path.delimiter);
  const exts = process.platform === "win32" ? [".exe", ".cmd", ""] : [""];
  for (const d of dirs) for (const e of exts) {
    const p = path.join(d, name + e);
    if (d && fs.existsSync(p) && fs.statSync(p).isFile()) return p;
  }
  return null;
}

/** Environment that gives cc-rs a C compiler and archiver for wasm32-unknown-unknown. */
function wasmCcEnv() {
  if (process.env.CC_wasm32_unknown_unknown) return {};
  const clang = which("clang");
  const llvmAr = which("llvm-ar");
  if (clang && llvmAr) return { CC_wasm32_unknown_unknown: clang, AR_wasm32_unknown_unknown: llvmAr };

  let zig = process.env.ZIG || which("zig");
  if (!zig) {
    for (const py of ["python", "python3", "py"]) {
      const r = spawnSync(py, ["-c", "import ziglang, os; print(os.path.join(os.path.dirname(ziglang.__file__), 'zig'))"], {
        encoding: "utf8",
      });
      if (r.status === 0 && r.stdout.trim()) {
        zig = r.stdout.trim() + exe;
        break;
      }
    }
  }
  if (!zig || !fs.existsSync(zig)) {
    throw new Error(
      "No C compiler for wasm32 was found. Install LLVM (clang and llvm-ar on PATH), or zig, or run `pip install ziglang`.",
    );
  }
  // Build the small shim that turns cc-rs's calls into `zig cc` and `zig ar`.
  const hostTarget = path.join(targetDir, "host");
  run("cargo", ["build", "--release", "--quiet", "--manifest-path", path.join(rootDir, "tools", "web", "zigcc", "Cargo.toml")], {
    env: { ...process.env, CARGO_TARGET_DIR: hostTarget },
  });
  const cc = path.join(hostTarget, "release", `zigcc${exe}`);
  const ar = path.join(hostTarget, "release", `zigar${exe}`);
  fs.copyFileSync(cc, ar);
  return { ZIG: zig, CC_wasm32_unknown_unknown: cc, AR_wasm32_unknown_unknown: ar };
}

function lockedVersion(crate) {
  const lock = fs.readFileSync(path.join(tauriDir, "Cargo.lock"), "utf8");
  const m = lock.match(new RegExp(`name = "${crate}"\\r?\\nversion = "([^"]+)"`));
  return m ? m[1] : null;
}

function buildCore() {
  const env = {
    ...process.env,
    ...wasmCcEnv(),
    CARGO_TARGET_DIR: targetDir,
    // The workspace's release profile strips symbols, which also drops the section wasm-bindgen
    // reads the enabled wasm features from.
    CARGO_PROFILE_RELEASE_STRIP: "false",
  };
  run("cargo", ["build", "-p", "lore-web", "--target", "wasm32-unknown-unknown", "--release", "--manifest-path", path.join(tauriDir, "Cargo.toml")], {
    env,
  });

  const want = lockedVersion("wasm-bindgen");
  const bindgen = which("wasm-bindgen");
  const have = bindgen ? spawnSync(bindgen, ["--version"], { encoding: "utf8" }).stdout.trim().split(" ")[1] : null;
  if (!bindgen || have !== want) {
    throw new Error(
      `wasm-bindgen ${want} is needed (found ${have ?? "none"}). Install it with: cargo install wasm-bindgen-cli --version ${want} --locked`,
    );
  }
  fs.rmSync(pkgDir, { recursive: true, force: true });
  run(bindgen, [
    "--target",
    "web",
    "--out-dir",
    pkgDir,
    path.join(targetDir, "wasm32-unknown-unknown", "release", "lore_web.wasm"),
  ]);
  const opt = which("wasm-opt");
  if (opt) {
    const wasm = path.join(pkgDir, "lore_web_bg.wasm");
    run(opt, ["-O3", "--enable-bulk-memory", "--enable-nontrapping-float-to-int", "--enable-sign-ext", "--enable-mutable-globals", wasm, "-o", wasm]);
  }
}

function buildInterface() {
  run(process.execPath, [path.join(appDir, "node_modules", "vite", "bin", "vite.js"), "build", "--mode", "web"], {
    cwd: appDir,
    env: { ...process.env, VITE_TARGET: "web" },
  });
}

async function readMeta(file) {
  const { DatabaseSync } = await import("node:sqlite");
  const db = new DatabaseSync(file, { readOnly: true });
  const rows = db.prepare("SELECT key, value FROM meta").all();
  db.close();
  return Object.fromEntries(rows.map((r) => [r.key, String(r.value)]));
}

const sha = (buf) => createHash("sha256").update(buf).digest("hex");

async function packData() {
  const db = fs.readFileSync(dbPath);
  const meta = await readMeta(dbPath);
  const version = `${meta.schema_version ?? "0"}-${meta.built_at ?? sha(db).slice(0, 16)}`;
  // Part names carry the version, so a host or proxy can never pair a new manifest with old parts.
  const tag = sha(Buffer.from(version)).slice(0, 10);
  const dataDir = path.join(outDir, "data");
  fs.mkdirSync(dataDir, { recursive: true });

  const parts = [];
  for (let offset = 0, i = 1; offset < db.length; offset += PART_RAW, i++) {
    const raw = db.subarray(offset, Math.min(db.length, offset + PART_RAW));
    const gz = zlib.gzipSync(raw, { level: 9 });
    if (gz.length > PART_LIMIT) throw new Error(`part ${i} is ${gz.length} bytes, over the limit`);
    const name = `lore-${tag}-${String(i).padStart(2, "0")}.gz`;
    fs.writeFileSync(path.join(dataDir, name), gz);
    parts.push({ name, size: gz.length, sha256: sha(gz), offset, rawSize: raw.length });
  }
  const manifest = {
    format: 1,
    version,
    size: db.length,
    sha256: sha(db),
    compressedSize: parts.reduce((n, p) => n + p.size, 0),
    parts,
  };
  fs.writeFileSync(path.join(dataDir, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
  return manifest;
}

function copyMedia() {
  const dest = path.join(outDir, "media", "commons");
  fs.mkdirSync(dest, { recursive: true });
  let n = 0;
  let bytes = 0;
  for (const f of fs.readdirSync(mediaDir)) {
    const src = path.join(mediaDir, f);
    if (!fs.statSync(src).isFile()) continue;
    fs.copyFileSync(src, path.join(dest, f));
    n++;
    bytes += fs.statSync(src).size;
  }
  return { n, bytes };
}

function dirSize(dir) {
  let n = 0;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    n += e.isDirectory() ? dirSize(p) : fs.statSync(p).size;
  }
  return n;
}

const mb = (n) => `${(n / 1e6).toFixed(1)} MB`;

async function main() {
  if (!fs.existsSync(dbPath)) throw new Error(`lore database not found at ${dbPath}`);
  if (!args.has("--skip-core")) buildCore();
  else if (!fs.existsSync(path.join(pkgDir, "lore_web.js"))) throw new Error("--skip-core given but the core was never built");
  buildInterface();
  const m = await packData();
  const media = copyMedia();
  // GitHub Pages: serve files as they are.
  fs.writeFileSync(path.join(outDir, ".nojekyll"), "");

  const assets = dirSize(path.join(outDir, "assets"));
  console.log("\nWeb build written to app/dist-web/");
  console.log(`  archive  ${m.parts.length} parts, ${mb(m.compressedSize)} compressed (${mb(m.size)} unpacked), version ${m.version}`);
  console.log(`  app      ${mb(assets)} (scripts, styles, fonts, core)`);
  console.log(`  images   ${media.n} files, ${mb(media.bytes)}, loaded only when shown`);
  console.log(`  total    ${mb(dirSize(outDir))}`);
}

main().catch((err) => {
  console.error(`\nbuild:web failed: ${err.message}`);
  process.exit(1);
});
