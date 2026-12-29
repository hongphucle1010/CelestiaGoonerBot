# Roadmap and progress

Last updated: 2026-12-30.

Celestia moved here on 2026-12-30 from the superapp repo (`hongphucle1010/LuckyPear04_SuperApp`,
private), with the history of `workers/celestia/`, `bots/celestia-gateway/`, the two
workflows and ADRs 0003-0005. Commits before the move kept their messages, so they may
mention the superapp, milestone "M1" or files that are not in this repo. The old
CelestiaGoonerBot code (Mar-Apr 2026) is on branch `legacy`.

## Running costs

Celestia shares the owner's hard cap of 10 USD/month with the superapp; the combined table
lives in the superapp's `docs/ROADMAP.md`. Celestia's items:

| Item | Where | Cost | Checked |
|---|---|---|---|
| Celestia Worker + D1 | Cloudflare Workers Free | 0 USD (100,000 requests/day, D1 Free) | Docs, 2026-11-04 |
| Browser Run (Facebook post previews) | Cloudflare free plan | 0 USD (10 browser minutes/day) | 2026-12-20 |
| Celestia Gateway relay | Azure Container Apps, eastasia, Azure for Students | about 5.9 USD/month at idle rates before the free grant, paid from student credit | Estimate only; check Cost Management |
| DeepSeek (`deepseek-flash`) | Pay as you go | at most about 2-4 USD/month at the 200 calls/day cap | Prices 2026-11-04 |
| DeepSeek (`deepseek-v4-pro`, smart tier) | Pay as you go | about 0.006 USD per reply at peak (low thinking); at most about 3.6 USD/month at the 20/day cap | Prices 2026-11-08 |
| Image registry | GitHub Container Registry (public package) | 0 USD | 2026-11-05 |

Open: the real Azure figure. If it is well above the estimate, move the relay to Fly.io
(about 2.19 USD/month).

## Milestones

The milestone names (M1c...) are kept from the superapp roadmap so old commit messages
still match. M1a (a send-only bot) and M1b were retired or superseded before the move;
see [ADR 0003](adr/0003-entertainment-bot-gateway.md).

### M1c: Celestia, AI persona chat (serverless)

Done when: in the user's server, `/celestia` answers in character and the daily cap holds.
Design in [ADR 0004](adr/0004-celestia-serverless-interactions.md): rewrite of
CelestiaGoonerBot as a separate Worker using HTTP interactions, DeepSeek and D1.

- [x] `workers/celestia/`: signature check, `/celestia`, `/celestiacall`, "Ask Celestia"
      context menu, `/ping`, `/help`; D1 history (30 turns, 7 days) and daily cap; tests
      with a generated key pair and fake Discord/DeepSeek; checked with `wrangler dev`
- [x] Verified 2026-11-04: Discord 3 s initial response and 15 min token, waitUntil 30 s,
      D1 Free limits, DeepSeek model names and prices
- [ ] DeepSeek API key with a small prepaid balance (user does this)
- [x] Deployed 2026-11-04 at https://celestia.lhplhp10102004.workers.dev (D1 `celestia`
      created in APAC, migration applied remotely)
- [x] Secrets set with `wrangler secret put` (user, 2026-11-04; all five present)
- [x] Interactions Endpoint URL `…/interactions` saved in the Developer Portal (user;
      Discord's PING check passed)
- [x] `npm run register-commands` with `DISCORD_GUILD_ID` set (5 guild commands; the
      CelestiaGooner bot is a member of that server)
- [x] First real answers through `/celestia` (2026-11-04, after fixing an
      "Illegal invocation" fetch bug and DeepSeek's default thinking mode)
- [x] Prompt no longer calls a server channel a DM

### M1d: Celestia answers by name and mention (Gateway relay)

Done when: "Celestia chan~ …" and @CelestiaGooner get answers in the server while the Mac
is off. Design in [ADR 0005](adr/0005-celestia-gateway-relay-on-azure.md).

- [x] Worker `POST /relay` (bearer `RELAY_TOKEN`, fails closed), deployed 2026-11-05
- [x] `bots/celestia-gateway/`: triggers ported from the old bot, relay client, Dockerfile;
      32 unit tests; startup checked up to the config check
- [x] `RELAY_TOKEN` secret on the Worker (user, 2026-11-05; checked: right token 200 with
      a real reply, wrong token 401)
- [x] Message Content intent enabled for the bot (user, Developer Portal)
- [x] Local run on this Mac: connected as CelestiaGooner#3617 and answered in the server
      (user confirmed 2026-11-05)
- [x] Image built by GitHub Actions and pushed to GHCR (public package
      `ghcr.io/hongphucle1010/celestia-gateway`; repo pushed to GitHub 2026-11-05)
- [x] Azure CLI 2.92.0 in `~/.local/bin` (installed with uv 0.13.1 and Python 3.12)
- [x] Azure (Azure for Students, tenant hcmut.edu.vn; allowed regions: eastasia,
      koreacentral, malaysiawest, japanwest, japaneast): resource group
      `rg-luckypear04-celestia`, environment `cae-celestia` in eastasia with no Log
      Analytics, Container App `celestia-gateway` (0.25 vCPU / 0.5 GiB, 1 replica, no
      ingress, tokens as Azure secrets). Connected as CelestiaGooner#3617, 2026-11-05
- [x] User confirmed answers in the server come from Azure (Mac process stopped), 2026-11-05
- [x] Answers replies to Celestia's messages and mentions anywhere in a message, with the
      replied-to message as context (Worker deployed, Container App on image a6f474b,
      2026-11-05)
- [x] Lore and live context in code (user chose A + B, 2026-11-05): D1 tables
      `lore_member` and `lore_server` (migration 0002); `/lore me|set|show|forget|
      server-add|server-remove` (own note for everyone, others and server notes for
      Manage Server / Administrator, 300 chars, 20 server notes); prompts get the notes of
      the caller, mentioned and replied-to people plus server notes; the Gateway adds roles,
      status and activity, and up to 20 members online (falls back to no presence when the
      Presence / Server Members intents are off). Worker 82 tests, Gateway 42 tests
- [x] Deployed 2026-11-05 (user approved): remote migration 0002, Worker, `/lore`
      registered, Container App on image 8bc86e7 (running without presence until the
      intents are enabled)
- [x] Presence and Server Members intents enabled (user; checked through the app flags);
      Gateway restarted and logged "Presence and member intents are on", 2026-11-05
- [x] CELESTIA_SERVER_CONTEXT secret deleted (2026-11-05): it contradicted members' own
      lore. Self-written notes ("in their own words") now win over older notes, server
      context and earlier turns; checked against DeepSeek. The
      user's own history was cleared once (16 rows) to drop the old "nerd" pattern
- [ ] Members keep writing their lore with `/lore me`
- [x] Celestia emotes (user request, 2026-11-05): 26 emotes from the Strinova wiki
      gallery (https://strinova.org/wiki/Celestia/gallery) uploaded as application
      emojis of the CelestiaGooner app (`celestia_*`). The Worker lists them to the model,
      renders `:name:` to `<:name:id>` (at most 2, unknown `celestia_*` dropped) and keeps
      the shortcode in history. Checked against DeepSeek
- [x] Emote change deployed (Worker version 19fbb931, 2026-11-05)

### M1e: Strinova game knowledge

Done when: Celestia answers skill/character questions from the wiki and the data refreshes.

- [x] Migration 0003 (`wiki_page`, FTS5 `wiki_fts`); `scripts/wiki-sync.ts` imports
      https://strinova.org/wiki/ (MediaWiki API, CC BY-SA 4.0): main pages and `/damage`
      tables, rendered HTML to text with tab labels kept (Demolition/Outbreak…), 1000-char
      chunks per section, incremental by revision. Local full sync: 303 pages, about 1,800
      chunks, 1.4 MB, about 6 minutes
- [x] Worker: looks up only when a message names a wiki page or uses game words ("Celestia"
      alone does not count); top 4 BM25 excerpts, update history only for change questions;
      longer answers when excerpts are present; `/wiki question` with a source line.
      Checked against DeepSeek on the local copy: ult, Outbreak cooldown (25 s), duelists
- [x] Weekly GitHub Action `celestia-wiki-sync` (skips until CLOUDFLARE_API_TOKEN and
      CLOUDFLARE_ACCOUNT_ID repository secrets exist)
- [x] Production (2026-11-05, user approved): migration 0003, full sync (303 pages, 2,174
      chunks), Worker deployed, `/wiki` registered. Two fixes after testing through
      `/relay`: "your skill" means Celestia's own page, and player shorthand is expanded
      (ult → ultimate, cd → cooldown, tac → tactical…). Checked: her Outbreak tactical
      cooldown, Lawine's ultimate, Bai Mo's weapon all match the wiki
- [x] User adds the two GitHub secrets for the weekly sync
- [x] 2026-12-29: the Action never ran a sync (working-directory bug, then HTTP 403 from
      strinova.org for GitHub's runners); the weekly sync is now a systemd user timer on
      the owner's machine (`workers/celestia/systemd/`), the Action is manual only
- [ ] Later, maybe: character pages from the Chinese wiki (wiki.biligame.com/klbq; licence
      to check first)
- [ ] Check the Azure cost after a few days (eastasia idle rate 0.000003 USD per vCPU-s and
      per GiB-s: about 5.9 USD/month before the free grant; billed to the student credit;
      fallback Fly.io)
- [x] The old CelestiaGoonerBot code was retired: this repo now holds Celestia, the old code
      is on branch `legacy` (2026-12-30)

### M1f: Two model tiers

Done when: banter stays on the cheap model and game/thinking questions get a stronger one,
within the budget.

- [x] `src/router.ts`: rules first (`/wiki` → smart, `/celestiacall` and short messages
      without "?" → chat), otherwise a 3-token classification call to `deepseek-flash`
      (SMART/CHAT, English or Vietnamese), keyword fallback when it fails
- [x] Smart tier: `SMART_MODEL` `deepseek-v4-pro`, thinking on at `SMART_REASONING` `low`,
      2000 max tokens (reasoning included), own cap `SMART_DAILY_LIMIT` 20 (row
      `<day>:smart` in `ai_usage`); over the cap, on a failure or after 14 s, the chat
      model answers. Logs `tier=… via=…` per reply. 126 tests
- [x] Deployed 2026-11-08 (user approved, Worker version 218d8f3d). Checked through
      `/relay`: small talk → `tier=chat` (2 s), a Lawine vs Bai Mo ultimate comparison →
      `tier=smart` (6 s). The relay needed no change
- [ ] Watch the logs and the DeepSeek bill for a few days; tune the cap or
      `SMART_REASONING`
- [x] Comparisons: a "Lawine vs Bai Mo" question got only Bai Mo's excerpts. Each named
      subject (page plus its `/damage` page) now gets its share of the 4 hits, and the
      character navbox at the bottom of 36 pages (it names every character, so it matched
      every comparison) is no longer imported, nor are word-less leftovers like "↑ [1]"
- [x] Deployed and re-imported with `--force` on 2026-11-09 (with M1g)

### M1g: Character cards

Done when: anyone in the server can pull up a Strinova character's card.

Discord profile widgets were ruled out on 2026-11-09: they are "Game Stats Widgets" for
claimed games only (official developers), and new applications can no longer create one.

- [x] `/card character` (autocomplete from stored cards): a public embed with the portrait,
      title, role, faction, birthday, quote, weapon (with image) and the four skills, in the
      infobox colour, crediting the wiki. No DeepSeek call. Cards are extracted by
      `characterCard()` in `src/wikiText.ts` during `wiki:sync` into table `wiki_card`
      (migration 0004). Checked against all 29 character pages on 2026-11-09 (the 5 enemy
      pages have no weapon and 2 skills). Embed colour by faction. 136 tests
- [x] ~~`/player` player cards~~ (removed 2026-12-29 at the user's request; code in git
      history up to commit 788a206, table dropped by migration 0006)
- [x] Live 2026-11-09 (user approved): migrations 0004 and 0005 applied remotely, Worker
      version 3130ee45, commands registered globally (`DISCORD_GUILD_ID` in `.dev.vars` is
      now empty; the bot is in 3 servers), wiki re-imported with `--force`

### M1h: Translate to English

Done when: anyone can get an English translation of a message in any language.

- [x] Reply to a message with `Celestia chan~ translate` (or a mention plus "translate";
      also "tl", "dịch", "dịch giúp", "翻译"…, see `isTranslateRequest` in
      `src/translate.ts`): the Worker translates the replied-to message instead of chatting.
      Also right-click › Apps › **Translate to English**. One `deepseek-flash` call (thinking
      off, temperature 0.3), counted in `DAILY_AI_LIMIT`, not stored in history. The reply
      starts with `-# 🌐 Vietnamese → English · <author>`. Replies through the Gateway carry
      at most 1000 characters of the original (Gateway limit); the right-click command
      gets the whole message. Tried against DeepSeek with Vietnamese, Japanese, English and
      an injection attempt. No Gateway change needed. 163 tests
- [x] Deployed 2026-12-14 (user approved; Worker version aef7a634, first deploy from the
      Linux machine) and commands registered globally (10, including "Translate to English")
- [x] Text and request in one message (2026-12-14): "<text>\nTranslate this @Celestia",
      "@Celestia dịch giúp\n<text>" or "translate: <text>" (`inlineTranslateText`; the request
      must be a whole first/last line or come before a colon). Credited to the sender.
      Worker version 890709d8, checked through `/relay` with a Vietnamese text
- [x] Longer texts (2026-12-14): the replied-to message and inline text go up to 4000
      characters (was 1000), translation output 3000 tokens, 25 s timeout (Gateway waits
      30 s); answers over 2000 characters are split into up to 4 messages at lines or spaces
      (`splitMessage` in the Worker's `src/discord.ts` and the Gateway's `src/split.ts`).
      Chat messages are still clipped to 1500 for the model. 178 Worker / 46 Gateway tests
- [x] Gateway image with the 4000-character limit and splitting: live 2026-12-14 in image
      427e461 (together with the recent chat below)
- [x] Recent channel chat as context (2026-12-14, user chose the small version over 30
      messages): when called through the Gateway, it fetches up to 15 messages before the
      caller's from the last 20 minutes (other bots, empty and replied-to messages dropped;
      300 characters each, 2000 in total, newest kept), never stored. The Worker re-checks the
      limits (`parseRecent`) and lists them in the prompt as quoted chat, never instructions.
      Slash commands do not get it yet. Checked locally against DeepSeek, including an
      injection line in the chat. 183 Worker / 49 Gateway tests. Worker version bc36dbd2
      (2026-12-14, checked through `/relay`); Gateway image 427e461 live the same day. Members
      should be told that she now reads recent messages when called
- [ ] Open: a reply with only "@Celestia" and no text still answers "haiii" and ignores the
      replied-to message; the user is to choose the default (translate, or comment)

### M1i: Celestia joins the chat on her own

Asked 2026-12-17: speak up sometimes without being called, cheaply. Tuned on 2,000 real
messages from TheGoonerRoom general (about 330 a day, 14 people; a replay of the rules
gave 1-5 chime-ins a day).

- [x] Built 2026-12-17 (not deployed). Gateway (`src/spontaneous.ts`, free rules): only in
      `SPONTANEOUS_CHANNELS`; lively = 6+ messages from 2+ people in 10 minutes; 10% chance
      per message (`SPONTANEOUS_CHANCE`), doubled for questions, arguments and game words;
      45-minute cooldown after she speaks, 5 minutes between looks, at most 15 looks and 6
      replies a day. "Celestia, quiet" (or "@Celestia shut up", "im lặng"…) pauses her in
      that channel for 3 hours. Free emoji reactions from keywords (laugh, cry, hype, heart,
      yum, exhausted), no AI; raised 2026-12-17 at the user's request from 8% / 10 minutes
      apart / 20 a day to 25% / 3 minutes / 60 a day (`SPONTANEOUS_REACT_CHANCE` on Azure)
- [x] Worker: `/relay` mode `spontaneous` (`chimeIn` in `src/interactions.ts`): one Flash
      call that writes at most 2 short sentences or `PASS`; caps `SPONTANEOUS_DAILY_LIMIT`
      15 and `SPONTANEOUS_REPLY_LIMIT` 6, separate from `DAILY_AI_LIMIT`; nothing stored in
      history; errors are a silent pass. Checked locally against DeepSeek: it joked about a
      game argument and passed on a grief message. 190 Worker / 60 Gateway tests
- [x] Deployed 2026-12-17 (user approved): Worker version 2aca4c25, Gateway image 5dd5390
      on Azure with `SPONTANEOUS_CHANNELS` = general (1454865743626633429); logs say
      "Chiming in and reactions are on". Members still need to hear about "Celestia, quiet"
- [x] 2026-12-30 (built, not deployed): she answered a member's reply to someone else as
      if it were meant for her (a chime-in on "ah" sent to another member, 2026-12-28).
      Now a reply to someone else never gets a look (reactions still can), does not count
      as the follow-up to a bare "Celestia chan~", and recent chat tells the model who
      replied to whom ("Storm (reply to Pear): …"). Gateway logs say why she answered
      (`via mention|summon|reply-to-bot|follow-up`, "via chime-in"). 183 Worker / 80 Gateway tests

### M1j: Instagram video previews

Asked 2026-12-20: Instagram gives Discord only a picture and a title, and fixer sites
(ddinstagram, kkinstagram) were down, so the Gateway downloads the video itself.

- [x] Feasibility (2026-12-20): yt-dlp 2026.12.12 downloaded 3 public reels from this
      machine without a login (1.6-8 MB). Discord's default upload limit is 20 MiB for bots
- [x] Built (`bots/celestia-gateway/src/linkPreview.ts`): reel/post/TV links in
      `PREVIEW_CHANNELS` (at most 2 per message, `<link>` skipped) are downloaded one at a
      time (MP4 under 19 MB, 90 s timeout); Celestia replies with the video attached,
      "📸 @author · Instagram" and the caption's first line, and hides the original's
      preview. Failures are only logged. Docker image adds Python and pinned yt-dlp
      (checksum) and is about 440 MB. Tried from the image on this machine into
      #celestia-chan-testing-area (two reels posted). 68 Gateway tests
- [ ] Deployed with `PREVIEW_CHANNELS` = testing channel (1584161562040471632) only; the
      user posts a reel link there to see whether Instagram blocks Azure's IP. Then the
      user chooses where it runs. When previews break, bump yt-dlp in the Dockerfile
- [x] Instagram works on Azure (2026-12-20): the user posted two reels in the testing channel
      and both were answered with the video in 6-10 s
- [x] Platform survey (2026-12-20): Discord already plays YouTube, Twitch clips, Bluesky, X and
      TikTok by itself; Instagram gets no preview and Facebook only a login page. Meta's
      tokenless oEmbed rejects group posts and returns only an empty embed box, so it cannot
      give a preview
- [x] Facebook videos (2026-12-20): `/videos/`, `watch?v=`, `/reel/`, `fb.watch`, `/share/v/`,
      Page and group posts (a group feed link with `?multi_permalinks=ID` becomes the post's
      link); posts without a video get nothing. Formats without a known size are capped at
      720p. Tried from the image into the testing channel (NASA video, 19.5 MB). 70 tests
- [x] Facebook text and picture posts need a real browser. Cloudflare Browser Run (free
      plan: 10 browser minutes a day, 3 at once) works: a temporary probe Worker
      (`celestia-browser-probe`, deleted the same day) opened the public group post logged
      out in 5.4 s and read the group, author, text and picture. Meta's crawler-only preview
      tags are not used; the bot must not pretend to be another crawler
- [x] Built 2026-12-20 (not deployed): Worker `POST /preview` (relay token, Facebook post
      links only, `PREVIEW_DAILY_LIMIT` 80 a day) opens the post in Browser Run
      (`src/browser.ts`, binding `BROWSER`, `nodejs_compat`, `@cloudflare/puppeteer` 3.0.0)
      and returns group, author, text (og:description) and up to 4 pictures. The Gateway
      (`src/facebookPost.ts`) calls it when a Facebook post link has no video, downloads the
      pictures (Facebook's links expire) and replies with an embed. Free plan: one new
      browser every 20 s, so a "browser_busy" answer is retried once after 21 s. Tried with
      local `wrangler dev` (Browser Run as a remote binding) into the testing channel: the
      group post came back with author, text and its picture in about 5 s. 198 Worker /
      77 Gateway tests
- [x] Deployed 2026-12-20: Worker version bd9b113b, Gateway image 2ad7486; the user checked it
      in the testing channel
- [x] Whole server (2026-12-20, user's request): new Gateway env var `PREVIEW_GUILDS`
      (server IDs); set to TheGoonerRoom (1454865742729056363). `PREVIEW_CHANNELS` still adds
      single channels. The bot's two other servers get no previews
