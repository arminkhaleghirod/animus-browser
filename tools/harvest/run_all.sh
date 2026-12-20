#!/bin/bash
R="F:/Desktop/Claude Code/ACbrowser"
PY="$R/tools/.venv/Scripts/python.exe"
"$PY" -I "$R/tools/harvest/harvest.py" --api https://en.wikipedia.org/w/api.php --out "$R/research/cache/wikipedia" --mode category --root "Category:Assassin's Creed" --depth 3 > "$R/research/logs/wikipedia.log" 2>&1
"$PY" -I "$R/tools/harvest/harvest.py" --api https://assassinscreed.fandom.com/api.php --out "$R/research/cache/acwiki" --mode allpages > "$R/research/logs/acwiki.log" 2>&1
