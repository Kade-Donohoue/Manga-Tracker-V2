# Manga Tracker V2
 A web-based platform designed to streamline manga tracking across various websites. Built with Cloudflare and React, it offers a fast, reliable, and modern experience for manga readers. Users can easily browse and view chapters, add new manga to their collection, and access detailed reading statistics — all from a centralized, intuitive interface. Behind the scenes, Kumo (its scraping server) automates data collection, while Cloudflare ensures high availability and performance.

## How to Use

There are two supported options for using **MangaTracker**:

1. **Use the Hosted Version**  
   Visit [**manga.kdonohoue.com**](https://manga.kdonohoue.com) to start tracking and reading manga instantly — no setup required.

2. **Self-Host the App**  
   Prefer running it yourself? You can deploy the app on your own infrastructure.  
   Instructions for self-hosting are available below.

## Support / Help

Have a question, suggestion, or need a hand? Come hang out in our [**Discord Server**](https://discord.gg/WzuRuHzMGq)!

## Self Hosting Instructions

### Project Structure

Each folder has its own `README.md` with setup instructions for that part.

| Folder | What it is | Needed? |
| --- | --- | --- |
| [`website/`](website/README.md) | The React web app (Cloudflare Pages) and its API server (Cloudflare Worker, D1, R2, KV) | **Required** |
| [`kumo/`](kumo/README.md) | Kumo, the scraping server: fetches manga data from the supported sites and keeps it up to date | **Required** |
| [`extension/`](extension/README.md) | Browser extension (Chrome, Firefox) that tracks your reading progress on manga sites | Optional |
| [`board/`](board/README.md) | Dashboard (Bull Board) for Kumo's job queues | Optional |
| [`utils/`](utils/README.md) | The 3.x to 4.x migration tool and old one-off scripts. **Check here when upgrading across a major version.** | Optional |
| [`slashCommandBot/`](slashCommandBot/README.md) | Discord bot; **not working** since 4.0 | — |

Start with `website/`, then `kumo/`.

### Root shortcuts
The root `package.json` runs the common tasks in the right package:

| Command | What it does |
| --- | --- |
| `pnpm install:all` | Installs every package |
| `pnpm dev` / `pnpm dev:all` / `pnpm dev:all:ext` | Website dev servers; `:all` adds the tunnel, `:ext` adds the extension watcher |
| `pnpm kumo` / `kumo:prod` | Starts Kumo with `config.dev.jsonc` / `config.prod.jsonc` |
| `pnpm board` | Starts the job board |
| `pnpm typecheck` | Type checks the website and Kumo |
| `pnpm deploy` | Deploys the website (server and client) |
| `pnpm db:migrate` / `db:migrate:prod` | Applies database migrations |
| `pnpm ext:build` / `ext:package` | Builds / zips the extension |
