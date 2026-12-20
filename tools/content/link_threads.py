"""Fill each tour chapter's `threads` list from the written threads.

A release has two chapters, one for its historical story and one for its present-day frame, and a
thread belongs to whichever of them its moments fall in. A thread is listed on a chapter when two of
its moments name the chapter's release and sit on the chapter's side of the frame (present-day
moments are those dated 1980 or later), or when one does and the thread counts that release as a
major appearance. The Isu-era chapter has no release: it lists the threads that start before
recorded history.

Usage: python tools/content/link_threads.py [--data data] [--dry-run]
"""

from __future__ import annotations

import argparse
import json
import re
import sys
import unicodedata
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(Path(__file__).resolve().parent))

ISU_ERA_END = -10000
# A moment dated from this year on belongs to a release's present-day frame, not its historical story.
PRESENT_DAY_FROM = 1980


def key(title: str) -> str:
    """One spelling for a release however it was written: a title, or `id:<slug>`."""
    if title.startswith("id:"):
        return title[3:]
    plain = unicodedata.normalize("NFKD", title)
    plain = "".join(c for c in plain if not unicodedata.combining(c)).lower()
    return re.sub(r"[^a-z0-9]+", "-", plain).strip("-")


def releases(value) -> list[str]:
    """The releases a `media` field names: one title, or a list of them."""
    if isinstance(value, str):
        return [key(value)]
    if isinstance(value, list):
        return [key(v) for v in value if isinstance(v, str)]
    return []


def main() -> int:
    sys.stdout.reconfigure(encoding="utf-8")
    ap = argparse.ArgumentParser()
    ap.add_argument("--data", default=str(ROOT / "data"))
    ap.add_argument("--dry-run", action="store_true")
    args = ap.parse_args()
    data = Path(args.data)

    threads = []
    for path in sorted((data / "entities" / "thread").glob("*.json")):
        doc = json.loads(path.read_text(encoding="utf-8"))
        # (release, "modern" | "historical") -> how many of the thread's moments sit there
        media: dict[tuple[str, str], int] = {}
        for m in doc.get("moments") or []:
            year = m.get("year")
            frame = "modern" if isinstance(year, int) and year >= PRESENT_DAY_FROM else "historical"
            for r in releases(m.get("media")):
                media[(r, frame)] = media.get((r, frame), 0) + 1
        major = set()
        for a in doc.get("appearances") or []:
            if a.get("role") == "major":
                major.update(releases(a.get("media")))
        span = (doc.get("facts") or {}).get("span") or {}
        start = span.get("start")
        if isinstance(start, dict):
            start = start.get("year")
        threads.append({"id": doc["id"], "media": media, "major": major, "start": start})

    changed = 0
    for path in sorted((data / "tour").glob("*.json")):
        doc = json.loads(path.read_text(encoding="utf-8"))
        release = doc.get("media")
        picked: list[tuple[int, str]] = []
        for t in threads:
            if release:
                frame = "modern" if doc.get("kind") == "modern" else "historical"
                weight = t["media"].get((key(release), frame), 0)
                if weight and key(release) in t["major"]:
                    weight += 1
            else:
                weight = 2 if isinstance(t["start"], int) and t["start"] <= ISU_ERA_END else 0
            # One passing mention is not enough to say a chapter advances a thread.
            if weight >= 2:
                picked.append((weight, t["id"]))
        picked.sort(key=lambda p: (-p[0], p[1]))
        new = [f"id:{tid}" for _, tid in picked[:6]]
        if new != (doc.get("threads") or []):
            changed += 1
            print(f"{path.name}: {len(new)} threads")
            if not args.dry_run:
                doc["threads"] = new
                path.write_text(json.dumps(doc, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"{changed} chapters updated, {len(threads)} threads read")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
