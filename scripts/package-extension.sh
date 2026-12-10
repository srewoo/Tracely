#!/bin/sh
# Builds the Chrome Web Store upload: extension/dist zipped, without the `key` field
# (the store assigns its own ID and rejects manifests that carry one).
set -eu
cd "$(dirname "$0")/.."
# Where store users download the companion installer (for example a GitHub release asset). Baked into the panel.
# Optional: without it the panel shows the from-source setup command instead of a download button.
case "${VITE_TRACELY_INSTALLER_URL:-}" in
  https://*) export VITE_TRACELY_INSTALLER_URL ;;
  "") echo "Note: VITE_TRACELY_INSTALLER_URL is not set, so the panel will have no installer download button." ;;
  *) echo "VITE_TRACELY_INSTALLER_URL must be an https:// link."; exit 1 ;;
esac
npm run build -w @tracely/extension
VERSION=$(node -p 'require("./extension/public/manifest.json").version')
STAGE=$(mktemp -d)
trap 'rm -rf "$STAGE"' EXIT
cp -R extension/dist/. "$STAGE/"
node -e 'const f=process.argv[1],fs=require("fs"),m=JSON.parse(fs.readFileSync(f));delete m.key;fs.writeFileSync(f,JSON.stringify(m,null,2)+"\n")' "$STAGE/manifest.json"
mkdir -p release
OUT="release/tracely-extension-$VERSION.zip"
rm -f "$OUT"
(cd "$STAGE" && zip -qr -X - . -x "*.DS_Store") > "$OUT"
echo "Wrote $OUT"
echo "After the first upload, save the store's extension ID in extension/store-id.txt and rebuild the companion installer."
