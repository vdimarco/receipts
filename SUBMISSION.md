# Superteam Earn submission draft (Long Tail, AI Agents track)

Draft for Superteam Earn. The video documents the original build.

- **Project name:** Receipts
- **One line:** Receipts checks crypto claims on X against CoinGecko, shows the evidence under the post and can publish a result hash on Solana.
- **Live link:** https://receipts-blush.vercel.app (landing page with the demo video and the account grades; the checker itself runs as a Chrome extension with a local server)
- **Repo:** https://github.com/vdimarco/receipts
- **Demo video:** https://receipts-blush.vercel.app/media/receipts-demo.mp4 (2:14, also on the landing page)

**What it does**

Receipts marks prices, moves and market caps while you read X. Hover or focus a mark to inspect the comparison and its source. For posts over an hour old, the checker requires historical data. Accounts can rank after ten distinct checked posts. Each post counts once, and a clean post has no misses among its checked numbers. Votes and observed Community Notes are displayed separately.

The 14 Dec 2026 study found 328 claims in 177 posts from 37 accounts. The original checker graded 19 numbers across 17 posts, including two known false matches. No account had more than three checked posts, so none qualify for a rank. See [the archived study](examples/kol-grades.md).

**How CoinGecko is used:** every verdict compares against CoinGecko: `/search` and `/coins/solana/contract` to find the coin, `/coins/markets` for price, 24h/7d/30d moves, market cap, FDV, volume, rank and ATH, `/coins/{id}/market_chart/range` for the price at the time of an older post, `/global` for the total crypto market cap and its 24-hour move (`/global/market_cap_chart` for an older post, with a paid key), and the onchain token endpoint for Solana pool liquidity. Each figure cites the exact call it came from.

**How Solana is used**

Holder claims use token supply and the largest token accounts. With a wallet configured, the checker can submit a result hash to the Memo program. A confirmed memo lets a reader check whether a saved result has changed. The extension can summarize recent account memos from up to 1,000 transactions per selected wallet. First devnet receipt: https://explorer.solana.com/tx/2bkTnYUutAbVChEymYYYb8iQysTDcvAYadx56VUGpRqq3JTQ35Pga8chUPhkPXSeyaFfycenFZ7dbzd7jcvLKfHv?cluster=devnet

**Who it's for:** anyone reading crypto Twitter before they buy, plus researchers, journalists and community moderators.
