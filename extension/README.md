# Manga Tracker Extension

A Plasmo browser extension for tracking manga chapters across supported reading platforms. It uses Better Auth to connect to the Manga Tracker backend and sync reading progress.

## Prerequisites

- Node.js 18 or newer
- pnpm
- Chrome or Firefox

## Installation

From this directory:

```bash
pnpm install
```

Copy `.env.example` to `.env.development` and/or `.env.production` and set the website server's
URL:

```env
PLASMO_PUBLIC_BACKEND_URL=https://your-backend.com
```

`pnpm dev` and the `:staging` builds use `.env.development`; the other builds use `.env.production`.

## Development

Start the Plasmo watcher:

```bash
pnpm dev
```

For Chrome, load this generated directory in `chrome://extensions/`:

```text
build/chrome-mv3-dev/
```

It contains the generated `manifest.json`. Keep the watcher running while developing and reload the extension after changes. The `.plasmo/` directory is an internal Plasmo workspace and should not be loaded as an unpacked extension.

The development package includes Plasmo's live-reload support, which may cause Chrome to show a broad site-access warning. This is development tooling, not access to other installed apps or device services. For the least-privilege browser prompt, use the production package from `build/chrome-mv3-prod/`.

## Production Builds

```bash
pnpm build:chrome
```

Chrome MV3 output:

```text
build/chrome-mv3-prod/
```

```bash
pnpm build:firefox
```

Firefox MV2 output:

```text
build/firefox-mv2-prod/
```

Build both targets with `pnpm build:all`. Every `build*` script clears `build/` and `.plasmo/`
first. The `:staging` variants (`build:staging`, `build:all:staging`, ...) build against
`.env.development`.

## Loading the Extension

### Chrome

1. Open `chrome://extensions/`.
2. Enable Developer mode.
3. Click Load unpacked.
4. Select `build/chrome-mv3-dev/` for development or `build/chrome-mv3-prod/` for production.

### Firefox

1. Open `about:debugging#/runtime/this-firefox`.
2. Click Load Temporary Add-on.
3. Select `build/firefox-mv2-prod/manifest.json`.

## Project Structure

```text
extension/
├── assets/               # Plasmo assets, including the extension icon
├── build/                # Generated Plasmo builds
├── src/
│   ├── auth/             # Better Auth client
│   ├── background.ts     # Plasmo background entrypoint
│   ├── background/       # Background message handling, sending saves (and retrying them)
│   ├── contents/         # Plasmo content-script entrypoints (manga sites, and the website itself)
│   ├── content/          # Content-script implementation
│   ├── core/             # Shared tracking logic
│   ├── popup.tsx         # Plasmo popup and login state
│   ├── shared/           # Shared utilities and messaging
│   └── sites/            # Site detection and parsers
├── scripts/              # release-firefox.mjs
├── tests/sites/          # Live site checks for the adapters
├── package.json          # Scripts, manifest settings, and dependencies
└── tsconfig.json         # TypeScript configuration
```

Plasmo generates the browser manifest from `package.json` and the entrypoint configuration. `public/` only holds larger icons for the store listing.

## Available Scripts

| Command | Description |
| --- | --- |
| `pnpm dev` | Watch and build the Chrome development package |
| `pnpm build` | Clean, then build the Chrome production package |
| `pnpm build:chrome` / `build:firefox` | Build one target (no clean) |
| `pnpm build:all` | Clean, then build both targets |
| `pnpm build:staging` / `build:all:staging` | Same, against `.env.development` |
| `pnpm package:chrome` / `package:firefox` / `package:all` | Zip the production builds for the stores |
| `pnpm package:source` | Zip the source for Mozilla's review: what git tracks, nothing ignored (see [BUILDING.md](BUILDING.md)) |
| `pnpm release:chrome` | Build, upload to the Chrome Web Store and submit for review; `--status` shows what's live / in review |
| `pnpm release:firefox` | Build, have Mozilla sign, and publish the self-hosted Firefox add-on (see below) |
| `pnpm release` | Guided release of both, asking before each step; `--finish` after Chrome's review (see [RELEASING.md](RELEASING.md)) |
| `pnpm release:all` | Lint Firefox, check Chrome, release Firefox, submit Chrome, no questions |
| `pnpm lint:firefox` | Build Firefox and run Mozilla's linter (what an upload is checked against) |
| `pnpm test:sites` | Live check of every site adapter in a real browser (`tests/sites/cases.json`) |
| `pnpm test:sites:server` | Same, also comparing with [Kumo](../kumo/README.md)'s scrapers (needs `pnpm build` in `kumo/` and Redis) |

## Supported Sites

- Asura Scans
- Atsumaru (atsu.moe)
- Comix
- MangaDex
- MangaDot (mangadot.net)
- MangaFire
- MangaNato

Adapters live in `src/sites/`; `pnpm test:sites` checks them against live pages.

## Troubleshooting

If the extension does not load, confirm that the selected directory contains `manifest.json`. For development, ensure `pnpm dev` is still running and use the reload button in the browser's extension page after rebuilding.

The extension only declares `storage`, `alarms` (a timer to retry saves that couldn't reach the server), the configured Manga Tracker backend, and content-script access for the supported manga sites. It does not request access to other installed applications or device services.

If API requests fail, verify `PLASMO_PUBLIC_BACKEND_URL`, backend CORS/trusted-origin settings, and that the account is signed in. The popup displays a sign-in action when no Better Auth session is available.

The popup's **Recent problems** lists chapters that didn't save and why, and **Copy debug info** copies the page, the extension's pending saves and those problems as JSON for a bug report. A finished chapter is never dropped because the server can't be reached: it waits (the badge says "Not synced yet") and is retried about once a minute, and when the browser comes back online.

## Publishing

See [RELEASING.md](RELEASING.md): one-time setup, then `pnpm release:firefox` and
`pnpm release:chrome` for each update.
