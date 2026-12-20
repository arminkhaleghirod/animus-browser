"""Repair relations on release (media) entries.

Writers used the family kind "relative-of" for "a related release". This rewrites it to "related-to"
when the target is another release, and drops relations from a release to a non-release (its cast and
places are recorded by their own appearances).

Usage: python tools/content/fix_media_relations.py [--dry-run]
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(Path(__file__).resolve().parent))

from lorelib import scan_authored  # noqa: E402
from refs import Registry, Resolver  # noqa: E402

KEEP_TO_NON_RELEASE = {"created-by", "occurred-at", "about"}


def main() -> int:
    sys.stdout.reconfigure(encoding="utf-8")
    dry = "--dry-run" in sys.argv
    data = ROOT / "data"
    resolver = Resolver(Registry.load(ROOT / "research" / "registry.jsonl", slim=True), scan_authored(data))
    changed = 0
    for path in sorted((data / "entities" / "media").glob("*.json")):
        doc = json.loads(path.read_text(encoding="utf-8"))
        out, renamed, dropped = [], 0, 0
        for r in doc.get("relations") or []:
            to_release = resolver.is_media(r.get("to", ""))
            kind = r.get("kind")
            if kind == "relative-of":
                if to_release:
                    r = {**r, "kind": "related-to"}
                    renamed += 1
                else:
                    dropped += 1
                    continue
            elif not to_release and kind not in KEEP_TO_NON_RELEASE and resolver.resolve(r.get("to", "")) is not None:
                dropped += 1
                continue
            out.append(r)
        if renamed or dropped:
            changed += 1
            print(f"{path.name}: {renamed} renamed to related-to, {dropped} dropped")
            if not dry:
                doc["relations"] = out
                path.write_text(json.dumps(doc, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"{changed} release files changed")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
