// Client side of "Ask the archive": one conversation at a time with the archivist, a Claude Code
// process the Rust core starts for every turn. In the app the turn runs through Tauri commands and
// window events; in a browser it streams from the dev bridge as NDJSON.
//
// The conversation lives in this store, so closing the drawer never loses it or stops an answer.

import { create } from "zustand";
import { inTauri } from "./api";
import { onWebBuild, webTransport } from "./assistant-web";

/** What the core sends during a turn (lore-core `AssistEvent`). */
export type AssistEvent =
  | { type: "delta"; text: string }
  | { type: "tool"; tool: string; phrase: string }
  | { type: "navigate"; id: string; name: string }
  | {
      type: "done";
      sessionId: string;
      costUsd?: number | null;
      inputTokens: number;
      outputTokens: number;
      cacheReadTokens: number;
      cacheWriteTokens: number;
      durationMs: number;
    }
  | { type: "error"; code: AssistErrorCode; message: string };

export type AssistErrorCode =
  | "cli-missing"
  | "not-signed-in"
  | "usage-limit"
  | "max-turns"
  | "timeout"
  | "crashed"
  | "cancelled"
  | "bad-request"
  | "setup"
  | "bridge-offline";

/** Where the reader is when they ask (lore-core `TurnContext`). */
export interface TurnContext {
  clearance: "gated" | "full";
  unlocked: string[];
  world?: { id: string; name?: string };
  open?: { id: string; name?: string; kind?: string };
}

export interface TraceLine {
  tool: string;
  phrase: string;
}

export interface Usage {
  costUsd?: number | null;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  durationMs: number;
}

export interface Exchange {
  id: string;
  question: string;
  /** The answer as it has arrived so far, in prose markup. */
  answer: string;
  trace: TraceLine[];
  /** Entries the archivist opened for the reader. */
  opened: { id: string; name: string }[];
  status: "asking" | "done" | "stopped" | "failed";
  error?: { code: AssistErrorCode; message: string };
  usage?: Usage;
  /** The world the question was asked inside, for the record. */
  worldName?: string;
}

interface AssistantStore {
  sessionId: string;
  /** True once a turn has reached the CLI, so the next one resumes the same conversation. */
  resume: boolean;
  exchanges: Exchange[];
  /** The running turn, if any. */
  turnId: string | null;
  /** Set by the drawer host so `navigate` events can open entries. */
  navigate: ((id: string) => void) | null;

  ask: (question: string, context: TurnContext, model?: string) => void;
  stop: () => void;
  reset: () => void;
  setNavigate: (fn: ((id: string) => void) | null) => void;
}

/** A version 4 UUID. WebView2 and the dev browser both have crypto.randomUUID. */
function uuid(): string {
  return crypto.randomUUID();
}

const MODELS = new Set(["sonnet", "opus", "haiku", "fable"]);

export const useAssistant = create<AssistantStore>((set, get) => {
  /** Applies one event to the exchange it belongs to. */
  const apply = (turnId: string, ev: AssistEvent) => {
    const patch = (fn: (x: Exchange) => Exchange) =>
      set((s) => ({ exchanges: s.exchanges.map((x) => (x.id === turnId ? fn(x) : x)) }));

    switch (ev.type) {
      case "delta":
        patch((x) => ({ ...x, answer: x.answer + ev.text }));
        break;
      case "tool":
        patch((x) => ({ ...x, trace: [...x.trace, { tool: ev.tool, phrase: ev.phrase }] }));
        break;
      case "navigate":
        patch((x) => ({ ...x, opened: [...x.opened, { id: ev.id, name: ev.name }] }));
        get().navigate?.(ev.id);
        break;
      case "done": {
        const { type: _t, sessionId: _s, ...usage } = ev;
        patch((x) => ({ ...x, status: "done", usage }));
        set((s) => (s.turnId === turnId ? { turnId: null, resume: true } : { resume: true }));
        break;
      }
      case "error": {
        const reached = !["cli-missing", "bad-request", "setup", "bridge-offline"].includes(ev.code);
        patch((x) => ({
          ...x,
          status: ev.code === "cancelled" ? "stopped" : "failed",
          error: ev.code === "cancelled" ? undefined : { code: ev.code, message: ev.message },
        }));
        set((s) => ({ turnId: s.turnId === turnId ? null : s.turnId, resume: s.resume || reached }));
        break;
      }
    }
  };

  return {
    sessionId: uuid(),
    resume: false,
    exchanges: [],
    turnId: null,
    navigate: null,

    ask(question, context, model) {
      const text = question.trim();
      if (!text || get().turnId) return;
      const turnId = uuid();
      set((s) => ({
        turnId,
        exchanges: [
          ...s.exchanges,
          { id: turnId, question: text, answer: "", trace: [], opened: [], status: "asking", worldName: context.world?.name },
        ],
      }));
      const { sessionId, resume } = get();
      const chosen = model && MODELS.has(model) ? model : undefined;
      void transport.send({ turnId, sessionId, resume, text, context, model: chosen }, (ev) => apply(turnId, ev));
    },

    stop() {
      const id = get().turnId;
      if (id) void transport.cancel(id);
    },

    reset() {
      get().stop();
      set({ sessionId: uuid(), resume: false, exchanges: [], turnId: null });
    },

    setNavigate(fn) {
      set({ navigate: fn });
    },
  };
});

// ---------------------------------------------------------------------------------------------
// Transport

interface SendArgs {
  turnId: string;
  sessionId: string;
  resume: boolean;
  text: string;
  context: TurnContext;
  model?: string;
}

type Sink = (ev: AssistEvent) => void;

interface Transport {
  send(args: SendArgs, sink: Sink): Promise<void>;
  cancel(turnId: string): Promise<void>;
}

/** In the app: Tauri commands, with events delivered to the window as `assistant`. */
function tauriTransport(): Transport {
  const sinks = new Map<string, Sink>();
  let listening: Promise<unknown> | null = null;

  const listenOnce = () => {
    listening ??= import("@tauri-apps/api/event").then(({ listen }) =>
      listen<{ turnId: string; event: AssistEvent }>("assistant", ({ payload }) => {
        const sink = sinks.get(payload.turnId);
        if (!sink) return;
        sink(payload.event);
        if (payload.event.type === "done" || payload.event.type === "error") sinks.delete(payload.turnId);
      }),
    );
    return listening;
  };

  return {
    async send(args, sink) {
      sinks.set(args.turnId, sink);
      try {
        await listenOnce();
        const { invoke } = await import("@tauri-apps/api/core");
        await invoke("assistant_send", { ...args, model: args.model ?? null });
      } catch (err) {
        sinks.delete(args.turnId);
        sink({ type: "error", code: "setup", message: `The app could not start the assistant: ${String(err)}` });
      }
    },
    async cancel(turnId) {
      const { invoke } = await import("@tauri-apps/api/core");
      await invoke("assistant_cancel", { turnId }).catch(() => undefined);
    },
  };
}

const BRIDGE_DOWN =
  "The dev bridge is not answering on port 1430, or it was started before the assistant was added. Restart it with cargo run -p lore-core --features devserver --bin devserver -- --sample and ask again.";

/** In a browser: the dev bridge streams the turn as NDJSON lines of `{ turnId, event }`. */
function bridgeTransport(): Transport {
  return {
    async send(args, sink) {
      let finished = false;
      const deliver = (ev: AssistEvent) => {
        if (finished) return;
        if (ev.type === "done" || ev.type === "error") finished = true;
        sink(ev);
      };
      let res: Response;
      try {
        res = await fetch("/assist/send", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(args),
        });
      } catch {
        return deliver({ type: "error", code: "bridge-offline", message: BRIDGE_DOWN });
      }
      if (!res.ok || !res.body) {
        return deliver({ type: "error", code: "bridge-offline", message: BRIDGE_DOWN });
      }
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffered = "";
      try {
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          buffered += decoder.decode(value, { stream: true });
          let nl: number;
          while ((nl = buffered.indexOf("\n")) !== -1) {
            const line = buffered.slice(0, nl).trim();
            buffered = buffered.slice(nl + 1);
            if (!line) continue;
            try {
              const msg = JSON.parse(line) as { event?: AssistEvent };
              if (msg.event) deliver(msg.event);
            } catch {
              // A torn line from a proxy; skip it.
            }
          }
        }
      } catch {
        // The connection dropped; fall through to the check below.
      }
      deliver({
        type: "error",
        code: "crashed",
        message: "The connection to the dev bridge closed before the answer finished. Ask again.",
      });
    },
    async cancel(turnId) {
      await fetch("/assist/cancel", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ turnId }),
      }).catch(() => undefined);
    },
  };
}

// On the web build there is no core to run Claude Code: the visitor's own OpenRouter key answers.
const transport: Transport = onWebBuild ? webTransport : inTauri ? tauriTransport() : bridgeTransport();

// ---------------------------------------------------------------------------------------------
// Reading an answer

export type AnswerBlock = { kind: "prose"; text: string } | { kind: "list"; ordered: boolean; items: string[] };

const BULLET = /^\s*(?:[-*\u2022])\s+/;
const NUMBERED = /^\s*\d+[.)]\s+/;

/** Tidies what the model may write beyond the prose markup: bold, headings, stray spaces. */
function tidy(src: string): string {
  return src
    .replace(/\r\n/g, "\n")
    .replace(/\*\*([^*\n]+)\*\*/g, "$1")
    .replace(/__([^_\n]+)__/g, "$1")
    .replace(/^#{1,6}\s+/gm, "");
}

/** Splits an answer into prose paragraphs and short lists. Prose keeps the lore markup. */
export function answerBlocks(src: string): AnswerBlock[] {
  const out: AnswerBlock[] = [];
  let prose: string[] = [];
  const flush = () => {
    if (prose.length) out.push({ kind: "prose", text: prose.join("\n\n") });
    prose = [];
  };
  for (const block of tidy(src).split(/\n{2,}/)) {
    const lines = block.split("\n").filter((l) => l.trim());
    if (!lines.length) continue;
    const bullets = lines.every((l) => BULLET.test(l));
    const numbered = !bullets && lines.every((l) => NUMBERED.test(l));
    if (bullets || numbered) {
      flush();
      const items = lines.map((l) => l.replace(bullets ? BULLET : NUMBERED, "").trim());
      const last = out[out.length - 1];
      // A list the model spread over blank lines stays one list.
      if (last && last.kind === "list" && last.ordered === numbered) last.items.push(...items);
      else out.push({ kind: "list", ordered: numbered, items });
    } else {
      prose.push(lines.join(" "));
    }
  }
  flush();
  return out;
}

/**
 * While an answer is still arriving, hides anything that could show a spoiler or raw markup too
 * early: an opened classified passage (`||`) with no close yet, and a half-written link.
 * `pending` is true when a classified passage was cut off and should be drawn as a waiting bar.
 */
export function settledPart(src: string): { text: string; pending: boolean } {
  let i = 0;
  let openAt = -1;
  while (i < src.length) {
    if (src.startsWith("[[", i)) {
      const close = src.indexOf("]]", i + 2);
      if (close === -1) return { text: src.slice(0, openAt === -1 ? i : openAt), pending: openAt !== -1 };
      i = close + 2;
      continue;
    }
    if (src.startsWith("||", i)) {
      openAt = openAt === -1 ? i : -1;
      i += 2;
      continue;
    }
    i += 1;
  }
  if (openAt !== -1) return { text: src.slice(0, openAt), pending: true };
  return { text: src, pending: false };
}

/** Every entry id the answer links to (tour ids excluded: they are checked by their own reader). */
export function linkedIds(src: string): string[] {
  const ids = new Set<string>();
  for (const m of src.matchAll(/\[\[([^\]|?][^\]|]*)\|?[^\]]*\]\]/g)) {
    const id = m[1].trim();
    if (id && !id.startsWith("tour-")) ids.add(id);
  }
  return [...ids].sort();
}

/** Turns links to ids the archive does not have into plain names. */
export function dropUnknownLinks(src: string, known: Set<string>): string {
  return src.replace(/\[\[([^\]|?][^\]|]*)(?:\|([^\]]*))?\]\]/g, (whole, id: string, text?: string) => {
    const key = id.trim();
    if (key.startsWith("tour-") || known.has(key)) return whole;
    return (text ?? key).trim();
  });
}
