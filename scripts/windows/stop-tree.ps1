# Stop-Tree for the Windows tests: dot-source this file.
#
# Stop-Tree itself is read from packaging/windows/src/gsam.ps1, so the tests stop
# a process tree with the code a customer's PC runs. gsam.ps1 is installed as one
# file, so it cannot load the function from here.
$gsamScript = Join-Path $PSScriptRoot "..\..\packaging\windows\src\gsam.ps1"
$stopTree = [System.Management.Automation.Language.Parser]::ParseFile((Resolve-Path $gsamScript).Path, [ref]$null, [ref]$null).Find({
  param($node) $node -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $node.Name -eq "Stop-Tree"
}, $true)
if (-not $stopTree) { throw "no Stop-Tree function in $gsamScript" }
. ([scriptblock]::Create($stopTree.Extent.Text))

# This process and its parents. A parent started before its child: a later process
# that got an ended parent's number is not one.
function Get-OwnChain([object[]]$Processes) {
  $byPid = @{}
  foreach ($p in $Processes) { $byPid[[int]$p.ProcessId] = $p }
  $own = @{}
  $p = $byPid[$PID]
  while ($p -and -not $own.ContainsKey([int]$p.ProcessId)) {
    $own[[int]$p.ProcessId] = $true
    $parent = $byPid[[int]$p.ParentProcessId]
    if ($parent -and $parent.CreationDate -gt $p.CreationDate) { break }
    $p = $parent
  }
  return $own
}

# Stop-Tree that can never end the script that calls it: Stop-Tree finds the
# Get-CimInstance below first, and that list leaves out this process and its parents.
function Stop-TreeNotSelf([int]$RootId) {
  $list = Get-Command Get-CimInstance
  function Get-CimInstance([string]$ClassName) {
    $all = @(& $list $ClassName)
    $own = Get-OwnChain $all
    $all | Where-Object { -not $own.ContainsKey([int]$_.ProcessId) }
  }
  Stop-Tree $RootId
}
