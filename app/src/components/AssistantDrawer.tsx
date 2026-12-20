import { CornerDownLeft, FilePlus2, Square, X, KeyRound } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { matchPath, useLocation, useNavigate } from "react-router";
import { onWebBuild, webAssistantSettings } from "../lib/assistant-web";
import { WebAssistantSetup } from "./WebAssistantSetup";
import { answerBlocks, dropUnknownLinks, linkedIds, settledPart, useAssistant, type Exchange, type TurnContext } from "../lib/assistant";
import { useLore } from "../lib/queries";
import { useUi } from "../state/ui";
import { useScope, useUser } from "../state/user";
import { EntryLink, pathFor } from "./EntryLink";
import { Prose } from "./Prose";

/** Where the reader is: clearance, the world they are inside, and the file on screen. */
function useTurnContext(): { context: TurnContext; worldName?: string; openName?: string } {
  const spoilerMode = useUser((s) => s.spoilerMode);
  const unlocked = useUser((s) => s.unlockedMedia);
  const scope = useScope();
  const { pathname } = useLocation();

  const fileId = matchPath("/file/:id", pathname)?.params.id;
  const chapterId = matchPath("/saga/:chapterId", pathname)?.params.chapterId;

  const ids = [scope, fileId].filter((x): x is string => !!x);
  const previews = useLore("entity.preview", { ids }, { enabled: ids.length > 0 });
  const chapters = useLore("tour.index", {}, { enabled: !!chapterId });

  const byId = new Map((previews.data ?? []).map((p) => [p.id, p]));
  const worldName = scope ? byId.get(scope)?.name : undefined;
  let open: TurnContext["open"];
  if (fileId) {
    const p = byId.get(fileId);
    open = { id: fileId, name: p?.name, kind: p?.type };
  } else if (chapterId) {
    open = { id: chapterId, name: chapters.data?.find((c) => c.id === chapterId)?.title, kind: "tour chapter" };
  }

  return {
    context: {
      clearance: spoilerMode === "full" ? "full" : "gated",
      unlocked,
      world: scope ? { id: scope, name: worldName } : undefined,
      open,
    },
    worldName,
    openName: open?.name,
  };
}

function examples(worldName?: string, openName?: string): string[] {
  const out = ["Which game should I play for the most modern-day gameplay outside the Animus?"];
  out.push(worldName ? `Who are the people that matter most in ${worldName}?` : "How are Altaïr, Ezio and Desmond related?");
  out.push(openName ? `What should I know about ${openName} before I read on?` : "What are the best-known fan theories about the Isu?");
  return out;
}

const ERROR_TITLE: Record<string, string> = {
  "cli-missing": "Claude Code was not found",
  "not-signed-in": "Claude Code is not signed in",
  "usage-limit": "Usage limit reached",
  "max-turns": "Too many lookups for one answer",
  timeout: "The answer took too long",
  crashed: "Claude Code stopped",
  setup: "The assistant is not set up",
  "bad-request": "That question could not be sent",
  "bridge-offline": "The dev bridge is not answering",
};

/** The answer text, rendered with the archive's own link and redaction rules. */
function Answer({ x }: { x: Exchange }) {
  const asking = x.status === "asking";
  const { text, pending } = asking ? settledPart(x.answer) : { text: x.answer, pending: false };

  // Once the answer is complete, links to ids the archive does not hold become plain names.
  const ids = useMemo(() => (asking ? [] : linkedIds(x.answer)), [asking, x.answer]);
  const known = useLore("entity.preview", { ids }, { enabled: ids.length > 0 });
  const shown = useMemo(() => {
    if (asking || ids.length === 0 || !known.data) return text;
    return dropUnknownLinks(text, new Set(known.data.map((p) => p.id)));
  }, [asking, ids.length, known.data, text]);

  const blocks = answerBlocks(shown);
  if (blocks.length === 0 && !pending) return null;

  return (
    <div className="ask__answer">
      {blocks.map((b, i) =>
        b.kind === "prose" ? (
          <Prose key={i} text={b.text} />
        ) : b.ordered ? (
          <ol key={i} className="ask__list">
            {b.items.map((item, j) => (
              <li key={j}>
                <Prose text={item} inline />
              </li>
            ))}
          </ol>
        ) : (
          <ul key={i} className="ask__list">
            {b.items.map((item, j) => (
              <li key={j}>
                <Prose text={item} inline />
              </li>
            ))}
          </ul>
        ),
      )}
      {pending ? <span className="redact ask__pending" aria-label="A classified passage is arriving" /> : null}
    </div>
  );
}

function usageNote(x: Exchange): string | undefined {
  const u = x.usage;
  if (!u) return undefined;
  const tokens = u.inputTokens + u.outputTokens + u.cacheReadTokens + u.cacheWriteTokens;
  const cost = typeof u.costUsd === "number" ? `, about $${u.costUsd.toFixed(3)} at API prices` : "";
  return `${tokens.toLocaleString("en-US")} tokens${cost}, ${(u.durationMs / 1000).toFixed(1)} s`;
}

function ExchangeView({ x, last }: { x: Exchange; last: boolean }) {
  const asking = x.status === "asking";
  const lookups = x.trace.length;
  return (
    <li className={`ask__exchange${asking ? " is-asking" : ""}`}>
      <div className="ask__query">
        <span className="form-label">Query</span>
        <p>{x.question}</p>
      </div>

      {asking || (last && lookups > 0 && !x.answer) ? (
        <ol className="ask__trace" aria-label="What the archivist is doing">
          {x.trace.map((t, i) => (
            <li key={i} className={i === lookups - 1 && asking ? "is-live" : undefined}>
              {t.phrase}
            </li>
          ))}
          {asking && lookups === 0 && !x.answer ? <li className="is-live">Reading the question</li> : null}
        </ol>
      ) : lookups > 0 ? (
        <details className="ask__trace-log">
          <summary title={usageNote(x)}>
            {lookups === 1 ? "1 lookup" : `${lookups} lookups`}
          </summary>
          <ol className="ask__trace">
            {x.trace.map((t, i) => (
              <li key={i}>{t.phrase}</li>
            ))}
          </ol>
        </details>
      ) : null}

      <Answer x={x} />

      {x.opened.length > 0 ? (
        <p className="ask__opened">
          Opened{" "}
          {x.opened.map((o, i) => (
            <span key={`${o.id}-${i}`}>
              {i > 0 ? ", " : null}
              <EntryLink id={o.id}>{o.name}</EntryLink>
            </span>
          ))}
        </p>
      ) : null}

      {x.status === "stopped" ? <p className="ask__stopped">Answer stopped.</p> : null}
      {x.status === "failed" && x.error ? (
        <div className="ask__notice" role="alert">
          <h3>{ERROR_TITLE[x.error.code] ?? "The archivist could not answer"}</h3>
          <p>{x.error.message}</p>
        </div>
      ) : null}
    </li>
  );
}

/** The "Ask the archive" drawer: a query slip clipped to the right edge of the open file. */
export function AssistantDrawer() {
  const open = useUi((s) => s.assistantOpen);
  const navigate = useNavigate();
  const setNavigate = useAssistant((s) => s.setNavigate);

  // Navigation requests from the archivist work even while the drawer is closed.
  useEffect(() => {
    setNavigate((id) => navigate(pathFor(id)));
    return () => setNavigate(null);
  }, [navigate, setNavigate]);

  return open ? <Drawer /> : null;
}

function Drawer() {
  const setAssistant = useUi((s) => s.setAssistant);
  const exchanges = useAssistant((s) => s.exchanges);
  const busy = useAssistant((s) => s.turnId !== null);
  const ask = useAssistant((s) => s.ask);
  const stop = useAssistant((s) => s.stop);
  const reset = useAssistant((s) => s.reset);
  const model = useUser((s) => (typeof s.settings.assistantModel === "string" ? s.settings.assistantModel : ""));
  const { context, worldName, openName } = useTurnContext();

  const [draft, setDraft] = useState("");
  const field = useRef<HTMLTextAreaElement>(null);
  const log = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const titleId = useId();
  const hintId = useId();

  useEffect(() => {
    field.current?.focus();
  }, []);

  // Keep the newest words in view unless the reader has scrolled up to read.
  const last = exchanges[exchanges.length - 1];
  const progress = last ? last.answer.length + last.trace.length + last.status.length : 0;
  useEffect(() => {
    const el = log.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [exchanges.length, progress]);

  // Grow the field with its text, up to six lines.
  useEffect(() => {
    const el = field.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 168)}px`;
  }, [draft]);

  const send = (q: string) => {
    if (!q.trim() || busy) return;
    stick.current = true;
    ask(q, context, model);
    setDraft("");
  };

  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      send(draft);
    }
  };

  const onDrawerKey = (e: KeyboardEvent<HTMLElement>) => {
    // Closing never stops an answer; it keeps arriving in the background.
    if (e.key === "Escape") {
      e.preventDefault();
      setAssistant(false);
    }
  };

  // The web build needs the visitor's own key before the first question.
  const [setupOpen, setSetupOpen] = useState(() => onWebBuild && !webAssistantSettings().key);

  const startOver = () => {
    reset();
    setDraft("");
    field.current?.focus();
  };

  return (
    <aside className="ask" aria-labelledby={titleId} onKeyDown={onDrawerKey}>
      <header className="ask__head">
        <div className="ask__title">
          <span className="form-label">Query slip</span>
          <h2 id={titleId}>Ask the archive</h2>
        </div>
        <div className="ask__tools">
          {onWebBuild ? (
            <button
              type="button"
              className="ask__icon"
              onClick={() => setSetupOpen((v) => !v)}
              aria-expanded={setupOpen}
              title="Key and model"
              aria-label="Key and model"
            >
              <KeyRound />
            </button>
          ) : null}
          <button
            type="button"
            className="ask__icon"
            onClick={startOver}
            disabled={exchanges.length === 0}
            title="Start a new conversation"
            aria-label="Start a new conversation"
          >
            <FilePlus2 />
          </button>
          <button type="button" className="ask__icon" onClick={() => setAssistant(false)} title="Close (Esc)" aria-label="Close the assistant">
            <X />
          </button>
        </div>
      </header>

      {onWebBuild && setupOpen ? <WebAssistantSetup onSaved={() => setSetupOpen(false)} /> : null}

      {worldName ? (
        <p className="ask__scope">
          Inside <b>{worldName}</b>. Answers keep to this release unless you ask wider.
        </p>
      ) : null}

      <div
        className="ask__log"
        ref={log}
        aria-busy={busy}
        onScroll={(e) => {
          const el = e.currentTarget;
          stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48;
        }}
      >
        {exchanges.length === 0 ? (
          <div className="ask__empty">
            <p>
              The archivist answers from these files, names what it finds as links you can open, and can take you to any
              entry. Fan theories come labelled as fan theories.
            </p>
            <span className="form-label">Try</span>
            <ul className="ask__examples">
              {examples(worldName, openName).map((q) => (
                <li key={q}>
                  <button type="button" onClick={() => send(q)}>
                    {q}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <ol className="ask__exchanges">
            {exchanges.map((x, i) => (
              <ExchangeView key={x.id} x={x} last={i === exchanges.length - 1} />
            ))}
          </ol>
        )}
      </div>

      <form
        className="ask__compose"
        onSubmit={(e) => {
          e.preventDefault();
          send(draft);
        }}
      >
        <label className="visually-hidden" htmlFor={`${titleId}-field`}>
          Your question
        </label>
        <textarea
          id={`${titleId}-field`}
          ref={field}
          className="ask__field"
          rows={1}
          value={draft}
          placeholder={worldName ? `Ask about ${worldName}` : "Ask about a person, a place, a game"}
          aria-describedby={hintId}
          maxLength={8000}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={onKey}
        />
        <div className="ask__row">
          <span id={hintId} className="hint">
            {context.clearance === "gated" ? "Clearance gated: spoilers arrive under bars. " : ""}Enter asks, Shift+Enter
            starts a new line.
          </span>
          {busy ? (
            <button type="button" className="btn btn--cell ask__send" onClick={stop}>
              <Square />
              Stop
            </button>
          ) : (
            <button type="submit" className="btn btn--solid btn--cell ask__send" disabled={!draft.trim()}>
              <CornerDownLeft />
              Ask
            </button>
          )}
        </div>
      </form>
    </aside>
  );
}
