# Board
An **optional** dashboard for [Kumo](../kumo/README.md)'s job queues: [Bull Board](https://github.com/felixmosh/bull-board)
plus two extra pages. Kumo runs the same with or without it; the board only reads (and, for site
jobs, retries or removes) jobs in the same Redis.

## Setup
```sh
pnpm install
pnpm start
```
Then open `http://127.0.0.1:5911/admin/queues`.

No config is needed when it runs on the same machine as Kumo: it reads Redis's address from
`../kumo/config.jsonc`. To change anything, `cp config.example.jsonc config.jsonc` (JSON with
comments; only the values you change are needed).

## Pages
| URL | What it shows |
| --- | --- |
| `/admin/queues` | Bull Board: every queue, its jobs, their data, logs and errors |
| `/admin/sorted-jobs` | Finished jobs across all queues, longest run time first |
| `/admin/search-manga` | Every job for one manga ID (auto updates, refetches, user adds) |

The two extra pages read at most `pages.maxJobsPerQueue` (500) of the newest jobs per queue and
state, so they stay fast however much history Redis holds.

## Queues
Queues are found in Redis on their own (and re-checked every minute), so a new site's queue
appears without editing anything. In `config.jsonc`:
- `queues.displayNames`: the names shown in the sidebar
- `queues.hide`: old queues that still have keys in Redis
- `queues.readOnly`: shown without retry/remove buttons. By default the parent queues
  (`auto-update`, `user-bulk`), where a retry does nothing useful

Cover images in job data are shown as their size, not their bytes.

## Access
By default it listens on `127.0.0.1` only. The board can retry, promote and remove jobs, so don't
open it to a network (`server.host: "0.0.0.0"`) without something checking who's asking.

To reach it from elsewhere, put it behind Cloudflare Access, the same way as Kumo:
1. Route a tunnel hostname (e.g. `board.example.com`) to `http://localhost:5911`.
2. Add a self-hosted Access application for it, with an **Allow** policy for your email. This
   one is used from a browser, so it's a login rather than a service token.
3. Set `server.cloudflareAccess.teamDomain` and `.audience` (the application's AUD tag) in
   `config.jsonc`, so requests that skip Cloudflare are refused too.
