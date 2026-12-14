# Building and releasing the extension

How to build the extension and ship an update to Chrome and Firefox users.

| Browser | Distributed through | Release command | Who publishes |
| --- | --- | --- | --- |
| Chrome, Edge, Brave | Chrome Web Store | `pnpm release:chrome` | Google, after review (hours to days) |
| Firefox | Self-hosted (signed by Mozilla, served from our R2 bucket) | `pnpm release:firefox` | The script, as soon as Mozilla signs it (minutes) |

Everything below runs in `extension/`.

## Building

```sh
pnpm install
pnpm build:all      # both browsers, production settings (.env.production)
```

| Command | Output |
| --- | --- |
| `pnpm build` / `pnpm build:chrome` | `build/chrome-mv3-prod/` |
| `pnpm build:firefox` | `build/firefox-mv2-prod/` |
| `pnpm build:all` | both; clears `build/` first |
| `pnpm build:all:staging` | both, against the dev site (`.env.development`) |
| `pnpm package:chrome` / `package:all` | zips of the builds, for uploading by hand |
| `pnpm package:source` | source code zip for Mozilla's review (see [BUILDING.md](BUILDING.md)) |

To try a build, load `build/chrome-mv3-prod/` unpacked in `chrome://extensions`, or
`build/firefox-mv2-prod/manifest.json` in `about:debugging` (see the [README](README.md)).

## One-time setup

All release settings live in `extension/.env.release`, which is gitignored. Start from the
template:

```sh
cp .env.release.example .env.release
chmod 600 .env.release
```

### Firefox (addons.mozilla.org)

1. addons.mozilla.org > **Developer Hub > Tools > Manage API Keys > Generate new credentials**.
2. Put the **JWT issuer** (`user:…`) in `AMO_JWT_ISSUER` and the **JWT secret** in
   `AMO_JWT_SECRET`. The secret is shown once; if it's lost or leaked, revoke and regenerate.
3. The add-on ID in `package.json` (`manifest.browser_specific_settings.gecko.id`,
   `tomari-manga-tracker@kdonohoue.com`) must match the add-on on AMO (its "UUID"), or signing
   creates a new, separate add-on.
4. `R2_BUCKET=prod-manga-image`: production serves Firefox updates from this bucket. The script
   uploads to it with wrangler, so `npx wrangler login` with the Cloudflare account first
   (`npx wrangler whoami` to check).

### Chrome (Chrome Web Store)

1. **Google Cloud Console** (project `manga-tracker-479203`):
   1. **APIs & Services > Library**: enable **Chrome Web Store API**.
   2. **IAM & Admin > Service Accounts**: create a service account. It needs **no** roles.
   3. Open it > **Keys > Add key > Create new key > JSON**. Save the file outside the repo
      (e.g. `~/.config/tomari/cws-service-account.json`) and put its path in
      `CWS_SERVICE_ACCOUNT_KEY`.
2. **Chrome Web Store Developer Dashboard** (chrome.google.com/webstore/devconsole), signed in
   as the extension's publisher:
   1. **Account > Service accounts**: add the service account's email
      (`…@manga-tracker-479203.iam.gserviceaccount.com`). One per publisher.
   2. `CWS_PUBLISHER_ID`: the id in the address bar after `/devconsole/`.
   3. `CWS_EXTENSION_ID`: click the extension; the 32-letter id after the publisher id.
3. Check it: `pnpm release:chrome --status` should list what's published and in review.

The store extension's ID must be in the server's `TRUSTED_ORIGINS`
(`chrome-extension://<CWS_EXTENSION_ID>`), or signing in from the store copy fails.

## Releasing an update

**Guided:** `pnpm release` walks through the steps below, asking before each one (y = do it,
s = skip, q = stop). It suggests the version bump, lints the Firefox build, offers to commit,
checks Chrome can take the version, then asks whether to submit Chrome and release Firefox
(both up front, so you can walk away). Chrome is submitted first, since its review takes hours
either way; Firefox then waits for Mozilla's signing (~5 min) and publishes. Once Chrome's review passes, `pnpm release --finish` does step 5 (sets
`EXTENSION_CHROME_VERSION` and deploys the server), again asking first. Nothing is pushed.

**All at once:** `pnpm release:all` (no questions) lints Firefox, checks Chrome, then runs
`release:chrome` and `release:firefox`, stopping at the first failure. Bump and commit first;
step 5 is still by hand (or `pnpm release --finish`).

`pnpm lint:firefox` on its own builds Firefox and runs Mozilla's linter (errors fail; known
harmless warnings are marked "expected").

### The steps

1. **Bump the version** in `package.json` (`"version"`). Both stores refuse a version they've
   already seen, and a Firefox version can never be signed twice.
2. **Commit** the release (`extension: vX.Y.Z`), so what ships is what's in git; Mozilla gets
   the source from it.
3. **Firefox:**
   ```sh
   pnpm release:firefox
   ```
   1. Refuses a version that's already in `updates.json`.
   2. Builds, zips the source, and sends both to Mozilla to sign (unlisted channel; the source is
      only visible to Mozilla's reviewers).
   3. Waits for signing (automated review, usually minutes), downloads the signed `.xpi`.
   4. Uploads the `.xpi`, then `updates.json`, to R2. Installed copies update within a day
      (about:addons > gear > **Check for Updates** to update now).
4. **Chrome:**
   ```sh
   pnpm release:chrome
   ```
   1. Refuses if the version is already in the store or another version is still in review.
   2. Builds and zips, checks the zip's version, uploads it and submits it for review.
   3. Google publishes it when review passes. Check with `pnpm release:chrome --status`
      (`--check` only says whether this version could be submitted now).
5. **When the Chrome version is live** (`--status` says so): in
   `website/packages/server/wrangler.jsonc`, set `"EXTENSION_CHROME_VERSION": "X.Y.Z"` under
   `env.production.vars`, then `pnpm deploy:server` from the repo root. That turns on the site's
   "update available" notice for Chrome users. (Firefox's version is read from `updates.json`, so
   it needs nothing.) Don't set it earlier: users would be told about an update they can't get.
6. **Check:** `curl https://manga.kdonohoue.com/api/extension/latest` shows both versions.

## Releasing by hand

- **Chrome:** `pnpm build && pnpm package:chrome`, then Developer Dashboard > the extension >
  **Package > Upload new package** with `manga-tracker-extension-chrome.zip`, and **Submit for
  review**.
- **Firefox:** use the script; it also publishes the update to our server, which the Developer
  Hub can't do. If signing succeeded but the script stopped before uploading (e.g. approval took
  longer than its 15-minute wait), the version is used up on AMO: download the signed `.xpi` from
  the Developer Hub, and upload it and an updated `updates.json` to
  `prod-manga-image/extension/firefox/` (see `scripts/release-firefox.mjs` for the layout), or
  bump the version and release again.

## Troubleshooting

To see Mozilla's warnings before uploading: `pnpm lint:firefox`.

| Message | Cause | Fix |
| --- | --- | --- |
| `Set AMO_JWT_ISSUER and AMO_JWT_SECRET` | `.env.release` missing or empty | See [Firefox setup](#firefox-addonsmozillaorg) |
| `Version X is already released` | Version already in `updates.json` | Bump `version` |
| Mozilla: `Unsupported file type` | Old web-ext (8.x) on Node 22+ | The script pins web-ext 10.8.0; don't downgrade it |
| Mozilla warning: `Unsafe assignment to innerHTML` (popup) | React's own code in the popup bundle | Expected; nothing to fix |
| Mozilla warning: `data_collection_permissions` missing | The declaration was removed from `package.json` (`browser_specific_settings.gecko`) | Put it back; it must list what the extension sends (currently `authenticationInfo`, `websiteContent`, `browsingActivity`) |
| Mozilla: version already exists | It was submitted before (script or website) | Bump `version` |
| `wrangler … The specified key does not exist` on the first release | No `updates.json` in the bucket yet | Expected; the script starts a new one |
| Chrome: `Chrome Web Store API has not been used in project …` | API not enabled | Enable it (the message has a link); wait a few minutes |
| Chrome: `Permission denied on resource 'publishers/…'` | Service account not added to the publisher, or wrong IDs | Developer Dashboard > Account > Service accounts; check both IDs |
| Chrome: `Google refused the service account key` | Key revoked or wrong file | Create a new JSON key |
| Chrome: `Another version … is still in review` | A submission is pending | Wait, or cancel it in the Developer Dashboard |
