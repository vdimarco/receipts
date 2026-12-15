# Superteam Earn submission (Long Tail, AI Agents track)

The one-minute walkthrough uses archived post excerpts and CoinGecko data.

[Try the offline demo](DEMO.md). Open `site/index.html` to explore the study or choose **Leaderboard** to compare accounts and follow the posts behind their numbers. Run `bun run demo` with Bun 1.4+ to replay one check with recorded CoinGecko data and verify the two historical response hashes. Neither path needs an API key or wallet.

- **Project name:** Receipts
- **One line:** Receipts checks crypto claims on X against CoinGecko and revisits dated predictions to see what happened.
- **Live link:** https://receipts-blush.vercel.app (landing page with the demo video and the archived study. Live checks use a Chrome extension and a local server)
- **Repo:** https://github.com/vdimarco/receipts/tree/codex/long-tail-2026
- **Demo video:** https://youtu.be/FL-hfgneDnc (1:00, ElevenLabs narration and English captions)

**What it does**

Receipts marks prices, moves and market caps while you read X. Hover or focus a mark to inspect the comparison and its source. For posts over an hour old, the checker requires historical data. Accounts can rank after ten distinct checked posts. Each post counts once, and a clean post has no misses among its checked numbers. Votes and observed Community Notes are displayed separately.

[Forecasts](https://receipts-blush.vercel.app/forecasts.html) follows dated calls after publication. At 16:00 UTC on December 15, one target had been reached, three had no qualifying reading by their deadlines and one remained open. The demo’s undated HYPE target stays unscored.

The 14 Dec 2026 study found 328 claims in 177 posts from 37 accounts. The original checker graded 19 numbers across 17 posts, including two known false matches. No account had more than three checked posts, so none qualify for a rank. See [the archived study](examples/kol-grades.md).

The [live leaderboard](https://receipts-blush.vercel.app/leaderboard.html?record=major) has 27 ranked X accounts with at least 100,000 followers each. The full board ranks 41 accounts and covers 1,141 checked posts with 1,439 numerical comparisons. The [December 15 searches](docs/PILOT.md) targeted market headlines and used historical CoinGecko observations. The total includes 65 previously archived posts attributed by saved screen name. Expand an account to inspect the post links and figures, compare up to three accounts or export the filtered table.

**How the checker uses CoinGecko**

Receipts detects claims as you scroll, resolves the asset, selects a data source for the claim and checks the observation time before comparing the figures. If evidence is missing or ambiguous, it explains why it cannot give a verdict. Pattern matching and arithmetic handle the checks. No language model supplies the numbers.

The checker uses `/search` and `/coins/solana/contract` to identify assets, `/coins/markets` for current market data and `/coins/{id}/market_chart/range` for historical comparisons. It also uses `/global` and, with a paid key, `/global/market_cap_chart` for global market data, plus the onchain token endpoint for Solana pool liquidity. Each comparison links back to its source requests.

**How Solana is used**

Holder claims use token supply and the largest token accounts. With a wallet configured, the checker can submit a result hash to the Memo program. A confirmed memo lets a reader check whether a saved result has changed. The extension can summarize recent account memos from up to 1,000 transactions per selected wallet. First devnet receipt: https://explorer.solana.com/tx/2bkTnYUutAbVChEymYYYb8iQysTDcvAYadx56VUGpRqq3JTQ35Pga8chUPhkPXSeyaFfycenFZ7dbzd7jcvLKfHv?cluster=devnet

**Who it's for:** anyone reading crypto Twitter before they buy, plus researchers, journalists and community moderators.

**Build history**

Work on Receipts began on 12 December 2026. The figure and call ledger modules (`src/fig.ts` and `src/ledger.ts`) came from my 2 December Treasury Watch build during the same hackathon.
