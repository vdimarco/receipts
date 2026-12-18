# Receipts · Long Tail · AI Agents track

**536 accounts tracked · 1,918 posts scanned · 1,141 posts checked · 41 accounts ranked**

A [single post](https://x.com/Havochl_/status/2131680778711167218) put Hyperliquid’s market cap at $18B and Solana’s at $34B. The last CoinGecko snapshot before publication showed $14.25B and $34.32B. One missed, one held. Receipts puts the figures, timestamp and source right under the post so readers can check the evidence as they scroll.

Of 1,439 numbers, **203 fell outside tolerance (14.1%)** and 1,236 matched CoinGecko within the stated margins. Of the posts checked, 955 passed every comparison and 186 had at least one miss.

The [leaderboard](https://receipts-blush.vercel.app/leaderboard.html) includes 53 [watchlist](accounts/crypto-kols.txt) accounts with no posts in the sample. We found posts for 483 accounts and checked numbers for 441. **41 accounts** met the minimum of ten distinct checked posts, including [27 with 100,000+ followers](https://receipts-blush.vercel.app/leaderboard.html?record=major). Each post counts once. Readers can compare records, inspect individual misses and export the results.

We ran 5,809 hourly checks across five [dated forecasts](https://receipts-blush.vercel.app/forecasts.html), scored separately. At 16:00 UTC on December 15, 2026, one target had been reached, three had missed and one remained open. The $1,000 HYPE target in the example had no deadline, so it stayed unscored.

| Superteam Earn field | Entry |
|---|---|
| Project name | Receipts |
| One-line pitch | Receipts tracks 536 accounts on X. We scanned 1,918 posts, checked 1,141 against CoinGecko and ranked 41 accounts. |
| Live project | [receipts-blush.vercel.app](https://receipts-blush.vercel.app) |
| Repository | [github.com/vdimarco/receipts](https://github.com/vdimarco/receipts/tree/codex/long-tail-2026) |
| Video | [Watch the narrated demo](https://youtu.be/sW6LCJ6bQN8) |

## Data and method

The [sample](docs/PILOT.md) favors price reports. Historical checks use market readings at or before publication. Hourly snapshots can miss brief price moves. For 65 archived posts, the saved screen name is the only author evidence.

The Chrome extension sends candidate claims to a local server. Pattern matching identifies the asset and metric. CoinGecko’s `/search` and `/coins/solana/contract` resolve assets, `/coins/markets` supplies current prices and `/coins/{id}/market_chart/range` supplies historical readings. Receipts also uses `/global`, paid `/global/market_cap_chart` data and onchain token data for Solana liquidity. Each verdict links to its source requests. Missing evidence stays unscored.

Solana holder checks use token supply and the largest token accounts. With a wallet configured, Receipts can publish a result hash through the Memo program. A reader can check the hash of a saved result against its on-chain memo. We matched a separate $57.76 SOL check to this [finalized devnet receipt](https://explorer.solana.com/tx/2bkTnYUutAbVChEymYYYb8iQysTDcvAYadx56VUGpRqq3JTQ35Pga8chUPhkPXSeyaFfycenFZ7dbzd7jcvLKfHv?cluster=devnet). The offline demo verifies two CoinGecko response hashes for the market caps.

## Try it

Open `site/index.html` to explore the snapshot. Run `bun run demo` with Bun 1.4+ to reproduce the counts, replay the forecasts and verify both market cap responses offline. Neither path requires an API key or wallet. See the [walkthrough](DEMO.md) and [Chrome setup](README.md#run-it).

Work on Receipts began December 12, 2026. The figure and call ledger modules (`src/fig.ts` and `src/ledger.ts`) came from my December 2 Treasury Watch build during the same hackathon.
