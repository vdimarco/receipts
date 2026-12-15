# Receipts

A Chrome extension that checks the numbers in crypto posts on X against CoinGecko data, right where you read them.

[Watch the narrated demo](https://youtu.be/FL-hfgneDnc) · [Hackathon walkthrough](DEMO.md) · [Landing page](https://receipts-blush.vercel.app) · [Run locally](#run-it) · [Account records](#account-scores) · [Audit and scaling plan](docs/AUDIT.md)

**Try it offline.** Open `site/index.html` to watch the demo. Select **Leaderboard** to explore 536 listed accounts, compare 41 ranked records and inspect the figures behind them, or **Explore the checks** for the original 37-account study. With [Bun](https://bun.sh) 1.4+, run `bun run demo` to replay a saved CoinGecko check. See why one market cap held up, one missed and a forecast was excluded. No API key, X login or wallet required.

"$WIF up 40% today. Market cap just hit $3B. Whales are accumulating." Receipts marks each claim in the post:

- **✓ green:** checks out against CoinGecko.
- **✗ red:** off. Hover or focus to see the comparison.
- **? amber:** can't be checked, and the tooltip says why (no such ticker, no data, needs a key).
- **~ grey:** opinion that market data can't settle ("whales are accumulating", "next 100x").

When market data is available, the card adds price, 24h move, market cap, distance from the all-time high and the source requests. You can optionally publish a hash of the result to Solana.

Built for the Long Tail hackathon (CoinGecko API and Superteam, AI Agents track). Work started on 12 December 2026. `src/fig.ts` and `src/ledger.ts` come from my Treasury Watch build of 2 December 2026, made during the same hackathon.

**Who it's for:** anyone reading crypto Twitter before they buy: traders, researchers, journalists, and community moderators who need to know whether a post's numbers are real.

## Did the prediction come true?

[Open Forecasts](https://receipts-blush.vercel.app/forecasts.html#post-2086718408121299318) or open `site/forecasts.html` offline. Expand **@CryptoXDElon**. Bitcoin started at $65,248.67. The first hourly reading below the $60,000 target was $59,402.03 on November 20. Of five dated calls, one hit, three missed and one was still open at 16:00 UTC on December 15. The demo’s $1,000 HYPE target has no deadline, so it stays unscored.

In the extension, select **Check forecast** on a supported dated USD target. Each click requests at most one CoinGecko chart. Select **Update forecast** to revisit an open call. Live checks cover up to 89 elapsed days. The [archived examples](docs/FORECASTS.md) can cover longer periods. Hourly samples can miss brief crossings. [Forecast results](docs/EXTENSION-FORECASTS.md) stay separate from rankings, signed receipts and Solana memos.

## Account scores

Open **Account records** from the extension popup. Choose **This computer** for saved checks or **Solana** for recent v2 memos from the configured wallets. Filter by the last 7, 30 or 90 days of publication or choose all time. Sort by rank, checked posts, number accuracy, misses or handle. Expand any row to page through checked posts, just the misses or all recorded posts. Each entry links to X. You can also run `bun run src/leaderboard.ts`.

**The unit of ranking is a post.** A 22-number briefing is one observation. Rechecking the same status for the same handle updates that observation.

| Measure | Meaning |
|---|---|
| Checked post | At least one number could be confirmed or contradicted. |
| Clean post | All the checked numbers held up. One miss is enough to make a checked post unclean. |
| Accuracy | Held numbers divided by checked numbers. A miss that matched an earlier snapshot is marked stale and still counts as a miss. |
| Eligibility | At least **10 distinct checked posts**. Until then, the bars show progress and the rank stays blank. |
| Score | Lower end of a 90% Wilson interval for clean posts divided by checked posts, multiplied by 100. Higher scores rank first. Equal scores to one decimal place share a rank, e.g. 1, 1, 3. |
| Feedback | Community Notes observed on X and reader votes about the marks are context only. Each browser can change its vote per post. |

Ten clean posts out of ten score **78.7 points**. Fifty out of fifty score **94.9 points**. Both have 100% clean posts. The score rewards a larger body of evidence. It is a sorting rule for the selected sample. Multiple-claim posts have more ways to miss, sampling can be uneven, and the ranking says nothing about forecasting ability.

Forecasts, opinions and unknowns do not affect either denominator. One checkable number and two forecasts can yield a clean post. If none can be checked, the post contributes no evidence to the rank. The [archived study](examples/kol-grades.md) has 37 accounts and **zero eligible accounts**.

Scores are stored in `data/scores.json` by default. Set `RECEIPTS_DATA` to change it. **Use one writer per file.** Stop the server before grading into its store, or give the batch a separate `--data` path. The server loads scores at startup. The new rules work with existing post counts. Recheck a post to apply parser fixes to an old verdict.

### Explore the full leaderboard

Open `site/leaderboard.html` after unpacking the project. Search by name or handle, filter by record or group, and select up to three accounts to compare. **Export CSV** saves all matching accounts, including those on other pages. The numbers above the table cover the full snapshot. Sorting and filtering never renumber ranks.

| Coverage | What the expanded archive contains |
|---|---|
| Listed | 536 accounts across the watchlist, saved receipts, December 15 searches and a previously saved X archive |
| Sampled | 483 accounts with 1,918 distinct posts. The other 53 have no collected posts. |
| Checked | 441 accounts with **1,141 checked posts**. Of 1,439 numbers, 1,236 held up and 203 missed. |
| Ranked | 41 accounts have at least ten checked posts each. [27 have 100K+ followers](https://receipts-blush.vercel.app/leaderboard.html?record=major) in the December 15 X snapshot. |

[Open the live board](https://receipts-blush.vercel.app/leaderboard.html). On mobile, tap **Filters** to change the view or tap an account for its post history and dated follower count where available. **View figures** shows the claim, observed value and time for a pilot check. The [pilot method](docs/PILOT.md) explains the targeted sampling, manual review, USD assumptions and limitations of hourly observations.

Of the checked posts, 65 come from a [saved X archive](examples/supplement-counts.json) with author attribution limited to saved screen names. Their status links and labels reflect that limitation.

The expanded board removes the two documented false matches from the study counts, then includes the four separately archived receipts. It marks those exclusions in the post histories. Other historical checks have not been repeated. The original study and saved results remain intact. An account without a verdict has no accuracy percentage.

To make a separate report for a larger batch, pass the path of a saved score file. The command creates a new self-contained directory under `out/`. It does not upload the report, modify the public snapshot or contact a provider.

```sh
bun run build:leaderboard --report data/batch.json
```

Open the printed HTML path. Anyone with a copy of the report can see its handles, post IDs, dates and counts. Post text, voter IDs and wallet details are omitted. To compare very large stores, use the paginated extension instead of loading the whole report into a browser.

### Grading many accounts at once

```
bun run src/grade.ts posts.txt --data data/batch.json --report grades.md
```

`posts.txt` lists posts as a status link on its own line followed by the post's text, or as JSON Lines (`{"url": ..., "text": ...}`). The grader gets the publication time from the input or status ID and applies the same time policy as the extension. The report covers this batch. With a wallet configured, `--receipts` requests a memo for each eligible result. The default pause between graded posts is eight seconds without a CoinGecko key and half a second with one. Adjust `--delay` in milliseconds for your provider limits.

The extension reads visible posts as you browse. For a batch, provide a file or import through the official X API. Importing incurs charges.

```
X_BEARER_TOKEN=... bun run src/x-import.ts accounts/crypto-kols.txt --out posts.jsonl --per-account 50 --days 30 --budget 25
bun run src/grade.ts posts.jsonl --data data/batch.json --report grades.md
```

`accounts/crypto-kols.txt` lists 115 major crypto accounts on X (people, analysts, news and on-chain data accounts), taken from three published lists named at the top of the file. `x-import.ts` searches each account's posts from the last 30 days with X's full-archive search, `GET /2/tweets/search/all`, using `from:<handle>` and a filter for cashtags and coin names, with replies and reposts left out. The importer estimates costs from [X pricing](https://docs.x.com/x-api/getting-started/pricing) and reserves the cost of a complete page before requesting it. Short searches may still return a minimum of ten posts. The default estimated budget is $10. This is a client-side estimate. Check actual billing in the provider console. On interruption, use `--start-at` with the indicated handle and a fresh output file. A partially read account restarts at page one and may repeat charges. The grader deduplicates status IDs in a joined file. Reports cover only that batch.

## How it works

1. The content script finds posts on X that mention a cashtag, a percent move, a market cap and so on. It sends the post text and its timestamp to a small local server.
2. The server extracts claims with plain pattern matching (`src/claims.ts`): price, percent move, multiples ("3x"), market cap, FDV, volume, liquidity, rank, all-time high, top-holder share, and opinion phrases.
3. It looks up tokens needed for factual claims and compares the figures (`src/verify.ts`). Posts up to one hour old use current values. Older posts require historical observations at or before publication. Missing historical values are unknown. A current quote can still appear as context.
4. The extension highlights each claim in place and adds the context row.

No language model reads or writes a number. Every figure in a verdict carries the IDs of the calls it came from (`src/fig.ts`), and the call ledger records each request's URL, time, status and a SHA-256 of the response. The API key stays on the server and is never written to the ledger or sent to the browser.

### Tolerances

| Claim | Checks out when |
|---|---|
| Price | within 5%, or within a 1% margin on the specified side of an above/below threshold ("broke $250") |
| Percent move | same direction, and within 25% of the claim or a fixed number of points by timeframe (24h: 1.5, 7d: 3, 30d: 5), whichever is larger |
| Market cap, FDV, volume, liquidity | within 15% |
| Rank | "top 50": rank 50 or better; "#12": within 2 places |
| All-time high | price within 5% of the ATH |
| Top-holder share | within 5 points |

A move without a clear time window stays unknown. The card may show 24-hour, 7-day or 30-day comparisons for context. Total market cap uses a 5% tolerance. Holder checks use at most the 20 largest token accounts.

## Run it

Needs [bun](https://bun.sh) 1.4 or later. There are no dependencies to install.

```bash
cp .env.example .env          # optional on first setup. Without a key, use the public API
bun run src/server.ts         # local server on http://127.0.0.1:8787
```

Then in Chrome: open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked** and pick the `extension/` folder. Open X and scroll.

To try it without Chrome:

```bash
bun run src/cli.ts '$WIF up 40% today. Market cap just hit $3B. whales are accumulating'
bun run src/cli.ts '$BONK 3x this week' --posted-at 2026-12-01T12:00:00Z
bun test
```

The two CLI checks make live requests and write results and call ledgers to `out/`. The extension sends matching text, time and link to the local server at port 8787. The server also writes results and ledgers to `out/`. Plan for disk usage. Receipts does not automatically expire those files.

For a read-only preview of the archived scores, run `RECEIPTS_DATA=examples/kol-results.json bun run src/leaderboard.ts`. To see these in the extension, copy that file to a **new** data path and start the server with `RECEIPTS_DATA` pointing at the copy. Keep the archive untouched.

### Solana receipts (optional)

```bash
bun run src/keygen.ts         # makes receipts.keypair.json and prints its address
# The devnet RPC faucet often refuses; if keygen says "airdrop failed", get 1 devnet SOL for that
# address at https://faucet.solana.com (pick Devnet).
# then set SOLANA_KEYPAIR=receipts.keypair.json in .env
```

With a keypair configured, eligible checks submit a memo to devnet by default. This publishes the result hash and, for account receipts, the X handle, status ID and counts. Submission does not establish confirmation. Check the signature on the selected network. A confirmed hash lets you compare a saved result to the memo. It cannot establish that the verdict was correct.

Set `RECEIPTS_WALLETS` to a comma-separated list to include other wallets. Run `bun run src/leaderboard.ts --chain <wallet,...>` for the CLI view. The reader samples up to the latest 1,000 transactions per wallet. It parses v2 counts associated with the addresses, without verifying the signer or rebuilding market checks. Results can be incomplete. See [Solana RPC](https://solana.com/docs/rpc/http/getsignaturesforaddress).

First receipt on devnet (13 Dec 2026), from a check of "$SOL $57.76" that checked out against CoinGecko: [2bkTnYUu…cvLKfHv on Solana Explorer](https://explorer.solana.com/tx/2bkTnYUutAbVChEymYYYb8iQysTDcvAYadx56VUGpRqq3JTQ35Pga8chUPhkPXSeyaFfycenFZ7dbzd7jcvLKfHv?cluster=devnet). Its memo is `receipts:v1:` and the SHA-256 of the check's result.

## How CoinGecko API is used

CoinGecko is the source of every number a verdict compares against.

| Purpose | Endpoint |
|---|---|
| Ticker to coin (best market cap rank wins, unresolved ties stay unknown) | `GET /search?query={ticker}` |
| Solana mint to coin | `GET /coins/solana/contract/{mint}` |
| Price, 24h/7d/30d moves, market cap, FDV, volume, rank, ATH | `GET /coins/markets?vs_currency=usd&ids=…&price_change_percentage=24h,7d,30d` |
| Price, market cap, volume and moves at the time of an older post | `GET /coins/{id}/market_chart/range?vs_currency=usd&from&to` |
| A coin's Solana mint, for holder and liquidity checks | `GET /coins/{id}?localization=false&tickers=false&market_data=false…` |
| Liquidity across the token's Solana pools (needs a key) | `GET /onchain/networks/solana/tokens/{mint}?include=top_pools` |

With `COINGECKO_API_KEY` set, the pro host and header are used (`COINGECKO_API_PLAN=demo` switches to the demo header). Without a key, everything except liquidity runs on the public API, and liquidity claims say they need a key.

Price data: Powered by [CoinGecko API](https://www.coingecko.com/en/api). On-chain data provided by GeckoTerminal.

## How Solana is used

- **Onchain data:** "top 10 holders own 60%" is checked with Solana JSON-RPC: `getTokenSupply` and `getTokenLargestAccounts` on the token's mint. The verdict notes that exchange and pool accounts count as holders.
- **Receipts:** the SHA-256 of each result (sorted-key JSON) goes into a Memo program transaction (`MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr`), signed with Ed25519 and sent over JSON-RPC. The transaction format, base58 and signing are written in `src/receipt.ts` with no libraries. To verify a receipt, hash the saved `out/*.result.json` with `resultHash` and compare it with the hash in the memo. An account receipt uses `receipts:v2:<hash>:<handle>:<status id>:<held>:<off>:<older data>`, which the account leaderboard reads back from the chain; a receipt without a post link uses `receipts:v1:<hash>`.

## Tests

`bun test` runs offline fixtures and loopback API checks. `bun run src/example-scores.ts` rebuilds both archived Markdown reports without making provider requests. The browser smoke test loads the real extension in an isolated Chromium profile with simulated X markup and market responses. See [AGENTS.md](AGENTS.md) for optional test tooling, commands and benchmarks.

## First live run (12 Dec 2026)

Four real posts from X, checked with the public CoinGecko API (no key) at the time each was posted. Results and every API call are in [examples/](examples/).

| Post | Result |
|---|---|
| [@Havochl_](https://x.com/Havochl_/status/2131680778711167218) | $SOL market cap checks out; $HYPE market cap is off ($14.25B, not $18B); the $1,000 target is opinion |
| [@DustsCapital](https://x.com/DustsCapital/status/2131777748506919223) | prices check out; all six 24h and 7d moves are off against CoinGecko; market-wide totals can't be checked |
| [@ScarlettMetaX](https://x.com/ScarlettMetaX/status/2131798493178036552) | all 22 coin prices and moves check out; market-wide totals can't be checked |
| [@pranaycrypto](https://x.com/pranaycrypto/status/2131719150292640004) | both prices check out; "called for buying at $14" is a past entry, marked opinion |

[Account records from those four posts](examples/leaderboard.md) are unranked. Each account has only one checked post. @DustsCapital had five of eleven numbers hold up (45%). Four of its six misses match earlier observations. The replay uses the original verdicts and re-evaluates stale attribution from saved responses.

### Grading 37 major crypto accounts

On 14 Dec 2026 Receipts graded the recent posts of major crypto accounts on X. The accounts came from three published lists of crypto influencers (in `accounts/crypto-kols.txt`), and the posts came through the official X API: whole timelines for 21 accounts, then a search for posts that mention a coin for 67 more. It found 614 posts with numbers. In 177 of them, from 37 accounts, Receipts found 328 claims about coins and the market:

- **285 (87%)** were forecasts, targets, history or opinion, which market data can't confirm or deny.
- **24** couldn't be tied to a coin and a time.
- **19** were checked against CoinGecko data at the time of the post: **18 held up and 1 was off.** The miss was [@rektcapital](https://x.com/rektcapital) on 5 Dec: "Now Bitcoin is at $42k".

The 19 checked numbers came from 17 posts across 12 accounts. The largest sample was three posts. These are archived counts, including two known false matches (a $SPY fund price and a one-year Bitcoin move). The parser now has regression tests for both. The historical data has not been regraded against live prices. See [the report](examples/kol-grades.md), [input posts](examples/kol-posts.jsonl) and [per-post counts](examples/kol-results.json).

![Receipts on a post: a market-cap claim checks out, with its source](docs/screenshots/havochl.png)
![Receipts on a daily briefing: prices check out, the moves are off](docs/screenshots/dusts.png)
![Receipts on a market update with ten coins](docs/screenshots/scarlett.png)
![Receipts on a price post: a past entry is marked opinion](docs/screenshots/pranay.png)

What the live run changed:

- A number in a new paragraph no longer inherits the token named above it ("Total market cap" under a $SOL line was checked as Solana's).
- Chart levels ("$46K support"), a $0 ETF flow and past entries ("called for buying at $14") are not read as price claims.
- The move tolerance is tighter for short timeframes; 5 points let a +0.6% claim pass against a +4.0% day.
- Up to 10 tokens per post are looked up (was 6), and a token past the limit is reported as not checked instead of "no token named".
- X served a newer page with no `data-testid` hooks and no `<time>` element. The extension now also reads the text from `div[lang]` and the post time from the status ID.
- Four Dusts Capital moves match CoinGecko at 10:00 UTC for ETH and SOL and 07:00 UTC for BTC, 6 to 9 hours before the post went out (BTC $47,559, +1.6% over 24 hours, +5.9% over 7 days, against the post's $47,609, +1.7%, +6.1%). When a post's moves are off, Receipts now looks back up to a day for the hour whose figures match the post best, and identifies which figures matched.
- Current total crypto market cap and its 24-hour move use CoinGecko’s `/global` data. Historical totals need a suitable historical chart.

## Known limits

- The screenshots were taken logged out, in Chromium with the unpacked extension. The browser test covers both archived layouts against fixtures. Live markup may change.
- Claims are found with patterns, so unusual wording is missed. Missed claims are not marked at all, rather than marked wrong.
- ETF flows, open interest and Fear & Greed are not checked. The total crypto market cap and its 24-hour move are checked against `/global` (added after the live run above, so the table still shows them as not checked).
- Holder checks read only the 20 largest token accounts, which is all the RPC method returns.
