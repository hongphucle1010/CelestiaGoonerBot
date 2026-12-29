# Celestia

A Discord AI persona bot for a Strinova fan server: chats in character (DeepSeek), answers
game questions from the [Strinova wiki](https://strinova.org/wiki/) (CC BY-SA 4.0),
translates messages, shows character cards and previews Instagram/Facebook links.

- `workers/celestia/`: Cloudflare Worker (Discord HTTP interactions, D1)
- `bots/celestia-gateway/`: Discord Gateway relay (Node 24, Docker, Azure Container Apps)
- `docs/`: decisions (ADRs), roadmap and operating notes

Setup and commands: [AGENTS.md](AGENTS.md). Old CelestiaGoonerBot code: branch `legacy`.
