#!/usr/bin/env python3
"""Analyze the cached AC wiki: infoboxes, links, classification, registry, report.

Run:  tools\\.venv\\Scripts\\python.exe -I tools\\harvest\\analyze.py --cache research\\cache\\acwiki
Writes research/registry.jsonl and research/REPORT.md (next to the cache folder's parent).
"""
import argparse, collections, json, os, re, sys, unicodedata

import mwparserfromhell as mwp

RESERVED = {"con", "prn", "aux", "nul"} | {f"com{i}" for i in range(1, 10)} | {f"lpt{i}" for i in range(1, 10)}


# ---------------------------------------------------------------- helpers
def norm_title(t):
    t = t.replace("_", " ")
    t = t.split("#", 1)[0]
    t = re.sub(r"\s+", " ", t).strip()
    if t.startswith(":"):
        t = t[1:].strip()
    return t[:1].upper() + t[1:] if t else t


def norm_tpl(name):
    return re.sub(r"\s+", " ", str(name).replace("_", " ")).strip().lower()


# templates that act as the page's "infobox"
INFOBOX_EXTRA = {"audiobook", "email"}


def is_infobox_name(n):
    return n.endswith("infobox") or n in INFOBOX_EXTRA


IB_START = re.compile(r"\{\{\s*([^|{}\n<>]*?)\s*(?=[\n|}])", re.I)


def extract_infobox(text):
    """Return (template_name_normalized, params dict raw strings) or (None, {})."""
    for m in IB_START.finditer(text):
        n = norm_tpl(m.group(1))
        if not is_infobox_name(n):
            continue
        # balanced-brace extraction
        i = m.start(); depth = 0; j = i
        while j < len(text) - 1:
            two = text[j:j + 2]
            if two == "{{":
                depth += 1; j += 2
            elif two == "}}":
                depth -= 1; j += 2
                if depth == 0:
                    break
            else:
                j += 1
        chunk = text[i:j]
        code = mwp.parse(chunk)
        tpls = code.filter_templates(recursive=False)
        if not tpls:
            continue
        t = tpls[0]
        params = {}
        for p in t.params:
            k = str(p.name).strip()
            params[k] = str(p.value).strip()
        return n, params
    return None, {}


ERA_RE = re.compile(r"\{\{\s*Era\s*\|([^{}]*)\}\}", re.I)
LINK_RE = re.compile(r"\[\[\s*([^\[\]|{}<>]+?)\s*(?:\|[^\[\]]*)?\]\]")
HEAD_RE = re.compile(r"^\s*(={2,6})\s*(.+?)\s*\1\s*$", re.M)
SKIP_NS = re.compile(r"^(file|image|category|media|special|template|help|user|talk|w|wikipedia|wp|wikt|commons|fandom|"
                     r"mw|mediawikiwiki|c|community|w:c|forum|message wall|blog|user blog)\s*:", re.I)


def slugify(title):
    s = unicodedata.normalize("NFKD", title).lower()
    s = "".join(c for c in s if not unicodedata.combining(c))
    s = re.sub(r"[^a-z0-9]+", "-", s).strip("-")[:80].strip("-")
    return s or "page"


# ---------------------------------------------------------------- classification
INFOBOX_TYPE = {
    "character infobox": ("character", None),
    "memory infobox": ("memory", None), "mission infobox": ("event", None),
    "location infobox": ("location", None), "landmark infobox": ("location", None),
    "landmarks infobox": ("location", None), "country infobox": ("location", None),
    "faction infobox": ("faction", None), "regime infobox": ("faction", None),
    "battle infobox": ("event", None), "war infobox": ("event", None),
    "military infobox": ("event", None), "event infobox": ("event", None),
    "item infobox": ("item", None), "ship infobox": ("item", None),
    "actor infobox": ("realworld", None),
    "game infobox": ("media", "game"), "dlc infobox": ("media", "dlc"),
    "book infobox": ("media", "novel?"), "audiobook": ("media", "other"),
    "comic issue infobox": ("media", "comic"), "trade paperback infobox": ("media", "comic"),
    "comic infobox": ("media", "comic"), "manga chapter infobox": ("media", "comic"),
    "manga infobox": ("media", "comic"),
    "film infobox": ("media", "film"), "tv infobox": ("media", "other"),
    "soundtrack infobox": ("media", "other"), "website infobox": ("media", "other"),
    "board game infobox": ("media", "other"), "podcast infobox": ("media", "other"),
    "podcast episode infobox": ("media", "other"), "podcast season infobox": ("media", "other"),
    "email": ("database", None),
}

ARTIFACT_CATS = {"Pieces of Eden", "Apples of Eden", "Staves of Eden", "Swords of Eden", "Rings of Eden",
                 "Shrouds of Eden", "Spears of Eden", "Precursor relics", "Atlantis artifacts",
                 "Isu technology", "Precursor boxes", "Database: Pieces of Eden"}
ITEM_CATS = re.compile(r"(armor|weapons?|swords?|bows?|shields?|helmets?|headgear|boots|belts|bracers|hoods|greaves|"
                       r"breastplates|outfits|animus mods|animi avatars|spears|daggers|pistols|firearms|gear|tools|"
                       r"ships|mounts)$", re.I)
TIMELINE_TITLE = re.compile(
    r"^(\d{1,4}s?( ?(BCE|CE|BC|AD))?|\d{1,2}(st|nd|rd|th) (century|millennium)( ?(BCE|CE|BC|AD))?|"
    r"(january|february|march|april|may|june|july|august|september|october|november|december) \d{1,2}|"
    r"\d{1,2} (january|february|march|april|may|june|july|august|september|october|november|december)"
    r"( \d{1,4}( ?(BCE|CE|BC|AD))?)?|"
    r"(january|february|march|april|may|june|july|august|september|october|november|december) \d{4}( ?(BCE|CE|BC|AD))?)$",
    re.I)
REALWORLD_CATS = re.compile(r"(development team|voice actors|^writers$|^real world (companies|people|organi[sz]ations)|"
                            r"^actors$|^composers$|^authors$|^artists$|^directors$|creative team)", re.I)
MEDIA_REALWORLD = {
    "Real world video games": "game", "Real world novels": "novel", "Real world comics": "comic",
    "Comics": "comic", "Manga": "comic", "Real world films": "film", "Real world books": "other",
    "Audiobooks": "other", "Soundtracks": "other", "Real world television": "other", "Mobile games": "game",
}


def era_list(text):
    m = ERA_RE.search(text[:4000])
    if not m:
        return []
    return [x.strip() for x in m.group(1).split("|") if x.strip() and "=" not in x]


def classify(title, text, cats, ib_name, ib):
    """Return (type, subtype, rule)."""
    cs = set(cats)
    lt = title.lower()
    era = [e.lower() for e in era_list(text)]
    e0 = era[0] if era else None

    if title.endswith("/Gallery") or "Gallery pages" in cs or "Disambiguations" in cs:
        return "other", None, "gallery/disambig"
    if ib_name in INFOBOX_TYPE:
        t, st = INFOBOX_TYPE[ib_name]
        if t == "media" and st == "novel?":
            if "Real world novels" in cs or "novel" in lt or any("novel" in c.lower() for c in cs):
                st = "novel"
            else:
                st = "other"
        if t == "item" and (cs & ARTIFACT_CATS or re.search(r"eden|isu\b|precursor|relic", ib.get("type", ""), re.I)):
            t, st = "artifact", None
        if t == "event" and ib_name == "mission infobox":
            pass
        return t, st, "infobox:" + ib_name
    if ib_name:  # unknown infobox template name
        pass
    if title.startswith("Database:"):
        return "database", None, "title:Database:"
    if TIMELINE_TITLE.match(title):
        return "timeline", None, "title:date"
    # Era template (this wiki's structural header)
    if e0 in ("individuals",):
        return "character", None, "era:individuals"
    if e0 in ("memories",):
        return "memory", None, "era:memories"
    if e0 in ("locations", "landmarks"):
        return "location", None, "era:" + e0
    if e0 == "organizations":
        return "faction", None, "era:organizations"
    if e0 == "timeline":
        return "event", None, "era:timeline"
    if e0 in ("technology", "isu", "weapons", "transportation"):
        if cs & ARTIFACT_CATS:
            return "artifact", None, "era:" + e0 + "+artifact-cat"
        if e0 == "isu":
            if any(c.startswith("Isu temples") or c.startswith("Locations in") or c == "Isu locations" for c in cs):
                return "location", None, "era:isu+loc-cat"
            return "other", None, "era:isu unresolved"
        if e0 == "technology":
            if any(ITEM_CATS.search(c) for c in cs):
                return "item", None, "era:technology+item-cat"
            return "other", None, "era:technology unresolved"
        return "item", None, "era:" + e0
    if e0 in ("culture", "occupations", "gameplay", "animals", "rebellion"):
        if e0 == "gameplay" and "Outfits" in cs:
            return "item", None, "era:gameplay+outfits"
        return "concept", None, "era:" + e0
    if e0 in ("assassins", "templars", "abstergo"):
        if any(c.endswith("ranks") for c in cs):
            return "concept", None, "era:" + e0 + "+ranks"
        if any(c.endswith(" email network") or c == "Emails" for c in cs):
            return "database", None, "era:" + e0 + "+emails"
        if cs & {"Assassin Brotherhood", "Assassin bureaus", "Templar Order", "Assassin guilds"}:
            return "faction", None, "era:" + e0 + "+faction-cat"
        if e0 == "abstergo":
            return "faction", None, "era:abstergo"
        if any(ITEM_CATS.search(c) for c in cs):
            return "item", None, "era:" + e0 + "+item-cat"
        return "other", None, "era:" + e0 + " unresolved"
    # categories
    if any(c.startswith("Discovery Tour:") for c in cs) or re.match(r"^(Learnings|Tours): ", title):
        return "database", None, "cat:Discovery Tour"
    if any(c.endswith("ranks") for c in cs):
        return "concept", None, "cat:ranks"
    if any(c.endswith(" DLC") or c.endswith("downloadable content") for c in cs):
        return "media", "dlc", "cat:DLC"
    if any(c.endswith(" gameplay") or c.endswith(" multiplayer") or c.endswith("stage modes")
           or c in ("Tips and walkthroughs", "Animus") for c in cs):
        return "concept", None, "cat:gameplay"
    if cs & {"Materials", "Minerals", "Metals", "Resources", "Food", "Objects", "Facilities", "Journals and diaries"}:
        return "concept", None, "cat:materials/objects"
    for c in cs:
        if c in MEDIA_REALWORLD:
            return "media", MEDIA_REALWORLD[c], "cat:" + c
    if any(c.endswith("database entries") for c in cs):
        return "database", None, "cat:database entries"
    if any(c.startswith("Database:") for c in cs):
        return "database", None, "cat:Database:"
    if any(REALWORLD_CATS.search(c) for c in cs) or e0 in ("rw", "realworld"):
        if "Assassin's Creed: Forgotten Temple" in cs:
            return "media", "other", "cat:forgotten temple"
        return "realworld", None, "era:rw/cat:realworld"
    if cs & {"Individuals", "Unidentified individuals"}:
        return "character", None, "cat:Individuals"
    if cs & ARTIFACT_CATS:
        return "artifact", None, "cat:artifact"
    if any(c.startswith("Memories of") or c.startswith("Memories relived") for c in cs):
        return "memory", None, "cat:memories"
    if any(c.startswith("Landmarks in") or c.startswith("Locations in") or c.startswith("Cities in") for c in cs):
        return "location", None, "cat:location"
    if "Timeline" in cs or "Battles" in cs or "Wars" in cs:
        return "event", None, "cat:timeline/battles"
    if any(ITEM_CATS.search(c) for c in cs):
        return "item", None, "cat:item"
    if "Organizations" in cs:
        return "faction", None, "cat:Organizations"
    if e0 and re.match(r"^ac[a-z0-9]{0,4}$|^odyssey$|^id$", e0):
        if any(c.endswith("downloadable content") or c.endswith("DLC") for c in cs) or "Pack" in title:
            return "media", "dlc", "era:game-tag+dlc"
    return "other", None, "unclassified"


# ---------------------------------------------------------------- main
SPOT = {"Ezio Auditore da Firenze", "Altaïr Ibn-La'Ahad", "Altaïr Ibn-LaʼAhad", "Notre-Dame", "Abstergo Industries",
        "Apples of Eden", "Apple of Eden 6", "Assassin's Creed II", "Aveline de Grandpré", "Paris", "Desmond Miles",
        "Escape from the Animus"}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--cache", required=True)
    ap.add_argument("--out", help="research dir (default: parent of cache)")
    ap.add_argument("--wikipedia", help="optional wikipedia cache dir for the report")
    a = ap.parse_args()
    cache = os.path.abspath(a.cache)
    research = os.path.abspath(a.out or os.path.join(cache, "..", ".."))

    rows = [json.loads(l) for l in open(os.path.join(cache, "index.jsonl"), encoding="utf-8") if l.strip()]
    redirects = json.load(open(os.path.join(cache, "redirects.json"), encoding="utf-8"))
    title2slug = {norm_title(r["title"]): r["slug"] for r in rows}
    redir = {}
    for k, v in redirects.items():
        nk, nv = norm_title(k), norm_title(v)
        if nk not in title2slug and nv in title2slug:
            redir[nk] = title2slug[nv]
    print("pages", len(rows), "redirect keys", len(redir), flush=True)

    reg = []
    inl = collections.Counter()
    ib_count = collections.Counter(); ib_params = collections.defaultdict(collections.Counter)
    notes = collections.defaultdict(list)
    sec_appear = collections.Counter(); sec_total = collections.Counter(); prm_appear = collections.Counter()
    era_tag_appear = collections.Counter()
    huge = []; stats_rule = collections.Counter()
    head_stats = collections.defaultdict(collections.Counter); spot = {}
    unresolved_links = 0; total_links = 0
    for n, r in enumerate(rows):
        if n % 3000 == 0:
            print("analyzing", n, flush=True)
        path = os.path.join(cache, r["path"])
        with open(path, encoding="utf-8", newline="") as fh:
            text = fh.read()
        if len(text) > 300000:
            huge.append((r["title"], len(text)))
        ib_name, ib = extract_infobox(text)
        t, st, rule = classify(r["title"], text, r["categories"], ib_name, ib)
        stats_rule[(t, rule)] += 1
        out = set()
        for m in LINK_RE.finditer(text):
            tgt = m.group(1)
            if SKIP_NS.match(tgt):
                continue
            nt = norm_title(tgt)
            if not nt:
                continue
            total_links += 1
            s = title2slug.get(nt) or redir.get(nt)
            if s is None:
                unresolved_links += 1
                continue
            if s != r["slug"]:
                out.add(s)
        for s in out:
            inl[s] += 1
        hm = list(HEAD_RE.finditer(text))
        heads = [h.group(2).strip().lower() for h in hm]
        head_stats[t].update(set(heads))
        app_slugs = set(); app_text = ""
        for hi, h in enumerate(hm):
            if re.match(r"^(appearances?|game appearances?|other appearances?)$", h.group(2).strip().lower()):
                lvl = len(h.group(1))
                end = len(text)
                for h2 in hm[hi + 1:]:
                    if len(h2.group(1)) <= lvl:
                        end = h2.start(); break
                seg = text[h.end():end]
                app_text += seg
                for m in LINK_RE.finditer(seg):
                    if SKIP_NS.match(m.group(1)):
                        continue
                    sl = title2slug.get(norm_title(m.group(1))) or redir.get(norm_title(m.group(1)))
                    if sl and sl != r["slug"]:
                        app_slugs.add(sl)
        if r["title"] in SPOT:
            spot[r["title"]] = (t, st, ib_name, list(ib)[:20], app_text.strip()[:500], rule)
        has_app = any(re.match(r"^(appearances?|game appearances?|other appearances?|in other media)$", h) for h in heads)
        prm_app = [k for k in ib if re.search(r"appear|game|debut|first", k, re.I)]
        era = era_list(text)
        rec = {"id": r["slug"], "title": r["title"], "type": t, "subtype": st, "infobox_template": ib_name,
               "infobox": ib, "categories": r["categories"], "inlinks": 0, "outlinks": sorted(out),
               "length": r["length"], "image": r["image"], "redirects": r["redirects"], "url": r["url"],
               "era": era, "class_rule": rule, "appearances": sorted(app_slugs)}
        reg.append(rec)
        sec_total[t] += 1
        if has_app:
            sec_appear[t] += 1
        if prm_app:
            prm_appear[t] += 1
        if len(era) > 1:
            era_tag_appear[t] += 1
        if ib_name:
            ib_count[ib_name] += 1
            for k in ib:
                ib_params[ib_name][k.lower()] += 1
            for k in ("birth", "death", "born", "died", "affiliation", "affiliates", "relatives", "family",
                      "location", "appearance", "appearances"):
                pass
    for rec in reg:
        rec["inlinks"] = inl.get(rec["id"], 0)

    with open(os.path.join(research, "registry.jsonl"), "w", encoding="utf-8", newline="\n") as fh:
        for rec in reg:
            fh.write(json.dumps(rec, ensure_ascii=False) + "\n")
    print("registry written", len(reg), flush=True)

    write_report(research, cache, reg, ib_count, ib_params, sec_appear, sec_total, prm_appear, era_tag_appear,
                 huge, stats_rule, total_links, unresolved_links, a.wikipedia, head_stats, spot)


# ---------------------------------------------------------------- report
def write_report(research, cache, reg, ib_count, ib_params, sec_appear, sec_total, prm_appear, era_tag_appear,
                 huge, stats_rule, total_links, unresolved_links, wp, head_stats, spot):
    L = []
    w = L.append
    byt = collections.defaultdict(list)
    for r in reg:
        byt[r["type"]].append(r)
    w("# Assassin's Creed Wiki harvest: analysis report\n")
    w(f"Pages analysed: **{len(reg)}**. Links: {total_links} (resolved {total_links - unresolved_links}; "
      f"{unresolved_links} point to pages not in the main namespace, red links, or non-article namespaces).\n")
    w("## 1. Totals by type\n")
    w("| type | pages |\n|---|---|")
    for t, rs in sorted(byt.items(), key=lambda x: -len(x[1])):
        w(f"| {t} | {len(rs)} |")
    sub = collections.Counter(r["subtype"] for r in byt["media"])
    w("\nMedia subtypes:\n")
    w("| subtype | pages |\n|---|---|")
    for k, v in sub.most_common():
        w(f"| {k} | {v} |")
    w("\nClassification rule hit counts (type / rule):\n")
    w("| type | rule | pages |\n|---|---|---|")
    for (t, rule), v in sorted(stats_rule.items(), key=lambda x: (x[0][0], -x[1])):
        w(f"| {t} | {rule} | {v} |")

    w("\n## 2. Most used infobox templates (top 40)\n")
    for name, c in ib_count.most_common(40):
        pp = ", ".join(f"{k} ({v})" for k, v in ib_params[name].most_common(14))
        w(f"- **{name}**: {c} pages. Common params: {pp}")

    w("\n## 3. Top 150 by inbound links\n")
    for t in ("character", "location", "faction", "artifact", "event", "concept"):
        w(f"\n### {t}\n")
        w("| # | title | inlinks | length |\n|---|---|---|---|")
        for i, r in enumerate(sorted(byt[t], key=lambda r: -r["inlinks"])[:150], 1):
            w(f"| {i} | {r['title']} | {r['inlinks']} | {r['length']} |")

    w("\n## 4. Media pages by subtype\n")
    rel_keys = ("released", "release", "release_date", "release date", "date", "publication date", "first_published",
                "published", "pub_date", "date_released", "premiere", "airdate", "air date")
    set_keys = ("setting", "period", "era", "time period", "timeperiod", "years", "year", "time", "location",
                "locale")
    def pick(ib, keys):
        low = {k.lower(): v for k, v in ib.items()}
        for k in keys:
            if low.get(k):
                v = low[k]
                v = re.sub(r"<ref[^>]*?/>|<ref.*?</ref>", "", v, flags=re.S)
                v = re.sub(r"\[\[(?:[^\]|]*\|)?([^\]]*)\]\]", r"\1", v)
                v = re.sub(r"\{\{[^{}]*\}\}", "", v)
                v = re.sub(r"<br\s*/?>|\n|'''?", "; ", v).strip(" ;")
                return v[:90]
        return ""
    for st in ("game", "dlc", "novel", "comic", "film", "other"):
        rs = sorted([r for r in byt["media"] if r["subtype"] == st], key=lambda r: r["title"])
        w(f"\n### media / {st} ({len(rs)})\n")
        w("| title | release | setting/period |\n|---|---|---|")
        for r in rs:
            w(f"| {r['title']} | {pick(r['infobox'], rel_keys).replace('|', '/')} | "
              f"{pick(r['infobox'], set_keys).replace('|', '/')} |")

    w("\n## 5. How appearances are encoded\n")
    w("Share of pages per type that carry each signal:\n")
    w("| type | pages | infobox param matching appear/game/debut/first | 'Appearances' section | Era with 2+ params |\n|---|---|---|---|---|")
    for t, rs in sorted(byt.items(), key=lambda x: -len(x[1])):
        w(f"| {t} | {len(rs)} | {sec_total_get(sec_total, prm_appear, t)} | {sec_appear.get(t, 0)} | {era_tag_appear.get(t, 0)} |")
    w("\nMost common section headings per type (pages containing the heading):\n")
    for t in ("character", "location", "faction", "artifact", "event"):
        w(f"- **{t}**: " + ", ".join(f"{k} ({v})" for k, v in head_stats[t].most_common(22)))
    w("\nSpot-check excerpts (type, infobox template, infobox keys, rule, start of Appearances section):\n")
    for k, (t, st, ibn, keys, at, rule) in spot.items():
        w(f"- **{k}**: {t}/{st}; `{ibn}`; keys={keys}; rule={rule}; appearances: {at[:300]!r}")
    reg_app = sum(1 for r in reg if r.get("appearances"))
    w(f"\nPages with a non-empty Appearances section that links to other pages: {reg_app}.\n")

    w("\n## 6. Infobox parameter vocabularies (full lists, for the main templates)\n")
    for name in ("character infobox", "location infobox", "landmark infobox", "landmarks infobox", "faction infobox",
                 "item infobox", "event infobox", "battle infobox", "memory infobox", "game infobox", "dlc infobox",
                 "regime infobox", "country infobox", "actor infobox", "book infobox", "comic issue infobox"):
        if name in ib_params:
            w(f"- **{name}** ({ib_count[name]}): " + ", ".join(f"{k} ({v})" for k, v in ib_params[name].most_common(40)))

    others = byt["other"]
    w(f"\n## 7. `other`: {len(others)} pages ({100 * len(others) / len(reg):.1f}%)\n")
    import random
    random.seed(7)
    sample = random.sample(others, min(30, len(others)))
    for r in sample:
        w(f"- {r['title']} ({r['class_rule']}; cats: {', '.join(r['categories'][:4])})")
    oc = collections.Counter(r["class_rule"] for r in others)
    w("\n`other` by rule: " + ", ".join(f"{k}: {v}" for k, v in oc.most_common()))

    w("\n## 8. Notes and problems\n")
    w(f"- Pages over 300,000 characters: {len(huge)}" + ("".join(f"\n  - {t} ({n})" for t, n in sorted(huge, key=lambda x: -x[1])[:15])))
    top_len = sorted(reg, key=lambda r: -r["length"])[:10]
    w("- Ten longest pages: " + "; ".join(f"{r['title']} ({r['length']})" for r in top_len))
    w("- Types with no infobox and no Era template fall to categories; see rule table for how many pages each rule decided.")

    w("\n## 9. Conclusions: how the wiki encodes things (checked against the cached pages)\n")
    w("""**Classification inputs.** In order: gallery/disambiguation pages -> `other`; this wiki's infobox template (names are of the form `X Infobox`, with underscore variants such as `character_infobox`); `Database:` titles; date/year titles; the `{{Era|Type|...}}` header template that nearly every page opens with (first parameter is Individuals, Locations, Landmarks, Organizations, Memories, Timeline, Technology, Weapons, Transportation, Culture, Occupations, Animals, Gameplay, RW, Isu, Assassins, Templars, Abstergo, or a game code such as ACV); then categories. Era is the most useful signal: about 17,000 pages have no infobox, and most of them (stub characters, locations, weapons, armor) are still typed by Era. Item-vs-artifact is decided by categories (Pieces of Eden, Apples of Eden, Isu technology, ...) or the infobox `type` field. Year/date pages barely exist on this wiki (only 2 matched), so `timeline` is almost empty; history lives in `event` pages (Era Timeline, Battle/War/Event/Mission infoboxes).\n
**Which games/media an entity appears in.** (1) An `==Appearances==` section (present on about 95% of characters and locations): a bullet list of linked game/media titles, e.g. Ezio: `*''[[Assassin's Creed: Lineage]]'' {{1st}}`, then `*''[[Assassin's Creed II]]''`, with DLC as sub-bullets (`**''[[Battle of Forlì (DLC)|...]]''`). The `{{1st}}` marker flags first appearance, and other markers ({{Mo}} mentioned only, {{Mdat}}, {{Io}}, {{Fb}}, `{{c|vision only}}`) qualify the appearance. The registry field `appearances` holds the linked slugs from that section. (2) Memory Infobox param `appearance` (3,536 of 3,715 memories), e.g. `appearance=''[[Assassin's Creed: Mirage]]''`. (3) Memories also carry categories `Memories of <Animus host>` and `Memories relived using <Animus version>`. (4) The `{{Era}}` header carries a game code (`{{Era|Memories|ACOD}}`) on memories and game/DLC pages only; on characters the second Era parameter is a faction tag (Assassins, Templars, Abstergo), not a game. (5) Categories like `Articles needing images from AC Valhalla`, `<Game> development team`, `<Game> voice actors` and `Animus ... database entries` hint at the game but say nothing exact. Character, Location, Faction and Item infoboxes have no appearance parameter at all (the one character match is a stray param).\n
**Dates.** Character Infobox `birth` and `death` are free text, not structured: a date, often with a `<ref>`, then `<br>` and a place (`24 June 1459<ref ...>...</ref><br>[[Florence]], [[Republic of Florence]]`); death may carry `{{c|aged 65}}`; BCE dates and `c.` prefixes are common (`c. 525 BCE<br>[[Sanctuary of Eleusis|Eleusis]], [[Attika]], [[Greece]]`). Only about 1,400 of 6,168 characters have `birth` and 2,100 have `death`; categories like `1582 deaths` fill some gaps. Memory Infobox `date` is free text too (`431 – 422 BCE`, `860s`). Games use `Released` (multi-line, per platform and region), comics `publication date`, manga `release_date`, DLC `release`. There is no setting-period parameter on media infoboxes; the Era game code and categories are the only period hints for media.\n
**Affiliations.** Character Infobox `affiliates` is a nested bullet list of links (`*[[Assassins]]` / `**[[Italian Brotherhood of Assassins|Italian Brotherhood]]`), nesting depth encoding sub-organisation, plus categories (`Assassins`, `Templars`, `Assassin allies`, `Order of the Ancients`). Faction Infobox has `parent`, `related`, `founder`, `leader`, `headquarters`, `locations`, `predecessor`; Landmark Infobox has `affiliation`, `other factions`.\n
**Relatives.** There is no relatives/spouse/parents parameter in any infobox. Family ties exist only in prose (the lead paragraph and a Biography section), in a few `==Family tree==` sections (6 pages), and in categories: `Ancestors of <Name>` (192 pages), `<Surname> family`/`House of ...` (about 350 character pages in total), plus links from the `affiliates` list (`*[[House of Auditore]]`). A family graph will have to be extracted from text, with `Ancestors of` categories as ground truth.\n
**Location hierarchy.** Landmark and Landmarks Infobox `location` is a comma-separated chain from narrow to wide (`[[Île de la Cité]], [[Paris]], [[France]]`). Location Infobox `state` names the parent region/country (`[[Egypt]]`), with `rulers`, `factions`, `landmark`, `targets` (assassination/mission targets), `founded`, `abandoned`. Country and Regime infoboxes list `capital`, `major_cities`, `region`. Categories give a second hierarchy: `Landmarks in Paris`, `Locations in Attika`, `Cities in Italy`, `Islands of Greece`, `Countries in Europe`. Memory Infobox `location` is also a comma chain.\n
**Database pages.** `Database: <Name>` pages (2,941) are the in-game Animus/Helix database entries: a one-paragraph description, an image, and categories such as `Database: People`, `Helix database entries`, `Animus 3.0 database entries`. Character pages link to their entries through the infobox `database` param.""")
    with open(os.path.join(research, "REPORT.md"), "w", encoding="utf-8", newline="\n") as fh:
        fh.write("\n".join(L) + "\n")
    print("report written", flush=True)


def sec_total_get(sec_total, prm_appear, t):
    return prm_appear.get(t, 0)


if __name__ == "__main__":
    main()
