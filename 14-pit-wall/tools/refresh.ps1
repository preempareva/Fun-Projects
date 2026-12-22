# Weekly data refresh for the Ferrari pit wall (Fun-Projects/14-pit-wall).
# Fetches the current season from the Jolpica F1 API (tools/build-season.mjs) and any new circuit
# outlines (tools/build-circuits.mjs). Only when the season data changed does it commit and push
# the folder to Fun-Projects. Nothing is published anywhere else. Log: tools/refresh.log
param([string]$Year = (Get-Date).Year.ToString(), [switch]$Force)

$root = Split-Path -Parent $PSScriptRoot
Set-Location $root
$log = Join-Path $PSScriptRoot 'refresh.log'
function Write-Log($m) { Add-Content -Path $log -Value ("{0}  {1}" -f (Get-Date -Format 'yyyy-MM-dd HH:mm'), $m) -Encoding utf8 }

$line = node tools/build-season.mjs $Year
if ($LASTEXITCODE -ne 0) { Write-Log "build failed for $Year (node exit $LASTEXITCODE)"; exit 1 }
Write-Log $line
if (-not $Force -and $line -notmatch '"changed":true') { exit 0 }

# New circuits on the calendar get their outline (no-op when nothing is new)
node tools/build-circuits.mjs | Out-Null

# app.js assumes Ferrari's drivers are LEC and HAM; flag a new line-up for a manual update
try {
  $file = ($line | ConvertFrom-Json).file
  $codes = (Get-Content $file -Raw -Encoding utf8 | ConvertFrom-Json).races.ferrari | Where-Object { $_.code } | ForEach-Object { $_.code } | Sort-Object -Unique
  $new = $codes | Where-Object { $_ -notin 'LEC', 'HAM' }
  if ($new) { Write-Log ("REVIEW NEEDED: new Ferrari driver codes " + ($new -join ',')) }
} catch { Write-Log "driver check skipped: $($_.Exception.Message)" }

# Commit and push the new data to Fun-Projects
& (Join-Path $PSScriptRoot 'sync-fun-projects.ps1') | Out-Null
