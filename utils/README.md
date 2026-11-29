# Utils

Tools for running the tracker, plus one-off scripts kept from past migrations.

The queue viewer that used to live here is now its own optional service: [`board/`](../board/README.md).

## Better Auth migration (3.x to 4.x)
Moving from Clerk (3.x) to Better Auth (4.x) takes some manual work. The tools and instructions
are in [`v4migration`](v4migration/README.md). Manga data moves all at once; user data moves one
user at a time.

## Legacy scripts
One-off scripts from earlier versions, kept for reference. They target old database layouts and
config formats and are **not** expected to work on a current install.

| Path | What it was for |
| --- | --- |
| `src/convertScripts/convertSqlLite.js` | Converting the original bot's SQLite `manga.db` to D1 |
| `src/convertScripts/updateAsuraLinks.ts` | Rewriting Asura links to their 7/24 format |
| `src/convertScripts/convertMangaNatoToComick.ts`, `covertComickMangaFire.ts`, `mangafire.ts` | Moving manga between sources |
| `src/dbChanges/` | Splitting slugs into their own column, and the matching SQL |
| `src/fixFakeReaper/` | December 2024 Reaper Scans cleanup |
| `src/puppeteerScripts/` | Old scrapers used by the scripts above |
| `puppetFinder/getJobByMangaId.ts` | Finding a manga's MangaFire job (superseded by the board's manga search) |
| `calculateAverageJobTimeByType.ts` | Empty (never written); safe to delete |

The scripts read `config.json` (copy `config.json.example`). The `covertOldDB` and
`updateAsuraLinks` entries in `package.json` point at paths the scripts have since moved from.
