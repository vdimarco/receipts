# Receipts · Hackathon walkthrough

Two market caps in one post. One held up, one missed. A price target in the same post tells us nothing about either number. Receipts separates the three and shows its work.

## 1. Open the demo

Download and unpack the repository, then open `site/index.html` in a browser. Select **$34B** or **$18B** on the receipt. Both checks use CoinGecko’s 09:00 UTC observations, the last readings in the archive before the 09:21 post. Choose **Watch demo** for a [one-minute narrated walkthrough](https://youtu.be/FL-hfgneDnc) of the claims, the source data and the ranking rule.

For the December 14 archive, choose **Explore the checks**, search for `@DefiIgnas` and expand the row. All three checked posts were clean. Three posts still fall short of the ten needed to rank. Clear the search to browse all 37 accounts. The table runs offline. Following links to the original posts requires access to X.

## 2. Replay the receipt

With [Bun 1.4 or later](https://bun.sh) installed, run this from the repository root. No package installation, API key, X login, wallet or network connection is needed.

```sh
bun run demo
```

| Claim from [the post](https://x.com/Havochl_/status/2131680778711167218) | What the checker found | Verdict |
|---|---|---|
| SOL market cap of $34B | $34.32B at publication | Held |
| HYPE market cap of $18B | $14.25B at publication | Off |
| HYPE target of $1,000 | No deadline | Unscorable |

The script reconstructs short snippets from the [saved claim anchors](examples/havochl.result.json) and runs the current parser and checker against [recorded CoinGecko responses](examples/havochl.calls.json). It checks the verdicts and the SHA-256 hashes of both historical responses against the saved receipt. The full text and a live Solana transaction are unnecessary for this replay.

## 3. Explain the ranking

A post with 22 numbers counts once. A checked post is clean if all its checked numbers held up. One miss makes this example a single unclean post. Votes, forecasts and unknowns cannot add points.

Of the 37 accounts in the [December 14 archive](examples/kol-grades.md), only 12 had checkable numbers, across 17 posts. Nobody had more than three. The preserved totals include two known false matches, a fund price and a one-year return. Regression tests cover both. The archive has not been regraded.

The replay ends with **fictional examples**. Ten clean posts out of ten earn 78.7 points. Fifty out of fifty earn 94.9. Both are perfect samples, but the larger sample gives more evidence. See the [scoring rule](README.md#account-scores).

## 4. Compare two records

Open **Leaderboard** from the landing page. Search for `@CoinDesk` and expand the row. Review the checked posts and the clean count. Select **View figures** to see the quoted price and the CoinGecko reading. Open the date to check the original X post. On mobile, **Filters** reveals the record, group and sort menus.

Search for `@DefiIgnas`, select **Compare**, then search for `@ScarlettMetaX` and select that account too. Choose the **Compare** button. Three clean posts give the first account more progress toward a rank than the second account’s 22 matching numbers on one post.

Reset the filters, choose **With misses** and sort by **Most misses**. Expand `@DustsCapital` to see how many misses matched earlier data and follow the saved receipt. Export the filtered CSV to inspect the counts offline.

Open [Ranked · 100K+ followers](https://receipts-blush.vercel.app/leaderboard.html?record=major) to explore 27 accounts with a combined 369 checked posts. The [expanded board](docs/PILOT.md) ranks 41 of 536 listed accounts and covers 1,141 distinct checked posts. Followers only determine who appears in this view. Overall ranks stay fixed.

## 5. Revisit a prediction

Open **Forecasts** and choose **Hits**. Expand **@CryptoXDElon** to see the starting price and first reading below $60,000. Select **Misses** to inspect an expired call, or **Pending** to find one still open at the snapshot. Without a deadline, the HYPE example stays **Unscorable**. [Review the method](docs/FORECASTS.md).

## Optional live extension

Run `bun run start`. In Chrome, open `chrome://extensions`, enable **Developer mode**, choose **Load unpacked**, and select `extension/`. Open X and focus a marked number to inspect its source. On a supported dated price target, select [Check forecast](docs/EXTENSION-FORECASTS.md) to request a chart. Live checking depends on provider availability. Leave wallet settings empty to skip publishing Solana memos. See [setup](README.md#run-it).
