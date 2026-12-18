# Serve LearnHarness to your own devices over Tailscale (Windows).
# Same behaviour as scripts/serve-tailscale.sh; see docs/mobile.md.
#
#   powershell -ExecutionPolicy Bypass -File scripts\serve-tailscale.ps1
#   powershell -ExecutionPolicy Bypass -File scripts\serve-tailscale.ps1 -Https
#   powershell -ExecutionPolicy Bypass -File scripts\serve-tailscale.ps1 -Build
param([switch]$Https, [switch]$Build, [int]$Port = 3000)
$ErrorActionPreference = "Stop"
Set-Location (Join-Path $PSScriptRoot "..")

if (-not (Get-Command tailscale -ErrorAction SilentlyContinue)) { throw "tailscale is not installed or not on PATH (https://tailscale.com/download)." }
if (-not (Get-Command node -ErrorAction SilentlyContinue)) { throw "node is not installed." }

$appDir = Join-Path $env:APPDATA "LearnHarness"
if (-not $env:LH_DATA_DIR) { $env:LH_DATA_DIR = Join-Path $appDir "data" }
if (-not $env:LH_AUTH_FILE) { $env:LH_AUTH_FILE = Join-Path $appDir "auth.json" }
if (-not (Test-Path $env:LH_DATA_DIR)) { Write-Warning "No desktop learning data at $($env:LH_DATA_DIR); a new, empty profile will be created there." }
if (Get-Process -Name "LearnHarness" -ErrorAction SilentlyContinue) { throw "The LearnHarness desktop app is running. Quit it first: two servers must not write the same learning data." }

if (-not (Test-Path "node_modules")) { npm ci; npm run plugins:setup }
if ($Build -or -not (Test-Path ".next\BUILD_ID")) { npm run build }

if ($Https) {
	$dnsName = ((tailscale status --json | ConvertFrom-Json).Self.DNSName).TrimEnd(".")
	if (-not $dnsName) { throw "Could not read this machine's Tailscale DNS name. Enable MagicDNS and HTTPS certificates in the Tailscale admin console." }
	$env:LH_ALLOWED_HOSTS = (@($env:LH_ALLOWED_HOSTS, $dnsName) | Where-Object { $_ }) -join ","
	tailscale serve --bg $Port | Out-Null
	Write-Host "`n  Phone:    https://$dnsName/m`n  Computer: http://127.0.0.1:$Port`n  Stop sharing later with: tailscale serve --https=443 off`n"
	npx next start -H 127.0.0.1 -p $Port
	exit $LASTEXITCODE
}

$hostIp = (tailscale ip -4 | Select-Object -First 1)
if (-not $hostIp) { throw "Tailscale has no IPv4 address. Is it connected? Run: tailscale up" }
Write-Host "`n  Phone:    http://${hostIp}:$Port/m`n  Computer: http://${hostIp}:$Port`n"
npx next start -H $hostIp -p $Port
exit $LASTEXITCODE
