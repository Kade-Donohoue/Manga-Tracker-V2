# Server

The website's API: a [Hono](https://hono.dev) app on a Cloudflare Worker, with D1 through
[Drizzle](https://orm.drizzle.team) and accounts through [Better Auth](https://better-auth.com).
Setup, environment variables and deploying are in the [website README](../../README.md).

## Layout
| Path | What's there |
| --- | --- |
| [src/index.ts](src/index.ts) | Mounts the routers; also exports the `scheduled` (cron) handler |
| `src/routes/auth` | Better Auth (`/api/auth/*`) and API key creation |
| `src/routes/api` | The app's API: `data` (add/pull/update/remove manga), `friends`, `user`, `sync`, `extension`, `admin`; `serverReq/data` is what Kumo calls |
| `src/routes/notifs` | Web push subscriptions |
| [src/lib/auth.ts](src/lib/auth.ts) | Better Auth config (email + OAuth, api-key and admin plugins) |
| [src/lib/kumo.ts](src/lib/kumo.ts) | `kumoFetch`: every call to Kumo (the scraping server) goes through it (adds the auth headers) |
| [src/env.ts](src/env.ts) | Env var schema, checked on startup |
| [src/db/schema.ts](src/db/schema.ts) | Database schema; migrations in `src/db/migrations` |
| [src/scheduledTasks.ts](src/scheduledTasks.ts) | Cron jobs |

## Commands
Run here, or from `website/` (same names).

| Command | What it does |
| --- | --- |
| `pnpm dev` | `wrangler dev` with `../../.env.dev` as `.dev.vars` |
| `pnpm typecheck` | `tsc --noEmit` |
| `pnpm deploy` | Uploads `../../.env.production` as secrets, then deploys `-e production` |
| `pnpm deploy:dry` | Builds the production bundle without deploying |
| `pnpm db:generate` | Creates a migration from schema changes |
| `pnpm db:migrate` / `db:migrate:prod` | Applies pending migrations to the remote D1 database |
| `pnpm cf-typegen` | Regenerates binding types from `wrangler.jsonc` |

## Better Auth versions
`better-auth` and its plugins (`@better-auth/api-key`, `@better-auth/sso`) are pinned to the same
exact version, and `pnpm-workspace.yaml` overrides `@better-auth/core` to match. Upgrade them
together and update the override. If they drift onto different cores, the plugin types stop
matching (e.g. `createApiKey` missing from `auth.api`). After upgrading, compare the tables
Better Auth expects with `schema.ts` and generate a migration if they differ.
