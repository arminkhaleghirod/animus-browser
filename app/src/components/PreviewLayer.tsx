import { useLayoutEffect, useRef, useState } from "react";
import { formatSpan } from "../lib/prose";
import { useLore } from "../lib/queries";
import { TYPE_LABEL } from "../lib/labels";
import { usePreview } from "../state/preview";
import { Prose } from "./Prose";

const GAP = 10;
const EDGE = 12;

/** The hover preview: the linked file's tab, pulled part-way out. Mounted once at the app root. */
export function PreviewLayer() {
  const id = usePreview((s) => s.id);
  const anchor = usePreview((s) => s.anchor);
  const hold = usePreview((s) => s.hold);
  const hide = usePreview((s) => s.hide);
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number; above: boolean } | null>(null);

  const { data } = useLore("entity.preview", { ids: id ? [id] : [] }, { enabled: id !== null });
  const card = id ? data?.find((d) => d.id === id) : undefined;

  useLayoutEffect(() => {
    if (!anchor || !ref.current || !card) {
      setPos(null);
      return;
    }
    const box = ref.current.getBoundingClientRect();
    const roomBelow = window.innerHeight - anchor.bottom;
    const above = roomBelow < box.height + GAP + EDGE && anchor.top > box.height + GAP + EDGE;
    const left = Math.min(Math.max(EDGE, anchor.left), window.innerWidth - box.width - EDGE);
    const top = above ? anchor.top - box.height - GAP : anchor.bottom + GAP;
    setPos({ left, top, above });
  }, [anchor, card]);

  if (!id || !anchor || !card) return null;

  const span = formatSpan(card.eraStart, card.eraEnd);

  return (
    <div
      ref={ref}
      className={`preview${pos ? " is-placed" : ""}${pos?.above ? " is-above" : ""}`}
      style={pos ? { left: pos.left, top: pos.top } : { left: anchor.left, top: anchor.bottom + GAP }}
      role="tooltip"
      onMouseEnter={hold}
      onMouseLeave={() => hide()}
    >
      <div className="preview__tab form-label">
        {TYPE_LABEL[card.type]}
        {span ? <span className="preview__span">{span}</span> : null}
      </div>
      <div className="preview__body">
        <div className="preview__name">{card.name}</div>
        {card.tagline ? <div className="preview__tagline">{card.tagline}</div> : null}
        {card.status === "record" ? (
          <p className="preview__summary">On record, with no written profile yet.</p>
        ) : (
          <Prose text={card.summary} className="preview__summary" />
        )}
      </div>
    </div>
  );
}
