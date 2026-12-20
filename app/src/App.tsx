import { useEffect, useRef } from "react";
import { Outlet, useLocation } from "react-router";
import { AssistantDrawer } from "./components/AssistantDrawer";
import { ClearancePrompt } from "./components/ClearancePrompt";
import { CommandPalette } from "./components/CommandPalette";
import { FileBlank, FileNotice } from "./components/FileSheet";
import { NavCapsule } from "./components/NavCapsule";
import { PreviewLayer } from "./components/PreviewLayer";
import { StoryBar } from "./components/StoryBar";
import { inTauri, onWeb } from "./lib/api";
import { usePreview } from "./state/preview";
import { useUi } from "./state/ui";
import { useUser } from "./state/user";

/** The session shell: the ground, the nav capsule, and whichever file is open. */
export default function App() {
  const loaded = useUser((s) => s.loaded);
  const error = useUser((s) => s.error);
  const stage = useRef<HTMLElement>(null);
  const shell = useRef<HTMLDivElement>(null);
  const location = useLocation();

  useEffect(() => {
    void useUser.getState().load();
  }, []);

  // On a phone the section capsule at the foot steps aside while the reader scrolls down the
  // page and returns on the first scroll back up. Wide windows ignore the mark this leaves.
  useEffect(() => {
    const el = stage.current;
    const root = shell.current;
    if (!el || !root) return;
    let last = el.scrollTop;
    const onScroll = () => {
      const top = el.scrollTop;
      const moved = top - last;
      if (Math.abs(moved) < 12) return;
      last = top;
      const nearEnd = el.scrollHeight - top - el.clientHeight < 48;
      if (moved > 0 && top > 96 && !nearEnd) root.dataset.nav = "away";
      else delete root.dataset.nav;
    };
    el.addEventListener("scroll", onScroll, { passive: true });
    return () => el.removeEventListener("scroll", onScroll);
  }, []);

  // The part of the window an on-screen keyboard leaves visible, for panels that fill a phone.
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const set = () => {
      const style = document.documentElement.style;
      style.setProperty("--vv-height", `${Math.round(vv.height)}px`);
      style.setProperty("--vv-top", `${Math.round(vv.offsetTop)}px`);
    };
    set();
    vv.addEventListener("resize", set);
    vv.addEventListener("scroll", set);
    return () => {
      vv.removeEventListener("resize", set);
      vv.removeEventListener("scroll", set);
    };
  }, []);

  // A new file starts at its top, and any hover preview from the last one is dropped.
  useEffect(() => {
    usePreview.getState().hide(true);
    if (shell.current) delete shell.current.dataset.nav;
    if (!location.search.includes("at=")) stage.current?.scrollTo({ top: 0 });
  }, [location.pathname, location.search]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        useUi.getState().setPalette(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <div className="shell" ref={shell}>
      <NavCapsule />
      <main className="stage" ref={stage}>
        {!loaded ? (
          <FileBlank label="Opening session" />
        ) : error ? (
          <FileNotice title="The archive is not connected">
            <p>{error}</p>
            {onWeb ? (
              <p>Reload the page to open the archive again.</p>
            ) : inTauri ? (
              <p>
                The lore database should sit beside the app as <code>resources/lore.db</code>. Rebuild it with{" "}
                <code>python tools/content/build_db.py</code> and start the app again.
              </p>
            ) : (
              <p>
                In a browser the interface talks to the Rust dev bridge. Start it with{" "}
                <code>cargo run -p lore-core --features devserver --bin devserver</code> and reload.
              </p>
            )}
          </FileNotice>
        ) : (
          <Outlet />
        )}
      </main>
      {loaded && !error ? <StoryBar /> : null}
      <PreviewLayer />
      <CommandPalette />
      <AssistantDrawer />
      {loaded && !error ? <ClearancePrompt /> : null}
    </div>
  );
}
