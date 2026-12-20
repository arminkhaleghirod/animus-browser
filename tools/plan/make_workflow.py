"""Write the run script for one writing wave.

Reads research/plan/assignments/<name>.args.json ({"name", "entryBatches", "chapters"}) and writes
research/plan/assignments/<name>.workflow.js: the writer workflow (tools/plan/write-lore.workflow.js)
with those arguments built in, so a run can be started, and resumed after an interruption, from the
file alone.

Usage: python -I tools/plan/make_workflow.py <name>
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]


def main() -> int:
    name = sys.argv[1]
    base = (ROOT / "tools" / "plan" / "write-lore.workflow.js").read_text(encoding="utf-8")
    args = json.loads((ROOT / "research" / "plan" / "assignments" / f"{name}.args.json").read_text(encoding="utf-8"))
    assert args["name"] == name, "the args file is for another wave"
    at = base.index("const ROOT = ")
    body = base[:at] + "const ARGS = " + json.dumps(args, ensure_ascii=False) + "\n\n" + base[at:]
    body = body.replace("args.", "ARGS.").replace("name: 'write-lore-v2'", f"name: 'write-lore-{name}'")
    out = ROOT / "research" / "plan" / "assignments" / f"{name}.workflow.js"
    out.write_text(body, encoding="utf-8")
    print(f"{out}: {len(args['entryBatches'])} entry batches, {len(args['chapters'])} chapters")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
