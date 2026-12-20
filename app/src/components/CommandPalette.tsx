import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { pathFor } from "./EntryLink";
import type { EntityCard, EntityPreview } from "../lib/api-types";
import { TYPE_LABEL } from "../lib/labels";
import { useLore } from "../lib/queries";
import { useUi } from "../state/ui";
import { useScope, useUser } from "../state/user";

interface Option {
  key: string;
  to: string;
  name: string;
  kind: string;
  tagline?: string;
  /** The line that runs a full-text search. */
  search?: boolean;
}

interface Group {
  label?: string;
  options: Option[];
}

function cardOption(c: EntityCard | EntityPreview): Option {
  return { key: c.id, to: pathFor(c.id), name: c.name, kind: TYPE_LABEL[c.type], tagline: c.tagline };
}

/** Ctrl+K: a retrieval slip. Type a name to pull a file, or run a full search. */
export function CommandPalette() {
  const open = useUi((s) => s.paletteOpen);
  return open ? <Slip /> : null;
}

function Slip() {
  const setPalette = useUi((s) => s.setPalette);
  const navigate = useNavigate();
  const scope = useScope();
  const bookmarks = useUser((s) => s.bookmarks);

  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const returnTo = useRef<Element | null>(document.activeElement);
  const listId = useId();

  const [text, setText] = useState("");
  const [debounced, setDebounced] = useState("");
  const [widened, setWidened] = useState(false);
  const [active, setActive] = useState(0);

  const typed = text.trim();
  const scoped = scope !== null && !widened;

  // Open as a modal dialog: the browser traps focus and Escape closes it.
  useEffect(() => {
    const d = dialog.current;
    if (d && !d.open) d.showModal();
    input.current?.focus();
    const back = returnTo.current;
    return () => {
      if (back instanceof HTMLElement && back.isConnected) back.focus({ preventScroll: true });
    };
  }, []);

  // A light pause before asking the core, so a fast typist sends fewer requests.
  useEffect(() => {
    if (typed === "") {
      setDebounced("");
      return;
    }
    const t = window.setTimeout(() => setDebounced(typed), 70);
    return () => window.clearTimeout(t);
  }, [typed]);

  const scopeCard = useLore("entity.preview", { ids: scope ? [scope] : [] }, { enabled: scope !== null });
  const suggest = useLore(
    "suggest",
    { q: debounced, limit: 8, ...(scoped && scope ? { mediaId: scope } : {}) },
    { enabled: debounced !== "", keep: true },
  );

  // With an empty field: the last files opened, and the files set aside.
  const trail = useLore("user.trail", { limit: 20 }, { enabled: typed === "" });
  const recent = useMemo(() => {
    const seen = new Set<string>();
    const out: { target: string; kind: "entity" | "tour"; name: string }[] = [];
    for (const step of trail.data ?? []) {
      if (seen.has(step.target)) continue;
      seen.add(step.target);
      out.push(step);
      if (out.length === 6) break;
    }
    return out;
  }, [trail.data]);
  const aside = useMemo(() => bookmarks.slice(0, 6), [bookmarks]);
  const previewIds = useMemo(
    () => [...new Set([...recent.filter((r) => r.kind === "entity").map((r) => r.target), ...aside.map((b) => b.id)])],
    [recent, aside],
  );
  const previews = useLore("entity.preview", { ids: previewIds }, { enabled: typed === "" && previewIds.length > 0 });
  const byId = useMemo(() => new Map((previews.data ?? []).map((p) => [p.id, p])), [previews.data]);

  const groups: Group[] = useMemo(() => {
    if (typed === "") {
      const out: Group[] = [];
      const recents: Option[] = recent.map((r) => {
        const p = byId.get(r.target);
        return p
          ? { ...cardOption(p), key: `r-${r.target}` }
          : { key: `r-${r.target}`, to: pathFor(r.target), name: r.name, kind: r.kind === "tour" ? "Chapter" : "File" };
      });
      if (recents.length) out.push({ label: "Opened lately", options: recents });
      const set: Option[] = aside.flatMap((b) => {
        const p = byId.get(b.id);
        return p ? [{ ...cardOption(p), key: `s-${b.id}` }] : [];
      });
      if (set.length) out.push({ label: "Set aside", options: set });
      return out;
    }
    const options: Option[] = (suggest.data ?? []).map(cardOption);
    options.push({
      key: "search",
      search: true,
      to: `/search?q=${encodeURIComponent(typed)}${scope && widened ? "&scope=all" : ""}`,
      name: `Search the saga's text for “${typed}”`,
      kind: "Full search",
    });
    return [{ options }];
  }, [typed, recent, aside, byId, suggest.data, scope, widened]);

  const flat = useMemo(() => groups.flatMap((g) => g.options), [groups]);

  // A new set of results starts at the top.
  useEffect(() => setActive(0), [debounced, typed === "", widened]);
  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
  }, [active, flat.length]);

  const close = useCallback(() => setPalette(false), [setPalette]);
  const go = useCallback(
    (o: Option | undefined) => {
      if (!o) return;
      close();
      navigate(o.to);
    },
    [close, navigate],
  );

  function onKeyDown(e: React.KeyboardEvent) {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((a) => (flat.length ? (a + 1) % flat.length : 0));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((a) => (flat.length ? (a - 1 + flat.length) % flat.length : 0));
    } else if (e.key === "Enter") {
      e.preventDefault();
      // Ctrl+Enter always runs the full search.
      if ((e.ctrlKey || e.metaKey) && typed) go(flat.find((o) => o.search));
      else go(flat[active]);
    } else if (e.altKey && e.key.toLowerCase() === "w" && scope) {
      e.preventDefault();
      setWidened((w) => !w);
    }
  }

  let flatIndex = -1;
  const scopeName = scopeCard.data?.[0]?.name ?? "this release";
  const stale = typed !== "" && debounced !== typed;
  const noFiles = typed !== "" && debounced === typed && !suggest.isFetching && (suggest.data ?? []).length === 0;

  return (
    <dialog
      ref={dialog}
      className="slip"
      aria-label="Search the archive"
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onClick={(e) => {
        if (e.target === dialog.current) close();
      }}
    >
      <div className="slip__head">
        <label className="form-label" htmlFor={`${listId}-in`}>
          Request a file
        </label>
        <span className="slip__keys hint">
          <kbd className="kbd">Esc</kbd> to close
        </span>
        {/* Where there is no Escape key to press. */}
        <button type="button" className="slip__close" onClick={close}>
          Close
        </button>
      </div>

      <input
        id={`${listId}-in`}
        ref={input}
        className="slip__input"
        type="text"
        role="combobox"
        aria-expanded="true"
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={flat[active] ? `${listId}-${active}` : undefined}
        autoComplete="off"
        spellCheck={false}
        placeholder="A name, a place, a thread"
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={onKeyDown}
      />

      {scope ? (
        <div className="slip__scope">
          {scoped ? (
            <span>
              Searching inside <b>{scopeName}</b> first.
            </span>
          ) : (
            <span>Searching the whole archive.</span>
          )}
          <button type="button" className="slip__widen" onClick={() => setWidened((w) => !w)}>
            {scoped ? "Widen to the whole archive" : `Search inside ${scopeName}`}
            <kbd className="kbd">Alt W</kbd>
          </button>
        </div>
      ) : null}

      <ul
        id={listId}
        ref={listRef}
        className={stale ? "slip__list is-stale" : "slip__list"}
        role="listbox"
        aria-label={typed === "" ? "Recent and set-aside files" : "Matching files"}
      >
        {groups.map((g, gi) => (
          <li key={g.label ?? gi} role="presentation" className="slip__group">
            {g.label ? (
              <div className="form-label slip__label" role="presentation">
                {g.label}
              </div>
            ) : null}
            <ul role="presentation">
              {g.options.map((o) => {
                flatIndex += 1;
                const i = flatIndex;
                return (
                  <li
                    key={o.key}
                    id={`${listId}-${i}`}
                    role="option"
                    aria-selected={i === active}
                    className={`slip__opt${o.search ? " slip__opt--search" : ""}${i === active ? " is-active" : ""}`}
                    onMouseMove={() => active !== i && setActive(i)}
                    onClick={() => go(o)}
                  >
                    <span className="slip__name">{o.name}</span>
                    <span className="slip__kind">{o.kind}</span>
                    {o.tagline ? <span className="slip__tag">{o.tagline}</span> : null}
                  </li>
                );
              })}
            </ul>
          </li>
        ))}
        {typed === "" && groups.length === 0 ? (
          <li role="presentation" className="slip__none">
            Files you open or set aside will be listed here. Start typing to pull one.
          </li>
        ) : null}
        {noFiles ? (
          <li role="presentation" className="slip__none">
            No file is named like that{scoped ? ` inside ${scopeName}` : ""}.
            {scoped ? " Widen the search, or search the text." : " Search the text instead."}
          </li>
        ) : null}
      </ul>

      <div className="slip__foot hint">
        <span>
          <kbd className="kbd">↑</kbd> <kbd className="kbd">↓</kbd> move
        </span>
        <span>
          <kbd className="kbd">Enter</kbd> open
        </span>
        <span>
          <kbd className="kbd">Ctrl Enter</kbd> search the text
        </span>
      </div>
    </dialog>
  );
}
