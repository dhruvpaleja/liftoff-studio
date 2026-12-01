# Liftoff

**Live:** https://liftoff-studio.dhruv-paleja088.workers.dev

A release kit for an AI film and music studio. It does all three tools from the brief, wired into one flow:

1. **Idea machine.** Describe a song or film. Get 6 YouTube titles (each a different angle), a description, hashtags, tags, thumbnail text, a pinned comment and 3 Shorts hooks. One click also paints thumbnail art and exports a 1280×720 PNG.
2. **Release page.** Paste a YouTube link (or carry the kit over) and publish a shareable page with the cover, the embedded player, credits and listen links. Example: https://liftoff-studio.dhruv-paleja088.workers.dev/r/y84z659
3. **Release bot.** Point it at a YouTube channel and a Discord webhook or Telegram bot. Every 10 minutes it checks for new uploads and posts each one with a short AI-written line. A built-in demo inbox lets anyone watch it work without a Discord server.

![Idea machine](docs/ideas.jpg)

| Release page | Release bot (demo inbox) |
| --- | --- |
| ![Release page](docs/release-page.jpg) | ![Release bot](docs/bot.jpg) |

## Why it's built this way

- **It knows YouTube's limits, not just the model's output.** Titles show a character meter against the 70 characters that fit in search. The description highlights the ~150 characters shown before "...more". The first 3 hashtags are marked because YouTube shows them above the title. Tags are trimmed to YouTube's 500-character limit. The server strips any URL the model invents, so the kit pastes straight into YouTube Studio.
- **No API keys required, and it never breaks.** Everything runs on one Cloudflare Worker: Workers AI for text (`gpt-oss-120b`, Llama 3.3 70B fallback) and images (FLUX.1 schnell), KV for storage, a cron trigger for the bot. Optional `GEMINI_API_KEY` / `GROQ_API_KEY` secrets put Gemini 3.8 Flash and Groq in front. If a provider is overloaded, a circuit breaker skips it for 10 minutes so users never wait on it.
- **Claude Sonnet, on a hard budget.** With `ANTHROPIC_API_KEY` set, Claude Sonnet 5.5 (low effort, JSON-schema output) writes kits first. Each call's real cost is worked out from the token usage the API returns and added to a counter in KV. Before every call the Worker checks that even a worst-case reply still fits under the cap ($5 by default via `CLAUDE_BUDGET_USD`, never above $10). Once it doesn't, Claude is skipped and the free providers take over. `/api/health` shows the spend.
- **The model can't sneak in fake dates.** Any year the user didn't type is stripped from titles, tags, hashtags and the description on the server.
- **The bot never spams a backlog.** When a bot starts, every existing upload is marked as seen. It posts oldest first, at most 3 per check, and can skip Shorts.
- **Secrets are handled carefully.** Every bot and page gets a random key. Only its SHA-256 hash is stored, and the key is needed to test or stop a bot. Discord webhooks are only accepted on discord.com, and Telegram tokens are checked against BotFather's format. The read API never returns webhook URLs or tokens. Each endpoint is rate-limited per IP so nobody can burn the free AI quota.
- **Release pages render on the server,** so WhatsApp, X and Discord link previews show the cover and title.

## Run it

```bash
npm i -g wrangler
wrangler login
wrangler kv namespace create KV     # put the id in wrangler.jsonc
wrangler dev --remote               # Workers AI needs --remote
wrangler deploy
# optional: Claude Sonnet first (capped spend), Gemini and/or Groq as extra fallbacks
wrangler secret put ANTHROPIC_API_KEY
wrangler secret put CLAUDE_BUDGET_USD   # e.g. 5; anything above 10 is treated as 10
wrangler secret put GEMINI_API_KEY
wrangler secret put GROQ_API_KEY
```

There's no build step: the front end is plain HTML, CSS and JS in `public/`.

## API

| Method | Path | What it does |
| --- | --- | --- |
| POST | `/api/kit` | Topic in, release kit out |
| POST | `/api/thumb` | Thumbnail art (base64 JPEG) |
| POST | `/api/pages` | Publish a release page, served at `/r/:id` |
| GET | `/api/channel?q=@handle` | Resolve a channel and its latest uploads |
| POST | `/api/bots` | Start a bot (`demo`, `discord` or `telegram`) |
| GET | `/api/bots/:id` | Bot status and log |
| POST | `/api/bots/:id/test` | Post the latest upload now (needs the `x-bot-secret` header) |
| DELETE | `/api/bots/:id` | Stop a bot (needs the `x-bot-secret` header) |
| POST | `/api/inbox/:id/webhook` | Discord-compatible demo receiver |

## Tests

Run `python tests_e2e.py` against the live URL.

The live deployment passed a 49-check end-to-end run: every endpoint, YouTube-limit validation, invalid input, XSS escaping on release pages, bot auth (wrong key rejected), the demo inbox and bot shutdown.

## Files

```
src/worker.js   routes, cron handler
src/ai.js       prompt, model calls (Workers AI / Gemini), YouTube-limit validation
src/youtube.js  channel resolution + RSS feed parsing (no YouTube API key needed)
src/page.js     release page storage + server-rendered HTML
src/bot.js      bot state, Discord/Telegram delivery, cron polling, demo inbox
public/         the app (no framework)
```

## What I'd add next

- A/B title testing: post two titles, read the click-through rate from the YouTube Analytics API after 24 hours, and keep the winner.
- Studio voice memory: save past kits that performed well and feed them back as examples, so titles sound like the studio.
- Edit and delete for release pages (the key is already stored), plus a custom domain.
- Replace RSS polling with YouTube's PubSubHubbub push so posts go out within seconds instead of 10 minutes.

Built by [Dhruv Paleja](https://dhruvpaleja.vercel.app) for The Moon Devs, with Claude Code.
