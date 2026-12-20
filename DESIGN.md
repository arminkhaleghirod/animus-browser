---
name: Animus Browser
description: The Abstergo File. Every screen is a file sheet on a lab-white ground, read from inside an Animus session.
colors:
  ground: "#f3f6f8"
  ground-far: "#e7edf1"
  ground-near: "#fafcfd"
  sheet: "#fdfefe"
  sheet-sunk: "#f4f7f9"
  sheet-edge: "#dbe3e9"
  ink: "#0c1b26"
  ink-2: "#36485a"
  ink-3: "#5a6c7b"
  steel: "#9fb0bc"
  rule: "#d2dbe2"
  rule-soft: "#e5ebef"
  cyan: "#12b5d4"
  cyan-ink: "#006a86"
  cyan-wash: "#e1f4f9"
  red: "#d21f3c"
  red-ink: "#ae1430"
  red-wash: "#fbe8eb"
  bar: "#0c1b26"
  on-ink: "#f3f6f8"
typography:
  title:
    fontFamily: "Bitter Variable, Bitter, Georgia, Times New Roman, serif"
    fontSize: "2.625rem"
    fontWeight: 650
    lineHeight: 1.18
    letterSpacing: "-0.012em"
  headline:
    fontFamily: "Bitter Variable, Bitter, Georgia, Times New Roman, serif"
    fontSize: "1.75rem"
    fontWeight: 600
    lineHeight: 1.2
  subhead:
    fontFamily: "Bitter Variable, Bitter, Georgia, Times New Roman, serif"
    fontSize: "1.375rem"
    fontWeight: 650
    lineHeight: 1.25
    letterSpacing: "-0.005em"
  lead:
    fontFamily: "Bitter Variable, Bitter, Georgia, Times New Roman, serif"
    fontSize: "1.1875rem"
    fontWeight: 400
    lineHeight: 1.58
  body:
    fontFamily: "Bitter Variable, Bitter, Georgia, Times New Roman, serif"
    fontSize: "1.0625rem"
    fontWeight: 400
    lineHeight: 1.68
  note:
    fontFamily: "Bitter Variable, Bitter, Georgia, Times New Roman, serif"
    fontSize: "0.9375rem"
    fontWeight: 400
    lineHeight: 1.5
  ui:
    fontFamily: "Barlow Semi Condensed, Arial Narrow, Segoe UI, sans-serif"
    fontSize: "0.9375rem"
    fontWeight: 500
    lineHeight: 1.45
  small:
    fontFamily: "Barlow Semi Condensed, Arial Narrow, Segoe UI, sans-serif"
    fontSize: "0.8125rem"
    fontWeight: 400
    lineHeight: 1.4
  label:
    fontFamily: "Barlow Semi Condensed, Arial Narrow, Segoe UI, sans-serif"
    fontSize: "0.75rem"
    fontWeight: 600
    lineHeight: 1.2
    letterSpacing: "0.09em"
  machine:
    fontFamily: "Michroma, Barlow Semi Condensed, Segoe UI, sans-serif"
    fontSize: "0.6875rem"
    fontWeight: 400
    lineHeight: 1.3
    letterSpacing: "0.14em"
rounded:
  paper: "2px"
  tab: "5px"
  capsule: "999px"
spacing:
  s1: "4px"
  s2: "8px"
  s3: "12px"
  s4: "16px"
  s5: "24px"
  s6: "32px"
  s7: "48px"
  s8: "64px"
  s9: "96px"
components:
  button:
    backgroundColor: "transparent"
    textColor: "{colors.ink}"
    typography: "{typography.ui}"
    rounded: "{rounded.paper}"
    padding: "0 16px"
    height: "36px"
  button-hover:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.on-ink}"
  button-solid:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.on-ink}"
    rounded: "{rounded.paper}"
    padding: "0 16px"
    height: "36px"
  button-solid-hover:
    backgroundColor: "{colors.cyan-ink}"
    textColor: "{colors.on-ink}"
  button-quiet:
    backgroundColor: "transparent"
    textColor: "{colors.ink-2}"
    padding: "0 8px"
  button-quiet-hover:
    backgroundColor: "{colors.cyan-wash}"
    textColor: "{colors.ink}"
  nav-capsule:
    backgroundColor: "{colors.sheet}"
    textColor: "{colors.ink-2}"
    rounded: "{rounded.capsule}"
    height: "46px"
  nav-capsule-item-current:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.on-ink}"
    rounded: "{rounded.capsule}"
    height: "34px"
  era-tab:
    backgroundColor: "{colors.sheet-sunk}"
    textColor: "{colors.ink-3}"
    rounded: "{rounded.tab}"
    width: "120px"
  era-tab-current:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.on-ink}"
  stamp:
    textColor: "{colors.ink-2}"
    typography: "{typography.label}"
    rounded: "{rounded.paper}"
  file-sheet:
    backgroundColor: "{colors.sheet}"
    textColor: "{colors.ink}"
    rounded: "{rounded.paper}"
    width: "1024px"
  redaction-bar:
    backgroundColor: "{colors.bar}"
    rounded: "1px"
  header-cell:
    textColor: "{colors.ink}"
    padding: "12px 24px 16px"
---

# Design system: Animus Browser

## Overview

**Creative north star: "The Abstergo File"**

Every subject in the saga is a file Abstergo keeps, read from inside an Animus session. A lab-white ground carries one sheet of memo stock in focus. The sheet is square, ruled and printed like a form: the header is a row of labelled cells, facts are pinned to the subject on hairline leader lines, notes in the left margin are tied to their paragraphs, and era tabs stick out of the sheet's right edge with the current one pulled forward.

The system is calm. One file is in focus at a time, and the only round object on screen is the navigation capsule that floats at the top centre. Certainty is shown with graded stamps, never with color. Classified material sits under black bars until the reader lifts them. This is the signature interaction, called declassifying. A file resolves once when it opens, with a single cyan scan line passing down the sheet, and then holds still.

The system rejects the fan-wiki arrangement of sidebar, card grid and infobox table, and a generic dark dashboard with a sci-fi skin. The window is a desktop window first, 1440 by 900 typically. On the web the same file folds to one column for phones and narrow tablets; the Layout section says how.

**Key characteristics:**
- A single sheet on a lab ground, with a fine dot grid fading out behind it.
- Form furniture in place of chrome: cells, rules, tabs, stamps, leader lines.
- Three voices: Bitter for the memory text, Barlow Semi Condensed for the form, Michroma for the machine.
- Cyan for what is live or linked, red for what is classified, ink and steel for everything else.
- Two themes, "lab" (light) and "night" (dark), with the same structure and black redaction bars in both.

## Colors

A cool, desaturated ground of blue-grey whites and an ink navy, with two signal colors that each mean one thing.

### Primary
- **Ink navy** (`{colors.ink}`): all text, the heavy rules under and over the header form, solid buttons, the current era tab, the current capsule item and the redaction bars.
- **Animus cyan** (`{colors.cyan}`): live markers only. The leader-line end dots, the focus ring, the one-time scan line. Linked text uses the darker **cyan ink** (`{colors.cyan-ink}`) so it passes contrast on the sheet. **Cyan wash** (`{colors.cyan-wash}`) is the hover and selected fill for anything linked.

### Secondary
- **Classified red** (`{colors.red}`): reserved for classified material. A redaction bar turns red on hover, the end dot of a classified pin is red, a lifted passage rests on **red wash** (`{colors.red-wash}`), and the sealed-section mark is set in **red ink** (`{colors.red-ink}`).

### Neutral
- **Lab ground** (`{colors.ground}`), with **ground near** (`{colors.ground-near}`) at the top and **ground far** (`{colors.ground-far}`) at the bottom of a fixed radial wash.
- **Memo sheet** (`{colors.sheet}`) for the file, with **sheet sunk** (`{colors.sheet-sunk}`) for inactive tabs, placeholders and code chips, and **sheet edge** (`{colors.sheet-edge}`) for the sheet's outline.
- **Ink 2** (`{colors.ink-2}`) and **ink 3** (`{colors.ink-3}`) for secondary and tertiary text. **Steel** (`{colors.steel}`) for leader lines, scrollbar thumbs and dotted ghost underlines. **Rule** (`{colors.rule}`) and **rule soft** (`{colors.rule-soft}`) for hairlines between cells and ledger lines.

The night theme redefines every color above on a dark blue-black ground, keeps the same roles, and swaps the redaction bar to near-black with a steel hairline so its edge stays visible. Night values are in the sidecar.

### Named rules
**The Classified Red Rule.** Red appears only on material that is classified or sealed. Stamps, links, buttons and errors never use it.

**The Live Cyan Rule.** Cyan marks what is live or linked and nothing else. It is never a fill behind large areas; the wash tint is the largest it gets.

**The Black Bar Rule.** Redaction bars are black in both themes. In night they carry a one pixel steel edge.

## Typography

**Memory font:** Bitter Variable (with Bitter, Georgia, Times New Roman, serif)
**Form font:** Barlow Semi Condensed (with Arial Narrow, Segoe UI, sans-serif)
**Machine font:** Michroma (with Barlow Semi Condensed, Segoe UI, sans-serif)

**Character:** Bitter is the voice of the memory and carries every sentence the reader reads for content, including titles. Barlow Semi Condensed is the printed form: labels, controls, hints and margin notes. Michroma is the machine, used sparingly for file numbers, years, counts and the entry kind.

### Hierarchy
- **Title** (650, 42px, 1.18, tracking -0.012em): the subject in the header's title cell. Balanced wrapping.
- **Headline** (600, 28px, 1.2): notices and empty or failed states.
- **Subhead** (650, 22px, 1.25): section headings inside a file and a theory's claim.
- **Lead** (400, 19px, 1.58): the opening paragraph of a file.
- **Body** (400, 17px, 1.68): running memory text. Measure is 41rem, about 66 characters.
- **Note** (400, 15px, 1.5): ledger bodies, pin values, cell values.
- **UI** (500 to 600, 15px): buttons and capsule items. **Small** (13px): hints, credits, sources.
- **Label** (600, 12px, uppercase, tracking 0.09em): form labels above values, stamps and era tabs at 11px.
- **Machine** (400, 11px to 24px, uppercase, tracking 0.14em at small sizes): file numbers, years, counts. The index cell's file number is the one large use, at 24px.

### Named rules
**The Single Word Rule.** A title cell's label is a single-word field name. Sentence-style labels above a title are not used.

**The Three Voices Rule.** Reading text is Bitter, form text is Barlow, machine data is Michroma. A line does not borrow another voice for emphasis.

## Layout

The app is one scrolling stage with the nav capsule fixed above it. The file sheet is centred, at most 64rem wide, with 7.5rem of room either side for the era tabs (3.4rem below 1280px, where tabs show short names). Inside the sheet a 12.5rem margin column holds notes and dates, followed by the text column. The header is a three-column grid of cells: index, title, control.

Spacing follows a nine-step scale from 4px to 96px. Parts of a file are separated by 48px and rows inside a part by 24px. Running text keeps its measure while ledgers, chronologies and the home index run to 46rem. The sheet's body padding is 48px above and 64px below.

Density is low. At 1440 by 900 the first screen shows the nav capsule, the header form, and the start of the memory text. Lists are ruled lines with a short label beside each, not tiles. A long ledger opens with its first lines and a "show all" line. In a window shorter than the full chart needs, the network chart's filter form opens folded. At 1280px and narrower, tabs, plates and ledger label columns tighten, and capsule items drop their words, keeping icons.

At 820px and narrower the file folds to one column (`app/src/styles/mobile.css`). The capsule splits in two: its tools (mark, search, ask, clearance, theme, settings) stay at the head of the window, and the four sections dock to the foot as a second capsule that steps aside while the reader scrolls down and returns on the first scroll up. The sheet runs to within 0.5rem of each edge. Era tabs sit along the sheet's top edge with short names. The header form puts the title on the first line and wraps the remaining cells two to a line, giving a cell that cannot shrink a line to itself. Margin notes move above the text they belong to and lose their leader lines; the subject plate stacks its image over its facts, which read as ruled lines. The story bar sits above the section capsule with one-word turns. Ask the archive fills the window. Controls are at least 2.25rem tall under a coarse pointer, and no field's text is under 16px. Between 821px and 1040px the wide layout holds with a slimmer capsule and a narrower margin column.

## Elevation & Depth

Depth is paper on a surface. The sheet carries one soft, low shadow (`0 1px 0` hairline plus a long, tight drop) and a one pixel edge. The capsule uses a slightly smaller float shadow, and the hover preview and search slip use a card shadow. Nothing else casts a shadow. Inside the sheet, depth comes from rules: a heavy ink rule closes the header and opens the foot, and hairlines separate everything else. The night theme uses the same three shadows with black and a faint white top line.

### Named rules
**The Paper Rule.** One sheet is lifted at a time. Inner elements are flat and separated by rules, never by additional shadows.

## Shapes

Paper is square: 2px corners on the sheet, buttons, stamps, inputs and redaction bars (1px). Era tabs and the hover preview's tab have 5px outer corners only, like index tabs on a folder. The nav capsule and its items are fully round (999px), and they are the only round objects. Leader-line end markers and the scan brackets around a subject image are the other recurring forms: a 7px dot on a 1px steel line, and 14px corner brackets set 7px outside the frame. Outlines are one pixel; ink outlines mark controls, steel and rule outlines mark structure.

## Components

### Buttons
- **Shape:** square, 2px corners, 1px ink outline, 36px minimum height, 16px side padding.
- **Default:** transparent with ink text. Hover fills with ink and sets text to the on-ink color. Active uses ink 2. Disabled uses rule outline and steel text.
- **Solid:** ink fill. Hover shifts to cyan ink.
- **Quiet:** no outline, ink 2 text, cyan wash on hover.
- **Cell button:** 30px minimum height at 13px, used inside header cells.
- **Segmented choice:** two or three exclusive options on one ink outline, the pressed option filled with ink.

### Navigation capsule
Fixed 16px from the top, centred, 46px tall, sheet colored with a sheet-edge outline and the float shadow. Holds the app mark, items, a search field with a keyboard hint, and a scope chip in cyan wash when a game scope is set. The current item is filled with ink. Hover is cyan wash. State changes take 160ms.

### Header form and cells
The file's header is a grid of cells divided by rule hairlines, closed by a 1px ink rule. Each cell has a form label on top and a value below in Bitter. The index cell sets the file number in Michroma. The title cell holds the title and an optional subtitle in Barlow at the lead size. The control cell holds clearance and the declassify control.

### Era tabs
Vertical tabs on the sheet's right edge, 120px wide, Barlow 11px uppercase, sheet-sunk fill. Hover pulls the tab out 0.4rem. A tab for an era already read is sheet colored with a steel edge. The current tab is ink filled and fully out.

### Stamps
Small uppercase boxes in the label face that grade a claim. Canon is quiet (rule outline) and usually omitted. Inferred is a dashed outline. Fan theory is a double outline. Disputed has diagonal hatching. Non-canon is dotted. Stamps use ink and steel only.

### Redaction bars and sealed sections
A classified passage is a solid bar that keeps one bar per wrapped line. Hover turns it red, and click lifts it, revealing the text on red wash with a 280ms wipe. A sealed section draws a 1px ink box, a Michroma red ink mark, and stacked bars with a lift button.

### Subject plate
The entry's image sits in the middle of a three-column grid with scan brackets at its corners. Facts are pinned to it on leader lines: a 1px steel line, ending in a 7px cyan dot (red for a classified fact). Two facts or fewer sit on one side. The plate replaces the wiki infobox.

### Ledgers and indexes
A ledger is ruled lines with a 9.5rem label column and a Bitter body. The home screen lists games as a ruled index, one line per game with name, setting and year, hover in cyan wash. The same ruled-line grammar is used for chronologies, sources and counts.

### Margin notes
Right-aligned Barlow notes in the left margin, tied to their paragraph by a 1px steel leader ending in a 5px cyan dot.

### Story bar
A strip docked to the foot of the window, square-cornered like the sheet, with a 1px ink border and the float shadow. Inside a chapter it has three cells: the stop before, the reader's place with a list to jump anywhere, and the stop after on solid ink. Outside the saga it shrinks to one line at the sheet's left edge that leads back to the memory the reader left, with a control to put it away. It is the only fixed element besides the navigation capsule.

### First-run question
A native modal dialog over a dimmed ground, asked once: whether the reader is OK with spoilers. Two outlined choice buttons set full or gated clearance. It uses the sheet shadow and the paper corner, and it cannot be dismissed without an answer.

### Side stories
In the saga index a side story is a ledger line set in by one column under the main chapter it follows, with a dotted rule, a plus sign where the number would be, and a smaller title. Main chapters keep their numbers whether side stories are shown or hidden.

## Do's and Don'ts

### Do:
- **Do** build every new screen as a file sheet on the lab ground, with a header form of labelled cells.
- **Do** pin facts to their subject on hairline leader lines that end in a dot.
- **Do** show certainty with a graded stamp, and keep stamps in ink and steel.
- **Do** put anything classified under a black bar that lifts on demand, in both themes.
- **Do** reuse the spacing scale, the three radii and the three shadows. Transitions are 160ms for state and 280ms for reveals.
- **Do** keep text in the right voice: Bitter for reading, Barlow for the form, Michroma for machine data.
- **Do** honor reduced motion: the scan, settle and reveal collapse to 1ms.

### Don't:
- **Don't** use red for anything that is not classified.
- **Don't** use cyan as a large fill or as decoration.
- **Don't** list subjects as tiles or cards. Use ruled lines.
- **Don't** add rounded corners to paper. Only the capsule is round.
- **Don't** add shadows inside the sheet, or glow other than the single scan line.
- **Don't** put a sentence-style label above a title. Labels are single-word field names.
- **Don't** copy Ubisoft logos or game UI assets. Every mark is drawn for this app.
