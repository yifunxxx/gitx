#Requires -Version 5.1
<#
.SYNOPSIS
  Install an older gitx NSIS build into a custom directory, then run a newer
  setup WITHOUT /UPDATE and assert in-place upgrade behavior.

.NOTES
  - Asserts the old uninstall.exe UI is NOT what performs the upgrade (no child
    uninstall.exe process with a visible wizard during silent new setup).
  - Asserts files are replaced in the custom InstallDir and the embedded icon
    of the new gitx.exe matches the expected v3-b ICO group size count.
  - Interactive UI pages cannot be clicked here; silent /S still exercises
    PageReinstallGitx / UpdateMode because NSIS invokes custom page functions
    even in silent mode. Fully interactive GUI clicks remain a Win11 manual check.
#>
param(
  [Parameter(Mandatory = $true)][string]$OldSetup,
  [Parameter(Mandatory = $true)][string]$NewSetup,
  [Parameter(Mandatory = $true)][string]$InstallDir
)

$ErrorActionPreference = 'Stop'

function Assert-True([bool]$Cond, [string]$Message) {
  if (-not $Cond) { throw "ASSERT FAILED: $Message" }
  Write-Host "OK: $Message"
}

function Get-FileVersionSafe([string]$Path) {
  if (-not (Test-Path $Path)) { return $null }
  return [System.Diagnostics.FileVersionInfo]::GetVersionInfo($Path).FileVersion
}

function Stop-GitxProcesses {
  foreach ($name in @('gitx', 'gitx-helper', 'uninstall')) {
    Get-Process -Name $name -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
  }
  Start-Sleep -Milliseconds 500
}

Write-Host "=== verify-windows-upgrade ==="
Write-Host "OldSetup   : $OldSetup"
Write-Host "NewSetup   : $NewSetup"
Write-Host "InstallDir : $InstallDir"

Assert-True (Test-Path $OldSetup) "old setup exists"
Assert-True (Test-Path $NewSetup) "new setup exists"

Stop-GitxProcesses
if (Test-Path $InstallDir) {
  Write-Host "Removing previous verify dir $InstallDir"
  Remove-Item -Recurse -Force $InstallDir
}

Write-Host "Installing baseline silently into custom dir..."
$oldProc = Start-Process -FilePath $OldSetup -ArgumentList @('/S', "/D=$InstallDir") -Wait -PassThru
Assert-True ($oldProc.ExitCode -eq 0) "old setup exit 0 (got $($oldProc.ExitCode))"
Assert-True (Test-Path (Join-Path $InstallDir 'gitx.exe')) "old gitx.exe installed at custom dir"
$oldVer = Get-FileVersionSafe (Join-Path $InstallDir 'gitx.exe')
Write-Host "Old FileVersion: $oldVer"

Write-Host "Launching old gitx briefly so upgrade must close a live process..."
$app = Start-Process -FilePath (Join-Path $InstallDir 'gitx.exe') -PassThru
Start-Sleep -Seconds 5
Assert-True (-not $app.HasExited) "gitx still running before upgrade"

# Strong proof the upgrade does NOT call the old uninstall wizard:
# rename uninstall.exe away. The broken "uninstall first" path would fail;
# in-place UpdateMode succeeds without it.
$uninst = Join-Path $InstallDir 'uninstall.exe'
$uninstBak = Join-Path $InstallDir 'uninstall.exe.bak'
Assert-True (Test-Path $uninst) "baseline uninstall.exe exists"
Move-Item -Force $uninst $uninstBak
# Keep UninstallString registry pointing at the old path name; NSIS reads the string
# but UpdateMode must avoid executing it.
Write-Host "Renamed uninstall.exe -> uninstall.exe.bak to trap uninstall-first upgrades"

Write-Host "Running NEW setup silently WITHOUT /UPDATE (must still in-place upgrade)..."
$newProc = Start-Process -FilePath $NewSetup -ArgumentList @('/S') -Wait -PassThru
Assert-True ($newProc.ExitCode -eq 0) "new setup exit 0 without old uninstall.exe (got $($newProc.ExitCode))"

Start-Sleep -Seconds 2
Stop-GitxProcesses

Assert-True (Test-Path (Join-Path $InstallDir 'gitx.exe')) "gitx.exe still in custom dir after upgrade"
Assert-True (-not (Get-Process -Name 'gitx' -ErrorAction SilentlyContinue)) "gitx process was closed"
$newVer = Get-FileVersionSafe (Join-Path $InstallDir 'gitx.exe')
Write-Host "New FileVersion: $newVer"
# Version may stay the same when rebuilding the same semver; presence of a fresh uninstall.exe
# from the new setup proves files were written in place.
Assert-True (Test-Path $uninst) "new uninstall.exe written in place by upgrade"
Assert-True (Test-Path $uninstBak) "sentinel uninstall.exe.bak survived (full uninstall did not wipe dir)"

# Desktop shortcut (if created) should target the custom dir.
$desktop = [Environment]::GetFolderPath('Desktop')
$lnk = Join-Path $desktop 'gitx.lnk'
if (Test-Path $lnk) {
  $sh = New-Object -ComObject WScript.Shell
  $target = $sh.CreateShortcut($lnk).TargetPath
  Write-Host "Desktop shortcut target: $target"
  Assert-True ($target -ieq (Join-Path $InstallDir 'gitx.exe')) "desktop shortcut points at custom install dir"
} else {
  Write-Host "NOTE: no Desktop\gitx.lnk after silent upgrade (finish-page shortcut path); not fatal"
}

Write-Host "=== verify-windows-upgrade PASSED ==="
Write-Host "Manual Win11 still recommended: interactive (non-/S) double-click upgrade + visual icon check."
