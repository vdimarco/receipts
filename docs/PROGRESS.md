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

**These posts are AI-reviewed. No person checked each one.** An AI assistant made the first decisions at the operator's request. On December 18 a [blind panel of three Claude models](GROWTH.md#multi-model-qa) then checked all 142 published posts. It cleared 136. One model of three objected to each of the other six, which stay published and are listed below. An earlier version of this page wrongly said a person decided every post.

Posts were held for unchecked figures (liquidation totals, percentage moves, candle counts), approximate wording ("around", "near") and same-day duplicates. Two posts with missing market evidence were left out after staging refused the batch that contained them.

## Where new posts come from

No contributor has sent an archive export yet. Accepted links per intake run through 12:02 UTC on December 18, in order: 39, 19, 13, 3, 4, 0, 12, then 0 in each of the last six runs. The free sources in use are exhausted at this rate.

Two sources were tested and dropped. Public Telegram channels of the ranked publishers (WatcherGuru, Bitcoin Magazine, Coin Bureau, Cointelegraph, Whale Alert) repost headlines as Telegram messages without linking the X post, so they yield nothing to check. Widening the claim parser would recover about 6 of the 63 queued posts that never scored. About 30 of those no longer load, and about 20 mix the price with figures review would hold anyway.

## Load

`bun run bench:growth 116700` drains 116,700 synthetic links (plus 5,835 duplicates) in 1,945 capped hourly passes. That is about 81 days at full worker capacity, using 36 shared market requests and 5,799 persisted chart hits, with every link exported for review. It runs on a synthetic clock with mock providers and never changes public scores.

## Review capacity

A person does not review every post. At an assumed 45 seconds each, that would take about 1,444 hours at the goal. Each batch instead goes through a written rule, the model panel, and staging, which replays the market evidence.

We tested the panel on the 19 posts with a checkable claim that earlier review had held. Sixteen had a problem in the text, such as a liquidation total or "near $82k", and the panel held all 16. It passed the other three, which were held for a same-day duplicate or missing market evidence. Staging covers those. The test is small, and one AI assistant wrote both the original decisions and the panel's instructions.

Six published posts drew one objection in the final run:

| Post | Objection |
|---|---|
| [cryptorover](https://x.com/cryptorover/status/2009648373993976290) | approximate |
| [WatcherGuru](https://x.com/WatcherGuru/status/2034284599434441212) | unclear |
| [artemis](https://x.com/artemis/status/2128927053361696842) | extra figure |
| [DylanTeil](https://x.com/DylanTeil/status/2125556284049227898) | unclear |
| [DylanTeil](https://x.com/DylanTeil/status/2132605694788698587) | unclear |
| [XRPee3](https://x.com/XRPee3/status/2048488028205646226) | unclear |

Objections vary between runs. Two of the three models objected to [JoelBomgar](https://x.com/JoelBomgar/status/2039805802009993603), "Bitcoin update at $66,000", in the first run and none did in the last.

## Nearest ranks

Ten accounts have 5 to 9 checked posts. carlmoon, MasterCryptoHq and CryptoSavingExp each need two more distinct checked posts to rank. The [coverage page](https://receipts-blush.vercel.app/grow.html) lists them. The 100-rank milestone needs about 367 more checked posts from existing authors.

## Limitations

- Supply is the constraint. Review, staging, publication and deployment now take minutes per batch, while the free link sources produce a few posts an hour at most.
- The largest free source is contributor X archives, scanned on the author's own device through the [archive page](https://receipts-blush.vercel.app/archive.html). It needs authors to opt in. No such export has arrived yet.
- The free CoinGecko worker creates 12 new charts an hour. A large export would wait on it. Binance's public minute archive can now settle clear spot-price claims without one (see [COVERAGE.md](COVERAGE.md)), but no published post has used it yet. Its ±2% allowance for the gap between USDT and USD prices is an assumption, not a measured bound.
- Paid X search would remove the supply limit but breaks the no-paid-spend rule, so it is not used.

## Next steps

1. Add a second model vendor to the QA panel. Staging already requires the panel report.
2. Find authors willing to scan their own archives.
3. Check the first Binance readings by hand before publishing them.
4. Keep the hourly intake running and record each run in the weekly scorecard.
