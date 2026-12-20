# Rebuilds the lore database the app ships with, from the JSON files under data/.
#
#   powershell -NoProfile -ExecutionPolicy Bypass -File tools\rebuild-lore.ps1
#   powershell -NoProfile -ExecutionPolicy Bypass -File tools\rebuild-lore.ps1 -Images   # also fetch free images
#
# Steps: repair release links, link threads to chapters, validate, lint the prose, build the
# database beside the live one, then swap it in. The swap fails if the app or the dev bridge
# has the database open: close them and run again (the freshly built file is kept).

param(
  [switch]$Images,
  [int]$Wave = 1
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

function Step([string]$name, [scriptblock]$run) {
  Write-Host ""
  Write-Host "== $name"
  & $run
  if ($LASTEXITCODE -ne 0) { throw "$name failed (exit $LASTEXITCODE)" }
}

# -I keeps Python from loading code out of the data folders it reads.
Step "Repair links between releases" { python -I tools/content/fix_media_relations.py }
Step "Link threads to the chapters they run through" { python -I tools/content/link_threads.py }

Write-Host ""
Write-Host "== Validate every lore file"
python -I tools/content/validate.py --all --quiet
if ($LASTEXITCODE -ne 0) { throw "Validation found errors. Fix them (or the file) before building." }

Write-Host ""
Write-Host "== Lint the prose (warnings do not stop the build)"
python -I tools/content/style_lint.py --all | Select-Object -Last 4
$global:LASTEXITCODE = 0

if ($Images) {
  Step "Fetch free images for real-world entries (Wikimedia only)" { python -I tools/media/fetch_commons.py }
}

$live = "app/src-tauri/resources/lore.db"
$next = "app/src-tauri/resources/lore.next.db"
Step "Build the database" { python -I tools/content/build_db.py --records --wave $Wave --out $next }

try {
  Move-Item -LiteralPath $next -Destination $live -Force
  Write-Host ""
  Write-Host "Done: $live"
} catch {
  Write-Host ""
  Write-Host "Built $next, but $live is in use. Close the Animus Browser and the dev bridge, then run:"
  Write-Host "  Move-Item -LiteralPath '$next' -Destination '$live' -Force"
  exit 1
}
