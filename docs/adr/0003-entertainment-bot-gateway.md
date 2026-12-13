# 0003. Entertainment bot: send first through REST, read later through the Gateway

Status: retired. The reading half was replaced on 2026-11-05 by Celestia's Gateway relay
(ADR 0005); `bots/entertainment/` was never kept. The sending half
(`workers/entertainment-bot/`) was never deployed and was retired and deleted on
2026-12-13, because `/celestiacall` already posts as the bot. It remains in git history
(last in commit 9aa8812).

## Context

The first product is the entertainment bot. The owner wants it to post messages to a
Discord server, triggered from a UI of their own rather than Discord commands. Reading the
messages posted in the server is wanted too, but later.

Two different Discord mechanisms are involved:
- **Posting** is a plain HTTP call to the Discord REST API with the bot token. It needs no
  open connection, so it can run in a Cloudflare Worker.
- **Reading ordinary channel messages** needs a Gateway (WebSocket) connection that stays
  open and the privileged Message Content intent, enabled in the Developer Portal and in
  code. A request-driven Worker cannot hold that connection. HTTP interactions only deliver
  slash commands, not ordinary messages.

## Decision (proposed)

Two phases inside milestone M1.

**M1a, send only.**
- A Cloudflare Worker (`workers/entertainment-bot/`, TypeScript) exposes a small
  owner-only HTTP API that posts to a channel through the REST API.
- A minimal page served by the same Worker is the control UI (a form: channel, text). The
  Angular app is not used for this; it belongs to the ledger.
- Runs locally with `wrangler dev`. The bot appears offline in Discord, which is only a
  display matter; posting still works.
- No Message Content intent needed.

**M1b, read.**
- A separate persistent Node.js + discord.js process (`bots/entertainment/`) holds the
  Gateway connection. Where it runs (this machine, or a small paid host) is decided before
  any deployment, after verifying price and limits against official docs.

Boundaries (both phases):
- The bot token lives only in the Worker secrets (`.dev.vars`, gitignored, locally) or the
  Gateway process `.env`. The UI never sees it.
- The control API accepts only the owner, because it can post as the bot.
- The bot has no finance credentials and no MCP tokens.

## Consequences

- M1a is small and cheap: no persistent host, free-tier Worker.
- The send code is reused when M1b adds reading.
- Message text read in M1b is untrusted input, relevant once AI replies are added.
- Connecting to Discord needs a Discord application and a bot token, which the user
  creates.
- ADR 0002 (finance stack) was removed in the 2026-12-13 reset; see git history.
