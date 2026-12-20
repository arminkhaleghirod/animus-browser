"""Check a per-game world manifest (research/plan/worlds/<game-id>.json) against the registry.

Usage: python -I tools/plan/check_world.py research/plan/worlds/<game-id>.json
Exit code 0 when clean, 1 when there are errors. Every title must be an exact registry page title
(a redirect is accepted and reported with the title it points to).
"""

from __future__ import annotations

import difflib
import json
import sys
import unicodedata
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
REGISTRY = ROOT / "research" / "registry.jsonl"

CAPS = {
    "characters": {"S": 4, "A": 14, "B": 26},
    "locations": {"A": 8, "B": 14},
    "factions": {"A": 4, "B": 6},
    "artifacts": {"A": 3, "B": 5},
    "events": {"A": 4, "B": 6},
    "concepts": {"A": 3, "B": 5},
}
TYPE_OF = {
    "characters": "character",
    "locations": "location",
    "factions": "faction",
    "artifacts": "artifact",
    "events": "event",
    "concepts": "concept",
}
ROLES = {"protagonist", "antagonist", "major", "supporting"}
EXTENTS = {"none", "framing", "brief", "moderate", "substantial"}


def norm(s: str) -> str:
    s = unicodedata.normalize("NFKD", s)
    s = "".join(c for c in s if not unicodedata.combining(c))
    for q in "’ʼ`´‘":
        s = s.replace(q, "'")
    return " ".join(s.replace("_", " ").lower().split())


def main() -> int:
    sys.stdout.reconfigure(encoding="utf-8")
    if len(sys.argv) != 2:
        print(__doc__)
        return 1
    path = Path(sys.argv[1])
    try:
        doc = json.loads(path.read_text(encoding="utf-8"))
    except Exception as exc:  # noqa: BLE001
        print(f"ERROR  cannot read {path}: {exc}")
        return 1

    by_title, by_redirect, by_norm = {}, {}, {}
    for line in open(REGISTRY, encoding="utf-8"):
        r = json.loads(line)
        by_title[r["title"]] = r
        by_norm.setdefault(norm(r["title"]), r)
        for red in r.get("redirects") or []:
            by_redirect.setdefault(red, r)
    by_id = {r["id"]: r for r in by_title.values()}

    errors: list[str] = []
    warns: list[str] = []

    game = by_id.get(doc.get("game", ""))
    if not game:
        errors.append(f"game: {doc.get('game')!r} is not a registry id")
    if path.stem != doc.get("game"):
        errors.append(f"file name must be <game id>.json, got {path.name} for game {doc.get('game')!r}")

    def check_title(where: str, title, want_type: str | None) -> None:
        if not isinstance(title, str) or not title.strip():
            errors.append(f"{where}: title is missing")
            return
        row = by_title.get(title)
        if row is None and title in by_redirect:
            row = by_redirect[title]
            errors.append(f"{where}: {title!r} is a redirect. Use the page title {row['title']!r}")
            return
        if row is None:
            near = by_norm.get(norm(title))
            if near is not None:
                errors.append(f"{where}: {title!r} does not match exactly. Use {near['title']!r}")
                return
            pool = [t for t, r in by_title.items() if want_type is None or r["type"] == want_type]
            close = difflib.get_close_matches(title, pool, n=3, cutoff=0.6)
            hint = f" Close matches: {close}" if close else ""
            errors.append(f"{where}: no registry page titled {title!r}.{hint}")
            return
        if want_type and row["type"] != want_type:
            warns.append(f"{where}: {title!r} is typed {row['type']!r} in the registry, listed here under {want_type}")
        if game and game["id"] not in (row.get("appearances") or []) and row["id"] not in (game.get("outlinks") or []):
            warns.append(f"{where}: {title!r} is not recorded as appearing in this game. Check it belongs here")

    for group, caps in CAPS.items():
        items = doc.get(group)
        if not isinstance(items, list):
            errors.append(f"{group}: must be a list")
            continue
        seen: set[str] = set()
        counts = {t: 0 for t in caps}
        for i, item in enumerate(items):
            where = f"{group}[{i}]"
            if not isinstance(item, dict):
                errors.append(f"{where}: must be an object")
                continue
            title = item.get("title")
            check_title(where, title, TYPE_OF[group])
            if isinstance(title, str):
                if title in seen:
                    errors.append(f"{where}: {title!r} is listed twice")
                seen.add(title)
            tier = item.get("tier")
            if tier not in caps:
                errors.append(f"{where}: tier must be one of {sorted(caps)}, got {tier!r}")
            else:
                counts[tier] += 1
            if group == "characters" and item.get("role") not in ROLES:
                errors.append(f"{where}: role must be one of {sorted(ROLES)}, got {item.get('role')!r}")
            why = item.get("why")
            if not isinstance(why, str) or not why.strip():
                errors.append(f"{where}: why is missing")
            elif len(why.split()) > 16:
                warns.append(f"{where}: why is longer than 16 words")
        for tier, cap in caps.items():
            if counts[tier] > cap:
                errors.append(f"{group}: {counts[tier]} entries at tier {tier}, the cap is {cap}")
        if group == "characters" and counts.get("S", 0) == 0:
            errors.append("characters: no tier S entry (the playable lead must be S)")

    md = doc.get("modern_day")
    if not isinstance(md, dict):
        errors.append("modern_day: must be an object")
    else:
        if md.get("extent") not in EXTENTS:
            errors.append(f"modern_day.extent must be one of {sorted(EXTENTS)}")
        if not isinstance(md.get("playable"), bool):
            errors.append("modern_day.playable must be true or false")
        if md.get("lead"):
            check_title("modern_day.lead", md["lead"], "character")
        for i, t in enumerate(md.get("characters") or []):
            check_title(f"modern_day.characters[{i}]", t, "character")

    for i, item in enumerate(doc.get("expansions") or []):
        if not isinstance(item, dict):
            errors.append(f"expansions[{i}]: must be an object")
            continue
        check_title(f"expansions[{i}]", item.get("title"), "media")
        if not isinstance(item.get("story"), bool):
            errors.append(f"expansions[{i}].story must be true or false")

    for i, item in enumerate(doc.get("threads") or []):
        if not isinstance(item, dict) or not isinstance(item.get("idea"), str):
            errors.append(f"threads[{i}]: must be an object with an idea")
            continue
        for j, t in enumerate(item.get("titles") or []):
            check_title(f"threads[{i}].titles[{j}]", t, None)

    setting = doc.get("setting")
    if not isinstance(setting, dict) or not isinstance(setting.get("start"), int) or not isinstance(setting.get("end"), int):
        errors.append("setting: needs integer start and end years (BCE negative)")

    for e in errors:
        print("ERROR ", e)
    for w in warns:
        print("WARN  ", w)
    print(f"{path.name}: {len(errors)} errors, {len(warns)} warnings")
    return 1 if errors else 0


if __name__ == "__main__":
    raise SystemExit(main())
