"""Turn a selection from research/plan/wave1.json into writer batches.

Writes research/plan/assignments/<name>/batch-NN.json (one file per writer) and prints a JSON summary
[{ "n": 1, "model": "opus", "label": "...", "entities": 3 }] for the workflow that runs them.

Usage:
  python -I tools/plan/assign.py <name> --titles "Title A;Title B;..."        (explicit list)
  python -I tools/plan/assign.py <name> --game <game-id> --tiers S,A [--types character,location]
Options: --skip-written leaves out entities that already have a file under data/entities.
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]

MAX_CHARS = 170_000
MAX_PER_BATCH = {"character": 3, "media": 1}
DEFAULT_MAX = 4
SOLO_OPUS_CHARS = 150_000


def main() -> int:
    sys.stdout.reconfigure(encoding="utf-8")
    ap = argparse.ArgumentParser()
    ap.add_argument("name")
    ap.add_argument("--titles")
    ap.add_argument("--game")
    ap.add_argument("--tiers", default="S,A")
    ap.add_argument("--types")
    ap.add_argument("--skip-written", action="store_true")
    ap.add_argument("--opus", help="titles (semicolon separated) to give a solo Opus writer")
    args = ap.parse_args()

    plan = json.loads((ROOT / "research" / "plan" / "wave1.json").read_text(encoding="utf-8"))
    entities = plan["entities"]
    by_title = {e["title"]: e for e in entities}

    if args.titles:
        picked = []
        registry = None
        for spec in [t.strip() for t in args.titles.split(";") if t.strip()]:
            # "Title", or "Title=type" to file a page under another type, or "Title=type@tier".
            title, _, rest = spec.partition("=")
            forced_type, _, forced_tier = rest.partition("@")
            title = title.strip()
            if title in by_title and not forced_type:
                picked.append(by_title[title])
                continue
            if registry is None:
                registry = {}
                for line in open(ROOT / "research" / "registry.jsonl", encoding="utf-8"):
                    r = json.loads(line)
                    registry[r["title"]] = r
            row = registry.get(title)
            if row is None:
                print(f"ERROR: {title!r} is neither in the wave-1 plan nor a registry page title", file=sys.stderr)
                return 1
            base = dict(by_title.get(title) or {})
            picked.append(
                {
                    "id": row["id"],
                    "title": row["title"],
                    "type": forced_type.strip() or base.get("type") or row["type"],
                    "tier": forced_tier.strip() or base.get("tier") or "A",
                    "games": base.get("games") or [],
                    "length": row["length"],
                    "inlinks": row["inlinks"],
                    "path": f"research/cache/acwiki/text/{row['id'][:2]}/{row['id']}.wiki",
                    "wikipedia": base.get("wikipedia"),
                    "force_opus": title in set((args.opus or "").split(";")),
                }
            )
    else:
        tiers = set(args.tiers.split(","))
        types = set(args.types.split(",")) if args.types else None
        picked = [
            e
            for e in entities
            if e["tier"] in tiers
            and (types is None or e["type"] in types)
            and (args.game is None or any(g["game"] == args.game for g in e["games"]))
        ]

    if args.skip_written:
        picked = [e for e in picked if not (ROOT / "data" / "entities" / e["type"] / f"{e['id']}.json").exists()]

    def entry(e: dict) -> dict:
        return {
            "id": e["id"],
            "title": e["title"],
            "type": e["type"],
            "tier": e["tier"],
            "source": e["path"],
            "source_chars": e["length"],
            "wikipedia": e.get("wikipedia"),
            "output": f"data/entities/{e['type']}/{e['id']}.json",
            "appears_in": [{"game": g["game"], "role": g.get("role"), "note": g.get("why")} for g in e["games"]],
        }

    batches: list[dict] = []
    pool: dict[str, list[dict]] = {}
    for e in picked:
        solo_opus = e.get("force_opus") or (e["type"] == "character" and e["tier"] == "S") or (
            e["type"] in ("faction", "concept", "artifact") and e["length"] >= SOLO_OPUS_CHARS
        )
        if solo_opus:
            batches.append({"model": "opus", "entities": [entry(e)]})
        elif e["type"] == "media" or e["length"] >= MAX_CHARS:
            batches.append({"model": "sonnet", "entities": [entry(e)]})
        else:
            pool.setdefault(e["type"], []).append(e)

    for typ, items in pool.items():
        items.sort(key=lambda e: -e["length"])
        cap = MAX_PER_BATCH.get(typ, DEFAULT_MAX)
        open_batches: list[dict] = []
        for e in items:
            for b in open_batches:
                if len(b["entities"]) < cap and b["chars"] + e["length"] <= MAX_CHARS:
                    b["entities"].append(entry(e))
                    b["chars"] += e["length"]
                    break
            else:
                open_batches.append({"model": "sonnet", "entities": [entry(e)], "chars": e["length"]})
        for b in open_batches:
            b.pop("chars")
            batches.append(b)

    out = ROOT / "research" / "plan" / "assignments" / args.name
    out.mkdir(parents=True, exist_ok=True)
    for old in out.glob("batch-*.json"):
        old.unlink()
    summary = []
    for n, b in enumerate(batches, start=1):
        b = {"assignment": args.name, "batch": n, "of": len(batches), **b}
        (out / f"batch-{n:02d}.json").write_text(json.dumps(b, ensure_ascii=False, indent=2), encoding="utf-8")
        first = b["entities"][0]
        label = first["id"] if len(b["entities"]) == 1 else f"{first['type']}-{n:02d}"
        summary.append({"n": n, "model": b["model"], "label": label, "entities": len(b["entities"])})
    print(json.dumps(summary))
    print(
        f"{len(picked)} entities in {len(batches)} batches "
        f"({sum(1 for b in batches if b['model'] == 'opus')} opus, {sum(1 for b in batches if b['model'] == 'sonnet')} sonnet)",
        file=sys.stderr,
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
