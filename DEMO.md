# Receipts walkthrough

The [updated leaderboard](docs/COVERAGE.md) covers 108 ranked accounts across two samples. The video captures the following December 15 results.

**536 accounts tracked · 1,918 posts scanned · 1,141 posts checked · 41 accounts ranked**

Receipts compared 1,439 numbers on X with CoinGecko. **203 fell outside tolerance (14.1%)** and 1,236 held up. Of the checked posts, 955 passed every check and 186 had at least one miss.

[Watch the Chrome extension in action](https://youtu.be/fG-YlhBxPXY) · [Open Receipts](https://receipts-blush.vercel.app) · [Explore the leaderboard](https://receipts-blush.vercel.app/leaderboard.html)

The video shows the unpacked Chrome extension replaying excerpts from a saved X post with archived CoinGecko responses. [Set up the extension](https://receipts-blush.vercel.app/#install) to check posts as you scroll. The [original hackathon video](https://youtu.be/sW6LCJ6bQN8) and [submitted release](https://github.com/vdimarco/receipts/tree/9e2f259e086eec3ae6e21ed2936f773877e62868) remain available.

## 1. Inspect a miss

Open [the receipt](https://receipts-blush.vercel.app/#hype) or unpack the repository and open `site/index.html`. Select **$18B**. [@Havochl_’s post](https://x.com/Havochl_/status/2131680778711167218) went up at 09:21 UTC on December 12. CoinGecko’s last reading before publication was at 09:00 UTC.

| Claim | CoinGecko at 09:00 UTC | Result |
|---|---:|---|
| HYPE market cap of $18B | $14.25B | Outside the 15% margin |
| SOL market cap of $34B | $34.32B | Within the margin |
| HYPE target of $1,000 | No deadline | Unscored |

That gives the account one checked post with one miss. Each post counts once, however many numbers it contains.

## 2. Compare records

Open **Leaderboard**. The December 16 update has 538 tracked accounts. These include 53 on the [watchlist](accounts/crypto-kols.txt) with no posts in this sample. Of the 485 accounts with posts, 443 have at least one check. **44 accounts** qualified for a rank with at least ten distinct checked posts. The [100K+ followers view](https://receipts-blush.vercel.app/leaderboard.html?record=major) contains **27** of them. Follower counts never affect the [score](README.md#account-scores).

1. Search for `@WatcherGuru`. Expand the row, choose **With misses** and open **View figures** on [December 14](https://x.com/WatcherGuru/status/2132606462535016766). The post reported ETH below $1,400 at 22:39 UTC. The 22:00 snapshot showed $1,423.70, outside the 1% threshold margin.
2. Select that account for comparison. Search for `@CoinDesk`, select it and choose **Compare**. In this sample, @CoinDesk had 12 clean posts out of 12. @WatcherGuru had seven out of 13.
3. Use **Export CSV** to save all rows matching the current filters. On mobile, open **Filters** to change the view.

The [sample](docs/COVERAGE.md) favors price reports. Hourly readings can miss brief crossings. For 91 posts, the only author evidence is a saved screen name. Their links use the status ID.

## 3. Follow a prediction

Open [Forecasts](https://receipts-blush.vercel.app/forecasts.html#post-2086718408121299318) and inspect **@CryptoXDElon**. Bitcoin started at $65,248.67. On November 20 at 16:00 UTC, the first reading below $60,000 came in at $59,402.03.

At 16:00 UTC on December 15, 2026, **one of five dated forecasts had hit, three had missed and one was pending**. Explore **Misses** and **Pending** to see the deadlines and readings. [Forecast outcomes](docs/FORECASTS.md) never change account ranks.

## 4. Reproduce the results offline

With [Bun 1.4+](https://bun.sh), run this from the repository root. No packages, keys, X login, wallet or network access are required.

```sh
bun run demo
```

The command rebuilds the leaderboard totals, replays the dated predictions and checks the market caps using [saved claim anchors](examples/havochl.result.json) and [recorded CoinGecko responses](examples/havochl.calls.json). It verifies the verdicts and both historical response hashes.

## Optional live check

Run `bun run start`. In Chrome, open `chrome://extensions`, enable **Developer mode**, choose **Load unpacked** and select `extension/`. Open X and focus a marked number to inspect its source. Select [Check forecast](docs/EXTENSION-FORECASTS.md) on a supported dated target to request a chart. Live checks depend on provider availability. Leave the wallet unset to skip publishing Solana memos. See [setup](README.md#run-it).
