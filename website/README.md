# Website

The web app and its API, both on Cloudflare:

- **`packages/client`**: React + Vite app, deployed to Cloudflare Pages
- **`packages/server`**: Hono API on a Cloudflare Worker, with D1 (database), R2 (cover images) and
  KV, and Better Auth for accounts. See [its README](packages/server/README.md).

It needs [Kumo](../kumo/README.md), the scraping server, running to add and update manga.

## Cloudflare setup
You need a Cloudflare account with a domain on it.

1. Copy `packages/server/wrangler.example.jsonc` to `packages/server/wrangler.jsonc`.
2. Create a **D1 database**, an **R2 bucket** and a **KV namespace**, and put their IDs in
   `wrangler.jsonc`, for the dev environment and under `env.production`.
3. Connect the R2 bucket to a subdomain; that URL is `VITE_IMG_URL`.
4. Create the tables: `pnpm db:migrate` (dev) or `pnpm db:migrate:prod` (production).

## Environment
`cp example.env .env.dev` (and `.env.production` for deploying), then fill in every value.
Both files live in this folder: the client reads them through Vite, and the server's `pnpm dev`
copies `.env.dev` to `packages/server/.dev.vars`. The server checks them at startup
([env.ts](packages/server/src/env.ts)) and refuses to run with one missing.

Notes on some of them:
- **OAuth** (Google, Discord, Twitter): the redirect URL to register is
  `<BETTER_AUTH_URL><BETTER_AUTH_PATH>/callback/<provider>`.
- **`BETTER_AUTH_ADMIN_USER_ID`**: sign up, then put your user ID here to make that account the
  admin. Kumo needs an API key from this account.
- **`KUMO_URL` / `KUMO_PASSWORD`**: where Kumo is, and the token shared with it (`openssl rand -base64 32`).
  The old names `PUPPETEER_SERVER` / `SERVER_PASSWORD` still work.
- **`CF_ACCESS_CLIENT_ID` / `CF_ACCESS_CLIENT_SECRET`**: only when Kumo is behind
  Cloudflare Access (see its README).
- **VAPID keys** (push notifications): `npx web-push generate-vapid-keys`.
- **AWS SES**: sends verification and password reset emails.
- **`CLOUDFLARE_*`**: only used by drizzle-kit (`db:studio`, `db:push`), which reads them from
  `packages/server/.env`.

## Running locally
```sh
pnpm install          # here, and in packages/client and packages/server
pnpm dev              # client and server together
pnpm tunnel           # in another terminal, if needed
```
`pnpm tunnel` runs a named Cloudflare Tunnel (`cloudflared tunnel run devManga`) so the dev
server has a stable public URL, for OAuth callbacks and Kumo to reach it. Create
your own tunnel and change the name in `package.json`, or use a throwaway one with
`cloudflared tunnel --url http://localhost:8787`.

From the repo root, `pnpm install:all` installs every package and `pnpm dev:all` runs the dev
servers and tunnel together.

## Deploying
```sh
npx wrangler login
pnpm deploy           # server, then client
```
- `pnpm deploy:server` uploads `.env.production` as Worker secrets, then deploys `-e production`.
- `pnpm deploy:client` builds the client and runs `wrangler pages deploy dist`. In the Pages
  project, set `VITE_SERVER_URL` and `VITE_IMG_URL`.

Apply new migrations before deploying a server that needs them: `pnpm db:status:prod`, then
`pnpm db:migrate:prod`.

## Database
| Command | What it does |
| --- | --- |
| `pnpm db:generate` | Creates a migration from changes to [schema.ts](packages/server/src/db/schema.ts) |
| `pnpm db:status` / `db:status:prod` | Lists migrations not yet applied |
| `pnpm db:migrate` / `db:migrate:prod` | Applies them |
| `pnpm db:studio` | Opens Drizzle Studio on the remote database |

## Other commands
| Command | What it does |
| --- | --- |
| `pnpm typecheck` | Type checks client and server |
| `pnpm logs` / `logs:prod` | Tails the Worker's logs |
