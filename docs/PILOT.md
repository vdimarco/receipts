# December 15 leaderboard pilot

[Open the leaderboard](https://receipts-blush.vercel.app/leaderboard.html) and expand an account. Choose **View figures** to compare the claim with the observation. The date links to the original X post. **Ranked without feeds** isolates the 25 publishers and commentators while preserving their ranks across all 27 qualifying accounts.

## What changed

| Sample | Distinct posts | Checked posts | Numbers checked | Held | Missed |
| --- | ---: | ---: | ---: | ---: | ---: |
| Prior board, with two documented exclusions | 618 | 19 | 54 | 46 | 8 |
| Added by this pilot | 563 | 417 | 573 | 506 | 67 |
| Combined | 1,181 | 436 | 627 | 552 | 75 |

The combined snapshot lists 157 accounts. Of these, 102 have posts, 54 have checked figures and 27 meet the ten-post minimum. Two are market feeds. Publishers include specialist outlets of varying sizes. Audience size plays no role in eligibility or scoring. Twenty-six accounts qualify on the new evidence alone. @cryptorover has nine new checked posts and one from the prior board.

## Sampling and cost

The initial 12-account search targeted market reports over 30 days. It yielded 103 posts. We used the remaining budget to search for publishers reporting price levels, especially Bitcoin and Ethereum, over windows of up to 330 days. Searches excluded replies and reposts. The new sample spans January 29 through December 15, 2026.

X returned 595 results in total. At [X’s published price](https://docs.x.com/x-api/getting-started/pricing) of $0.005 per post, that is an estimated $2.975 before any billing adjustments. This is a read estimate, not an invoice. Removing 31 repeated IDs and one post already in the archive left 563 new posts from 50 accounts. Repeated reports of the same update were also excluded from scoring during review.

The samples differ by author, search terms and time period. Price bulletins are easier to check than analysis. Multiple posts can describe the same market event. Use the scores to explore this particular evidence. They cannot establish an account’s general accuracy, independence or forecasting ability.

## How checks work

- The pilot checked 549 prices, 20 explicit 24-hour moves and four market caps. Missing evidence, predictions and unrelated numbers contribute no verdict.
- Review identified or corrected 82 comparisons, including asset references, threshold direction and shorthand. These carry a `reviewed` flag. Five Bitcoin figures quoted in thousands assume USD and carry a `shorthand` flag. Four of them contribute to @zerohedge’s ten checked posts. All comparisons use the same [verdict code](../src/verify.ts).
- The reference comes from [CoinGecko](https://www.coingecko.com/) market charts in USD. Use the latest observation at or before publication, at most two hours old. A price can briefly cross a level between observations. A miss indicates a difference beyond the tolerance and does not establish that the author was wrong at the instant of posting.
- Prices allow 5% deviation, market caps 15% and directional price thresholds a 1% margin. A 24-hour move must have the right direction and match within the larger of 1.5 percentage points or 25% of the claimed move.
- A post counts once if it has at least one checked number. It is clean only when every checked number holds. After ten distinct checked posts, the [score](../README.md#account-scores) is the lower end of a 90% Wilson interval on the clean-post share, expressed as points out of 100. Equal scores at one decimal place share rank.

## Reproduce the arithmetic offline

The [pilot snapshot](../examples/pilot-counts.json) contains public IDs, dates, counts, numeric comparisons and a manifest of chart requests with fetch times and SHA-256 response hashes. It omits post text and raw provider responses. The [prior archive](../examples/kol-grades.md) retains its original results. The combined board excludes two previously documented false matches and otherwise carries prior counts forward.

```sh
bun test test/pilot.test.ts test/leaderboard.test.ts
bun run build:leaderboard
git diff --exit-code -- site/leaderboard-data.js
```

The tests compare post IDs with publication times, check observation age, replay verdicts against saved values, reject duplicate IDs and verify rank eligibility. They do not refetch X posts or reconstruct the raw price series. Historical data can change if fetched again. Follow the post links to review claim interpretation.
