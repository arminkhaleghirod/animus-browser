/**
 * The assistant's seven read-only lookup tools over the archive, for the web build.
 *
 * Both functions go to the archive worker, where lore-core's MCP handler (mcp.rs) answers a
 * JSON-RPC `tools/list` or `tools/call`, the same code the desktop assistant's tool server
 * runs. Tool names, descriptions and input schemas therefore come from mcp.rs itself.
 *
 * Tools: search_lore, get_entry, list_releases, get_release, get_story, find_connection, show_entry.
 * `show_entry` only answers with the target's kind, id and name; opening it in the interface is
 * up to the caller (lore-core's `mcp::opened_id` reads that reply on the desktop).
 *
 * On the desktop and in the dev browser these throw; the desktop assistant uses its own tool server.
 */
import { onWeb } from "./api";

export interface LoreToolDef {
  name: string;
  description: string;
  /** JSON Schema of the tool's arguments. */
  inputSchema: Record<string, unknown>;
}

interface RpcReply {
  result?: {
    tools?: (LoreToolDef & Record<string, unknown>)[];
    content?: { type: string; text: string }[];
    isError?: boolean;
  };
  error?: { code: number; message: string };
}

let rpcId = 1;

async function rpc(method: string, params?: unknown): Promise<RpcReply> {
  if (!onWeb) throw new Error("The lore tools in the page are available in the web build only.");
  const { webMcp } = await import("../web/client");
  const text = await webMcp({ jsonrpc: "2.0", id: rpcId++, method, params });
  return JSON.parse(text) as RpcReply;
}

let defs: Promise<LoreToolDef[]> | null = null;

/** The seven tools with their descriptions and argument schemas, as mcp.rs defines them. */
export function loreToolDefs(): Promise<LoreToolDef[]> {
  defs ??= rpc("tools/list").then((r) => {
    if (r.error || !r.result?.tools) throw new Error(r.error?.message ?? "The lore tools could not be listed.");
    return r.result.tools.map(({ name, description, inputSchema }) => ({ name, description, inputSchema }));
  });
  defs.catch(() => (defs = null));
  return defs;
}

/**
 * Runs one tool by name with JSON arguments. Resolves with its text; `isError` is true when the
 * tool could not answer (unknown name, missing argument, nothing found), with the reason in `text`.
 */
export async function runLoreTool(
  name: string,
  args: Record<string, unknown>,
): Promise<{ text: string; isError: boolean }> {
  const r = await rpc("tools/call", { name, arguments: args ?? {} });
  if (r.error) return { text: r.error.message, isError: true };
  const text = (r.result?.content ?? []).map((c) => c.text).join("\n");
  return { text, isError: r.result?.isError === true };
}
