# Kumo
*Kumo (蜘蛛) is Japanese for "spider".* The scraping server behind Tomari: it scrapes manga data
(chapter lists, covers, metadata) from the supported sites for the website. The website asks it
to add manga, and it runs auto updates on a timer, sending only what changed
back to the website's server. It uses [Patchright](https://github.com/Kaliiiiiiiiii-Vinyzu/patchright)
(a Playwright fork) with BullMQ job queues.

## Supported sites
AsuraScans, Atsumaru (atsu.moe), Comix, MangaDex, MangaDot (`mangadotnet`, mangadot.net), MangaFire, MangaNato. Each can be turned
off or rate limited under `sites` in the config.

## Requirements
- Node.js and pnpm
- [Google Chrome](https://www.google.com/chrome/) installed (the browser it drives)
- Redis, or a drop-in replacement like [Valkey](https://github.com/valkey-io/valkey)
- An API key of an **admin** account on the website (`website.apiKey`)

## Setup
1. `cp config.example.jsonc config.jsonc` and fill in at least `server.password`,
   `website.url` and `website.apiKey`
2. `pnpm install`
3. `pnpm start` (compiles, then runs `dist/app.js`)

`pnpm start:dev` / `pnpm start:prod` copy `config.dev.jsonc` / `config.prod.jsonc` over
`config.jsonc` first, for keeping one config per environment. All three are gitignored.

## Configuration
`config.jsonc` is JSON with comments (and trailing commas) allowed. Only the values you change
are needed; the rest use their defaults. Every setting, what it does and its default:
[CONFIG.md](CONFIG.md). An older `config.json` is still read if there's no `config.jsonc`
(with a warning to rename it).

## Layout
| Path | What's there |
| --- | --- |
| `src/app.ts` | Entry point: the HTTP API the website calls (`/getManga`, `/refetchManga`, ...) |
| `src/auth.ts` | Auth check on every request (bearer token, optional Cloudflare Access JWT) |
| `src/settings.ts`, `src/jsonc.ts` | Reads `config.jsonc` over the defaults |
| `src/autoUpdate.ts` | The timed auto update of every tracked manga, and admin refetches |
| `src/userAdd.ts` | Batches of manga added by users |
| `src/sites/` | One scraper per site; `index.ts` registers them and routes URLs to the right one |
| `src/browser.ts`, `src/redis.ts` | The shared Chrome instance and the Redis connection |
| `src/hashing.ts` | Chapter-list and cover hashes, so unchanged data isn't re-sent |
| `src/logger.ts`, `src/util.ts`, `src/types.ts` | Logging, webhook notifications and helpers, shared types |

To add a site: add a scraper in `src/sites/`, register it in `src/sites/index.ts`, and add its
defaults to `SITE_DEFAULTS` in `src/settings.ts` if it needs any. The [board](../board/README.md)
picks up its queue on its own (optionally give it a name in the board's `queues.displayNames`).

## Auth
The website authenticates with `Authorization: Bearer <KUMO_PASSWORD>`. Set the same random value
in the website's `KUMO_PASSWORD` and Kumo's `server.password` (or the `KUMO_PASSWORD` environment
variable here): `openssl rand -base64 32`.

## Jobs
Each manga is scraped by a job in its site's queue; an auto update or user add is a parent job
(`auto-update`, `user-bulk`) that collects its manga's results and sends them to the website.
- **Timeouts:** a scrape running longer than `sites.<site>.jobTimeoutMs` fails (BullMQ has no
  timeout of its own); failed scrapes retry with exponential backoff.
- **Retention:** parent jobs hold their manga's results, covers included, so only the newest
  `queue.keepUpdateRuns` / `keepUserBatches` are kept (trimmed at startup too). Site jobs expire
  by age (2 days completed, 7 days failed).
- **Restarts:** on SIGTERM / Ctrl+C, running jobs get 30 s to finish before the workers close.

### Starting auto updates
Runs are started by trigger jobs in the `auto-update-trigger` queue, taken one at a time:
- **Schedule:** a BullMQ job scheduler adds one on `autoUpdate.schedule` (a cron pattern; by
  default every `intervalMs` on the clock, e.g. every 2 h on the hour). It lives in Redis, so a
  restart doesn't move it, and the next run time shows on the board and the website.
- **Startup:** one more when Kumo starts, if `autoUpdate.runAtStart`.
- **Admin panel:** the website's Auto updates card (`POST /autoUpdate`).

Only one run goes at a time: a scheduled run that comes round mid-run is skipped (and reported),
and a manual one is refused with 409.

| Endpoint | What it does |
| --- | --- |
| `POST /autoUpdate` | Start a run now. Body (all optional): `covers` (every cover, description, authors, alt titles), `fullChapterLists` (no Comix shortcuts), `resendChapters` (send every list in full, replacing what's stored), `sendUnchanged`, `updateSourceIds` (default: config), `sites` (queue names). 202, or 409 while a run is going. |
| `GET /autoUpdate/status` | The running run with progress, the last finished one, the next scheduled time, enabled sites and the config defaults. |

To watch the queues, run the optional [board](../board/README.md).

## Cloudflare Tunnel + Access (optional)
Run the server without opening a port, reachable only by the website's Worker:

1. **Tunnel**: create a tunnel (`cloudflared tunnel create manga-scraper`) and route a public
   hostname such as `scraper.example.com` to `http://localhost:<server.port>`. Set
   `server.host` to `"127.0.0.1"` so the server only listens locally.
2. **Access application**: in Zero Trust > Access > Applications, add a self-hosted application
   for that hostname, with one policy whose action is **Service Auth** and whose rule is the
   service token below. Copy the application's **AUD tag**.
3. **Service token**: in Zero Trust > Access > Service Auth, create a service token and set its
   Client ID and Secret as the website's `CF_ACCESS_CLIENT_ID` / `CF_ACCESS_CLIENT_SECRET`
   (`wrangler secret put`, or `.env.production` before `pnpm deploy`). Set `KUMO_URL` to
   `https://scraper.example.com`.
4. **Verify on the origin** (recommended): set `server.cloudflareAccess.teamDomain` and
   `.audience` in `config.jsonc`. Every request must then carry a valid Access JWT, so nothing that skips
   Cloudflare (e.g. something else on the machine hitting the port) is accepted.

The bearer token is still checked, so a leaked service token alone isn't enough.

## How auto updates work
Auto updates never download or upload whole chapter lists when they can avoid it: the website sends each manga's chapter count and a hash of its list, and only new chapters (or, when the list changed in other ways, the whole list) are sent back.

Comix auto updates skip the chapter list when the site's last upload is older than the last check, and otherwise page only until the first known chapter. The weekly cover check (`coverCheckDays`) walks the whole list, catching chapters inserted below the newest one and better uploads of older chapters.

Comix moves domains (comix.to became comix.li in Dec 2026). The primary domain and its mirrors are set at the top of `src/sites/comix.ts` (`COMIX_PRIMARY`, `COMIX_FALLBACKS`; the site's hub mycomix.info lists the current ones). Each job tries the primary first and moves to the next mirror when a domain fails or redirects to its "we moved" page. Only the path of a submitted URL is used, so old comix.to URLs still work, and the `urlBase` sent back is on the domain that worked, so stored links move over on the next auto update. Chapter lists come from the site's API, 100 rows a request (`src/sites/comixApi.ts`), falling back to paging the list on the page if Comix has changed its signing (see `chapterListApi` in CONFIG.md).
