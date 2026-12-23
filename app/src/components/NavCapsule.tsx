import { BookOpenText, CalendarRange, FolderOpen, Lock, LockOpen, MessageSquareText, Moon, Search, Settings, Sun, Waypoints, X } from "lucide-react";
import { Link, NavLink } from "react-router";
import { useLore } from "../lib/queries";
import { useUi } from "../state/ui";
import { useScope, useTheme, useUser } from "../state/user";
import { Mark } from "./Mark";

function ScopeChip({ mediaId }: { mediaId: string }) {
  const setSetting = useUser((s) => s.setSetting);
  const { data } = useLore("entity.preview", { ids: [mediaId] });
  const name = data?.[0]?.name ?? "One release";
  return (
    <span className="capsule__scope" title={`Everything is limited to ${name}`}>
      <Link to={`/file/${mediaId}`} className="capsule__scope-name">
        Inside {name}
      </Link>
      <button type="button" aria-label="Leave this world and see the whole saga" onClick={() => void setSetting("scope", null)}>
        <X />
      </button>
    </span>
  );
}

/** The one piece of chrome: a capsule floating over the session. */
export function NavCapsule() {
  const scope = useScope();
  const theme = useTheme();
  const spoilerMode = useUser((s) => s.spoilerMode);
  const setSpoilerMode = useUser((s) => s.setSpoilerMode);
  const setSetting = useUser((s) => s.setSetting);
  const read = useUser((s) => s.readSections.length);
  const setPalette = useUi((s) => s.setPalette);
  const assistantOpen = useUi((s) => s.assistantOpen);
  const setAssistant = useUi((s) => s.setAssistant);

  const index = useLore("tour.index", {});
  const total = index.data?.reduce((sum, c) => sum + c.sectionCount, 0) ?? 0;
  const sync = total > 0 ? Math.round((Math.min(read, total) / total) * 100) : 0;

  const full = spoilerMode === "full";

  return (
    <nav className="capsule" aria-label="Animus Browser">
      <Link to="/" className="capsule__mark" aria-label="Animus Browser, session start">
        <Mark />
        <span className="machine">Animus</span>
      </Link>

      <span className="capsule__sep" aria-hidden="true" />

      {/* The four sections. On a phone this group docks to the foot of the window as its own capsule. */}
      <div className="capsule__sections">
      <NavLink to="/files" className="capsule__item">
        <FolderOpen />
        <span className="capsule__word">Files</span>
      </NavLink>
      <NavLink to="/network" className="capsule__item">
        <Waypoints />
        <span className="capsule__word">Network</span>
      </NavLink>
      <NavLink to="/timeline" className="capsule__item">
        <CalendarRange />
        <span className="capsule__word">Timeline</span>
      </NavLink>
      <NavLink to="/saga" className="capsule__item">
        <BookOpenText />
        <span className="capsule__word">Saga</span>
      </NavLink>
      </div>

      <span className="capsule__sep" aria-hidden="true" />

      {scope ? <ScopeChip mediaId={scope} /> : null}

      <button type="button" className="capsule__item capsule__search" aria-label="Search the archive" onClick={() => setPalette(true)}>
        <span style={{ display: "inline-flex", alignItems: "center", gap: "0.45rem" }}>
          <Search />
          <span className="capsule__search-text">
            Search<span className="capsule__search-rest"> the archive</span>
          </span>
        </span>
        <span className="kbd">Ctrl K</span>
      </button>

      <button
        type="button"
        className="capsule__item"
        aria-pressed={assistantOpen}
        onClick={() => setAssistant(!assistantOpen)}
        title="Ask the archive a question"
      >
        <MessageSquareText />
        <span className="capsule__word">Ask</span>
      </button>

      <button
        type="button"
        className="capsule__item"
        onClick={() => void setSpoilerMode(full ? "gated" : "full")}
        title={
          full
            ? "Clearance: full. Every spoiler is shown. Click to put spoilers back under black bars."
            : "Clearance: gated. Major spoilers stay under black bars until you lift them. Click to show everything."
        }
      >
        {full ? <LockOpen /> : <Lock />}
        <span className="capsule__word">{full ? "Full" : "Gated"}</span>
      </button>

      <button
        type="button"
        className="capsule__item"
        aria-label={theme === "night" ? "Switch to the lab theme" : "Switch to the night theme"}
        title={theme === "night" ? "Lab theme" : "Night theme"}
        onClick={() => void setSetting("theme", theme === "night" ? "lab" : "night")}
      >
        {theme === "night" ? <Sun /> : <Moon />}
      </button>

      <NavLink to="/about" className="capsule__item" aria-label="Sources and settings" title="Sources and settings">
        <Settings />
      </NavLink>

      <Link to="/saga" className="capsule__sync machine" title={`${read} of ${total} memories read`}>
        Sync <b>{sync}%</b>
      </Link>
    </nav>
  );
}
