# Measured progress

This page records what the growth pipeline has produced, measured against the December 16, 2026 production sample. Only reviewed, published posts in the current series count. Simulations, queued suggestions and historical feeds do not.

## Where the count stands

| | Dec 16 baseline | Dec 18 | Goal |
|---|---:|---:|---:|
| Distinct checked posts | 1,167 | 1,309 | 116,700 |
| Ranked accounts (ten or more checked posts) | 44 | 45 | 100, then 1,000, then 4,400 |
| Tracked accounts | 538 | 582 | |
| Paid API spend | none | none | none |

The 142 new checked posts are 1.1% of the way from the baseline to the goal. Misses count the same as hits, and the ten-distinct-post floor is unchanged.

## Published community batches

| Batch | Reviewed | Held or excluded | Accounts | Review |
|---|---:|---:|---:|---|
| community-20261218-01 | 49 | 1 | 24 | every post decided by a person |
| community-20261218-02 | 40 | 4 | 25 | every post decided by a person |
| community-20261218-03 | 32 | 9 | 18 | every post decided by a person |
| community-20261218-04 | 36 | 4 | 24 | every post decided by a person |
| community-20261218-05 | 3 | 0 | 2 | every post decided by a person |

Posts were held for unchecked figures (liquidation totals, percentage moves, candle counts), approximate wording ("around", "near") and same-day duplicates. Two posts with missing market evidence stay queued. Staging rejected nothing that review had passed.

## Where new posts come from

Every link came from user-initiated discovery or opt-in submission: the Radar roster, contributor batches and publisher pages saved by the operator. Accepted links per hourly intake run, in order: 39, 19, 13, 3, 4, 12, then 0 in each of the four runs on December 18 from 04:00 to 06:00 UTC. The free sources in use are exhausted at this rate.

Two sources were tested and dropped. Public Telegram channels of the ranked publishers (WatcherGuru, Bitcoin Magazine, Coin Bureau, Cointelegraph, Whale Alert) repost headlines as Telegram messages without linking the X post, so they yield nothing to check. Widening the claim parser would recover about 6 of the 63 queued posts that never scored. About 30 of those no longer load, and about 20 mix the price with figures review would hold anyway.

## Load

`bun run bench:growth 116700` drains 116,700 synthetic links (plus 5,835 duplicates) in 1,945 capped hourly passes. That is about 81 days at full worker capacity, using 36 shared market requests and 5,799 persisted chart hits, with every link exported for review. It runs on a synthetic clock with mock providers and never changes public scores.

## Review capacity

Manual review of every post costs about 45 seconds a post, or about 1,444 reviewer-hours to reach the goal. `review:sampled` (see [GROWTH.md](GROWTH.md#sampled-review)) fills decisions by rule and sends a salted 1-in-20 sample to a person. On the five batches above the rule agreed with manual review on 158 of 160 decided posts. Of the other two, one was a same-day duplicate that staging also refuses, and the other was an unchecked "down 5%" that manual review had let through and the rule held. Run end to end on the 04:00 UTC export, the rule matched all 36 manual decisions.

## Nearest ranks

Ten accounts have 5 to 9 checked posts. carlmoon, MasterCryptoHq and CryptoSavingExp each need two more distinct checked posts to rank. The [coverage page](https://receipts-blush.vercel.app/grow.html) lists them. The 100-rank milestone needs about 367 more checked posts from existing authors.

## Limitations

- Supply is the constraint. Review, staging, publication and deployment now take minutes per batch, while the free link sources produce a few posts an hour at most.
- The largest free source is contributor X archives, scanned on the author's own device through the [archive page](https://receipts-blush.vercel.app/archive.html). It needs authors to opt in. No such export has arrived yet.
- The free CoinGecko worker creates 12 new charts an hour. A large export would wait on it. Binance's public kline archive can be read and checksum-verified (`src/binance-archive.ts`), but it is not yet an evidence source.
- Paid X search would remove the supply limit but breaks the no-paid-spend rule, so it is not used.

## Next steps

1. Invite ranked and near-threshold authors to scan their own archives.
2. Use Binance's archive as evidence so a large export is not held to 12 charts an hour.
3. Switch review to sampled review once supply exceeds what a person can review by hand.
4. Keep the hourly intake running and record each run in the weekly scorecard.
