#!/usr/bin/env bash
# Every start: serve the production build on the sample data.
#
# The preview runs Next on 3001 behind a small proxy on 3000 (proxy.mjs),
# which lets writes from this Codespace's forwarded https address pass
# LearnHarness's same-origin check.
set -euo pipefail
cd "$(dirname "$0")/.."
DATA=/tmp/lh-sample
[ -d "$DATA" ] || cp -r tests/fixtures/golden-data "$DATA"
export LH_DATA_DIR="$DATA" LH_AUTH_FILE=/tmp/lh-sample-auth.json
pkill -f "next start" 2>/dev/null || true
pkill -f ".devcontainer/proxy.mjs" 2>/dev/null || true
nohup npx next start -H 127.0.0.1 -p 3001 > /tmp/lh-next.log 2>&1 &
nohup node .devcontainer/proxy.mjs > /tmp/lh-proxy.log 2>&1 &
echo "LearnHarness preview: open port 3000 (Ports tab), then /m on a phone."
