# Tests of stop-tree.ps1, and of what run-as-standard-user.ps1 says when a test is
# ended from outside (GRE-10693). The first part uses a fake process table and runs
# anywhere; the last part needs the Windows CI runner.
#
#   powershell -NoProfile -ExecutionPolicy Bypass -File scripts\windows\stop-tree.test.ps1
$ErrorActionPreference = "Stop"
. (Join-Path $PSScriptRoot "stop-tree.ps1")
$failed = 0
function Expect([bool]$Ok, [string]$What) {
  if ($Ok) { Write-Output "ok: $What" } else { Write-Output "FAIL: $What"; $script:failed++ }
}

# The fake process table. These stand in for the real commands in every function below.
$rows = @()
$killed = @()
function Row([int]$Id, [int]$Parent, [int]$Started) {
  [pscustomobject]@{ ProcessId = $Id; ParentProcessId = $Parent; CreationDate = ([datetime]"2027-01-02").AddSeconds($Started) }
}
function Get-CimInstance([string]$ClassName) { $script:rows }
function Stop-Process([int]$Id, [switch]$Force, $ErrorAction) { $script:killed += $Id; $script:rows = @($script:rows | Where-Object { $_.ProcessId -ne $Id }) }
function Start-Sleep([int]$Seconds) {}

# Stop-Tree as installer-smoke.ps1 had it until GRE-10693: parent numbers only.
function Stop-TreeByNumber([int]$RootId) {
  $tree = @{ $RootId = $true }
  for ($i = 0; $i -lt 10; $i++) {
    $all = @(Get-CimInstance Win32_Process)
    do {
      $grew = $false
      foreach ($p in $all) {
        if (-not $tree.ContainsKey([int]$p.ProcessId) -and $tree.ContainsKey([int]$p.ParentProcessId)) { $tree[[int]$p.ProcessId] = $true; $grew = $true }
      }
    } while ($grew)
    $alive = @($all | Where-Object { $tree.ContainsKey([int]$_.ProcessId) })
    if ($alive.Count -eq 0) { return }
    $alive | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
    Start-Sleep -Seconds 1
  }
}

# The test ($PID) was started by $cmd. What started $cmd has ended, and its number,
# $reused, now belongs to a process of the hub.
$cmd = $PID + 1; $reused = $PID + 2; $hub = $PID + 3; $postgres = $PID + 4; $other = $PID + 5
function ResetTable {
  $script:killed = @()
  $script:rows = @((Row $cmd $reused 10), (Row $PID $cmd 20), (Row $other 1 25), (Row $hub $PID 30), (Row $reused $hub 40), (Row $postgres $reused 50))
}
$hubTree = "$((@($hub, $reused, $postgres) | Sort-Object) -join ' ')"

ResetTable
Stop-TreeByNumber $hub
Expect ($killed[0] -eq $cmd -and $killed -contains $PID) "the old function ends the test and its cmd.exe, before the hub, when a hub process has a reused number"

ResetTable
$left = @(Stop-TreeNotSelf $hub)
Expect ("$(($killed | Sort-Object) -join ' ')" -eq $hubTree) "the new function ends the hub's processes and nothing else (ended: $killed)"
Expect ($left.Count -eq 0) "nothing of the hub is left"

# Start times do not help when the test really is in the tree.
ResetTable
$null = Stop-Tree $cmd
Expect ($killed -contains $PID) "Stop-Tree alone ends the test when the test is in the tree"
ResetTable
$null = Stop-TreeNotSelf $cmd
Expect ($killed.Count -eq 0) "Stop-TreeNotSelf does not end the test or its parents (ended: $killed)"

ResetTable
$own = Get-OwnChain $rows
Expect ($own.Count -eq 2 -and $own[$PID] -and $own[$cmd]) "a hub process with the number of an ended parent is not one of the test's parents"

# For real, on the CI runner: a command that ends itself as the old function did.
if ($env:GITHUB_ACTIONS -and $env:OS -eq "Windows_NT") {
  Remove-Item Function:\Get-CimInstance, Function:\Stop-Process, Function:\Start-Sleep
  $said = "did not run to its end"
  function RunSample([string]$Body) {
    $global:LASTEXITCODE = 0
    $script:out = & (Join-Path $PSScriptRoot "run-as-standard-user.ps1") -Name sample -TimeoutMinutes 2 -EndLine "^\[sample\] (PASS|\d+ check)" `
      -Command "powershell -NoProfile -Command ""Write-Output '[sample] ok: one'; $Body"""
    $script:code = $LASTEXITCODE
    $script:out | ForEach-Object { Write-Output "  | $_" }
  }
  RunSample 'Stop-Process -Id $PID -Force'
  Expect ($code -ne 0 -and "$out" -match $said) "a command ended from outside fails and says so (exit code $code)"
  RunSample 'exit 0'
  Expect ($code -eq 1 -and "$out" -match $said) "a command that ends with code 0 but no end line fails too (exit code $code)"
  RunSample "Write-Output '[sample] PASS'"
  Expect ($code -eq 0 -and "$out" -match "PASS" -and "$out" -notmatch $said) "a command that passes says nothing of it (exit code $code)"
}

if ($failed -gt 0) { Write-Output "$failed failed"; exit 1 }
Write-Output "all passed"
