# Handoff: resuming this project in a new chat, agent or account

Rewritten 2026-11-05; moved to this repo 2026-12-30. Celestia is **live**. A new agent reads this file after
`AGENTS.md`, then continues from "Next actions". When the state changes, update this file
together with `docs/ROADMAP.md`.

## Read in this order

1. `AGENTS.md`: stack, conventions, working rules, commands.
2. `docs/ROADMAP.md`: milestones and what is left.
3. `docs/adr/0004-…` and `0005-…`: Celestia (serverless Worker plus Gateway relay).
   `0003-…`: the send-only bot (retired).

## What exists

Two deployable parts, all TypeScript:

| Part | Where it runs | What it does |
|---|---|---|
| `workers/celestia/` | Cloudflare, https://celestia.lhplhp10102004.workers.dev | Celestia: slash/context-menu commands, `/lore`, `POST /relay`, DeepSeek, D1 |
| `bots/celestia-gateway/` | Azure Container Apps (`celestia-gateway`, rg `rg-luckypear04-celestia`, eastasia) | Reads chat; relays "Celestia chan~", mentions and replies to her to the Worker |

- **Celestia Worker:** verifies Discord's Ed25519 signature; commands `/celestia`,
  `/celestiacall`, "Ask Celestia", "Translate to English", `/wiki`, `/card`,
  `/lore`, `/ping`, `/help`; a reply saying "Celestia chan~ translate" translates the
  replied-to message, and "<text>", then "Translate this @Celestia" on its own line, translates the text in the same
  message (`src/translate.ts`; Worker version 890709d8, 2026-12-14). Answers over 2000
  characters are split into up to 4 messages
  (deployed 2026-11-09, version 3130ee45). D1 `celestia` holds history
  (30 turns per server+user, 7 days), the daily DeepSeek cap (`DAILY_AI_LIMIT`, 200) and
  lore (migrations 0001, 0002). Each reply gets a live-context system message: server
  notes, the notes/roles/presence of the people involved, who is online. Notes a person
  wrote about themselves ("in their own words") win over older context. Model
  `deepseek-flash` with thinking disabled for banter; game facts and questions that need
  thought go to `deepseek-v4-pro` with low thinking (`src/router.ts`, cap 20/day, falls
  back to flash; deployed 2026-11-08, version 218d8f3d). Secrets: DISCORD_PUBLIC_KEY,
  DISCORD_APPLICATION_ID, DISCORD_BOT_TOKEN, DEEPSEEK_API_KEY, RELAY_TOKEN.
- **Gateway relay:** image `ghcr.io/hongphucle1010/celestia-gateway:<commit sha>` (public
  package, built by GitHub Actions on pushes to `main` touching the folder). Intents:
  Guilds, GuildMessages, MessageContent, GuildPresences, GuildMembers (all enabled in the
  Developer Portal); without the last two it falls back to running without presence.
  Secrets on Azure: discord-bot-token, relay-token. Running image 5dd5390 since 2026-12-17
  (chiming in and emoji reactions; env var `SPONTANEOUS_CHANNELS`).
- **Chiming in (M1i, live 2026-12-17 in general of TheGoonerRoom):** the Gateway sometimes asks the
  Worker (`/relay` mode `spontaneous`) whether she wants to say something, in the channels
  listed in its `SPONTANEOUS_CHANNELS` env var, and reacts with her emojis for free. Rules and
  numbers: `bots/celestia-gateway/src/spontaneous.ts`; Worker caps
  `SPONTANEOUS_DAILY_LIMIT`/`SPONTANEOUS_REPLY_LIMIT` in `wrangler.jsonc`.
- **Instagram/Facebook previews (M1j, 2026-12-20):** in the servers in the Gateway's
  `PREVIEW_GUILDS` (TheGoonerRoom) and the channels in `PREVIEW_CHANNELS`, Instagram reel/post links get a reply with the video attached,
  downloaded with yt-dlp pinned in the Dockerfile (bump version and SHA-256 when Instagram
  breaks it). Test only in #celestia-chan-testing-area (1584161562040471632).
  Facebook posts without a video are read by the Worker in Cloudflare Browser Run
  (`POST /preview`, free plan: 10 browser minutes a day, one new browser every 20 s) and
  posted as an embed with the pictures attached.
- **Emotes:** 26 application emojis on the CelestiaGooner app, named `celestia_*` after the
  expression (laugh, cry, flustered, gun, hype…), uploaded 2026-11-05 from the Strinova wiki
  gallery (game art; the user chose to use them in their server). The Worker reads the
  list from Discord (GET /applications/{id}/emojis, cached 10 min per isolate), so new
  emojis need no code change; name them `celestia_<expression>`.
- **Game knowledge:** D1 tables `wiki_page` and FTS5 `wiki_fts` (migration 0003), filled by
  `npm run wiki:sync` in `workers/celestia` from https://strinova.org/wiki/ (CC BY-SA 4.0;
  /wiki answers credit the pages). Messages that name a wiki page or use game words get the
  top 4 excerpts. A systemd user timer on the owner's machine re-imports changed pages every
  Monday (`workers/celestia/systemd/`); the GitHub Action is manual only. After changing how pages are
  chunked, run the sync with `--force`. Lookup quirks worth knowing: "your …" in a game
  question means Celestia's own page, and `SYNONYMS` in `src/wiki.ts` maps player shorthand
  to wiki words (FTS5 only matches whole stemmed words). Add to it when a question misses.
- **Character cards:** `/card` reads table `wiki_card` (migration 0004), which `wiki:sync`
  fills from each character page's infobox, skill boxes and weapon box. Only re-imported
  pages get a card, so the first import after adding it needs `--force`. If the wiki
  changes its templates, fix `characterCard()` in `src/wikiText.ts`.
- **Player cards:** `/player` was removed on 2026-12-29 (code in git history up to
  commit 788a206); migration 0006 drops table `player_profile`.
- **Send bot:** retired 2026-12-13 and deleted (never deployed); it is only in the
  superapp repo's history.
- **This repo:** `hongphucle1010/CelestiaGoonerBot` on GitHub (public, `main`). Celestia
  lived in the superapp repo (`LuckyPear04_SuperApp`, private) until 2026-12-30 and was
  moved here with its history. The old CelestiaGoonerBot code (the Docker bot Celestia
  replaced, ADR 0004) is on branch `legacy`. Being public: never commit `.dev.vars`,
  `.env`, tokens, member data or chat logs.

## Next actions

0. Try `/card` in Discord and look at how the tall portraits render in the
   embed; skins and custom uploads are listed in M1g if the user wants them.
1. Check the Azure cost of `rg-luckypear04-celestia` (estimate about 5.9 USD/month at idle
   rates before the free grant, billed to the Azure for Students credit). If it is too high,
   move the Gateway to Fly.io (about 2.19 USD/month).

## Operating Celestia

- Worker logs: `npx wrangler tail` in `workers/celestia`. Deploy: `npx wrangler deploy`.
  New migration: `npx wrangler d1 migrations apply celestia --remote`. Command changes:
  `npm run register-commands` (global commands while `DISCORD_GUILD_ID` in `.dev.vars` is
  empty, as it is since 2026-11-08; global changes can take a while to show). The private
  server also still has 5 old guild commands (help, ping, server, user, celestiacall).
- Gateway logs: `~/.local/bin/az containerapp logs show -n celestia-gateway -g
  rg-luckypear04-celestia --type console`.
- Ship a Gateway change: push to `main` of this repo, wait for the image tagged with the commit SHA,
  then `az containerapp update -n celestia-gateway -g rg-luckypear04-celestia --image
  ghcr.io/hongphucle1010/celestia-gateway:<sha>`.
- Restart the Gateway: `revision restart` is not supported in this (Express) environment and
  the installed containerapp extension has no stop/start; bump an env var instead:
  `az containerapp update … --set-env-vars RESTARTED_AT=<timestamp>`.
- Check the bot's privileged intents: GET `/applications/@me` with the bot token; flag bits
  12/13 presence, 14/15 server members, 18/19 message content.
- Never run the Gateway locally (`npm start`) while Azure runs it: every message would be
  answered twice.
- Production deploys and pushes need the user's go-ahead each time; auto mode blocks them
  otherwise.

## Open decisions and risks

- Celestia's DeepSeek key and the Azure and Cloudflare accounts are the user's own.
- Lore and presence are sent to DeepSeek; members write their own notes with `/lore me`.

## Gotchas found the hard way

- Discord replies to other people are said to them, not to Celestia: the Gateway passes
  `repliedToOther` to `decide()` and `Spontaneity.observe()`, and recent chat carries
  `replyToName` / `replyToCelestia` (optional on the Worker, so an older Gateway still
  works). Forwarded messages also have a `reference`; they are not replies.
- Node on this machine (macOS user `luckypear04_personal`) is the official tarball in
  `~/.local/node` (v26.13.0, npm 11); Homebrew and Docker belong to another macOS user.
  The Azure CLI is in `~/.local/bin/az` (installed with uv 0.13.1 and Python 3.12, with
  pip so extensions install).
- The Linux machine (Ubuntu, user `luckypear04`, since 2026-12-13): Node v24.15 through
  nvm, Docker works for this user. Azure CLI 2.94.1 in a venv at `~/.local/azure-cli`,
  linked as `~/.local/bin/az`, with the containerapp extension (needed the
  `python3.14-venv` package; signed in with `az login --tenant hcmut.edu.vn`). Wrangler
  is signed in, and `workers/celestia/.dev.vars` exists.
- `workers/*`: use `npm install --legacy-peer-deps` (plain install crashed on npm 10.9.8).
- Cloudflare Workers reject calling `fetch` as a method of another object ("Illegal
  invocation"): call it through a local variable.
- `deepseek-flash` thinks by default and can spend `max_tokens` on reasoning, returning an
  empty answer: send `thinking: {type: "disabled"}`.
- Interactions carry the guild ID but not its name: do not describe the place as a DM.
- Azure for Students only allows eastasia, koreacentral, malaysiawest, japanwest, japaneast.
- Test migrations are loaded with `?raw` and split on `;` after removing comments.
- The weekly wiki sync failed every run from 2026-11-09 to 2026-12-28 (the first step ran in
  `workers/celestia` before the checkout), so D1 kept the 2026-11-08 import. That was fixed
  on 2026-12-29, but strinova.org answers GitHub's runners with HTTP 403 (Cloudflare; this
  machine gets 200), so the weekly run moved to a systemd user timer here
  (`workers/celestia/systemd/README.md`, its own clone of this repo in
  `~/.local/share/celestia-wiki-sync`).
  Check it with `journalctl --user -u celestia-wiki-sync -n 50`. It only runs while the
  owner is logged in; a missed Monday runs at the next login. The sync also takes `Gacha/`
  and `Seasons/` subpages since 2026-12-29 (373 pages that day).

## Verified (and when)

- Discord (2026-11-04): message create, 2000-character limit, `allowed_mentions`,
  interactions (3 s initial response, 15 min token, Ed25519 signature headers, deferred
  type 5, edit/delete `@original`), command types, guild commands update instantly.
- Cloudflare (2026-11-04): Workers Free 100,000 requests/day and 10 ms CPU per request,
  `waitUntil` 30 s, D1 Free 5 million rows read and 100,000 written per day.
- DeepSeek (2026-11-04/05): `deepseek-flash` (V4.1 Flash), thinking on by default and
  switchable, prices 0.15-0.30 / 0.60-1.20 USD per 1M input/output tokens (off-peak/peak).
  2026-11-08: only two models listed, `deepseek-flash` (V4.1-Flash-1017) and
  `deepseek-v4-pro` (V4-Pro-0813, 0.66-1.32 / 1.98-3.96 USD); thinking effort
  `reasoning_effort` low/high/max; thinking mode ignores temperature.
  2026-12-17 (`GET /models` and the pricing page): still the same two names and prices;
  `deepseek-flash` now serves V4.1-Flash-1214 (released 2026-12-14: parallel tool calls,
  computer use; it also takes images), `deepseek-v4-pro` is still V4-Pro-0813 (text only).
  Cache-hit input is 0.003-0.006 (Flash) and 0.022-0.044 (Pro). Peak hours 01:00-04:00 and
  06:00-10:00 UTC on weekdays.
- Azure (2026-11-05, Retail Prices API): Container Apps idle 0.000003 USD per vCPU-second
  and GiB-second in eastasia; Container Registry Basic about 5 USD/month (not used).
- Not verified: Azure Container Apps free grant and idle rules.

## Not in the repo

- Secrets: `workers/*/.dev.vars`, `bots/celestia-gateway/.env`, Cloudflare and Azure secrets.
- The old chat transcripts (they contain personal data); this file replaces them.

## Prompt to paste into the new chat

> This is an in-progress project. Read `AGENTS.md`, then `docs/HANDOFF.md` and
> `docs/ROADMAP.md`, then continue from "Next actions" in the handoff. Do not push, deploy
> or connect external services unless I ask at that moment.
