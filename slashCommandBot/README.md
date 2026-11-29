# Slash Command Bot

> **Not working.** The bot was written against the 3.x API (endpoints like
> `/api/data/pull/getUserManga` with an `access_token` header), which was replaced in 4.0. It
> needs porting to the current API (Better Auth API keys) before it can run. Kept for reference.

A Discord bot that shows a user's tracked manga through slash commands (`/manga add`, `bulkadd`,
`card`, `feed`, `mystats`, `remove`, `forgetme`).

## Setup
1. Create an application in the [Discord developer portal](https://discord.com/developers/applications).
2. `npm install`
3. Copy `data/tokenSample.json` to `data/token.json` and fill it in.
4. Copy `data/config.json.example` to `data/config.json` and fill it in.
5. `node .`

## `data/token.json`
| Key | What it is |
| --- | --- |
| `code` | Bot token (developer portal > Bot; you may need to reset it to see it) |
| `public` | Public key (developer portal > General Information) |
| `appID` | Application ID (developer portal > General Information) |
| `guildID` | Your test server's ID, for guild-only commands |

## `data/config.json`
| Key | What it is |
| --- | --- |
| `serverUrl` | The website server's URL |
| `serverPassword` | Credential sent to the server |
| `imageUrlBase` | Base URL of the R2 image bucket |
| `globalCommands` | `true` registers commands everywhere the bot is (including DMs); `false` only in `guildID` |

The other keys in `config.json.example` (`updateDelay`, `updateAtStart`, `allow*`) are no longer
read.
