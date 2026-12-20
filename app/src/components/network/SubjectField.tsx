import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import type { EntityCard } from "../../lib/api-types";
import { TYPE_LABEL } from "../../lib/labels";
import { useLore } from "../../lib/queries";
import { useScope } from "../../state/user";

interface SubjectFieldProps {
  /** Accessible name of the field. */
  label: string;
  placeholder?: string;
  /** The file currently chosen, shown as the field's value. */
  value?: { id: string; name: string } | null;
  onPick: (card: EntityCard) => void;
  autoFocus?: boolean;
  /** Larger field for the empty chart's main question. */
  large?: boolean;
}

/** A name field backed by `suggest`: type part of a name, pick the file. */
export function SubjectField({ label, placeholder, value, onPick, autoFocus, large }: SubjectFieldProps) {
  const scope = useScope();
  const listId = useId();
  const input = useRef<HTMLInputElement>(null);
  const [q, setQ] = useState(value?.name ?? "");
  const [debounced, setDebounced] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);

  useEffect(() => {
    setQ(value?.name ?? "");
  }, [value?.id, value?.name]);

  useEffect(() => {
    const t = window.setTimeout(() => setDebounced(q.trim()), 110);
    return () => window.clearTimeout(t);
  }, [q]);

  const typed = open && debounced.length > 0 && debounced !== value?.name;
  const hits = useLore("suggest", { q: debounced, mediaId: scope ?? undefined, limit: 8 }, { enabled: typed, keep: true });
  const items = typed ? (hits.data ?? []) : [];
  const showList = typed && (items.length > 0 || (!hits.isFetching && hits.isSuccess));

  useEffect(() => setActive(0), [debounced]);

  const pick = (card: EntityCard) => {
    setOpen(false);
    setQ(card.name);
    onPick(card);
  };

  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setOpen(true);
      setActive((a) => Math.min(items.length - 1, a + 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((a) => Math.max(0, a - 1));
    } else if (e.key === "Enter") {
      if (showList && items[active]) {
        e.preventDefault();
        pick(items[active]);
      }
    } else if (e.key === "Escape") {
      if (open) {
        e.preventDefault();
        setOpen(false);
      }
    }
  };

  return (
    <div className={large ? "finder finder--large" : "finder"}>
      <input
        ref={input}
        className="finder__input"
        type="text"
        role="combobox"
        aria-label={label}
        aria-expanded={showList}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={showList && items[active] ? `${listId}-${active}` : undefined}
        placeholder={placeholder}
        value={q}
        autoFocus={autoFocus}
        spellCheck={false}
        autoComplete="off"
        onChange={(e) => {
          setQ(e.target.value);
          setOpen(true);
        }}
        onFocus={(e) => {
          if (value) e.target.select();
        }}
        onBlur={() => window.setTimeout(() => setOpen(false), 120)}
        onKeyDown={onKey}
      />
      {showList ? (
        <ul className="finder__list" id={listId} role="listbox" aria-label={`Files matching ${debounced}`}>
          {items.length === 0 ? (
            <li className="finder__none" role="presentation">
              No file on record matches “{debounced}”.
            </li>
          ) : (
            items.map((card, i) => (
              <li
                key={card.id}
                id={`${listId}-${i}`}
                role="option"
                aria-selected={i === active}
                className={i === active ? "finder__option is-active" : "finder__option"}
                onMouseDown={(e) => {
                  e.preventDefault();
                  pick(card);
                }}
                onMouseEnter={() => setActive(i)}
              >
                <span className="finder__name">{card.name}</span>
                <span className="finder__kind">{TYPE_LABEL[card.type]}</span>
                {card.tagline ? <span className="finder__tagline">{card.tagline}</span> : null}
              </li>
            ))
          )}
        </ul>
      ) : null}
    </div>
  );
}
