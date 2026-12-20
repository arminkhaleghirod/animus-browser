#!/usr/bin/env python3
"""Polite, resumable MediaWiki harvester (self-contained).

Usage:
  harvest.py --api URL --out DIR --mode allpages
  harvest.py --api URL --out DIR --mode category --root "Category:Assassin's Creed" --depth 3
"""
import argparse, json, os, re, sys, time, unicodedata

import requests

UA = "lore-research/0.1"
MIN_GAP = 1.05
RESERVED = {"con", "prn", "aux", "nul"} | {f"com{i}" for i in range(1, 10)} | {f"lpt{i}" for i in range(1, 10)}

sess = requests.Session()
sess.headers["User-Agent"] = UA
_last = [0.0]
_log = None


def log(*a):
    s = time.strftime("%H:%M:%S ") + " ".join(str(x) for x in a)
    print(s, flush=True)


def api(base, params, tries=8):
    p = {"format": "json", "formatversion": "2", "maxlag": "5"}
    p.update(params)
    delay = 5
    for attempt in range(tries):
        wait = MIN_GAP - (time.time() - _last[0])
        if wait > 0:
            time.sleep(wait)
        _last[0] = time.time()
        try:
            r = sess.get(base, params=p, timeout=60)
        except requests.RequestException as e:
            log("net error", type(e).__name__, "retry in", delay)
            time.sleep(delay); delay = min(delay * 2, 300); continue
        _last[0] = time.time()
        if r.status_code in (429, 500, 502, 503, 504):
            ra = r.headers.get("Retry-After")
            w = float(ra) if ra and ra.replace(".", "").isdigit() else delay
            log("HTTP", r.status_code, "wait", w)
            time.sleep(w); delay = min(delay * 2, 300); continue
        if r.status_code != 200:
            log("HTTP", r.status_code, "giving up on this request")
            return None
        try:
            j = r.json()
        except ValueError:
            log("bad json; retry"); time.sleep(delay); delay = min(delay * 2, 300); continue
        if "error" in j:
            code = j["error"].get("code")
            if code == "maxlag":
                ra = r.headers.get("Retry-After")
                w = float(ra) if ra and ra.replace(".", "").isdigit() else delay
                log("maxlag wait", w); time.sleep(w); delay = min(delay * 2, 300); continue
            log("API error", j["error"])
            return j
        return j
    return None


def slugify(title):
    s = unicodedata.normalize("NFKD", title).lower()
    s = "".join(c for c in s if not unicodedata.combining(c))
    s = re.sub(r"[^a-z0-9]+", "-", s).strip("-")[:80].strip("-")
    if not s:
        s = "page"
    if s in RESERVED:
        s = "x-" + s
    return s


def shard_of(slug):
    return (slug[:2]).ljust(2, "_")


# ---------------- enumeration ----------------
def enum_allpages(base, out):
    f = os.path.join(out, "enum.jsonl")
    done = os.path.join(out, "enum.done")
    if os.path.exists(done):
        return [json.loads(l) for l in open(f, encoding="utf-8")]
    pages = []; cont = {}
    while True:
        j = api(base, {"action": "query", "list": "allpages", "apnamespace": 0,
                       "apfilterredir": "nonredirects", "aplimit": "max", **cont})
        if not j or "query" not in j:
            raise SystemExit("enumeration failed")
        pages += [{"pageid": p["pageid"], "title": p["title"]} for p in j["query"]["allpages"]]
        log("enumerated", len(pages))
        if "continue" in j:
            cont = j["continue"]
        else:
            break
    with open(f, "w", encoding="utf-8") as fh:
        for p in pages:
            fh.write(json.dumps(p, ensure_ascii=False) + "\n")
    open(done, "w").write(str(len(pages)))
    return pages


OFFTOPIC = re.compile(r"(video games? (?:by|developed)|ubisoft (?:studios|montreal|[a-z]+ games)|"
                      r"people|actors|composers|music|soundtrack|albums|songs|"
                      r"2\d\d\d video games|stubs|navigational|templates|lists of|"
                      r"cancelled|cheats|speedrun|esports)", re.I)


def enum_category(base, out, root, depth):
    f = os.path.join(out, "enum.jsonl")
    done = os.path.join(out, "enum.done")
    if os.path.exists(done):
        return [json.loads(l) for l in open(f, encoding="utf-8")]
    seen_cats = set(); pages = {}
    queue = [(root, 0)]
    visited = []
    while queue:
        cat, d = queue.pop(0)
        if cat in seen_cats:
            continue
        seen_cats.add(cat)
        visited.append((cat, d))
        cont = {}
        while True:
            j = api(base, {"action": "query", "list": "categorymembers", "cmtitle": cat,
                           "cmtype": "page|subcat", "cmlimit": "max", **cont})
            if not j or "query" not in j:
                break
            for m in j["query"]["categorymembers"]:
                if m["ns"] == 0:
                    pages[m["pageid"]] = m["title"]
                elif m["ns"] == 14 and d < depth:
                    if OFFTOPIC.search(m["title"]):
                        log("skip offtopic subcat", m["title"])
                    else:
                        queue.append((m["title"], d + 1))
            if "continue" in j:
                cont = j["continue"]
            else:
                break
        log("category", cat, "depth", d, "pages so far", len(pages))
    with open(os.path.join(out, "categories_visited.txt"), "w", encoding="utf-8") as fh:
        for c, d in visited:
            fh.write(f"{d}\t{c}\n")
    with open(f, "w", encoding="utf-8") as fh:
        for pid, t in pages.items():
            fh.write(json.dumps({"pageid": pid, "title": t}, ensure_ascii=False) + "\n")
    open(done, "w").write(str(len(pages)))
    return [{"pageid": k, "title": v} for k, v in pages.items()]


# ---------------- fetching ----------------
def fetch_batch(base, ids):
    """Return dict pageid -> merged page record (may lack content)."""
    merged = {}
    cont = {}
    while True:
        j = api(base, {"action": "query", "pageids": "|".join(map(str, ids)),
                       "prop": "revisions|categories|pageimages|redirects|info",
                       "rvprop": "content|ids|timestamp", "rvslots": "main",
                       "cllimit": "max", "clshow": "!hidden",
                       "piprop": "thumbnail|original|name", "pithumbsize": 800,
                       "rdlimit": "max", "rdprop": "title", "inprop": "url", **cont})
        if not j or "query" not in j:
            break
        for p in j["query"].get("pages", []):
            m = merged.setdefault(p["pageid"] if "pageid" in p else p.get("title"),
                                  {"categories": [], "redirects": []})
            for k in ("title", "fullurl", "thumbnail", "original", "pageimage", "pageid"):
                if k in p:
                    m[k] = p[k]
            for c in p.get("categories", []) or []:
                t = c["title"].split(":", 1)[-1]
                if t not in m["categories"]:
                    m["categories"].append(t)
            for r in p.get("redirects", []) or []:
                if r["title"] not in m["redirects"]:
                    m["redirects"].append(r["title"])
            if p.get("revisions"):
                m["rev"] = p["revisions"][0]
        if "continue" in j:
            cont = j["continue"]
        else:
            break
    return merged


def content_of(rec):
    rev = rec.get("rev")
    if not rev:
        return None
    return rev.get("slots", {}).get("main", {}).get("content")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--api", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--mode", choices=["allpages", "category"], required=True)
    ap.add_argument("--root")
    ap.add_argument("--depth", type=int, default=3)
    a = ap.parse_args()
    out = a.out
    os.makedirs(os.path.join(out, "text"), exist_ok=True)

    pages = enum_allpages(a.api, out) if a.mode == "allpages" else enum_category(a.api, out, a.root, a.depth)
    log("enumeration count", len(pages))

    idx_path = os.path.join(out, "index.jsonl")
    done = {}; used = set()
    if os.path.exists(idx_path):
        for l in open(idx_path, encoding="utf-8"):
            l = l.strip()
            if not l:
                continue
            try:
                r = json.loads(l)
            except ValueError:
                continue  # torn last line; page will be refetched
            if os.path.exists(os.path.join(out, r["path"])):
                done[r["pageid"]] = r
                used.add(r["slug"])
    todo = [p for p in pages if p["pageid"] not in done]
    log("already cached", len(done), "todo", len(todo))
    idx = open(idx_path, "a", encoding="utf-8")
    fails = []

    def store(pid, title, rec):
        text = content_of(rec)
        slug = slugify(rec.get("title", title))
        if slug in used:
            slug = f"{slug[:70].strip('-')}-{pid}"
        used.add(slug)
        rel = f"text/{shard_of(slug)}/{slug}.wiki"
        full = os.path.join(out, rel)
        os.makedirs(os.path.dirname(full), exist_ok=True)
        with open(full, "w", encoding="utf-8", newline="") as fh:
            fh.write(text)
        rev = rec["rev"]
        img = None
        if rec.get("thumbnail") or rec.get("original"):
            img = {"thumb": (rec.get("thumbnail") or {}).get("source"),
                   "original": (rec.get("original") or {}).get("source"),
                   "name": rec.get("pageimage")}
        row = {"pageid": pid, "title": rec.get("title", title), "slug": slug, "path": rel,
               "revid": rev.get("revid"), "timestamp": rev.get("timestamp"), "length": len(text),
               "categories": rec["categories"], "redirects": rec["redirects"], "image": img,
               "url": rec.get("fullurl")}
        idx.write(json.dumps(row, ensure_ascii=False) + "\n")
        idx.flush()
        done[pid] = row

    def pass_over(items, size):
        missing = []
        for i in range(0, len(items), size):
            chunk = items[i:i + size]
            got = fetch_batch(a.api, [p["pageid"] for p in chunk])
            for p in chunk:
                rec = got.get(p["pageid"])
                if rec and content_of(rec) is not None:
                    store(p["pageid"], p["title"], rec)
                else:
                    missing.append(p)
            if size == 50 and (i // 50) % 10 == 0:
                log(f"progress {len(done)}/{len(pages)} (missing so far {len(missing)})")
        return missing

    miss = pass_over(todo, 50)
    if miss:
        log("refetch smaller batches:", len(miss)); miss = pass_over(miss, 10)
    if miss:
        log("refetch singly:", len(miss)); miss = pass_over(miss, 1)
    for p in miss:
        fails.append({"pageid": p["pageid"], "title": p["title"], "reason": "no wikitext after single refetch"})
    idx.close()
    fp = os.path.join(out, "failures.jsonl")
    with open(fp, "w", encoding="utf-8") as fh:
        for r in fails:
            fh.write(json.dumps(r, ensure_ascii=False) + "\n")

    # redirects.json
    rd = {}
    for r in done.values():
        for t in r["redirects"]:
            rd[t] = r["title"]
    with open(os.path.join(out, "redirects.json"), "w", encoding="utf-8") as fh:
        json.dump(rd, fh, ensure_ascii=False)
    log(f"DONE enumerated={len(pages)} cached={len(done)} failed={len(fails)} redirects={len(rd)}")


if __name__ == "__main__":
    main()
