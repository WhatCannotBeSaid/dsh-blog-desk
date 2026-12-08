# Serve this plugin alone on http://127.0.0.1:4811.
#
# Every run resets the debug-web profile to the shipped web template first, so a
# stale copy of another local plugin (radio lab, theme experiments) can never
# leak into the instance; then only dsh-blog-desk is linked in. The model route
# overlay lives in tools/debug-base.yml because the reset deletes profile files.
$ErrorActionPreference = 'Stop'

# A booted instance treats its working directory as a workspace and rewrites
# file bookkeeping there: starting it with this repository as cwd removed .git
# control files (HEAD, config, index) while history objects survived. Boot from
# a neutral directory so the instance never adopts the repository.
Set-Location $env:USERPROFILE

$plugin = Split-Path -Parent $PSScriptRoot
$profileDir = Join-Path $env:USERPROFILE '.dsh\profiles\debug-web'
$port = 4811

$listener = Get-NetTCPConnection -State Listen -LocalPort $port -ErrorAction SilentlyContinue | Select-Object -First 1
if ($listener) {
  Stop-Process -Id $listener.OwningProcess -Force
  Start-Sleep -Seconds 1
}

dsh --profile debug-web --from-default-profile web --dump-config *> $null

# The reset cannot remove the old profile while it still holds junctions to
# local plugins, so it leaves one staging copy behind. Unlink those junctions
# (rmdir on a junction removes the link only) and recycle the leftover.
Add-Type -AssemblyName Microsoft.VisualBasic
$profiles = Join-Path $env:USERPROFILE '.dsh\profiles'
Get-ChildItem $profiles -Directory -Force -Filter '.debug-web.staging-*' -ErrorAction SilentlyContinue | ForEach-Object {
  $staging = $_.FullName
  $modules = Join-Path $staging 'previous\node_modules'
  if (Test-Path $modules) {
    Get-ChildItem $modules -Force -Directory | Where-Object LinkType -eq 'Junction' | ForEach-Object {
      cmd /c rmdir "`"$($_.FullName)`""
    }
  }
  try {
    [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteDirectory($staging, 'OnlyErrorDialogs', 'SendToRecycleBin')
  } catch {
    Write-Warning "left the staging copy in place: $staging"
  }
}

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
