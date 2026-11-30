param(
    [string]$Version = "v0.1.0",
    [string]$PublishUrl = "https://hoopslive.ch/vext/api/games/files/breachline-overclock",
    [string]$Token = $env:UPDATE_PUBLISH_TOKEN
)

$ErrorActionPreference = "Stop"
$BuildDir = Join-Path $PSScriptRoot "..\Builds\Windows"
$StageDir = Join-Path $PSScriptRoot "..\Builds\PackageStage"
$ZipPath = Join-Path $PSScriptRoot "..\Builds\Breachline.zip"

if (-not (Test-Path (Join-Path $BuildDir "Breachline.exe"))) {
    throw "Breachline.exe introuvable dans $BuildDir"
}

if (Test-Path $StageDir) { Remove-Item -Recurse -Force $StageDir }
if (Test-Path $ZipPath) { Remove-Item -Force $ZipPath }
New-Item -ItemType Directory -Path $StageDir | Out-Null

Get-ChildItem $BuildDir | Where-Object {
    $_.Name -notlike "*_BurstDebugInformation_DoNotShip" -and $_.Name -ne "Breachline.provenance.json"
} | Copy-Item -Destination $StageDir -Recurse -Force

Compress-Archive -Path "$StageDir\*" -DestinationPath $ZipPath -CompressionLevel Optimal
Remove-Item -Recurse -Force $StageDir
Write-Host "Package pret: $ZipPath"

if ($Token) {
    curl.exe --fail --show-error -sS -X POST $PublishUrl `
        -H "x-update-token: $Token" `
        --form-string "version=$Version" `
        --form-string "entryPoint=Breachline.exe" `
        -F "file=@$ZipPath"
    Write-Host "Publie sur Vext ($Version)"
} else {
    Write-Host "UPDATE_PUBLISH_TOKEN absent : archive creee localement sans upload."
}
