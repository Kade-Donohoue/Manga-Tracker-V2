# Kumo settings

Every setting in `config.jsonc`, what it does, and its default. The defaults live in
[settings.ts](src/settings.ts), which is the only place the code reads the config. A setting left
out of `config.jsonc` uses its default, so the file only needs the values you change. The three
required ones (`server.password`, `website.url`, `website.apiKey`) log a warning at startup when
missing.

Start from `config.example.jsonc`. The file is JSONC: `//` and `/* */` comments and trailing
commas are allowed. A syntax error stops the server at startup with the line and column. If
there's no `config.jsonc` but an older `config.json` exists, that is read instead.

## `server`: this server's API (called by the website)

| Setting | Default | What it does |
| --- | --- | --- |
| `port` | `80` | Port this server listens on. |
| `host` | `"0.0.0.0"` | Interface to listen on. `"0.0.0.0"` is all interfaces; `"127.0.0.1"` is this machine only, which is what you want behind a Cloudflare Tunnel running on the same machine. |
| `password` | *required* | Token the website must send as `Authorization: Bearer <password>` on every request. Must match the website's `KUMO_PASSWORD`. Generate one with `openssl rand -base64 32`. The `KUMO_PASSWORD` environment variable (or the older `PUPPETEER_SERVER_PASSWORD`) overrides it, so it can stay out of `config.jsonc`. With no password set, every request is refused. The old `pass` query/body field still works but logs a warning. |
| `cloudflareAccess.teamDomain` | `""` | Your Zero Trust team domain, e.g. `"myteam.cloudflareaccess.com"`. With `audience`, every request must carry a valid Cloudflare Access JWT (see the README's Cloudflare Tunnel section). |
| `cloudflareAccess.audience` | `""` | The Access application's **Application Audience (AUD) Tag**. |

## `website`: the website's server this one reports to

| Setting | Default | What it does |
| --- | --- | --- |
| `url` | *required* | Base URL of the website's server (the Cloudflare Worker). Auto updates, saves and cover uploads go to `<url>/api/serverReq/data/...`. |
| `apiKey` | *required* | Sent as `x-api-key` on every request to the website. Must be an API key of an **admin** account. |
| `gzipUpdateBody` | `false` | Gzips the auto-update body sent to the website. It saves the most when whole chapter lists are sent. |

## `redis`: job queue storage (Redis or Valkey)

| Setting | Default | What it does |
| --- | --- | --- |
| `host` | `"127.0.0.1"` | Redis host. |
| `port` | `6379` | Redis port. |
| `password` | `""` | Redis password; leave empty for a Redis without one. A password given to a Redis that has none only logs a warning. |

## `queue`

| Setting | Default | What it does |
| --- | --- | --- |
| `clearAtStart` | `true` | On startup, deletes every job in each site queue, including waiting ones, so restarting mid-update drops that update. Auto-update runs and user-add batches that were still waiting on those jobs are removed too; finished ones are kept (up to the limits below). |
| `keepCompletedUserJobs` | `1000` | How many completed **user-add** scrape jobs each site queue keeps, for the board and debugging. Auto-update and refetch scrape jobs expire after 2 days (7 if failed). |
| `keepFailedUserJobs` | `5000` | Same for failed user-add scrape jobs. |
| `keepUpdateRuns` | `12` | How many auto-update runs and admin refetches (the `auto-update` queue) are kept, completed and failed each. Each one holds every scraped result of its run, covers included, so this is what Redis memory mostly depends on. 12 is about a day at the default interval. Applied at startup as well as when runs finish. |
| `keepUserBatches` | `200` | Same for user-add batches (the `user-bulk` queue). |

## `browser`

| Setting | Default | What it does |
| --- | --- | --- |
| `headless` | `true` | `false` shows the Chrome window, to watch what a scraper does. The browser is the installed Google Chrome (Patchright's `chrome` channel). |

## `logging`: console output

| Setting | Default | What it does |
| --- | --- | --- |
| `level` | `"info"` | Lowest level printed: `error`, `warn`, `info` or `debug`. |
| `timestamps` | `true` | Start each line with the local date and time. Turn it off if something else (e.g. journald, Docker) already adds one. |

Lines look like `2026-11-25 19:36:01 INFO  [auto-update] Auto update saved: ...`. The tag says
where the line came from: `server`, `settings`, `auto-update`, `user-add`, `sites`, `job`, or a
site (`asura`, `comix`, ...).

| Level | What's logged |
| --- | --- |
| `error` | Something failed that needs attention: the website rejected an update, the manga list couldn't be downloaded, an added manga couldn't be saved, uncaught exceptions. |
| `warn` | Something went wrong but the server carried on: a manga couldn't be scraped, a cover upload failed, manga skipped for an unsupported URL, a scheduled auto update skipped because the last was still running, bad settings. |
| `info` | One line per event, not per manga: startup and each site's settings, auto update started / queued / saved (with counts), shutdown. |
| `debug` | Everything else: each manga as it's processed, scraped data, request details, Comix's raw chapter rows and harvest diagnostics, and every job-log line mirrored to the console. Very noisy; for debugging. |

Job logs (the Logs tab in Bull Board) are separate and always written in full, whatever the level.

## `notifications`: Discord-style webhooks

| Setting | Default | What it does |
| --- | --- | --- |
| `webhookUrls` | `[]` | Webhooks every notification is POSTed to, as `{ username: "Kumo: <title>", content: <message> }`. Empty = no notifications. |
| `updateSuccess` | `false` | After an auto update saves, sends "Update Success" with *updated / new chapters / failed* counts. |
| `updateFailure` | `true` | Sends a notification when saving an auto update to the website fails, and when scraped manga share a sourceId with another entry (likely duplicates to merge). |
| `mangaListFetchFailure` | `true` | Sends a notification when an auto update can't download the manga list from the website. |

Two notifications are always sent, whatever these say:
- **Failed jobs:** "Jobs: X/Y failed", with a count per site, when any manga in an auto update fails.
- **Skipped runs:** when a scheduled auto update comes round while the last one is still running, it's skipped (two runs would scrape every manga twice) and this is sent. If you see it often, raise `autoUpdate.intervalMs`.

## `sites`: per-site scraper settings

One entry per site, keyed by the site's name: `asura`, `atsumaru`, `comix`, `mangadex`, `mangadotnet`,
`mangafire`, `manganato`. Every field is optional. A missing field (or a missing site) uses that
site's default from `SITE_DEFAULTS` in [settings.ts](src/settings.ts), so a new scraper works without
a config entry. `"comix": false` is short for `"comix": { "enabled": false }`.

```jsonc
"sites": {
  "asura": { "enabled": true, "concurrency": 1, "rateLimit": { "maxJobs": 1, "perMs": 2000 } },
  "mangadex": { "rateLimit": null },
  "comix": { "chapterListGapMs": { "min": 2500, "max": 5000 } }
}
```

| Field | Default | What it does |
| --- | --- | --- |
| `enabled` | `true` | `false` starts no worker for the site, so its URLs count as unsupported: adding one of its manga fails, and auto updates skip its manga. |
| `concurrency` | `1` | How many of the site's jobs run at once. They share one browser, so raise it carefully. |
| `rateLimit` | see below | At most `maxJobs` jobs **started** per `perMs` milliseconds, for this site's queue. `null` = no limit. Partial values merge with the site's default (`{ "perMs": 5000 }` keeps the default `maxJobs`). A site without a default limit needs both numbers. |
| `jobTimeoutMs` | `300000` (5 min); Comix `1200000` (20 min) | A scrape still running after this many milliseconds fails, freeing the worker (BullMQ has no timeout of its own). Failed scrapes retry with exponential backoff (30 s, then 60 s, ...; 5 s steps for user adds and refetches). |
| `chapterListGapMs` | Comix: `{ "min": 2500, "max": 5000 }` | **Comix only.** Random gap between chapter-list page requests, shared by every Comix job. Comix blocks paging that is too fast or too evenly spaced. |
| `chapterListApi` | Comix: `true` | **Comix only.** Read the chapter list from the site's API, 100 rows a request, signing requests with the key the site's own script holds (see `src/sites/comixApi.ts`). If that fails (Comix changes its signing or encryption every week or two), the job falls back to paging the list on the page, 20 rows a click. `false` always pages the list. |

Default rate limits: `asura` 1 job / 2000 ms, `mangafire` 2 jobs / 2000 ms; others none.

The server prints each site's effective settings at startup (`Site ...` lines).

## `autoUpdate`

| Setting | Default | What it does |
| --- | --- | --- |
| `runAtStart` | `true` | Runs an update when the server starts, separate from the schedule (skipped if a run is already going). Restarting just before a scheduled run means two runs close together; the scheduled one is skipped if the startup run is still going. |
| `repeat` | `true` | Runs updates on `schedule`, using a BullMQ job scheduler stored in Redis, so a restart doesn't move it. A run missed while Kumo was down happens once when it's back. With `false`, the schedule is removed and updates only happen at startup (if `runAtStart`) or when started from the admin panel. |
| `schedule` | `""` | When runs start, as a cron pattern **with seconds**: `"0 0 */2 * * *"` is every 2 hours on the hour, `"0 30 */3 * * *"` every 3 hours at half past, `"0 0 8,20 * * *"` at 8:00 and 20:00. Empty: built from `intervalMs`. An invalid pattern logs an error and falls back to `intervalMs`. |
| `timezone` | `""` | Time zone for `schedule`, e.g. `"America/New_York"`. Empty: this machine's. |
| `intervalMs` | `7200000` | Used when `schedule` is empty: runs on the clock at this interval (2 hours: 0:00, 2:00, 4:00, ...). It has to divide an hour (1–30 min) or a day (1–24 h) evenly; other values round to the nearest one that does, with a warning. |
| `coverCheckDays` | `7` | Days between checks of each manga's cover, and of the author, description and titles read with it. A cover that differs from every stored one is saved as a new cover; an unchanged one isn't uploaded. On Comix this is also when the whole chapter list is walked. |
| `checkCoversEveryRun` | `false` | Checks every cover on **every** update instead of every `coverCheckDays`. See below. |
| `coverHashThreshold` | `6` | How many of the 64 bits of two cover hashes may differ for them to count as the same picture. Raise it if re-encoded copies of the same cover get saved as new covers; lower it if a changed cover isn't noticed. |
| `sendUnchangedManga` | `false` | Sends every manga to the website after each update, even with nothing new. Unchanged chapter lists still aren't sent, so this mostly refreshes names, URLs and `updateTime`. |
| `updateSourceIds` | `true` | Lets updates change a manga's `source` and `sourceId` (when a site re-ids a manga). A sourceId that already belongs to another manga is kept as it was and reported as a likely duplicate. Admin refetches always do this. |

### `checkCoversEveryRun` in detail

This sets each auto-update job's `getIcon`, which every scraper treats as "fetch the cover now":
- **Covers:** every manga's cover is downloaded every run instead of weekly. An unchanged cover still isn't uploaded again, and a changed one is saved as a new cover.
- **Metadata:** authors, description and alt titles are read with the cover, so they refresh every run too.
- **Payload:** every manga counts as "cover checked", so every manga is sent to the website each run.
- **Comix:** a cover check always walks the whole chapter list, so this turns off both Comix shortcuts (skipping unchanged lists, and stopping at the first known chapter).

User adds and admin refetches always fetch the cover, so this setting doesn't affect them. With
weekly checks there's little reason to turn it on. For one manga's cover, use an admin refetch.

## Renamed settings

The config was reorganized. If you have an old `config.json`, here is where each setting went (and rename it to
`config.jsonc`).
Settings that did nothing were removed.

| Old | New |
| --- | --- |
| `serverCom.localPort` | `server.port` |
| `serverCom.serverPassWord` | `server.password` |
| `serverCom.serverUrl` | `website.url` |
| `serverCom.apiKey` | `website.apiKey` |
| `serverCom.gzipUpdateBody` | `website.gzipUpdateBody` |
| `queue.redisIp` | `redis.host` |
| `queue.password` | `redis.password` (now actually used) |
| `queue.clearQueuesAtStart` | `queue.clearAtStart` |
| `queue.removeCompleted` / `removeFailed` | `queue.keepCompletedUserJobs` / `keepFailedUserJobs` |
| `debug.headlessBrowser` | `browser.headless` |
| `debug.verboseLogging` | `logging.level`: `"debug"` for verbose, `"info"` otherwise. An old `logging.verbose: true` still counts as `"debug"`. |
| `notif.webhookUrls` | `notifications.webhookUrls` |
| `notif.batchSuccessNotif` | `notifications.updateSuccess` |
| `notif.batchFailureNotif` | `notifications.updateFailure` |
| `notif.updateFetchFailureNotif` | `notifications.mangaListFetchFailure` |
| `sites.allow*` | `sites.<site>.enabled`. The old flags had no effect; the new ones do. |
| `updateSettings.updateAtStart` | `autoUpdate.runAtStart` |
| `updateSettings.autoUpdateInfo` | `autoUpdate.repeat` |
| `updateSettings.updateDelay` | `autoUpdate.intervalMs` |
| `updateSettings.refetchImgs` | `autoUpdate.checkCoversEveryRun` |
| `updateSettings.coverCheckDays` / `coverHashThreshold` | `autoUpdate.coverCheckDays` / `coverHashThreshold` |
| `updateSettings.forceUpdateManga` | `autoUpdate.sendUnchangedManga` |
| `updateSettings.updateStaticValues` | `autoUpdate.updateSourceIds` |
| `rateLimits.mangaFireMax` / `mangaFireDuration` | `sites.mangafire.rateLimit.maxJobs` / `perMs` |
| `updateSettings.intitalMangaFire` | Removed: set `sites.mangafire.rateLimit` to `{ "maxJobs": 1, "perMs": 2000 }` for a first big import. |
| Removed (no effect): `notif.mangaFailureNotif`, `queue.instances`, `queue.mangaFireInstances`, `queue.instantClearJob`, `debug.remotePuppetDebug`, `debug.remotePuppetDebugPort`, `debug.memoryLogging`, `serverCom.testMode`, `browserPath` | |
