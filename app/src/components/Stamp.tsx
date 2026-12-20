import type { Certainty } from "../lib/api-types";
import { CERTAINTY_HELP, CERTAINTY_LABEL } from "../lib/labels";

/** The grade stamped on anything that is not plain canon. Renders nothing for canon. */
export function Stamp({ certainty, always }: { certainty: Certainty; always?: boolean }) {
  if (certainty === "canon" && !always) return null;
  return (
    <span className={`stamp stamp--${certainty}`} title={CERTAINTY_HELP[certainty]}>
      {CERTAINTY_LABEL[certainty]}
    </span>
  );
}
