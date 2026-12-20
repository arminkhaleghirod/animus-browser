import { useRef, type ReactNode } from "react";
import { Link } from "react-router";
import { prefetchLore } from "../lib/queries";
import { usePreview } from "../state/preview";

/** Where an id lives in the app. Tour chapters and their sections have their own reader. */
export function pathFor(id: string): string {
  if (id.startsWith("tour-")) {
    const [chapter, section] = id.split("#");
    return section ? `/saga/${chapter}?at=${section}` : `/saga/${chapter}`;
  }
  return `/file/${id}`;
}

interface EntryLinkProps {
  id: string;
  children: ReactNode;
  className?: string;
  /** Skip the hover preview (inside a preview card, or in dense lists). */
  quiet?: boolean;
}

/** A link to a file. Hovering pulls the file's tab into view as a preview. */
export function EntryLink({ id, children, className, quiet }: EntryLinkProps) {
  const ref = useRef<HTMLAnchorElement>(null);
  const show = usePreview((s) => s.show);
  const hide = usePreview((s) => s.hide);
  const isTour = id.startsWith("tour-");

  const enter = () => {
    if (quiet || isTour || !ref.current) return;
    void prefetchLore("entity.preview", { ids: [id] });
    show(id, ref.current.getBoundingClientRect());
  };

  return (
    <Link
      ref={ref}
      to={pathFor(id)}
      className={className ?? "link"}
      onMouseEnter={enter}
      onMouseLeave={() => hide()}
      onFocus={enter}
      onBlur={() => hide()}
      onClick={() => hide(true)}
    >
      {children}
    </Link>
  );
}
