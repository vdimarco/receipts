# Measured progress

This page records what the growth pipeline has produced, measured against the December 16, 2026 production sample. Only reviewed, published posts in the current series count. Simulations, queued suggestions and historical feeds do not.

## Where the count stands

| | Dec 16 baseline | Dec 18 | Goal |
|---|---:|---:|---:|
| Checked status IDs in the public ledger | 1,167 | 1,309 | 116,700 |
| Ranked accounts (ten or more checked posts) | 44 | 45 | 100, then 1,000, then 4,400 |
| Tracked accounts | | 582 | |
| Added paid API spend | | none | none |

The December 16 baseline and the target are fixed. The table preserves each dated release. For progress, we group known edits of the same original and exclude community batches without human approval. **1,166 originals and 44 ranked accounts count toward the goal.** That leaves 115,534 originals. No new human-approved checks have been published yet.

## December 20 verification

| Counting rule | Checked | Ranks | Ranks without saved handles |
|---|---:|---:|---:|
| Public IDs | 1,309 | 45 | 40 |
| Public originals after grouping known edits | 1,308 | 45 | 40 |
| Originals excluding AI-only additions | 1,166 | 44 | 39 |

The ledger records 2,086 scanned IDs, 214 checked IDs with at least one miss and 232 misses across 1,616 comparisons. Of the 777 unchecked IDs, 769 still had no eligible claim. The remaining eight were six repeated headlines, a notification and a superseded edit. The offline replay yielded no new checks.

The saved X search results for the pilot and expansion covered 783 IDs and contained [18 edit histories](../examples/edit-histories.json). In one case, two checked IDs belonged to the same original. One version met only the tolerance margin and the other missed. We count that original once with a miss. The published rows and comparisons remain inspectable. Five originals were checked only in earlier versions, including that pair. The readings apply to the checked versions. We cannot infer the content of later edits or rule out unknown edits elsewhere.

All 142 December 18 additions came from AI-only review. They cover 67 authors and 147 figures, including 26 outside tolerance. They added one public rank. A private replay reproduced 136 figures from the original responses and 11 from separate charts. It did not establish original context or human approval. After removal and edit grouping, the 1,166 originals include 189 with a miss and 206 missed figures. A rank still requires ten distinct checks.

Four intake runs processed 18 more public links, including ten from publisher articles linking back to the source. Twelve posts across nine authors produced 13 provisional comparisons against matching original market digests, including four misses. Six links were unscored. No new rank or publication resulted. The hourly logs also show gaps of about 32.5 and 9 hours between local runs. A later hosted check cannot prove continuous local coverage.

A second check recovered two previously unscored reports after a narrow parser correction for reaction emojis. Both readings reused archived charts. Replaying all 777 unchecked public IDs produced identical classifications to the previous screen. Seven additional publisher referrals produced four provisional checks, two unscored entries and one awaiting retry at the time of the pass. All six new comparisons reproduced from the original responses. Four were threshold claims within the margin with no confirmed crossing. All 18 proposals from these two December 20 rounds need a person to check them. This is a pipeline count, with zero additional approvals.

The subsequent December 20 review found one further provisional report from a retained archive and confirmed its wording against the original public excerpt. It was within tolerance without confirming the reported crossing. The 19 proposals now cover 12 authors and 20 comparisons, including four outside tolerance. They are available for independent review by author. None are published or counted. Two other leads were held for possible duplicate reporting and unsupported ranking figures.

A read-only export of the local inbox found 39 provisional rows at this observation. One already occupied a published author-day. Of the 38 exported, 36 replayed and two lacked a market response. These totals include the 19 proposals and earlier holds. The hosted queue had no submissions awaiting review. No new paid API spend.

### Broader archive check

A follow-up screen of a retained [Pegos archive](https://huggingface.co/datasets/Caner7/pegos-twitter-stream) covered 91,665 rows and 85,701 unique status IDs. After filtering conflicts, dates, repeated text and previously considered links, 38,068 numeric posts remained for the claim parser. A text-only replay reduced tentative matches from 290 to 270. The 20 removed cases referred to futures gaps, dollar changes and potential prices. This is a check of one selected archive. No new posts enter the public count through this replay.

The separate manual screen selected 12 public links before market comparison. Two did not score. Ten readings reproduced, including three outside tolerance. A local model approved a negative control on both attempts, so the entire group stayed pending. An overlapping author also has three earlier reports on hold. Across these four December 20 review sets, **16 posts from 11 accounts** remain available for independent human review. They contain 17 comparisons, three outside tolerance. None has human approval.

With prior intake files supplied, the offline shortlist returned two leads instead of five. Both had already been set aside in earlier research. Including those earlier referral lists left zero. Further growth needs new original sources, especially separate dates from authors near ten, and independent review. Rerunning the same archive will not close the gap.

### Contribution replay

With submissions disabled, the web preview replayed 281 links already in the desktop inbox against the December 20 public snapshot. It removed 142 IDs already recorded and one other link on an occupied author-day. The remaining 138 included all 16 reports available for review at that point. This measures repeat submissions against today's ledger. It cannot predict yield from new sources or the cost of checking them for the first time. The replay made no submissions and added no checks.

The account form matched all 13 date windows for each of the six priority accounts and one 15-character handle. The Chrome and web queries now include all ten assets supported by the review worker. No automated search ran. Search coverage and approval rates for new contributors are still unknown.

### Multipart archives and preflight accuracy

The ZIP reader now processes one post file at a time. A 12-part fixture with 73,728 synthetic rows and about 60 MiB of post files returned the same 288 candidate links and identical screening totals as the previous release. Peak process memory fell from 325 MiB to 135 MiB in separate Node 26.13 runs on Linux. This measures one fixture. A large individual part can still strain a phone, and there is no measured increase in contributor volume.

An offline replay compared the old and new claim filters on 38,068 previously screened Pegos excerpts and 640 [TopKOLs](https://topkols.com) records. All 270 previous Pegos matches remained. Four of 49 preliminary TopKOLs matches were held. Two listings named a blockchain and quoted prices for unrelated tokens. One report described an earlier move, and one contained a second price the parser missed. All 32 proposals across six private groups still had parsable claims. The groups include holds. This test checks the effect of a filter change and does not establish the overall false positive rate.

The latest three referrals came from one editorial link and two directory entries. Each had a matching public excerpt and a reproducible market reading. No independent approval or new published check followed from this screen. A person still needs to inspect original context and attached media. Directory attribution goes to [TopKOLs](https://topkols.com).

### December 20 directory rehearsal

The [directory planner](GROWTH.md#directory-searches) screened 767 prospects. One was already in the private queue and one activity date had expired at 21:06 UTC. The remaining 288 priority and 477 exploratory handles filled 58 and 96 groups. The unpacked Chrome ZIP generated 2,002 distinct queries over 13 date ranges, made zero external requests and preserved all 2,000 synthetic saved links. No searches ran and no accounts or checks were credited. Data: [TopKOLs](https://topkols.com). Observation dates and profile links stay with the private rows.

A second offline replay held posts combining a Fear and Greed Index value with a current-price label, plus posts quoting a chart neckline. The stricter screen reduced preliminary matches from 270 to 244 across 38,068 Pegos excerpts and from 45 to 42 across 640 TopKOLs records. All 32 existing proposals retained identical extracted claims. These rules hold mixed posts in full and can miss other feed templates. A human still needs to verify each original in context.

### December 20 market evidence recovery

The next private export had 51 reviewable posts after reserving one published author-day. Two lacked the same December 16 Bitcoin chart. One unauthenticated request to the original CoinGecko range returned the identical response digest. A [separate, later pin](GROWTH.md#recover-a-missing-public-chart) reproduced both hourly values and both verdicts. One was inside the tolerance margin only. The observation did not establish that the price crossed the reported level.

All 55 figures across those 51 posts now replayed, with 46 original pins and nine corroborating pins. This includes earlier holds. Recovering a chart establishes neither the original wording nor authorship. Both accounts started at zero checks. No new published originals, ranks or paid API spending resulted from recovery.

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

A person does not review every post. At an assumed 45 seconds each, that would take about 1,444 hours at the goal. New batches now require the rule, a complete model panel and [human batch approval](GROWTH.md#human-batch-approval) before staging. Staging replays the market evidence. For planning, a 5% sample of 115,533 checks would require about 72 hours at 45 seconds per post. Rounding, new ranks, secondary sources, exceptions and corrections increase the actual time.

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

Seven accounts have five to nine eligible originals. @carlmoon and @MasterCryptoHq each need two more. @CryptoSavingExp and @MacroEdgeRes each need four. The [coverage page](https://receipts-blush.vercel.app/grow.html) lists the gaps. Reaching 50 requires at least 22 more checks on the right accounts. Reaching 100 requires at least 393, or 440 when excluding saved-handle attributions.

## Limitations

- Independent human review and eligible new links both limit growth. Human approval throughput has yet to be measured.
- The largest free source is contributor X archives, scanned on the author's own device through the [archive page](https://receipts-blush.vercel.app/archive.html). It needs authors to opt in. No such export has arrived yet.
- The free CoinGecko worker creates 12 new charts an hour. A large export would wait on it. Binance's public minute archive can now settle clear spot-price claims without one (see [COVERAGE.md](COVERAGE.md)), but no published post has used it yet. Its ±2% allowance for the gap between USDT and USD prices is an assumption, not a measured bound.
- Paid X search would remove the supply limit but breaks the no-paid-spend rule, so it is not used.

## Next steps

1. Add a second model vendor to the QA panel. Staging already requires the panel report.
2. Find authors willing to scan their own archives.
3. Check the first Binance readings by hand before publishing them.
4. Monitor hourly intake gaps and review the daily observations in the weekly scorecard.
