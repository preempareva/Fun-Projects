# Weekly refresh for the Ferrari pit wall artifact.
# Fetches the current season from the Jolpica F1 API (tools/build-season.mjs). Only when the data
# changed does it start headless Claude to update the artifact. Log: tools/refresh.log
param([string]$Year = (Get-Date).Year.ToString(), [switch]$Force)

$root = Split-Path -Parent $PSScriptRoot
Set-Location $root
$log = Join-Path $PSScriptRoot 'refresh.log'
function Write-Log($m) { Add-Content -Path $log -Value ("{0}  {1}" -f (Get-Date -Format 'yyyy-MM-dd HH:mm'), $m) -Encoding utf8 }

$line = node tools/build-season.mjs $Year
if ($LASTEXITCODE -ne 0) { Write-Log "build failed for $Year (node exit $LASTEXITCODE)"; exit 1 }
Write-Log $line
if (-not $Force -and $line -notmatch '"changed":true') { exit 0 }

$prompt = @"
The Ferrari pit wall season data in this folder was just refreshed by tools/build-season.mjs. Its summary line:
$line

Your job is to update an artifact; checking alone is not the job. Do this, nothing else:
1. Read the season file named in the summary. If its Ferrari race rows contain any driver code other than LEC and HAM, do not update anything: reply "REVIEW NEEDED: new Ferrari driver codes <codes>" and stop (app.js assumes those two codes).
2. Otherwise you must call the Artifact tool to update the existing artifact https://claude.ai/artifact/CXdjbwxEFRUkRq8ZNNLSwe in place, in ONE publish call: file_path = index.html in this folder, root = this folder, and files listing ALL of style.css, app.js, car3d.js, data/seasons.json, data/circuits.json and every data/season-*.json under their own paths. The files list replaces the artifact's whole file set, so a file left out is deleted from the page. Never create a new artifact, never edit any file, and keep the artifact's title and favicon as they are. No other tools are needed.
3. Reply with one line: UPDATED <new version id from the tool result> or FAILED <reason>, plus "points check ok" if raceSprintSum equals ferrariPoints in the summary, else "points mismatch <sum> vs <table>".
"@

# New circuits on the calendar get their outline first (no-op when nothing is new)
node tools/build-circuits.mjs | Out-Null

# --setting-sources local: no work CLAUDE.md, plugins or hooks in this personal job
$raw = claude -p $prompt --model sonnet --setting-sources local --allowedTools "Read,Glob,Artifact" --output-format json 2>$null
try { $j = $raw | ConvertFrom-Json; $res = $j.result; $den = ($j.permission_denials | ConvertTo-Json -Compress -Depth 4) } catch { $res = ($raw | Out-String); $den = '' }
Write-Log ("claude: " + ($res -replace '\s+', ' ').Trim() + $(if ($den -and $den -ne '[]') { " | denied: $den" } else { '' }))

# Keep the GitHub copy (Fun-Projects/14-pit-wall) in step with the new data
& (Join-Path $PSScriptRoot 'sync-fun-projects.ps1') | Out-Null
