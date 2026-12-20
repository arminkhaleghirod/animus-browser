import { Link } from "react-router";
import { FileBlank, FileNotice, FileSheet, Row } from "../components/FileSheet";
import { Stamp } from "../components/Stamp";
import type { Certainty } from "../lib/api-types";
import { CERTAINTY_HELP } from "../lib/labels";
import { useLore } from "../lib/queries";
import { useScope, useTheme, useTourOrder, useUser, type Theme, type TourOrder } from "../state/user";

const GRADES: Certainty[] = ["canon", "inferred", "theory", "disputed", "non-canon"];

function two(n: number): string {
  return String(n).padStart(2, "0");
}

function fmt(n: number): string {
  return n.toLocaleString("en-US");
}

/** One line of the settings form: what it is, what it does, and the control. */
function Setting({ name, help, children }: { name: string; help: string; children: React.ReactNode }) {
  return (
    <div className="setting">
      <div className="setting__what">
        <span className="setting__name">{name}</span>
        <span className="hint">{help}</span>
      </div>
      <div className="setting__control">{children}</div>
    </div>
  );
}

function Choice<T extends string>({
  label,
  value,
  options,
  onPick,
}: {
  label: string;
  value: T | null;
  options: { value: T; label: string }[];
  onPick: (v: T) => void;
}) {
  return (
    <span className="seg" role="group" aria-label={label}>
      {options.map((o) => (
        <button key={o.value} type="button" aria-pressed={value === o.value} onClick={() => onPick(o.value)}>
          {o.label}
        </button>
      ))}
    </span>
  );
}

function Declassified() {
  const unlocked = useUser((s) => s.unlockedMedia);
  const unlockMedia = useUser((s) => s.unlockMedia);
  const cards = useLore("entity.preview", { ids: unlocked }, { enabled: unlocked.length > 0 });
  const names = new Map((cards.data ?? []).map((c) => [c.id, c.name]));

  if (unlocked.length === 0) return <p className="hint">No release is declassified.</p>;
  return (
    <ul className="setting__list" aria-label="Declassified releases">
      {unlocked.map((id) => (
        <li key={id}>
          <Link to={`/file/${id}`} className="link">
            {names.get(id) ?? (cards.isError ? id : "Retrieving")}
          </Link>
          <button type="button" className="btn btn--cell" onClick={() => void unlockMedia(id, false)}>
            Classify again
          </button>
        </li>
      ))}
    </ul>
  );
}

function Settings() {
  const theme = useTheme();
  const order = useTourOrder();
  const scope = useScope();
  const mode = useUser((s) => s.spoilerMode);
  const depth = useUser((s) => (s.settings.tourDepth === "brief" ? "brief" : "full"));
  const setSetting = useUser((s) => s.setSetting);
  const setSpoilerMode = useUser((s) => s.setSpoilerMode);
  const scopeCard = useLore("entity.preview", { ids: scope ? [scope] : [] }, { enabled: scope !== null });

  return (
    <div className="settings">
      <Setting name="Theme" help="Lab is light. Night is dark.">
        <Choice<Theme>
          label="Theme"
          value={theme}
          options={[
            { value: "lab", label: "Lab" },
            { value: "night", label: "Night" },
          ]}
          onPick={(v) => void setSetting("theme", v)}
        />
      </Setting>

      <Setting
        name="Clearance"
        help={
          mode === "unset"
            ? "Not chosen yet. Gated hides major spoilers under black bars. Full shows everything."
            : mode === "gated"
              ? "Major spoilers stay under black bars until you lift them."
              : "Nothing is held back."
        }
      >
        <Choice<"gated" | "full">
          label="Clearance"
          value={mode === "unset" ? null : mode}
          options={[
            { value: "gated", label: "Gated" },
            { value: "full", label: "Full" },
          ]}
          onPick={(v) => void setSpoilerMode(v)}
        />
      </Setting>

      <Setting
        name="Declassified releases"
        help={mode === "full" ? "Clearance is full, so every release is already open." : "Releases whose spoilers you chose to show while gated."}
      >
        <Declassified />
      </Setting>

      <Setting name="Order of the saga" help="Story follows the dates of the events. Release follows the order the games came out.">
        <Choice<TourOrder>
          label="Order of the saga"
          value={order}
          options={[
            { value: "chrono", label: "Story" },
            { value: "release", label: "Release" },
          ]}
          onPick={(v) => void setSetting("tourOrder", v)}
        />
      </Setting>

      <Setting name="Telling" help="Full gives each memory in detail. Brief gives its short form.">
        <Choice<"full" | "brief">
          label="Telling"
          value={depth}
          options={[
            { value: "full", label: "Full" },
            { value: "brief", label: "Brief" },
          ]}
          onPick={(v) => void setSetting("tourDepth", v)}
        />
      </Setting>

      {scope ? (
        <Setting name="World" help="Every list, chart and search is limited to this release.">
          <span className="setting__value">{scopeCard.data?.[0]?.name ?? "One release"}</span>
          <button type="button" className="btn btn--cell" onClick={() => void setSetting("scope", null)}>
            Leave this world
          </button>
        </Setting>
      ) : null}
    </div>
  );
}

function Numbers() {
  const stats = useLore("stats", {});
  if (stats.isError) {
    return <p className="hint">The archive's numbers could not be read: {stats.error.message}</p>;
  }
  if (!stats.data) return <div className="blank-line" style={{ width: "60%" }} />;
  const s = stats.data;
  const built = new Date(s.builtAt);
  const rows: [string, string][] = [
    ["Files", fmt(s.entities)],
    ["Written profiles", fmt(s.full)],
    ["Record only", fmt(s.records)],
    ["Chapters", fmt(s.tourChapters)],
    ["Words in the tour", fmt(s.tourWords)],
    ["Moments", fmt(s.moments)],
    ["Links", fmt(s.relations)],
    ["Built", Number.isNaN(built.getTime()) ? s.builtAt : built.toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" })],
  ];
  return (
    <dl className="numbers">
      {rows.map(([k, v]) => (
        <div key={k}>
          <dt>{k}</dt>
          <dd>{v}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Sources and settings. */
export function About() {
  const stats = useLore("stats", {});
  if (stats.isError) {
    return (
      <FileNotice title="Sources and settings could not be read">
        <p>{stats.error.message}</p>
        <p>Restart the Animus Browser. If this repeats, the lore database may be missing from the app's folder.</p>
      </FileNotice>
    );
  }
  if (!stats.data) return <FileBlank label="Sources and settings" />;
  const built = new Date(stats.data.builtAt);

  return (
    <FileSheet
      fileKey="about"
      indexLabel="Archive wave"
      index={two(stats.data.wave)}
      titleLabel="Reference"
      title="Sources and settings"
      controlLabel="Built"
      control={
        <span className="cell__value">
          {Number.isNaN(built.getTime())
            ? stats.data.builtAt
            : built.toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric" })}
        </span>
      }
    >
      <Row note={<span className="form-label note__label">Settings</span>}>
        <h2 className="visually-hidden">Settings</h2>
        <Settings />
      </Row>

      <Row note={<span className="form-label note__label">What this is</span>}>
        <h2 className="visually-hidden">What this is</h2>
        <p className="about-p">
          The Animus Browser is an unofficial, non-commercial fan project. It is not affiliated with or endorsed by Ubisoft.
          Assassin's Creed and its names, characters and artwork belong to Ubisoft.
        </p>
      </Row>

      <Row note={<span className="form-label note__label">Where the lore comes from</span>}>
        <h2 className="visually-hidden">Where the lore comes from</h2>
        <p className="about-p">
          Every entry is written in original words, from facts in the Assassin's Creed Wiki, Wikipedia, official releases and community
          discussion. Each file lists its own sources. Fan theories are labelled as fan theories, and every claim carries a grade of
          certainty.
        </p>
        <p className="about-p">
          The entries were drafted and cross-checked by AI models working from those sources, so mistakes are possible. Check a
          file's sources before you rely on a detail.
        </p>
        <p className="about-p">
          The wiki's text is licensed under Creative Commons Attribution-ShareAlike, and so is this archive's: you may reuse the text
          under CC BY-SA 4.0 if you credit the Animus Browser and the Assassin's Creed Wiki's contributors and share your version
          under the same licence.
        </p>
        <ul className="grades" aria-label="The five grades of certainty">
          {GRADES.map((g) => (
            <li key={g}>
              <Stamp certainty={g} always />
              <span>{CERTAINTY_HELP[g]}</span>
            </li>
          ))}
        </ul>
      </Row>

      <Row note={<span className="form-label note__label">Images</span>}>
        <h2 className="visually-hidden">Images</h2>
        <p className="about-p">
          Game images belong to Ubisoft. They are shown live from their wiki page and are never copied into the app. Images stored in
          the app are public-domain or Creative Commons works from Wikimedia Commons, credited on the files that show them.
        </p>
      </Row>

      <Row note={<span className="form-label note__label">The archive in numbers</span>}>
        <h2 className="visually-hidden">The archive in numbers</h2>
        <Numbers />
      </Row>
    </FileSheet>
  );
}
