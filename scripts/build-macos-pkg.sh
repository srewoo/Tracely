#!/bin/sh
# Builds release/Tracely-<version>.pkg: the companion with its own Node runtime, installed to
# /Library/Application Support/Tracely and registered with Chrome and Chromium for all users.
#
# Signing and notarization run only when these are set (otherwise the package is unsigned, for local testing):
#   DEVELOPER_ID_INSTALLER  e.g. "Developer ID Installer: Your Company (TEAMID)"
#   NOTARY_PROFILE          a keychain profile created with `xcrun notarytool store-credentials`
# NODE_BIN picks the Node binary to bundle (default: the one on PATH). Use a universal or matching-arch build.
set -eu
cd "$(dirname "$0")/.."
[ "$(uname)" = "Darwin" ] || { echo "Build the macOS package on a Mac."; exit 1; }
NODE_BIN=${NODE_BIN:-$(command -v node)}
"$NODE_BIN" -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 20 ? 0 : 1)' || { echo "NODE_BIN must be Node.js 20 or newer."; exit 1; }

npm run build -w @tracely/companion
VERSION=$(node -p 'require("./companion/package.json").version')
APP="/Library/Application Support/Tracely"
STAGE=$(mktemp -d)
trap 'rm -rf "$STAGE"' EXIT
ROOT="$STAGE/root$APP"
mkdir -p "$ROOT/companion/dist" "$ROOT/node_modules/@vscode"

cp "$NODE_BIN" "$ROOT/node"
cp companion/dist/main.js "$ROOT/companion/dist/"
printf '{ "type": "module" }\n' > "$ROOT/companion/package.json"
cp -R node_modules/@vscode/tree-sitter-wasm "$ROOT/node_modules/@vscode/"
cp scripts/macos/uninstall.sh "$ROOT/uninstall.sh"
printf '#!/bin/sh\nexec "%s/node" "%s/companion/dist/main.js" "$@"\n' "$APP" "$APP" > "$ROOT/tracely-host"
chmod 755 "$ROOT/tracely-host" "$ROOT/node" "$ROOT/uninstall.sh"
node companion/dist/install-host.js --manifest "$APP/tracely-host" > "$ROOT/com.tracely.companion.json"

mkdir -p "$STAGE/scripts" release
cp scripts/macos/postinstall "$STAGE/scripts/postinstall"
chmod 755 "$STAGE/scripts/postinstall"
OUT="release/Tracely-$VERSION.pkg"
set -- --root "$STAGE/root" --scripts "$STAGE/scripts" --identifier com.tracely.companion --version "$VERSION" --install-location /
if [ -n "${DEVELOPER_ID_INSTALLER:-}" ]; then set -- "$@" --sign "$DEVELOPER_ID_INSTALLER"; fi
pkgbuild "$@" "$OUT"

if [ -n "${DEVELOPER_ID_INSTALLER:-}" ] && [ -n "${NOTARY_PROFILE:-}" ]; then
  xcrun notarytool submit "$OUT" --keychain-profile "$NOTARY_PROFILE" --wait
  xcrun stapler staple "$OUT"
  echo "Wrote $OUT (signed and notarized)"
else
  echo "Wrote $OUT (unsigned: set DEVELOPER_ID_INSTALLER and NOTARY_PROFILE to sign and notarize)"
fi
