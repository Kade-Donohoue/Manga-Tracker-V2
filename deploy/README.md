# Deploy: Kumo with Docker Compose
Runs [Kumo](../kumo/README.md), Valkey, the [board](../board/README.md) and a Cloudflare Tunnel as
one Docker Compose stack, on any Linux host with Docker.

| Service | Image | Reached at (inside the stack) |
| --- | --- | --- |
| `kumo` | built from `../kumo` (Node, Google Chrome, Xvfb) | `http://kumo:8080` |
| `valkey` | `valkey/valkey:8`, in memory only | `valkey:6379` |
| `board` | built from `../board` | `http://board:5911` |
| `cloudflared` | `cloudflare/cloudflared` | outbound only |

No port is published on the host: the website reaches Kumo, and you reach the board, through the
tunnel.

**The stack keeps no state.** Valkey runs in memory only, and Kumo re-creates its auto-update
schedule on startup, so a restart only loses job history (what the board shows). To run the stack
on another machine, all you need are `.env` and the two `*.config.jsonc` files.

## Requirements
- Linux, amd64 (Google Chrome has no arm64 Linux build)
- [Docker Engine](https://docs.docker.com/engine/install/) with the Compose plugin
- About 2 CPU cores and 3–4 GB of RAM, most of it for Chrome while scraping
- A Cloudflare Tunnel that runs from a token (set up in the Zero Trust dashboard)

Docker can also run inside an LXC container, for example on Proxmox. Use an unprivileged
container with the `nesting` and `keyctl` features turned on.

## Configure
In this directory:
```sh
cp .env.example .env                             # KUMO_PASSWORD, TUNNEL_TOKEN, TZ
cp kumo.config.example.jsonc kumo.config.jsonc
cp board.config.example.jsonc board.config.jsonc
```
- **`.env`:** set `TZ` to the timezone where the machine is (e.g. `America/New_York`). Containers
  default to UTC, and Cloudflare challenges a browser whose timezone doesn't match its IP, which
  shows up as `Blocked by Cloudflare` on MangaDot.
- **`kumo.config.jsonc`:** fill in `website.url` and `website.apiKey`, and add any other Kumo
  settings ([CONFIG.md](../kumo/CONFIG.md)). Leave `server.host`, `server.port` and `redis.host`
  as they are in the example: they're what the stack expects.
- **`board.config.jsonc`:** fill in `cloudflareAccess` if the board is behind Cloudflare Access.
  It should be: the board can retry and remove jobs.
- **Tunnel:** in the tunnel's public hostnames, point Kumo's hostname at `http://kumo:8080` and the
  board's at `http://board:5911`. Set the website's Kumo URL to Kumo's hostname.

All three config files are gitignored.

## Start
```sh
docker compose up -d --build
docker compose logs -f kumo
```
To try a config without the tunnel, start only Kumo and Valkey with `docker compose up --build kumo valkey`.
With `autoUpdate.runAtStart` on, an auto update starts right away and launches Chrome, which shows
that the browser works.

Only run one Kumo stack per website at a time: each instance runs its own auto updates.

## Update
```sh
git pull && docker compose up -d --build
```
Kumo gets 40 s to stop (`stop_grace_period`), which gives running jobs their 30 s to finish.

## Notes
- **Board on demand:** uncomment `profiles: [board]` in compose.yaml. The board then only starts
  with `docker compose --profile board up -d board`; stop it with `docker compose stop board`.
- **Memory limits:** `mem_limit` on the `kumo` service and `--maxmemory` on Valkey (both commented
  in compose.yaml). Valkey must keep `maxmemory-policy noeviction`, which BullMQ needs.
- **Chrome:** runs headful (`browser.headless: false`) on an Xvfb display (`:99`) inside the `kumo`
  container. If it fails to launch, try `security_opt: [seccomp=unconfined]` on the `kumo` service.
