#!/usr/bin/env bash
# Build this checkout's LearnHarness desktop app and install it on this Mac
# (Apple silicon). It includes phone access (Settings > Phone access).
#
#   scripts/install-mac-app.sh
#
# It replaces /Applications/LearnHarness.app and uses the same learning data.
# The official app, if that is what is installed, is first saved as
# ~/LearnHarness-official-app.zip. This build is signed only for this Mac and
# doesn't update itself: to update, pull and run this again.
set -euo pipefail

die() { echo "error: $*" >&2; exit 1; }
cd "$(dirname "$0")/.."

[ "$(uname -s)" = Darwin ] || die "this script is for macOS."
[ "$(uname -m)" = arm64 ] || die "this build needs an Apple silicon Mac."
command -v node >/dev/null || die "node is not installed."
[ "$(node -p 'process.versions.node.split(".")[0]')" -ge 24 ] || die "Node 24 or newer is needed (found $(node -v))."
xcode-select -p >/dev/null 2>&1 || die "Apple's command line tools are needed. Run: xcode-select --install"

TARGET="/Applications/LearnHarness.app"
BACKUP="$HOME/LearnHarness-official-app.zip"
VERSION="$(node -p 'require("./package.json").version')"
app_running() { pgrep -f "/LearnHarness.app/Contents/MacOS/LearnHarness" >/dev/null 2>&1; }

if [ -d "$TARGET" ]; then
	INSTALLED="$(/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "$TARGET/Contents/Info.plist" 2>/dev/null || echo 0)"
	# An older app may not read data a newer one has saved.
	node -e 'const [a,b]=process.argv.slice(1).map(v=>v.split(/[.-]/).map(Number));for(let i=0;i<3;i++){if((a[i]||0)>(b[i]||0))process.exit(1);if((a[i]||0)<(b[i]||0))process.exit(0)}' "$INSTALLED" "$VERSION" \
		|| die "the installed app is $INSTALLED but this checkout is $VERSION. Going back could damage your learning data; bring this checkout up to date first."
fi

if [ ! -d node_modules ] || [ package-lock.json -nt node_modules/.package-lock.json ]; then
	echo "Installing dependencies…"
	npm ci
fi
echo "Building LearnHarness $VERSION (several minutes)…"
npm run plugins:setup
rm -rf dist .next/standalone
npm run build
node scripts/build-server.mjs
# No Apple certificate: skip signing here and sign for this Mac below. The
# .icns icon avoids needing full Xcode. lhPersonalBuild turns updates off.
CSC_IDENTITY_AUTO_DISCOVERY=false npx electron-builder --mac dir --arm64 --publish never \
	-c.mac.identity=null -c.mac.notarize=false -c.mac.hardenedRuntime=false \
	-c.mac.icon=build/icon.icns -c.extraMetadata.lhPersonalBuild=true
BUILT="dist/mac-arm64/LearnHarness.app"
[ -d "$BUILT" ] || die "the build did not produce $BUILT."
codesign --force --deep --sign - "$BUILT"
codesign --verify --deep "$BUILT" || die "the built app could not be signed for this Mac."

if pgrep -f "scripts/https-forwarding-proxy.mjs" >/dev/null 2>&1; then
	die "scripts/serve-tailscale.sh is still running. Stop it with Ctrl+C in its Terminal, then run this again."
fi
while app_running; do
	read -r -p "Quit LearnHarness (Cmd+Q), then press Return… " _ </dev/tty
done

if [ -d "$TARGET" ]; then
	if codesign -dv "$TARGET" 2>&1 | grep -q "TeamIdentifier=JS6XN22HY6"; then
		echo "Saving the official app to $BACKUP…"
		ditto -c -k --keepParent "$TARGET" "$BACKUP.tmp" && mv "$BACKUP.tmp" "$BACKUP"
	fi
	rm -rf "$TARGET.previous"
	mv "$TARGET" "$TARGET.previous"
fi
if ! ditto "$BUILT" "$TARGET"; then
	rm -rf "$TARGET"
	[ -d "$TARGET.previous" ] && mv "$TARGET.previous" "$TARGET"
	die "could not install to $TARGET; the previous app was put back."
fi
rm -rf "$TARGET.previous"
open "$TARGET"
echo
echo "Installed LearnHarness $VERSION. Turn on Settings > Phone access."
echo "To go back to the official app: quit LearnHarness and unzip $BACKUP into /Applications."
