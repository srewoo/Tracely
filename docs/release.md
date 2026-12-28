# Releasing Tracely

Tracely is one piece: the extension on the Chrome Web Store. There is no installer and no server, and it works the same on macOS, Windows, Linux, and ChromeOS.

## 1. Set the version

Set the same `version` in `extension/public/manifest.json`, `shared/src/version.ts`, and the three `package.json` files (`shared`, `engine`, `extension`, including their `@tracely/*` dependencies), then run `npm install` to update the lockfile. Update the version line in `README.md`.

## 2. Build the package

```bash
npm run check
npm run package:extension   # → release/tracely-extension-<version>.zip, with the manifest `key` removed
```

Or push a tag that matches the version (`v0.6.0`): `.github/workflows/release.yml` runs the same steps and puts the zip in a **draft** GitHub release.

## 3. Upload it

Upload the zip in the Chrome Web Store developer dashboard. The listing text, permission justifications, and data-usage answers are in `store-assets/LISTING.md` (kept out of the repository), next to the images. The policy page to host is `privacy-policy.html`.

Chrome updates installed copies from the store. A new permission in the manifest turns the extension off for existing users until they accept it, so prefer optional ones.

## Before a release, by hand

The tests use stand-ins for Chrome's file and permission prompts. In a real Chrome, check that:

1. a public Git URL connects after Chrome asks for access to that host, and gets a code map
2. **Choose folder…** connects a local repository, and still works after a Chrome restart (Chrome asks again)
3. an analysis finishes with your model
4. **Apply to working copy** changes only the files it lists, and keeps their permissions
