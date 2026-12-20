"""Registry loading and reference resolution.

Resolution order for a reference string:
  (a) 'id:<x>'                      entity id x (authored or registry)
  (b) exact authored-entity id
  (c) exact registry title (or authored name / wiki_title)
  (d) exact registry redirect title
  (e) normalised title/redirect match (case, underscores, whitespace, apostrophes, diacritics);
      several hits -> most inlinks wins
"""
from __future__ import annotations

import difflib
import json
import os
import pickle
from pathlib import Path
from typing import NamedTuple

from lorelib import TOOLS_DIR, Authored, load_type_overrides, norm

SLIM_KEYS = ("id", "title", "type", "subtype", "inlinks", "redirects")


class Resolution(NamedTuple):
    id: str
    name: str
    type: str | None
    via: str  # id-ref | authored-id | title | redirect | normalized


class Registry:
    def __init__(self, entries: dict[str, dict] | None = None, overrides: dict | None = None):
        self.entries: dict[str, dict] = entries or {}
        self.by_title: dict[str, str] = {}
        self.by_redirect: dict[str, str] = {}
        for eid, e in self.entries.items():
            self.by_title.setdefault(e.get("title", ""), eid)
        for eid, e in self.entries.items():
            for r in e.get("redirects") or []:
                self.by_redirect.setdefault(r, eid)
        self.load_errors = 0
        # forced types (tools/content/type_overrides.json): page title -> entity type
        for title, typ in (load_type_overrides() if overrides is None else overrides).items():
            eid = self.by_title.get(title)
            if eid is not None:
                self.entries[eid]["type"] = typ

    def __len__(self):
        return len(self.entries)

    @classmethod
    def load(cls, path, slim: bool = False, overrides: dict | None = None) -> "Registry":
        """Load the registry. slim=True keeps only the fields needed to resolve references and caches
        the result next to these tools, keyed on the registry's mtime and size."""
        path = Path(path)
        st = path.stat()
        cache = TOOLS_DIR / ".cache" / "registry-slim.pickle"
        if slim:
            try:
                with open(cache, "rb") as fh:
                    key, entries = pickle.load(fh)
                if key == (str(path.resolve()), st.st_mtime_ns, st.st_size):
                    return cls(entries, overrides)
            except Exception:
                pass
        entries: dict[str, dict] = {}
        errors = 0
        with open(path, "r", encoding="utf-8") as fh:
            for line in fh:
                line = line.strip()
                if not line:
                    continue
                try:
                    o = json.loads(line)
                except json.JSONDecodeError:
                    errors += 1
                    continue
                if not isinstance(o, dict) or not o.get("id"):
                    errors += 1
                    continue
                if slim:
                    o = {k: o.get(k) for k in SLIM_KEYS}
                entries[o["id"]] = o
        if slim:
            try:
                cache.parent.mkdir(exist_ok=True)
                tmp = cache.with_suffix(f".{os.getpid()}.tmp")
                with open(tmp, "wb") as fh:
                    pickle.dump(((str(path.resolve()), st.st_mtime_ns, st.st_size), entries), fh, protocol=4)
                os.replace(tmp, cache)
            except Exception:
                pass
        reg = cls(entries, overrides)
        reg.load_errors = errors
        return reg


class Resolver:
    def __init__(self, registry: Registry | None = None, authored: dict[str, Authored] | None = None):
        self.reg = registry or Registry()
        self.authored = authored or {}
        self._memo: dict[str, Resolution | None] = {}
        self._norm: dict[str, list[str]] | None = None
        self._norm_keys: list[str] | None = None
        self._authored_titles: dict[str, str] = {}
        for a in self.authored.values():
            for t in (a.name, a.wiki_title):
                if t:
                    self._authored_titles.setdefault(t, a.id)

    # -- helpers
    def _res(self, eid: str, via: str) -> Resolution:
        e = self.reg.entries.get(eid)
        a = self.authored.get(eid)
        name = (a.name if a and a.name else None) or (e.get("title") if e else None) or eid
        typ = (e.get("type") if e else None) or (a.type if a else None)
        return Resolution(eid, name, typ, via)

    def exists(self, eid: str) -> bool:
        return eid in self.authored or eid in self.reg.entries

    def _build_norm(self):
        d: dict[str, list[str]] = {}
        for eid, e in self.reg.entries.items():
            for t in [e.get("title") or ""] + list(e.get("redirects") or []):
                if t:
                    d.setdefault(norm(t), []).append(eid)
        for t, eid in self._authored_titles.items():
            d.setdefault(norm(t), []).append(eid)
        self._norm = d
        self._norm_keys = list(d.keys())

    # -- public
    def resolve(self, ref) -> Resolution | None:
        if not isinstance(ref, str):
            return None
        ref = ref.strip()
        if not ref:
            return None
        if ref in self._memo:
            return self._memo[ref]
        r = self._resolve(ref)
        self._memo[ref] = r
        return r

    def _resolve(self, ref: str) -> Resolution | None:
        if ref.startswith("id:"):
            x = ref[3:].strip()
            return self._res(x, "id-ref") if self.exists(x) else None
        if ref in self.authored:
            return self._res(ref, "authored-id")
        if ref in self.reg.by_title:
            return self._res(self.reg.by_title[ref], "title")
        if ref in self._authored_titles:
            return self._res(self._authored_titles[ref], "title")
        if ref in self.reg.by_redirect:
            return self._res(self.reg.by_redirect[ref], "redirect")
        if self._norm is None:
            self._build_norm()
        hits = self._norm.get(norm(ref))
        if hits:
            best = max(dict.fromkeys(hits), key=lambda i: (self.reg.entries.get(i, {}).get("inlinks") or 0))
            return self._res(best, "normalized")
        return None

    def type_of(self, ref) -> str | None:
        r = self.resolve(ref)
        return r.type if r else None

    def is_media(self, ref: str) -> bool:
        r = self.resolve(ref)
        return bool(r and r.type == "media")

    def near(self, ref: str, n: int = 3) -> list[str]:
        """Up to n close titles for an unresolved reference."""
        if ref.startswith("id:"):
            ids = [i for i in list(self.authored) + list(self.reg.entries) if i]
            m = difflib.get_close_matches(ref[3:].strip(), ids, n=n, cutoff=0.7)
            return [f"id:{x}" for x in m]
        if self._norm is None:
            self._build_norm()
        q = norm(ref)
        if not q:
            return []
        lq = len(q)
        cands = [k for k in self._norm_keys if abs(len(k) - lq) <= max(5, lq * 0.4)]
        scored = []
        sm = difflib.SequenceMatcher(autojunk=False)
        sm.set_seq2(q)
        for k in cands:
            sm.set_seq1(k)
            if sm.real_quick_ratio() < 0.7 or sm.quick_ratio() < 0.7:
                continue
            r = sm.ratio()
            if r >= 0.72:
                scored.append((r, k))
        toks = q.split()
        if len(toks) >= 2:
            for k in self._norm_keys:
                if k.startswith(q) or (all(t in k for t in toks) and len(k) < lq * 2 + 12):
                    scored.append((0.9, k))
        out, seen = [], set()
        for r, k in sorted(scored, key=lambda x: (-x[0], x[1])):
            ids = self._norm[k]
            best = max(ids, key=lambda i: (self.reg.entries.get(i, {}).get("inlinks") or 0))
            if best in seen:
                continue
            seen.add(best)
            e = self.reg.entries.get(best)
            out.append((e.get("title") if e else None) or (self.authored[best].name if best in self.authored and self.authored[best].name else best))
            if len(out) >= n:
                break
        return out
