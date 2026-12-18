# Measured progress

This page records what the growth pipeline has produced, measured against the December 16, 2026 production sample. Only reviewed, published posts in the current series count. Simulations, queued suggestions and historical feeds do not.

## Where the count stands

| | Dec 16 baseline | Dec 18 | Goal |
|---|---:|---:|---:|
| Distinct checked posts | 1,167 | 1,309 | 116,700 |
| Ranked accounts (ten or more checked posts) | 44 | 45 | 100, then 1,000, then 4,400 |
| Tracked accounts | | 582 | |
| Added paid API spend | | none | none |

The 142 new checked posts are 0.12% of the 115,533 needed to get from the baseline to the goal. The total is 1.1% of the goal. Misses count the same as hits, and the ten-distinct-post floor is unchanged.

## Published community batches

| Batch | Reviewed | Published | Held or excluded | Accounts |
|---|---:|---:|---:|---:|
| community-20261218-01 | 49 | 48 | 1 | 24 |
| community-20261218-02 | 40 | 36 | 4 | 25 |
| community-20261218-03 | 32 | 23 | 9 | 18 |
| community-20261218-04 | 36 | 32 | 4 | 24 |
| community-20261218-05 | 3 | 3 | 0 | 2 |

**An AI assistant made the decisions in all five batches.** The operator asked it to review the posts and approved publishing them, but no person checked each post. The 142 posts therefore do not yet meet this project's human-review rule. An earlier version of this page wrongly said a person decided every post.

Posts were held for unchecked figures (liquidation totals, percentage moves, candle counts), approximate wording ("around", "near") and same-day duplicates. Two posts with missing market evidence were left out after staging refused the batch that contained them.

## Where new posts come from

No contributor has sent an archive export yet. Accepted links per intake run through 12:02 UTC on December 18, in order: 39, 19, 13, 3, 4, 0, 12, then 0 in each of the last six runs. The free sources in use are exhausted at this rate.

Two sources were tested and dropped. Public Telegram channels of the ranked publishers (WatcherGuru, Bitcoin Magazine, Coin Bureau, Cointelegraph, Whale Alert) repost headlines as Telegram messages without linking the X post, so they yield nothing to check. Widening the claim parser would recover about 6 of the 63 queued posts that never scored. About 30 of those no longer load, and about 20 mix the price with figures review would hold anyway.

## Load

`bun run bench:growth 116700` drains 116,700 synthetic links (plus 5,835 duplicates) in 1,945 capped hourly passes. That is about 81 days at full worker capacity, using 36 shared market requests and 5,799 persisted chart hits, with every link exported for review. It runs on a synthetic clock with mock providers and never changes public scores.

## Review capacity

At an assumed 45 seconds a post, human review of every post takes about 1,444 reviewer-hours to reach the goal. `review:sampled` (see [GROWTH.md](GROWTH.md#sampled-review)) fills decisions by rule and draws a salted 1-in-20 sample for a person to audit. No published batch has used it yet.

On the five batches above the rule agreed with the AI assistant's decisions on 158 of 160 posts. Of the other two, one was a same-day duplicate that staging also refuses, and the other was an unchecked "down 5%" that the assistant had let through and the rule held. The assistant also wrote the rule and adjusted it on these posts, so this shows consistency. It does not measure accuracy against human review.

## Nearest ranks

Ten accounts have 5 to 9 checked posts. carlmoon, MasterCryptoHq and CryptoSavingExp each need two more distinct checked posts to rank. The [coverage page](https://receipts-blush.vercel.app/grow.html) lists them. The 100-rank milestone needs about 367 more checked posts from existing authors.

## Limitations

- Supply is the constraint. Review, staging, publication and deployment now take minutes per batch, while the free link sources produce a few posts an hour at most.
- The largest free source is contributor X archives, scanned on the author's own device through the [archive page](https://receipts-blush.vercel.app/archive.html). It needs authors to opt in. No such export has arrived yet.
- The free CoinGecko worker creates 12 new charts an hour. A large export would wait on it. Binance's public minute archive can now settle clear spot-price claims without one (see [COVERAGE.md](COVERAGE.md)), but no published post has used it yet. Its ±2% allowance for the gap between USDT and USD prices is an assumption, not a measured bound.
- Paid X search would remove the supply limit but breaks the no-paid-spend rule, so it is not used.

## Next steps

1. Have a person audit the 142 posts published on December 18, and correct or withdraw any that fail.
2. Find authors willing to scan their own archives.
3. Check the first Binance readings by hand before publishing them.
4. Keep the hourly intake running and record each run in the weekly scorecard.
