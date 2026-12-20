import type { ReactNode } from "react";
import type { Certainty } from "../../lib/api-types";

export interface CheckOption<T extends string> {
  value: T;
  label: string;
  /** Drawn before the label: a line sample or a plate. */
  sample?: ReactNode;
  title?: string;
}

/** A row of form checkboxes. Ticking every box and ticking none are both allowed; the screen says what none means. */
export function Checks<T extends string>({
  legend,
  options,
  selected,
  onChange,
  disabled,
}: {
  legend: string;
  options: CheckOption<T>[];
  selected: T[];
  onChange: (next: T[]) => void;
  disabled?: boolean;
}) {
  return (
    <fieldset className="ticks" disabled={disabled}>
      <legend className="visually-hidden">{legend}</legend>
      {options.map((o) => {
        const on = selected.includes(o.value);
        return (
          <label key={o.value} className="tick" title={o.title}>
            <input
              type="checkbox"
              checked={on}
              onChange={() => onChange(on ? selected.filter((v) => v !== o.value) : [...selected, o.value])}
            />
            <span className="tick__box" aria-hidden="true" />
            {o.sample}
            <span className="tick__label">{o.label}</span>
          </label>
        );
      })}
    </fieldset>
  );
}

/** A short sample of how a grade of certainty is drawn on the chart. */
export function LineSample({ certainty, mention }: { certainty?: Certainty; mention?: boolean }) {
  const cls = mention ? "wire wire--mention" : `wire wire--${certainty}`;
  return (
    <svg className="linesample" width="30" height="10" viewBox="0 0 30 10" aria-hidden="true">
      <g className={cls}>
        {certainty === "disputed" && !mention ? (
          <>
            <path d="M1,5 H29" className="wire__outer" />
            <path d="M1,5 H29" className="wire__inner" />
          </>
        ) : (
          <path d="M1,5 H29" className="wire__line" />
        )}
      </g>
    </svg>
  );
}
