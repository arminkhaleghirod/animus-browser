import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import process from "node:process";
import { fileURLToPath } from "node:url";

const host = process.env.TAURI_DEV_HOST;

// Where the Rust dev bridge listens (cargo run -p lore-core --features devserver --bin devserver).
// It lets the interface run in an ordinary browser against the real Rust queries.
const devBridge = process.env.ANIMUS_DEV_BRIDGE ?? "http://127.0.0.1:1430";

// The web build's core: wasm-bindgen output of crates/lore-web, written by scripts/build-web.mjs.
const loreWebPkg = fileURLToPath(new URL("./src-tauri/target/web/pkg", import.meta.url));
// Every other build never loads it, but points the name at a stub so it always resolves.
const loreWebStub = fileURLToPath(new URL("./src/web/stub", import.meta.url));

/**
 * Web build only: a plain notice in the page itself for browsers too old to run the bundle at
 * all (no module scripts), so they never show a blank page. Newer browsers missing a feature
 * get the same message from src/web/Boot.tsx.
 */
function webFallback(): Plugin {
  const notice =
    '<p id="no-run" style="font:17px/1.6 Georgia,serif;max-width:40rem;margin:4rem auto;padding:0 1rem">' +
    "This archive runs entirely in your browser, and this browser cannot run it. " +
    "Open this page in a current version of Chrome, Edge, Firefox or Safari.</p>";
  return {
    name: "animus-web-fallback",
    transformIndexHtml(html) {
      return html
        .replace(
          '<div id="root"></div>',
          `<div id="root"><noscript>${notice.replace("this browser cannot run it", "it needs JavaScript turned on")}</noscript></div>` +
            // Module scripts never run in a browser without them; this classic one does.
            `<script nomodule>document.getElementById("root").innerHTML=${JSON.stringify(notice)};</script>`,
        );
    },
  };
}

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  const web = mode === "web" || process.env.VITE_TARGET === "web";
  return {
    plugins: [react(), ...(web ? [webFallback()] : [])],

    // The web build is served from any path (a GitHub Pages project site lives under /repo/),
    // so every asset URL is relative. The hash router copes with that already.
    base: web ? "./" : "/",
    // `import.meta.env.VITE_TARGET === "web"` (and `onWeb` in lib/api.ts) folds to a constant, so
    // the other builds drop the web code.
    define: { "import.meta.env.VITE_TARGET": JSON.stringify(web ? "web" : process.env.VITE_TARGET ?? "") },
    build: web ? { outDir: "dist-web", emptyOutDir: true, target: "es2022" } : undefined,
    worker: { format: "es" as const },
    resolve: {
      alias: [{ find: /^@lore-web\/(.*)$/, replacement: `${web ? loreWebPkg : loreWebStub}/$1` }],
    },

    // Vite options tailored for Tauri development and only applied in `tauri dev` or `tauri build`
    //
    // 1. prevent Vite from obscuring rust errors
    clearScreen: false,
    // 2. tauri expects a fixed port, fail if that port is not available
    server: {
      port: 1420,
      strictPort: true,
      host: host || false,
      hmr: host
        ? {
            protocol: "ws",
            host,
            port: 1421,
          }
        : undefined,
      watch: {
        // 3. tell Vite to ignore watching `src-tauri`
        ignored: ["**/src-tauri/**"],
      },
      proxy: {
        "/api": devBridge,
        "/media": devBridge,
        // The assistant streams each answer as NDJSON; the proxy passes chunks through as they come.
        "/assist": devBridge,
      },
    },
  };
});
