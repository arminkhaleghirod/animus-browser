"""Merge the per-game world manifests into one wave-1 plan.

Reads research/plan/worlds/*.json and the registry, writes research/plan/wave1.json:
  { "entities": [ {id, title, type, tier, games:[{game, tier, role, why}], length, inlinks, path, wikipedia?} ],
    "expansions": [...], "threads": [...], "modern_day": {game: {...}}, "settings": {game: {...}} }
An entity named by several games takes its best tier. Prints a summary.

Usage: python -I tools/plan/wave1_plan.py
"""

from __future__ import annotations

import collections
import json
import sys
import unicodedata
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(Path(__file__).resolve().parent))
from candidates import GAMES  # noqa: E402

GROUP_TYPE = {
    "characters": "character",
    "locations": "location",
    "factions": "faction",
    "artifacts": "artifact",
    "events": "event",
    "concepts": "concept",
}
RANK = {"S": 0, "A": 1, "B": 2}

# Pages the registry types differently from how the app files them.
TYPE_OVERRIDE = {
    "Altaïr Ibn-La'Ahad's Codex": "artifact",
}

# Wikipedia articles that cover an AC-wiki subject under another title.
WIKIPEDIA_ALIAS = {
    "Ratonhnhaké:ton": "Connor (Assassin's Creed)",
    "Bayek": "Bayek of Siwa",
    "Kassandra": "Alexios and Kassandra",
    "Alexios": "Alexios and Kassandra",
    "Jacob Frye": "Frye twins",
    "Evie Frye": "Frye twins",
}


def norm(s: str) -> str:
    s = unicodedata.normalize("NFKD", s)
    s = "".join(c for c in s if not unicodedata.combining(c))
    for q in "’ʼ`´‘":
        s = s.replace(q, "'")
    return " ".join(s.replace("_", " ").replace(":", "").lower().split())


def main() -> int:
    sys.stdout.reconfigure(encoding="utf-8")
    rows = [json.loads(line) for line in open(ROOT / "research" / "registry.jsonl", encoding="utf-8")]
    by_title = {r["title"]: r for r in rows}
    by_id = {r["id"]: r for r in rows}

    wiki = {}
    for line in open(ROOT / "research" / "cache" / "wikipedia" / "index.jsonl", encoding="utf-8"):
        w = json.loads(line)
        if w.get("length", 0) > 2000:
            wiki[norm(w["title"])] = "research/cache/wikipedia/" + w["path"]

    def wikipedia_for(title: str) -> str | None:
        return wiki.get(norm(WIKIPEDIA_ALIAS.get(title, title)))

    merged: dict[str, dict] = {}
    expansions, threads, modern, settings = [], [], {}, {}

    for game in GAMES:
        path = ROOT / "research" / "plan" / "worlds" / f"{game}.json"
        doc = json.loads(path.read_text(encoding="utf-8"))
        settings[game] = doc.get("setting")
        modern[game] = doc.get("modern_day")
        for exp in doc.get("expansions") or []:
            row = by_title.get(exp["title"])
            expansions.append({"game": game, "title": exp["title"], "id": row["id"] if row else None, "story": exp.get("story"), "why": exp.get("why")})
        for th in doc.get("threads") or []:
            threads.append({"game": game, "idea": th["idea"], "titles": th.get("titles") or []})
        for group, typ in GROUP_TYPE.items():
            for item in doc.get(group) or []:
                row = by_title.get(item["title"])
                if row is None:
                    print(f"WARN  {game}: {item['title']!r} is not a registry title; skipped")
                    continue
                e = merged.setdefault(
                    row["id"],
                    {
                        "id": row["id"],
                        "title": row["title"],
                        "type": TYPE_OVERRIDE.get(row["title"], typ),
                        "registry_type": row["type"],
                        "tier": item["tier"],
                        "games": [],
                        "length": row["length"],
                        "inlinks": row["inlinks"],
                        "path": f"research/cache/acwiki/text/{row['id'][:2]}/{row['id']}.wiki",
                    },
                )
                if RANK[item["tier"]] < RANK[e["tier"]]:
                    e["tier"] = item["tier"]
                e["games"].append({"game": game, "tier": item["tier"], "role": item.get("role"), "why": item.get("why")})
                wp = wikipedia_for(row["title"])
                if wp:
                    e["wikipedia"] = wp

    # The games themselves are wave-1 media entries.
    for game in GAMES:
        row = by_id[game]
        merged[game] = {
            "id": game,
            "title": row["title"],
            "type": "media",
            "registry_type": row["type"],
            "tier": "S",
            "games": [{"game": game, "tier": "S", "role": None, "why": "the release itself"}],
            "length": row["length"],
            "inlinks": row["inlinks"],
            "path": f"research/cache/acwiki/text/{game[:2]}/{game}.wiki",
        }
        wp = wikipedia_for(row["title"]) or wikipedia_for(row["title"].replace(":", ""))
        if wp:
            merged[game]["wikipedia"] = wp

    entities = sorted(merged.values(), key=lambda e: (e["type"], RANK[e["tier"]], -e["inlinks"]))
    plan = {"entities": entities, "expansions": expansions, "threads": threads, "modern_day": modern, "settings": settings}
    out = ROOT / "research" / "plan" / "wave1.json"
    out.write_text(json.dumps(plan, ensure_ascii=False, indent=1), encoding="utf-8")

    counts = collections.Counter((e["type"], e["tier"]) for e in entities)
    chars = collections.Counter()
    for e in entities:
        chars[(e["type"], e["tier"])] += e["length"]
    print(f"{len(entities)} entities in {out.relative_to(ROOT)}")
    print(f"{'type':10s} {'S':>5s} {'A':>5s} {'B':>5s}    source text (k chars) S / A / B")
    for typ in ["character", "location", "faction", "artifact", "event", "concept", "media"]:
        print(
            f"{typ:10s} {counts[(typ, 'S')]:5d} {counts[(typ, 'A')]:5d} {counts[(typ, 'B')]:5d}    "
            f"{chars[(typ, 'S')] // 1000:6d} / {chars[(typ, 'A')] // 1000:6d} / {chars[(typ, 'B')] // 1000:6d}"
        )
    print(f"story expansions: {sum(1 for x in expansions if x['story'])}, thread ideas: {len(threads)}")
    print("S characters:", "; ".join(e["title"] for e in entities if e["type"] == "character" and e["tier"] == "S"))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
