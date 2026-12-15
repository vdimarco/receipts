# Receipts

A Chrome extension that checks the numbers in crypto posts on X against CoinGecko data, right where you read them.

Landing page with the demo video and the account grades: https://receipts-blush.vercel.app

"$WIF up 40% today. Market cap just hit $3B. Whales are accumulating." Receipts marks each claim in the post:

- **✓ green:** checks out against CoinGecko.
- **✗ red:** off. Hover to see the real figure.
- **? amber:** can't be checked, and the tooltip says why (no such ticker, no data, needs a key).
- **~ grey:** opinion that market data can't settle ("whales are accumulating", "next 100x").

Under the post it adds the numbers the post left out (price, 24h move, market cap, distance from the all-time high) and lists every request behind them. Each check can also be written to Solana as a receipt, so anyone can prove later that a verdict was not edited.

Built for the Long Tail hackathon (CoinGecko API and Superteam, AI Agents track). Work started on 12 December 2026. `src/fig.ts` and `src/ledger.ts` come from my Treasury Watch build of 2 December 2026, made during the same hackathon.

**Who it's for:** anyone reading crypto Twitter before they buy: traders, researchers, journalists, and community moderators who need to know whether a post's numbers are real.

## Account scores

Every check is saved under the X account that posted it, so Receipts can say whose numbers hold up.

- **Accuracy:** the share of an account's checked numbers that held up. A number that was off at post time but matched CoinGecko a few hours earlier counts as half a miss, because the figure was true, only stale.
- **Rank:** every checked number counts, from an account's first post. The rank score is the low end of a 90% Wilson interval on accuracy, so 5 of 5 doesn't outrank 95 of 100.
- **What counts as a miss:** only a number Receipts can tie to a coin and a time, that CoinGecko contradicts. Forecasts and targets ("likely to test $1,000"), levels and ranges, history ("in 2022 Bitcoin fell 64%"), moves from a reference point ("down 30% from the top", "up 50% this year"), stock posts, a move with no timeframe that matches no 24h, 7d or 30d window, and a price five times away from the coin's price (usually another asset with the same ticker) all count as can't-check, never as a miss.
- **Community Notes:** when X shows a Community Note on one of the account's posts, the extension counts it, and each note lowers the rank score by 0.05. X's public notes data doesn't say who wrote each post, so the extension reads the notes it sees on the page.
- **Readers' votes:** each card asks "Do these marks look right?" with Agree and Disagree. One vote per browser per post. The share of Agree votes shows next to the score, kept separate from accuracy, so readers can see where people dispute the marks.
- **Where it shows:** a badge next to the @handle on X, a line on each card, and a leaderboard page (extension popup, "Open the account leaderboard", or `bun run src/leaderboard.ts`).
- **Shared on Solana:** each receipt's memo names the account, the post and the counts: `receipts:v2:<result sha256>:<handle>:<status id>:<held>:<off>:<older data>`. `bun run src/leaderboard.ts --chain <wallet,...>` rebuilds the leaderboard from the receipts of any checker wallets, with `getSignaturesForAddress`, so the ranking doesn't depend on trusting one person's server. The leaderboard page's "Receipts on Solana" tab does the same for this machine's wallet and any in `RECEIPTS_WALLETS`.

Scores are saved to `data/scores.json` (kept out of git). Code: `src/scores.ts` and `src/chain.ts`.

### Grading many accounts at once

```
bun run src/grade.ts posts.txt --report grades.md
```

`posts.txt` lists posts as a status link on its own line followed by the post's text, or as JSON Lines (`{"url": ..., "text": ...}`). Each post is checked at the time it went out (read from its status ID), saved under its account, and the accounts are ranked in `grades.md`, with the method written under the table. `--receipts` also writes a Solana receipt per post. Without a CoinGecko key it waits 8 seconds between posts to stay inside the public API's rate limit; with a key, half a second.

Receipts doesn't scrape X, because X's terms don't allow it. There are three ways in: scroll an account's profile with the extension on (every post it checks is saved), list the posts in a file, or pull them through the official X API:

```
X_BEARER_TOKEN=... bun run src/x-import.ts accounts/crypto-kols.txt --out posts.jsonl --per-account 50 --days 30 --budget 25
bun run src/grade.ts posts.jsonl --report grades.md
```

`accounts/crypto-kols.txt` lists 115 major crypto accounts on X (people, analysts, news and on-chain data accounts), taken from three published lists named at the top of the file. `x-import.ts` searches each account's posts from the last 30 days with X's full-archive search, `GET /2/tweets/search/all`, using `from:<handle>` and a filter for cashtags and coin names, with replies and reposts left out. X bills $0.005 for each post it returns (pricing page, 14 Dec 2026), so searching means you pay only for posts that mention a coin. In the first run, which read whole timelines, only 143 of 921 billed posts had a number to check. `--mode timeline` reads whole timelines instead, which also costs $0.010 per account looked up. The importer keeps the posts with something to check, prints the most the run can cost before it starts, and stops at a budget, $10 unless you pass `--budget`. If X answers that your developer account is out of credits, it stops and names the account to start at next with `--start-at`. The grader waits half a second between posts with a CoinGecko API key and 8 seconds without one, to stay inside the rate limit.

## How it works

1. The content script finds posts on X that mention a cashtag, a percent move, a market cap and so on. It sends the post text and its timestamp to a small local server.
2. The server pulls the claims out of the text with plain pattern matching (`src/claims.ts`): price, percent move, multiples ("3x"), market cap, FDV, volume, liquidity, rank, all-time high, top-holder share, and opinion phrases.
3. It looks up each token on CoinGecko and compares (`src/verify.ts`). **A post older than an hour is judged by the data at the time it was posted**, not by today's price.
4. The extension highlights each claim in place and adds the context row.

No language model reads or writes a number. Every figure in a verdict carries the IDs of the calls it came from (`src/fig.ts`), and the call ledger records each request's URL, time, status and a SHA-256 of the response. The API key stays on the server and is never written to the ledger or sent to the browser.

### Tolerances

| Claim | Checks out when |
|---|---|
| Price | within 5%, or above/below as stated ("broke $250") |
| Percent move | same direction, and within 25% of the claim or a fixed number of points by timeframe (24h: 1.5, 7d: 3, 30d: 5), whichever is larger |
| Market cap, FDV, volume, liquidity | within 15% |
| Rank | "top 50": rank 50 or better; "#12": within 2 places |
| All-time high | price within 5% of the ATH |
| Top-holder share | within 5 points |

When a post gives no timeframe ("pumped 200%"), the move is compared with the 24-hour, 7-day and 30-day moves, and the verdict names the one that matches.

## Run it

Needs [bun](https://bun.sh) 1.4 or later. There are no dependencies to install.

```bash
cp .env.example .env          # add COINGECKO_API_KEY; without it the public API is used
bun run src/server.ts         # local server on http://127.0.0.1:8787
```

Then in Chrome: open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked** and pick the `extension/` folder. Open X and scroll.

To try it without Chrome:

```bash
bun run src/cli.ts '$WIF up 40% today. Market cap just hit $3B. whales are accumulating'
bun run src/cli.ts '$BONK 3x this week' --posted-at 2026-12-01T12:00:00Z
bun test
```

Both write the result and the call ledger to `out/`.

To see the account rankings: with the server running, browse crypto posts on X, then open the extension popup and click **Open the account leaderboard**, or run `bun run src/leaderboard.ts`. To grade a list of posts at once, see [Grading many accounts at once](#grading-many-accounts-at-once).

### Solana receipts (optional)

```bash
bun run src/keygen.ts         # makes receipts.keypair.json and prints its address
# The devnet RPC faucet often refuses; if keygen says "airdrop failed", get 1 devnet SOL for that
# address at https://faucet.solana.com (pick Devnet).
# then set SOLANA_KEYPAIR=receipts.keypair.json in .env
```

With a keypair set, each check that settled at least one claim is hashed and written to Solana devnet, and the extension links the transaction on Solana Explorer.

First receipt on devnet (13 Dec 2026), from a check of "$SOL $57.76" that checked out against CoinGecko: [2bkTnYUu…cvLKfHv on Solana Explorer](https://explorer.solana.com/tx/2bkTnYUutAbVChEymYYYb8iQysTDcvAYadx56VUGpRqq3JTQ35Pga8chUPhkPXSeyaFfycenFZ7dbzd7jcvLKfHv?cluster=devnet). Its memo is `receipts:v1:` and the SHA-256 of the check's result.

## How CoinGecko API is used

CoinGecko is the source of every number a verdict compares against.

| Purpose | Endpoint |
|---|---|
| Ticker to coin (highest market cap rank wins; ties are reported) | `GET /search?query={ticker}` |
| Solana mint to coin | `GET /coins/solana/contract/{mint}` |
| Price, 24h/7d/30d moves, market cap, FDV, volume, rank, ATH | `GET /coins/markets?vs_currency=usd&ids=…&price_change_percentage=24h,7d,30d` |
| Price, market cap, volume and moves at the time of an older post | `GET /coins/{id}/market_chart/range?vs_currency=usd&from&to` |
| A coin's Solana mint, for holder and liquidity checks | `GET /coins/{id}?localization=false&tickers=false&market_data=false…` |
| Liquidity across the token's Solana pools (needs a key) | `GET /onchain/networks/solana/tokens/{mint}?include=top_pools` |

With `COINGECKO_API_KEY` set, the pro host and header are used (`COINGECKO_API_PLAN=demo` switches to the demo header). Without a key, everything except liquidity runs on the public API, and liquidity claims say they need a key.

Price data: Powered by [CoinGecko API](https://www.coingecko.com/en/api). On-chain data provided by GeckoTerminal.

## How Solana is used

- **Onchain data:** "top 10 holders own 60%" is checked with Solana JSON-RPC: `getTokenSupply` and `getTokenLargestAccounts` on the token's mint. The verdict notes that exchange and pool accounts count as holders.
- **Receipts:** the SHA-256 of each result (sorted-key JSON) goes into a Memo program transaction (`MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr`), signed with Ed25519 and sent over JSON-RPC. The transaction format, base58 and signing are written in `src/receipt.ts` with no libraries. To verify a receipt, hash the saved `out/*.result.json` with `resultHash` and compare it with the hash in the memo. A check of an X post writes `receipts:v2:<hash>:<handle>:<status id>:<held>:<off>:<older data>`, which the account leaderboard reads back from the chain; a check with no post link writes `receipts:v1:<hash>`.

## Tests

`bun test` runs 63 tests offline against hand-written fixtures shaped like the documented responses (they are not live data). They cover the claim parser, each verdict path, the post-time history path, the total market cap check, the account scores (sample size, older data, Community Notes, votes), rebuilding scores from Solana memos, the holder share, that the API key never reaches the ledger or the result, and the receipt: base58, compact-u16, the transaction layout and that the signature verifies. One more test scores the saved live-run examples in `examples/`.

## First live run (12 Dec 2026)

Four real posts from X, checked with the public CoinGecko API (no key) at the time each was posted. Results and every API call are in [examples/](examples/).

| Post | Result |
|---|---|
| [@Havochl_](https://x.com/Havochl_/status/2131680778711167218) | $SOL market cap checks out; $HYPE market cap is off ($14.25B, not $18B); the $1,000 target is opinion |
| [@DustsCapital](https://x.com/DustsCapital/status/2131777748506919223) | prices check out; all six 24h and 7d moves are off against CoinGecko; market-wide totals can't be checked |
| [@ScarlettMetaX](https://x.com/ScarlettMetaX/status/2131798493178036552) | all 22 coin prices and moves check out; market-wide totals can't be checked |
| [@pranaycrypto](https://x.com/pranaycrypto/status/2131719150292640004) | both prices check out; "called for buying at $14" is a past entry, marked opinion |

Account scores from those four posts, one post each, scored with `bun run src/example-scores.ts` from the saved CoinGecko responses (no network, same result every run; also in [examples/leaderboard.md](examples/leaderboard.md)):

| Rank | Account | Numbers that held up | Accuracy | Rank score | Older data |
|---|---|---|---|---|---|
| 1 | [@ScarlettMetaX](https://x.com/ScarlettMetaX) | 22 of 22 | 100% | 89% | 0 |
| 2 | [@pranaycrypto](https://x.com/pranaycrypto) | 2 of 2 | 100% | 42% | 0 |
| 3 | [@DustsCapital](https://x.com/DustsCapital) | 5 of 11 | 63% | 35% | 6 |
| 4 | [@Havochl_](https://x.com/Havochl_) | 1 of 2 | 50% | 12% | 0 |

@DustsCapital's six moves matched CoinGecko from 6 to 9 hours before the post, so each counts as half a miss. Every checked number counts. One post per account is a small sample, and the rank score says so: 22 of 22 gives 89% and 2 of 2 gives 42%.

### Grading 37 major crypto accounts

On 14 Dec 2026 Receipts graded the recent posts of major crypto accounts on X. The accounts came from three published lists of crypto influencers (in `accounts/crypto-kols.txt`), and the posts came through the official X API: whole timelines for 21 accounts, then a search for posts that mention a coin for 67 more. It found 614 posts with numbers. In 177 of them, from 37 accounts, Receipts found 328 claims about coins and the market:

- **285 (87%)** were forecasts, targets, history or opinion, which market data can't confirm or deny.
- **24** couldn't be tied to a coin and a time.
- **19** were checked against CoinGecko data at the time of the post: **18 held up and 1 was off.** The miss was [@rektcapital](https://x.com/rektcapital) on 5 Dec: "Now Bitcoin is at $42k".

So most numbers from big crypto accounts are calls and charts, not statements of fact, and the few statements of fact mostly hold up. The top of the table, from [examples/kol-grades.md](examples/kol-grades.md):

| Rank | Account | Numbers that held up | Rank score |
|---|---|---|---|
| 1 | [@CryptoWendyO](https://x.com/CryptoWendyO) | 3 of 3 | 53% |
| 2 | [@DefiIgnas](https://x.com/DefiIgnas) | 3 of 3 | 53% |
| 3 | [@cryptorover](https://x.com/cryptorover) | 2 of 2 | 42% |
| 4 | [@TrustlessState](https://x.com/TrustlessState) | 2 of 2 | 42% |
| 5 | [@waleswoosh](https://x.com/waleswoosh) | 2 of 2 | 42% |

Each account has only a few checked numbers, so the rank scores stay low until more posts are graded. The posts are in `examples/kol-posts.jsonl` and the per-post counts in `examples/kol-results.json`.

The first grading runs marked far more numbers as off. Reading those misses one by one showed they were Receipts' mistakes, not the posters': "down 30% from the top" read as a 24-hour move, "$4,000 in gold" read as a Bitcoin price, $ANT and $META (Anthropic and Meta shares) read as crypto tokens, and "likely to test $1,000 this cycle" read as a price. Those now count as can't-check. Two known errors remain in this run: one held number from @IncomeSharks is about the $SPY fund, and one from @saylor ("Bitcoin fell 32%") was a one-year figure that Receipts matched to a shorter move.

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
- The Dusts Capital moves were off because the post used older data. Its figures match CoinGecko at 10:00 UTC for ETH and SOL and 07:00 UTC for BTC, 6 to 9 hours before the post went out (BTC $47,559, +1.6% over 24 hours, +5.9% over 7 days, against the post's $47,609, +1.7%, +6.1%). When a post's moves are off, Receipts now looks back up to a day for the hour whose figures match the post best, and says when that was on each off mark.
- The total crypto market cap and its 24-hour move are now checked against CoinGecko's `/global` data.

## Not built, or not yet run live

- The screenshots were taken logged out, in Chromium with the unpacked extension. The extension's new-markup path has no automated test.
- Claims are found with patterns, so unusual wording is missed. Missed claims are not marked at all, rather than marked wrong.
- ETF flows, open interest and Fear & Greed are not checked. The total crypto market cap and its 24-hour move are checked against `/global` (added after the live run above, so the table still shows them as not checked).
- Holder checks read only the 20 largest token accounts, which is all the RPC method returns.
