# 0004. Celestia: serverless AI chat through Discord HTTP interactions

Status: accepted (2026-11-04, user decision: separate Worker, serverless)

## Context

CelestiaGoonerBot (github.com/hongphucle1010/CelestiaGoonerBot) is a persona chatbot for
the user's Strinova Discord server, answering through the DeepSeek API. It runs as one
long-lived discord.js process: it reads every message (Message Content intent) to catch
"Celestia chan~" summons, @mentions and trigger words, and keeps history in memory.

The user wants it rewritten into this system. A long-lived process needs a 24/7 host,
which costs money under a 10 USD/month cap. Discord also delivers slash commands and
context-menu commands as signed HTTP requests (HTTP interactions), which a Worker can
answer with no open connection.

## Decision

- A separate Cloudflare Worker, `workers/celestia/`, receives HTTP interactions at
  `POST /interactions`, verifies Discord's Ed25519 signature, and answers within Discord's
  3-second window with a deferred response. DeepSeek is called in `ctx.waitUntil` (up to
  30 s after the response), then the answer replaces the deferred one or is posted as the
  bot's own message.
- Commands: `/celestia` (ask, public answer), `/celestiacall` (Celestia says your line in
  her style as her own message, optionally replying to a message), the message context
  menu "Ask Celestia" (she replies to that message), `/ping`, `/help`.
- Dropped, because they need to read ordinary messages through the Gateway: the
  "Celestia chan~" summon, @mention replies and trigger-word interjections. If they are
  wanted later, a small Gateway process can be added; this ADR does not cover it.
- History lives in D1: the last 30 turns per (server, user), deleted after 7 days. The
  old bot's shared context (other users' recent messages in every prompt) is not carried
  over: it leaked one user's messages into another's answers.
- Cost control: a daily cap on DeepSeek calls (`DAILY_AI_LIMIT`, default 200) counted in
  D1; `max_tokens` 80. The model name is a variable (`DEEPSEEK_MODEL`, default
  `deepseek-flash`; `deepseek-chat` is no longer listed in DeepSeek's docs).
- Generated text never pings anyone (`allowed_mentions.parse = []`, no replied-user ping).
- The persona's general part is in code. The server-specific part (members' nicknames and
  inside jokes) is the `CELESTIA_SERVER_CONTEXT` secret, so real people's details stay out
  of the repo.
- Separate from `workers/entertainment-bot` (the owner's send UI, retired 2026-12-13): only Celestia holds the
  DeepSeek key, and each can be deployed or broken independently. Both use the same
  Discord application and bot token.

## Consequences

- Hosting is free on Workers Free (100,000 requests/day, 10 ms CPU per request; waiting
  on DeepSeek does not count as CPU). D1 Free: 5 million rows read and 100,000 written per
  day; one answer writes a handful of rows.
- DeepSeek is the only running cost. Checked 2026-11-04 on api-docs.deepseek.com:
  `deepseek-flash` is 0.15-0.30 per 1M input tokens (cache miss) and 0.60-1.20 per 1M
  output tokens (off-peak/peak; the page uses "$"). At about 2,000 input and 80 output
  tokens per call, 200 calls/day stays around 2-4 USD/month at the cap.
- Users must call Celestia explicitly (slash command or context menu); she no longer
  joins conversations on her own.
- Discord must be able to reach the Worker over HTTPS, so testing with real Discord needs
  a deploy (or a tunnel); local tests use a generated key pair to sign requests.
- Interactions are checked by signature only; anyone in the server can use the commands,
  bounded by the daily cap.
