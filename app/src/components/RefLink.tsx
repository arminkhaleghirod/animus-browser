import type { Ref } from "../lib/api-types";
import { EntryLink } from "./EntryLink";

/** A reference shown as a link when the file exists, and as a plain name when it does not. */
export function RefLink({ item, quiet }: { item: Ref; quiet?: boolean }) {
  if (item.id) {
    return (
      <EntryLink id={item.id} quiet={quiet}>
        {item.name}
      </EntryLink>
    );
  }
  return (
    <span className="ghost" title={`No file on ${item.name} yet`}>
      {item.name}
    </span>
  );
}

/** Several references in a row, separated by commas. */
export function RefList({ items, quiet }: { items: Ref[]; quiet?: boolean }) {
  return (
    <>
      {items.map((item, i) => (
        <span key={item.id ?? item.name}>
          {i > 0 ? ", " : null}
          <RefLink item={item} quiet={quiet} />
        </span>
      ))}
    </>
  );
}
