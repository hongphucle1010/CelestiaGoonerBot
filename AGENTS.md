# Celestia (CelestiaGoonerBot)

Celestia is an AI persona chatbot for the owner's Discord servers (Strinova fan banter, game
knowledge from the Strinova wiki, translation, link previews). Personal project with a hard
budget: it shares the owner's 10 USD/month cap with their other personal projects.

This repo is **public**. Never commit secrets (`.dev.vars`, `.env`, tokens), member data or
chat logs. Celestia moved here from the private superapp repo on 2026-12-30 with its history;
the old CelestiaGoonerBot code is on branch `legacy`.

Read first: `docs/adr/` (decisions), `docs/ROADMAP.md` (progress), `docs/HANDOFF.md`
(state, operations, gotchas).

## Stack (ADR 0004, 0005)

- `workers/celestia/`: a Cloudflare Worker answering Discord HTTP interactions (slash and
  context-menu commands) and `POST /relay` / `POST /preview` from the Gateway; DeepSeek API
  for replies, D1 for short-term history, lore, the wiki index and daily caps; Browser Run
  for Facebook post previews (ADR 0004)
- `bots/celestia-gateway/`: a thin Discord Gateway relay so she answers "Celestia chan~",
  @mentions and replies, chimes in on her own and posts Instagram/Facebook previews; runs
  on Azure Container Apps from the image `ghcr.io/hongphucle1010/celestia-gateway` (ADR 0005)
- TypeScript everywhere

## Commands

- `workers/celestia/` (run inside it): `npm install --legacy-peer-deps` (plain
  `npm install` crashed in npm 10.9.8 on this dependency tree),
  `npm run db:migrate:local` (once, creates the local D1 tables), `npm run dev`,
  `npm test`, `npx tsc --noEmit` (and `-p test` for the tests), `npm run cf-typegen` after
  changing `wrangler.jsonc`, `npm run register-commands` (pushes the command list to
  Discord; uses `.dev.vars`, so run it only when the user asks), `npm run wiki:sync --
  --dry-run|--local|--remote [--force] [--only Title] [--limit N]` (imports the Strinova
  wiki into D1; `--remote` writes production). Secrets go in `.dev.vars`.
- `bots/celestia-gateway/` (run inside it): `npm install`, `npm start` (Node >= 24 runs
  the TypeScript directly; reads `.env`, connects to Discord; never while Azure runs it),
  `npm test`, `npm run typecheck`. Docker image: `Dockerfile` in the same folder, built by
  `.github/workflows/celestia-gateway-image.yml` on pushes to `main`.

## Conventions

- Secrets live only in Worker secrets, Azure Container App secrets or `.dev.vars` / `.env`
  (gitignored), never in the repo.
- Check the cost impact before adding any paid service; the 10 USD/month cap is hard.

## Working rules for AI agents

- An agent may create and edit source and config files directly. After a change, run the
  relevant build or test command to verify it, and explain non-obvious choices briefly.
- Never `git push`, deploy (`wrangler deploy`, `az containerapp update`), apply remote
  migrations, run `wiki:sync --remote` or `register-commands` without the user's go-ahead
  at that moment.
- Discord testing: test Celestia only in #celestia-chan-testing-area (channel
  1584161562040471632) in TheGoonerRoom (server 1454865742729056363). Never post test
  messages in general or any other channel.
- The user writes in English and Vietnamese; answer Vietnamese messages in Vietnamese.
- Prices, free-tier limits and platform rules change often; verify them against official
  docs before relying on them.
- Keep `docs/ROADMAP.md` and `docs/HANDOFF.md` current at the end of each work session.
