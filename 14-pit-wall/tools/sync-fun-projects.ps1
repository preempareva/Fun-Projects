# Commits and pushes this app's folder (Fun-Projects/14-pit-wall) when something in it changed.
# This folder is the working source; *.log files are ignored by the repo's .gitignore.
# Run by hand after editing the page; refresh.ps1 runs it after each weekly data update.
$app = Split-Path -Parent $PSScriptRoot
$repo = Split-Path -Parent $app
$name = Split-Path -Leaf $app
$log = Join-Path $PSScriptRoot 'refresh.log'
function Write-Log($m) { Add-Content -Path $log -Value ("{0}  sync: {1}" -f (Get-Date -Format 'yyyy-MM-dd HH:mm'), $m) -Encoding utf8 }

Set-Location $repo
git add -- $name
git diff --cached --quiet -- $name
if ($LASTEXITCODE -eq 0) { Write-Log 'no changes'; 'no changes'; exit 0 }
$files = (git diff --cached --name-only -- $name) -join ', '
git commit -q -m "Pit wall: update ($(Get-Date -Format 'yyyy-MM-dd'))" -- $name
if ($LASTEXITCODE -ne 0) { Write-Log 'commit failed'; exit 1 }
git push -q origin HEAD
if ($LASTEXITCODE -ne 0) { Write-Log 'push failed'; exit 1 }
$sha = git log -1 --format=%h
Write-Log "pushed $sha ($files)"
"pushed $sha ($files)"
