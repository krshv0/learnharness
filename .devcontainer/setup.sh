#!/usr/bin/env bash
# One-time: install and build. Runs when the Codespace is created.
set -euo pipefail
cd "$(dirname "$0")/.."
npm ci --ignore-scripts
npm run plugins:setup
npm run build
