// "Ask the archive" on the web build. There is no server and no shared account: the visitor brings
// their own OpenRouter key, which stays in this browser, and the questions go from the browser
// straight to OpenRouter. The model reads the archive through the same seven lookups the desktop
// assistant uses, run here against the local copy of the lore database.

import persona from "../../src-tauri/resources/assistant/persona.md?raw";
import type { AssistEvent, TurnContext } from "./assistant";
import { loreToolDefs, runLoreTool } from "./lore-tools";

export const onWebBuild: boolean = import.meta.env.VITE_TARGET === "web";

const KEY_AT = "animus.assistant.openrouter-key";
const MODEL_AT = "animus.assistant.openrouter-model";
const CHAT_URL = "https://openrouter.ai/api/v1/chat/completions";
const MODELS_URL = "https://openrouter.ai/api/v1/models";
/** A model may look things up this many times before it must answer. */
const MAX_ROUNDS = 8;

export interface WebAssistantSettings {
  key: string;
  model: string;
}

function read(at: string): string {
  try {
    return localStorage.getItem(at) ?? "";
  } catch {
    return "";
  }
}

export function webAssistantSettings(): WebAssistantSettings {
  return { key: read(KEY_AT), model: read(MODEL_AT) };
}

export function saveWebAssistant(next: WebAssistantSettings): void {
  try {
    localStorage.setItem(KEY_AT, next.key.trim());
    localStorage.setItem(MODEL_AT, next.model.trim());
  } catch {
    // Storage is blocked (private mode on some browsers): the key then lasts for this page only.
  }
}

export function forgetWebAssistantKey(): void {
  try {
    localStorage.removeItem(KEY_AT);
  } catch {
    // Nothing was stored.
  }
}

export interface ModelChoice {
  id: string;
  name: string;
}

interface ListedModel {
  id?: string;
  name?: string;
  pricing?: { prompt?: string; completion?: string };
  supported_parameters?: string[];
}

/**
 * The models on OpenRouter that cost nothing and can call tools, read from its public list.
 * The list changes often, so it is fetched, not written down here.
 */
export async function freeToolModels(): Promise<ModelChoice[]> {
  const res = await fetch(MODELS_URL);
  if (!res.ok) throw new Error(`OpenRouter's model list answered ${res.status}.`);
  const body = (await res.json()) as { data?: ListedModel[] };
  const free = (body.data ?? []).filter((m) => {
    if (!m.id) return false;
    const zero = m.pricing ? Number(m.pricing.prompt) === 0 && Number(m.pricing.completion) === 0 : m.id.endsWith(":free");
    const tools = m.supported_parameters ? m.supported_parameters.includes("tools") : true;
    return zero && tools;
  });
  return free
    .map((m) => ({ id: m.id as string, name: m.name ?? (m.id as string) }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

// ---------------------------------------------------------------------------------------------

type ChatMessage =
  | { role: "system" | "user"; content: string }
  | { role: "assistant"; content: string | null; tool_calls?: ToolCall[] }
  | { role: "tool"; tool_call_id: string; content: string };

interface ToolCall {
  id: string;
  type: "function";
  function: { name: string; arguments: string };
}

interface SendArgs {
  turnId: string;
  sessionId: string;
  text: string;
  context: TurnContext;
}

type Sink = (ev: AssistEvent) => void;

/** The desktop persona, with the one line that describes where the archive lives put right for the web. */
const SYSTEM = persona.replace(
  "a private Assassin's Creed lore archive on the reader's own PC",
  "an Assassin's Creed lore archive that runs in the reader's browser",
);

/** The first line of each message: the app's note on where the reader is. Mirrors the Rust core's. */
function sessionNote(ctx: TurnContext): string {
  const full = ctx.clearance === "full";
  const parts = [full ? "clearance full" : "clearance gated"];
  if (!full && ctx.unlocked.length > 0) parts.push(`declassified releases: ${ctx.unlocked.slice(0, 60).join(", ")}`);
  const named = (r: { id: string; name?: string }) => (r.name ? `[[${r.id}|${r.name}]]` : r.id);
  parts.push(ctx.world?.id ? `inside the world of ${named(ctx.world)}` : "not inside any one world");
  parts.push(ctx.open?.id ? `open file ${named(ctx.open)}${ctx.open.kind ? ` (${ctx.open.kind})` : ""}` : "no file open");
  return `[Session note from the app: ${parts.join("; ")}.]`;
}

/** What the drawer shows while a lookup runs. Mirrors the Rust core's phrases. */
function phrase(tool: string, input: Record<string, unknown>): string {
  const s = (k: string) => (typeof input[k] === "string" ? (input[k] as string) : "");
  switch (tool) {
    case "search_lore":
      return s("release") ? `Searching ${s("release")} for \u201c${s("query")}\u201d` : `Searching the archive for \u201c${s("query")}\u201d`;
    case "get_entry":
      return `Pulling file ${s("id")}`;
    case "list_releases":
      return "Comparing the releases";
    case "get_release":
      return `Opening the world of ${s("id")}`;
    case "get_story":
      return s("section") ? `Reading memory ${s("section")} of ${s("chapter_id")}` : `Reading chapter ${s("chapter_id")}`;
    case "find_connection":
      return `Tracing links from ${s("from")} to ${s("to")}`;
    case "show_entry":
      return `Opening ${s("id")} for you`;
    default:
      return `Using ${tool}`;
  }
}

function fail(status: number, detail: string): AssistEvent {
  if (status === 401 || status === 403) {
    return {
      type: "error",
      code: "setup",
      message: "OpenRouter did not accept the key. Check it under Key and model, then ask again.",
    };
  }
  if (status === 402) {
    return {
      type: "error",
      code: "usage-limit",
      message: "OpenRouter says this model needs credit on your account. Pick a free model under Key and model.",
    };
  }
  if (status === 429) {
    return {
      type: "error",
      code: "usage-limit",
      message: "The free model's request limit is used up for now. Wait a while, or pick another free model under Key and model.",
    };
  }
  if (status === 404 || status === 400) {
    return {
      type: "error",
      code: "bad-request",
      message: `OpenRouter could not run this model with the archive's lookups${detail ? ` (${detail})` : ""}. Pick another model under Key and model.`,
    };
  }
  return { type: "error", code: "crashed", message: `OpenRouter answered ${status}${detail ? `: ${detail}` : ""}. Ask again in a moment.` };
}

const histories = new Map<string, ChatMessage[]>();
const running = new Map<string, AbortController>();

export const webTransport = {
  async send(args: SendArgs, sink: Sink): Promise<void> {
    const { key, model } = webAssistantSettings();
    if (!key || !model) {
      sink({
        type: "error",
        code: "setup",
        message: "The assistant needs your own OpenRouter key and a model. Add them under Key and model, then ask again.",
      });
      return;
    }
    const abort = new AbortController();
    running.set(args.turnId, abort);
    const started = performance.now();
    const messages: ChatMessage[] = histories.get(args.sessionId) ?? [{ role: "system", content: SYSTEM }];
    messages.push({ role: "user", content: `${sessionNote(args.context)}\n${args.text}` });
    let inputTokens = 0;
    let outputTokens = 0;

    try {
      const tools = (await loreToolDefs()).map((t) => ({
        type: "function" as const,
        function: { name: t.name, description: t.description, parameters: t.inputSchema },
      }));

      for (let round = 0; round < MAX_ROUNDS; round += 1) {
        const res = await fetch(CHAT_URL, {
          method: "POST",
          signal: abort.signal,
          headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json", "X-Title": "Animus Browser" },
          body: JSON.stringify({ model, messages, tools, tool_choice: "auto" }),
        });
        const body = (await res.json().catch(() => ({}))) as {
          error?: { message?: string; code?: number };
          choices?: { message?: { content?: string | null; tool_calls?: ToolCall[] } }[];
          usage?: { prompt_tokens?: number; completion_tokens?: number };
        };
        if (!res.ok || body.error) {
          sink(fail(res.ok ? (body.error?.code ?? 500) : res.status, body.error?.message ?? ""));
          return;
        }
        inputTokens += body.usage?.prompt_tokens ?? 0;
        outputTokens += body.usage?.completion_tokens ?? 0;
        const reply = body.choices?.[0]?.message;
        if (!reply) {
          sink({ type: "error", code: "crashed", message: "The model sent back nothing. Ask again, or pick another model." });
          return;
        }
        const calls = reply.tool_calls ?? [];
        messages.push({ role: "assistant", content: reply.content ?? null, ...(calls.length ? { tool_calls: calls } : {}) });

        if (calls.length === 0) {
          sink({ type: "delta", text: reply.content ?? "" });
          histories.set(args.sessionId, messages);
          sink({
            type: "done",
            sessionId: args.sessionId,
            costUsd: null,
            inputTokens,
            outputTokens,
            cacheReadTokens: 0,
            cacheWriteTokens: 0,
            durationMs: Math.round(performance.now() - started),
          });
          return;
        }

        for (const call of calls) {
          let input: Record<string, unknown> = {};
          try {
            input = JSON.parse(call.function.arguments || "{}") as Record<string, unknown>;
          } catch {
            // Arguments that are not JSON reach the tool empty, and its own error tells the model why.
          }
          const name = call.function.name;
          sink({ type: "tool", tool: name, phrase: phrase(name, input) });
          let text: string;
          try {
            const out = await runLoreTool(name, input);
            text = out.text;
            if (name === "show_entry" && !out.isError) {
              const link = /\[\[([^\]|]+)\|([^\]]+)\]\]/.exec(out.text);
              const id = link?.[1] ?? (typeof input.id === "string" ? input.id : "");
              if (id) sink({ type: "navigate", id, name: link?.[2] ?? id });
            }
          } catch (err) {
            text = `The lookup failed: ${String(err)}`;
          }
          messages.push({ role: "tool", tool_call_id: call.id, content: text });
        }
      }
      sink({
        type: "error",
        code: "max-turns",
        message: "The model kept looking things up without answering. Ask a narrower question, or pick another model.",
      });
    } catch (err) {
      if (abort.signal.aborted) sink({ type: "error", code: "cancelled", message: "Stopped." });
      else sink({ type: "error", code: "crashed", message: `The request to OpenRouter failed: ${String(err)}` });
    } finally {
      running.delete(args.turnId);
    }
  },

  async cancel(turnId: string): Promise<void> {
    running.get(turnId)?.abort();
  },
};

// The lookups are read-only and public, so the web build also offers them on the page for
// checks and for the curious: `await __animusLore.run("search_lore", { query: "apple of eden" })`.
if (onWebBuild) {
  (globalThis as unknown as { __animusLore?: unknown }).__animusLore = { defs: loreToolDefs, run: runLoreTool };
}
