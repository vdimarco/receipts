# Superteam Earn submission draft (Long Tail, AI Agents track)

Fill these in on Superteam Earn. All links are live.

- **Project name:** Receipts
- **One line:** A Chrome extension that checks the numbers in crypto posts on X against CoinGecko data, ranks accounts by how often their numbers hold up, and writes each verdict to Solana as a receipt anyone can rebuild the ranking from.
- **Live link:** https://receipts-blush.vercel.app (landing page with the demo video and the account grades; the checker itself runs as a Chrome extension with a local server)
- **Repo:** https://github.com/vdimarco/receipts
- **Demo video:** https://receipts-blush.vercel.app/media/receipts-demo.mp4 (2:14, also on the landing page)

**What it does:** Receipts reads posts on X as you scroll and marks every number: green if it checks out against CoinGecko, red if it's off (hover for the real figure and its source), amber if it can't be checked, grey for opinion like "whales are accumulating". Older posts are judged by the data at the time they were posted. Under each post it adds the numbers the post left out. Every check is saved under the account that posted it, so each account gets an accuracy score and a rank: a badge next to the @handle, and a leaderboard. Community Notes X shows on an account's posts lower its rank, and readers can agree or disagree with the marks on each post. On 14 Dec 2026 it graded 37 major crypto accounts through the X API: their 177 posts with claims made 328 claims, and 285 of them (87%) were forecasts, targets, history or opinion. Of the 19 that could be checked against CoinGecko at the time of the post, 18 held up. See examples/kol-grades.md.

**How CoinGecko is used:** every verdict compares against CoinGecko: `/search` and `/coins/solana/contract` to find the coin, `/coins/markets` for price, 24h/7d/30d moves, market cap, FDV, volume, rank and ATH, `/coins/{id}/market_chart/range` for the price at the time of an older post, `/global` for the total crypto market cap and its 24-hour move (`/global/market_cap_chart` for an older post, with a paid key), and the onchain token endpoint for Solana pool liquidity. Each figure cites the exact call it came from.

**How Solana is used:** holder-share claims are checked with Solana JSON-RPC (`getTokenSupply`, `getTokenLargestAccounts`), and each check's SHA-256 is written to Solana with the Memo program, so a verdict can be proven unchanged later. Each memo also names the account, the post and its counts, so anyone can rebuild the leaderboard from the receipts of any checker wallets with `getSignaturesForAddress`. First devnet receipt: https://explorer.solana.com/tx/2bkTnYUutAbVChEymYYYb8iQysTDcvAYadx56VUGpRqq3JTQ35Pga8chUPhkPXSeyaFfycenFZ7dbzd7jcvLKfHv?cluster=devnet

**Who it's for:** anyone reading crypto Twitter before they buy, plus researchers, journalists and community moderators.
