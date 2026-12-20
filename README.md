# Receipts

<!-- current-sample -->
**582 accounts tracked · 2,086 posts scanned · 1,309 checked · 45 ranked**

Current sample as of 18 Dec 2026. The January 2022 feeds are separate.
<!-- /current-sample -->

[Current rankings](https://receipts-blush.vercel.app/leaderboard.html?record=ranked) · [64 Bitcoin price feeds from January 2022](https://receipts-blush.vercel.app/leaderboard.html?sample=feeds) · [Sources and inclusion rules](docs/COVERAGE.md)

The older feeds include automated accounts. Each sample has its own standings. Both use the same ten-post minimum.

Receipts is a Chrome extension that checks prices, moves and market caps as you scroll. Focus a number to see the claim, the market reading and when it was recorded.

In the December 16 baseline, 206 of 1,469 figures fell outside CoinGecko tolerances (14.0%). The other 1,263 held up. Across 1,167 checked posts, 978 passed every check and 189 had at least one miss.

[Check a post](https://receipts-blush.vercel.app/live.html) · [Watch the Chrome extension in action](https://youtu.be/fG-YlhBxPXY) · [Set up the extension](https://receipts-blush.vercel.app/#install) · [Explore the leaderboard](https://receipts-blush.vercel.app/leaderboard.html) · [Replay offline](DEMO.md) · [Run locally](#run-it)

## One post, two market caps

[At 09:21 UTC on December 12](https://x.com/Havochl_/status/2131680778711167218), @Havochl_ quoted two market caps. The last [CoinGecko readings](examples/havochl.calls.json) before publication were at 09:00 UTC.

| Claim | CoinGecko snapshot | [Verdict](examples/havochl.result.json) |
|---|---:|---|
| Solana market cap of $34B | $34.32B | Held within the 15% margin |
| Hyperliquid market cap of $18B | $14.25B | Outside the margin |
| HYPE price target of $1,000 | No deadline | Unscored |

Open `site/index.html` offline or run `bun run demo` with [Bun 1.4+](https://bun.sh). The replay verifies both historical response hashes. Neither path needs an API key, X login or wallet.

## Help build more records

[Find the next accounts to rank](https://receipts-blush.vercel.app/grow.html) · [Contribute up to 25 links](https://receipts-blush.vercel.app/live.html#batch) · [Download Chrome 0.9.0](https://receipts-blush.vercel.app/Receipts-Chrome.zip) · [Growth plan and operator guide](docs/GROWTH.md) · [Measured progress](docs/PROGRESS.md)

The current series starts at 1,167 checked posts and 44 ranked accounts. The long-term goals are 116,700 distinct checked posts and 4,400 ranks. The [progress report](docs/PROGRESS.md) groups known edits and excludes community batches without human approval. The public ledger retains each checked ID. The five December 18 batches received AI review only. [Account links](https://receipts-blush.vercel.app/leaderboard.html?account=coinbureau) open a specific record with post-level evidence.

## What the leaderboard measures

The December 16, 2026 snapshot combines the [watchlist](accounts/crypto-kols.txt) with accounts found through searches and saved posts. The watchlist keeps 53 accounts visible even though we collected no posts from them. Of the 538 tracked accounts, 485 have posts and 443 have at least one checked post. **44 reached ten distinct checked posts** and earned a rank, including [27 with at least 100,000 followers](https://receipts-blush.vercel.app/leaderboard.html?record=major). Follower counts only control that filter.

Open the [leaderboard](https://receipts-blush.vercel.app/leaderboard.html) or `site/leaderboard.html`. Search for an account, expand it and choose **View figures** on a price report. The date links to the post on X. Select up to three accounts to compare. On mobile, tap **Filters** to change the view. **Export CSV** includes all matching accounts across pages. Sorting and filtering preserve the overall ranks.

**How to read a miss.** The [December 15 searches](docs/PILOT.md) targeted price reports. We used the latest hourly CoinGecko sample at or before publication, at most two hours old. A price can cross a threshold between readings. A miss measures the gap from that snapshot. The 14.0% rate applies to this sample alone. For [91 archived posts](docs/COVERAGE.md#december-16-update), the saved screen name is the only author evidence.

### Download the evidence

The [post ledger](site/posts.csv) links to all 1,944 distinct X posts and gives the verdict counts for each. Join it to the [itemized comparisons](site/figures.csv) on `post_url`. For 1,148 posts the 1,415 rows give the claimed value, observation, unit, UTC timestamp and result. Four more posts link to saved receipts with 37 figures. The remaining 15 posts retain verdict counts for 17 figures. Those 15 use the rules in force when recorded. The current checker requires explicit time windows for changes.

A directional comparison can pass within tolerance even when the reading is on the other side of the threshold. This happened in 361 of 994 itemized directional comparisons. Look for `margin_only=1` in the CSV. See [the sampling and export notes](docs/COVERAGE.md) for details.

## Account scores

A post counts once, however many numbers it contains. For example, [@ScarlettMetaX’s briefing](https://x.com/ScarlettMetaX/status/2131798493178036552) contributed 22 matching figures and one clean post.

| Measure | Rule |
|---|---|
| Checked post | At least one number has a verdict. |
| Clean post | Every checked number held up. |
| Number accuracy | Held numbers divided by checked numbers. A miss that matches an earlier snapshot is marked stale and still counts as a miss. |
| Eligibility | At least ten distinct checked posts. Rechecking the same post updates its record. |
| Score | The lower bound of a 90% Wilson interval for the share of clean posts, multiplied by 100. Higher scores rank first. Equal scores to one decimal place share a rank. |

In this sample, @FirstSquawk had 16 clean posts out of 16 and earned 85.5 points. @CoinDesk had 12 out of 12 and earned 81.6. A larger sample gives more evidence at the same clean rate. Posts with many figures have more ways to miss. Neither votes nor Community Notes affect scores. Unknowns, opinions and forecasts stay out of both accuracy and ranking calculations.

For your own checks, open **Account records** in the extension popup. Choose **This computer** for saved checks or **Solana** for recent v2 memos from configured wallets. Filter by the last 7, 30 or 90 days of publication or choose all time. Sort by rank, checked posts, number accuracy, misses or handle. Expand a row to page through checked posts, misses or all records. The CLI equivalent is `bun run src/leaderboard.ts`.

Scores default to `data/scores.json`. Set `RECEIPTS_DATA` to change the path. **Use one writer per file.** The server loads scores at startup. Stop it before grading into its store or give the batch a separate `--data` path. Recheck a post to apply parser fixes to an old verdict.

## Did the prediction come true?

We ran 5,809 hourly checks across five dated calls. **One hit, three missed and one remained open** at 16:00 UTC on December 15, 2026. Open [@CryptoXDElon’s forecast](https://receipts-blush.vercel.app/forecasts.html#post-2086718408121299318) or `site/forecasts.html`. Bitcoin started at $65,248.67. The first hourly reading below the $60,000 target was $59,402.03 on November 20.

In the extension, select **Check forecast** on a supported dated USD target. Each click requests at most one CoinGecko chart. Select **Update forecast** to revisit an open call. Live checks cover up to 89 elapsed days. The [saved forecasts](docs/FORECASTS.md) can cover longer periods. Hourly samples can miss brief crossings. [Forecast results](docs/EXTENSION-FORECASTS.md) stay separate from rankings, signed receipts and Solana memos.

## Run it

### Check visible posts without a local server

[Download the project](https://github.com/vdimarco/receipts/archive/refs/heads/codex/receipts-live.zip) and unzip it. Open `chrome://extensions`, enable **Developer mode**, click **Load unpacked** and select the `extension/` folder. In the Receipts popup, turn on **Use hosted checks** and grant access. Open or refresh X. The extension shows comparisons under visible posts as you scroll.

Hosted mode is optional. It sends eligible post links to Receipts, which can reveal what you read. It sends no post text or browser cookies. Each link includes the post author’s handle and status ID. The service uses saved evidence for archived posts and requests public excerpts from X for other links. Incomplete or ambiguous excerpts can be unavailable. These checks never affect rankings. Disable the toggle to remove site access. The local option below supports inline marks, saved records, voting and forecasts.

### Run the local server

Use [Bun 1.4 or later](https://bun.sh). There are no runtime packages to install.

```bash
cp .env.example .env          # optional on first setup
bun run start                 # local server on http://127.0.0.1:8787
```

In Chrome, open `chrome://extensions`, enable **Developer mode**, click **Load unpacked** and select the `extension/` folder. Open X and scroll. Hover or focus a mark to inspect the evidence.

| Mark | Meaning |
|---|---|
| ✓ Green | Within the margin for that claim |
| ✗ Red | Outside the margin |
| ? Amber | Missing or ambiguous evidence, with a reason |
| ~ Grey | Opinion or another statement market data cannot settle |

The card can show the price, 24-hour move, market cap, distance from the all-time high and source requests. To check the two market caps from the example without Chrome, run the CLI.

```bash
bun run src/cli.ts '$SOL mcap is at $34B. $HYPE mcap is $18B.' --posted-at 2026-12-12T09:21:17Z
```

The CLI and server make live requests and write results and call ledgers to `out/`. In local mode the extension sends matching text, publication time and link to the local server at port 8787. Receipts keeps the files until you remove them. Leave the wallet unset to skip publishing Solana memos.

### Grade many accounts at once

```sh
bun run src/grade.ts posts.txt --data data/batch.json --report grades.md
bun run build:leaderboard --report data/batch.json
```

In `posts.txt`, put each status link on its own line followed by the post text, or use JSON Lines with `url` and `text` fields. The grader reads the publication time from the input or status ID and uses the extension’s time policy. With a wallet configured, `--receipts` requests a memo for each eligible result. The default delay between posts is eight seconds without a CoinGecko key and half a second with one. Set `--delay` in milliseconds to suit your plan.

The report command prints a local HTML path under `out/`. It runs offline, leaves the public snapshot unchanged and omits post text, voter IDs and wallet details. Anyone with the report can see handles, status IDs, dates and counts. For very large stores, use the paginated extension.

### Discover accounts with X Radar

Open **Radar discovery** from the Chrome popup, enable **Scan visible results** and browse a crypto query in [X Radar](https://x.com/i/radar). There are sample queries in the extension. This works without a local server, hosted checks or an X API token. The scanner only observes the visible results of queries you open. It never runs a background search.

Turn on **Include watchlist posts** to save links for known authors below ten eligible checks. The **Watchlist** uses the same counts as [Grow](https://receipts-blush.vercel.app/grow.html). Known edits count once and AI-only additions are excluded. The public leaderboard still shows the full ledger.

Use **Search these accounts together** to copy a query for up to five authors over four weeks. Pick the authors and dates before comparing outcomes. **New dates only** shows the earliest saved link by publication time on each uncovered UTC day per author. It keeps other links available when you clear the filter. Check for earlier eligible reports and include misses.

For new authors, use **Plan Radar searches from a CSV** with a [credited directory export](docs/GROWTH.md#directory-searches). The planner excludes tracked and locally saved handles, keeps the list in one tab and builds queries without opening X. It uses no saved-link slots.

Use **Find posts** for a single account. Profile-only leads have zero posts. Opening a result can attach a status link when Chrome identifies the Radar tab and the authors match. Use **Add public X links** if the tab association is missing. Check the original author before treating a handle as verified. Selecting **Check** prepares a link on the [public checker](https://receipts-blush.vercel.app/live.html). Review it and click **Check post** to request a comparison.

Automatic capture keeps the newest 2,000 links on this device. A paste that would exceed the limit is refused in full. Use **Export JSON** to keep a copy. **Clear** removes the shortlist and turns off discovery. The master pause also pauses discovery. Hosted checking of open X posts is a separate opt-in. Discovery cannot change scores, the watchlist or paid intake.

Select a batch in Radar and review each URL before sending it. For one link, choose **Contribute** on a public post and confirm **Send link for review** to share only that URL with Receipts. The [hourly review queue](docs/LIVE_STREAM.md#review-contributed-links) uses public, keyless endpoints. Suggestions expire after 30 days. Contributions require review before they can affect rankings.

### Check an X stream

Use `bun run serve:live` to open the checker at [localhost](http://127.0.0.1:8080). Paste a public X URL for publication-time evidence or a claim for a current comparison. Visitor checks never change the rankings. The automatic watchlist stays off until separately enabled.

Run `bun run live demo` to replay a post through the stream worker offline. Use `bun run live plan` to preview the filter rules for all currently tracked accounts. The [stream guide](docs/LIVE_STREAM.md) covers opt-in paid intake, provider budgets and the separate local leaderboard. Both preview commands work without credentials.

### Optional paid X import

The extension reads visible posts as you browse. For batch collection, the official X API importer incurs charges.

```sh
X_BEARER_TOKEN=... bun run src/x-import.ts accounts/crypto-kols.txt --out posts.jsonl --per-account 50 --days 30 --budget 25
bun run src/grade.ts posts.jsonl --data data/batch.json --report grades.md
```

The [watchlist](accounts/crypto-kols.txt) lists 115 accounts and names its three sources. The importer runs a full-archive search (`GET /2/tweets/search/all`) for each handle using `from:<handle>` and cashtags or coin names. It excludes replies and reposts.

The importer estimates costs from [X pricing](https://docs.x.com/x-api/getting-started/pricing) and reserves the cost of a complete page before requesting it. Short searches can still return ten posts. The default estimated budget is $10. The command above sets it to $25. Check actual billing in the provider console. After interruption, use `--start-at` with the indicated handle and a fresh output file. A partially read account restarts at page one and may repeat charges. The grader deduplicates status IDs in a joined file. Reports cover only that batch.

## How it works

1. The content script finds candidate posts on X. It can read text from `div[lang]` and derive publication time from the status ID when the page lacks a time element.
2. The local server [extracts claims](src/claims.ts) with patterns for prices, percent moves, multiples, market cap, FDV, volume, liquidity, rank, all-time highs, top-holder share and opinions.
3. The [checker](src/verify.ts) looks up at most ten tokens per post. Posts up to an hour old use current values. Older posts require historical observations at or before publication. Missing data leaves the claim unknown. Current values may appear separately as context.
4. The extension marks claims in place. For missed prices and moves, Receipts can look back up to a day to find earlier observations that fit. In [@DustsCapital’s briefing](https://x.com/DustsCapital/status/2131777748506919223), four of six missed moves matched readings six to nine hours earlier.

Each [figure](src/fig.ts) carries the request IDs behind it. The [call ledger](src/ledger.ts) records each URL, time, status and SHA-256 response hash. The API key stays on the server and never enters the ledger. Pattern matching and arithmetic produce the verdicts without a language model.

### Tolerances

| Claim | Within tolerance |
|---|---|
| Price | Within 5% for quotes. Above and below thresholds allow a 1% margin in the specified direction. |
| Percent move | Same direction and within the larger of 25% of the claim or a fixed margin of 1.5 percentage points over 24h, 3 over 7d or 5 over 30d. |
| Token market cap, FDV, volume or liquidity | Within 15% |
| Total crypto market cap | Within 5% |
| Rank | Inside the named top group or within two places for a specific rank |
| All-time high | Price within 5% of the high |
| Top-holder share | Within five percentage points |

A move without a clear window stays unknown. The card may still show 24-hour, seven-day or 30-day comparisons for context.

## How CoinGecko API is used

| Purpose | Endpoint |
|---|---|
| Ticker lookup, preferring the best market cap rank and leaving unresolved ties unknown | `GET /search?query={ticker}` |
| Solana mint lookup | `GET /coins/solana/contract/{mint}` |
| Price, 24h/7d/30d moves, market cap, FDV, volume, rank and ATH | `GET /coins/markets?vs_currency=usd&ids=…&price_change_percentage=24h,7d,30d` |
| Historical price, market cap, volume, moves and dated forecast checks | `GET /coins/{id}/market_chart/range?vs_currency=usd&from&to` |
| Total crypto market cap and 24h move | `GET /global` and historical `GET /global/market_cap_chart` with a paid key |
| Solana mint for holder and liquidity checks | `GET /coins/{id}?localization=false&tickers=false&market_data=false…` |
| Liquidity across Solana pools, with an API key | `GET /onchain/networks/solana/tokens/{mint}?include=top_pools` |

Set `COINGECKO_API_KEY` for the Pro host and header. Set `COINGECKO_API_PLAN=demo` for the Demo header. Without a key, Receipts uses the public API and explains when a check needs a key.

Price data powered by [CoinGecko API](https://www.coingecko.com/en/api). GeckoTerminal provides onchain market data.

## How Solana is used

Holder checks call `getTokenSupply` and `getTokenLargestAccounts` on the token’s mint. The RPC returns at most 20 token accounts. Exchange and pool accounts can count as holders.

### Solana receipts (optional)

```bash
bun run src/keygen.ts         # creates receipts.keypair.json and prints its address
```

If the devnet airdrop fails, request 1 devnet SOL for that address at the [Solana faucet](https://faucet.solana.com). Choose Devnet. Then set `SOLANA_KEYPAIR=receipts.keypair.json` in `.env`.

With a wallet configured, eligible checks submit a result hash to the Memo program on devnet by default. Account receipts also publish the X handle, status ID and counts. Confirm the signature on the selected network. A confirmed hash lets you detect changes to a saved result. It cannot establish that the verdict was correct.

[View the devnet receipt](https://explorer.solana.com/tx/2bkTnYUutAbVChEymYYYb8iQysTDcvAYadx56VUGpRqq3JTQ35Pga8chUPhkPXSeyaFfycenFZ7dbzd7jcvLKfHv?cluster=devnet) for a Solana price check of $57.76. To verify a receipt, hash the saved `out/*.result.json` using `resultHash` and compare it with the memo.

The [receipt code](src/receipt.ts) handles sorted-key JSON, Ed25519 signing, base58 and transaction formatting without libraries. The Memo program ID is `MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr`. A standalone memo uses `receipts:v1:<hash>`. Account memos use `receipts:v2:<hash>:<handle>:<status id>:<held>:<off>:<older data>`.

Set `RECEIPTS_WALLETS` to a comma-separated list to include other wallets. Run `bun run src/leaderboard.ts --chain <wallet,...>` for the CLI view. The reader samples up to the latest 1,000 transactions per wallet and parses v2 counts associated with the addresses. It does not verify signers or rebuild market checks. Results can be incomplete. See [Solana RPC](https://solana.com/docs/rpc/http/getsignaturesforaddress).

## Tests and limitations

`bun test` runs offline fixtures and loopback API checks. `bun run build:leaderboard` rebuilds the public snapshot. `bun run src/example-scores.ts` refreshes the saved Markdown reports offline. The browser smoke test uses the unpacked extension with simulated X markup and market responses in an isolated Chromium profile. See [test setup](AGENTS.md).

The screenshots below use the unpacked extension in logged-out Chromium. Live markup can change. Unusual wording can escape the parser entirely. ETF flows, open interest and Fear & Greed remain outside the checker’s scope.

## Extension screenshots

[Two market caps in one post](https://x.com/Havochl_/status/2131680778711167218)

![Solana market cap and its source](docs/screenshots/havochl.png)

[Five matching prices and six missed moves](https://x.com/DustsCapital/status/2131777748506919223)

![Price and move checks in a daily briefing](docs/screenshots/dusts.png)

[Ten coins in one update](https://x.com/ScarlettMetaX/status/2131798493178036552)

![A market update with ten coins](docs/screenshots/scarlett.png)

[A past entry price](https://x.com/pranaycrypto/status/2131719150292640004)

![A past entry marked as opinion](docs/screenshots/pranay.png)

Built for the Long Tail hackathon by CoinGecko API and Superteam, AI Agents track. Work on Receipts began December 12, 2026. We built the Chrome extension, claim detection and verification, account rankings, Solana receipts and forecast replay for this entry. `src/fig.ts` and `src/ledger.ts` came from my December 2 Treasury Watch build during the same hackathon.
