# Releasing Tracely

Tracely ships as two pieces: the extension on the Chrome Web Store, and the companion installer.
There is no Tracely server. The installer is hosted wherever you publish releases (for example a GitHub release).

## 1. Build the macOS installer

Requirements: a Mac, and Node.js 20+ from nodejs.org. The installer bundles that Node binary. The official build is universal and is already signed by the Node.js Foundation with the hardened runtime, which notarization requires. Homebrew's Node is not signed that way.

```bash
export DEVELOPER_ID_INSTALLER="Developer ID Installer: Your Company (TEAMID)"
export NOTARY_PROFILE=tracely-notary   # created once with: xcrun notarytool store-credentials
npm run package:macos                  # → release/Tracely-<version>.pkg, signed, notarized, and stapled
```

Without the two variables you get an unsigned package, which is fine for local testing. The package installs to `/Library/Application Support/Tracely` and registers the companion for Chrome and Chromium for every user of the Mac. To remove it, run `sudo "/Library/Application Support/Tracely/uninstall.sh"`. Per-user data in `~/.tracely` is kept.

Upload the `.pkg` to your release page and note its https URL.

## 2. Build the Web Store package

```bash
VITE_TRACELY_INSTALLER_URL=https://…/Tracely-<version>.pkg npm run package:extension
# → release/tracely-extension-<version>.zip, with the manifest `key` removed
```

The installer URL is optional. Without it, `npm run package:extension` still builds the zip, but the panel's setup screen shows the from-source setup command instead of a download button. Set it for a public store release, so users without the source can install the companion.

The panel's "Install Tracely Service" screen links to that URL.

**First release only:** the store assigns a new extension ID. Save it in `extension/store-id.txt`, then rebuild the installer (step 1). The companion accepts only the IDs listed in `extension-id.txt` (the unpacked developer build) and `store-id.txt`.

## 3. Updates

- **Extension:** Chrome updates it automatically from the store.
- **Companion:** publish a new `.pkg`. When the extension and companion versions don't match, the panel shows "Update Tracely" with the download link. The companion never checks for updates on its own, because that would mean contacting a server.

Bump `version` in `extension/public/manifest.json`, `companion/package.json`, and `shared/src/version.ts` together.

## Store listing

The listing text, permission justifications, data-usage answers, and privacy policy are in `store-assets/LISTING.md`, next to the images they go with. The policy page to host is `store-assets/privacy-policy.html`.

Since 0.3.0 the manifest lists `https://*/*` under `optional_host_permissions`. Add its justification to the listing: nothing is granted at install, and the extension requests only the exact host a user configures (a self-managed GitLab, a Jira Data Center site, or a self-hosted Sentry) when they turn on repository or issue-page detection. Chrome can only prompt for origins the manifest lists as optional.
