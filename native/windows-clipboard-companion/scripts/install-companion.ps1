param(
  [ValidateSet('SingleFile', 'NativeAot')]
  [string]$Mode = 'SingleFile'
)

$ErrorActionPreference = 'Stop'

$repoRoot = Resolve-Path (Join-Path $PSScriptRoot '..\..\..')
$identityPath = Join-Path $repoRoot 'config\extension-identity.json'
if (-not (Test-Path $identityPath)) {
  throw "Could not find $identityPath"
}

$identity = Get-Content -Raw $identityPath | ConvertFrom-Json
$extensionId = $identity.extensionId
$hostName = $identity.nativeHostName
$expectedOrigin = "chrome-extension://$extensionId/"

$csproj = Join-Path $repoRoot 'native\windows-clipboard-companion\src\ShihabMacroTool.ClipboardCompanion\ShihabMacroTool.ClipboardCompanion.csproj'
$installDir = Join-Path $env:LOCALAPPDATA 'ShihabMacroTool\Companion'
$publishDir = Join-Path $repoRoot 'native\windows-clipboard-companion\publish\win-x64'

Write-Host "==> Building ShihabMacroTool.ClipboardCompanion ($Mode) for $expectedOrigin ..." -ForegroundColor Cyan

if ($Mode -eq 'NativeAot') {
  dotnet publish $csproj -c Release -r win-x64 -p:PublishAot=true -p:ExpectedExtensionOrigin="$expectedOrigin" -o $publishDir
} else {
  dotnet publish $csproj -c Release -r win-x64 --self-contained true -p:PublishSingleFile=true -p:PublishReadyToRun=true -p:IncludeNativeLibrariesForSelfExtract=true -p:ExpectedExtensionOrigin="$expectedOrigin" -o $publishDir
}

if ($LASTEXITCODE -ne 0) {
  throw "dotnet publish failed with exit code $LASTEXITCODE"
}

$builtExe = Join-Path $publishDir 'ShihabMacroTool.ClipboardCompanion.exe'
if (-not (Test-Path $builtExe)) {
  throw "Expected binary not found at $builtExe"
}

# Stop any running companion instance so the binary can be updated cleanly
Get-Process -Name 'ShihabMacroTool.ClipboardCompanion' -ErrorAction SilentlyContinue | Stop-Process -Force

New-Item -ItemType Directory -Force -Path $installDir | Out-Null
$installedExe = Join-Path $installDir 'ShihabMacroTool.ClipboardCompanion.exe'
Copy-Item -Path $builtExe -Destination $installedExe -Force

$manifestPath = Join-Path $installDir "$hostName.json"
$manifestObj = [ordered]@{
  name = $hostName
  description = 'Shihab Macro Tool — Warm Windows Clipboard & Auto-Paste Companion'
  path = $installedExe
  type = 'stdio'
  allowed_origins = @($expectedOrigin)
}
$manifestJson = $manifestObj | ConvertTo-Json -Depth 4
[System.IO.File]::WriteAllText($manifestPath, $manifestJson, (New-Object System.Text.UTF8Encoding($false)))

$regPath = "HKCU:\Software\Google\Chrome\NativeMessagingHosts\$hostName"
New-Item -Path $regPath -Force | Out-Null
Set-ItemProperty -Path $regPath -Name '(Default)' -Value $manifestPath

Write-Host ""
Write-Host "Installed successfully for ALL Chrome profiles!" -ForegroundColor Green
Write-Host "  Binary:   $installedExe"
Write-Host "  Manifest: $manifestPath"
Write-Host "  Registry: $regPath"
Write-Host "  Origin:   $expectedOrigin"
