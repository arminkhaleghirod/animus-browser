"""Facts, dates and taglines for record entities, from the registry's raw infobox wikitext.

Used by build_db.py (--records). Standard library only.

The rule for every extractor here: a wrong fact is worse than a missing one. Text is parsed with strict
grammars, and anything that does not match is dropped. Nothing is copied from wiki prose: the only free text
that survives is short lists (powers, platforms) and one-line results, and each of those is cleaned and capped.

Public entry points
  record_profile(row, known=None) -> {"facts", "era_start", "era_end", "tagline"}
  facts_from_infobox(row, known=None) -> facts dict, in the shape authored files use (content-spec section 8)
  parse_date(text), parse_span(text)  -> date objects {"year", "month"?, "day"?, "circa"?, "label"}

`known(title)` is an optional callable returning the registry type of an exact page title (or None). It lets
plain, unlinked place names such as "Florence" count as references when, and only when, they name a page.
"""
from __future__ import annotations

import html
import re

from lorelib import days_in_month, norm

# --------------------------------------------------------------------------- cleaning wikitext

NS_PREFIXES = ("file:", "image:", "category:", "database:", "template:", "user:", "special:", "help:", "media:", "wp:")

_COMMENT = re.compile(r"<!--.*?-->", re.S)
_REF = re.compile(r"<ref\b[^>]*?/>|<ref\b[^>]*>.*?</ref>", re.S | re.I)
_BR = re.compile(r"<br\s*/?>", re.I)
_TAG = re.compile(r"</?[A-Za-z][^>]*>")
_FILELINK = re.compile(r"\[\[\s*(?:File|Image|Category)\s*:[^\]]*\]\]", re.I)
_EXTLINK = re.compile(r"\[(?:https?:)?//\S+(?:\s+([^\]]*))?\]")
_ONE_LINK = re.compile(r"\[\[([^\[\]|]+)(?:\|([^\[\]]*))?\]\]")
_AGE_NOTE = re.compile(r"^\(?\s*(?:aged?|age)\s*(?:c\.?\s*)?[\d\s\u2013\u2014\-,]+\)?$", re.I)
_AGE_PAREN = re.compile(r"\(\s*(?:aged?|age)\s*(?:c\.?\s*)?[\d\s\u2013\u2014\-,]+\)", re.I)


def _find_close(s: str, i: int) -> int:
    """Index just after the }} that closes the {{ at s[i]; -1 when unbalanced."""
    depth, j = 0, i
    while j < len(s) - 1:
        two = s[j:j + 2]
        if two == "{{":
            depth += 1
            j += 2
        elif two == "}}":
            depth -= 1
            j += 2
            if depth == 0:
                return j
        else:
            j += 1
    return -1


def _split_top(s: str, sep: str) -> list[str]:
    """Split on sep outside [[ ]] and {{ }}."""
    out, cur, depth_b, depth_c, i = [], [], 0, 0, 0
    while i < len(s):
        two = s[i:i + 2]
        if two == "[[":
            depth_b += 1
            cur.append(two)
            i += 2
        elif two == "]]":
            depth_b = max(0, depth_b - 1)
            cur.append(two)
            i += 2
        elif two == "{{":
            depth_c += 1
            cur.append(two)
            i += 2
        elif two == "}}":
            depth_c = max(0, depth_c - 1)
            cur.append(two)
            i += 2
        elif s[i] == sep and not depth_b and not depth_c:
            out.append("".join(cur))
            cur = []
            i += 1
        else:
            cur.append(s[i])
            i += 1
    out.append("".join(cur))
    return out


class Prepped:
    """Cleaned infobox value: text lines, {{c|...}} annotations, and whether other templates were present."""

    def __init__(self, lines, notes, odd):
        self.lines: list[str] = lines
        self.notes: list[str] = notes
        self.odd: bool = odd

    @property
    def text(self) -> str:
        return "\n".join(self.lines)


def prep(raw) -> Prepped:
    """Strip references, comments, templates, HTML and file links.

    {{Wiki|Title|Shown}} (a link to Wikipedia) becomes [[wp:Title|Shown]], so it can still be told from plain text.
    {{c|...}} annotations are removed and reported in .notes. Any other template removes itself and sets .odd.
    <br> becomes a line break.
    """
    if not isinstance(raw, str):
        return Prepped([], [], False)
    s = _COMMENT.sub("", raw)
    s = _REF.sub("", s)
    notes: list[str] = []
    odd = False
    out, i = [], 0
    while i < len(s):
        if s.startswith("{{", i):
            j = _find_close(s, i)
            if j < 0:
                odd = True
                i += 2
                continue
            body = s[i + 2:j - 2]
            args = _split_top(body, "|")
            name = args[0].strip().lower()
            if name in ("wiki", "wp"):
                args = args[1:]
                title = args[0].strip() if args else ""
                shown = args[1].strip() if len(args) > 1 else title
                if title and "{{" not in title and "{{" not in shown:
                    out.append(f"[[wp:{title}|{shown}]]")
                else:
                    odd = True
            elif name == "c":
                inner = "|".join(args[1:])
                inner = prep(inner).text if "{{" in inner else inner
                notes.append(inner.strip())
            else:
                odd = True
            i = j
        else:
            out.append(s[i])
            i += 1
    s = "".join(out)
    s = _FILELINK.sub("", s)
    s = _BR.sub("\n", s)
    s = _EXTLINK.sub(lambda m: m.group(1) or "", s)
    s = _TAG.sub("", s)
    s = html.unescape(s).replace("\u00a0", " ")
    s = re.sub("[\u200b-\u200f\u202a-\u202e\u2060\ufeff]", "", s)  # zero-width and direction marks
    s = s.replace("'''", "").replace("''", "")
    lines = []
    for ln in s.split("\n"):
        ln = re.sub(r"[ \t]+", " ", ln).strip()
        if ln:
            lines.append(ln)
    return Prepped(lines, notes, odd)


def _bullet(line: str) -> tuple[int, str]:
    m = re.match(r"^([*#:;]+)\s*(.*)$", line)
    return (len(m.group(1)), m.group(2).strip()) if m else (0, line)


def link_parts(item: str):
    """For an item that is exactly one wikilink: (target, shown, external). Otherwise None."""
    m = _ONE_LINK.fullmatch(item.strip())
    if not m:
        return None
    target = m.group(1).strip()
    shown = (m.group(2) if m.group(2) is not None else target).strip()
    low = target.lower()
    ext = low.startswith(("wp:", "wikipedia:", "w:"))
    if ext:
        target = target.split(":", 1)[1].strip()
    else:
        if any(target.lower().startswith(p) for p in NS_PREFIXES):
            return None
        target = target.split("#", 1)[0].strip().lstrip(":").replace("_", " ")
    if not target:
        return None
    return target, shown or target, ext


def plain(text: str) -> str:
    """Wikilinks as their shown text, italics gone, spaces tidy."""
    def lk(m):
        target, shown = m.group(1), m.group(2)
        if shown is not None and shown.strip():
            return shown.strip()
        return re.sub(r"^(?:wp|wikipedia|w):", "", target.split("#", 1)[0].strip(), flags=re.I)
    s = re.sub(r"\[\[([^\[\]|]*)(?:\|([^\[\]]*))?\]\]", lk, text)
    return re.sub(r"\s+", " ", s).strip()


def _loose_same(target: str, shown: str) -> bool:
    """True when a piped link's shown text plainly names the same thing as its target."""
    a = set(re.findall(r"[a-z0-9]+", norm(target))) - {"the", "of", "de", "da", "di"}
    b = set(re.findall(r"[a-z0-9]+", norm(shown))) - {"the", "of", "de", "da", "di"}
    if not a or not b:
        return False
    return a <= b or b <= a


# --------------------------------------------------------------------------- dates

_MON = {}
for _i, _names in enumerate([
        ("january", "jan"), ("february", "feb"), ("march", "mar"), ("april", "apr"), ("may",), ("june", "jun"),
        ("july", "jul"), ("august", "aug"), ("september", "sept", "sep"), ("october", "oct"), ("november", "nov"),
        ("december", "dec")], start=1):
    for _n in _names:
        _MON[_n] = _i
MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October",
               "November", "December"]
_M = r"(?P<mon>" + "|".join(sorted(_MON, key=len, reverse=True)) + r")\.?"
_Y = r"(?P<year>\d{1,3}(?:,\d{3})+|\d{1,6})"
_ERA = r"(?:\s*(?P<era>BCE|BC|CE|AD))?"
_CIRCA = re.compile(r"^(?:c\.\s*|c\s+|ca\.\s*|circa\s+|~\s*|approx\.?\s+)", re.I)
_P_DMY = re.compile(r"^(?P<day>\d{1,2})(?:st|nd|rd|th)?\s+" + _M + r",?\s+" + _Y + _ERA + r"$", re.I)
_P_MDY = re.compile(r"^" + _M + r"\s+(?P<day>\d{1,2})(?:st|nd|rd|th)?,?\s+" + _Y + _ERA + r"$", re.I)
_P_MY = re.compile(r"^" + _M + r",?\s+" + _Y + _ERA + r"$", re.I)
_P_Y = re.compile(r"^" + _Y + _ERA + r"$", re.I)
_P_ISO = re.compile(r"^(?P<year>\d{4})-(?P<m>\d{2})-(?P<d>\d{2})$")
_P_DM = re.compile(r"^(?P<day>\d{1,2})(?:st|nd|rd|th)?\s+" + _M + r"$", re.I)
_P_M = re.compile(r"^" + _M + r"$", re.I)
_P_D = re.compile(r"^(?P<day>\d{1,2})(?:st|nd|rd|th)?$")
_FULL_FIND = re.compile(
    r"(?:\b(?P<d1>\d{1,2})(?:st|nd|rd|th)?\s+(?P<m1>" + "|".join(sorted(_MON, key=len, reverse=True)) + r")\.?,?\s+(?P<y1>\d{4})\b)"
    r"|(?:\b(?P<m2>" + "|".join(sorted(_MON, key=len, reverse=True)) + r")\.?\s+(?P<d2>\d{1,2})(?:st|nd|rd|th)?,\s*(?P<y2>\d{4})\b)", re.I)


def _year(n: int, era: str | None):
    era = (era or "").upper()
    y = -n if era in ("BCE", "BC") else n
    if y == 0 or y < -200000 or y > 3000:
        return None
    return y


def _num(s: str) -> int:
    return int(s.replace(",", ""))


def _label(year, month, day, circa) -> str:
    n = f"{abs(year):,}" if abs(year) >= 10000 else str(abs(year))
    y = f"{n} BCE" if year < 0 else (f"{year} CE" if year < 1000 else str(year))
    parts = []
    if day:
        parts.append(str(day))
    if month:
        parts.append(MONTH_NAMES[month - 1])
    parts.append(y)
    return ("c. " if circa else "") + " ".join(parts)


def _mk(year, month=None, day=None, circa=False) -> dict | None:
    if year is None:
        return None
    if month is not None and not 1 <= month <= 12:
        return None
    if day is not None:
        if month is None or not 1 <= day <= days_in_month(year, month):
            return None
    d = {"year": year}
    if month:
        d["month"] = month
    if day:
        d["day"] = day
    if circa:
        d["circa"] = True
    d["label"] = _label(year, month, day, circa)
    return d


def parse_date(text, era_hint: str | None = None) -> dict | None:
    """One date in a strict grammar, or None. Accepts an optional leading c., BCE/CE/AD, day-month-year,
    month-day-year, month-year, year. Refuses decades, centuries, ranges, '?' and anything else."""
    if not isinstance(text, str):
        return None
    s = re.sub(r"\s+", " ", text.replace("\u00a0", " ")).strip().rstrip(".,;:").strip()
    if not s:
        return None
    circa = False
    m = _CIRCA.match(s)
    if m:
        circa = True
        s = s[m.end():].strip()
    m = _P_ISO.match(s)
    if m and not circa:
        return _mk(_year(int(m.group("year")), None), int(m.group("m")), int(m.group("d")))
    for pat in (_P_DMY, _P_MDY, _P_MY, _P_Y):
        m = pat.match(s)
        if not m:
            continue
        g = m.groupdict()
        era = g.get("era") or era_hint
        n = _num(g["year"])
        if pat is _P_Y and not g.get("era") and not era_hint and n < 100:
            return None  # a bare 1 or 2 digit number is not a year
        y = _year(n, era)
        mon = _MON[g["mon"].lower()] if g.get("mon") else None
        day = int(g["day"]) if g.get("day") else None
        return _mk(y, mon, day, circa)
    return None


def _norm_dashes(s: str) -> str:
    s = re.sub(r"\s*[\u2013\u2014]\s*", "\u2013", s)
    s = re.sub(r"\s+-\s+", "\u2013", s)
    s = re.sub(r"(?<=[\dA-Za-z])-(?=[\dA-Za-z])", "\u2013", s)
    return s


def _ordkey(d):
    return (d["year"], d.get("month", 0), d.get("day", 0))


def parse_span(text):
    """A date or a range. Returns (start, end, open_ended) or None.

    end is None for a single date or an open range ('1770 - present'). Partial left sides inherit from the
    right ('16-17 June 1429', '7 June - 15 July 1099', 'May-July 1755', '427 BCE - 426 BCE')."""
    if not isinstance(text, str):
        return None
    s = re.sub(r"\s+", " ", text.replace("\u00a0", " ")).strip().rstrip(".,;:").strip()
    if not s:
        return None
    single = parse_date(s)
    if single:
        return single, None, False
    s = _norm_dashes(s)
    parts = s.split("\u2013")
    if len(parts) != 2:
        return None
    left, right = (p.strip() for p in parts)
    if not left or not right:
        return None
    if right.lower() in ("present", "ongoing", "now", "today"):
        a = parse_date(left)
        return (a, None, True) if a else None
    b = parse_date(right)
    if not b:
        return None
    rm = re.search(r"\b(BCE|BC|CE|AD)\s*$", right, re.I)
    era_hint = rm.group(1) if rm else None
    a = parse_date(left, era_hint=era_hint)
    if a is None:
        circa = False
        l2 = left
        m = _CIRCA.match(l2)
        if m:
            circa, l2 = True, l2[m.end():].strip()
        y = b["year"]
        by_ = _year(abs(y), "BCE") if y < 0 else y
        if m_ := _P_D.match(l2):
            if "month" not in b or "day" not in b:
                return None
            a = _mk(by_, b["month"], int(m_.group("day")), circa)
        elif m_ := _P_DM.match(l2):
            a = _mk(by_, _MON[m_.group("mon").lower()], int(m_.group("day")), circa)
        elif m_ := _P_M.match(l2):
            a = _mk(by_, _MON[m_.group("mon").lower()], None, circa)
        else:
            return None
    if a is None:
        return None
    if _ordkey(a) > _ordkey(b):
        return None
    return a, b, False


def earliest_full_date(text: str) -> dict | None:
    """The earliest 'D Month YYYY' or 'Month D, YYYY' date anywhere in a cleaned string."""
    best = None
    for m in _FULL_FIND.finditer(text):
        if m.group("d1"):
            d, mo, y = int(m.group("d1")), _MON[m.group("m1").lower()], int(m.group("y1"))
        else:
            d, mo, y = int(m.group("d2")), _MON[m.group("m2").lower()], int(m.group("y2"))
        if y < 1000 or y > 3000:
            continue
        cand = _mk(y, mo, d)
        if cand and (best is None or _ordkey(cand) < _ordkey(best)):
            best = cand
    return best


# --------------------------------------------------------------------------- small extractors

def _ib_get(ib: dict, *keys):
    for k in keys:
        v = ib.get(k)
        if isinstance(v, str) and v.strip():
            return v
    return None


def _single_line(raw) -> str | None:
    """The one clean line of a value, or None if there are several lines, annotations or odd templates."""
    p = prep(raw)
    if len(p.lines) != 1 or p.notes or p.odd:
        return None
    return p.lines[0]


def _place_from(line: str, known=None, max_elements: int | None = None) -> str | None:
    """First clean place in a 'narrow, wider, widest' chain. A place is an element that is exactly one wikilink,
    or exactly a plain page title that `known` says is a location (plain names only in chains of one or two
    elements, so a list such as 'Europe, Egypt, Asia' is never read as a chain). Chains longer than
    max_elements are refused: they are usually lists of regions."""
    els = [e.strip() for e in _split_top(line, ",") if e.strip()]
    if max_elements is not None and len(els) > max_elements:
        return None
    for el in els:
        lp = link_parts(el)
        if lp:
            target, shown, ext = lp
            if not ext:
                return target
            if known and known(target) == "location":
                return target
            continue
        if "[[" in el or "]]" in el:
            continue
        if known and len(els) <= 2 and known(el) == "location":
            return el
    return None


def _entries(raw):
    """(entries, ok): list of item strings from bullets or <br> lines. ok is False with notes or odd templates."""
    p = prep(raw)
    items = [_bullet(ln)[1] for ln in p.lines]
    return [i for i in items if i], p


def _single_ref(raw, known=None, *, allow_external=True, loose=False) -> str | None:
    """One wikilink and nothing else (or one external name), as a reference string. With loose=True a piped
    link is accepted only when its shown text plainly names the target ('[[Assassins|Hidden Ones]]' is not)."""
    p = prep(raw)
    if len(p.lines) != 1 or p.notes or p.odd:
        return None
    item = _bullet(p.lines[0])[1]
    lp = link_parts(item)
    if lp:
        target, shown, ext = lp
        if ext:
            return shown if allow_external else None
        if loose and not _loose_same(target, shown):
            return None
        return target
    return None


def _life(ib: dict, keys, known):
    """(date dict or None, place title or None) from a 'date<br>place' birth or death value."""
    raw = _ib_get(ib, *keys)
    if raw is None:
        return None, None
    p = prep(raw)
    if not p.lines or p.odd or not all(_AGE_NOTE.match(n) for n in p.notes):
        return None, None
    first = _AGE_PAREN.sub("", p.lines[0]).strip()
    d = parse_date(first)
    if d is None:
        return None, None
    place = None
    rest = p.lines[1:]
    if len(rest) == 1:
        place = _place_from(rest[0], known)
    return d, place


def _species(raw) -> str | None:
    p = prep(raw)
    if len(p.lines) != 1 or p.odd:
        return None
    main = norm(plain(p.lines[0]))
    note = norm(" ".join(plain(n) for n in p.notes))
    if "hybrid" in note or main == "hybrid":
        return "hybrid"
    if main in ("human", "humans"):
        return "human"
    if main == "isu":
        return "isu"
    return None


def _affiliations(raw):
    items, p = _entries(raw)
    out, seen = [], set()
    for it in items:
        lp = link_parts(it)
        if not lp:
            continue
        target, shown, ext = lp
        if ext or not _loose_same(target, shown):
            continue
        if target.lower() in seen:
            continue
        seen.add(target.lower())
        out.append({"group": target})
    return out


_NAME_OK = re.compile(r"^[^\W\d_][\w'\u2019.\-\u00c0-\u024f ]{0,58}$")


def _voice(raw) -> str | None:
    p = prep(raw)
    if not p.lines or p.notes or p.odd:
        return None
    names = []
    for ln in p.lines:
        t = plain(_bullet(ln)[1])
        if not _NAME_OK.match(t) or ":" in t:
            return None
        names.append(t)
    return ", ".join(dict.fromkeys(names)) if names else None


def _names(raw, maxlen=60) -> str | None:
    """Plain names from lines (developers, publishers); region labels such as 'FR: ...' drop the field."""
    p = prep(raw)
    if not p.lines or p.notes or p.odd:
        return None
    out = []
    for ln in p.lines:
        t = plain(_bullet(ln)[1])
        if not t or ":" in t or len(t) > maxlen:
            return None
        out.append(t)
    return ", ".join(dict.fromkeys(out))


def _platforms(raw) -> list[str] | None:
    p = prep(raw)
    if not p.lines or p.odd:
        return None
    out = []
    for ln in p.lines:
        t = plain(_bullet(ln)[1])
        if re.fullmatch(r"'*[^:]*:'*", t):
            continue
        for piece in t.split(","):
            piece = piece.strip().strip("'")
            if piece and ":" not in piece and "(" not in piece and len(piece) <= 40 and piece not in out:
                out.append(piece)
    return out or None


def _leaders(raw, known):
    items, p = _entries(raw)
    if p.notes or p.odd:
        return None
    out = []
    for it in items:
        lp = link_parts(it)
        if lp:
            target, shown, ext = lp
            if not ext and not _loose_same(target, shown):
                continue
            who = shown if ext else target
        else:
            t = plain(it)
            if "[[" in it or not t or known is None or not known(t):
                continue
            who = t
        if who and all(norm(who) != norm(o["who"]) for o in out):
            out.append({"who": who})
    return out or None


# --------------------------------------------------------------------------- per-type facts

def _cat_year(cats, word: str):
    vals = set()
    for c in cats or []:
        m = re.fullmatch(r"(\d{1,6})( BCE)? " + word, c)
        if m:
            vals.add(-int(m.group(1)) if m.group(2) else int(m.group(1)))
    vals.discard(0)
    return vals.pop() if len(vals) == 1 else None


def _character(row, ib, tmpl, known):
    facts = {}
    born, bplace = _life(ib, ("birth", "born"), known)
    died, dplace = _life(ib, ("death", "died"), known)
    if born and died and _ordkey(born) > _ordkey(died):
        born = died = None
        bplace = dplace = None
    if born:
        if bplace:
            born["place"] = bplace
        facts["born"] = born
    if died:
        if dplace:
            died["place"] = dplace
        facts["died"] = died
    sp = _species(ib["species"]) if ib.get("species") else None
    if sp:
        facts["species"] = sp
    aff = _affiliations(_ib_get(ib, "affiliates", "affilites")) if _ib_get(ib, "affiliates", "affilites") else []
    if aff:
        facts["affiliations"] = aff
    v = _voice(ib["voice"]) if ib.get("voice") else None
    if v:
        facts["voice"] = v
    es = born["year"] if born else _cat_year(row.get("categories"), "births")
    ee = died["year"] if died else _cat_year(row.get("categories"), "deaths")
    return facts, es, ee


def _faction_dates(ib, started, ended):
    fd = fe = None
    raw = _ib_get(ib, *started)
    if raw:
        line = _single_line(raw)
        sp = parse_span(line) if line else None
        if sp and sp[1] is None:
            fd = sp[0]
    raw = _ib_get(ib, *ended)
    if raw:
        line = _single_line(raw)
        sp = parse_span(line) if line else None
        if sp and sp[1] is None:
            fe = sp[0]
    return fd, fe


def _active_years(ib):
    """(start year, end year) from an 'active' value that is one clean range; else (None, None)."""
    raw = ib.get("active")
    line = _single_line(raw) if raw else None
    sp = parse_span(line) if line else None
    if not sp or sp[1] is None and not sp[2]:
        return None, None
    return sp[0]["year"], (sp[1]["year"] if sp[1] else None)


def _faction(row, ib, tmpl, known):
    facts = {}
    regime = tmpl == "regime infobox"
    if regime:
        facts["kind"] = "government"
    hq_raw = ib.get("capital") if regime else ib.get("headquarters")
    if hq_raw:
        p = prep(hq_raw)
        if len(p.lines) == 1 and not p.notes and not p.odd:
            hq = _place_from(p.lines[0], known)
            if hq:
                facts["headquarters"] = hq
    fd, fe = _faction_dates(ib, ("date_founded",) if regime else ("formed",), ("date_dissolved",) if regime else ("collapsed",))
    if fd:
        facts["founded"] = fd
    if fe:
        facts["dissolved"] = fe
    if fd and fe and _ordkey(fd) > _ordkey(fe):
        facts.pop("founded")
        facts.pop("dissolved")
        fd = fe = None
    lead_raw = ib.get("head_of_state") if regime else ib.get("leader")
    if lead_raw:
        ld = _leaders(lead_raw, known)
        if ld:
            facts["leaders"] = ld
    par = _single_ref(ib["parent"], known, loose=True) if ib.get("parent") and not regime else None
    if par:
        facts["parent"] = par
    es = fd["year"] if fd else None
    ee = fe["year"] if fe else None
    if es is None and ee is None:
        a, b = _active_years(ib)
        es, ee = a, b
    if es is not None and ee is not None and es > ee:
        es = ee = None
    return facts, es, ee


def _location(row, ib, tmpl, known):
    facts = {}
    era = row.get("era") or []
    cats = row.get("categories") or []
    landmark_t = tmpl in ("landmark infobox", "landmarks infobox")
    kind = None
    if landmark_t:
        kind = "landmark"
    elif tmpl == "country infobox":
        kind = "country"
    elif "Landmarks" in era and "Locations" not in era:
        kind = "landmark"
    elif any(c.startswith("Cities in ") or c in ("Port cities", "Capital cities") for c in cats):
        kind = "city"
    if kind:
        facts["kind"] = kind
    src = ib.get("location") if landmark_t else (ib.get("region") if tmpl == "country infobox" else ib.get("state"))
    if src:
        p = prep(src)
        if len(p.lines) == 1 and not p.notes and not p.odd:
            par = _place_from(p.lines[0], known)
            if par and norm(par) != norm(row.get("title") or ""):
                facts["parent"] = par
    built = destroyed = None
    raw = _ib_get(ib, "dateconstructed", "founded")
    line = _single_line(raw) if raw else None
    sp = parse_span(line) if line else None
    if sp:
        built = sp[0]
    raw = _ib_get(ib, "datedestroyed", "abandoned")
    line = _single_line(raw) if raw else None
    sp = parse_span(line) if line else None
    if sp:
        destroyed = sp[1] or sp[0]
    if destroyed and _ib_get(ib, "datedestroyed"):
        facts["status"] = ("Destroyed on " if destroyed.get("day") else "Destroyed in ") + destroyed["label"]
    es = built["year"] if built else None
    ee = destroyed["year"] if destroyed else None
    if es is not None and ee is not None and es > ee:
        es = ee = None
    return facts, es, ee


_ARTIFACT_KIND_CATS = (("Pieces of Eden", "piece-of-eden"), ("Apples of Eden", "piece-of-eden"), ("Staves of Eden", "piece-of-eden"),
                       ("Swords of Eden", "piece-of-eden"), ("Rings of Eden", "piece-of-eden"), ("Precursor relics", "relic"))


def _artifact_kind(ib, cats):
    raw = ib.get("type")
    if raw:
        p = prep(raw)
        if p.lines and not p.odd:
            t = norm(plain(p.lines[0]))
            if t.startswith("piece of eden") or t.startswith("pieces of eden"):
                return "piece-of-eden"
            if t.startswith("isu technology") or t.startswith("isu armor"):
                return "isu-technology"
            if t.startswith("precursor relic"):
                return "relic"
    for c, k in _ARTIFACT_KIND_CATS:
        if c in cats:
            return k
    if "Isu technology" in cats:
        return "isu-technology"
    return None


def _powers(raw) -> list[str] | None:
    p = prep(raw)
    if not p.lines or p.odd or p.notes:
        return None
    out = []
    for ln in p.lines:
        if ln.endswith(":") or ln.startswith("'"):
            return None  # headings inside the list: the grouping would be lost
        t = plain(_bullet(ln)[1]).rstrip(".").strip()
        if not t or len(t) > 70 or "[" in t or "{" in t:
            continue
        if t not in out:
            out.append(t[0].upper() + t[1:])
    return out or None


def _artifact(row, ib, tmpl, known):
    facts = {}
    cats = row.get("categories") or []
    kind = _artifact_kind(ib, cats)
    if kind:
        facts["kind"] = kind
    mb = _single_ref(ib["created"], loose=True) if ib.get("created") else None
    if mb:
        facts["made_by"] = mb
    if ib.get("powers"):
        pw = _powers(ib["powers"])
        if pw:
            facts["powers"] = pw
    destroyed = None
    if ib.get("destroyed"):
        line = _single_line(ib["destroyed"])
        sp = parse_span(line) if line else None
        if sp and sp[1] is None:
            destroyed = sp[0]
    if ib.get("current"):
        line = _single_line(ib["current"])
        if line:
            t = plain(line)
            if destroyed and norm(t) in ("destroyed", "presumed destroyed"):
                t = f"{t} ({destroyed['label']})"
            if t and len(t) <= 100 and "[" not in t:
                facts["status"] = t[0].upper() + t[1:]
    return facts, None, (destroyed["year"] if destroyed else None)


_RESULT_OK = re.compile(r"\b(victory|defeat|stalemate|draw|indecisive|ongoing|inconclusive)\b", re.I)


def _result_line(raw) -> str | None:
    """A short battle result such as 'Spartan victory' (kept with its links as [[Target|text]]). Anything that is
    not one short result phrase is dropped: longer outcomes are prose, and many name who died."""
    p = prep(raw)
    if p.notes or p.odd or not p.lines:
        return None
    lines = [_bullet(ln)[1] for ln in p.lines]
    if len(lines) != 1:
        return None
    t = lines[0].strip()
    if not t or len(plain(t)) > 40 or not _RESULT_OK.search(plain(t)) or "||" in t or "{" in t or "<" in t or ";" in t or ":" in t:
        return None
    t = re.sub(r"\[\[wp:([^\]|]*)(?:\|([^\]]*))?\]\]", lambda m: (m.group(2) or m.group(1)), t, flags=re.I)
    return t[0].upper() + t[1:]


def _event(row, ib, tmpl, known):
    facts = {}
    start = end = None
    raw = _ib_get(ib, "date", "begin")
    if raw:
        line = _single_line(raw)
        sp = parse_span(line) if line else None
        if sp:
            start, end = sp[0], sp[1]
    if start and end is None and ib.get("end") and tmpl in ("battle infobox", "war infobox", "mission infobox", "military infobox"):
        line = _single_line(ib["end"])
        sp = parse_span(line) if line else None
        if sp and sp[1] is None and _ordkey(sp[0]) >= _ordkey(start):
            end = sp[0]
    if end is not None and start is not None and end == start:
        end = None
    if start:
        facts["start"] = start
    if end:
        facts["end"] = end
    pl = ib.get("place")
    if pl and tmpl != "war infobox":  # a war's place is a list of regions, not a chain
        p = prep(pl)
        if len(p.lines) == 1 and not p.notes and not p.odd:
            place = _place_from(p.lines[0], known, max_elements=3)
            if place:
                facts["place"] = place
    res = _ib_get(ib, "outcome", "result")
    if res:
        t = _result_line(res)
        if t:
            facts["outcome"] = t
    conf = ib.get("conflict")
    if conf:
        c = _single_ref(conf, allow_external=False, loose=True)
        if c:
            facts["part_of"] = c
    es = start["year"] if start else None
    ee = (end or start)["year"] if start else None
    return facts, es, ee


_DATE_KEYS = ("released", "release", "release_date", "publication date", "start date", "launch date")


def _media_kind(row, tmpl):
    sub = row.get("subtype")
    if sub in ("comic", "game", "dlc", "novel", "film"):
        return sub
    if tmpl in ("audiobook", "podcast infobox", "podcast episode infobox", "podcast season infobox", "soundtrack infobox"):
        return "audio"
    if tmpl == "board game infobox":
        return "tabletop"
    return "other"


def _media(row, ib, tmpl, known):
    facts = {"kind": _media_kind(row, tmpl)}
    raw = _ib_get(ib, *_DATE_KEYS)
    if raw:
        p = prep(raw)
        if p.lines and not p.odd:
            text = plain("\n".join(p.lines))
            d = earliest_full_date(text)
            if d is None and len(p.lines) == 1:
                sp = parse_span(plain(p.lines[0]))
                if sp and sp[1] is None:
                    d = sp[0]
            if d:
                facts["released"] = d
    dev = _names(ib["developer"]) if ib.get("developer") else None
    if dev:
        facts["developer"] = dev
    pub = _names(ib["publisher"]) if ib.get("publisher") else None
    if pub:
        facts["publisher"] = pub
    pf = _platforms(_ib_get(ib, "platform", "platforms")) if _ib_get(ib, "platform", "platforms") else None
    if pf:
        facts["platforms"] = pf
    if facts["kind"] == "dlc" and ib.get("affiliated title"):
        ex = _single_ref(ib["affiliated title"], allow_external=False, loose=True)
        if ex:
            facts["expands"] = ex
    return facts, None, None


def _concept(row, ib, tmpl, known):
    return {}, None, None


_HANDLERS = {"character": _character, "location": _location, "faction": _faction, "artifact": _artifact,
             "event": _event, "media": _media, "concept": _concept}


# --------------------------------------------------------------------------- taglines

_ARTIFACT_LABEL = {"piece-of-eden": "Piece of Eden", "isu-technology": "Isu technology", "relic": "Precursor relic",
                   "weapon": "Weapon", "document": "Document", "machine": "Machine"}
_MEDIA_LABEL = {"game": "Game", "dlc": "DLC", "novel": "Novel", "comic": "Comic", "film": "Film", "audio": "Audio",
                "tabletop": "Tabletop game"}
_EVENT_LABEL = {"battle infobox": "Battle", "war infobox": "War", "mission infobox": "Mission", "military infobox": "Military operation"}


def _yr(d) -> str:
    return ("c. " if d.get("circa") else "") + (f"{abs(d['year'])} BCE" if d["year"] < 0 else str(d["year"]))


def _tagline(typ, row, tmpl, facts) -> str | None:
    t = None
    if typ == "character":
        b = facts.get("born")
        sp = facts.get("species")
        if b:
            place = b.get("place")
            t = f"Born {_yr(b)}" + (f", {place}" if place else "")
            if sp in ("isu", "hybrid"):
                t = ("Isu" if sp == "isu" else "Isu-human hybrid") + ", " + t[0].lower() + t[1:]
        elif sp == "isu":
            t = "Isu"
        elif sp == "hybrid":
            t = "Isu-human hybrid"
    elif typ == "location":
        par = facts.get("parent")
        kind = facts.get("kind")
        if par:
            t = f"{kind.capitalize() if kind else 'Location'}, {par}"
        elif kind:
            t = kind.capitalize()
    elif typ == "faction":
        hq = facts.get("headquarters")
        f = facts.get("founded")
        if hq:
            t = f"Headquarters: {hq}"
        elif f:
            t = f"Founded {_yr(f)}"
    elif typ == "artifact":
        k = facts.get("kind")
        t = _ARTIFACT_LABEL.get(k) if k else None
    elif typ == "event":
        label = _EVENT_LABEL.get(tmpl, "Event")
        s, pl = facts.get("start"), facts.get("place")
        if s:
            t = f"{label}, {pl}, {_yr(s)}" if pl else f"{label}, {_yr(s)}"
    elif typ == "media":
        r = facts.get("released")
        lab = _MEDIA_LABEL.get(facts.get("kind"))
        if lab and r:
            t = f"{lab} released {r['year']}"
    if t and len(t) < 110 and not t.endswith("."):
        return t
    return None


# --------------------------------------------------------------------------- public

def _norm_tmpl(t) -> str:
    t = (t or "").strip().lower().replace("_", " ")
    return t[len("template:"):] if t.startswith("template:") else t


def record_profile(row: dict, known=None) -> dict:
    """Facts, era years and tagline for one registry row. Always returns the four keys."""
    ib = {}
    for k, v in (row.get("infobox") or {}).items():
        if isinstance(v, str):
            ib[k.strip().lower()] = v
    tmpl = _norm_tmpl(row.get("infobox_template"))
    fn = _HANDLERS.get(row.get("type"))
    facts, es, ee = fn(row, ib, tmpl, known) if fn else ({}, None, None)
    if es is not None and ee is not None and es > ee:
        es = ee = None
    return {"facts": facts, "era_start": es, "era_end": ee, "tagline": _tagline(row.get("type"), row, tmpl, facts)}


def facts_from_infobox(row: dict, known=None) -> dict:
    return record_profile(row, known)["facts"]
