# 0005. Celestia: a thin Gateway relay on Azure Container Apps

Status: accepted (2026-11-05, user decision: call Celestia by name/mention, host on the
user's own Azure subscription)

## Context

ADR 0004 made Celestia serverless: slash commands and a context menu through HTTP
interactions. The user does not want to call her only through commands; the old bot
answered "Celestia chan~ …" and @mentions in ordinary chat. Reading ordinary messages
needs a Discord Gateway connection, so some process must stay connected.

A full VPS was judged too expensive. The user has a personal Azure subscription (not the
company's; confirmed 2026-11-05). Prices from the Azure Retail Prices API, Southeast
Asia, 2026-11-05: Container Apps consumption is 0.000004 USD per vCPU-second and per
GiB-second when idle, 0.000034 USD per vCPU-second when active; a B1ls VM is
0.0066 USD/hour (about 4.8 USD/month). Azure's own pricing pages could not be read from
this environment, so the monthly free grant and the exact idle rule are unverified.

## Decision

- `bots/celestia-gateway/`: a small Node 24 + discord.js process (intents Guilds,
  GuildMessages, MessageContent). It recognises the old bot's triggers (mention, "Celestia
  chan~ …", bare summon then the next message within 60 s, near-miss names with a typo
  callout) and nothing else. It keeps no history and no AI key.
- It asks the Celestia Worker for each reply through `POST /relay`, authenticated with a
  shared bearer token (`RELAY_TOKEN` on the Worker, `CELESTIA_RELAY_TOKEN` in the
  process). The Worker reuses the same conversation code as the slash commands: daily
  cap, D1 history, DeepSeek, persona. One place holds the key, the history and the cap.
- Replies ping only the person replied to; generated text pings no one.
- Hosting: Azure Container Apps, consumption plan, one replica (0.25 vCPU / 0.5 GiB),
  no ingress, image built from `bots/celestia-gateway/Dockerfile`. Rough cost if the
  replica bills at the idle rate all month (730 h): 0.25 vCPU is about 2.6 USD and
  0.5 GiB about 5.3 USD, so about 7.9 USD before any free grant. This is an estimate from
  the meter prices, not a quote. Check it on the first invoice; fallback: Fly.io at about
  2.19 USD/month.
- Deployed 2026-11-05 in eastasia: the subscription is Azure for Students (tenant
  hcmut.edu.vn), whose policy allows only eastasia, koreacentral, malaysiawest, japanwest
  and japaneast. Eastasia idle rates are 0.000003 USD per vCPU-second and per GiB-second
  (about 5.9 USD/month for this replica before the free grant). The image comes from
  GitHub Container Registry (public package, built by GitHub Actions) instead of Azure
  Container Registry, whose Basic tier is about 5 USD/month on its own.
- The trigger-word interjections of the old bot are not ported (cost, noise). Slash
  commands stay.

## Consequences

- Two moving parts instead of one: if the Worker is down, the relay answers "my brain
  lagged"; if the process is down, slash commands still work.
- The Message Content intent must be enabled for the bot.
- Building the image needs Docker or a cloud build; the development Mac has neither
  available to this user, and the Azure CLI is not installed yet.
- The cost estimate above is the weakest assumption here; check the Azure portal's cost
  view after a few days and move to Fly.io if it exceeds the budget.
