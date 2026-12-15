# Receipts engineering review and scaling plan

This engineering review records decisions at the commit below. See the [current results](../README.md#what-the-leaderboard-measures) and [evidence](PILOT.md#downloadable-evidence) for the published snapshot.

15 December 2026 · baseline [70bdc64](https://github.com/vdimarco/receipts/commit/70bdc64417917a0008c411480515a3fbc029bd27)

**Release decision.** The revised extension is suitable for a local trial. Keep public reputation rankings off until a consistent sample, verified post attribution, correction workflow and production data pipeline exist. The most useful feature today is opening an individual claim and inspecting the evidence.

## Why the old leaderboard misled readers

One briefing with 22 matching numbers scored 89% and led the original four-account example. It supplied one observation of a poster’s behavior. A separate account with five matches and six stale misses displayed 63% accuracy because the denominator was discounted. Five of eleven is 45%. Notes about unrelated topics could also reduce rank, depending on which browser saw them.

In the [larger archived sample](../examples/kol-grades.md), 614 posts yielded 328 detected claims from 37 accounts. Only 19 claims (5.8%) could be checked across **17 posts, 12 accounts and at most three posts per account**. The two known false matches make even that coverage optimistic. There is no defensible winner here.

### Decision for this version

- Show raw counts immediately. A checked post has at least one settled number. A clean post has no contradicted numbers. Stale figures are still misses, marked separately. Unknowns and opinions contribute nothing to either count.
- Require ten distinct checked posts per account. This is a provisional product threshold, chosen to exclude one-off briefings. It needs calibration. Keep progress distinct from quality.
- Order eligible accounts by the lower endpoint of the two-sided 90% Wilson interval on clean posts, expressed on a 100-point scale. The code uses z = 1.645. Round before assigning rank. Ties share a place. Feedback concerns the checker and cannot change the score.
- Keep the sorted view local to its selected source. A batch report uses only successful observations from that batch. A Solana view is a partial sample of published counts. Local and Solana coverage differ.

| Example | Numbers held | Clean posts | Score |
|---|---:|---:|---:|
| One dense briefing | 22/22 | 1/1 | Unranked |
| Ten independent posts with one number each | 10/10 | 10/10 | 78.7 |
| Fifty independent posts with one number each | 50/50 | 50/50 | 94.9 |
| Nine clean posts plus one containing nine correct claims and one miss | 18/19 | 9/10 | 65.2 |

A clean-post rule makes longer posts more likely to miss. Wilson scores also depend on sample size and assume independent observations when interpreted statistically. Posts copying the same feed are correlated. A selectable browsing history is a biased sample. Treat this as an ordering heuristic. It does not measure truthfulness, future returns, or predictive skill.

**Before publishing a comparison**, sample a fixed period such as 90 days through a consistent intake process. Track author ID, status ID, post revision and rule version. Show coverage, dates and excluded counts next to the score. Compare results by posting frequency and claims per post, then run a sensitivity check against the average per-post fraction of held claims. Require independent review of contested misses and publish corrections with an effective date. Keep an account provisional if the result depends on a few closely related posts.

## Findings and disposition

| Priority | Finding | Disposition in this branch |
|---|---|---|
| Release blocker for hosting | Every save serializes a global JSON file. Two writers can replace each other’s work. | Local writes now share a short batch and return after persistence. Failed batches roll back, malformed stores fail visibly. **Still one writer per file.** |
| Release blocker for public ranking | Browsers can supply text and a handle. Handles change. Memos alone do not verify a post, signer or complete history. | Scope and partial reads are explicit. Establish authoritative identity, revision and evidence before any shared ranking. |
| High | Reused text could inherit another post’s verdict or receipt. Duplicate inputs skewed batch processing. | Cache by identity, publication time and text. Coalesce concurrent duplicates. Recycled feed rows are redrawn. Batch input deduplicates on status ID. |
| High | Historical gaps, guessed timeframes, stale attribution and ambiguous asset matches could distort scores. | Missing history and unclear windows remain unknown. Count stale matches individually. Added regressions for stock symbols, year-long moves, conflicting ticker matches, holder groups, unsupported volume windows and malformed data. |
| High | Transient provider trouble could overwrite stronger evidence. Receipt submission was easy to confuse with confirmation. | Preserve earlier local counts on failed, less complete refreshes. Avoid caching failed reads or submitting incomplete replacement memos. Check the RPC response against the transaction signature. Use submission language. |
| High | An account lookup sorted the whole board. The result cache grew indefinitely, and each reader rebuilt the chain view. | Incremental account index, bounded cache of 256 checks for at most ten minutes, eight distinct concurrent checks, 45-second provider budget, paged board and 60-second chain snapshot. |
| High | X search could request ten posts, keep three and count only three against the budget. Interrupted imports could lose completed pages. | Reserve full pages, count returned resources, retain prior pages, stop stalled cursors and warn when resuming a partial account. The estimate cannot settle the actual bill. |
| Medium | Mobile tables overflowed, tiny samples looked definitive, and hover was required to see details. | Responsive records, keyboard tooltips, inline eligibility, ten recent checked links per account, search, pagination, offline and empty states. Site explains the archived errors. Added WebM playback for Chromium without H.264. |
| Medium | The setup and demo could imply that each number is verifiable or that Solana is mandatory. | Setup, site and reports explain the limits. The walkthrough reflects the current rules. The [original demo](https://github.com/vdimarco/receipts/blob/70bdc64/site/media/receipts-demo.mp4) and saved JSON remain historical artifacts. |

### Open correctness and operational risks

1. **Time.** Checks during the first hour still use a current quote. Subsequent checks can switch to a historical observation. CoinGecko historical ranges can be hourly, so “at posting” is approximate. Store the actual observation timestamp and sample age for each metric before cross-user scoring. Treat fresh quotes as provisional until re-evaluated. See [CoinGecko chart granularity](https://docs.coingecko.com/reference/coins-id-market-chart-range).
2. **Coverage.** Patterns miss unusual wording. Embedded quotes, truncated posts and changed X markup can hide the relevant number or author. The extension skips text over 2,000 characters. The CLI and importer currently use the first 2,000 characters. Only the first ten relevant tokens are looked up. The two archived false matches remain in the original counts. Existing local stores need fresh checks to benefit from parser changes.
3. **Local data.** Scores have no automatic expiry. The live server writes result and provider ledgers under `out/`. Batch mode retains counts without full ledgers. Plan retention, deletion, export and backup before expanding collection. Do not point the server at the archived JSON. Keep the local API on loopback.
4. **Receipts.** The reader scans a single page per wallet. Network errors, unpublished checks and newer unrelated transactions change coverage. A [transaction submission](https://solana.com/docs/rpc/http/sendtransaction) can still fail to finalize. A confirmed hash proves agreement with the saved bytes. The [address history endpoint](https://solana.com/docs/rpc/http/getsignaturesforaddress) alone cannot establish who authored the verdict. Reader votes and observed notes are local signals.
5. **Scope.** This review covered product behavior, data quality, code, local persistence, rendering, accessibility smoke checks, performance and operational readiness. No paid X import, live provider regrade, wallet submission, production load test, penetration test, compliance determination or deployment was performed.

### Local API contract

`GET /leaderboard?source=local&q=defi&offset=0&limit=10` returns global ranks and an unfiltered summary, plus the total matching the case-insensitive handle search. Consumers that used to expect every account in one response must page through results. The default limit is 50 and the maximum is 100. Refreshing a changing board can move an item between pages. The extension requests ten rows at a time.

| Query field | Accepted values |
|---|---|
| `days` on both routes | `0` (all time), `7`, `30`, `90` days through the current time, by publication date |
| `status` on leaderboard | `all`, `ranked`, `qualifying` (1–9 checked posts), `unchecked` (zero checked), `misses` (at least one miss) |
| `sort` on leaderboard | `rank`, `checked`, `accuracy`, `misses`, `handle` |
| `postFilter` with account history | `checked`, `misses`, `all` |

A period recalculates eligibility and ranks for that period. Undated posts count only for all time. The Solana reader derives publication dates from supported X status IDs. Search, sort and status filters preserve the ranks, summary and category counts for the selected period. The misses filter overlaps the eligibility categories. The API caches only the supported periods and sort orders. The initial calculation for a limited period scans the store, and search and status filters scan the matching period’s accounts.

`GET /account?handle=DefiIgnas&posts=1` adds ten recently checked posts by default and returns `recentTotal`. Both routes support `offset` and a `limit` of 1–100. Individual lookups omit the global ordinal. Both routes support `source=chain`. Check the wallet errors and partial flag on the board before interpreting results. A failed partial refresh can return `previousKept` from `POST /check`.

## Reproducible evidence

Bun 1.4.5 on Linux x86-64, Intel Core i9-14900K. These are illustrative local runs. See [test setup](../AGENTS.md).

| Workload | Observed result |
|---|---|
| Automated checks | 63 tests passed before edits. 115 tests and 529 assertions passed after the leaderboard expansion, with strict TypeScript checks and deterministic regeneration of both reports and the site data. |
| Accessibility | axe-core identified missing popup landmarks and heading, an empty table header and mismatched accessible names for evidence links. After fixes, no violations were reported on the tested site, popup and records states. Manual assistive technology testing is still needed. |
| Offline replay of the 614 archived texts | Both parsers selected 177 posts. Detected claims changed from 328 to 326. Initial token resolution fell from 226 calls on 154 posts to 29 calls on 27 posts, down 87%. |
| 100,000 synthetic posts / 10,000 accounts | Cold index 16.93 ms, complete board 3.19 ms, JSON serialization 33.13 ms for 32.87 MiB |
| 1,000,000 synthetic posts / 100,000 accounts | Two runs. Cold index 177–184 ms, complete board 26–28 ms, JSON serialization **308–358 ms for 331.56 MiB**, process RSS about 1.51 GiB after serialization |
| Loopback HTTP, 100,000 synthetic posts | Two runs. Startup 54–57 ms, first page 19–27 ms. Warm p95 for ten rows 0.041–0.083 ms, one account 0.021–0.023 ms, substring search 0.356–0.474 ms. |
| Browser | Unpacked extension in Chromium, simulated X layouts and provider responses, desktop and mobile. Initial site review at 320, 390, 768, 960, 1280 and 1440 pixels, navigation and original 134-second playback with a seek to 45 seconds in two Chromium builds. |

### Landing page follow-up

The original video displayed obsolete rankings, and the primary action skipped the demo. The new one-minute walkthrough uses saved examples and shows why nobody ranked. Selecting either highlighted market cap reveals the difference from the claim and the tolerance. Both comparisons use the 09:00 UTC observations available before the 09:21 post. The archive keeps its original counts and labels two known false matches. Offline replay and live Chrome setup have separate commands.

Playwright checked the local site in two Chromium builds across 29 viewport widths from 320 to 1920 pixels. After fixing a narrow navigation wrap and sideways scrolling, the layout checks passed. Axe reported no violations on the desktop page or the mobile page with details open after inline links gained underlines. Both MP4 and WebM played and sought to 8, 45 and 59 seconds. The offline browser test also checks the example verdicts, playback, account search, paging and setup modes. These checks do not cover physical devices or assistive technology.

### December 15 pilot

The [pilot audit](PILOT.md) covers both additional batches, review decisions and limitations of the historical observations. The combined board has 36 ranked accounts and preserves the ten-post threshold. On December 15, 26 ranked accounts had at least 100,000 followers each. The compact mobile view keeps rank, score and clean-post counts visible. Expanding a row restores the other metrics and the underlying post links.

### Expanded leaderboard before the pilot

The static directory contains the 115 watchlist handles and four additional examples. Of 119 accounts, 60 have no sampled posts, 45 have posts but no counted verdict, and 14 have checked numbers. All 618 post IDs are distinct. The expanded counts subtract two documented false positives from the original 19 numbers and add 37 numbers from four receipts. This gives 46 matches and eight misses across 19 posts. It is a historical summary with two corrections, not a fresh market-data run.

The two Chromium builds showed no overflow across 20 leaderboard widths from 320 to 1920 pixels. Automated accessibility scans reported no violations on the desktop table, the narrow expanded history and the comparison dialog. The integration test exercises cross-search comparison, CSV totals, post paging, no-data states and ranking eligibility. A synthetic local export separately confirmed ties and search without renumbering.

### Benchmark scope

The [hackathon demo](../DEMO.md) independently replays one saved receipt against recorded CoinGecko responses. Its searchable study works offline, with all eight pages checked at 320 pixels.

The 614-post replay uses empty token search responses to isolate initial lookups. It excludes downstream market calls, retries, provider latency and actual verdict quality. The scoring script uses ten posts per account with two numbers each, no votes and no disk writes. The HTTP script uses separate disposable fixtures and 20 warm-ups then 200 serial requests per route in one process. Cached reads omit provider cost and contention. Neither benchmark measures users.

```sh
bun run scripts/bench-scores.ts 100000
bun run scripts/bench-scores.ts 1000000
bun run scripts/bench-api.ts
```

## A service for a million daily readers

**Check each distinct post once per revision and rule version. Serve that result to every reader.** Keep the extension useful while background work proceeds. Separate the private local history from any shared, independently sourced record.

### Size the workload first

The following numbers are planning assumptions. Replace them with observed distributions from a small, opt-in pilot.

| Assumption | Consequence |
|---|---|
| 1 million daily active readers × 20 candidate posts per day | 20 million lookups/day, about 231 per second on average and 2,315 per second at 10× peak |
| 95% served from existing post results | 1 million misses/day, up to 116 per second at peak before concurrent deduplication |
| 3 upstream requests per remaining miss | 3 million requests/day, about 347 per second at peak before shared asset caching. This assumption is deliberately simple. |
| 5 KiB per newly stored result | About 4.8 GiB/day or 143 GiB per 30 days before indexes, replicas and ledgers. Measure ledger sizes separately. |

Cost can dominate compute. At [X’s published pricing](https://docs.x.com/x-api/getting-started/pricing), 3 million billable post reads would cost $15,000 and reach the listed pay-per-use monthly cap. Even one X fetch per cache miss in this scenario would require 30 million reads in 30 days. Decide on a bounded, licensed intake cohort or negotiate capacity before attempting that model. Verify provider pricing, retention and redistribution terms for the actual service. Do not assume one billable API request per reader is viable.

### Implementation order

1. **Measure and limit collection.** Instrument requests, unique statuses, cache hits, posts with any settled claim, upstream calls, 429s, queue age, time to verdict and cost per settled post. Measure the distribution by asset and post age without collecting private browsing histories. Keep public records separate from user-submitted checks.
2. **Build the read path.** Batch visible IDs in the extension. Read versioned results through a CDN or shared cache in front of stateless API instances. Include post revision, checker version and market observation policy in the key. Return available results first. A miss can return a pending status and a retry interval. Revalidate fresh posts at the one-hour boundary. Avoid rechecking at every scroll or vote.
3. **Queue unique work.** Insert jobs with a unique key on canonical status ID, revision and policy. Coalesce concurrent misses. Run deterministic parsing before fetching market data. Batch token IDs and reuse timestamped asset snapshots across different posts. Budget by provider and plan, cap concurrency, back off with jitter, and preserve a last good result when fresh evidence is unavailable.
4. **Replace JSON in the hosted path.** Use PostgreSQL for canonical author IDs, post revisions, immutable verdicts, receipt status and feedback. Enforce one active verdict per post and scoring policy. On replacement, subtract the previous contribution and add the new one in a transaction. Keep raw provider responses in lifecycle-managed object storage if permitted. Use stable cursor pagination on a published leaderboard snapshot. Index recent evidence by author and checked time. The local file implementation remains independent.
5. **Rebuild asynchronously.** Materialize scores for affected authors, periodically publish a consistent ranked snapshot and reconcile aggregates from immutable evidence. Process votes separately. If using Solana, queue submissions, persist signature and finalization status, paginate by wallet with checkpoints and verify the expected signer before including a record. Never scan wallets on a reader request in the hosted version.
6. **Prove readiness.** Start with internal traffic and a small opt-in cohort. Replay a representative day against isolated infrastructure with simulated provider quotas and failures. Test a popular post requested simultaneously, duplicate delivery, worker restart, stale quotes, provider outage, record correction and a database restore. Increase traffic only when cost, quality and recovery targets hold.

Suggested first gates for that model are p95 cached reads under 200 ms at 2,315 lookups/s, p99 under 500 ms, less than 0.1% server errors, no double-counted post after replay, and no loss of the last valid record during provider failure. Run a 30-minute peak test and a 24-hour soak, with provider traffic simulated. Set a cost ceiling and a precision target with manually reviewed labels before any public ranking rollout. These are proposed targets. They have not been measured in production.
