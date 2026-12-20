"""Split a game's ordered main-story memories into reading batches for the digest swarm.

Reads research/plan/memories/<game-id>.json and writes research/plan/digests/<game-id>/batch-NN.json,
each listing the memory pages one reader should digest, in story order.

Usage: python -I tools/plan/digest_batches.py <game-id> [--max-chars 60000] [--max-pages 12]
Prints the number of batches.
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]


def main() -> int:
    sys.stdout.reconfigure(encoding="utf-8")
    ap = argparse.ArgumentParser()
    ap.add_argument("game")
    ap.add_argument("--max-chars", type=int, default=60000)
    ap.add_argument("--max-pages", type=int, default=12)
    args = ap.parse_args()

    doc = json.loads((ROOT / "research" / "plan" / "memories" / f"{args.game}.json").read_text(encoding="utf-8"))
    out = ROOT / "research" / "plan" / "digests" / args.game
    out.mkdir(parents=True, exist_ok=True)
    for old in out.glob("batch-*.json"):
        old.unlink()

    batches: list[dict] = []

    def flush(pages: list[dict], group: str) -> None:
        if pages:
            batches.append({"group": group, "pages": pages})

    groups = [(f"chain {i + 1} of {len(doc['chains'])}", chain) for i, chain in enumerate(doc["chains"])]
    if doc["loose"]:
        groups.append(("memories with no previous/next links", doc["loose"]))

    for label, pages in groups:
        current: list[dict] = []
        size = 0
        for page in pages:
            if current and (size + page["length"] > args.max_chars or len(current) >= args.max_pages):
                flush(current, label)
                current, size = [], 0
            current.append(page)
            size += page["length"]
        flush(current, label)

    for i, batch in enumerate(batches, start=1):
        spec = {
            "game": doc["game"],
            "title": doc["title"],
            "batch": i,
            "of": len(batches),
            "group": batch["group"],
            "output": f"research/digests/{doc['game']}/{i:02d}.md",
            "pages": batch["pages"],
        }
        (out / f"batch-{i:02d}.json").write_text(json.dumps(spec, ensure_ascii=False, indent=2), encoding="utf-8")

    (ROOT / "research" / "digests" / args.game).mkdir(parents=True, exist_ok=True)
    print(len(batches))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
