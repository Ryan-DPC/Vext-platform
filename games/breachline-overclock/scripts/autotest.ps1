<#
  Auto-test visuel de Breachline : (option) build, puis lance le jeu en fenêtre sur l'écran secondaire (vertical),
  il héberge une partie contre un bot, se pilote tout seul, prend des captures et écrit report.txt.

  .\autotest.ps1 [-Build] [-Seconds 210] [-Mode Both|Paysage|Portrait] [-OutDir <dossier>]
  Both (défaut) : une passe paysage (1060x596) puis une passe portrait (600x1000, manches de 20 s pour tester le chrono),
  dans OutDir\paysage et OutDir\portrait.
#>
param(
    [switch]$Build,
    [int]$Seconds = 210,
    [ValidateSet("Both", "Paysage", "Portrait")]
    [string]$Mode = "Both",
    [string]$OutDir = (Join-Path $PSScriptRoot "..\Builds\AutoTest"),
    [string]$UnityPath = ""
)
$ErrorActionPreference = "Stop"
$Project = Resolve-Path (Join-Path $PSScriptRoot "..")
$Exe = Join-Path $Project "Builds\Windows\Breachline.exe"
if ([string]::IsNullOrWhiteSpace($UnityPath)) {
    $verLine = Get-Content (Join-Path $Project "ProjectSettings\ProjectVersion.txt") | Where-Object { $_ -match "^m_EditorVersion:\s*(.+)$" } | Select-Object -First 1
    $ver = if ($verLine -match "^m_EditorVersion:\s*(.+)$") { $Matches[1].Trim() } else { throw "m_EditorVersion introuvable dans ProjectVersion.txt" }
    $Unity = "C:\Program Files\Unity\Hub\Editor\$ver\Editor\Unity.exe"
} else {
    $Unity = $UnityPath
}
$script:HasFailure = $false

if ($Build) {
    $log = Join-Path $Project "Logs\autotest-build.log"
    $p = Start-Process $Unity -ArgumentList "-batchmode", "-quit", "-projectPath", "`"$Project`"", "-executeMethod", "Breachline.EditorTools.BreachlineBuild.BuildWindows", "-logFile", "`"$log`"" -PassThru -Wait
    $errs = Select-String -Path $log -Pattern "error CS" | Select-Object -First 10
    if ($p.ExitCode -ne 0 -or $errs) { $errs | ForEach-Object { $_.Line }; throw "Build en échec (voir $log)" }
    Write-Host "Build OK"
}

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

function Invoke-Pass([string]$Name, [int]$Width, [int]$Height, [string]$Extra = "", [int]$PassSeconds = $Seconds) {
    $dir = Join-Path $OutDir $Name
    Get-Process Breachline -ErrorAction SilentlyContinue | Stop-Process -Force
    New-Item -ItemType Directory -Force -Path $dir | Out-Null
    $dir = (Resolve-Path $dir).Path
    Remove-Item "$dir\report.txt" -ErrorAction SilentlyContinue

    $gameArgs = "--autotest `"$dir`" --autotest-seconds $PassSeconds -screen-fullscreen 0 -screen-width $Width -screen-height $Height -logFile `"$dir\player.log`" $Extra"
    $game = Start-Process $Exe -ArgumentList $gameArgs -PassThru
    for ($i = 0; $i -lt 60; $i++) {
        Start-Sleep -Milliseconds 250
        $game.Refresh()
        if ($game.MainWindowHandle -ne 0) {
            $b = $target.Bounds
            $x = $b.X + [Math]::Max(0, [int](($b.Width - $Width) / 2))
            $y = $b.Y + [Math]::Max(0, [int](($b.Height - $Height) / 2))
            [AtWin]::SetWindowPos($game.MainWindowHandle, [IntPtr]::Zero, $x, $y, 0, 0, 0x0001 -bor 0x0004) | Out-Null
            break
        }
    }
    if (-not $game.WaitForExit(($PassSeconds + 90) * 1000)) {
        Write-Host "Délai dépassé : arrêt du jeu"
    }
    Get-Process Breachline -ErrorAction SilentlyContinue | Stop-Process -Force

    Write-Host ""
    Write-Host "===== Passe $Name ($Width x $Height) : $dir ====="
    Get-ChildItem $dir -Filter *.png | ForEach-Object { "  " + $_.Name }
    if (Test-Path "$dir\report.txt") {
        $report = Get-Content "$dir\report.txt" -Encoding UTF8
        $report
        if ($report -match "ERREUR:|Exception:|Error:") {
            $script:HasFailure = $true
        }
    } else {
        Write-Host "Pas de report.txt (le jeu a planté ?) — voir player.log"
        $script:HasFailure = $true
    }
}

if ($Mode -eq "Both" -or $Mode -eq "Paysage") { Invoke-Pass "paysage" 1060 596 "--team-size 5 --half-rounds 2" }
if ($Mode -eq "Both" -or $Mode -eq "Portrait") { Invoke-Pass "portrait" 600 1000 "--team-size 3 --round-seconds 30 --half-rounds 1" ([Math]::Min($Seconds, 110)) }
if ($script:HasFailure) { exit 1 }
