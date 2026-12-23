# What qualifies for a rank

A rank requires ten distinct posts with market comparisons in the same sample. The [current totals](https://receipts-blush.vercel.app/grow.html) exclude the 2022 price feeds. The score is the [90% Wilson lower bound](../README.md#account-scores) on clean posts. Ties share a rank. The site computes no combined rank, and the historical feed accounts do not join the active watchlist.

The [growth page](https://receipts-blush.vercel.app/grow.html) counts ten distinct originals per account after removing AI-only community batches. The public leaderboard keeps its historical checked IDs for reproducibility. The [retained edit histories](../examples/edit-histories.json) cover 783 pilot and expansion IDs. The list contains only the 18 known multi-version chains. We group each chain once, count a miss in any checked version and keep every missed figure in the ledger. All known versions are reserved against new submissions, including versions missing from the public rows. [See the audit and limits](PROGRESS.md#december-20-verification).

## Baseline on December 16, 2026

| Sample | Accounts listed | Posts collected | Checked posts | Ranked | Reference |
| --- | ---: | ---: | ---: | ---: | --- |
| [December 2026](https://receipts-blush.vercel.app/leaderboard.html?record=ranked) | 538 | 1,944 | 1,167 | 44 | CoinGecko |
| [January 1–7, 2022](https://receipts-blush.vercel.app/leaderboard.html?sample=feeds) | 64 | 885 | 885 | 64 | Coinbase Exchange BTC-USD |

No status ID or case-insensitive handle occurs in both sets. This does not identify independent owners. Five December accounts depend on archive records with screen names alone to reach ten. Excluding all such posts leaves 39 December accounts and all 64 historical publishers eligible, or **103** across the samples. No audience or active-account claim is implied by the combined total.

## December 16 update

The [December 15 pilot](PILOT.md) and submitted video cover the original 41 ranks. The [additional batch](../examples/financial-counts.json) adds 26 original posts and 30 BTC and ETH comparisons from [Stephan Akkerman's financial-tweets archive](https://huggingface.co/datasets/StephanAkkerman/financial-tweets). The earlier 65-post supplement's input also matches his [crypto subset](https://huggingface.co/datasets/StephanAkkerman/financial-tweets-crypto) byte for byte. The source SHA-256 digests and CoinGecko chart references are in the batch files. Only the stored screen name identifies the author on those 91 posts. Status ID timestamps agree with the source times to within one second. Handle ownership can change.

Review covered spot prices and explicit changes. It excluded quotes, repeat IDs, targets and trading calls. We kept at most one additional report per author per UTC date in this batch. The checks used existing archived CoinGecko charts, with each observation at or before the post. Of the 30 new comparisons, three fell outside tolerance. Four passed only within the directional margin. These readings cannot establish the precise time of a crossing.

The [posts](../site/posts.csv) and [figures](../site/figures.csv) downloads now include the update. The 1,415 itemized comparisons on 1,148 posts plus 54 figures from linked receipts and counts-only records yield 1,469 comparisons. The sample favors price reporting. The 27 accounts in the 100K+ ranked view have dated audience observations from December 15.

## Historical price feeds

The [Kaggle archive by kodamacodes](https://www.kaggle.com/datasets/kodamacodes/2022-january-bitcoin-tweets) supplies historical public tweets. We used the first JSON file from version 1. Its checksum and market sources are in [feeds-2022.json](../examples/feeds-2022.json). The date range covers January 1 through 7 UTC. Many feeds are automated and may use common data sources. Some posts may be unavailable on X today. No evidence establishes present-day activity, ownership or audience.

1. Select original, public, complete BTC/USD spot reports with an exact status ID, screen name, numeric author ID and matching publication time. Exclude quotes, replies, retweets, promotions, solicitations, trading calls and other trading pairs.
2. Review recurring formats before comparison. Normalize regional decimal separators and thousands notation. In tables, check only the BTC/USD quote. An exchange-specific quote must identify Coinbase. Retain one representative of an identified family of nearly identical templates.
3. For each author take the earliest eligible distinct price in each UTC half-day. Require at least ten observations. The final 64 accounts have 11–14 checks each across six or seven days. All 885 status IDs and text digests were unique, and all 64 numeric identities were consistent within the sample window. We kept raw texts and numeric author IDs out of the published files.
4. Compare against the previous completed [Coinbase Exchange minute candle](https://docs.cdp.coinbase.com/api-reference/exchange-api/rest-api/products/get-product-candles). Each source array starts with the candle's start time in seconds. Its fifth value is the close. For example, a 15:03:20 post uses the candle starting at 15:02:00 and closing at 15:03:00 UTC. The CSV records the closing boundary. All 35 source windows were fetched without credentials.
5. Apply the standard 5% price tolerance in the Receipts verifier. Keep every verdict. Of 885 claims, 884 passed. The wide tolerance and regular automated reporting produce many ties. The displayed median gap is the median absolute percentage difference from the Coinbase close. It is descriptive and cannot change rank. The difference can reflect timing, venue or rounding.

Download [feed posts](../site/feeds-posts.csv) and [feed figures](../site/feeds-figures.csv). Each figure links to its exact market window. Run `bun run build:leaderboard` and `bun test test/pilot.test.ts test/public-csv.test.ts test/feed-archive.test.ts` to recompute scores and verify the saved inputs offline. This reproduces the arithmetic. It does not fetch or reauthenticate historical posts.

## Binance minute archive

Community review can also read a price from [Binance's public spot kline archive](https://data.binance.vision/?prefix=data/spot/daily/klines/). It is free, needs no key, and Binance publishes a SHA-256 `CHECKSUM` beside every daily ZIP. Binance quotes USDT, not USD, so an archive reading counts only under this rule. Anything outside the rule falls back to the CoinGecko chart.

1. The claim is a plain spot price (`eq`, `gte` or `lte`, no window) for BTC, ETH, SOL, XRP, BNB, DOGE, SUI, LINK or AVAX against its USDT pair. Market cap, volume and moves are never read from the archive. HYPE is excluded because Binance listed it late in 2026 and the archive cannot show the ticker names the same asset.
2. The observation is the close of the last completed minute at or before the post, at most five minutes old. A 15:03:20 post uses the minute closing at 15:03:00 UTC. The day file that holds a minute is the UTC date of its open, so the minute closing at 00:00 belongs to the previous day.
3. USDC/USDT closed within 0.5% of 1 in that same minute. The USDC/USDT file is pinned as `basis`. Without a near-peg reading the claim falls back.
4. The verdict must be the same for every USD price within 2% of the USDT close, using the standard verifier tolerances. A close at 50,000 USDT settles a claim of 50,100 (held) or 56,000 (missed). It leaves 52,400 to CoinGecko, because a 2% basis gap could change that verdict. A miss also needs both ends of the band on the same side of the claimed value, and a price five times away from the claim is never settled.

Each archive figure is pinned by the daily ZIP URL, its SHA-256 (equal to the published checksum), the fetch time and the minute used. The public build checks that the URLs name the right pair and day for that minute, that the minute fits the post, that the basis was near the peg and that the stated verdict follows from the rule. Anyone can download both ZIPs, check them against the published checksums and the pins, and repeat the reading. `reverifyBinanceCheck` in `src/binance-review.ts` does that from the bytes. A batch that uses the archive says so in its provenance: "Opt-in public links, reviewed against CoinGecko and the Binance minute archive".

## How new links reach review

In Radar discovery, a new author counts once. With **Include watchlist posts** enabled, links from known accounts below ten eligible originals stay on the device. Radar, Grow, the queue and the archive reader measure progress after grouping edits and excluding AI-only additions. The full ledger still reserves all published IDs and checked dates. Select **Contribute** on a post and confirm **Send link for review** to submit the public URL. The site accepts post URLs only. Ordinary checks and browsing history stay out of this inbox.

The [hourly review process](LIVE_STREAM.md#review-contributed-links) checks each contribution separately from the public scores. Before a batch is included, code checks the author, timing, figures and market evidence, and a panel of AI models reads each post blind. One objection holds the post. A person must check the final sample and approve each new batch. The five December 18 batches predate this requirement and received AI review only. See [human batch approval](GROWTH.md#human-batch-approval) and [measured progress](PROGRESS.md). Missing context, promotional hypotheticals, conflicting authors, duplicate reports and forecasts cannot earn a rank.
