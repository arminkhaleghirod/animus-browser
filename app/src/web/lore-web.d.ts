// Types for the wasm-bindgen output of the lore-web crate (app/src-tauri/crates/lore-web).
// The build writes it to app/src-tauri/target/web/pkg; vite.config.ts maps "@lore-web" there.

declare module "@lore-web/lore_web.js" {
  export default function init(options?: { module_or_path?: string | URL | Response | BufferSource }): Promise<unknown>;
  export function lore_begin(size: number): void;
  export function lore_write(offset: number, bytes: Uint8Array): void;
  /** Opens the archive; returns the meta table as JSON text. */
  export function lore_open(): string;
  /** Opens the reader's state from saved bytes, or empty. False when saved bytes were unreadable. */
  export function user_open(saved?: Uint8Array | null): boolean;
  export function user_export(): Uint8Array;
  /** Runs one interface command; returns `{"ok":true,"data"}` or `{"ok":false,"error"}` as JSON text. */
  export function dispatch_json(cmd: string, args: string): string;
  /** One JSON-RPC message to the lore tools server; returns the reply as JSON text. */
  export function mcp_json(message: string): string;
}

declare module "@lore-web/lore_web_bg.wasm?url" {
  const url: string;
  export default url;
}
