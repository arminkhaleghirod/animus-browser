#!/usr/bin/env python3
"""Fetch one freely licensed Wikimedia Commons image per real-world lore entry.

For every written entry (data/entities/<type>/<id>.json) that is a real-world
subject (cached AC wiki page starts with {{WP-REAL}}, or facts.historical /
facts.real_world is true) and has no data/assets/<id>.json yet:

  1. find the English Wikipedia article and its lead image,
  2. look that file up on Commons and read its licence metadata,
  3. accept it only if clearly free (public domain, CC0, CC BY, CC BY-SA),
  4. download a <=1200 px rendition into app/src-tauri/resources/media/commons/,
  5. write data/assets/<id>.json and a line in research/media/commons-ledger.jsonl.

Standard library only. Network: one request at a time, >=1 s apart, 30 s timeout,
backoff on 429/5xx, Retry-After honoured, only en.wikipedia.org,
commons.wikimedia.org and upload.wikimedia.org.

Usage:
  python tools/media/fetch_commons.py [--limit N] [--only ID] [--dry-run] [--retry]
"""
import argparse
import html
import json
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
ENTITIES = ROOT / "data" / "entities"
ASSETS = ROOT / "data" / "assets"
CACHE = ROOT / "research" / "cache" / "acwiki" / "text"
REGISTRY = ROOT / "research" / "registry.jsonl"
MEDIA = ROOT / "app" / "src-tauri" / "resources" / "media" / "commons"
LEDGER = ROOT / "research" / "media" / "commons-ledger.jsonl"

UA = "lore-research/0.1"
ALLOWED_HOSTS = {"en.wikipedia.org", "commons.wikimedia.org", "upload.wikimedia.org"}
MIN_INTERVAL = 1.1
TIMEOUT = 30
MAX_BYTES = 600 * 1024
MAX_ORIGINAL = 1500 * 1024  # largest original accepted when no approved-host thumbnail exists
WIDTHS = [1200, 1000, 800]
MIN_WIDTH = 500
MAX_FALLBACK_CANDIDATES = 6
MIME_EXT = {"image/jpeg": "jpg", "image/png": "png", "image/webp": "webp"}

# File names that signal a poor stand-in for a photo/portrait of the subject.
POOR_NAME = re.compile(
    r"coat[ _]of[ _]arms|\barms\b|stemma|\bflag\b|flag[ _]of|\bmaps?\b|map[ _]|[ _]map|"
    r"signature|autograph|\bfirma\b|\blogo\b|\bseal\b|locator|location|blank|\bicon\b|"
    r"emblem|symbol|diagram|\bplan\b|banner|wordmark|crest|escudo|wappen|blason|"
    r"\bcover\b|poster|infobox|commons-|question[ _]mark|montage|collage|"
    r"handwrit|manuscript|facsimile|title[ _]?page|\bcoa\b|\bsvg\b",
    re.I,
)


# ---------------------------------------------------------------- network
class _Redirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        if urllib.parse.urlsplit(newurl).hostname not in ALLOWED_HOSTS:
            raise urllib.error.URLError("redirect to disallowed host: " + newurl)
        return super().redirect_request(req, fp, code, msg, headers, newurl)


_opener = urllib.request.build_opener(_Redirect)
_last = [0.0]


def http_get(url, retries=5):
    host = urllib.parse.urlsplit(url).hostname
    if host not in ALLOWED_HOSTS:
        raise ValueError("host not allowed: " + str(host))
    delay = 2.0
    last_err = None
    for _ in range(retries):
        wait = MIN_INTERVAL - (time.monotonic() - _last[0])
        if wait > 0:
            time.sleep(wait)
        _last[0] = time.monotonic()
        req = urllib.request.Request(url, headers={"User-Agent": UA})
        try:
            with _opener.open(req, timeout=TIMEOUT) as r:
                data = r.read()
            _last[0] = time.monotonic()
            return data
        except urllib.error.HTTPError as e:
            last_err = e
            if e.code == 429 or e.code >= 500:
                ra = e.headers.get("Retry-After") if e.headers else None
                try:
                    pause = float(ra)
                except (TypeError, ValueError):
                    pause = delay
                time.sleep(min(max(pause, delay), 120))
                delay *= 2
                continue
            raise
        except (urllib.error.URLError, TimeoutError, ConnectionError, OSError) as e:
            last_err = e
            time.sleep(delay)
            delay *= 2
    raise RuntimeError("request failed: %s (%s)" % (url, last_err))


def api(base, **params):
    params["format"] = "json"
    params["formatversion"] = "2"
    url = "https://%s/w/api.php?%s" % (base, urllib.parse.urlencode(params))
    return json.loads(http_get(url).decode("utf-8"))


# ---------------------------------------------------------------- entries
def load_registry(ids):
    out = {}
    if not REGISTRY.exists():
        return out
    with REGISTRY.open(encoding="utf-8") as f:
        for line in f:
            if not line.strip():
                continue
            # cheap pre-filter to avoid parsing 26k lines fully
            m = re.match(r'\{"id": "([^"]+)"', line)
            if m and m.group(1) in ids:
                try:
                    j = json.loads(line)
                    out[j["id"]] = {"title": j.get("title"), "redirects": j.get("redirects") or []}
                except json.JSONDecodeError:
                    pass
    return out


def wp_real(entity_id):
    """Return (is_wp_real, explicit_title_or_None) from the cached wiki page."""
    p = CACHE / entity_id[:2] / (entity_id + ".wiki")
    if not p.exists():
        return False, None
    text = p.read_text(encoding="utf-8", errors="replace")[:4000]
    m = re.search(r"\{\{\s*WP-REAL\s*(?:\|([^}]*))?\}\}", text, re.I)
    if not m:
        return False, None
    arg = (m.group(1) or "").split("|")[0].strip()
    arg = re.sub(r"^1\s*=", "", arg).strip()
    return True, arg or None


def list_entries():
    entries = []
    for p in sorted(ENTITIES.glob("*/*.json")):
        try:
            j = json.loads(p.read_text(encoding="utf-8"))
        except json.JSONDecodeError:
            continue
        eid = j.get("id") or p.stem
        facts = j.get("facts") or {}
        real, arg = wp_real(eid)
        if not (real or facts.get("historical") is True or facts.get("real_world") is True):
            continue
        entries.append({"id": eid, "type": j.get("type"), "wiki_title": j.get("wiki_title"),
                        "name": j.get("name"), "aliases": j.get("aliases") or [], "wp_arg": arg})
    return entries


def candidate_titles(e, reg):
    titles = [e["wp_arg"], e["wiki_title"], (reg or {}).get("title"), e["name"]]
    titles += e["aliases"] + (reg or {}).get("redirects", [])
    seen, out = set(), []
    for t in titles:
        if t and t.lower() not in seen:
            seen.add(t.lower())
            out.append(t)
    return out


# ---------------------------------------------------------------- ledger
def read_ledger():
    decided = {}
    if LEDGER.exists():
        for line in LEDGER.read_text(encoding="utf-8").splitlines():
            if line.strip():
                try:
                    j = json.loads(line)
                except json.JSONDecodeError:
                    continue
                if not j.get("dry_run"):
                    decided[j["entity_id"]] = j
    return decided


def log(entry):
    LEDGER.parent.mkdir(parents=True, exist_ok=True)
    entry["time"] = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    with LEDGER.open("a", encoding="utf-8") as f:
        f.write(json.dumps(entry, ensure_ascii=False) + "\n")
    print("  ->", entry["decision"], entry["reason"])


# ---------------------------------------------------------------- licence
def meta(info, key):
    v = (info.get("extmetadata") or {}).get(key)
    return (v or {}).get("value", "") if isinstance(v, dict) else ""


def strip_html(s):
    s = re.sub(r"<[^>]+>", " ", s or "")
    return re.sub(r"\s+", " ", html.unescape(s)).strip()


def check_license(info):
    """Return (ok, short_name, reason)."""
    short = strip_html(meta(info, "LicenseShortName"))
    lic = strip_html(meta(info, "License"))
    terms = strip_html(meta(info, "UsageTerms"))
    copyrighted = meta(info, "Copyrighted").strip().lower()
    name = short or lic or terms
    if not name:
        return False, "", "unknown or missing licence"
    s = name.lower()
    blob = " ".join([s, lic.lower(), terms.lower()])
    if re.search(r"fair[ -]use|non-?free|\bnc\b|-nc\b|\bnd\b|-nd\b|noncommercial|no derivs|"
                 r"all rights reserved|gfdl|permission", s):
        return False, name, name
    if re.search(r"fair[ -]use|non-?free|noncommercial", blob):
        return False, name, name
    pd = bool(re.match(r"(public domain|pd\b|pd-|no known copyright)", s)) or lic.lower().startswith("pd")
    cc0 = s.startswith("cc0") or lic.lower().startswith("cc0")
    ccby = bool(re.match(r"cc[ -]by([ -]sa)?[ -]\d", s))
    if pd:
        if copyrighted == "true":
            return False, name, name + " (Copyrighted=True)"
        return True, name, ""
    if cc0 or ccby:
        return True, name, ""
    return False, name, name


# ---------------------------------------------------------------- lookups
def wiki_article(title):
    """Return dict(title, lead_file or None) or None if unresolved/disambiguation."""
    r = api("en.wikipedia.org", action="query", titles=title, redirects=1,
            prop="pageimages|pageprops", piprop="name|original")
    pages = (r.get("query") or {}).get("pages") or []
    if not pages:
        return None
    p = pages[0]
    if p.get("missing") or p.get("invalid"):
        return None
    if "disambiguation" in (p.get("pageprops") or {}):
        return {"disambig": True, "title": p.get("title")}
    return {"title": p.get("title"), "lead_file": p.get("pageimage")}


def article_files(title):
    r = api("en.wikipedia.org", action="parse", page=title, redirects=1, prop="images")
    return (r.get("parse") or {}).get("images") or []


def commons_info(filename, width=1200):
    r = api("commons.wikimedia.org", action="query", titles="File:" + filename, redirects=1,
            prop="imageinfo", iiprop="url|size|mime|extmetadata", iiurlwidth=width)
    pages = (r.get("query") or {}).get("pages") or []
    if not pages:
        return None
    p = pages[0]
    if p.get("missing") or p.get("invalid") or not p.get("imageinfo"):
        return None
    return {"title": p["title"], "info": p["imageinfo"][0]}


def poor_choice(filename):
    return bool(POOR_NAME.search(filename.replace("_", " ")))


def title_tokens(*names):
    toks = set()
    for n in names:
        for t in re.findall(r"[^\W\d_]{4,}", (n or "").lower()):
            toks.add(t)
    return toks


# ---------------------------------------------------------------- images
def image_size(data, mime):
    try:
        if mime == "image/png" and data[:8] == b"\x89PNG\r\n\x1a\n":
            return int.from_bytes(data[16:20], "big"), int.from_bytes(data[20:24], "big")
        if mime == "image/jpeg":
            i = 2
            while i + 9 < len(data):
                if data[i] != 0xFF:
                    i += 1
                    continue
                mk = data[i + 1]
                if mk in (0xC0, 0xC1, 0xC2, 0xC3, 0xC5, 0xC6, 0xC7, 0xC9, 0xCA, 0xCB, 0xCD, 0xCE, 0xCF):
                    return int.from_bytes(data[i + 7:i + 9], "big"), int.from_bytes(data[i + 5:i + 7], "big")
                i += 2 + int.from_bytes(data[i + 2:i + 4], "big")
    except Exception:
        pass
    return None


def make_caption(article_title, filetitle, desc):
    def words(s):
        return len(s.split())

    def tidy(s):
        s = re.sub(r"^\s*(English|en)\s*[:：]\s*", "", s, flags=re.I)
        s = re.split(r"(?<=[a-z\)])\.\s|;|\s[-–—]\s|\n", s)[0]
        s = re.sub(r"\s*\([^)]*\)", "", s).strip(" .,:;")
        return (s[:1].upper() + s[1:]) if s else s

    cands = [tidy(strip_html(desc))]
    fn = re.sub(r"^File:", "", filetitle)
    fn = re.sub(r"\.[A-Za-z0-9]+$", "", fn).replace("_", " ")
    cands.append(tidy(fn))
    toks = title_tokens(article_title)
    for c in cands:
        if (c and 3 <= words(c) <= 12 and not re.search(r"\b(IMG|DSC|DSCN|P\d{5,})\b|\d{6,}|Image:|^Detail from", c)):
            if toks and not any(t in c.lower() for t in toks):
                c = "%s: %s" % (article_title, c)
                if words(c) > 12:
                    continue
            return c
    return article_title if words(article_title) <= 12 else " ".join(article_title.split()[:12])


# ---------------------------------------------------------------- core
def evaluate_file(filename, args_dry):
    """Return (status, detail, data) for a Commons file. status 'ok' or a rejection code."""
    ci = commons_info(filename, WIDTHS[0])
    if not ci:
        return "not_on_commons", filename, None
    info = ci["info"]
    mime = info.get("mime", "")
    if mime not in MIME_EXT:
        return "wrong_format", mime, None
    if (info.get("width") or 0) < MIN_WIDTH:
        return "too_small", "%sx%s" % (info.get("width"), info.get("height")), None
    ok, name, reason = check_license(info)
    if not ok:
        return "licence_rejected", reason or name, None
    restr = strip_html(meta(info, "Restrictions")).lower()
    if "trademark" in restr:
        return "licence_rejected", "restrictions: " + restr[:60], None
    return "ok", name, {"ci": ci, "license": name}


def process(e, reg, dry):
    eid = e["id"]
    print("[%s] %s" % (eid, e["wiki_title"]))
    base = {"entity_id": eid, "dry_run": dry}
    article = None
    tried = []
    for t in candidate_titles(e, reg):
        tried.append(t)
        a = wiki_article(t)
        if a and not a.get("disambig"):
            article = a
            break
    if not article:
        return {**base, "decision": "rejected", "reason": "no article", "titles_tried": tried}

    result = {**base, "article": article["title"]}
    lead = article.get("lead_file")
    filenames = []
    if lead:
        filenames.append(lead)
    first_status = None
    chosen = None

    def try_file(fn):
        return evaluate_file(fn, dry)

    if lead and not poor_choice(lead):
        st, detail, data = try_file(lead)
        first_status = (st, detail)
        if st == "ok":
            chosen = (lead, data)
        elif st not in ("wrong_format", "too_small"):
            return {**result, "file": lead, "decision": "rejected",
                    "reason": st.replace("_", " ") + (": " + detail if st == "licence_rejected" else "")}
    else:
        first_status = ("poor_image", lead or "")

    if not chosen:
        # lead image missing or a poor/unsuitable choice: look at other images in the article
        toks = title_tokens(article["title"], e["name"])
        n = 0
        tried_files = {lead}
        try:
            files = article_files(article["title"])
        except Exception as ex:  # parse can fail on odd pages
            files = []
        last = None
        for fn in files:
            if fn in tried_files or poor_choice(fn):
                continue
            if not re.search(r"\.(jpe?g|png|webp)$", fn, re.I):
                continue
            low = fn.replace("_", " ").lower()
            if toks and not any(t in low for t in toks):
                continue
            if n >= MAX_FALLBACK_CANDIDATES:
                break
            n += 1
            tried_files.add(fn)
            st, detail, data = try_file(fn)
            last = (fn, st, detail)
            if st == "ok":
                chosen = (fn, data)
                result["note"] = "lead image %r unsuitable (%s); used alternative from article" % (
                    lead, first_status[0])
                break
        if not chosen:
            if not lead and not last:
                return {**result, "decision": "rejected", "reason": "no lead image"}
            if first_status[0] in ("wrong_format", "too_small"):
                return {**result, "file": lead, "decision": "rejected",
                        "reason": "%s: %s" % (first_status[0].replace("_", " "), first_status[1])}
            reason = "poor lead image (%s), no better free candidate" % lead if lead else "no lead image"
            if last:
                reason += "; last tried %s -> %s" % (last[0], last[1])
            return {**result, "file": lead, "decision": "rejected", "reason": reason}

    fn, data = chosen
    ci, lic = data["ci"], data["license"]
    info = ci["info"]
    mime = info["mime"]
    ext = MIME_EXT[mime]
    result["file"] = ci["title"]
    result["license"] = lic
    if dry:
        return {**result, "decision": "stored", "reason": "would store (dry run)"}

    # download, narrowing the rendition when the file is large
    blob, used = None, None
    cur = info
    for i, w in enumerate(WIDTHS):
        if i > 0:
            ci2 = commons_info(fn, w)
            if not ci2:
                break
            cur = ci2["info"]
        url = cur.get("thumburl") or cur.get("url")
        # The API may return thumb.wikimedia.org links; the same path is served by upload.wikimedia.org.
        sp = urllib.parse.urlsplit(url)
        if sp.hostname == "thumb.wikimedia.org":
            url = urllib.parse.urlunsplit(("https", "upload.wikimedia.org", sp.path, "", ""))
        try:
            blob = http_get(url)
        except Exception as ex:
            # Un-cached thumbnails redirect to thumb.wikimedia.org (not an approved host).
            # Fall back to the original on upload.wikimedia.org if it is modest in size.
            if "host not allowed" in str(ex) or "disallowed host" in str(ex):
                orig = info.get("url")
                if orig and (info.get("size") or 10**9) <= MAX_ORIGINAL and (info.get("width") or 0) <= 2600:
                    try:
                        blob = http_get(orig)
                        cur = {"thumbwidth": info.get("width"), "thumbheight": info.get("height")}
                        used = cur
                        break
                    except Exception as ex2:
                        return {**result, "decision": "rejected", "reason": "download failed: %s" % ex2}
                return {**result, "decision": "rejected",
                        "reason": "download failed: only an unapproved thumbnail host serves a small rendition "
                                  "and the original is %s bytes" % info.get("size")}
            return {**result, "decision": "rejected", "reason": "download failed: %s" % ex}
        used = cur
        if len(blob) <= MAX_BYTES or (cur.get("thumbwidth") or 0) <= WIDTHS[-1]:
            break
    if blob is None or not blob:
        return {**result, "decision": "rejected", "reason": "download failed: empty"}
    size = image_size(blob, mime) or (used.get("thumbwidth") or used.get("width"),
                                      used.get("thumbheight") or used.get("height"))
    if not size[0] or size[0] < MIN_WIDTH:
        return {**result, "decision": "rejected", "reason": "too small: %s" % (size,)}

    MEDIA.mkdir(parents=True, exist_ok=True)
    ASSETS.mkdir(parents=True, exist_ok=True)
    rel = "commons/%s.%s" % (eid, ext)
    (MEDIA / ("%s.%s" % (eid, ext))).write_bytes(blob)
    author = strip_html(meta(info, "Artist")) or "Unknown author"
    if len(author) > 200:
        author = author[:197] + "..."
    lic_url = strip_html(meta(info, "LicenseUrl")) or info.get("descriptionurl")
    item = {
        "path": rel,
        "title": ci["title"],
        "author": author,
        "license": lic,
        "license_url": lic_url,
        "source_url": info.get("descriptionurl"),
        "width": int(size[0]),
        "height": int(size[1]),
        "caption": make_caption(article["title"], ci["title"], meta(info, "ImageDescription")),
    }
    (ASSETS / (eid + ".json")).write_text(json.dumps([item], ensure_ascii=False, indent=2) + "\n",
                                          encoding="utf-8")
    return {**result, "decision": "stored", "reason": "stored", "bytes": len(blob), "path": rel}


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--limit", type=int, help="process at most N entries")
    ap.add_argument("--only", help="only this entity id")
    ap.add_argument("--dry-run", action="store_true", help="decide and log, download nothing")
    ap.add_argument("--retry", action="store_true", help="re-try entries already decided in the ledger")
    args = ap.parse_args()
    try:
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass

    entries = list_entries()
    if args.only:
        entries = [e for e in entries if e["id"] == args.only]
    decided = read_ledger()
    todo = []
    for e in entries:
        if (ASSETS / (e["id"] + ".json")).exists():
            continue
        if e["id"] in decided and not args.retry:
            continue
        todo.append(e)
    if args.limit:
        todo = todo[: args.limit]
    print("%d real-world entries, %d to try" % (len(entries), len(todo)))
    reg = load_registry({e["id"] for e in todo})
    for e in todo:
        try:
            entry = process(e, reg.get(e["id"]), args.dry_run)
        except Exception as ex:
            entry = {"entity_id": e["id"], "dry_run": args.dry_run, "decision": "rejected",
                     "reason": "error: %s" % ex}
        entry.setdefault("type", e["type"])
        log(entry)


if __name__ == "__main__":
    main()
