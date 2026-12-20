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
  const location = useLocation();

  useEffect(() => {
    void useUser.getState().load();
  }, []);

  // A new file starts at its top, and any hover preview from the last one is dropped.
  useEffect(() => {
    usePreview.getState().hide(true);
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
    <div className="shell">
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
