import { useEffect, useState, type ReactNode } from "react";
import { Link } from "react-router";
import { ERAS, erasOf } from "../lib/eras";

/** One field of the file's header form. */
export function Cell({
  label,
  children,
  className,
}: {
  label: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={className ? `cell ${className}` : "cell"}>
      <span className="form-label">{label}</span>
      <div className="cell__value">{children}</div>
    </div>
  );
}

/** A body row: a note in the left margin and the text beside it. */
export function Row({
  note,
  plainNote,
  tight,
  id,
  children,
}: {
  note?: ReactNode;
  /** No leader line from the note to the text. */
  plainNote?: boolean;
  tight?: boolean;
  id?: string;
  children: ReactNode;
}) {
  return (
    <section className={tight ? "row row--tight" : "row"} id={id}>
      <div className={note ? (plainNote ? "note note--plain" : "note") : undefined}>{note}</div>
      <div className="text">{children}</div>
    </section>
  );
}

interface FileSheetProps {
  /** Changes when a different file is opened; replays the synchronization scan. */
  fileKey: string;
  /** Top-left cell of the header, usually the file's number in its series. */
  index?: ReactNode;
  indexLabel?: string;
  titleLabel: string;
  title: ReactNode;
  subtitle?: ReactNode;
  /** Top-right cell: clearance, scope or another control. */
  control?: ReactNode;
  controlLabel?: string;
  /** The row of smaller fields under the title. */
  fields?: ReactNode;
  /** In-universe years this file covers; pulls out the matching era tabs. */
  years?: { start?: number | null; end?: number | null };
  foot?: ReactNode;
  /** Rendered under the sheet (next and previous file). */
  after?: ReactNode;
  children: ReactNode;
}

/** The sheet every screen is printed on: header form, body, and the saga's era tabs on its edge. */
export function FileSheet(props: FileSheetProps) {
  const { fileKey, years } = props;
  const [syncing, setSyncing] = useState(true);

  useEffect(() => {
    setSyncing(true);
    const t = window.setTimeout(() => setSyncing(false), 700);
    return () => window.clearTimeout(t);
  }, [fileKey]);

  const touched = erasOf(years?.start, years?.end).map((e) => e.id);
  const current = touched[0];

  return (
    <article className={syncing ? "file is-syncing" : "file"}>
      <div className="file__sheet">
        <header className="file__head">
          <Cell label={props.indexLabel ?? "File"} className="cell--index">
            {props.index ?? null}
          </Cell>
          <div className="cell cell--title">
            <span className="form-label">{props.titleLabel}</span>
            <h1 className="cell__value">{props.title}</h1>
            {props.subtitle ? <div className="cell__sub">{props.subtitle}</div> : null}
          </div>
          <div className="cell cell--control">
            <span className="form-label">{props.controlLabel ?? "Clearance"}</span>
            {props.control ?? null}
          </div>
          {props.fields ? <div className="file__fields">{props.fields}</div> : null}
        </header>

        <div className="file__body">{props.children}</div>

        {props.foot ? <footer className="file__foot">{props.foot}</footer> : null}
      </div>

      <nav className="file__tabs" aria-label="Jump to an era of the saga">
        {ERAS.map((era) => (
          <Link
            key={era.id}
            to={`/saga?era=${era.id}`}
            className={`era-tab${era.id === current ? " is-current" : touched.includes(era.id) ? " is-touched" : ""}`}
            aria-current={era.id === current ? "true" : undefined}
            title={era.label}
          >
            <span className="era-tab__full">{era.label}</span>
            <span className="era-tab__short">{era.short}</span>
          </Link>
        ))}
      </nav>

      {props.after}
    </article>
  );
}

/** The sheet while its record loads: ruled lines waiting to be filled in. */
export function FileBlank({ label }: { label: string }) {
  return (
    <article className="file" aria-busy="true">
      <div className="file__sheet">
        <header className="file__head">
          <Cell label="File" className="cell--index">
            <span aria-hidden="true">--</span>
          </Cell>
          <div className="cell cell--title">
            <span className="form-label">{label}</span>
            <div className="blank-line" style={{ height: "2.2rem", width: "62%", marginTop: "0.5rem" }} />
          </div>
          <div className="cell cell--control">
            <span className="form-label">Status</span>
            <span className="cell__value">Retrieving</span>
          </div>
        </header>
        <div className="file__blank">
          <div />
          <div>
            {Array.from({ length: 9 }, (_, i) => (
              <div key={i} className="blank-line" />
            ))}
          </div>
        </div>
      </div>
    </article>
  );
}

/** The sheet when a record cannot be shown. Says what is wrong and what to do. */
export function FileNotice({ title, children }: { title: string; children: ReactNode }) {
  return (
    <article className="file">
      <div className="file__sheet">
        <div className="file__notice">
          <h2>{title}</h2>
          {children}
        </div>
      </div>
    </article>
  );
}
