import type { Args, CommandName, Result } from "./api-types";

/** True inside the Tauri window; false when the interface runs in a plain browser against the dev bridge. */
export const inTauri = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

/**
 * True in the static web build (`pnpm build:web`), where the Rust core runs as WebAssembly in a
 * worker and there is no server. Set at build time through `VITE_TARGET=web`.
 */
export const onWeb: boolean = import.meta.env.VITE_TARGET === "web";

export class ApiError extends Error {
  readonly code: string;
  readonly command: string;

  constructor(command: string, code: string, message: string) {
    super(message);
    this.name = "ApiError";
    this.code = code;
    this.command = command;
  }
}

type BridgeReply<T> = { ok: true; data: T } | { ok: false; error: { code: string; message: string } };

/**
 * Run one core command. In the app this is a Tauri call; in the web build it goes to the core in
 * the archive worker; in a dev browser it goes to the Rust dev bridge.
 */
export async function call<C extends CommandName>(cmd: C, args: Args<C>): Promise<Result<C>> {
  if (onWeb) {
    const { webDispatch } = await import("../web/client");
    const reply = JSON.parse(await webDispatch(cmd, JSON.stringify(args ?? {}))) as BridgeReply<Result<C>>;
    if (!reply.ok) throw new ApiError(cmd, reply.error.code, reply.error.message);
    return reply.data;
  }
  if (inTauri) {
    const { invoke } = await import("@tauri-apps/api/core");
    try {
      return await invoke<Result<C>>("lore", { cmd, args });
    } catch (err) {
      throw new ApiError(cmd, "core", typeof err === "string" ? err : String((err as Error)?.message ?? err));
    }
  }

  let res: Response;
  try {
    res = await fetch(`/api/${cmd}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(args ?? {}),
    });
  } catch {
    throw new ApiError(cmd, "bridge-offline", "The dev bridge is not running on port 1430.");
  }
  let reply: BridgeReply<Result<C>>;
  try {
    reply = (await res.json()) as BridgeReply<Result<C>>;
  } catch {
    throw new ApiError(cmd, "bridge-offline", `The dev bridge answered ${res.status} without JSON.`);
  }
  if (!reply.ok) throw new ApiError(cmd, reply.error.code, reply.error.message);
  return reply.data;
}

/** URL for an image stored with the app (Wikimedia Commons files, the owner's captures). */
export function mediaUrl(path: string): string {
  const clean = path.replace(/^\/+/, "").split("/").map(encodeURIComponent).join("/");
  // On Windows, Tauri serves a custom scheme `media` as http://media.localhost/.
  // The web build serves the files beside index.html, so the path stays relative.
  if (onWeb) return `media/${clean}`;
  return inTauri ? `http://media.localhost/${clean}` : `/media/${clean}`;
}

/** Open a source link in the system browser (never inside the app window). */
export async function openExternal(url: string): Promise<void> {
  if (!/^https?:\/\//i.test(url)) return;
  if (inTauri) {
    const { openUrl } = await import("@tauri-apps/plugin-opener");
    await openUrl(url);
  } else {
    window.open(url, "_blank", "noopener,noreferrer");
  }
}
