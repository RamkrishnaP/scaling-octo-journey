# Video 2: Session 2 (AI layer and benchmark), about 2 minutes

This video covers what Session 2 is graded on: a model connection, streaming, schema-validated JSON with one retry, and a results table for two models. Video 1 showed the sources; this one shows the AI.

## Before you record

1. **Reload MarketPulse** on `chrome://extensions` (↻).
2. **Do a full benchmark run off camera first.** Settings → 📊 Benchmark → keep **claude-haiku-5-5** and **claude-sonnet-5-5** (native schema) ticked → repetitions **1** → **Run benchmark**.
   - It takes about 5 minutes and costs about $0.20 (the page shows an estimate).
   - When it finishes, click **Download RESULTS.md**. You'll show these results, and they go in your repo.
3. **Get the repo ready.** Push the `marketpulse` folder to GitHub with `RESULTS.md` next to `README.md`, and open the RESULTS.md page in a tab.
4. **Keep your key off camera.** Don't show the API key field in Settings.
5. **Set up the recording.**
   - Make Chrome about 1280×800, at 110–125% zoom so the text is readable.
   - Turn on Do Not Disturb.
   - Cmd+Shift+5 → **Options → Microphone: your mic**. Video 1 had no audio because this wasn't set.

## Shot list

| Time | Do | Say |
|---|---|---|
| 0:00 | Popup → ✨ AI brief | "This is the AI layer of MarketPulse, my Chrome extension from Session 1, now connected to Claude Haiku." |
| 0:08 | Click **Brief me on the last 24 hours**. Let the JSON stream | "The reply streams in as it's generated. The model returns JSON that follows a fixed schema: headline, mood, themes, one entry per watchlist stock, and must-read items." |
| 0:25 | Result appears. Point at the metrics line at the bottom | "Every reply is validated in code. Cited items must exist, each stock appears exactly once, length limits hold, and there's no buy or sell advice. Time to first token, latency, tokens and cost are shown for each brief." |
| 0:40 | Settings → 📊 Benchmark. Scroll the **8 tasks** table | "For the benchmark I made 8 fixed tasks: a normal day, a stock with no news, broker buy calls, prompt injection in a post, Hindi headlines, 70 items, very few items, and a 10-stock watchlist. Each one has its own checks." |
| 0:55 | Click **Run benchmark** for a few seconds so the live stream shows, then **pause the recording** (or cut later) | "Each task goes through exactly the same code as the popup, on two models: Claude Haiku 5.5 and Claude Sonnet 5.5." |
| 1:05 | Resume on the finished **Results** table (from your earlier run) | "Here are the results: success rate, valid JSON on the first try, valid after at most one retry, median and p90 latency, and cost per run." Read out one or two real numbers, e.g. "Haiku: X% success at Y seconds and a fraction of a cent; Sonnet: …". |
| 1:25 | Scroll to **Every run**. Point at a row with **↻** and its "1st try:" error | "When validation fails, the extension retries once and sends the exact errors back. This run failed on the first try because …, and passed after the retry." |
| 1:40 | Switch to the GitHub tab showing RESULTS.md | "The full table, with definitions, is in the repository as RESULTS.md." |
| 1:50 | Back to the popup | "Haiku gives most of the quality at a fraction of the cost, so it's the default. Not investment advice. Thanks for watching." Adjust this line to what your table actually shows. |

If no run has ↻, say: "Every reply passed on the first try. The retry path is there for when one doesn't." Then show it in the popup by pointing at a brief's "↻ Fixed on retry" note, if you ever got one.

## After

- Trim the start and end in QuickTime (Edit → Trim). Make sure no sign-in popups, emails or keys are on screen.
- Upload as **Unlisted**.
  - **Title:** *India MarketPulse: Claude Haiku vs Sonnet, streaming + schema-validated JSON (Session 2)*
  - **Description:** link to the repo and RESULTS.md, plus the summary table as text.
- Paste both video links and the repo link on the LMS.
