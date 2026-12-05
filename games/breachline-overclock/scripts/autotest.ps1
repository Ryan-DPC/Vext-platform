<#
  Auto-test visuel de Breachline : (option) build, puis lance le jeu en fenêtre sur l'écran secondaire,
  il héberge une partie contre un bot, se pilote tout seul, prend des captures et écrit report.txt.

  .\autotest.ps1 [-Build] [-Seconds 45] [-OutDir <dossier>]
#>
param(
    [switch]$Build,
    [int]$Seconds = 45,
    [string]$OutDir = (Join-Path $PSScriptRoot "..\Builds\AutoTest"),
    [int]$Width = 1060,
    [int]$Height = 596
)
$ErrorActionPreference = "Stop"
$Project = Resolve-Path (Join-Path $PSScriptRoot "..")
$Exe = Join-Path $Project "Builds\Windows\Breachline.exe"
$Unity = "C:\Program Files\Unity\Hub\Editor\6000.0.85f2\Editor\Unity.exe"

if ($Build) {
    $log = Join-Path $Project "Logs\autotest-build.log"
    $p = Start-Process $Unity -ArgumentList "-batchmode", "-quit", "-projectPath", "`"$Project`"", "-executeMethod", "Breachline.EditorTools.BreachlineBuild.BuildWindows", "-logFile", "`"$log`"" -PassThru -Wait
    $errs = Select-String -Path $log -Pattern "error CS" | Select-Object -First 10
    if ($p.ExitCode -ne 0 -or $errs) { $errs | ForEach-Object { $_.Line }; throw "Build en échec (voir $log)" }
    Write-Host "Build OK"
}

Get-Process Breachline -ErrorAction SilentlyContinue | Stop-Process -Force
New-Item -ItemType Directory -Force -Path $OutDir | Out-Null
$OutDir = (Resolve-Path $OutDir).Path

Add-Type @"
using System; using System.Runtime.InteropServices;
public class AtWin {
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h, IntPtr a, int x, int y, int cx, int cy, uint f);
}
"@
Add-Type -AssemblyName System.Windows.Forms
# Écran secondaire : le vertical s'il existe, sinon n'importe quel non principal
$screens = [System.Windows.Forms.Screen]::AllScreens
$target = $screens | Where-Object { -not $_.Primary -and $_.Bounds.Height -gt $_.Bounds.Width } | Select-Object -First 1
if (-not $target) { $target = $screens | Where-Object { -not $_.Primary } | Select-Object -First 1 }
if (-not $target) { $target = $screens[0] }

$args = "--autotest `"$OutDir`" --autotest-seconds $Seconds -screen-fullscreen 0 -screen-width $Width -screen-height $Height -logFile `"$OutDir\player.log`""
$game = Start-Process $Exe -ArgumentList $args -PassThru
# Place la fenêtre sur l'écran choisi dès qu'elle existe
for ($i = 0; $i -lt 60; $i++) {
    Start-Sleep -Milliseconds 250
    $game.Refresh()
    if ($game.MainWindowHandle -ne 0) {
        $b = $target.Bounds
        [AtWin]::SetWindowPos($game.MainWindowHandle, [IntPtr]::Zero, $b.X + 8, $b.Y + [int](($b.Height - $Height) / 2), 0, 0, 0x0001 -bor 0x0004) | Out-Null
        break
    }
}
if (-not $game.WaitForExit(($Seconds + 90) * 1000)) {
    Write-Host "Délai dépassé : arrêt du jeu"
    Get-Process Breachline -ErrorAction SilentlyContinue | Stop-Process -Force
}
Get-Process Breachline -ErrorAction SilentlyContinue | Stop-Process -Force
Write-Host "Captures : $OutDir"
Get-ChildItem $OutDir -Filter *.png | ForEach-Object { "  " + $_.Name }
if (Test-Path "$OutDir\report.txt") { Get-Content "$OutDir\report.txt" -Encoding UTF8 } else { Write-Host "Pas de report.txt (le jeu a planté ?) — voir player.log" }
