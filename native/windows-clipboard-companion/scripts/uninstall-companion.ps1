$ErrorActionPreference = 'Stop'

$repoRoot = Resolve-Path (Join-Path $PSScriptRoot '..\..\..')
$identity = Get-Content -Raw (Join-Path $repoRoot 'config\extension-identity.json') | ConvertFrom-Json
$hostName = $identity.nativeHostName

Get-Process -Name 'ShihabMacroTool.ClipboardCompanion' -ErrorAction SilentlyContinue | Stop-Process -Force

$regPath = "HKCU:\Software\Google\Chrome\NativeMessagingHosts\$hostName"
if (Test-Path $regPath) {
  Remove-Item -Path $regPath -Recurse -Force
}

$installDir = Join-Path $env:LOCALAPPDATA 'ShihabMacroTool\Companion'
if (Test-Path $installDir) {
  Remove-Item -Path $installDir -Recurse -Force
}

Write-Host "Uninstalled Shihab Macro Tool Windows Companion cleanly." -ForegroundColor Yellow
