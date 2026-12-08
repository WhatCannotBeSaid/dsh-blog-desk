# Serve this plugin alone on http://127.0.0.1:4811.
#
# Every run resets the debug-web profile to the shipped web template first, so a
# stale copy of another local plugin (radio lab, theme experiments) can never
# leak into the instance; then only dsh-blog-desk is linked in. The model route
# overlay lives in tools/debug-base.yml because the reset deletes profile files.
#
# The junction must be removed BEFORE the reset: replacing a profile whose
# node_modules still links this repository makes the removal walk the junction
# and strip the repository's .git control files (objects and refs survive, HEAD
# and the index do not). Unlinking first keeps the reset inside the profile.
$ErrorActionPreference = 'Stop'

$plugin = Split-Path -Parent $PSScriptRoot
$profileDir = Join-Path $env:USERPROFILE '.dsh\profiles\debug-web'
$port = 4811

# A booted instance treats its working directory as a workspace and rewrites
# file bookkeeping there: boot from a neutral directory so it never adopts the
# repository.
Set-Location $env:USERPROFILE

function Remove-PluginJunctions([string]$directory) {
  if (-not (Test-Path -LiteralPath $directory)) { return }
  Get-ChildItem $directory -Force -Directory -ErrorAction SilentlyContinue |
    Where-Object { $_.LinkType -eq 'Junction' } |
    ForEach-Object {
      cmd /c rmdir "`"$($_.FullName)`""
    }
}

$listener = Get-NetTCPConnection -State Listen -LocalPort $port -ErrorAction SilentlyContinue | Select-Object -First 1
if ($listener) {
  Stop-Process -Id $listener.OwningProcess -Force
  Start-Sleep -Seconds 1
}

# Detach every link into local plugin repositories, then drop the leftovers of
# earlier resets (their `previous` tree still holds the same junctions).
Remove-PluginJunctions (Join-Path $profileDir 'node_modules')
Add-Type -AssemblyName Microsoft.VisualBasic
$profiles = Join-Path $env:USERPROFILE '.dsh\profiles'
Get-ChildItem $profiles -Directory -Force -Filter '.debug-web.staging-*' -ErrorAction SilentlyContinue | ForEach-Object {
  $staging = $_.FullName
  Remove-PluginJunctions (Join-Path $staging 'previous\node_modules')
  try {
    [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteDirectory($staging, 'OnlyErrorDialogs', 'SendToRecycleBin')
  } catch {
    Write-Warning "left the staging copy in place: $staging"
  }
}

dsh --profile debug-web --from-default-profile web --dump-config *> $null

$pkgPath = Join-Path $profileDir 'package.json'
$pkg = Get-Content $pkgPath -Raw | ConvertFrom-Json
$pkg.dependencies | Add-Member -NotePropertyName 'dsh-blog-desk' -NotePropertyValue 'link:C:/Yu/dsh-blog-desk' -Force
if ($pkg.dsh.profile.bundles -notcontains 'dsh-blog-desk') {
  $pkg.dsh.profile.bundles += 'dsh-blog-desk'
}
$pkg | ConvertTo-Json -Depth 10 | Set-Content $pkgPath -Encoding utf8

$link = Join-Path $profileDir 'node_modules\dsh-blog-desk'
if (-not (Test-Path $link)) {
  New-Item -ItemType Junction -Path $link -Target $plugin | Out-Null
}

dsh --profile debug-web --patch (Join-Path $plugin 'tools\debug-base.yml') --port $port --no-open
