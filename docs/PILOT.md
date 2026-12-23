# December 15 leaderboard pilot

This report describes the December 15 release. [Updated coverage](COVERAGE.md) includes an additional archive batch and a separately ranked historical price-feed sample. For the original downloads, use the [pinned December 15 build](https://github.com/vdimarco/receipts/tree/9e2f259e086eec3ae6e21ed2936f773877e62868/site).

[Open the leaderboard](https://receipts-blush.vercel.app/leaderboard.html) and expand an account. Choose **View figures** to compare the claim with the observation. The date links to the original X post. The [100K+ view](https://receipts-blush.vercel.app/leaderboard.html?record=major) includes 27 ranked accounts with 369 checked posts and 443 numerical comparisons between them. The filter keeps each account’s rank across the full sample. Follower counts never change a score.

## Downloadable evidence

Download [posts.csv](../site/posts.csv) and [figures.csv](../site/figures.csv) or rebuild both with `bun run build:leaderboard`. Use `post_url` to connect the two files. The figures table covers 1,385 comparisons on 1,122 posts. Four linked receipt files add 37 figures. The remaining 17 figures are saved counts on 15 posts. No missing observations were inferred. Of 1,918 posts, 777 have no scored figures. The snapshot keeps each original verdict, including seven posts for which the current checker would abstain because the change window was implicit.

Prices and market caps are in USD. Changes use percent over the stated window. The `direction` column uses `eq` for a quoted value, `gte` for a lower bound and `lte` for an upper bound. The flag `within_tolerance` records the verdict. In 357 of 984 directional comparisons, the result passed within the allowed margin without the reading itself crossing the threshold. The `margin_only` flag marks these cases. The `reviewed` flag denotes claims identified during review and `usd_assumed` marks shorthand. Price data powered by [CoinGecko API](https://www.coingecko.com/en/api).

The 536 tracked accounts include the 115-handle watchlist, search results and saved posts. Of those, 483 have posts and 441 have checks. Two of the 41 ranked accounts rely entirely on archived attribution by saved screen name. Of the 616 checked posts from ranked accounts, 525 passed every comparison. Their 808 figures include 708 within tolerance and 100 outside it.

## What changed

| Sample | Distinct posts | Checked posts | Numbers checked | Held | Missed |
| --- | ---: | ---: | ---: | ---: | ---: |
| Prior board, with two documented exclusions | 618 | 19 | 54 | 46 | 8 |
| Added by this pilot | 563 | 417 | 573 | 506 | 67 |
| Added by the follow-up | 220 | 188 | 227 | 187 | 40 |
| Added by X Radar and X Search | 452 | 452 | 515 | 433 | 82 |
| Added from a saved X archive | 65 | 65 | 70 | 64 | 6 |
| Combined | 1,918 | 1,141 | 1,439 | 1,236 | 203 |

The combined snapshot lists 536 accounts. Of these, 483 have posts, 441 have checked figures and 41 meet the ten-post minimum. The board had 27 ranked accounts after the first pilot.

## X Radar and X Search

On December 15 we looked for explicit prices and threshold reports in public posts, focusing on BTC and ETH. The [accepted batch](../examples/radar-counts.json) includes only new checkable posts. It excludes repeats, forecasts and ambiguous claims. Each status ID provides a timestamp that agrees with the displayed time within one second. The archive retains the account, status ID, numeric observations and links to the hourly CoinGecko charts. It omits raw post text.

For these reports the comparison uses the latest sample at or before publication, at most two hours earlier. Price quotes allow 5% error. Directional claims such as “below” allow a 1% margin. A report can therefore pass within the margin without a recorded crossing. Hourly observations can miss brief moves. These selected price reports say little about typical posts on X. [Dated forecasts](FORECASTS.md) follow a separate rule using later prices and never contribute to this table.

## Saved public X archive

The [separate archive supplement](../examples/supplement-counts.json) adds 54 posts and 11 comments on quoted posts. We removed the quoted material and reviewed only the author’s own words. The file was initially unattributed. Its SHA-256 later matched [Stephan Akkerman’s crypto archive](https://huggingface.co/datasets/StephanAkkerman/financial-tweets-crypto). Its SHA-256 digest appears in the supplement. It identifies authors by saved screen name alone. The leaderboard labels these records and links by status ID because we could not confirm the current owner of each handle. The stored publication time and the status ID agree to within one second.

We excluded IDs already on the board or in the forecast set, along with ambiguous prices and trades. We compared each retained figure with the same archived CoinGecko charts used above. None of the 65 was collected in the new Radar search.

## Finding accounts with 100,000 followers

The follow-up combined three [Hermes X searches](https://hermesagent.com/docs/user-guide/features/x-search), [TopKOLs](https://topkols.com/rankings/highest-engagement/size/large), [TwitterScore](https://twitterscore.io/topScored/) and targeted X searches for market reports. Direct [X profile lookups](https://docs.x.com/x-api/users/get-users-by-usernames) supplied the follower counts. The [December 15 snapshot](../examples/board-reach.json) shows 62 matching profiles, including all 36 accounts ranked before the Radar expansion. The counts may have changed since then. An absent count means unknown.

- Hermes returned 64 distinct X status citations through subscription access. We matched 23 to previously collected posts and retrieved the remaining 41 by ID. We checked all 64 author IDs against X. The summaries supplied no scoring evidence.
- Direct searches returned 206 posts. Together with the 41 additional lookups this produced 247 distinct posts, including 27 already on the board. We kept 220 new posts from 24 accounts, dated January 20 through December 15, 2026.
- The follow-up checked 216 prices, nine moves and two market caps. Review covered additional explicit USD prices, duplicate updates, forecasts, examples and threshold direction. Thirty-six comparisons are flagged as reviewed. We replayed each comparison against the saved CoinGecko observations. Before the Radar and archive additions, we verified X author IDs for all 353 checked posts in the earlier 100K+ view, including three earlier posts retrieved again for attribution.
- Seventeen previously ranked accounts cleared the audience threshold. Nine more qualified in this round. The new [comparison file](../examples/expansion-counts.json) preserves the additional public status IDs and numerical evidence.

At [X’s listed rates](https://docs.x.com/x-api/getting-started/pricing), 97 profile reads at $0.01 and 250 post reads at $0.005 total **$2.22** before any billing adjustments. This estimate excludes the existing Grok subscription. Rebuilding or opening the site makes no paid API requests.

## Original pilot

The initial 12-account search targeted market reports over 30 days. It yielded 103 posts. We used the remaining budget to search for publishers reporting price levels, especially Bitcoin and Ethereum, over windows of up to 330 days. Searches excluded replies and reposts. The first sample spans January 29 through December 15, 2026.

X returned 595 results in total. At [X’s published price](https://docs.x.com/x-api/getting-started/pricing) of $0.005 per post, that is an estimated $2.975 before any billing adjustments. This is a read estimate, not an invoice. Removing 31 repeated IDs and one post already in the archive left 563 new posts from 50 accounts. Repeated reports of the same update were also excluded from scoring during review.

The samples differ by author, search terms and time period. Price bulletins are easier to check than analysis. Multiple posts can describe the same market event. Use the scores to explore this particular evidence. They cannot establish an account’s general accuracy, independence or forecasting ability.

## How checks work

- The first pilot checked 549 prices, 20 explicit 24-hour moves and four market caps. Missing evidence, predictions and unrelated numbers contribute no verdict.
- In the first pilot, review identified or corrected 82 comparisons, including asset references, threshold direction and shorthand. These carry a `reviewed` flag. Five Bitcoin figures quoted in thousands assume USD and carry a `shorthand` flag. Four of them contribute to @zerohedge’s ten checked posts. All comparisons use the same [verdict code](../src/verify.ts).
- The reference comes from [CoinGecko](https://www.coingecko.com/) market charts in USD. Use the latest observation at or before publication, at most two hours old. A price can briefly cross a level between observations. A miss indicates a difference beyond the tolerance and does not establish that the author was wrong at the instant of posting.
- Prices allow 5% deviation, market caps 15% and directional price thresholds a 1% margin. A move must have the right direction and match within the larger of 25% of the claimed move or the window tolerance (1.5 percentage points over 24 hours and three points over seven days).
- A post counts once if it has at least one checked number. It is clean only when every checked number holds. After ten distinct checked posts, the [score](../README.md#account-scores) is the lower end of a 90% Wilson interval on the clean-post share, expressed as points out of 100. Equal scores at one decimal place share rank.

## Reproduce the arithmetic offline

The [pilot snapshot](../examples/pilot-counts.json) contains public IDs, dates, counts, numeric comparisons and a manifest of chart requests with fetch times and SHA-256 response hashes. It omits post text and raw provider responses. The [prior archive](../examples/kol-grades.md) retains its original results. The combined board excludes two previously documented false matches and otherwise carries prior counts forward.

```sh
bun test test/pilot.test.ts test/leaderboard.test.ts
bun run build:leaderboard
git diff --exit-code -- site/leaderboard-data.js
```

The tests compare post IDs with publication times, check observation age, replay verdicts against saved values, reject duplicate IDs and verify rank eligibility. They do not refetch X posts or reconstruct the raw price series. Historical data can change if fetched again. Follow the post links to review claim interpretation.
