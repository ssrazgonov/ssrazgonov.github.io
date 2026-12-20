# Retro Madness: local HTTP server + open the game in the default browser.
# Run: .\start.ps1   (or double-click start.cmd)

$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot

$url = 'http://127.0.0.1:8080/'
$pythonCmd = Get-Command python -ErrorAction SilentlyContinue
$pyCmd = $null
if (-not $pythonCmd) {
    $pyCmd = Get-Command py -ErrorAction SilentlyContinue
}

if (-not $pythonCmd -and -not $pyCmd) {
    Write-Host 'Python was not found. Install Python 3 or serve this folder with any static HTTP server.'
    Write-Host 'Example: npx serve .   or   php -S 127.0.0.1:8080'
    exit 1
}

# Open the browser shortly after the server starts.
Start-Job -ScriptBlock {
    param($target)
    Start-Sleep -Milliseconds 900
    try { Start-Process $target } catch { }
} -ArgumentList $url | Out-Null

Write-Host ''
Write-Host '  RETRO MADNESS - PROMZONA' -ForegroundColor Yellow
Write-Host '  3 LAPS / 4 CARS / 1 INDUSTRIAL ZONE' -ForegroundColor DarkYellow
Write-Host ''
Write-Host "  Game:  $url" -ForegroundColor White
Write-Host '  Stop:  Ctrl+C in this window' -ForegroundColor DarkGray
Write-Host ''

if ($pythonCmd) {
    & $pythonCmd.Source -m http.server 8080 --bind 127.0.0.1
} else {
    & $pyCmd.Source -3 -m http.server 8080 --bind 127.0.0.1
}
