# Serve LearnHarness to your own devices over Tailscale (Windows).
# Same behaviour as scripts/serve-tailscale.sh; see docs/mobile.md.
#
#   powershell -ExecutionPolicy Bypass -File scripts\serve-tailscale.ps1          # HTTPS (default)
#   powershell -ExecutionPolicy Bypass -File scripts\serve-tailscale.ps1 -Http    # plain http://<tailscale-ip>
#   powershell -ExecutionPolicy Bypass -File scripts\serve-tailscale.ps1 -Build
param([switch]$Http, [switch]$Build, [int]$Port = 3000)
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

if (-not $Http) {
	$dnsName = ((tailscale status --json | ConvertFrom-Json).Self.DNSName).TrimEnd(".")
	if (-not $dnsName) { throw "Could not read this machine's Tailscale DNS name. Enable MagicDNS and HTTPS Certificates in the Tailscale admin console, or run with -Http." }
	$env:LH_ALLOWED_HOSTS = (@($env:LH_ALLOWED_HOSTS, $dnsName) | Where-Object { $_ }) -join ","
	Write-Host "Sharing port $Port with tailscale serve... (the first time, Tailscale may print a link to enable Serve: open it and approve)"
	tailscale serve --bg $Port
	if ($LASTEXITCODE -ne 0) { throw "tailscale serve failed. Enable HTTPS Certificates in the Tailscale admin console (DNS page), or run with -Http." }
	# tailscale serve -> a loopback proxy that restates https (scripts/https-forwarding-proxy.mjs) -> Next.
	$nextPort = $Port + 1
	$env:LH_PUBLIC_HOST = $dnsName; $env:LH_PROXY_PORT = "$Port"; $env:LH_NEXT_PORT = "$nextPort"
	$proxy = Start-Process node -ArgumentList "scripts/https-forwarding-proxy.mjs" -NoNewWindow -PassThru
	Write-Host "`n  Phone:    https://$dnsName/m`n  Computer: https://$dnsName  (or http://127.0.0.1:$nextPort on this computer)`n  Stop sharing later with: tailscale serve --https=443 off`n"
	try { npx next start -H 127.0.0.1 -p $nextPort } finally { Stop-Process -Id $proxy.Id -ErrorAction SilentlyContinue }
	exit $LASTEXITCODE
}

$hostIp = (tailscale ip -4 | Select-Object -First 1)
if (-not $hostIp) { throw "Tailscale has no IPv4 address. Is it connected? Run: tailscale up" }
Write-Host "`n  Phone:    http://${hostIp}:$Port/m`n  Computer: http://${hostIp}:$Port`n"
npx next start -H $hostIp -p $Port
exit $LASTEXITCODE
