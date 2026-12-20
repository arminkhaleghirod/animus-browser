# Take full-page screenshots of app routes with headless Edge, for visual review.
# The interface dev server (port 1420) and the Rust dev bridge (port 1430) must be running.
#
#   powershell -File tools/dev/shots.ps1 -Out <folder> -Routes "/", "/saga" [-Width 1440] [-Height 2400]
#
# Each route is saved as <folder>/<name>-<width>.png.

param(
  [Parameter(Mandatory = $true)][string]$Out,
  [Parameter(Mandatory = $true)][string[]]$Routes,
  [int]$Width = 1440,
  [int]$Height = 2400,
  [string]$Base = "http://localhost:1420/#"
)

$edge = "C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"
if (-not (Test-Path $edge)) { $edge = "C:\Program Files\Microsoft\Edge\Application\msedge.exe" }
if (-not (Test-Path $edge)) { Write-Error "Microsoft Edge was not found."; exit 1 }

New-Item -ItemType Directory -Force $Out | Out-Null
$profileDir = Join-Path $env:TEMP "animus-shots-profile"

foreach ($route in $Routes) {
  $name = ($route -replace '^[/#]+', '' -replace '[^A-Za-z0-9]+', '-').Trim('-')
  if (-not $name) { $name = "home" }
  $file = Join-Path $Out ("{0}-{1}.png" -f $name, $Width)
  $url = $Base + $route
  $argList = @(
    "--headless=new", "--disable-gpu", "--hide-scrollbars", "--no-first-run",
    "--user-data-dir=$profileDir",
    "--window-size=$Width,$Height",
    "--virtual-time-budget=9000",
    "--screenshot=$file",
    $url
  )
  $p = Start-Process -FilePath $edge -ArgumentList $argList -PassThru -WindowStyle Hidden
  if (-not $p.WaitForExit(45000)) { try { $p.Kill() } catch {} ; Write-Output "TIMEOUT $route" ; continue }
  if (Test-Path $file) { Write-Output ("{0}  ->  {1}" -f $route, $file) } else { Write-Output "FAILED  $route" }
}
