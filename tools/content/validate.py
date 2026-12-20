"""Validate Animus Browser lore files against docs/content-spec.md.

  python tools/content/validate.py <files or folders...>
  python tools/content/validate.py --all

One line per finding:  ERROR|WARN  <path>  <field>  <message>
Exit code 1 when any ERROR was found, else 0.
"""
from __future__ import annotations

import argparse
import datetime
import json
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from lorelib import *  # noqa: F401,F403
from lorelib import (  # explicit for readability
    APPEARANCE_ROLES, CANON, CERTAINTY, CHAPTER_KINDS, DEFAULT_DATA, DEFAULT_REGISTRY, ENTITY_TYPES,
    KIND_BY_TYPE, LOCATION_ROLES, LORE_NOTE_KINDS, MODERN_EXTENTS, PLAY_STYLES, RELATION_KINDS, SERIES_ROLES,
    SOURCE_SITES, SPECIES, SPOILER, THEORY_POPULARITY, THEORY_SECTIONS, THEORY_STATUS, TIERS, TRIVIA_KINDS,
    FACT_REF_PATHS, Finding, collect_json_files, count_words, date_tuple, date_year, days_in_month,
    display_path, file_kind, is_int, iter_prose, iter_slots, norm, read_json, scan_authored, sentences,
    setup_stdout, split_link, split_scope, canonical_json, LINK_RE, SPOILER_RE, Authored,
)
from refs import Registry, Resolver

ID_RE = re.compile(r"^[a-z0-9][a-z0-9_.\-]*$")
ENTITY_KEYS = {
    "id", "type", "wiki_title", "name", "aliases", "tagline", "summary", "canon", "tier", "era", "facts",
    "sections", "moments", "relations", "appearances", "trivia", "sources", "lint_ok", "wave",
}
CHAPTER_KEYS = {
    "id", "title", "media", "kind", "period_label", "years", "released", "protagonists", "synopsis",
    "sections", "threads", "sources", "lint_ok", "wave",
}

FACT_KEYS = {
    "character": {"born", "died", "gender", "species", "nationality", "occupations", "affiliations", "historical", "voice", "first_appearance"},
    "location": {"kind", "parent", "real_world", "coordinates", "status"},
    "faction": {"kind", "founded", "dissolved", "headquarters", "parent", "leaders", "creed"},
    "artifact": {"kind", "made_by", "powers", "status"},
    "event": {"start", "end", "place", "outcome", "part_of"},
    "media": {"kind", "released", "developer", "publisher", "platforms", "setting", "protagonists", "antagonists",
              "series_role", "expands", "modern_day", "play", "reception", "lore_notes"},
    "theory": {"claim", "status", "popularity", "first_seen"},
    "thread": {"kind", "premise", "span"},
}

LENGTHS = {
    "character": {"S": (1400, 2400), "A": (600, 1100), "B": (250, 500), "C": (60, 180)},
    "event": (200, 700), "concept": (200, 700), "media": (500, 900), "theory": (250, 700), "thread": (250, 700),
}
LANDMARK_KINDS = {"landmark", "building", "hideout", "temple", "vault", "ship"}


class Ctx:
    def __init__(self, resolver: Resolver, data_root: Path, no_length: bool = False):
        self.resolver = resolver
        self.data_root = data_root
        self.no_length = no_length
        self._near: dict[str, list[str]] = {}
        self.has_registry = len(resolver.reg) > 0
        self.no_near = False

    def near(self, s: str) -> list[str]:
        if self.no_near:
            return []
        if s not in self._near:
            try:
                self._near[s] = self.resolver.near(s, 3)
            except Exception:
                self._near[s] = []
        return self._near[s]

    def media_series_role(self, res):
        """series_role of an authored media entity, or None."""
        a = self.resolver.authored.get(res.id) if res else None
        if a and a.path:
            doc, _, _ = read_json(a.path)
            if isinstance(doc, dict) and isinstance(doc.get("facts"), dict):
                return doc["facts"].get("series_role")
        return None


class Validator:
    def __init__(self, path: Path, ctx: Ctx):
        self.path = path
        self.dpath = display_path(path)
        self.ctx = ctx
        self.R = ctx.resolver
        self.f: list[Finding] = []
        self.doc_id = None
        self.own_names: set[str] = set()
        self._reported: set = set()

    # ---- reporting
    def err(self, ptr, msg):
        self.f.append(Finding("ERROR", self.dpath, ptr, msg))

    def warn(self, ptr, msg):
        self.f.append(Finding("WARN", self.dpath, ptr, msg))

    # ---- generic checks
    def need_str(self, obj, key, ptr, required=True):
        v = obj.get(key)
        if v is None:
            if required:
                self.err(f"{ptr}/{key}", f'missing required field "{key}"')
            return None
        if not isinstance(v, str) or not v.strip():
            self.err(f"{ptr}/{key}", f'"{key}" must be a non-empty string')
            return None
        return v

    def enum(self, v, allowed, ptr, label=None):
        if v not in allowed or not isinstance(v, str):
            self.err(ptr, f'{label + " " if label else ""}{json.dumps(v, ensure_ascii=False)} is not one of: {", ".join(allowed)}')
            return False
        return True

    def year_ok(self, v, ptr):
        if not is_int(v):
            self.err(ptr, f"year must be an integer, got {json.dumps(v, ensure_ascii=False)}")
            return False
        if v == 0:
            self.err(ptr, "year 0 does not exist: use 1 for 1 CE and -1 for 1 BCE")
            return False
        if v < -200000 or v > 3000:
            self.err(ptr, f"year {v} is outside -200000 to 3000")
            return False
        return True

    def date(self, d, ptr, label_required=True, allow_int=False, allow_keys=("place",)):
        if allow_int and is_int(d):
            self.year_ok(d, ptr)
            return
        if not isinstance(d, dict):
            self.err(ptr, 'expected a date object like {"year": 1476, "month": 12, "day": 29, "label": "29 December 1476"}')
            return
        for k in d:
            if k not in ("year", "month", "day", "circa", "label") + tuple(allow_keys):
                self.warn(f"{ptr}/{k}", f'unknown date field "{k}"')
        if "year" not in d:
            self.err(ptr, 'date is missing "year"')
        else:
            self.year_ok(d["year"], f"{ptr}/year")
        m, dd = d.get("month"), d.get("day")
        if m is not None and not (is_int(m) and 1 <= m <= 12):
            self.err(f"{ptr}/month", f"month must be an integer 1 to 12, got {json.dumps(m)}")
            m = None
        if dd is not None:
            if m is None and d.get("month") is None:
                self.err(f"{ptr}/day", 'a "day" needs a "month"')
            elif not is_int(dd) or not (1 <= dd <= 31):
                self.err(f"{ptr}/day", f"day must be an integer 1 to 31, got {json.dumps(dd)}")
            elif m is not None and is_int(d.get("year")) and d["year"] != 0 and dd > days_in_month(d["year"], m):
                self.err(f"{ptr}/day", f"month {m} of year {d['year']} has only {days_in_month(d['year'], m)} days, got {dd}")
        if "circa" in d and not isinstance(d["circa"], bool):
            self.err(f"{ptr}/circa", '"circa" must be true or false')
        if label_required:
            lab = d.get("label")
            if not isinstance(lab, str) or not lab.strip():
                self.err(f"{ptr}/label", 'date needs a "label" as a reader should see it, e.g. "29 December 1476" or "c. 1191"')
        if "place" in d:
            self.ref(d["place"], f"{ptr}/place")

    def ref(self, s, ptr, expect=None):
        """Check one reference string. Returns the Resolution or None."""
        if not isinstance(s, str) or not s.strip():
            self.err(ptr, "reference must be a non-empty string (a wiki page title or id:<entity id>)")
            return None
        r = self.R.resolve(s)
        key = (ptr, s)
        if r is None:
            if key not in self._reported:
                self._reported.add(key)
                near = self.ctx.near(s.strip())
                hint = f"; nearest: {', '.join(chr(34) + n + chr(34) for n in near)}" if near else ""
                what = "no entity with that id" if s.strip().startswith("id:") else "no wiki page, redirect or authored entity matches"
                self.warn(ptr, f'unresolved reference "{s}": {what}{hint}')
            return None
        if expect == "media" and r.type not in (None, "media", "other") and r.type in ("character", "location", "faction", "artifact", "event", "concept", "memory", "item"):
            self.warn(ptr, f'"{s}" resolves to {r.id} (a {r.type} page), but a release (media) page is expected here')
        return r

    def ref_value(self, v, ptr, expect=None):
        if isinstance(v, list):
            for i, x in enumerate(v):
                self.ref(x, f"{ptr}/{i}", expect)
        else:
            self.ref(v, ptr, expect)

    def cert(self, obj, ptr):
        if "certainty" in obj:
            self.enum(obj["certainty"], CERTAINTY, f"{ptr}/certainty")
        sp = obj.get("spoiler")
        if "spoiler" in obj:
            self.enum(sp, SPOILER, f"{ptr}/spoiler")
        if "spoiler_media" in obj:
            if sp in (None, "none"):
                self.warn(f"{ptr}/spoiler_media", '"spoiler_media" has no effect without "spoiler": "minor" or "major"')
            self.ref(obj["spoiler_media"], f"{ptr}/spoiler_media", "media")

    def str_list(self, v, ptr, name):
        if not isinstance(v, list):
            self.err(ptr, f'"{name}" must be a list of strings')
            return []
        ok = []
        for i, x in enumerate(v):
            if not isinstance(x, str) or not x.strip():
                self.err(f"{ptr}/{i}", f'"{name}" items must be non-empty strings')
            else:
                ok.append(x)
        return ok

    # ---- prose
    def prose(self, ptr, text, role, own_id=None):
        if "[[" in text or "]]" in text:
            self.check_links(ptr, text, role, own_id)
        if "||" in text:
            self.check_spoilers(ptr, text)
        self.check_markup(ptr, text)

    def check_links(self, ptr, text, role, own_id):
        if role == "plain":
            self.warn(ptr, "links are not shown in this field; write plain text")
        # balance
        depth = 0
        for m in re.finditer(r"\[\[|\]\]", text):
            if m.group() == "[[":
                if depth:
                    self.err(ptr, f"nested or unclosed [[ near: ...{text[max(0, m.start() - 25):m.start() + 25]}...")
                    return
                depth = 1
            else:
                if not depth:
                    self.err(ptr, f"stray ]] near: ...{text[max(0, m.start() - 25):m.start() + 5]}...")
                    return
                depth = 0
        if depth:
            self.err(ptr, "unclosed [[ (every [[ needs a ]])")
            return
        for m in LINK_RE.finditer(text):
            inner = m.group(1)
            target, shown = split_link(inner)
            if not target:
                self.err(ptr, f"empty link target in [[{inner}]]")
                continue
            if shown is not None and not shown.strip():
                self.err(ptr, f"empty display text in [[{inner}]]; use [[{target}]] or add text after the pipe")
            if shown and "|" in shown:
                self.err(ptr, f"extra | inside link [[{inner}]]: a link has one | between target and text")
            if target.startswith("?"):
                self.err(ptr, f"[[{inner}]]: the ?-prefix is added by the builder; write the wiki title")
                continue
            r = self.R.resolve(target)
            own = own_id is not None and ((r is not None and r.id == own_id) or norm(target) in self.own_names
                                          or (target.startswith("id:") and target[3:].strip() == own_id))
            if own:
                self.err(ptr, f"link [[{inner}]] points at this entry's own subject; remove the link")
                continue
            if r is None:
                key = (ptr, target)
                if key not in self._reported:
                    self._reported.add(key)
                    near = self.ctx.near(target)
                    hint = f"; nearest: {', '.join(chr(34) + n + chr(34) for n in near)}" if near else ""
                    self.warn(ptr, f"unresolved link [[{target}]]{hint}")

    def check_spoilers(self, ptr, text):
        if text.count("||") % 2:
            self.err(ptr, f"unbalanced || spoiler markers ({text.count('||')} found; they come in open/close pairs)")
            return
        for m in SPOILER_RE.finditer(text):
            content = m.group(1)
            if not content.strip():
                self.err(ptr, "empty spoiler span ||||")
                continue
            scope, body = split_scope(content, self.R.is_media)
            if content.startswith("@"):
                if scope is None:
                    self.err(ptr, f'spoiler "{content[:40]}" starts with @ but has no ":" after the title; write ||@Title: text||')
                    continue
                r = self.R.resolve(scope)
                if r is None or r.type not in (None, "media"):
                    if (ptr, "@" + scope) not in self._reported:
                        self._reported.add((ptr, "@" + scope))
                        near = self.ctx.near(scope) if r is None else []
                        hint = f"; nearest: {', '.join(chr(34) + n + chr(34) for n in near)}" if near else ""
                        self.warn(ptr, f'spoiler scope "@{scope}" does not resolve to a release (media) page{hint}')
                if not body.strip():
                    self.err(ptr, f'spoiler scope "@{scope}:" has no text after it')

    def check_markup(self, ptr, text):
        if "**" in text:
            self.err(ptr, "bold (**) is not allowed; remove the asterisks")
        if re.search(r"(?<!\w)__\w", text):
            self.err(ptr, "bold (__) is not allowed")
        if re.search(r"^\s*#{1,6}\s", text, re.M):
            self.err(ptr, "headings (#) are not allowed in prose; use a section heading field")
        if re.search(r"^\s*(?:[-*+•]\s+|\d{1,2}[.)]\s)", text, re.M):
            self.err(ptr, "lists are not allowed in prose; write sentences")
        if re.search(r"^\s*\|(?!\|)", text, re.M) or re.search(r"\|\s*:?-{3,}", text):
            self.err(ptr, "tables are not allowed in prose")
        if re.search(r"</?[A-Za-z][^>]*>", text) or re.search(r"&[a-z]{2,6};", text):
            self.err(ptr, "HTML is not allowed in prose")
        if re.search(r"\]\(", text):
            self.err(ptr, "Markdown links are not allowed; use [[Wiki Title|text]]")
        stars = len(re.findall(r"(?<!\*)\*(?!\*)", text))
        if stars % 2:
            self.warn(ptr, "odd number of * italic markers; italics need an opening and a closing *")

    def prose_fields(self, doc, kind, own_id):
        for ptr, text, role in iter_prose(doc, kind):
            self.prose(ptr, text, role, own_id)

    # ---- sources
    def sources(self, doc):
        s = doc.get("sources")
        if not isinstance(s, list) or not s:
            self.err("/sources", '"sources" must list at least one source: {"title", "url", "site"}')
            return
        for i, x in enumerate(s):
            p = f"/sources/{i}"
            if not isinstance(x, dict):
                self.err(p, 'source must be {"title", "url", "site"}')
                continue
            self.need_str(x, "title", p)
            u = self.need_str(x, "url", p)
            if u and not re.match(r"^https?://", u):
                self.warn(f"{p}/url", f'url "{u[:50]}" does not start with http:// or https://')
            if "site" not in x:
                self.err(f"{p}/site", f'missing "site"; one of: {", ".join(SOURCE_SITES)}')
            else:
                self.enum(x["site"], SOURCE_SITES, f"{p}/site")

    # ---- shared list sections
    def media_list(self, v, ptr):
        if isinstance(v, str):
            self.ref(v, ptr, "media")
        elif isinstance(v, list):
            for i, x in enumerate(v):
                self.ref(x, f"{ptr}/{i}", "media")
        else:
            self.err(ptr, '"media" must be a list of release titles')

    def sections(self, doc):
        secs = doc.get("sections")
        if secs is None:
            return
        if not isinstance(secs, list):
            self.err("/sections", '"sections" must be a list')
            return
        for i, s in enumerate(secs):
            p = f"/sections/{i}"
            if not isinstance(s, dict):
                self.err(p, 'section must be {"heading", "body", ...}')
                continue
            for k in s:
                if k not in ("heading", "body", "media", "certainty", "spoiler", "spoiler_media"):
                    self.warn(f"{p}/{k}", f'unknown section field "{k}"')
            h = self.need_str(s, "heading", p)
            if h and getattr(self, "etype", None) == "character" and (h.startswith("In *") or h.startswith("In Assassin's Creed")):
                self.warn(f"{p}/heading", f'heading "{h}" is organised by product; organise character sections by the life (for example "Early years"), not by game')
            self.need_str(s, "body", p)
            if "media" in s:
                self.media_list(s["media"], f"{p}/media")
                self.unscoped(s, "body", p)
            self.cert(s, p)

    def unscoped(self, obj, key, p):
        """WARN for ||spoilers|| without @Title: when the item names two or more releases."""
        med, text = obj.get("media"), obj.get(key)
        if not isinstance(med, list) or len(med) < 2 or not isinstance(text, str):
            return
        for m in SPOILER_RE.finditer(text):
            if not m.group(1).startswith("@"):
                self.warn(f"{p}/{key}", f'unscoped spoiler "||{m.group(1)[:40]}||" in an item that names {len(med)} releases; start it with @Title: (for example ||@{med[0]}: ...||)')

    def moments(self, doc):
        ms = doc.get("moments")
        if ms is None:
            return
        if not isinstance(ms, list):
            self.err("/moments", '"moments" must be a list')
            return
        for i, m in enumerate(ms):
            p = f"/moments/{i}"
            if not isinstance(m, dict):
                self.err(p, "moment must be an object")
                continue
            for k in m:
                if k not in ("year", "month", "day", "circa", "label", "text", "media", "place", "refs", "certainty", "spoiler", "spoiler_media"):
                    self.warn(f"{p}/{k}", f'unknown moment field "{k}"')
            self.date({k: m[k] for k in ("year", "month", "day", "circa", "label") if k in m}, p)
            self.need_str(m, "text", p)
            if "media" in m:
                self.media_list(m["media"], f"{p}/media")
                self.unscoped(m, "text", p)
            if "place" in m:
                self.ref(m["place"], f"{p}/place")
            if "refs" in m:
                if isinstance(m["refs"], list):
                    for j, x in enumerate(m["refs"]):
                        self.ref(x, f"{p}/refs/{j}")
                else:
                    self.err(f"{p}/refs", '"refs" must be a list of titles')
            self.cert(m, p)

    def relations(self, doc, own_id, etype):
        rs = doc.get("relations")
        if rs is None:
            return
        if not isinstance(rs, list):
            self.err("/relations", '"relations" must be a list')
            return
        n_about = 0
        for i, r in enumerate(rs):
            p = f"/relations/{i}"
            if not isinstance(r, dict):
                self.err(p, 'relation must be {"to", "kind", ...}')
                continue
            for k in r:
                if k not in ("to", "kind", "label", "note", "certainty", "spoiler", "spoiler_media", "from", "until"):
                    self.warn(f"{p}/{k}", f'unknown relation field "{k}"')
            to = self.need_str(r, "to", p)
            res = None
            if to:
                res = self.ref(to, f"{p}/to")
                if res is not None and own_id is not None and res.id == own_id:
                    self.err(f"{p}/to", "relation points at the entry itself")
            kind = r.get("kind")
            if kind is None:
                self.err(f"{p}/kind", 'missing "kind"')
            else:
                self.enum(kind, RELATION_KINDS, f"{p}/kind")
            if kind == "about":
                n_about += 1
                if etype not in ("theory", "thread"):
                    self.warn(f"{p}/kind", '"about" is for theories and threads; other entities use a concrete kind')
            if kind == "related-to" and etype != "media":
                self.warn(f"{p}/kind", '"related-to" links one release to another; other entities use a concrete kind')
            if etype == "media" and kind is not None:
                if kind == "relative-of":
                    self.err(f"{p}/kind", '"relative-of" is a family tie. Link a release to another release with "related-to"')
                elif to and res is not None and res.type not in (None, "media") and kind not in ("created-by", "occurred-at", "about"):
                    self.warn(
                        f"{p}/to",
                        "a release's cast and places are recorded by their own appearances; relate a release only to other releases",
                    )
            for k in ("label", "note"):
                if k in r and not isinstance(r[k], str):
                    self.err(f"{p}/{k}", f'"{k}" must be a string')
            self.cert(r, p)
            fr, un = r.get("from"), r.get("until")
            for k, v in (("from", fr), ("until", un)):
                if v is not None:
                    if date_year(v) is None or not self.year_ok(date_year(v), f"{p}/{k}"):
                        if date_year(v) is None:
                            self.err(f"{p}/{k}", f'"{k}" must be a year (integer)')
            if date_year(fr) is not None and date_year(un) is not None and date_year(fr) > date_year(un):
                self.err(f"{p}/until", f'"until" ({date_year(un)}) is before "from" ({date_year(fr)})')
        if etype == "theory" and n_about == 0:
            self.warn("/relations", 'theory has no relation of kind "about"; add one for every entity it concerns')

    def appearances(self, doc, etype):
        aps = doc.get("appearances")
        if aps is None:
            return
        if not isinstance(aps, list):
            self.err("/appearances", '"appearances" must be a list')
            return
        seen = set()
        roles = LOCATION_ROLES if etype == "location" else APPEARANCE_ROLES
        for i, a in enumerate(aps):
            p = f"/appearances/{i}"
            if not isinstance(a, dict):
                self.err(p, 'appearance must be {"media", "role", "note"?}')
                continue
            for k in a:
                if k not in ("media", "role", "note"):
                    self.warn(f"{p}/{k}", f'unknown appearance field "{k}"')
            m = self.need_str(a, "media", p)
            if m:
                self.ref(m, f"{p}/media", "media")
                if norm(m) in seen:
                    self.warn(f"{p}/media", f'"{m}" is listed twice; the builder keeps the first')
                seen.add(norm(m))
            if "role" not in a:
                self.err(f"{p}/role", f'missing "role"; one of: {", ".join(roles)}')
            else:
                self.enum(a["role"], roles, f"{p}/role", "location role" if etype == "location" else "role")
            if "note" in a and not isinstance(a["note"], str):
                self.err(f"{p}/note", '"note" must be a string')

    def trivia(self, doc):
        ts = doc.get("trivia")
        if ts is None:
            return
        if not isinstance(ts, list):
            self.err("/trivia", '"trivia" must be a list')
            return
        for i, t in enumerate(ts):
            p = f"/trivia/{i}"
            if not isinstance(t, dict):
                self.err(p, 'trivia must be {"text", "kind"}')
                continue
            self.need_str(t, "text", p)
            if "kind" not in t:
                self.err(f"{p}/kind", f'missing "kind"; one of: {", ".join(TRIVIA_KINDS)}')
            else:
                self.enum(t["kind"], TRIVIA_KINDS, f"{p}/kind")
            if "certainty" in t:
                self.enum(t["certainty"], CERTAINTY, f"{p}/certainty")

    # ---- facts
    def facts(self, doc, etype):
        facts = doc.get("facts", {})
        if not isinstance(facts, dict):
            self.err("/facts", '"facts" must be an object')
            return
        allowed = FACT_KEYS.get(etype)
        if allowed is not None:
            for k in facts:
                if k not in allowed:
                    self.warn(f"/facts/{k}", f'"{k}" is not a known fact for a {etype}; known: {", ".join(sorted(allowed))}')
        kind = facts.get("kind")
        if etype in KIND_BY_TYPE:
            if "kind" not in facts:
                (self.err if etype == "thread" else self.warn)("/facts/kind", f'missing "kind"; one of: {", ".join(KIND_BY_TYPE[etype])}')
            else:
                self.enum(kind, KIND_BY_TYPE[etype], "/facts/kind", f"{etype} kind")
        getattr(self, f"facts_{etype}", lambda f: None)(facts)
        # references (character/location/... paths)
        for path in FACT_REF_PATHS.get(etype, []):
            for ptr, cont, key in iter_slots(facts, path, "/facts"):
                if path == "expands" or path == "modern_day.lead":
                    continue  # checked in facts_media
                v = cont[key]
                if v is None:
                    continue
                self.ref_value(v, ptr, "media" if path == "first_appearance" else None)

    def facts_character(self, f):
        b, d = f.get("born"), f.get("died")
        if b is not None:
            self.date(b, "/facts/born")
        if d is not None:
            self.date(d, "/facts/died", allow_keys=("place", "cause", "killer"))
            if isinstance(d, dict):
                if "cause" in d and not isinstance(d["cause"], str):
                    self.err("/facts/died/cause", '"cause" must be a string')
        tb, td = date_tuple(b), date_tuple(d)
        if tb and td and td < tb:
            self.err("/facts/died", f"died ({td[0]}) is before born ({tb[0]})")
        if "species" in f:
            self.enum(f["species"], SPECIES, "/facts/species")
        if "historical" in f and not isinstance(f["historical"], bool):
            self.err("/facts/historical", '"historical" must be true or false')
        for k in ("occupations",):
            if k in f:
                self.str_list(f[k], f"/facts/{k}", k)
        if "affiliations" in f:
            if not isinstance(f["affiliations"], list):
                self.err("/facts/affiliations", '"affiliations" must be a list of {"group", "role"?, "from"?, "to"?}')
            else:
                for i, a in enumerate(f["affiliations"]):
                    if not isinstance(a, dict) or not isinstance(a.get("group"), str):
                        self.err(f"/facts/affiliations/{i}", 'affiliation must be {"group", "role"?, "from"?, "to"?}')
                        continue
                    self.span_years(a, "from", "to", f"/facts/affiliations/{i}")
        for k in ("gender", "nationality", "voice", "first_appearance"):
            if k in f and not isinstance(f[k], str):
                self.err(f"/facts/{k}", f'"{k}" must be a string')

    def span_years(self, o, a, b, p):
        ya, yb = o.get(a), o.get(b)
        for k, v in ((a, ya), (b, yb)):
            if v is not None:
                if date_year(v) is None:
                    self.err(f"{p}/{k}", f'"{k}" must be a year (integer)')
                else:
                    self.year_ok(date_year(v), f"{p}/{k}")
        if date_year(ya) is not None and date_year(yb) is not None and date_year(ya) > date_year(yb):
            self.err(f"{p}/{b}", f'"{b}" ({date_year(yb)}) is before "{a}" ({date_year(ya)})')

    def facts_location(self, f):
        if "real_world" in f and not isinstance(f["real_world"], bool):
            self.err("/facts/real_world", '"real_world" must be true or false')
        c = f.get("coordinates")
        if c is not None:
            if not (isinstance(c, dict) and all(isinstance(c.get(k), (int, float)) and not isinstance(c.get(k), bool) for k in ("lat", "lon"))):
                self.err("/facts/coordinates", 'coordinates must be {"lat": number, "lon": number}')
            else:
                if not -90 <= c["lat"] <= 90:
                    self.err("/facts/coordinates/lat", f"latitude {c['lat']} is outside -90 to 90")
                if not -180 <= c["lon"] <= 180:
                    self.err("/facts/coordinates/lon", f"longitude {c['lon']} is outside -180 to 180")

    def facts_faction(self, f):
        for k in ("founded", "dissolved"):
            if k in f:
                self.date(f[k], f"/facts/{k}", allow_int=True)
        if "founded" in f and "dissolved" in f and date_tuple(f["dissolved"] if isinstance(f["dissolved"], dict) else {"year": f["dissolved"]}) and date_tuple(f["founded"] if isinstance(f["founded"], dict) else {"year": f["founded"]}):
            a = date_tuple(f["founded"] if isinstance(f["founded"], dict) else {"year": f["founded"]})
            b = date_tuple(f["dissolved"] if isinstance(f["dissolved"], dict) else {"year": f["dissolved"]})
            if b < a:
                self.err("/facts/dissolved", f"dissolved ({b[0]}) is before founded ({a[0]})")
        if "leaders" in f:
            if not isinstance(f["leaders"], list):
                self.err("/facts/leaders", '"leaders" must be a list of {"who", "from"?, "to"?}')
            else:
                for i, a in enumerate(f["leaders"]):
                    if not isinstance(a, dict) or not isinstance(a.get("who"), str):
                        self.err(f"/facts/leaders/{i}", 'leader must be {"who", "from"?, "to"?}')
                        continue
                    self.span_years(a, "from", "to", f"/facts/leaders/{i}")

    def facts_artifact(self, f):
        if "powers" in f:
            self.str_list(f["powers"], "/facts/powers", "powers")

    def facts_event(self, f):
        for k in ("start", "end"):
            if k in f:
                self.date(f[k], f"/facts/{k}")
        a, b = date_tuple(f.get("start")), date_tuple(f.get("end"))
        if a and b and b < a:
            self.err("/facts/end", f"end ({b[0]}) is before start ({a[0]})")

    def facts_media(self, f, ):
        if "released" in f:
            self.date(f["released"], "/facts/released")
        if "series_role" in f:
            self.enum(f["series_role"], SERIES_ROLES, "/facts/series_role")
        for k in ("platforms", "protagonists", "antagonists"):
            if k in f:
                self.str_list(f[k], f"/facts/{k}", k)
        s = f.get("setting")
        if s is not None:
            if not isinstance(s, dict):
                self.err("/facts/setting", 'setting must be {"start", "end", "places"}')
            else:
                for k in ("start", "end"):
                    if k in s:
                        self.date(s[k], f"/facts/setting/{k}", allow_int=True, label_required=False)
                a, b = date_year(s.get("start")), date_year(s.get("end"))
                if a is not None and b is not None and b < a:
                    self.err("/facts/setting/end", f"setting end ({b}) is before start ({a})")
                if "places" in s:
                    self.str_list(s["places"], "/facts/setting/places", "places")
        # expands
        if "expands" in f:
            r = self.ref(f["expands"], "/facts/expands", "media")
            if r is not None and self.doc_id is not None and r.id == self.doc_id:
                self.err("/facts/expands", "a release cannot expand itself")
            if f.get("series_role") not in (None, "expansion") and f.get("kind") not in ("dlc",):
                pass
        # modern_day
        md = f.get("modern_day")
        if md is not None:
            p = "/facts/modern_day"
            if not isinstance(md, dict):
                self.err(p, 'modern_day must be {"extent", "playable", "lead"?, "note"}')
            else:
                for k in md:
                    if k not in ("extent", "playable", "lead", "note"):
                        self.warn(f"{p}/{k}", f'unknown modern_day field "{k}"')
                if "extent" not in md:
                    self.err(f"{p}/extent", f'missing "extent"; one of: {", ".join(MODERN_EXTENTS)}')
                else:
                    self.enum(md["extent"], MODERN_EXTENTS, f"{p}/extent")
                if not isinstance(md.get("playable"), bool):
                    self.err(f"{p}/playable", '"playable" must be true or false')
                elif md.get("extent") == "none" and md["playable"]:
                    self.err(f"{p}/playable", 'extent "none" cannot be playable')
                self.need_str(md, "note", p)
                if "lead" in md:
                    self.ref(md["lead"], f"{p}/lead")
        # play
        pl = f.get("play")
        if pl is not None:
            p = "/facts/play"
            if not isinstance(pl, dict):
                self.err(p, 'play must be {"style", "structure"?, "hours"?, "standalone", "known_for"?}')
            else:
                for k in pl:
                    if k not in ("style", "structure", "hours", "standalone", "known_for"):
                        self.warn(f"{p}/{k}", f'unknown play field "{k}"')
                if "style" not in pl:
                    self.err(f"{p}/style", f'missing "style"; one of: {", ".join(PLAY_STYLES)}')
                else:
                    self.enum(pl["style"], PLAY_STYLES, f"{p}/style")
                if "structure" in pl and not isinstance(pl["structure"], str):
                    self.err(f"{p}/structure", '"structure" must be a string')
                self.need_str(pl, "standalone", p)
                h = pl.get("hours")
                if h is not None:
                    if not isinstance(h, dict):
                        self.err(f"{p}/hours", 'hours must be {"story": number, "everything": number}')
                    else:
                        for k in ("story", "everything"):
                            v = h.get(k)
                            if k not in h:
                                self.err(f"{p}/hours/{k}", f'hours is missing "{k}"')
                            elif isinstance(v, bool) or not isinstance(v, (int, float)) or v <= 0:
                                self.err(f"{p}/hours/{k}", f'"{k}" must be a positive number, got {json.dumps(v)}')
                        if all(isinstance(h.get(k), (int, float)) and not isinstance(h.get(k), bool) for k in ("story", "everything")) and h["everything"] < h["story"]:
                            self.warn(f"{p}/hours", f'"everything" ({h["everything"]}) is less than "story" ({h["story"]})')
                kf = pl.get("known_for")
                if kf is not None:
                    items = self.str_list(kf, f"{p}/known_for", "known_for")
                    if isinstance(kf, list) and len(kf) > 5:
                        self.err(f"{p}/known_for", f"known_for has {len(kf)} items; at most 5")
                    for i, x in enumerate(items):
                        if len(x) > 60:
                            self.warn(f"{p}/known_for", f"item {i} is {len(x)} characters; keep these to a short phrase")
        # reception
        rc = f.get("reception")
        if rc is not None:
            p = "/facts/reception"
            if not isinstance(rc, dict):
                self.err(p, "reception must be an object")
            else:
                sc = rc.get("scores")
                if sc is None:
                    self.err(f"{p}/scores", 'missing "scores": [{"source", "platform"?, "score"}]')
                elif not isinstance(sc, list):
                    self.err(f"{p}/scores", '"scores" must be a list')
                else:
                    for i, s in enumerate(sc):
                        if not isinstance(s, dict) or not isinstance(s.get("source"), str) or "score" not in s:
                            self.err(f"{p}/scores/{i}", 'score must be {"source", "platform"?, "score"}')
                for k in ("critics", "players", "standing"):
                    self.need_str(rc, k, p)
        elif f.get("kind") in ("game", "dlc") and self.doc_id:
            self.warn("/facts/reception", "game entry has no reception (scores, critics, players, standing)")
        ln = f.get("lore_notes")
        if ln is not None:
            if not isinstance(ln, list):
                self.err("/facts/lore_notes", '"lore_notes" must be a list')
            else:
                for i, n in enumerate(ln):
                    p = f"/facts/lore_notes/{i}"
                    if not isinstance(n, dict):
                        self.err(p, 'lore note must be {"kind", "text"}')
                        continue
                    if "kind" not in n:
                        self.err(f"{p}/kind", f'missing "kind"; one of: {", ".join(LORE_NOTE_KINDS)}')
                    else:
                        self.enum(n["kind"], LORE_NOTE_KINDS, f"{p}/kind")
                    self.need_str(n, "text", p)
                    if "certainty" in n:
                        self.enum(n["certainty"], CERTAINTY, f"{p}/certainty")
        elif f.get("kind") in ("game", "dlc") and self.doc_id:
            self.warn("/facts/lore_notes", "game entry has no lore_notes (introduced, departure, retcon, contradiction, canon-status)")

    def facts_theory(self, f):
        self.need_str(f, "claim", "/facts")
        if "status" not in f:
            self.err("/facts/status", f'missing "status"; one of: {", ".join(THEORY_STATUS)}')
        else:
            self.enum(f["status"], THEORY_STATUS, "/facts/status")
        if "popularity" not in f:
            self.err("/facts/popularity", f'missing "popularity"; one of: {", ".join(THEORY_POPULARITY)}')
        else:
            self.enum(f["popularity"], THEORY_POPULARITY, "/facts/popularity")

    def facts_thread(self, f):
        self.need_str(f, "premise", "/facts")
        sp = f.get("span")
        if sp is None:
            self.err("/facts/span", 'missing "span": {"start", "end"}')
        elif not isinstance(sp, dict):
            self.err("/facts/span", 'span must be {"start", "end"}')
        else:
            for k in ("start", "end"):
                if k in sp:
                    self.date(sp[k], f"/facts/span/{k}", allow_int=True, label_required=False)
            a, b = date_year(sp.get("start")), date_year(sp.get("end"))
            if a is not None and b is not None and b < a:
                self.err("/facts/span/end", f"span end ({b}) is before start ({a})")

    # ---- length
    def length_range(self, doc, etype):
        tier, facts = doc.get("tier"), doc.get("facts") or {}
        if etype == "character":
            return LENGTHS["character"].get(tier), f"character tier {tier}"
        if etype == "location":
            k = facts.get("kind") if isinstance(facts, dict) else None
            if tier == "S" or (tier == "A" and k not in LANDMARK_KINDS):
                return (500, 900), "major location"
            if tier in ("A", "B"):
                return (200, 450), "landmark location"
            return (60, 150), "minor location"
        if etype in ("faction", "artifact"):
            return ((500, 1200), f"major {etype}") if tier in ("S", "A") else ((0, 1200), f"{etype}")
        return LENGTHS.get(etype), etype

    def length(self, doc, etype):
        if self.ctx.no_length:
            return
        rng, label = self.length_range(doc, etype)
        if not rng:
            return
        total = sum(count_words(s["body"]) for s in (doc.get("sections") or []) if isinstance(s, dict) and isinstance(s.get("body"), str))
        lo, hi = rng
        if total > hi:
            self.warn("/sections", f"{total} words of section prose; {label} is {lo} to {hi}. Cut it down (shorter than the source, never padded).")
        elif total < lo:
            self.warn("/sections", f"{total} words of section prose; {label} is {lo} to {hi}. Fine if the sources are short; otherwise add what they give.")

    # ---- entity
    def entity(self, doc):
        etype = doc.get("type")
        self.etype = etype
        eid = doc.get("id")
        self.doc_id = eid if isinstance(eid, str) else None
        for k in doc:
            if k not in ENTITY_KEYS:
                self.warn(f"/{k}", f'unknown top-level field "{k}"')
        if not isinstance(etype, str) or etype not in ENTITY_TYPES:
            self.err("/type", f'type {json.dumps(etype)} is not one of: {", ".join(ENTITY_TYPES)}')
            return
        # location
        if self.path.parent.name != etype:
            self.err("/type", f'file is in folder "{self.path.parent.name}" but type is "{etype}"; it belongs in data/entities/{etype}/')
        if not isinstance(eid, str) or not eid:
            self.err("/id", 'missing or empty "id"')
        else:
            if self.path.stem != eid:
                self.err("/id", f'id "{eid}" does not match the file name "{self.path.stem}.json"')
            if etype in ("theory", "thread"):
                if not eid.startswith(etype + "-"):
                    self.err("/id", f'a {etype} id must start with "{etype}-"')
            if not ID_RE.match(eid) and not (eid in self.R.reg.entries):
                self.err("/id", f'id "{eid}" must be lower case letters, digits, "-", "_" or "."')
            if etype not in ("theory", "thread") and self.ctx.has_registry:
                e = self.R.reg.entries.get(eid)
                if e is None:
                    self.warn("/id", f'id "{eid}" is not in the registry; use the wiki page slug from research/registry.jsonl')
                elif e.get("type") in ENTITY_TYPES and e["type"] != etype:
                    self.warn("/type", f'registry lists "{eid}" as {e["type"]}, but this file says {etype}')
        name = self.need_str(doc, "name", "")
        wt = doc.get("wiki_title")
        if etype in ("theory", "thread"):
            if "wiki_title" in doc:
                self.err("/wiki_title", f"{etype} entities have no wiki page; remove wiki_title")
        else:
            if self.need_str(doc, "wiki_title", "") is None and "wiki_title" in doc:
                pass
        self.own_names = {norm(x) for x in (name, wt if isinstance(wt, str) else None) if isinstance(x, str)}
        if "aliases" in doc:
            al = self.str_list(doc["aliases"], "/aliases", "aliases")
            if name and any(norm(a) == norm(name) for a in al):
                self.warn("/aliases", "aliases repeat the name; list only other names")
        tag = self.need_str(doc, "tagline", "")
        if tag:
            if len(tag) >= 110:
                self.err("/tagline", f"tagline is {len(tag)} characters; it must be under 110")
            if tag.rstrip().endswith("."):
                self.err("/tagline", "tagline must not end with a period")
            if "||" in tag:
                self.err("/tagline", "spoiler markup is not allowed in tagline (it must be safe in gated mode)")
        summ = self.need_str(doc, "summary", "")
        if summ:
            if "||" in summ:
                self.err("/summary", "spoiler markup is not allowed in summary (it must be safe in gated mode); describe who or what the subject is, not how the story ends")
            n = len(sentences(strip_markup_safe(summ)))
            if n < 2 or n > 4:
                self.warn("/summary", f"summary has {n} sentence{'s' if n != 1 else ''}; the spec asks for two to four")
        if "canon" not in doc:
            self.err("/canon", f'missing "canon"; one of: {", ".join(CANON)}')
        else:
            self.enum(doc["canon"], CANON, "/canon")
        if "tier" not in doc:
            self.err("/tier", f'missing "tier"; one of: {", ".join(TIERS)}')
        else:
            self.enum(doc["tier"], TIERS, "/tier", "tier")
        if "wave" in doc and not is_int(doc["wave"]):
            self.err("/wave", '"wave" must be an integer')
        era = doc.get("era")
        if era is not None:
            if not isinstance(era, dict):
                self.err("/era", 'era must be {"start", "end", "label"}')
            else:
                for k in era:
                    if k not in ("start", "end", "label"):
                        self.warn(f"/era/{k}", f'unknown era field "{k}"')
                for k in ("start", "end"):
                    if k in era:
                        self.year_ok(era[k], f"/era/{k}")
                if is_int(era.get("start")) and is_int(era.get("end")) and era["start"] > era["end"]:
                    self.err("/era", f"era start ({era['start']}) is after end ({era['end']})")
                if "label" in era and not isinstance(era["label"], str):
                    self.err("/era/label", '"label" must be a string')
        self.facts(doc, etype)
        self.sections(doc)
        self.moments(doc)
        self.relations(doc, self.doc_id, etype)
        self.appearances(doc, etype)
        self.trivia(doc)
        self.sources(doc)
        self.prose_fields(doc, "entity", self.doc_id)
        if etype == "theory":
            heads = [s.get("heading") for s in doc.get("sections") or [] if isinstance(s, dict)]
            if heads != THEORY_SECTIONS:
                self.err("/sections", f'theory sections must be exactly, in order: {", ".join(THEORY_SECTIONS)}; found: {", ".join(str(h) for h in heads) or "none"}')
        if etype == "thread":
            secs = doc.get("sections") or []
            if len(secs) != 1 or not (isinstance(secs[0], dict) and secs[0].get("heading") == "Overview"):
                self.warn("/sections", 'a thread has one short section headed "Overview"')
            if not doc.get("moments"):
                self.warn("/moments", "a thread's substance is its moments, in story order; this one has none")
        self.length(doc, etype)

    # ---- tour chapter
    def chapter(self, doc):
        cid = doc.get("id")
        self.doc_id = cid if isinstance(cid, str) else None
        for k in doc:
            if k not in CHAPTER_KEYS:
                self.warn(f"/{k}", f'unknown top-level field "{k}"')
        if self.path.parent.name != "tour":
            self.err("/id", f'tour chapters belong in data/tour/, not "{self.path.parent.name}"')
        if not isinstance(cid, str) or not cid:
            self.err("/id", 'missing or empty "id"')
        else:
            if not cid.startswith("tour-"):
                self.err("/id", 'chapter id must start with "tour-"')
            if self.path.stem != cid:
                self.err("/id", f'id "{cid}" does not match the file name "{self.path.stem}.json"')
        title = self.need_str(doc, "title", "")
        self.own_names = {norm(title)} if title else set()
        # An Isu-era chapter draws on many releases, so it may leave out "media"; then every spoiler names its release.
        no_media = doc.get("kind") == "isu" and "media" not in doc
        media = None if no_media else self.need_str(doc, "media", "")
        mres = self.ref(media, "/media", "media") if media else None
        if "kind" not in doc:
            self.err("/kind", f'missing "kind"; one of: {", ".join(CHAPTER_KINDS)}')
        else:
            self.enum(doc["kind"], CHAPTER_KINDS, "/kind", "chapter kind")
        self.need_str(doc, "period_label", "")
        yr = doc.get("years")
        if not isinstance(yr, dict):
            self.err("/years", 'missing "years": {"start", "end"}')
        else:
            for k in ("start", "end"):
                if k not in yr:
                    self.err(f"/years/{k}", f'years is missing "{k}"')
                else:
                    self.year_ok(yr[k], f"/years/{k}")
            if is_int(yr.get("start")) and is_int(yr.get("end")) and yr["start"] > yr["end"]:
                self.err("/years", f"years start ({yr['start']}) is after end ({yr['end']})")
        rel = doc.get("released")
        if rel is None and no_media:
            pass  # no single release to date it by
        elif not isinstance(rel, str):
            self.err("/released", 'missing "released" as an ISO date, e.g. "2009-11-17"')
        else:
            try:
                datetime.date.fromisoformat(rel)
                if not re.match(r"^\d{4}-\d{2}-\d{2}$", rel):
                    raise ValueError
            except ValueError:
                self.err("/released", f'"{rel}" is not a valid ISO date (YYYY-MM-DD)')
        if "protagonists" in doc:
            for i, x in enumerate(self.str_list(doc["protagonists"], "/protagonists", "protagonists")):
                self.ref(x, f"/protagonists/{i}")
        syn = self.need_str(doc, "synopsis", "")
        if syn and "||" in syn:
            self.err("/synopsis", "spoiler markup is not allowed in synopsis (spoiler-safe pitch)")
        if "threads" in doc:
            for i, x in enumerate(self.str_list(doc["threads"], "/threads", "threads")):
                self.ref(x, f"/threads/{i}")
        secs = doc.get("sections")
        if not isinstance(secs, list) or not secs:
            self.err("/sections", "a chapter needs at least one section")
            secs = []
        total = 0
        for i, s in enumerate(secs):
            p = f"/sections/{i}"
            if not isinstance(s, dict):
                self.err(p, "section must be an object")
                continue
            for k in s:
                if k not in ("title", "date_label", "year", "places", "featured", "brief", "body"):
                    self.warn(f"{p}/{k}", f'unknown chapter section field "{k}"')
            for k in ("title", "date_label", "brief", "body"):
                self.need_str(s, k, p)
            if "year" not in s:
                self.err(f"{p}/year", 'missing "year"')
            else:
                self.year_ok(s["year"], f"{p}/year")
            for k in ("places", "featured"):
                if k in s:
                    for j, x in enumerate(self.str_list(s[k], f"{p}/{k}", k)):
                        self.ref(x, f"{p}/{k}/{j}")
            if isinstance(s.get("body"), str):
                w = count_words(s["body"])
                total += w
                if not self.ctx.no_length and (w < 250 or w > 600):
                    self.warn(f"{p}/body", f"{w} words; a chapter section body is 250 to 600")
        self.sources(doc)
        self.prose_fields(doc, "tour", self.doc_id)
        if no_media:
            for ptr, text, role in iter_prose(doc, "tour"):
                if role != "prose" or "||" not in text or text.count("||") % 2:
                    continue
                for m in SPOILER_RE.finditer(text):
                    if not m.group(1).startswith("@"):
                        self.err(ptr, f'spoiler "||{m.group(1)[:40]}||" has no release: this chapter has no "media", so every spoiler must start with @Title: (for example ||@Assassin\'s Creed II: ...||)')
        if not self.ctx.no_length and total:
            role = self.ctx.media_series_role(mres) if mres else None
            if role == "mainline":
                lo, hi, lab = 3000, 5500, "mainline game chapter"
            elif role in ("expansion", "spin-off", "transmedia"):
                lo, hi, lab = 600, 2500, "expansion or side-story chapter"
            else:
                lo, hi, lab = 600, 5500, "chapter (media series_role unknown)"
            if total > hi:
                self.warn("/sections", f"{total} words in section bodies; {lab} is {lo} to {hi}")
            elif total < lo:
                self.warn("/sections", f"{total} words in section bodies; {lab} is {lo} to {hi}")

    # ---- stored images: data/assets/<entity-id>.json
    ASSET_KEYS = ("path", "title", "author", "license", "license_url", "source_url", "width", "height", "caption")
    IMAGE_EXT = (".png", ".jpg", ".jpeg", ".webp", ".gif", ".svg")

    def asset_file(self, doc):
        stem = self.path.stem
        if not isinstance(doc, list) or not doc:
            self.err("/", 'an asset file is a non-empty list of {"path", "title", "author", "license", "license_url", "source_url", "width", "height", "caption"}')
            return
        if self.ctx.has_registry and not self.R.exists(stem):
            self.warn("/", f'no entity "{stem}" in the registry or in data/entities (the file name is the entity id); the builder will skip this file')
        seen = set()
        for i, a in enumerate(doc):
            p = f"/{i}"
            if not isinstance(a, dict):
                self.err(p, 'image must be {"path", "title", "author", "license", "license_url", "source_url", "width", "height", "caption"}')
                continue
            for k in a:
                if k not in self.ASSET_KEYS:
                    self.warn(f"{p}/{k}", f'unknown image field "{k}"')
            path = self.need_str(a, "path", p)
            if path:
                if path.startswith(("/", "\\")) or re.match(r"^[A-Za-z]:", path) or "\\" in path or ".." in path.split("/") or re.match(r"^[a-z]+://", path):
                    self.err(f"{p}/path", f'path "{path}" must be relative to the media folder: no drive, no leading slash, no "..", forward slashes only')
                elif not path.lower().endswith(self.IMAGE_EXT):
                    self.warn(f"{p}/path", f'path "{path}" does not end in an image extension ({", ".join(self.IMAGE_EXT)})')
                if path in seen:
                    self.err(f"{p}/path", f'path "{path}" is listed twice')
                seen.add(path)
            for k in ("author", "license"):
                self.need_str(a, k, p)
            src = self.need_str(a, "source_url", p)
            if src and not re.match(r"^https?://", src):
                self.err(f"{p}/source_url", f'source_url "{src[:50]}" must start with http:// or https://')
            lu = a.get("license_url")
            if lu is None:
                self.warn(f"{p}/license_url", 'missing "license_url"')
            elif not isinstance(lu, str) or not re.match(r"^https?://", lu):
                self.err(f"{p}/license_url", 'license_url must be an http:// or https:// address')
            for k in ("title", "caption"):
                if k in a and not (isinstance(a[k], str) and a[k].strip()):
                    self.err(f"{p}/{k}", f'"{k}" must be a non-empty string')
                elif k not in a:
                    self.warn(f"{p}/{k}", f'missing "{k}"')
            for k in ("width", "height"):
                if k not in a:
                    self.warn(f"{p}/{k}", f'missing "{k}"')
                elif not is_int(a[k]) or a[k] <= 0:
                    self.err(f"{p}/{k}", f'"{k}" must be a positive integer (pixels), got {json.dumps(a[k])}')

    def lint_ok(self, doc):
        lo = doc.get("lint_ok")
        if lo is None:
            return
        if not isinstance(lo, list):
            self.err("/lint_ok", '"lint_ok" must be a list of "rule-id: reason" strings')
            return
        for i, x in enumerate(lo):
            if not isinstance(x, str) or ":" not in x or not x.split(":", 1)[1].strip():
                self.err(f"/lint_ok/{i}", 'must look like "R2: reason it is fine here"')

    def run(self, doc, text):
        if canonical_json(doc).replace("\r\n", "\n") != text.replace("\r\n", "\n").rstrip("\n") + "\n":
            self.warn("/", "file is not formatted as UTF-8 JSON with two-space indent and unescaped non-ASCII; run validate.py --format on it")
        if self.path.parent.name == "assets":
            self.asset_file(doc)
            return
        if not isinstance(doc, dict):
            self.err("/", "top level must be a JSON object")
            return
        kind = file_kind(self.path, doc)
        if kind == "entity":
            self.entity(doc)
        elif kind == "tour":
            self.chapter(doc)
        else:
            self.err("/type", 'cannot tell what this file is: entities need "type", tour chapters live in data/tour/ with an id starting "tour-"')
        self.lint_ok(doc)


def strip_markup_safe(t):
    from lorelib import strip_markup
    return strip_markup(t)


def validate_file(path: Path, ctx: Ctx):
    """Return (findings, doc)."""
    doc, text, e = read_json(path)
    v = Validator(path, ctx)
    if e:
        v.err("/", e)
        return v.f, None
    v.run(doc, text)
    return v.f, doc


def build_ctx(registry_path, data_root, extra_files=(), no_length=False, read_all_names=False) -> Ctx:
    reg = Registry()
    rp = Path(registry_path) if registry_path else None
    if rp and rp.exists():
        reg = Registry.load(rp, slim=True)
    authored = scan_authored(Path(data_root), read_all_names=read_all_names or not len(reg))
    for f in extra_files:
        doc, _, err = read_json(f)
        if err or not isinstance(doc, dict):
            continue
        kind = file_kind(f, doc)
        if kind == "entity" and isinstance(doc.get("id"), str):
            authored.setdefault(doc["id"], Authored(doc["id"], str(doc.get("type")), doc.get("name"), doc.get("wiki_title"), f))
        elif kind == "tour" and isinstance(doc.get("id"), str):
            authored.setdefault(doc["id"], Authored(doc["id"], "tour", doc.get("title"), None, f))
    return Ctx(Resolver(reg, authored), Path(data_root), no_length)


def main(argv=None) -> int:
    setup_stdout()
    ap = argparse.ArgumentParser(description="Validate lore files against docs/content-spec.md.")
    ap.add_argument("paths", nargs="*", help="files or folders")
    ap.add_argument("--all", action="store_true", help="validate everything under the data folder")
    ap.add_argument("--data", default=str(DEFAULT_DATA), help="data folder (default: <project>/data)")
    ap.add_argument("--registry", default=str(DEFAULT_REGISTRY), help="registry.jsonl (default: research/registry.jsonl)")
    ap.add_argument("--quiet", action="store_true", help="show errors only")
    ap.add_argument("--json", action="store_true", help="emit findings as JSON")
    ap.add_argument("--no-length", action="store_true", help="skip word-count warnings")
    ap.add_argument("--format", action="store_true", help="rewrite the given files in canonical two-space JSON, then validate")
    a = ap.parse_args(argv)
    targets = list(a.paths)
    if a.all:
        targets.append(a.data)
    if not targets:
        ap.error("give files or folders, or --all")
    files = collect_json_files(targets)
    if not files:
        print("no .json files found", file=sys.stderr)
        return 1
    if a.format:
        for f in files:
            doc, text, e = read_json(f)
            if not e:
                f.write_text(canonical_json(doc), encoding="utf-8", newline="\n")
    ctx = build_ctx(a.registry, a.data, files, a.no_length)
    all_f: list[Finding] = []
    seen_ids: dict[str, str] = {}
    per_file = []
    for f in files:
        fs, doc = validate_file(f, ctx)
        if isinstance(doc, dict) and isinstance(doc.get("id"), str):
            prev = seen_ids.get(doc["id"])
            if prev:
                fs.append(Finding("ERROR", display_path(f), "/id", f'duplicate id "{doc["id"]}" also used by {prev}'))
            else:
                seen_ids[doc["id"]] = display_path(f)
        per_file.append((f, fs))
        all_f.extend(fs)
    ne = sum(1 for x in all_f if x.level == "ERROR")
    nw = len(all_f) - ne
    if a.json:
        print(json.dumps({"files": len(files), "errors": ne, "warnings": nw,
                          "findings": [x.as_dict() for x in all_f if not (a.quiet and x.level != "ERROR")]},
                         indent=2, ensure_ascii=False))
    else:
        for f, fs in per_file:
            for x in fs:
                if a.quiet and x.level != "ERROR":
                    continue
                print(x.line())
            e = sum(1 for x in fs if x.level == "ERROR")
            w = len(fs) - e
            if not (a.quiet and e == 0):
                print(f"{display_path(f)}: {e} error{'s' if e != 1 else ''}, {w} warning{'s' if w != 1 else ''}")
        if len(files) > 1:
            print(f"TOTAL {len(files)} files: {ne} errors, {nw} warnings")
    return 1 if ne else 0


if __name__ == "__main__":
    sys.exit(main())
