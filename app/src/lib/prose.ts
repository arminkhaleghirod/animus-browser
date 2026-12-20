// Parser for the lore prose markup stored in the database (see tools/content/schema.sql):
//   [[id|text]]            a link to an entry that exists
//   [[?Title|text]]        a name with no entry yet
//   ||@media-id: text||    a spoiler that belongs to one release
//   *text*                 italic (titles of works); may wrap a link
// Paragraphs are separated by a blank line. Spoilers may contain links and italics; nothing nests deeper.

export type Inline =
  | { kind: "text"; text: string }
  | { kind: "italic"; children: Inline[] }
  | { kind: "link"; id: string; text: string }
  | { kind: "ghost"; title: string; text: string }
  | { kind: "spoiler"; mediaId: string; children: Inline[] };

export type Paragraph = Inline[];

const UNKNOWN_MEDIA = "unknown";

function pushText(out: Inline[], text: string) {
  if (!text) return;
  const last = out[out.length - 1];
  if (last && last.kind === "text") last.text += text;
  else out.push({ kind: "text", text });
}

/** Index of the `||` that closes a spoiler opened before `from`, skipping pipes inside [[ ]]. */
function findSpoilerEnd(src: string, from: number): number {
  let i = from;
  while (i < src.length) {
    if (src.startsWith("[[", i)) {
      const close = src.indexOf("]]", i + 2);
      if (close === -1) return -1;
      i = close + 2;
      continue;
    }
    if (src.startsWith("||", i)) return i;
    i += 1;
  }
  return -1;
}

/** Index of the `*` that closes an italic run opened before `from`, skipping anything inside [[ ]]. */
function findItalicEnd(src: string, from: number): number {
  let i = from;
  while (i < src.length) {
    if (src.startsWith("[[", i)) {
      const close = src.indexOf("]]", i + 2);
      if (close === -1) return -1;
      i = close + 2;
      continue;
    }
    if (src[i] === "*") return i;
    if (src.startsWith("||", i)) return -1;
    i += 1;
  }
  return -1;
}

function parseInline(src: string, allowSpoiler: boolean, allowItalic = true): Inline[] {
  const out: Inline[] = [];
  let i = 0;
  while (i < src.length) {
    if (src.startsWith("[[", i)) {
      const close = src.indexOf("]]", i + 2);
      if (close !== -1) {
        const inner = src.slice(i + 2, close);
        const bar = inner.indexOf("|");
        const target = (bar === -1 ? inner : inner.slice(0, bar)).trim();
        const text = (bar === -1 ? inner.replace(/^\?/, "") : inner.slice(bar + 1)).trim();
        if (target.startsWith("?")) out.push({ kind: "ghost", title: target.slice(1).trim(), text: text || target.slice(1).trim() });
        else if (target) out.push({ kind: "link", id: target, text: text || target });
        i = close + 2;
        continue;
      }
    }
    if (allowSpoiler && src.startsWith("||", i)) {
      const end = findSpoilerEnd(src, i + 2);
      if (end !== -1) {
        let inner = src.slice(i + 2, end);
        let mediaId = UNKNOWN_MEDIA;
        const scoped = /^@([^:\s]+):\s*/.exec(inner);
        if (scoped) {
          mediaId = scoped[1];
          inner = inner.slice(scoped[0].length);
        }
        out.push({ kind: "spoiler", mediaId, children: parseInline(inner, false, true) });
        i = end + 2;
        continue;
      }
    }
    if (allowItalic && src[i] === "*") {
      const close = findItalicEnd(src, i + 1);
      const inner = close === -1 ? "" : src.slice(i + 1, close);
      if (close !== -1 && inner.trim() === inner && inner.length > 0 && !inner.includes("\n")) {
        out.push({ kind: "italic", children: parseInline(inner, false, false) });
        i = close + 1;
        continue;
      }
    }
    pushText(out, src[i]);
    i += 1;
  }
  return out;
}

/** Split prose into paragraphs of inline nodes. */
export function parseProse(src: string | null | undefined): Paragraph[] {
  if (!src) return [];
  return src
    .replace(/\r\n/g, "\n")
    .split(/\n{2,}/)
    .map((p) => p.replace(/\n/g, " ").trim())
    .filter(Boolean)
    .map((p) => parseInline(p, true));
}

/** Plain text of a prose string, for tooltips, titles and counting. Spoilers are kept or dropped. */
export function plainText(src: string | null | undefined, opts: { spoilers: "keep" | "drop" } = { spoilers: "keep" }): string {
  const flatten = (nodes: Inline[]): string =>
    nodes
      .map((n) => {
        switch (n.kind) {
          case "text":
            return n.text;
          case "italic":
            return flatten(n.children);
          case "link":
          case "ghost":
            return n.text;
          case "spoiler":
            return opts.spoilers === "keep" ? flatten(n.children) : "";
        }
      })
      .join("");
  return parseProse(src)
    .map(flatten)
    .join("\n\n");
}

/** Every release that has a spoiler in this prose. */
export function spoilerMedia(src: string | null | undefined): string[] {
  const ids = new Set<string>();
  for (const para of parseProse(src)) for (const n of para) if (n.kind === "spoiler") ids.add(n.mediaId);
  return [...ids];
}

export function wordCount(src: string | null | undefined): number {
  const text = plainText(src);
  return text ? text.split(/\s+/).filter(Boolean).length : 0;
}

/** Year as shown to a reader: 49 BCE, 1476. */
export function formatYear(year: number | null | undefined): string {
  if (year === null || year === undefined) return "";
  return year < 0 ? `${-year} BCE` : `${year}`;
}

/** A span of years: "1476 to 1499", "49 to 43 BCE", "75,000 BCE". */
export function formatSpan(start?: number | null, end?: number | null): string {
  const fmt = (y: number) => Math.abs(y).toLocaleString("en-US");
  if (start === null || start === undefined) return end === null || end === undefined ? "" : formatYear(end);
  if (end === null || end === undefined || end === start) return start < 0 ? `${fmt(start)} BCE` : fmt(start).replace(/,/g, "");
  if (start < 0 && end < 0) return `${fmt(start)} to ${fmt(end)} BCE`;
  if (start < 0) return `${fmt(start)} BCE to ${end} CE`;
  return `${start} to ${end}`;
}
