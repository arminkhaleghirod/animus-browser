"""Write one candidates sheet per wave-1 game: every registry entry that appears in the game,
most linked first, so a planner can pick the game's cast, places and groups from real page titles.

Usage: python -I tools/plan/candidates.py [--registry research/registry.jsonl] [--out research/plan/candidates]
"""

from __future__ import annotations

import argparse
import collections
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]

# The wave-1 releases, in order of release.
GAMES = [
    "assassin-s-creed",
    "assassin-s-creed-ii",
    "assassin-s-creed-brotherhood",
    "assassin-s-creed-revelations",
    "assassin-s-creed-iii",
    "assassin-s-creed-iii-liberation",
    "assassin-s-creed-iv-black-flag",
    "assassin-s-creed-rogue",
    "assassin-s-creed-unity",
    "assassin-s-creed-syndicate",
    "assassin-s-creed-origins",
    "assassin-s-creed-odyssey",
    "assassin-s-creed-valhalla",
    "assassin-s-creed-mirage",
    "assassin-s-creed-shadows",
]

# How many candidates of each type to list per game.
CAPS = {"character": 170, "location": 110, "faction": 45, "artifact": 30, "event": 40, "concept": 40}


def main() -> int:
    sys.stdout.reconfigure(encoding="utf-8")
    ap = argparse.ArgumentParser()
    ap.add_argument("--registry", default=str(ROOT / "research" / "registry.jsonl"))
    ap.add_argument("--out", default=str(ROOT / "research" / "plan" / "candidates"))
    args = ap.parse_args()

    rows = [json.loads(line) for line in open(args.registry, encoding="utf-8")]
    by_id = {r["id"]: r for r in rows}
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)

    # DLC and expansion pages, grouped under the game whose page links to them or that they link to.
    dlc = [r for r in rows if r["type"] == "media" and r.get("subtype") == "dlc"]

    for game in GAMES:
        g = by_id[game]
        groups: dict[str, list[dict]] = collections.defaultdict(list)
        for r in rows:
            if r["type"] in CAPS and game in (r.get("appearances") or []):
                groups[r["type"]].append(r)
        game_out = set(g.get("outlinks") or [])
        lines = [
            f"# Candidates for {g['title']}",
            "",
            f"Game page: research/cache/acwiki/text/{game[:2]}/{game}.wiki ({g['length']} characters)",
            "",
            "Each line: inbound links | page length | on game page? | exact page title",
            "'on game page' is Y when the game's own article links to the entry.",
            "",
        ]
        for typ, cap in CAPS.items():
            lst = sorted(groups.get(typ, []), key=lambda r: (-(r["id"] in game_out), -r["inlinks"]))[:cap]
            lines.append(f"## {typ} ({len(groups.get(typ, []))} appear in this game; top {len(lst)} shown)")
            lines.append("")
            for r in lst:
                mark = "Y" if r["id"] in game_out else "-"
                lines.append(f"{r['inlinks']:5d} | {r['length']:6d} | {mark} | {r['title']}")
            lines.append("")
        related = [
            r
            for r in dlc
            if game in (r.get("outlinks") or []) and (r["id"] in game_out or r["id"].startswith(game))
        ]
        related.sort(key=lambda r: -r["inlinks"])
        lines.append(f"## expansions and DLC pages linked with this game ({len(related)})")
        lines.append("")
        for r in related[:60]:
            lines.append(f"{r['inlinks']:5d} | {r['length']:6d} | {r['title']}")
        lines.append("")
        (out / f"{game}.md").write_text("\n".join(lines), encoding="utf-8")
        print(f"{game}: " + ", ".join(f"{t} {len(groups.get(t, []))}" for t in CAPS) + f", dlc {len(related)}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
