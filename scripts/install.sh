#!/bin/sh
# One-command setup: checks prerequisites, builds everything, and registers the companion with Chrome.
# Nothing is downloaded at runtime and there is no Tracely backend; npm ci fetches dependencies once.
set -eu
cd "$(dirname "$0")/.."

need() { command -v "$1" >/dev/null 2>&1 || { echo "Tracely needs $2. Install it and run this again."; exit 1; }; }
need node "Node.js 20 or newer"
need npm "npm (comes with Node.js)"
need git "git 2.28 or newer"
node -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 20 ? 0 : 1)' || { echo "Tracely needs Node.js 20 or newer (found $(node -v))."; exit 1; }

echo "Installing dependencies…"
npm ci --no-audit --no-fund
echo "Building…"
npm run build
echo "Registering the companion with Chrome…"
npm run install-host

cat <<'NEXT'

Tracely is ready. Last steps in Chrome:
  1. Open chrome://extensions and turn on Developer mode.
  2. Click "Load unpacked" and choose the extension/dist folder.
  3. Click the Tracely icon in the toolbar.
NEXT
