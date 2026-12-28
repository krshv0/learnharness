#!/usr/bin/env bash
# Serve LearnHarness to your own devices over Tailscale (macOS / Linux).
#
# Uses the desktop app's learning data (sessions, graph, settings, keys), so
# the phone at /m and this computer see exactly the same records. Quit the
# LearnHarness desktop app first: one server may own a data profile at a time.
#
#   scripts/serve-tailscale.sh           # https://<machine>.<tailnet>.ts.net/m via `tailscale serve`
#   scripts/serve-tailscale.sh --http    # http://<tailscale-ip>:3000/m (no dictation, no app install)
#   scripts/serve-tailscale.sh --build   # rebuild first (after pulling changes)
#
# HTTPS (the default) needs MagicDNS and HTTPS Certificates enabled in the
# Tailscale admin console (DNS page). Browsers allow the microphone and full
# app install only on HTTPS pages.
#
# Environment overrides: PORT, LH_DATA_DIR, LH_AUTH_FILE.
# There is no login: anyone on your tailnet who can reach the port can use
# the app. Keep the tailnet to your own devices.
set -euo pipefail

die() { echo "error: $*" >&2; exit 1; }

cd "$(dirname "$0")/.."
PORT="${PORT:-3000}"
MODE=https
BUILD=0
for arg in "$@"; do
	case "$arg" in
		--https) MODE=https ;;
		--http) MODE=ip ;;
		--build) BUILD=1 ;;
		-h|--help) sed -n '2,19p' "$0"; exit 0 ;;
		*) die "unknown option: $arg" ;;
	esac
done

command -v tailscale >/dev/null || die "tailscale is not installed or not on PATH (https://tailscale.com/download)."
command -v node >/dev/null || die "node is not installed."

case "$(uname -s)" in
	Darwin) APP_DIR="$HOME/Library/Application Support/LearnHarness" ;;
	Linux) APP_DIR="${XDG_CONFIG_HOME:-$HOME/.config}/LearnHarness" ;;
	*) die "unsupported OS; on Windows use scripts/serve-tailscale.ps1." ;;
esac
export LH_DATA_DIR="${LH_DATA_DIR:-$APP_DIR/data}"
export LH_AUTH_FILE="${LH_AUTH_FILE:-$APP_DIR/auth.json}"
if [ ! -d "$LH_DATA_DIR" ]; then
	echo "warning: no desktop learning data at $LH_DATA_DIR; a new, empty profile will be created there." >&2
fi
# The app's process is "LearnHarness" on macOS and "learnharness" on Linux.
if pgrep -ix learnharness >/dev/null 2>&1 || pgrep -f "LearnHarness.app/Contents/MacOS" >/dev/null 2>&1; then
	die "the LearnHarness desktop app is running. If it has Settings > Phone access, use that instead of this script; otherwise quit the app first: two servers must not write the same learning data."
fi

if [ ! -d node_modules ] || [ package-lock.json -nt node_modules/.package-lock.json ]; then
	echo "Installing dependencies…"
	npm ci
	npm run plugins:setup
fi
if [ "$BUILD" = 1 ] || [ ! -f .next/BUILD_ID ]; then
	echo "Building…"
	npm run build
fi

if [ "$MODE" = https ]; then
	DNS_NAME="$(tailscale status --json | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const n=(JSON.parse(s).Self?.DNSName??"").replace(/\.$/,"");if(!n)process.exit(1);console.log(n)})')" \
		|| die "could not read this machine's Tailscale DNS name. Enable MagicDNS and HTTPS Certificates in the Tailscale admin console, or run with --http."
	# The API accepts this host name only when it is listed explicitly.
	export LH_ALLOWED_HOSTS="${LH_ALLOWED_HOSTS:+$LH_ALLOWED_HOSTS,}$DNS_NAME"
	echo "Sharing port $PORT with tailscale serve… (the first time, Tailscale may print a link to enable Serve: open it and approve)"
	OPERATOR_HINT=""
	[ "$(uname -s)" != Linux ] || OPERATOR_HINT=" If access was denied, run this once: sudo tailscale set --operator=\$USER"
	tailscale serve --bg "$PORT" \
		|| die "tailscale serve failed.$OPERATOR_HINT Enable HTTPS Certificates in the Tailscale admin console (DNS page), or run with --http."
	# tailscale serve → a loopback proxy that restates https (scripts/https-forwarding-proxy.mjs) → Next.
	NEXT_PORT=$((PORT + 1))
	LH_PUBLIC_HOST="$DNS_NAME" LH_PROXY_PORT="$PORT" LH_NEXT_PORT="$NEXT_PORT" node scripts/https-forwarding-proxy.mjs &
	PROXY_PID=$!
	trap 'kill "$PROXY_PID" 2>/dev/null || true' EXIT INT TERM
	echo
	echo "  Phone:    https://$DNS_NAME/m"
	echo "  Computer: https://$DNS_NAME  (or http://127.0.0.1:$NEXT_PORT on this computer)"
	echo "  Stop sharing later with: tailscale serve --https=443 off"
	echo
	npx next start -H 127.0.0.1 -p "$NEXT_PORT"
	exit $?
fi

HOST="$(tailscale ip -4 | head -n 1)"
[ -n "$HOST" ] || die "Tailscale has no IPv4 address. Is it connected? Run: tailscale up"
echo
echo "  Phone:    http://$HOST:$PORT/m"
echo "  Computer: http://$HOST:$PORT"
echo
exec npx next start -H "$HOST" -p "$PORT"
