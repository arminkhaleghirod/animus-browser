# Building screens for the Animus Browser

Read this before you touch the interface. It is the working agreement for everyone building a screen.

## What the app is

A private Windows desktop app (Tauri 2: Rust core, React 19 + TypeScript + Vite interface) for browsing Assassin's Creed lore. One reader, the owner. Window from 1100 by 700 up to full HD. No mobile layout.

Read `PRODUCT.md` (what the owner asked for) and `.impeccable/surfaces/app-src-app-tsx.md` (the chosen visual direction and its contract). The owner named three failures to avoid: not Animus enough, feels like a wiki, too busy.

## The world: The Abstergo File

Every subject in the saga is a file Abstergo keeps, read from inside an Animus session. A screen is one sheet of memo stock on a lab-white ground. The existing code is the authority; match it.

- Reference screens: `app/src/routes/Chapter.tsx` (a tour chapter) and `app/src/routes/Saga.tsx` (the tour index).
- Building blocks: `components/FileSheet.tsx` (`FileSheet`, `Cell`, `Row`, `FileBlank`, `FileNotice`), `components/Prose.tsx` (`Prose`, `Redaction`, `RevealAll`), `components/EntryLink.tsx`, `components/RefLink.tsx`, `components/Stamp.tsx`, `components/Clearance.tsx`.
- Styles: `styles/tokens.css` (every colour, size, space and timing), `base.css`, `file.css`, `prose.css`, `controls.css`, `saga.css`.

Rules of the world:

1. **Every screen is a file sheet.** Use `FileSheet`. Its header is a form of labelled cells (`Cell`). Its body is rows (`Row`): a note in the left margin, the text beside it, joined by a leader line. No sidebars, no card grids, no tab bars, no dashboards, no infobox tables.
2. **Facts are pinned to their subject, never stacked in a table.** Use margin notes and leader lines. A list of facts is a ruled list of lines, like `.logline` in `saga.css`.
3. **Colour has jobs.** Ink and steel for everything. Cyan only for what is live, linked or interactive. Red only for what is classified (spoilers). Never use red for errors, warnings or delete actions. Use tokens only, never a literal colour, so the night theme keeps working.
4. **Three voices.** Bitter (`--font-text`) for titles and all reading text. Barlow Semi Condensed (`--font-form`) for labels and controls. Michroma (`--font-machine`) only for the machine's own short strings: numbers, codes, sync. Sizes from the tokens; no fluid type.
5. **Paper is square.** `--radius-paper` on everything. The nav capsule is the one round object.
6. **Calm.** One thing in focus. Generous space, more above a heading than below it. If a screen starts to look like a control panel, remove things.
7. **Motion means state.** Use `--t-state` and `--ease-out` for hover and state changes. The file's opening scan already exists. Add no decorative animation and respect `prefers-reduced-motion`.
8. **Certainty and spoilers are always shown.** Anything whose `certainty` is not `canon` carries a `<Stamp>`. Prose goes through `<Prose>`, which draws classified passages as black bars. A whole section, moment or relation whose `spoiler` is not `none` must be hidden the same way in gated mode: check `useSpoilerOpen(mediaId)` and wrap it in `<Redaction>` or a classified block. Fan theories are always labelled as fan theories.
9. **Words.** Plain, sentence case, the product's own terms: file, memory log, memory, release, thread, clearance, declassify, set aside. Controls name their action. Errors name the problem and the way out. No em dashes or en dashes, no exclamation marks, no "not X but Y", no hype.
10. **Every state exists.** Loading (`FileBlank` or `.blank-line` rules, never a spinner in the middle of content), empty (say what will appear here), error (`FileNotice`: cause and recovery), plus hover, focus-visible, active and disabled on every control. Everything works from the keyboard.

Before you write interface code, read the impeccable skill's `reference/craft-floor.md` and hold to it. Two of its points matter most here: no kicker or eyebrow label above a heading (the form labels inside the file's header form are the one native exception), and no same-size cards as page structure.

## Data

- `app/src/lib/api-types.ts` is the contract with the Rust core. `useLore(command, args)` from `lib/queries.ts` runs a read command and caches it. Results never go stale.
- The reader's state (clearance, unlocked releases, set-aside files, read memories, settings) is in `state/user.ts`: `useUser`, `useSpoilerOpen`, `useScope`, `useTheme`, `useTourOrder`.
- **Scope.** The reader can step inside one release's world. `useScope()` returns that release's id or null. Every list, search, graph and timeline query you make must pass `mediaId: scope ?? undefined`.
- Links to files use `<EntryLink id>` or `<RefLink item>`. A `Ref` with no `id` has no file: show its name plainly, as `RefLink` does.
- Addresses are listed at the top of `app/src/router.tsx`. The router already points at your component. Do not edit the router.
- Formatting helpers: `lib/prose.ts` (`formatYear`, `formatSpan`, `plainText`), `lib/labels.ts` (type, role, certainty and relation wording), `lib/eras.ts`.
- External links (sources) open in the system browser with `openExternal` from `lib/api.ts`.

## Trying things

The Rust dev bridge is already running on `http://127.0.0.1:1430` with a small invented sample database, and the interface dev server on `http://localhost:1420`. Do not start, stop or rebuild either. Do not use the browser tools: another worker is using the browser pane. To see real response shapes, post to the bridge, for example:

```
curl -s -X POST http://127.0.0.1:1430/api/entity.list -H "content-type: application/json" -d "{\"type\":\"character\"}"
```

The sample data is tiny and invented. Build for the real thing: 30,000 entries, 6,000 characters, names with diacritics, long names, entries with fifty relations and entries with none.

## Boundaries

- Own only the files your task names. If a shared file needs a change, do not make it: say so in your report.
- New shared helpers go in new files.
- Add no dependencies without saying why in your report. Already installed: react-router, @tanstack/react-query, @tanstack/react-virtual, zustand, d3-force, lucide-react.
- Finish with `pnpm -C app exec tsc --noEmit` passing. Do not run `vite build`.

## Report back

In under 250 words: the files you wrote, what each screen does, anything you could not finish, anything in the contract or the shared components that got in your way, and anything you want the visual reviewer to look at first.
