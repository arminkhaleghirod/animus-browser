"""Build the Animus Browser lore database from data/**/*.json and research/registry.jsonl.

  python tools/content/build_db.py [--data data] [--registry research/registry.jsonl]
         [--schema tools/content/schema.sql] [--out app/src-tauri/resources/lore.db] [--records] [--wave N]

The database is built from scratch in a temporary file next to --out and then moved into place.
Validation errors stop the build; warnings do not.
"""
from __future__ import annotations

import argparse
import copy
import datetime
import json
import os
import re
import sqlite3
import sys
from collections import Counter, defaultdict
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from infobox import record_profile
from lorelib import (
    CERTAINTY_RANK, DEFAULT_DATA, DEFAULT_DB, DEFAULT_REGISTRY, DEFAULT_SCHEMA, FACT_PROSE_PATHS, FACT_REF_PATHS,
    INVERSE_KINDS, LINK_RE, POINTED_TYPES, RECORD_ROLE, RECORD_TYPES, SPOILER_RANK, SPOILER_RE, SYMMETRIC_KINDS, TIER_NUM, Authored,
    count_words, date_year, display_path, file_kind, is_int, iter_slots, norm, read_json, setup_stdout, sort_key,
    sort_name, split_link, split_scope, split_spoilers, strip_markup, iter_prose, load_type_overrides,
)
from refs import Registry, Resolver
from validate import Ctx, Validator

SCHEMA_VERSION = "1"
SUBTYPE_TYPES = {"location", "faction", "artifact", "media", "thread"}


RECORD_TIER_INLINKS = 150  # a record with this many inbound wiki links is tier 3 (B); all others are tier 4 (C)


def facts_from_infobox(entry: dict, known=None) -> dict:
    """Facts for a record entity from the registry's raw infobox wikitext, in the shape authored files use.

    Best effort and strictly cleaned: a field that cannot be cleaned with confidence is left out.
    Reference values are wiki page titles (the builder resolves them). See infobox.py for the rules.
    known(title) may return the registry type of an exact page title; it lets plain place names count."""
    return record_profile(entry, known)["facts"]


def media_of(v):
    """First release title from a str or list."""
    if isinstance(v, list):
        return v[0] if v else None
    return v if isinstance(v, str) else None


NO_IMAGE = re.compile(r"/Wiki[_ ]noimage\.", re.I)


# A section set in this year or later belongs to the present-day story.
PRESENT_DAY_FROM = 1950

def story_anchor(kind, years, sections):
    """Where a chapter sits in story order: the year its main story begins.

    A chapter's `years` reach back to any prologue or flashback (Revelations to 1189, Unity to 1307),
    which would file it centuries early. The sections carry their own years, so the chapter is placed
    by their first quartile: early enough to be where the story starts, late enough that one or two
    prologue sections do not drag it back. Present-day chapters sit after every historical chapter
    of the same year, the longer-running after the shorter. The Isu chapter always comes first.
    The whole part of the result is the anchor year.
    """
    start, end = years["start"], years["end"]
    if kind == "isu":
        return -1e7 + start
    if kind == "modern":
        # A present-day story may reach back into memories of the past (a comic that cuts between
        # 2016 and 1515). It is placed by its present-day sections, not by the oldest memory.
        now = sorted(s["year"] for s in sections if isinstance(s.get("year"), int) and not isinstance(s.get("year"), bool)
                     and s["year"] >= PRESENT_DAY_FROM)
        base = now[(len(now) - 1) // 4] if now else (end if end >= PRESENT_DAY_FROM else start)
        return base + 0.5 + min(max(end - base, 0), 9) * 0.01
    ys = sorted(s["year"] for s in sections if isinstance(s.get("year"), int) and not isinstance(s.get("year"), bool)
                and start <= s["year"] <= end)
    if not ys:
        return float(start)
    return float(ys[(len(ys) - 1) // 4])


class Builder:
    def __init__(self, args):
        self.a = args
        self.warnings: list[str] = []
        self.unres_links: Counter = Counter()
        self.bad_scopes: Counter = Counter()
        self.refs_unresolved = 0
        self.refs_not_in_db = 0
        self.dropped_rel = 0
        self.dropped_rel_targets: Counter = Counter()
        self.dropped_app = 0
        self.dropped_media = 0
        self.dropped_threads = 0
        self.dup_app = 0
        self.merged_rel = 0
        self.rec_refs_unresolved = 0
        self.rec_links_unresolved = 0

    # ------------------------------------------------------------------ loading
    def load(self):
        a = self.a
        rp = Path(a.registry)
        ov = load_type_overrides(a.overrides) if getattr(a, 'overrides', None) else None
        self.reg = Registry.load(rp, overrides=ov) if rp.exists() else Registry(overrides=ov)
        if not rp.exists():
            self.warnings.append(f"registry not found at {rp}; building without it")
        data = Path(a.data)
        files = sorted((data / "entities").glob("*/*.json")) + sorted((data / "tour").glob("*.json"))
        self.docs: dict[str, dict] = {}
        self.chapters: dict[str, dict] = {}
        self.paths: dict[str, Path] = {}
        self.texts: dict[str, str] = {}
        authored: dict[str, Authored] = {}
        bad = []
        for f in files:
            doc, text, err = read_json(f)
            if err or not isinstance(doc, dict):
                bad.append(f"ERROR  {display_path(f)}  /  {err or 'top level must be an object'}")
                continue
            kind = file_kind(f, doc)
            did = doc.get("id")
            if not isinstance(did, str):
                bad.append(f"ERROR  {display_path(f)}  /id  missing id")
                continue
            self.paths[did] = f
            self.texts[did] = text
            if kind == "tour":
                if did in self.chapters or did in self.docs:
                    bad.append(f"ERROR  {display_path(f)}  /id  duplicate id {did}")
                self.chapters[did] = doc
                authored[did] = Authored(did, "tour", doc.get("title"), None, f)
            else:
                if did in self.docs or did in self.chapters:
                    bad.append(f"ERROR  {display_path(f)}  /id  duplicate id {did}")
                self.docs[did] = doc
                authored[did] = Authored(did, str(doc.get("type")), doc.get("name"), doc.get("wiki_title"), f)
        self.resolver = Resolver(self.reg, authored)
        # validation
        ctx = Ctx(self.resolver, data, no_length=True)
        ctx.no_near = True
        nwarn = 0
        for did, doc in list(self.docs.items()) + list(self.chapters.items()):
            v = Validator(self.paths[did], ctx)
            v.run(doc, self.texts[did])
            for fnd in v.f:
                if fnd.level == "ERROR":
                    bad.append(fnd.line())
                else:
                    nwarn += 1
        # stored images: data/assets/<entity-id>.json
        self.assets: dict[str, list[dict]] = {}
        adir = data / "assets"
        for f in (sorted(adir.glob("*.json")) if adir.is_dir() else []):
            doc, text, err = read_json(f)
            if err:
                bad.append(f"ERROR  {display_path(f)}  /  {err}")
                continue
            v = Validator(f, ctx)
            v.run(doc, text)
            errs = [fnd for fnd in v.f if fnd.level == "ERROR"]
            nwarn += len(v.f) - len(errs)
            bad.extend(fnd.line() for fnd in errs)
            if not errs and isinstance(doc, list):
                self.assets[f.stem] = doc
        self.validation_warnings = nwarn
        if bad:
            for b in bad[:200]:
                print(b)
            print(f"build refused: {len(bad)} validation error(s). Run validate.py on the files above.", file=sys.stderr)
            if len(bad) > 200:
                print(f"(first 200 of {len(bad)} shown)", file=sys.stderr)
            sys.exit(1)
        # records
        self.records: dict[str, dict] = {}
        if a.records:
            pointed = self.pointed_at()
            self.pointed_records = 0
            for eid, e in self.reg.entries.items():
                if eid in self.docs or eid in self.chapters:
                    continue
                t = e.get("type")
                if t in RECORD_TYPES:
                    self.records[eid] = e
                elif t in POINTED_TYPES and eid in pointed:
                    mt, sub = POINTED_TYPES[t]
                    self.records[eid] = {**e, "type": mt, "_subtype": sub}
                    self.pointed_records += 1
        self.db_ids = set(self.docs) | set(self.records)
        self.names: dict[str, str] = {i: d["name"] for i, d in self.docs.items()}
        self.names.update({i: e.get("title") or i for i, e in self.records.items()})
        self.types: dict[str, str] = {i: d["type"] for i, d in self.docs.items()}
        self.types.update({i: e["type"] for i, e in self.records.items()})
        self.link_ids = self.db_ids | set(self.chapters)

    def pointed_at(self) -> set:
        """Registry ids that authored content points at: prose links, relations, moment refs and places,
        facts references, tour section featured and places."""
        titles: set = set()
        for did, doc in list(self.docs.items()) + list(self.chapters.items()):
            kind = "tour" if did in self.chapters else "entity"
            for _ptr, text, _role in iter_prose(doc, kind):
                for m in LINK_RE.finditer(text):
                    t = split_link(m.group(1))[0]
                    if t:
                        titles.add(t)
            for r in doc.get("relations") or []:
                titles.add(r.get("to"))
            for m in doc.get("moments") or []:
                titles.add(m.get("place"))
                titles.update(m.get("refs") or [])
            for sec in doc.get("sections") or []:
                if kind == "tour":
                    titles.update(sec.get("featured") or [])
                    titles.update(sec.get("places") or [])
            if kind == "entity":
                facts = doc.get("facts") or {}
                for path in FACT_REF_PATHS.get(doc.get("type"), []):
                    for _p, cont, key in iter_slots(facts, path):
                        v = cont[key]
                        titles.update(v if isinstance(v, list) else [v])
        out = set()
        for t in titles:
            r = self.resolver.resolve(t) if isinstance(t, str) else None
            if r is not None:
                out.add(r.id)
        return out

    def known_type(self, title: str):
        """Registry type of an exact page title, or None. Lets infobox parsing accept plain place names."""
        i = self.reg.by_title.get(title)
        e = self.reg.entries.get(i) if i else None
        return e.get("type") if e else None

    # ------------------------------------------------------------------ reference helpers
    def ent_id(self, ref) -> str | None:
        r = self.resolver.resolve(ref) if isinstance(ref, str) else None
        return r.id if r and r.id in self.db_ids else None

    def media_id(self, ref) -> str | None:
        i = self.ent_id(ref)
        return i if i and self.types.get(i) == "media" else None

    def ref_obj(self, v):
        """Reference string (or list) to {"id","name"} / {"name"}."""
        if isinstance(v, list):
            return [self.ref_obj(x) for x in v]
        if not isinstance(v, str):
            return v
        r = self.resolver.resolve(v)
        if r is None:
            self.refs_unresolved += 1
            return {"name": re.sub(r"^id:", "", v.strip())}
        if r.id in self.db_ids:
            return {"id": r.id, "name": self.names.get(r.id, r.name)}
        self.refs_not_in_db += 1
        return {"name": r.name}

    def scope_of(self, tiers) -> str | None:
        for t in tiers:
            if t:
                m = self.media_id(t)
                if m:
                    return m
        return None

    # ------------------------------------------------------------------ prose
    def links(self, text: str) -> str:
        def lk(m):
            target, shown = split_link(m.group(1))
            if not target:
                return m.group(0)
            r = self.resolver.resolve(target)
            if r is not None and r.id in self.link_ids:
                disp = shown if shown else (self.names.get(r.id) or (self.chapters.get(r.id) or {}).get("title") or r.name if target.startswith("id:") else target)
                self.sink[r.id] += 1
                return f"[[{r.id}|{disp}]]"
            disp = shown if shown else (re.sub(r"^id:", "", target))
            self.unres_links[(target, r is not None)] += 1
            return f"[[?{target}|{disp}]]"
        return LINK_RE.sub(lk, text)

    def rewrite(self, text, tiers) -> str:
        if not isinstance(text, str) or not text:
            return text
        default = None
        out, pos = [], 0
        for m in SPOILER_RE.finditer(text):
            out.append(self.links(text[pos:m.start()]))
            scope, body = split_scope(m.group(1), self.resolver.is_media)
            sid = None
            if scope is not None:
                sid = self.media_id(scope)
                if sid is None:
                    self.bad_scopes[scope] += 1
            if sid is None:
                if default is None:
                    default = self.scope_of(tiers) or "unknown"
                sid = default
            out.append(f"||@{sid}: {self.links(body)}||")
            pos = m.end()
        out.append(self.links(text[pos:]))
        return "".join(out)

    # ------------------------------------------------------------------ entity
    def build(self):
        self.entities: list[dict] = []
        self.moments: list[dict] = []
        self.rel_raw: list[dict] = []
        self.appearances: list[tuple] = []
        self.prose_mentions: dict[str, Counter] = {}
        self.aliases: list[tuple] = []
        for eid in sorted(self.docs):
            self.build_entity(self.docs[eid])
        for rid in sorted(self.records):
            self.build_record(self.records[rid])
        self.process_relations()
        self.build_tour()
        self.apply_assets()

    def image_of(self, e):
        im = e.get("image") if e else None
        # The wiki's own "no image" card is not a picture of the subject: leave the entry without one
        # so the app draws its placeholder.
        if isinstance(im, dict) and im.get("thumb") and not NO_IMAGE.search(im["thumb"]):
            return json.dumps({"kind": "wiki", "url": im["thumb"], "credit": "Assassin's Creed Wiki", "source_url": e.get("url")}, ensure_ascii=False)
        return None

    def add_aliases(self, eid, name, aliases, redirects):
        seen = set()
        for kind, items in (("name", [name]), ("alias", aliases), ("redirect", redirects)):
            for a in items or []:
                if not isinstance(a, str) or not a.strip():
                    continue
                n = norm(a)
                if n in seen:
                    continue
                seen.add(n)
                self.aliases.append((eid, a, n, kind))

    def build_entity(self, d: dict):
        eid, etype = d["id"], d["type"]
        self.sink = Counter()
        facts_src = d.get("facts") or {}
        first_app = facts_src.get("first_appearance") if isinstance(facts_src.get("first_appearance"), str) else None
        apps_src = [a for a in d.get("appearances") or [] if isinstance(a, dict)]
        base = ([eid] if etype == "media" else []) + [first_app, apps_src[0].get("media") if apps_src else None]
        reg = self.reg.entries.get(eid)

        facts = copy.deepcopy(facts_src)
        for path in FACT_REF_PATHS.get(etype, []):
            for ptr, cont, key in iter_slots(facts, path):
                v = cont[key]
                if v is not None:
                    cont[key] = self.ref_obj(v)
        for path in FACT_PROSE_PATHS:
            for ptr, cont, key in iter_slots(facts, path):
                if isinstance(cont[key], str):
                    cont[key] = self.rewrite(cont[key], base)

        sections, words = [], 0
        for s in d.get("sections") or []:
            med = s.get("media")
            med = [med] if isinstance(med, str) else (med or [])
            ids = []
            for m in med:
                mid = self.media_id(m)
                if mid:
                    ids.append(mid)
                else:
                    self.dropped_media += 1
            tiers = [med[0] if med else None] + base
            sp = s.get("spoiler", "none")
            sm = None
            if sp != "none":
                sm = self.media_id(s["spoiler_media"]) if s.get("spoiler_media") else None
                sm = sm or self.scope_of(tiers) or "unknown"
            body = self.rewrite(s["body"], tiers)
            words += count_words(s["body"])
            sections.append({"heading": s["heading"], "body": body, "media": ids,
                             "certainty": s.get("certainty", "canon"), "spoiler": sp, "spoiler_media": sm})

        trivia = [{"text": self.rewrite(t["text"], base), "kind": t["kind"], "certainty": t.get("certainty", "canon")} for t in d.get("trivia") or []]
        summary = self.rewrite(d.get("summary"), base)
        era = d.get("era") or {}

        # moments
        for seq, m in enumerate(d.get("moments") or []):
            med = media_of(m.get("media"))
            tiers = [med] + base
            sp = m.get("spoiler", "none")
            sm = None
            if sp != "none":
                sm = (self.media_id(m["spoiler_media"]) if m.get("spoiler_media") else None) or self.scope_of(tiers) or "unknown"
            refs = {eid}
            place = self.ent_id(m.get("place")) if m.get("place") else None
            if place:
                refs.add(place)
            for r in m.get("refs") or []:
                i = self.ent_id(r)
                if i:
                    refs.add(i)
            self.moments.append({
                "owner": eid, "seq": seq, "year": m.get("year"), "month": m.get("month"), "day": m.get("day"),
                "circa": 1 if m.get("circa") else 0, "sort_key": sort_key(m.get("year"), m.get("month"), m.get("day")),
                "label": m.get("label"), "text": self.rewrite(m["text"], tiers), "media_id": self.media_id(med) if med else None,
                "place_id": place, "certainty": m.get("certainty", "canon"), "spoiler": sp, "spoiler_media": sm, "refs": sorted(refs)})

        # relations (resolved later, once every entity is known)
        for r in d.get("relations") or []:
            sp = r.get("spoiler", "none")
            tiers = [r.get("spoiler_media")] + base
            sm = None
            if sp != "none":
                sm = (self.media_id(r["spoiler_media"]) if r.get("spoiler_media") else None) or self.scope_of(tiers) or "unknown"
            self.rel_raw.append({
                "owner": eid, "to": r["to"], "kind": r["kind"], "label": r.get("label"),
                "note": self.rewrite(r["note"], tiers) if r.get("note") else None,
                "certainty": r.get("certainty", "canon"), "spoiler": sp, "spoiler_media": sm,
                "from": date_year(r.get("from")), "until": date_year(r.get("until"))})

        # appearances
        seen = set()
        for a in apps_src:
            mid = self.media_id(a.get("media"))
            if not mid:
                self.dropped_app += 1
                continue
            if mid in seen:
                self.dup_app += 1
                continue
            seen.add(mid)
            self.appearances.append((eid, mid, a.get("role", "supporting"), self.rewrite(a["note"], base) if a.get("note") else None))

        self.prose_mentions[eid] = self.sink
        # trivia/summary mentions are included in the sink as they were rewritten under this owner
        subtype = facts_src.get("kind") if etype in SUBTYPE_TYPES and isinstance(facts_src.get("kind"), str) else None
        self.entities.append({
            "id": eid, "type": etype, "subtype": subtype, "name": d["name"], "sort_name": sort_name(d["name"]),
            "tagline": d.get("tagline"), "summary": summary, "status": "full", "canon": d.get("canon", "canon"),
            "tier": TIER_NUM[d.get("tier", "C")], "era_start": era.get("start"), "era_end": era.get("end"), "era_label": era.get("label"),
            "facts": facts, "sections": sections, "trivia": trivia, "image": self.image_of(reg),
            "sources": d.get("sources") or [], "wiki_title": d.get("wiki_title"), "wiki_url": reg.get("url") if reg else None,
            "word_count": words, "wave": d.get("wave", self.a.wave),
            "_aliases": d.get("aliases") or [], "_redirects": (reg or {}).get("redirects") or []})

    def build_record(self, e: dict):
        """A record: the registry page, its infobox facts, and the releases its Appearances section names."""
        eid = e["id"]
        prof = record_profile(e, self.known_type)
        facts = prof["facts"]
        # Resolve references and links the way authored facts are, without letting record facts distort the
        # authored-content statistics (their unresolved targets are reported on their own line).
        saved = (self.refs_unresolved, self.refs_not_in_db, Counter(self.unres_links), self.bad_scopes.copy())
        self.sink = Counter()
        for path in FACT_REF_PATHS.get(e["type"], []):
            for ptr, cont, key in iter_slots(facts, path):
                if cont[key] is not None:
                    cont[key] = self.ref_obj(cont[key])
        for path in FACT_PROSE_PATHS:
            for ptr, cont, key in iter_slots(facts, path):
                if isinstance(cont[key], str):
                    cont[key] = self.rewrite(cont[key], [])
        self.rec_refs_unresolved += self.refs_unresolved - saved[0]
        self.rec_links_unresolved += sum(self.unres_links.values()) - sum(saved[2].values())
        self.refs_unresolved, self.refs_not_in_db, self.unres_links, self.bad_scopes = saved
        kind = facts.get("kind") if e["type"] in SUBTYPE_TYPES and isinstance(facts.get("kind"), str) else e.get("_subtype")
        if e["type"] != "media":
            seen = set()
            for mid in e.get("appearances") or []:
                if mid != eid and mid not in seen and self.types.get(mid) == "media":
                    seen.add(mid)
                    self.appearances.append((eid, mid, RECORD_ROLE, None))
        self.entities.append({
            "id": eid, "type": e["type"], "subtype": kind, "name": e.get("title") or eid,
            "sort_name": sort_name(e.get("title") or eid), "tagline": prof["tagline"], "summary": None, "status": "record", "canon": "canon",
            "tier": 3 if (e.get("inlinks") or 0) >= RECORD_TIER_INLINKS else 4,
            "era_start": prof["era_start"], "era_end": prof["era_end"], "era_label": None, "facts": facts, "sections": [],
            "trivia": [], "image": self.image_of(e), "sources": [], "wiki_title": e.get("title"), "wiki_url": e.get("url"),
            "word_count": 0, "wave": None, "_aliases": [], "_redirects": e.get("redirects") or []})

    def apply_assets(self):
        """Stored images: the asset rows, and entity.image for entities that have no wiki image."""
        by_id = {e["id"]: e for e in self.entities}
        self.asset_rows: list[tuple] = []
        self.asset_image_from = 0
        for eid, items in self.assets.items():
            ent = by_id.get(eid)
            if ent is None:
                self.warnings.append(f"data/assets/{eid}.json: no entity {eid} in the database; {len(items)} image(s) skipped"
                                     + ("" if self.a.records else " (it may be a record: build with --records)"))
                continue
            for n, it in enumerate(items):
                self.asset_rows.append((eid, it["path"], it.get("title"), it.get("author"), it.get("license"), it.get("license_url"),
                                        it.get("source_url"), it.get("width"), it.get("height"), it.get("caption"), n))
            if ent["image"] is None and items:
                first = items[0]
                credit = ", ".join(x for x in (first.get("author"), first.get("license")) if x)
                ent["image"] = json.dumps({"kind": "commons", "url": first["path"], "credit": credit,
                                           "source_url": first.get("source_url"), "license": first.get("license")}, ensure_ascii=False)
                self.asset_image_from += 1

    # ------------------------------------------------------------------ relations
    def process_relations(self):
        merged: dict[tuple, dict] = {}
        for r in self.rel_raw:
            tgt = self.ent_id(r["to"])
            if not tgt or tgt == r["owner"]:
                self.dropped_rel += 1
                self.dropped_rel_targets[r["to"]] += 1
                continue
            owner, kind = r["owner"], r["kind"]
            ck = INVERSE_KINDS.get(kind, kind)
            src, dst = (tgt, owner) if kind in INVERSE_KINDS else (owner, tgt)
            sl = dl = None
            if tgt == dst:
                dl = r["label"]
            else:
                sl = r["label"]
            if ck in SYMMETRIC_KINDS and src > dst:
                src, dst, sl, dl = dst, src, dl, sl
            key = (src, dst, ck)
            cur = merged.get(key)
            row = {"src": src, "dst": dst, "kind": ck, "src_label": sl, "dst_label": dl, "note": r["note"],
                   "certainty": r["certainty"], "spoiler": r["spoiler"], "spoiler_media": r["spoiler_media"],
                   "from_year": r["from"], "until_year": r["until"], "_files": [owner]}
            if cur is None:
                merged[key] = row
                continue
            self.merged_rel += 1
            cur["src_label"] = cur["src_label"] or row["src_label"]
            cur["dst_label"] = cur["dst_label"] or row["dst_label"]
            cur["note"] = cur["note"] or row["note"]
            if cur["certainty"] != row["certainty"]:
                keep = max(cur["certainty"], row["certainty"], key=lambda c: CERTAINTY_RANK.get(c, 0))
                self.warnings.append(f"relation {src} {ck} {dst}: certainty differs ({cur['certainty']} vs {row['certainty']}, from {cur['_files'][0]} and {owner}); keeping {keep}")
                cur["certainty"] = keep
            if SPOILER_RANK[row["spoiler"]] > SPOILER_RANK[cur["spoiler"]]:
                cur["spoiler"], cur["spoiler_media"] = row["spoiler"], row["spoiler_media"]
            cur["from_year"] = cur["from_year"] if cur["from_year"] is not None else row["from_year"]
            cur["until_year"] = cur["until_year"] if cur["until_year"] is not None else row["until_year"]
            cur["_files"].append(owner)
        self.relations = list(merged.values())

    # ------------------------------------------------------------------ tour
    def build_tour(self):
        self.chapter_rows, self.section_rows, self.tour_refs = [], [], []
        for cid in sorted(self.chapters):
            c = self.chapters[cid]
            mid = self.media_id(c.get("media"))
            tiers = [c.get("media")]
            self.sink = Counter()
            syn = self.rewrite(c.get("synopsis"), tiers)
            kind = c["kind"]
            start = c["years"]["start"]
            rel = c.get("released") or ""
            try:
                d = datetime.date.fromisoformat(rel)
                rsort = sort_key(d.year, d.month, d.day)
                # A fraction of a year that keeps release order among chapters set in the same year.
                rel_tie = min(max((d.toordinal() - 730000) / 20000.0, 0.0), 0.999) * 0.001
            except ValueError:
                rsort = 0.0
                rel_tie = 0.0
            chrono = story_anchor(kind, c["years"], c.get("sections") or []) + rel_tie
            threads = []
            for t in c.get("threads") or []:
                i = self.ent_id(t)
                if i:
                    threads.append(i)
                else:
                    self.dropped_threads += 1
            total, nsec = 0, 0
            for n, s in enumerate(c.get("sections") or [], 1):
                sid = f"{cid}#{n:02d}"
                self.sink = Counter()
                brief = self.rewrite(s.get("brief"), tiers)
                body = self.rewrite(s["body"], tiers)
                places = self.ref_obj(s.get("places") or [])
                featured = self.ref_obj(s.get("featured") or [])
                refs = {i for i in self.sink if i in self.db_ids}
                for o in places + featured:
                    if isinstance(o, dict) and o.get("id"):
                        refs.add(o["id"])
                wc = count_words(s["body"])
                total += wc
                nsec += 1
                self.section_rows.append({"id": sid, "chapter_id": cid, "seq": n, "title": s["title"], "date_label": s.get("date_label"),
                                          "year": s.get("year"), "brief": brief, "body": body, "places": places, "featured": featured, "word_count": wc})
                self.tour_refs.extend((sid, r) for r in sorted(refs))
            self.chapter_rows.append({
                "id": cid, "title": c["title"], "kind": kind, "media_id": mid, "period_label": c.get("period_label"),
                "year_start": start, "year_end": c["years"]["end"], "released": rel or None, "chrono_sort": chrono, "release_sort": rsort,
                "protagonists": self.ref_obj(c.get("protagonists") or []), "synopsis": syn, "threads": threads,
                "sources": c.get("sources") or [], "word_count": total, "section_count": nsec})

    # ------------------------------------------------------------------ write
    def write(self):
        a = self.a
        out = Path(a.out)
        out.parent.mkdir(parents=True, exist_ok=True)
        tmp = out.with_name(out.name + ".tmp")
        for suffix in ("", "-journal", "-wal", "-shm"):
            p = Path(str(tmp) + suffix)
            if p.exists():
                p.unlink()
        con = sqlite3.connect(tmp)
        con.execute("PRAGMA journal_mode=OFF")
        con.execute("PRAGMA synchronous=OFF")
        con.executescript(Path(a.schema).read_text(encoding="utf-8"))
        J = lambda v: json.dumps(v, ensure_ascii=False)
        cur = con.cursor()

        cur.executemany(
            "INSERT INTO entity (id,type,subtype,name,sort_name,tagline,summary,status,canon,tier,era_start,era_end,era_label,facts,sections,trivia,image,sources,wiki_title,wiki_url,inlinks,word_count,wave) "
            "VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,0,?,?)",
            [(e["id"], e["type"], e["subtype"], e["name"], e["sort_name"], e["tagline"], e["summary"], e["status"], e["canon"], e["tier"],
              e["era_start"], e["era_end"], e["era_label"], J(e["facts"]), J(e["sections"]), J(e["trivia"]), e["image"], J(e["sources"]),
              e["wiki_title"], e["wiki_url"], e["word_count"], e["wave"]) for e in self.entities])

        # aliases
        for e in self.entities:
            self.add_aliases(e["id"], e["name"], e["_aliases"], e["_redirects"])
        cur.executemany("INSERT OR IGNORE INTO alias (entity_id,alias,norm,kind) VALUES (?,?,?,?)", self.aliases)

        cur.executemany(
            "INSERT INTO relation (src,dst,kind,src_label,dst_label,note,certainty,spoiler,spoiler_media,from_year,until_year,origin) VALUES (?,?,?,?,?,?,?,?,?,?,?,'written')",
            [(r["src"], r["dst"], r["kind"], r["src_label"], r["dst_label"], r["note"], r["certainty"], r["spoiler"], r["spoiler_media"],
              r["from_year"], r["until_year"]) for r in sorted(self.relations, key=lambda r: (r["src"], r["kind"], r["dst"]))])

        cur.executemany("INSERT INTO appearance (entity_id,media_id,role,note) VALUES (?,?,?,?)", self.appearances)

        for m in self.moments:
            cur.execute(
                "INSERT INTO moment (owner_id,seq,year,month,day,circa,sort_key,label,text,media_id,place_id,certainty,spoiler,spoiler_media) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                (m["owner"], m["seq"], m["year"], m["month"], m["day"], m["circa"], m["sort_key"], m["label"], m["text"], m["media_id"],
                 m["place_id"], m["certainty"], m["spoiler"], m["spoiler_media"]))
            mid = cur.lastrowid
            cur.executemany("INSERT INTO moment_ref (moment_id,entity_id) VALUES (?,?)", [(mid, r) for r in m["refs"]])

        cur.executemany(
            "INSERT INTO tour_chapter (id,title,kind,media_id,period_label,year_start,year_end,released,chrono_sort,release_sort,protagonists,synopsis,threads,sources,word_count,section_count) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
            [(c["id"], c["title"], c["kind"], c["media_id"], c["period_label"], c["year_start"], c["year_end"], c["released"], c["chrono_sort"],
              c["release_sort"], J(c["protagonists"]), c["synopsis"], J(c["threads"]), J(c["sources"]), c["word_count"], c["section_count"]) for c in self.chapter_rows])
        cur.executemany(
            "INSERT INTO tour_section (id,chapter_id,seq,title,date_label,year,brief,body,places,featured,word_count) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
            [(s["id"], s["chapter_id"], s["seq"], s["title"], s["date_label"], s["year"], s["brief"], s["body"], J(s["places"]), J(s["featured"]), s["word_count"])
             for s in self.section_rows])
        cur.executemany("INSERT OR IGNORE INTO tour_ref (section_id,entity_id) VALUES (?,?)", self.tour_refs)

        # mentions
        mention_rows = []
        for src, counter in self.prose_mentions.items():
            for dst, n in counter.items():
                if dst in self.db_ids and dst != src:
                    mention_rows.append((src, dst, n, "prose"))
        for e in self.entities:
            reg = self.reg.entries.get(e["id"])
            if not reg:
                continue
            for o in dict.fromkeys(reg.get("outlinks") or []):
                if o in self.db_ids and o != e["id"]:
                    mention_rows.append((e["id"], o, 1, "wiki"))
        cur.executemany("INSERT OR IGNORE INTO mention (src,dst,weight,origin) VALUES (?,?,?,?)", mention_rows)
        cur.execute("UPDATE entity SET inlinks = (SELECT COUNT(DISTINCT src) FROM mention WHERE dst = entity.id)")

        # stored images
        cur.executemany(
            "INSERT INTO asset (entity_id,path,title,author,license,license_url,source_url,width,height,caption,sort) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
            self.asset_rows)

        # full-text search: spoiler-safe text in body, every classified passage in secret
        alias_by = defaultdict(list)
        for eid, alias, _, kind in self.aliases:
            if kind != "name":
                alias_by[eid].append(alias)
        moments_by = defaultdict(list)
        for m in self.moments:
            moments_by[m["owner"]].append(m)
        fts = []
        for e in self.entities:
            body, secret = [], []

            def put(text, whole_secret=False, body=body, secret=secret):
                if not isinstance(text, str) or not text.strip():
                    return
                if whole_secret:
                    secret.append(text)
                else:
                    safe, spans = split_spoilers(text)
                    body.append(safe)
                    secret.extend(spans)

            put(e["summary"])
            for sec in e["sections"]:
                hidden = sec["spoiler"] != "none"
                put(sec["heading"], hidden)
                put(sec["body"], hidden)
            for m in moments_by.get(e["id"], []):
                put(m["text"], m["spoiler"] != "none")
            for path in FACT_PROSE_PATHS:
                for _ptr, cont, key in iter_slots(e["facts"], path):
                    put(cont[key])
            fts.append((e["id"], "entity", e["type"], e["name"], " · ".join(alias_by[e["id"]]), strip_markup(e["tagline"] or ""),
                        strip_markup("\n".join(body)), strip_markup("\n".join(secret))))
        ch_title = {c["id"]: c["title"] for c in self.chapter_rows}
        for s_ in self.section_rows:
            safe, spans = split_spoilers((s_["brief"] or "") + "\n" + s_["body"])
            fts.append((s_["id"], "tour", "tour", s_["title"], ch_title[s_["chapter_id"]], s_["date_label"] or "",
                        strip_markup(safe), strip_markup("\n".join(spans))))
        cur.executemany("INSERT INTO search (id,kind,type,name,aliases,tagline,body,secret) VALUES (?,?,?,?,?,?,?,?)", fts)

        full = sum(1 for e in self.entities if e["status"] == "full")
        wave = a.wave if a.wave is not None else max([d.get("wave", 0) for d in self.docs.values() if is_int(d.get("wave"))] or [0])
        cur.executemany("INSERT INTO meta (key,value) VALUES (?,?)", [
            ("schema_version", SCHEMA_VERSION), ("built_at", datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")),
            ("content_wave", str(wave)), ("entity_count", str(len(self.entities))), ("full_count", str(full)),
            ("record_count", str(len(self.entities) - full))])
        con.commit()
        self.counts = {}
        for t in ("entity", "alias", "relation", "mention", "appearance", "moment", "moment_ref", "tour_chapter", "tour_section", "tour_ref", "search", "asset", "meta"):
            self.counts[t] = con.execute(f"SELECT COUNT(*) FROM {t}").fetchone()[0]
        con.execute("PRAGMA optimize")
        con.execute("VACUUM")
        cur.close()
        con.close()
        import gc
        import time
        gc.collect()
        for attempt in range(40):  # Windows can hold the new file briefly (scanners, indexers)
            try:
                os.replace(tmp, out)
                break
            except PermissionError:
                if attempt == 39:
                    alt = out.with_name(out.stem + ".next" + out.suffix)  # the target is held open (a reader has it): write beside it
                    os.replace(tmp, alt)
                    out = alt
                    self.warnings.append(f"could not replace the old database (in use); wrote {alt} instead")
                    break
                time.sleep(0.25)
        self.out = out

    def report(self):
        print(f"built {display_path(self.out)}  ({self.out.stat().st_size / 1e6:.2f} MB)")
        print("rows: " + ", ".join(f"{k}={v}" for k, v in self.counts.items()))
        print(f"entities: {len(self.docs)} authored, {len(self.records)} records ({getattr(self, 'pointed_records', 0)} of them pages of another registry type that authored content points at); tour chapters: {len(self.chapters)}")
        by = Counter((e["status"], e["type"]) for e in self.entities)
        print("entities by status and type: " + "; ".join(
            f"{st}: " + ", ".join(f"{t} {n}" for (s2, t), n in sorted(by.items()) if s2 == st) for st in ("full", "record") if any(k[0] == st for k in by)))
        if self.records:
            rec = [e for e in self.entities if e["status"] == "record"]
            with_facts = sum(1 for e in rec if e["facts"])
            rec_app = len({a[0] for a in self.appearances if a[2] == RECORD_ROLE})
            print(f"records: {with_facts} of {len(rec)} have facts, {rec_app} have appearances, "
                  f"{sum(1 for e in rec if e['tagline'])} have a tagline, {sum(1 for e in rec if e['era_start'] is not None or e['era_end'] is not None)} have an era, "
                  f"{sum(1 for e in rec if e['tier'] == 3)} are tier 3; record fact references with no entity: {self.rec_refs_unresolved} unresolved names, "
                  f"{self.rec_links_unresolved} unresolved links (not counted below)")
        print(f"images: {len(self.asset_rows)} stored images for {len({r[0] for r in self.asset_rows})} entities; "
              f"{self.asset_image_from} entities take their image from a stored asset")
        n_links = sum(self.unres_links.values())
        print(f"unresolved: {n_links} prose links ([[?...]]), {self.refs_unresolved} reference fields with no match, "
              f"{self.refs_not_in_db} reference fields whose page has no entity yet, {sum(self.bad_scopes.values())} spoiler scopes")
        print(f"dropped: {self.dropped_rel} relations (target not in database), {self.dropped_app} appearances, "
              f"{self.dropped_media} section media, {self.dropped_threads} chapter threads; merged {self.merged_rel} duplicate relations; {self.dup_app} duplicate appearances")
        print(f"validation warnings (not shown): {self.validation_warnings}")
        if self.unres_links:
            agg = Counter()
            reg_known = {}
            for (t, known), n in self.unres_links.items():
                agg[t] += n
                reg_known[t] = known
            print("top unresolved link targets:")
            for t, n in agg.most_common(10):
                print(f"  {n:5d}  {t}" + ("  (page exists, no entity yet)" if reg_known[t] else "  (no such page)"))
        if self.dropped_rel_targets:
            print("top dropped relation targets: " + "; ".join(f"{t} x{n}" for t, n in self.dropped_rel_targets.most_common(5)))
        if self.bad_scopes:
            print("spoiler scopes that did not resolve to a release in the database: " + "; ".join(f"{t} x{n}" for t, n in self.bad_scopes.most_common(5)))
        for w in self.warnings[:50]:
            print("WARN  " + w)
        if len(self.warnings) > 50:
            print(f"... {len(self.warnings) - 50} more warnings")


def main(argv=None) -> int:
    setup_stdout()
    ap = argparse.ArgumentParser(description="Build lore.db from authored JSON and the registry.")
    ap.add_argument("--data", default=str(DEFAULT_DATA))
    ap.add_argument("--registry", default=str(DEFAULT_REGISTRY))
    ap.add_argument("--schema", default=str(DEFAULT_SCHEMA))
    ap.add_argument("--out", default=str(DEFAULT_DB))
    ap.add_argument("--overrides", default=None, help="type overrides JSON (default: tools/content/type_overrides.json)")
    ap.add_argument("--records", action="store_true", help="add a record entity for every registry page that has no authored file")
    ap.add_argument("--wave", type=int, default=None, help="content wave number stored in meta and on authored entities")
    a = ap.parse_args(argv)
    b = Builder(a)
    b.load()
    b.build()
    b.write()
    b.report()
    return 0


if __name__ == "__main__":
    sys.exit(main())
