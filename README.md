# Animus Browser

An Assassin's Creed lore browser: a file on every person, place, group and relic in the series, the links between them, and the whole story in order for when you want to read it straight through. It runs as a desktop app or in a browser, with no server behind it.

**Read it online: https://arminkhaleghirod.github.io/animus-browser/**

![The front page: search, the archive by kind of file, and the ways through it](docs/readme/home.png)

An unofficial fan project. Not affiliated with or endorsed by Ubisoft. See [NOTICE.md](NOTICE.md).

## What it is

Most lore sites are a pile of separate pages. This is one archive where every file knows what it is linked to, so you can look anything up and keep going from there.

- **Files.** 982 written entries: 366 characters, 208 places, 122 releases, 91 groups, 72 events, 62 concepts and 31 relics. Another 14,000 entries carry facts and appearances but no written profile yet, and say so.
- **Connections.** 10,000 typed links (father, mentor, killer, member, wielder) and 9,000 dated moments feed a network chart, a path finder between any two entries, and one timeline from 80,000 BCE to the present day.
- **Games as worlds.** Open a game and everything narrows to it: its story, cast, places, how it plays, how it was received and where it stretched the lore.
- **Threads.** Fifteen stories that run across many releases, such as Desmond's bloodlines or the life of one Apple of Eden, told from every game, novel and comic that touches them.
- **Fan theories.** Fifteen of the best known, each stamped as a fan theory, with the evidence for and against and where it stands.
- **The saga.** For reading it all in order: 31 chapters walk through the main story, every main game's historical story and its present-day story, plus an opening chapter on the Isu. 72 side stories (expansions, spin-off games, novels, comics and films) sit between them where they happen. About 260,000 words.
- **Spoilers under your control.** On first open it asks whether you are OK with spoilers. If not, every major spoiler sits under a black bar until you lift it, one bar or one game at a time.
- **Every claim graded.** On record, inferred, disputed, outside continuity, or fan theory.
- **An assistant** that answers from the archive, links what it finds and can open an entry for you.

| | |
|---|---|
| ![The links round one character](docs/readme/network.png) | ![A chapter of the saga with a classified passage under black bars](docs/readme/chapter.png) |
| ![A thread across releases](docs/readme/thread.png) | ![A fan theory, stamped as one](docs/readme/theory.png) |
| ![The timeline](docs/readme/timeline.png) | ![The night theme](docs/readme/chapter-night.png) |

## How it was made

The lore was written and fact-checked by AI models (Claude) from cached pages of the Assassin's Creed Wiki and Wikipedia. One model wrote each entry in original wording from its sources; a second checked every date, name and claim against the same sources and corrected what was wrong. A validator and a prose linter gate every file. The checkers corrected more than 1,600 errors on the way, and some will remain: each entry lists its sources, and corrections are welcome.

## Run it

### In a browser

Open the link above, on a computer, tablet or phone. The first visit downloads the archive once (about 26 MB) and keeps it in your browser. Nothing is sent anywhere: your reading progress, bookmarks and settings stay in the browser too.

The assistant on the web uses your own [OpenRouter](https://openrouter.ai/keys) key, which is stored only in your browser. Free models work, less reliably than the desktop assistant.

### As a desktop app (Windows)

Download the installer from the [latest release](https://github.com/arminkhaleghirod/animus-browser/releases/latest). It is not code-signed, so Windows SmartScreen will ask you to confirm before it runs.

To build it yourself instead, you need Rust, Node 22 or later, pnpm and Python 3.11.

```powershell
pnpm -C app install
```

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File tools\rebuild-lore.ps1
```

```powershell
pnpm -C app tauri build --no-bundle
```

The app is then `app\src-tauri\target\release\animus-browser.exe`. The desktop assistant uses the [Claude Code](https://claude.com/claude-code) command line on your PC: run `claude` once and sign in. It can only read the archive.

To work on the interface with live reload:

```powershell
pnpm -C app tauri dev
```

### Build the web version

```powershell
cargo install wasm-bindgen-cli --version 0.2.130 --locked
```

```powershell
pnpm -C app build:web
```

This writes a static site to `app\dist-web\` that any plain file host can serve from any path. It needs the `wasm32-unknown-unknown` Rust target and a C compiler for WebAssembly (clang, or `pip install ziglang`).

## How it works

| Path | Contents |
|---|---|
| `data\` | The written lore as JSON: entries in `data\entities\<kind>\`, saga chapters in `data\tour\`, image credits in `data\assets\`. This is the part to edit. |
| `docs\content-spec.md` | The rulebook every entry follows: structure, certainty, spoilers, style. |
| `tools\content\` | Validator, prose linter, database builder and their tests. |
| `tools\rebuild-lore.ps1` | Validates everything and builds the SQLite database the app reads. |
| `research\registry.jsonl` | One line per source page: title, kind and the facts from its infobox. |
| `app\src\` | The interface: React and TypeScript. |
| `app\src-tauri\crates\lore-core\` | The core in Rust: every query the interface makes, over SQLite with full-text search. |
| `app\src-tauri\crates\lore-web\` | The same core compiled to WebAssembly for the browser. |
| `tools\dev\` | End-to-end checks that drive the built app and the web build. |
| `DESIGN.md` | The design system, "The Abstergo File". |

The desktop app and the web build run the same Rust core, so they answer every query identically.

## Checks

```powershell
python tools\content\test_tools.py
```

```powershell
cargo test --manifest-path app\src-tauri\Cargo.toml -p lore-core --features devserver
```

```powershell
node tools\dev\web_check.mjs
```

## Contributing

Corrections to the lore are the most useful contribution. Edit the JSON under `data\`, run `tools\rebuild-lore.ps1`, and open a pull request. The validator will tell you if a link, a date or a spoiler mark is wrong.

## Licences

- The software is under the [MIT licence](LICENSE).
- The lore text is under [CC BY-SA 4.0](LICENSE-CONTENT.md), as the wiki's text it draws on is share-alike.
- Stored images are public domain or Creative Commons works from Wikimedia Commons, each credited on the entry that shows it.
- Assassin's Creed and its names, characters and artwork belong to Ubisoft. Game artwork is not in this repository; the app shows it from the wiki page it sits on.
