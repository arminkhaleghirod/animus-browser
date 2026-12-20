import { createContext, memo, useContext, useMemo, useState, type KeyboardEvent, type ReactNode } from "react";
import { parseProse, type Inline } from "../lib/prose";
import { useSpoilerOpen } from "../state/user";
import { EntryLink } from "./EntryLink";

/** Wrap part of the page in <RevealAll.Provider value={true}> to lift every bar inside it. */
export const RevealAll = createContext(false);

/** A classified passage. Solid ink until the reader lifts it, or until the release is declassified. */
export function Redaction({ mediaId, children }: { mediaId: string; children: ReactNode }) {
  const open = useSpoilerOpen(mediaId);
  const revealAll = useContext(RevealAll);
  const [lifted, setLifted] = useState(false);

  if (open) return <>{children}</>;
  if (revealAll) return <span className="redact is-lifted">{children}</span>;
  if (lifted) return <span className="redact is-lifted">{children}</span>;

  const lift = () => setLifted(true);
  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      lift();
    }
  };

  return (
    <span
      className="redact"
      role="button"
      tabIndex={0}
      aria-label="Classified passage. Press Enter to declassify it."
      title="Classified. Click to declassify."
      onClick={lift}
      onKeyDown={onKey}
    >
      <span aria-hidden="true" className="redact__text">
        {children}
      </span>
    </span>
  );
}

function renderInline(node: Inline, key: number): ReactNode {
  switch (node.kind) {
    case "text":
      return node.text;
    case "italic":
      return <em key={key}>{node.children.map(renderInline)}</em>;
    case "link":
      return (
        <EntryLink key={key} id={node.id}>
          {node.text}
        </EntryLink>
      );
    case "ghost":
      return (
        <span key={key} className="ghost" title={`No file on ${node.title} yet`}>
          {node.text}
        </span>
      );
    case "spoiler":
      return (
        <Redaction key={key} mediaId={node.mediaId}>
          {node.children.map(renderInline)}
        </Redaction>
      );
  }
}

interface ProseProps {
  text: string | null | undefined;
  /** Render as one inline run with no paragraph elements (taglines, notes, list rows). */
  inline?: boolean;
  className?: string;
}

/** Renders lore prose markup: links, names without a file, classified passages and italics. */
export const Prose = memo(function Prose({ text, inline, className }: ProseProps) {
  const paragraphs = useMemo(() => parseProse(text), [text]);
  if (paragraphs.length === 0) return null;

  if (inline) {
    return (
      <span className={className}>
        {paragraphs.map((p, i) => (
          <span key={i}>
            {i > 0 ? " " : null}
            {p.map(renderInline)}
          </span>
        ))}
      </span>
    );
  }

  return (
    <div className={className ? `prose ${className}` : "prose"}>
      {paragraphs.map((p, i) => (
        <p key={i}>{p.map(renderInline)}</p>
      ))}
    </div>
  );
});
