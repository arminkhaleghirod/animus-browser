"""Shared constants and helpers for the Animus Browser content tools.

Standard library only. Imported by validate.py, style_lint.py and build_db.py.
"""
from __future__ import annotations

import json
import re
import sys
import unicodedata
from dataclasses import dataclass
from pathlib import Path

TOOLS_DIR = Path(__file__).resolve().parent
ROOT = TOOLS_DIR.parent.parent
DEFAULT_DATA = ROOT / "data"
DEFAULT_REGISTRY = ROOT / "research" / "registry.jsonl"
DEFAULT_SCHEMA = TOOLS_DIR / "schema.sql"
DEFAULT_OVERRIDES = TOOLS_DIR / "type_overrides.json"
DEFAULT_DB = ROOT / "app" / "src-tauri" / "resources" / "lore.db"


def setup_stdout() -> None:
    """Make console output UTF-8 so excerpts with accents never crash on Windows."""
    for stream in (sys.stdout, sys.stderr):
        try:
            stream.reconfigure(encoding="utf-8", errors="replace")
        except Exception:
            pass


def load_type_overrides(path=None) -> dict:
    """Wiki page title -> entity type, from tools/content/type_overrides.json (or path). Bad entries are ignored."""
    p = Path(path) if path else DEFAULT_OVERRIDES
    try:
        raw = json.loads(p.read_text(encoding="utf-8-sig"))
    except (OSError, ValueError):
        return {}
    ok = ("character", "location", "faction", "artifact", "event", "concept", "media")
    return {k: v for k, v in raw.items() if isinstance(raw, dict) and isinstance(k, str) and v in ok} if isinstance(raw, dict) else {}


# registry types that get a record only when authored content points at the page: type -> (record type, subtype)
POINTED_TYPES = {"item": ("artifact", None), "other": ("concept", None), "timeline": ("concept", None),
                 "memory": ("event", "memory"), "database": ("concept", "database")}


# --------------------------------------------------------------------------- vocabulary

ENTITY_TYPES = ["character", "location", "faction", "artifact", "event", "concept", "media", "theory", "thread"]
CANON = ["canon", "non-canon", "disputed", "mixed"]
TIERS = ["S", "A", "B", "C"]
TIER_NUM = {"S": 1, "A": 2, "B": 3, "C": 4}
CERTAINTY = ["canon", "inferred", "theory", "disputed", "non-canon"]
CERTAINTY_RANK = {"canon": 0, "non-canon": 1, "inferred": 2, "disputed": 3, "theory": 4}
SPOILER = ["none", "minor", "major"]
SPOILER_RANK = {"none": 0, "minor": 1, "major": 2}

INVERSE_KINDS = {
    "parent-of": "child-of",
    "ancestor-of": "descendant-of",
    "student-of": "mentor-of",
    "served-by": "served",
    "commanded-by": "commanded",
    "killed-by": "killed",
    "betrayed-by": "betrayed",
    "rescued-by": "rescued",
    "predecessor-of": "successor-of",
    "wielded-by": "wielded",
    "created-by": "created",
    "owned-by": "owner-of",
}
CANONICAL_KINDS = [
    "child-of", "sibling-of", "spouse-of", "partner-of", "descendant-of", "relative-of",
    "mentor-of", "ally-of", "friend-of", "rival-of", "enemy-of", "served", "commanded",
    "killed", "betrayed", "rescued", "member-of", "leader-of", "founder-of", "part-of",
    "successor-of", "born-in", "died-in", "lived-in", "ruled", "based-in", "located-in",
    "occurred-at", "wielded", "created", "owner-of", "participated-in", "reincarnation-of",
    "alias-of", "about", "related-to",
]
RELATION_KINDS = sorted(set(CANONICAL_KINDS) | set(INVERSE_KINDS))
SYMMETRIC_KINDS = {"sibling-of", "spouse-of", "partner-of", "relative-of", "ally-of", "friend-of", "rival-of", "enemy-of", "related-to"}

APPEARANCE_ROLES = ["protagonist", "antagonist", "major", "supporting", "minor", "cameo", "mentioned"]
LOCATION_ROLES = ["main-setting", "setting", "mentioned"]
RECORD_ROLE = "appears"  # appearance role used only by record entities (registry appearances); authored files never use it
TRIVIA_KINDS = ["development", "easter-egg", "history", "reception", "continuity"]
SOURCE_SITES = ["acwiki", "wikipedia", "ubisoft", "reddit", "press", "fansite", "other"]

KIND_BY_TYPE = {
    "location": ["city", "region", "country", "district", "landmark", "building", "hideout", "temple", "vault", "ship", "realm"],
    "faction": ["order", "brotherhood", "rite", "company", "cult", "gang", "government", "family", "military"],
    "artifact": ["piece-of-eden", "isu-technology", "relic", "weapon", "document", "machine"],
    "media": ["game", "dlc", "novel", "comic", "film", "short", "audio", "tabletop", "other"],
    "thread": ["bloodline", "artifact", "conspiracy", "figure", "echo", "retcon", "motif"],
}
SPECIES = ["human", "isu", "hybrid"]
SERIES_ROLES = ["mainline", "spin-off", "expansion", "transmedia"]
LORE_NOTE_KINDS = ["introduced", "departure", "retcon", "contradiction", "canon-status"]
MODERN_EXTENTS = ["none", "framing", "brief", "moderate", "substantial"]
PLAY_STYLES = ["stealth-action", "action-adventure", "action-rpg", "side-scroller", "strategy", "vr", "mobile", "other"]
THEORY_STATUS = ["open", "confirmed", "partly-confirmed", "debunked", "officially-denied"]
THEORY_POPULARITY = ["fringe", "known", "widespread"]
THEORY_SECTIONS = ["The theory", "Evidence for", "Evidence against", "Where it stands"]
CHAPTER_KINDS = ["isu", "historical", "modern"]
RECORD_TYPES = ["character", "location", "faction", "artifact", "event", "concept", "media"]

# Reference-valued facts, by entity type. "[]" marks a list.
FACT_REF_PATHS = {
    "character": ["born.place", "died.place", "died.killer", "first_appearance", "affiliations[].group"],
    "location": ["parent"],
    "faction": ["headquarters", "parent", "leaders[].who"],
    "artifact": ["made_by"],
    "event": ["place", "part_of", "start.place", "end.place"],
    "media": ["setting.places[]", "protagonists[]", "antagonists[]", "expands", "modern_day.lead"],
}
# Prose-valued facts (rewritten by the builder, style-checked by the linter).
FACT_PROSE_PATHS = [
    "creed", "outcome", "claim", "premise", "first_seen",
    "reception.critics", "reception.players", "reception.standing",
    "lore_notes[].text", "modern_day.note", "play.standalone",
]


# --------------------------------------------------------------------------- text normalisation

_APOS = "'\u2019\u02bc`\u00b4\u2018"


def strip_diacritics(s: str) -> str:
    s = unicodedata.normalize("NFKD", s)
    return "".join(ch for ch in s if not unicodedata.combining(ch))


def norm(s: str) -> str:
    """Lower case, diacritics stripped, apostrophe variants unified, underscores as spaces."""
    for a in _APOS:
        if a != "'":
            s = s.replace(a, "'")
    s = strip_diacritics(s).replace("_", " ")
    return " ".join(s.lower().split())


def sort_name(name: str) -> str:
    s = norm(name)
    if s.startswith("the "):
        s = s[4:]
    return s


# --------------------------------------------------------------------------- prose markup

LINK_RE = re.compile(r"\[\[([^\[\]]*?)\]\]")
SPOILER_RE = re.compile(r"\|\|(.*?)\|\|", re.S)
WORD_RE = re.compile(r"[^\W_]+(?:['\u2019\-][^\W_]+)*")


def split_link(inner: str) -> tuple[str, str | None]:
    target, sep, shown = inner.partition("|")
    return target.strip(), (shown if sep else None)


def iter_links(text: str):
    for m in LINK_RE.finditer(text):
        yield split_link(m.group(1))


def split_scope(content: str, is_media=None) -> tuple[str | None, str]:
    """Split '@Title: text' into (Title, text). Titles may contain colons, so the longest prefix that
    is_media() accepts wins; otherwise the first colon followed by a space is used."""
    if not content.startswith("@"):
        return None, content
    rest = content[1:]
    colons = [m.start() for m in re.finditer(":", rest)]
    if not colons:
        return None, content
    if is_media is not None:
        for i in reversed(colons):
            cand = rest[:i].strip()
            if cand and is_media(cand):
                return cand, rest[i + 1:].lstrip()
    spaced = [i for i in colons if i + 1 < len(rest) and rest[i + 1].isspace()]
    i = spaced[0] if spaced else colons[0]
    return rest[:i].strip(), rest[i + 1:].lstrip()


def strip_markup(text: str, is_media=None, bare: str = "target", keep_italics: bool = False) -> str:
    """Plain text from authored or built prose. bare='target' shows [[T]] as T; another string is a placeholder."""
    text = SPOILER_RE.sub(lambda m: split_scope(m.group(1), is_media)[1], text)

    def lk(m):
        target, shown = split_link(m.group(1))
        if shown:
            return shown
        if bare == "target":
            return re.sub(r"^\?|^id:", "", target)
        return bare

    text = LINK_RE.sub(lk, text)
    text = text.replace("||", "")
    if not keep_italics:
        text = text.replace("*", "")
    return text


_SCOPE_PREFIX_RE = re.compile(r"^@[^:\s][^:]*:\s*")


def split_spoilers(text: str) -> tuple[str, list[str]]:
    """Split prose into (text outside every ||...|| span, the contents of those spans).

    Spans in built prose look like ||@media-id: words||; the @media-id: prefix is dropped from the contents.
    The first part keeps a space where each span was, so neighbouring words do not run together."""
    secret: list[str] = []

    def take(m):
        content = m.group(1)
        if content.startswith("@"):
            content = _SCOPE_PREFIX_RE.sub("", content, count=1)
        secret.append(content)
        return " "

    return SPOILER_RE.sub(take, text), secret


def count_words(text: str) -> int:
    return len(WORD_RE.findall(strip_markup(text)))


def sentences(text: str) -> list[str]:
    abbr = r"(?:Mr|Mrs|Ms|Dr|St|Sr|Jr|Fr|Gen|Col|Capt|Lt|Sgt|Mt|vs|etc|No|c|ca|approx|Prof|Rev|Hon)"
    protected = re.sub(r"\b(" + abbr + r")\.", lambda m: m.group(1) + "\u0001", text)
    parts = re.split(r"(?<=[.!?])[\"')\]*]*\s+", protected)
    return [p.replace("\u0001", ".").strip() for p in parts if p.strip()]


# --------------------------------------------------------------------------- dates

def is_int(v) -> bool:
    return isinstance(v, int) and not isinstance(v, bool)


def is_leap(year: int) -> bool:
    astro = year + 1 if year < 0 else year  # 1 BCE is astronomical year 0
    if year < 1583:  # Julian rules
        return astro % 4 == 0
    return astro % 4 == 0 and (astro % 100 != 0 or astro % 400 == 0)


def days_in_month(year: int, month: int) -> int:
    if month == 2:
        return 29 if is_leap(year) else 28
    return 30 if month in (4, 6, 9, 11) else 31


def date_year(d):
    if is_int(d):
        return d
    if isinstance(d, dict) and is_int(d.get("year")):
        return d["year"]
    return None


def date_tuple(d):
    if isinstance(d, dict) and is_int(d.get("year")):
        return (d["year"], d["month"] if is_int(d.get("month")) else 0, d["day"] if is_int(d.get("day")) else 0)
    return None


def sort_key(year, month=None, day=None):
    """year + (month-1)/12 + (day-1)/372. None when undated."""
    if not is_int(year):
        return None
    k = float(year)
    if is_int(month):
        k += (month - 1) / 12.0
        if is_int(day):
            k += (day - 1) / 372.0
    return k


# --------------------------------------------------------------------------- paths inside JSON

def iter_slots(obj, path: str, pointer: str = ""):
    """Yield (pointer, container, key) for every value a dotted path such as 'a.b[].c' reaches."""
    yield from _walk(obj, path.split("."), pointer)


def _walk(cur, toks, ptr):
    if not toks or not isinstance(cur, dict):
        return
    tok, rest = toks[0], toks[1:]
    is_list = tok.endswith("[]")
    key = tok[:-2] if is_list else tok
    if key not in cur:
        return
    val = cur[key]
    p = f"{ptr}/{key}"
    if is_list:
        if isinstance(val, list):
            for i, item in enumerate(val):
                if rest:
                    yield from _walk(item, rest, f"{p}/{i}")
                else:
                    yield (f"{p}/{i}", val, i)
    elif rest:
        yield from _walk(val, rest, p)
    else:
        yield (p, cur, key)


def iter_prose(doc: dict, kind: str):
    """Yield (pointer, text, role) for every prose field. role: 'plain' (no markup expected) or 'prose'."""
    def s(v):
        return isinstance(v, str)

    if kind == "tour":
        if s(doc.get("synopsis")):
            yield "/synopsis", doc["synopsis"], "prose"
        for i, sec in enumerate(doc.get("sections") or []):
            if not isinstance(sec, dict):
                continue
            if s(sec.get("title")):
                yield f"/sections/{i}/title", sec["title"], "plain"
            for k in ("brief", "body"):
                if s(sec.get(k)):
                    yield f"/sections/{i}/{k}", sec[k], "prose"
        return
    if s(doc.get("tagline")):
        yield "/tagline", doc["tagline"], "plain"
    if s(doc.get("summary")):
        yield "/summary", doc["summary"], "prose"
    for i, sec in enumerate(doc.get("sections") or []):
        if not isinstance(sec, dict):
            continue
        if s(sec.get("heading")):
            yield f"/sections/{i}/heading", sec["heading"], "plain"
        if s(sec.get("body")):
            yield f"/sections/{i}/body", sec["body"], "prose"
    for i, m in enumerate(doc.get("moments") or []):
        if isinstance(m, dict) and s(m.get("text")):
            yield f"/moments/{i}/text", m["text"], "prose"
    for i, r in enumerate(doc.get("relations") or []):
        if isinstance(r, dict) and s(r.get("note")):
            yield f"/relations/{i}/note", r["note"], "prose"
    for i, t in enumerate(doc.get("trivia") or []):
        if isinstance(t, dict) and s(t.get("text")):
            yield f"/trivia/{i}/text", t["text"], "prose"
    for i, a in enumerate(doc.get("appearances") or []):
        if isinstance(a, dict) and s(a.get("note")):
            yield f"/appearances/{i}/note", a["note"], "prose"
    facts = doc.get("facts")
    if isinstance(facts, dict):
        for path in FACT_PROSE_PATHS:
            for ptr, cont, key in iter_slots(facts, path, "/facts"):
                if s(cont[key]):
                    yield ptr, cont[key], "prose"


# --------------------------------------------------------------------------- files

@dataclass
class Finding:
    level: str          # ERROR | WARN
    path: str
    pointer: str
    message: str
    rule: str | None = None

    def line(self) -> str:
        return f"{self.level:<5}  {self.path}  {self.pointer or '/'}  {self.message}"

    def as_dict(self) -> dict:
        d = {"level": self.level, "path": self.path, "field": self.pointer or "/", "message": self.message}
        if self.rule:
            d["rule"] = self.rule
        return d


def display_path(p) -> str:
    p = Path(p)
    try:
        return p.resolve().relative_to(ROOT).as_posix()
    except Exception:
        return p.as_posix()


def collect_json_files(paths) -> list[Path]:
    out: list[Path] = []
    seen = set()
    for raw in paths:
        p = Path(raw)
        found = sorted(p.rglob("*.json")) if p.is_dir() else [p]
        for f in found:
            key = str(f.resolve())
            if key not in seen:
                seen.add(key)
                out.append(f)
    return out


def read_json(path: Path):
    """Return (doc, text, error_message). error_message is None on success."""
    try:
        text = path.read_text(encoding="utf-8-sig")
    except FileNotFoundError:
        return None, "", "file not found"
    except UnicodeDecodeError as e:
        return None, "", f"not valid UTF-8 ({e.reason} at byte {e.start})"
    try:
        return json.loads(text), text, None
    except json.JSONDecodeError as e:
        return None, text, f"invalid JSON: {e.msg} at line {e.lineno} column {e.colno}"


def canonical_json(doc) -> str:
    return json.dumps(doc, indent=2, ensure_ascii=False) + "\n"


def file_kind(path: Path, doc) -> str | None:
    """'entity', 'tour' or None."""
    if isinstance(doc, dict) and "type" in doc:
        return "entity"
    if isinstance(doc, dict) and (path.parent.name == "tour" or str(doc.get("id", "")).startswith("tour-")):
        return "tour"
    return None


@dataclass
class Authored:
    id: str
    type: str
    name: str | None = None
    wiki_title: str | None = None
    path: Path | None = None


def scan_authored(data_root: Path, read_all_names: bool = False) -> dict[str, Authored]:
    """Index authored files by file name. Names are read for theory/thread/tour only
    (they have no registry entry) unless read_all_names is set."""
    out: dict[str, Authored] = {}
    root = Path(data_root)
    ent = root / "entities"
    if ent.is_dir():
        for tdir in sorted(p for p in ent.iterdir() if p.is_dir()):
            for f in tdir.glob("*.json"):
                a = Authored(f.stem, tdir.name, path=f)
                if read_all_names or tdir.name in ("theory", "thread"):
                    doc, _, _ = read_json(f)
                    if isinstance(doc, dict):
                        a.name = doc["name"] if isinstance(doc.get("name"), str) else None
                        a.wiki_title = doc["wiki_title"] if isinstance(doc.get("wiki_title"), str) else None
                out[a.id] = a
    tour = root / "tour"
    if tour.is_dir():
        for f in tour.glob("*.json"):
            a = Authored(f.stem, "tour", path=f)
            doc, _, _ = read_json(f)
            if isinstance(doc, dict) and isinstance(doc.get("title"), str):
                a.name = doc["title"]
            out[a.id] = a
    return out
