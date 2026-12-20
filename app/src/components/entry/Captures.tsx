import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { call, inTauri, mediaUrl } from "../../lib/api";
import type { CaptureList } from "../../lib/api-types";
import { Row } from "../FileSheet";

/** Open (and create if needed) this entry's captures folder in the system file manager. App only. */
async function openFolder(entityId: string): Promise<void> {
  const { invoke } = await import("@tauri-apps/api/core");
  await invoke("open_captures_folder", { entityId });
}

function Capture({ path, name }: { path: string; name: string }) {
  const [failed, setFailed] = useState(false);
  if (failed) return null;
  return (
    <figure className="exhibit">
      <img
        className="exhibit__image"
        src={mediaUrl(path)}
        alt={`Your capture: ${name}`}
        loading="lazy"
        decoding="async"
        onError={() => setFailed(true)}
      />
      <figcaption>
        <span className="credit">{name}</span>
      </figcaption>
    </figure>
  );
}

/**
 * The reader's own screenshots for one entry: image files they drop into this entry's folder.
 * The folder is read again whenever the window regains focus, so a new file shows up without a restart.
 */
export function Captures({ id, name }: { id: string; name: string }) {
  const [opening, setOpening] = useState<string | null>(null);
  const list = useQuery<CaptureList>({
    queryKey: ["captures.list", { entityId: id }],
    queryFn: () => call("captures.list", { entityId: id }),
    staleTime: 0,
    refetchOnWindowFocus: true,
  });

  if (!list.data) return null;
  const { files, folder } = list.data;

  const open = () => {
    setOpening(null);
    openFolder(id).catch((err) => setOpening(typeof err === "string" ? err : "The folder could not be opened."));
  };

  return (
    <Row
      note={
        <>
          <span className="form-label note__label">Your captures</span>
          {files.length > 0 ? (
            <span className="note__date">
              {files.length} {files.length === 1 ? "image" : "images"}
            </span>
          ) : null}
        </>
      }
      plainNote
    >
      {files.length > 0 ? (
        <div className="exhibits">
          {files.map((f) => (
            <Capture key={f.path} path={f.path} name={f.name} />
          ))}
        </div>
      ) : (
        <p className="onfile" style={{ marginBottom: "var(--s2)" }}>
          None yet. Put your own screenshots of {name} in this file's folder and they appear here.
        </p>
      )}
      <p className="captures__folder">
        <code>{folder}</code>
        {inTauri ? (
          <button type="button" className="btn btn--cell" onClick={open}>
            Open the folder
          </button>
        ) : null}
      </p>
      {opening ? <p className="hint">{opening}</p> : null}
    </Row>
  );
}
