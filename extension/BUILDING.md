# Building from source

Instructions for reproducing the Firefox build of this extension (e.g. for Mozilla's source
code review). The build bundles and minifies `src/` with [Plasmo](https://www.plasmo.com/).

## Requirements
- Node.js 26 (LTS) or newer
- pnpm 10 or newer (`npm install -g pnpm`)
- Linux, macOS or Windows; no other tools are needed

## Steps
From this folder:

```sh
pnpm install --frozen-lockfile
pnpm build:firefox
```

The build is written to `build/firefox-mv2-prod/`; that folder is what gets signed and shipped.

`.env.production` holds the public values compiled into the build (the website the extension
talks to). It's included in the source archive; in a fresh git checkout, copy `.env.example` to
`.env.production` and set `PLASMO_PUBLIC_BACKEND_URL`.

## Layout
| Path | What's there |
| --- | --- |
| `src/` | All extension code (TypeScript/React), the only input to the build |
| `assets/` | The icon Plasmo builds the extension's icons from |
| `public/` | Larger icons for the store listing; not part of the build |
| `package.json` | Dependencies, build scripts and the manifest settings Plasmo turns into `manifest.json` |
| `pnpm-lock.yaml` | Exact dependency versions |
| `scripts/`, `tests/` | Release tooling and live site tests; not part of the build |
