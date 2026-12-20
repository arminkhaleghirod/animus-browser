#!/usr/bin/env python3
"""Compare cached wikitext byte length with the wiki's reported page length (prop=info). Self-contained."""
import json, os, sys, time, requests
cache = sys.argv[1]; api = sys.argv[2]; out = sys.argv[3]
s = requests.Session(); s.headers["User-Agent"] = "lore-research/0.1"
rows = [json.loads(l) for l in open(os.path.join(cache, "index.jsonl"), encoding="utf-8")]
bad = []; checked = 0; last = 0
for i in range(0, len(rows), 50):
    chunk = rows[i:i+50]
    for attempt in range(6):
        w = 1.05 - (time.time() - last)
        if w > 0: time.sleep(w)
        last = time.time()
        try:
            r = s.get(api, params={"action": "query", "format": "json", "formatversion": "2", "maxlag": "5",
                                   "prop": "info", "pageids": "|".join(str(c["pageid"]) for c in chunk)}, timeout=60)
            if r.status_code != 200: time.sleep(5 * (attempt + 1)); continue
            j = r.json()
            if "error" in j: time.sleep(5 * (attempt + 1)); continue
            break
        except Exception: time.sleep(5 * (attempt + 1))
    else:
        bad.append({"batch": i, "problem": "request failed"}); continue
    L = {p["pageid"]: (p.get("length"), p.get("lastrevid")) for p in j["query"]["pages"]}
    for c in chunk:
        with open(os.path.join(cache, c["path"]), "rb") as fh: b = len(fh.read())
        ln, rev = L.get(c["pageid"], (None, None))
        checked += 1
        if ln != b:
            bad.append({"pageid": c["pageid"], "title": c["title"], "cached_bytes": b, "api_length": ln,
                        "cached_rev": c["revid"], "api_rev": rev})
    if (i // 50) % 20 == 0: print("checked", checked, "mismatches", len(bad), flush=True)
json.dump(bad, open(out, "w", encoding="utf-8"), indent=1)
print("DONE checked", checked, "mismatches", len(bad), flush=True)
