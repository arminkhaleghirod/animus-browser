"""Order each wave-1 game's main-story memory (mission) pages by following their previous/next links.

Writes research/plan/memories/<game-id>.json:
  { "game", "title", "count", "chains": [[{title, slug, path, date, location, source, length}, ...], ...], "loose": [...] }
A chain is one run of memories linked by previous/next. Games with two leads or branching quests have several.

Usage: python -I tools/plan/memory_chains.py [game-id ...]
"""

from __future__ import annotations

import json
import re
import sys
import unicodedata
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(Path(__file__).resolve().parent))
from candidates import GAMES  # noqa: E402

LINK = re.compile(r"\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|[^\]]*)?\]\]")
TAG = re.compile(r"<ref[^>]*>.*?</ref>|<ref[^>]*/>|<[^>]+>|\{\{[^{}]*\}\}", re.S)


def norm(s: str) -> str:
    s = unicodedata.normalize("NFKD", s)
    s = "".join(c for c in s if not unicodedata.combining(c))
    for q in "’ʼ`´‘":
        s = s.replace(q, "'")
    return " ".join(s.replace("_", " ").lower().split())


def plain(value: str) -> str:
    """Wikitext field to readable text: drop refs and templates, keep link text."""
    value = TAG.sub("", value or "")
    value = re.sub(r"\[\[(?:[^\]|]*\|)?([^\]]*)\]\]", r"\1", value)
    value = value.replace("''", "").replace("<br>", ", ")
    return " ".join(value.split())


def main() -> int:
    sys.stdout.reconfigure(encoding="utf-8")
    wanted = sys.argv[1:] or GAMES
    rows = [json.loads(line) for line in open(ROOT / "research" / "registry.jsonl", encoding="utf-8")]
    by_title = {r["title"]: r for r in rows}
    by_norm: dict[str, dict] = {}
    for r in rows:
        by_norm.setdefault(norm(r["title"]), r)
        for red in r.get("redirects") or []:
            by_norm.setdefault(norm(red), r)
    by_id = {r["id"]: r for r in rows}

    def resolve(title: str) -> dict | None:
        title = title.strip()
        if title[:1].islower():
            title = title[:1].upper() + title[1:]
        return by_title.get(title) or by_norm.get(norm(title))

    def links(value: str) -> list[dict]:
        out = []
        for m in LINK.finditer(value or ""):
            r = resolve(m.group(1))
            if r:
                out.append(r)
        return out

    memories = [r for r in rows if r["type"] == "memory"]
    nxt: dict[str, str] = {}
    prv: dict[str, str] = {}
    game_of: dict[str, str] = {}
    for r in memories:
        box = r.get("infobox") or {}
        for target in links(box.get("next", "")):
            if target["type"] == "memory":
                nxt.setdefault(r["id"], target["id"])
        for target in links(box.get("previous", "")):
            if target["type"] == "memory":
                prv.setdefault(r["id"], target["id"])
        for target in links(box.get("appearance", "")):
            if target["type"] == "media":
                game_of.setdefault(r["id"], target["id"])

    def is_main(r: dict) -> bool:
        return "main" in ((r.get("infobox") or {}).get("type") or "").lower()

    out_dir = ROOT / "research" / "plan" / "memories"
    out_dir.mkdir(parents=True, exist_ok=True)

    for game in wanted:
        g = by_id[game]
        members = {r["id"] for r in memories if is_main(r) and game_of.get(r["id"]) == game}
        # Pull in main memories with no appearance field that sit between members of this game.
        grew = True
        while grew:
            grew = False
            for r in memories:
                if r["id"] in members or not is_main(r) or r["id"] in game_of:
                    continue
                if nxt.get(r["id"]) in members or prv.get(r["id"]) in members:
                    members.add(r["id"])
                    grew = True

        def info(mid: str) -> dict:
            r = by_id[mid]
            box = r.get("infobox") or {}
            return {
                "title": r["title"],
                "slug": r["id"],
                "path": f"research/cache/acwiki/text/{r['id'][:2]}/{r['id']}.wiki",
                "date": plain(box.get("date", "")),
                "location": plain(box.get("location", "")),
                "source": plain(box.get("source", "")),
                "length": r["length"],
            }

        heads = [m for m in members if prv.get(m) not in members and not any(nxt.get(o) == m for o in members)]
        seen: set[str] = set()
        chains: list[list[dict]] = []
        for head in sorted(heads, key=lambda m: by_id[m]["title"]):
            chain, cur = [], head
            while cur and cur in members and cur not in seen:
                seen.add(cur)
                chain.append(info(cur))
                cur = nxt.get(cur)
            if chain:
                chains.append(chain)
        chains.sort(key=len, reverse=True)
        loose = [info(m) for m in sorted(members - seen, key=lambda m: by_id[m]["title"])]
        doc = {
            "game": game,
            "title": g["title"],
            "count": len(members),
            "chains": chains,
            "loose": loose,
        }
        (out_dir / f"{game}.json").write_text(json.dumps(doc, ensure_ascii=False, indent=2), encoding="utf-8")
        chars = sum(by_id[m]["length"] for m in members)
        print(
            f"{game:34s} main memories {len(members):4d}  chains {len(chains):3d} (longest {len(chains[0]) if chains else 0:3d})"
            f"  loose {len(loose):3d}  text {chars // 1000:5d}k chars"
        )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
