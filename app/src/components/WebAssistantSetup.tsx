import { useEffect, useId, useState } from "react";
import {
  forgetWebAssistantKey,
  freeToolModels,
  saveWebAssistant,
  webAssistantSettings,
  type ModelChoice,
} from "../lib/assistant-web";
import { openExternal } from "../lib/api";

/**
 * The web build's assistant runs on the visitor's own OpenRouter key. This form takes the key and
 * the model, keeps both in this browser only, and says so.
 */
export function WebAssistantSetup({ onSaved }: { onSaved: () => void }) {
  const id = useId();
  const stored = webAssistantSettings();
  const [key, setKey] = useState(stored.key);
  const [model, setModel] = useState(stored.model);
  const [models, setModels] = useState<ModelChoice[] | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    let live = true;
    freeToolModels()
      .then((list) => {
        if (!live) return;
        setModels(list);
        // With nothing chosen yet, start on the first free model so one press of Save is enough.
        setModel((m) => m || list[0]?.id || "");
      })
      .catch((err) => live && setListError(String(err instanceof Error ? err.message : err)));
    return () => {
      live = false;
    };
  }, []);

  const save = () => {
    saveWebAssistant({ key, model });
    setSaved(true);
    onSaved();
  };

  const forget = () => {
    forgetWebAssistantKey();
    setKey("");
    setSaved(false);
  };

  const known = models?.some((m) => m.id === model) ?? false;

  return (
    <form
      className="ask__setup"
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
    >
      <span className="form-label">Key and model</span>
      <p>
        On the web the archivist runs on your own{" "}
        <a
          className="link"
          href="https://openrouter.ai/keys"
          onClick={(e) => {
            e.preventDefault();
            void openExternal("https://openrouter.ai/keys");
          }}
        >
          OpenRouter key
        </a>
        . The key is stored in this browser only, and your questions go from this browser straight to OpenRouter. The free
        models cost nothing, and they answer less reliably than the desktop app's assistant.
      </p>

      <label className="form-label" htmlFor={`${id}-key`}>
        OpenRouter key
      </label>
      <input
        id={`${id}-key`}
        type="password"
        autoComplete="off"
        spellCheck={false}
        value={key}
        onChange={(e) => {
          setKey(e.target.value);
          setSaved(false);
        }}
        placeholder="sk-or-..."
      />

      <label className="form-label" htmlFor={`${id}-model`}>
        Model
      </label>
      {models && models.length > 0 ? (
        <select
          id={`${id}-model`}
          value={known ? model : ""}
          onChange={(e) => {
            setModel(e.target.value);
            setSaved(false);
          }}
        >
          {!known ? <option value="">{model ? `${model} (not in the free list)` : "Choose a model"}</option> : null}
          {models.map((m) => (
            <option key={m.id} value={m.id}>
              {m.name}
            </option>
          ))}
        </select>
      ) : (
        <input
          id={`${id}-model`}
          type="text"
          spellCheck={false}
          value={model}
          onChange={(e) => {
            setModel(e.target.value);
            setSaved(false);
          }}
          placeholder="The model's id on OpenRouter"
        />
      )}
      <p className="hint">
        {listError
          ? `The list of free models could not be loaded (${listError}). Type a model's id from OpenRouter.`
          : models
            ? `${models.length} free models that can use the archive's lookups, from OpenRouter's own list.`
            : "Loading the free models from OpenRouter."}
      </p>

      <div className="ask__setup-actions">
        <button type="submit" className="btn btn--solid" disabled={!key.trim() || !model.trim()}>
          {saved ? "Saved" : "Save"}
        </button>
        <button type="button" className="btn" onClick={forget} disabled={!key}>
          Forget the key
        </button>
      </div>
    </form>
  );
}
