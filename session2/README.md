# MarketPulse: Indian markets monitor (Chrome extension)

**Demo videos:** [Session 1: sources](https://youtu.be/nj0s0E6SzbQ) · [Session 2: AI brief and benchmark](https://youtu.be/2ZlQi1LMbNg) · Results: [RESULTS.md](RESULTS.md)

One feed for Indian stock markets: trading YouTube channels, trader posts on X and Instagram, Moneycontrol / ET / Mint / Business Standard news, NSE filings, Google News for each watchlist stock, and live index prices. It also writes an AI market brief that is streamed and validated against a schema.

Repurposed from my Session 1 Chrome extension (TabZen, a tab manager): its streaming, schema-validation and retry code became `llm.js`, and the extension was rebuilt around Indian market sources.

## What it does

| Source | How | Needs |
|---|---|---|
| YouTube: CNBC-TV18, ET Now, NDTV Profit, Zee Business, CNBC Awaaz, Zerodha, CA Rachana Ranade, Pranjal Kamra, Akshat Shrivastava, Vivek Bajaj, Elearnmarkets, Groww | Each channel's public RSS feed, every 15 min. News channels are filtered to market videos. | nothing |
| News: Moneycontrol (latest, markets, buzzing stocks), ET Markets, ET Stocks, Mint Markets, Business Standard | Public RSS feeds | nothing |
| NSE corporate filings | NSE announcements RSS, kept only for watchlist companies (matched on the symbol in the filing's file name) | nothing |
| Google News | One search per watchlist stock, and one per keyword (last 2 days) | nothing |
| **Keywords** (default NIFTY, SENSEX, BANK NIFTY, CRUDE OIL, GOLD, RUPEE, RBI, FII, IPO) | Tag stories from every source, feed the 🔑 filter, and give one-click **X live search** and **Instagram hashtag** pages. Posts on those pages that mention a keyword are kept from any account. | nothing |
| Prices: NIFTY 50, SENSEX, BANK NIFTY, INDIA VIX + watchlist | Yahoo Finance chart endpoint (may be delayed) | nothing |
| X (x.com) | **Passive**: reads posts already on x.com pages you open. The popup's 𝕏 tab opens a live search of your tracked handles. | being logged in to x.com |
| Instagram | Reads captions on instagram.com pages you open: feed, profile, hashtag page or post. Grid tiles have no caption, so it reads up to 15 per page from the post pages, one every 1.2 s. | being logged in to instagram.com |

X and Instagram have no free API for reading other people's posts, so MarketPulse reads them only from pages you open. Click a keyword in the popup's 𝕏 or 🔑 view to open a live search, and the posts on it are collected. Nothing runs in the background on those sites.

**Popup** (Alt+Shift+M):
- **Ticker strip** with the market status (open or closed, in IST).
- **Feed** with filters (All / ⭐ Watchlist / 🔑 Keywords / 📺 Videos / 𝕏 / 📸 Instagram / 📰 News / 🏛️ NSE) and search.
- **Watchlist** with price, change and today's mention count; expand a stock to see its stories.
- **✨ AI brief.**

The badge counts new items. It turns amber when a watchlist stock is mentioned, and you get a notification (on by default).

**AI brief:**
- Claude (Haiku 5.5 / Sonnet 5.5) or Gemini (3.8 Flash, etc.), streamed live into the popup.
- The reply must follow a JSON schema: headline, mood, themes, one entry per watchlist stock, and must-read items.
- Every reply is validated:
  - cited item ids exist
  - every watchlist stock appears exactly once
  - `no_news` is used exactly when nothing is cited
  - length limits are respected
  - **no buy/sell advice in the model's own voice**
- An invalid reply is retried once, with the list of errors.

It summarises coverage. It doesn't recommend trades.

## Benchmark (Session 2 results table)

Settings → **📊 Benchmark** (`bench.html`) runs the AI brief on 8 fixed tasks through the popup's own code path: streaming, schema, validation and one retry. The tasks are a normal day, a stock with no coverage, broker buy/sell calls, prompt injection in a post, Hindi + English, 70 items, very few items, and a 10-stock watchlist.

It runs on two or more models: Claude Haiku 5.5 vs Sonnet 5.5 by default, plus Gemini Flash if you add a key. It reports success, valid JSON and schema-valid on the 1st try, valid after ≤1 retry, latency (median and p90, plus time to first token), tokens and cost. **Download RESULTS.md** and commit it next to this README.

## Install

1. Open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked**, and pick this `marketpulse` folder.
2. Pin MarketPulse. The first refresh starts right away.
3. Open **Settings** (⚙) to:
   - edit the watchlist (`SYMBOL | Company | aliases`)
   - add YouTube channels by `@handle` (the channel name is shown so you can confirm it's the right one)
   - edit X / Instagram handles
   - toggle feeds
   - add an Anthropic or Gemini key for the AI brief

   Keys stay in `chrome.storage.local`.

The default X and Instagram handles are a starter list. Check them in Settings and replace them with the traders you actually follow.

## Files

| File | Role |
|---|---|
| `manifest.json` | MV3 manifest: host permissions for each feed, content scripts for x.com and instagram.com |
| `sources.js` | Defaults, the RSS/Atom parser (regex-based, works in the service worker), fetchers, watchlist matcher, NSE market hours |
| `background.js` | Scheduled refresh, de-duplication across feeds, watchlist tagging, badge, notifications, accepting captured posts |
| `content-x.js`, `content-ig.js` | Passive capture on x.com / instagram.com |
| `llm.js` | Claude/Gemini streaming over SSE, the schema checker, and `generateJSON` (validate + one retry). Adapted from TabZen's `ai.js` |
| `bench.html`, `bench.js`, `bench/tasks.js` | Benchmark page and its 8 tasks with checks |
| `brief.js` | The brief's schema, prompt, validator (including the no-advice rule) and item selection |
| `popup.*`, `options.*`, `page.css` | UI |
| `dev/mock.js`, `dev/fixtures/` | Preview harness: runs the real `background.js` in a normal page, with real RSS saved on 2026-12-19 and a fake streamed LLM. Serve the folder with `python3 -m http.server 8766 --bind 127.0.0.1` and open `/popup.html` |
| `dev/make_icons.py` | Icon generator (stdlib only) |

## Known limits

- The X and Instagram readers rely on their current page markup (`article[data-testid="tweet"]` on X, `<article>` posts and profile grids on Instagram). If either site changes its markup, capture stops until the selectors are updated.
- Yahoo prices are unofficial and may be delayed. NSE holidays aren't modelled in the open/closed label.
- Not investment advice.
