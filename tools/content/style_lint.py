"""Style linter for Animus Browser prose (spec section 6).

  python tools/content/style_lint.py <files or folders...>

One line per finding:  LINT  <path>  <field>  <rule>  <what to do>  | "<excerpt>"
Exit code 1 when anything is found. Exempt a rule for a whole file with a top-level
"lint_ok": ["R2: reason"] list (or "R2@/sections/0/body: reason" for one field); exemptions are printed.

Rules: R1 dashes, R2 contrast framing, R3 closers/announcing, R4 run-ups and sayings, R5 triads,
R6 weak verbs (serves as...), R7 significance words, R8 sales words, R9 vague links, R10 trailing -ing
commentary, R11 curly quotes and emoji, R12 talking about the entry; plus Q-long (quote over 14 words),
Q-count (second long quote in one entry) and OPEN (same opening word three sentences running).
"""
from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from lorelib import (DEFAULT_DATA, DEFAULT_REGISTRY, collect_json_files, display_path, file_kind, iter_prose,
                     read_json, scan_authored, sentences, setup_stdout, split_link, strip_markup, LINK_RE, WORD_RE)
from refs import Registry, Resolver

I = re.I
NEG = r"(?:is|was|are|were)\s+not|isn't|wasn't|aren't|weren't"
DET = r"(?:a|an|the|one|his|her|their|its|by|for|in|on|at|to|from|with|about|because|through)"

RULES: list[tuple[str, str, str]] = []  # (rule, regex, message)


def add(rule, pattern, msg, flags=I):
    RULES.append((rule, re.compile(pattern, flags), msg))


# R1
add("R1", "[\u2012\u2013\u2014\u2015]", "dash character: use a comma, colon, parentheses or a new sentence; write ranges as '1476 to 1499'", 0)
add("R1", r"(?<=\s)--(?=\s)|\w--\w", "double hyphen used as a dash: use a comma, colon or new sentence")
add("R1", r"(?<=\s)-(?=\s)", "spaced hyphen used as a dash: use a comma, colon or new sentence")
add("R1", r"(?<![\d-])\d{3,4}-\d{2,4}(?![\d-])", "hyphenated year range: write '1476 to 1499'")
# R2
add("R2", r"\bnot\s+(?:just|merely)\b", "'not just/merely X' contrast: state the point directly")
add("R2", r"\bnot\s+(?:only|simply|solely)\b[^.!?;]*\bbut\b", "'not only X but Y' contrast: state the point directly")
add("R2", rf"\bnot\s+{DET}\b[^.!?;,]{{1,60}}?,?\s+but\s+{DET}\b", "'not X but Y' contrast: state what is true")
add("R2", r"\bnot\s+\w+ly\b[^.!?;,]{0,30}\bbut\s+\w+ly\b", "'not Xly but Yly' contrast: state what is true")
add("R2", rf"\b(?:{NEG})\b[^.!?]{{1,100}}[,;]\s*(?:it|he|she|they|this|that)(?:'s|'re|\s+(?:is|was|are|were))\b", "'isn't X, it's Y' contrast: state what it is")
add("R2", r"\b(?:it|this|that|he|she|they)\s*(?:'s|'re)\s+not\b[^.!?]{1,100}[,;]\s*(?:it|he|she|they|this|that)(?:'s|'re|\s+(?:is|was|are|were))\b", "'it's not X, it's Y' contrast: state what it is")
add("R2", r"\brather\s+than\b", "'rather than' used for contrast: say what happened, then what did not")
add("R2", r",\s+not\s+(?!yet\b|until\b|before\b|long\b|even\b|least\b|always\b|every\b|only\b|just\b|to\b|been\b|having\b|all\b|a\s+single\b)\w+", "', not X' tail: drop the contrast")
# R3
add("R3", r"\b(?:this|that|these|it|which)\s+(?:shows?|showed|illustrates?|illustrated|demonstrates?|demonstrated|exemplif(?:y|ies|ied))\b", "announces what the example showed: delete the sentence or state the fact")
add("R3", r"\b(?:the\s+)?(?:example|episode|incident|case|scene|moment)\s+(?:shows?|showed|illustrates?|demonstrates?)\b", "announces what the example showed: state the fact")
add("R3", r"\bin\s+(?:short|essence|summary|conclusion|the end)\b,?|\bto sum up\b|\ball in all\b|\bultimately,|\bthe (?:takeaway|lesson) (?:is|was)\b", "closer that restates the paragraph: cut it")
# R4
add("R4", r"\blet'?s\b|\bhere'?s\b", "run-up ('Let's', 'Here's'): start with the fact")
add("R4", r"\bit(?:'s| is) worth (?:noting|mentioning|remembering|pointing out)\b|\bworth (?:noting|mentioning)\b|\bit (?:should|must) be noted\b|\bit bears (?:mentioning|repeating)\b|\bneedless to say\b", "run-up ('worth noting'): state the fact")
add("R4", r"\b(?:interestingly|importantly|notably|remarkably|tellingly|crucially),", "run-up adverb: delete it")
add("R4", r"\bat (?:its|their|his|her|the) (?:core|heart)\b|\bthe real (?:question|story|issue|test|point|answer|drama)\b|\bat the end of the day\b|\bwhen it comes to\b|\bmake no mistake\b|\bthe thing about\b|\bin a world\b", "saying that sounds deep: state the plain fact")
add("R4", r"\b(?:is|was|became|remains)\s+the\s+(?:heart|soul|backbone|cornerstone|bedrock|engine|lifeblood|linchpin|crown jewel|beating heart)\s+of\b", "'X is the Y of Z' saying: state the plain fact")
# R6
add("R6", r"\b(?:serves?|served|serving|stands?|stood|standing|functions?|functioned|functioning)\s+as\b", "'serves/stands/functions as': use 'is', 'was' or 'has'")
add("R6", r"\bboasts?\b|\bboasted\b|\bboasting\b", "'boasts': use 'has'")
add("R6", r"\brepresent(?:s|ed|ing)?\s+an?\b", "'represents a': use 'is'")
add("R6", r"\bfeatures\s+(?:a|an|the|some|several|many|two|three|four|five|\d+|his|her|their|its|both|no)\b|\bfeaturing\b|\bfeatured\s+(?:a|an|the|in|prominently)\b|\b(?:to|will|would|can|may|must|does|did)\s+feature\b", "'features' as a verb: use 'has', 'includes' or 'shows'")
# R7
add("R7", r"\bpivotal\b|\bcrucial\b|\btestament\b|\bindelible\b|\bwatershed\b|\bturning point\b|\bset(?:s|ting)? the stage\b|\blegacy that endures\b|\b(?:enduring|lasting) (?:legacy|impact|mark)\b", "significance word: give the fact instead")
add("R7", r"\b(?:key|vital|crucial|pivotal|central|critical|significant)\s+(?:role|part)\b|\bkey (?:figure|moment|player)\b|\bleft an? [\w ]{0,20}mark\b", "significance dressing: say what the subject did")
# R8
add("R8", r"\bvibrant\b|\bstunning(?:ly)?\b|\brenowned\b|\bnestled\b|\biconic\b|\blegendary\b|\btapestry\b|\bintricate(?:ly)?\b|\bdelv(?:e|es|ed|ing)\b|\bshowcas(?:e|es|ed|ing)\b|\bunderscor(?:e|es|ed|ing)\b|\brobust\b", "sales word: use a plain one or cut it")
add("R8", r"\bhighlight(?:s|ed|ing)\b|\b(?:to|will|would|can|may|must|and|that) highlight\b", "'highlight' as a verb: say what the text shows")
add("R8", r"\brich(?:ly)?\s+(?:\w+\s+)?(?:history|tapestry|lore|detail|details|narrative|heritage|culture|story|world|texture|setting|atmosphere|backdrop|legacy|tradition|mythology|characters?|experience)\b|\bricher\s+(?:history|lore|detail)\b", "figurative 'rich': cut it")
add("R8", r"\b(?:political|cultural|social|historical|narrative|moral|religious|strategic|media)\s+landscape\b|\blandscape of\b", "figurative 'landscape': name the thing")
add("R8", r"\brealms?\b", "'realm': use the plain word (literal realms are the exception: use lint_ok)")
add("R8", r"\bbustling\b|\bmyriad\b|\bmultifaceted\b|\bmeticulous(?:ly)?\b|\bunwavering\b|\bbeacon of\b|\bcaptivating\b|\binterplay\b|\bembark(?:s|ed|ing)? on\b", "stock word: use a plain one or cut it")
# R9
add("R9", r"\b(?:associated|connected|tied|linked|affiliated)\s+(?:with|to)\b|\brelated to\b", "vague link: name the relationship (brother, employer, killer, successor)")
# R10
add("R10", r",\s+(?:\w+ly\s+)?(?:highlighting|reflecting|underscoring|showcasing|illustrating|demonstrating|emphasi[sz]ing|symboli[sz]ing|signall?ing|cementing|solidifying|reinforcing|ensuring|contributing|paving|showing|revealing|suggesting|indicating|serving|shaping|echoing|mirroring|underlining|embodying|representing|signifying|reminding|marking|adding)\b", "trailing -ing commentary: end the sentence, or make it a plain sentence with a fact")
add("R10", r",\s+\w+ing\s+(?:his|her|their|its|the|a|an)\s+(?:resolve|status|role|place|importance|significance|legacy|commitment|loyalty|dedication|determination|ambition|skills?|influence|power)\b", "trailing -ing commentary: end the sentence")
# R11
add("R11", "[\u2018\u2019\u201c\u201d\u02bc\u00ab\u00bb]", "curly quote or apostrophe: use straight ' and \"", 0)
add("R11", "[\U0001F000-\U0001FAFF\u2600-\u27BF\u2B50\u2B06\u2B55\uFE0F\u200D\u2705\u274C]", "emoji: remove it", 0)
# R12
add("R12", r"\b(?:this|the following|the above|the below)\s+(?:article|entry|page|profile|summary|overview|chapter|section|paragraphs?)\b|\bas (?:mentioned|noted|discussed|described|stated|seen|covered) (?:above|earlier|before|previously|below)\b|\b(?:see|covered|discussed|described) (?:above|below)\b|\b(?:earlier|later) in this\b|\bin this (?:article|entry|section|chapter)\b", "talks about the entry itself: delete it")

CLOSER_START = re.compile(r"^(?:this|that|it|such|these|those|the (?:result|effect|outcome)|and so|so|either way|in any case)\b", I)
STOP = {"the", "and", "but", "his", "her", "their", "with", "from", "that", "this", "north", "south", "east", "west", "day", "night", "morning",
        "red", "green", "blue", "white", "black", "gold", "silver", "iron", "wood", "stone", "one", "two", "three", "four", "five"}
TRIAD = re.compile(r"\b([A-Za-z]{3,11}), ([A-Za-z]{3,11}),? (?:and|or) ([A-Za-z]{3,11})\b")
ING_TRIAD = re.compile(r"\b(\w+ing), (\w+ing),? (?:and|or) (\w+ing)\b", I)
QUOTE = re.compile(r'"([^"\n]+)"')


def excerpt(t: str, s: int, e: int) -> str:
    a, b = max(0, s - 32), min(len(t), e + 40)
    return ("..." if a else "") + " ".join(t[a:b].split()) + ("..." if b < len(t) else "")


def parse_exempt(items):
    out = []
    for x in items if isinstance(items, list) else []:
        if not isinstance(x, str) or ":" not in x:
            continue
        head, reason = x.split(":", 1)
        head = head.strip()
        scope = None
        if "@" in head:
            head, scope = head.split("@", 1)
        r = re.sub(r"^(?:rule[-\s]*)", "", head.strip(), flags=I).upper()
        if r.isdigit():
            r = "R" + r
        out.append((r, scope, reason.strip()))
    return out


def lint_doc(path: Path, doc: dict, resolver: Resolver | None):
    """Return (findings, exemptions_used). A finding is (pointer, rule, message, excerpt)."""
    kind = file_kind(path, doc) or "entity"
    is_media = resolver.is_media if resolver else None
    found = []
    long_quotes = []  # (pointer, text)
    for ptr, text, role in iter_prose(doc, kind):
        t = strip_markup(text, is_media, bare="Xx", keep_italics=False)
        for rule, rx, msg in RULES:
            for m in rx.finditer(t):
                found.append((ptr, rule, msg, excerpt(t, m.start(), m.end())))
        if role != "prose":
            continue
        # quotes
        for m in QUOTE.finditer(t):
            n = len(WORD_RE.findall(m.group(1)))
            if n > 14:
                found.append((ptr, "Q-long", f"quoted span is {n} words; quote at most 14, paraphrase the rest", excerpt(t, m.start(), m.end())))
            if n >= 6:
                long_quotes.append((ptr, excerpt(t, m.start(), m.end())))
        # R5 triads
        for m in TRIAD.finditer(t):
            ws = m.groups()
            start = m.start() == 0 or t[:m.start()].rstrip().endswith((".", "!", "?", "\n"))
            caps = [w[0].isupper() and not (i == 0 and start) for i, w in enumerate(ws)]
            ws = [w.lower() for w in ws]
            if not any(caps) and all(w not in STOP and not (w.endswith("s") and not w.endswith("ss")) for w in ws):
                found.append((ptr, "R5", "list of three single words, possibly for rhythm: keep it only if there are exactly three real things (then lint_ok)", excerpt(t, m.start(), m.end())))
        for m in ING_TRIAD.finditer(t):
            found.append((ptr, "R5", "three -ing words in a row for rhythm: pick the one that carries the fact", excerpt(t, m.start(), m.end())))
        # one-line closers (last sentence of a paragraph of 3+ sentences)
        for para in re.split(r"\n\s*\n", t):
            ss = sentences(para)
            if len(ss) >= 3:
                last = ss[-1]
                if len(WORD_RE.findall(last)) <= 7 and CLOSER_START.match(last) and not re.search(r"\d", last):
                    found.append((ptr, "R3", "possible one-line closer that restates the paragraph: cut it if it adds no fact", excerpt(last, 0, len(last))))
        # opening words
        t2 = strip_markup(text, is_media, bare="target")
        run, prev = 0, None
        for s in sentences(t2):
            ws = WORD_RE.findall(s)
            w = ws[0].lower() if ws else None
            if w and w == prev:
                run += 1
                if run == 3:
                    found.append((ptr, "OPEN", f'three sentences in a row start with "{ws[0]}": vary the openings', excerpt(s, 0, len(s))))
            else:
                run = 1
            prev = w
    if len(long_quotes) > 1:
        for ptr, ex in long_quotes[1:]:
            found.append((ptr, "Q-count", "more than one quote of 6 or more words in this entry; keep one", ex))
    uniq = {}
    for f in found:
        uniq.setdefault((f[0], f[1], f[3]), f)  # one finding per field, rule and excerpt
    found = list(uniq.values())
    # exemptions
    ex = parse_exempt(doc.get("lint_ok"))
    kept, used = [], {}
    for f in found:
        hit = next((e for e in ex if e[0] == f[1].upper() and (e[1] is None or e[1] == f[0])), None)
        if hit:
            used[hit] = used.get(hit, 0) + 1
        else:
            kept.append(f)
    return kept, used


def main(argv=None) -> int:
    setup_stdout()
    ap = argparse.ArgumentParser(description="Lint prose against spec section 6.")
    ap.add_argument("paths", nargs="*")
    ap.add_argument("--all", action="store_true", help="lint everything under the data folder")
    ap.add_argument("--data", default=str(DEFAULT_DATA))
    ap.add_argument("--registry", default=str(DEFAULT_REGISTRY))
    ap.add_argument("--json", action="store_true")
    a = ap.parse_args(argv)
    targets = list(a.paths) + ([a.data] if a.all else [])
    if not targets:
        ap.error("give files or folders, or --all")
    files = [f for f in collect_json_files(targets) if f.parent.name != "assets"]  # image lists hold credits, not prose
    resolver = None
    rp = Path(a.registry)
    if rp.exists():
        resolver = Resolver(Registry.load(rp, slim=True), scan_authored(Path(a.data)))
    total = 0
    report = []
    for f in files:
        doc, _, err = read_json(f)
        dp = display_path(f)
        if err or not isinstance(doc, dict):
            report.append({"path": dp, "field": "/", "rule": "JSON", "message": err or "top level must be an object", "excerpt": ""})
            total += 1
            continue
        found, used = lint_doc(f, doc, resolver)
        for ptr, rule, msg, ex in found:
            report.append({"path": dp, "field": ptr, "rule": rule, "message": msg, "excerpt": ex})
            total += 1
        for (r, scope, reason), n in used.items():
            report.append({"path": dp, "field": scope or "/", "rule": r, "message": f"EXEMPT ({n} suppressed): {reason}", "excerpt": "", "exempt": True})
    if a.json:
        print(json.dumps({"files": len(files), "findings": total, "items": report}, indent=2, ensure_ascii=False))
    else:
        for r in report:
            if r.get("exempt"):
                print(f"EXEMPT  {r['path']}  {r['field']}  {r['rule']}  {r['message']}")
            else:
                print(f"LINT   {r['path']}  {r['field']}  {r['rule']}  {r['message']}" + (f'  | "{r["excerpt"]}"' if r["excerpt"] else ""))
        print(f"TOTAL {len(files)} files: {total} finding{'s' if total != 1 else ''}")
    return 1 if total else 0


if __name__ == "__main__":
    sys.exit(main())
