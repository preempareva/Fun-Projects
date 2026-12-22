# Copies the pit wall into the Fun-Projects repo (14-pit-wall) and pushes, only when something changed.
# Log files are never copied (work tools can drop logs into this folder). The repo's own README.md is kept.
# Run by hand after editing the page, and run by refresh.ps1 after each weekly data update.
$src = Split-Path -Parent $PSScriptRoot
$repo = Join-Path (Split-Path -Parent $src) 'fun-projects'
$dst = Join-Path $repo '14-pit-wall'
$log = Join-Path $PSScriptRoot 'refresh.log'
function Write-Log($m) { Add-Content -Path $log -Value ("{0}  sync: {1}" -f (Get-Date -Format 'yyyy-MM-dd HH:mm'), $m) -Encoding utf8 }

if (-not (Test-Path (Join-Path $repo '.git'))) { Write-Log "repo not found at $repo"; exit 1 }
robocopy $src $dst /E /XF *.log README.md /NFL /NDL /NJH /NJS /NP | Out-Null
if ($LASTEXITCODE -ge 8) { Write-Log "copy failed (robocopy $LASTEXITCODE)"; exit 1 }

Set-Location $repo
git add -- 14-pit-wall
git diff --cached --quiet -- 14-pit-wall
if ($LASTEXITCODE -eq 0) { Write-Log 'no changes'; 'no changes'; exit 0 }
$files = (git diff --cached --name-only -- 14-pit-wall) -join ', '
git commit -q -m "Pit wall: sync from working folder ($(Get-Date -Format 'yyyy-MM-dd'))" -- 14-pit-wall
if ($LASTEXITCODE -ne 0) { Write-Log 'commit failed'; exit 1 }
git push -q origin HEAD
if ($LASTEXITCODE -ne 0) { Write-Log 'push failed'; exit 1 }
$sha = git log -1 --format=%h
Write-Log "pushed $sha ($files)"
"pushed $sha ($files)"
