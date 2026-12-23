# Growing the current Receipts leaderboard

[Coverage](https://receipts-blush.vercel.app/grow.html) · [Contribute links](https://receipts-blush.vercel.app/live.html#batch) · [Current ranks](https://receipts-blush.vercel.app/leaderboard.html?record=ranked) · [Evidence rules](COVERAGE.md)

## What counts

Our target is **116,700 distinct checked posts** in the current series. The December 16, 2026 baseline was 1,167, leaving 115,533. After counting known edits once, the [December 20 audit](PROGRESS.md) leaves 115,534. The companion target is 4,400 accounts with at least ten distinct checked posts each. The series is a cumulative sample. The weekly scorecard tracks newly published checks and reports a second count excluding community batches without human approval. There is no reliable baseline for daily output yet.

Each checked status ID needs attributed authorship and one or more eligible comparisons. For growth, all captured versions of a known original share one count, with a miss if any checked version missed. A miss counts as a check. Repeated figures in the same post cannot add extra votes. Existing saved-handle attributions remain explicitly marked. Report the number of ranks excluding those attributions as a sensitivity check. The initial 44 ranks include five that depend on them. New community batches require author and context confirmation. A handle can change ownership. Hold ambiguous identities until resolved.

Keep raw intake, provisional checks, approved evidence and public ranks separate. The 2022 price feed study, simulations, speculative targets, opinion, private browsing and unapproved suggestions never add to these goals. Track forecasts with deadlines in the separate forecast archive. No follower count, like, repost or contributor vote changes a score. Describe the results as sampled reporting accuracy, with supporting evidence, never a recommendation to trade.

## Milestones and operating decisions

| Current-series target | Minimum extra checks at baseline | Excluding saved-handle checks | Minimum new authors beyond 538 tracked |
|---|---:|---:|---:|
| 50 ranks | 22 | 52 | 0 |
| 100 ranks | 393 | 440 | 0 |
| 1,000 ranks | 9,045 | 9,110 | 462 |
| 4,400 ranks | 43,045 | 43,110 | 3,862 |

These are lower bounds assuming the best possible allocation. A post by an already qualified account improves its sample size but cannot close another account's gap. The 116,700-post goal requires deeper histories as well as more authors. Regenerate the figures with `bun run growth` and inspect the latest [coverage data](../site/coverage-data.js).

### First 50

Start with @carlmoon and @MasterCryptoHq at eight, @CryptoSavingExp and @MacroEdgeRes at six, and @CryptoRank_io and @InvestInNews at five. These six require 22 more eligible posts distributed 2, 2, 4, 4, 5, 5. Choose a date window before comparison. Find the earliest eligible original report on each UTC date and retain misses as well as matches. Move to the next candidate when coverage is sparse. Do not fill gaps with guesses.

### 100 ranks

1. Start on the [coverage page](https://receipts-blush.vercel.app/grow.html). Follow near-threshold authors with an explicit X search or in the Chrome watchlist. Contributors can also nominate a new author with a public post. Show the last observation date for audience counts.
2. Start the first collection experiment with 100 distinct links from the priority authors. Measure eligible checks, new authors, duplicates, incomplete sources, reviewer time, approved checks per 100 links and additional ranks. Compare with the next 100 from open discovery using the same sampling rules. Rotation protects discovery when contributions concentrate on one publisher.
3. Use a 10% approval assumption only to size the first campaign. Reaching 393 checks would take about 3,930 on-target links at that yield before oversupply. Re-estimate after each reviewed cohort. If approval falls below 10%, inspect rejected reasons before gathering more. If the backlog exceeds two days of observed review capacity, clear it before expanding intake.
4. Publish links to the evidence in the product. The site and extension both open account records such as [@coinbureau](https://receipts-blush.vercel.app/leaderboard.html?account=coinbureau). Users can copy the URL and inspect misses. Do not automatically post replies, solicit users or upload browsing history.

### Collect for one account

On the [coverage page](https://receipts-blush.vercel.app/grow.html), choose **Add** beside an account or enter a new handle in the search box. Every current account record also has a **Contribute posts** link. The [example for @carlmoon](https://receipts-blush.vercel.app/live.html#batch&account=carlmoon) shows the eligible count and gap to ten, plus the dates already covered. The handle stays in the URL fragment. The web form and Chrome 0.9.0 offer search terms for all ten supported assets. Only clicking the search link opens X. The period selector covers 13 consecutive 28-day intervals ending yesterday in UTC. The oldest day can be partly outside the rolling eligibility window.

Choose the search window before looking up outcomes. Read original posts, then paste their actual timestamp links. The window guides discovery. Pasted links can cover other windows within the same 364-day horizon. The account form limits the preview to the chosen byline and the earliest submitted link per new UTC date across the whole input, before splitting sets of 25. A link alone cannot prove identity or context. If eligibility on one day is uncertain, send the alternatives through the [general form](https://receipts-blush.vercel.app/live.html#batch) together. The reviewer must assess them in chronological order. Never replace an early miss with a later match.

Both forms check the bundled public index for known IDs and checked author-days. A known ID remains reserved under another handle. The private checker stays available for older posts. The site cannot tell which other links are in the private queue. The worker and reviewer still apply their own checks. A preview sends no post links. Each set requires confirmation.

### Help an author supply a deeper sample

Broad discovery often finds one post per author. In the December 17 private replay, 165 of 180 links had provisional readings. Only one of 99 authors could newly qualify if everything passed. None of those readings is approved by this analysis. Measure distinct eligible dates per author and the number reaching ten after review, alongside total volume.

The quickest route is the agent prompt at the top of the [contribution page](https://receipts-blush.vercel.app/archive.html). The contributor's own agent scrolls the Posts and Replies tabs of their profile back 364 days, lists every factual price report, and returns numbered `live.html#batch=` addresses with up to 25 links each. The contributor reviews and sends each batch, waiting a minute between them because all contributors share a limit of 30 links per minute. The agent is told to keep apparent misses, but Receipts cannot verify that it did, so treat these as self-selected samples. The public embed does not show that a post is a reply, so the prompt asks only for replies that make sense alone. The archive route below covers more posts.

1. Invite contributions through the [on-device reader](https://receipts-blush.vercel.app/archive.html) linked from the homepage, coverage page and batch form. An author can [request their own X export](https://help.x.com/en/managing-your-account/how-to-download-your-x-archive). Select the ZIP on the author’s device. The reader looks for `data/tweets.js` and numbered parts, up to 256 MiB per part and 1 GiB of post files in total. It reads the ZIP directory and processes post files one at a time. It does not extract messages, likes or media. Never request an archive upload or login credentials.
2. The reader looks for simple USD spot and market-cap headlines from the last 364 days. It accepts asset hashtags with matching X metadata. It reserves known IDs and previously checked dates, checks conflicts and repeated levels across all parts, then selects the earliest remaining candidate per UTC date before seeing market results. A damaged or unreadable part stops the scan. On devices that cannot open the ZIP, choose an extracted post file instead. If using individual parts, reconcile duplicate levels, IDs and dates across parts before sharing. The count beside the handle comes from the public snapshot.
3. The contributor checks original links and chooses public posts, including apparent misses. They confirm ownership before previewing or saving a URL list. A separate confirmation sends each set of at most 25 links. No automatic upload, approval or scoring occurs during screening. The scanner cannot verify ownership, visibility, completeness or edits. A saved export can include posts that have since been deleted or made private.
4. Apply the same independent source, duplicate, authorship and market checks as for Radar. Hold syndicated posts, automated price feeds, ambiguous identities and missing originals. Record this as a contributor-selected sample when known. Self-selection can bias a record even when every included post is correct. The server receives only links and cannot infer which local file a contributor used.

### 1,000 and beyond

Build a contributor program around independent data publishers, communities and research teams who can supply authorized exports. Offer an evidence page that cites the sampling window and shows whether each post held up. Use the same inclusion rule for each partner. Keep automated price feeds separate. Review account identity across handle changes and record source permissions before a new source enters production.

Proposed experiments for the first four weeks follow. These are targets, not completed outreach.

| Week | Experiment | Continue when |
|---|---|---|
| 1 | Put coverage and batch entry on the homepage and in Chrome. Test the first six gaps. | A contributor can preview, remove and submit without exposing private checks. The reviewer can trace every figure. |
| 2 | Compare opt-in watchlist links with open submissions. | Count approved checks per 100 unique links and minutes per approved check by source. Stop any source with systematic attribution errors. |
| 3 | Offer a manually shareable weekly summary with a link to each underlying account. | Track aggregate referrals and follow-up links only if opt-in measurement is available. No tracking scripts are included here. |
| 4 | Trial one authorized archive export against the existing sample. | Inspect duplicates, conflicting identities, promotional content and time precision. Release only reviewed examples with reproducible evidence. |

**Staffing and cost.** At 45 seconds per approved check, the remaining 115,534 checks alone take about 1,444 reviewer-hours. Exclusions add work. At 500 approved checks a day, plan on at least 6.25 review hours per day and 232 days. At 10% approval that requires 5,000 distinct links per day, above the current worker budget. Do not promise this rate. Measure actual time and separate provider, hosting and reviewer costs. No paid stream or new paid plan is part of this release.

### Capacity and quality controls

The keyless queue can attempt at most 60 posts and 12 new chart requests per rolling hour per inbox. For a single fully utilized worker this is at most 1,440 attempts per day. For the remaining 115,534 checks, the idealized lower bounds are **81 days** at 100% approval, **161 days** at 50% and **803 days** at 10%, rounded up. Throttling, retries, sampling and review extend those times. Improve relevance offline and reduce repeat chart downloads before considering capacity. Do not multiply workers to evade provider limits.

Clear spot-price claims from a finished UTC day can skip the chart budget. The queue first tries [Binance's free minute archive](COVERAGE.md#binance-minute-archive) and spends a CoinGecko chart only when that rule abstains. Archive downloads have their own limit of 120 day files per rolling hour, run at most one every 250 ms and never wait for the budget. Each pair-day is downloaded once and reused, so a batch of posts about BTC on one day costs two files. Posts from the current UTC day, other metrics and near-boundary prices still use charts. Set `RECEIPTS_BINANCE_ARCHIVE=off` to return to the CoinGecko-only path.

Each group of four attempts rotates across authors twice, gives one turn to an unranked account with enough distinct pending dates to reach ten, then takes the oldest remaining link. For a full pass this preserves 15 turns for the oldest links and up to 15 priority turns. Unused priority turns go back to the rotation. Priority uses eligible original counts and distinct, previously unattempted dates outside the published sample. A published date remains reserved even when its post was reviewed only by AI. Such links still get their ordinary review turns. Existing reviews, retries and repeated dates cannot qualify an author for priority. This only affects scheduling. Each post still needs the same verification and human decisions.

The 50,000-link inbox expires entries after 30 days. At full throughput a worker can consider at most 43,200 per 30 days. Review the oldest pending entries well before expiry. The API returns aggregate status only. Stop new imports when backlog threatens retention. Any migration to a shared queue must preserve reservations, unique IDs, quarantine, timestamped source records, TTL and deletion handling. Split public evidence by account and load it on demand before the static data makes mobile navigation slow. Use stable numeric source identities when available, and publish a correction and removal process before onboarding high-volume partners.

### Reuse and check market evidence

An operator with a saved copy of the public CoinGecko ledger can install the matching historical responses once in the same private volume as the inbox. This step is optional. Point the command at the directory containing files such as `BTC-0.json`. It reads local files only. It creates `review-markets.json` with private permissions and refuses to overwrite it.

```sh
bun run review:markets /path/to/public-market-ledger
```

The library accepts only a public USD chart whose URL, request time and response SHA-256 match a published [expansion source](../examples/expansion-counts.json). The response must reproduce the original digest after JSON parsing. A different serialization can fail this check even with equal values. Each use respects the post time, historical lookback, asset, source URL and original fetch time. An unavailable observation falls back to the normal bounded chart path. Public post checks, identity checks and review still apply.

The queue keeps at most 128 reusable closed charts. It retains up to 32 additional public market responses for reproducing recent checks, limited to 256 KiB each and 30 days. Those incomplete windows are never reused for subsequent comparisons. Neither store contains post text. The separately installed, pinned library can be removed when it is no longer needed.

Binance day files live in `binance-archive/` beside the inbox: the ZIP, Binance's `CHECKSUM` text as published and the download time, written with private permissions. Every load checks the ZIP against the checksum again. A file that fails is deleted and downloaded again. Days unused for 30 days are removed, and at most 1,024 are kept. The files are public market data with no post text. Keep them with the inbox until a batch that uses them is staged, because proof and staging read them.

### Find deeper samples from saved publisher pages

When a publisher links its own X reports from an authorized public Telegram channel, select a date range and save the source pages privately. Confirm the relationship between the publisher, channel and handle separately. Keep a record of permission, source URLs, capture time, selection criteria and raw file hashes. Search results and self-selected highlights cannot establish full coverage.

Run this local command with the channel name and X handle without an @ sign, an initialized review inbox, a new output directory and the saved channel pages. Use the same inbox as the hourly job.

```sh
bun run publisher ChannelName XHandle data/contributions.sqlite data/source-review page1.html page2.html
```

The command reads inert HTML and the local inbox. It makes no requests, executes no page scripts and never submits or scores. It requires matching channel and message links, an X preview by the intended handle, agreement between the visible URL, preview and complete wording, and a share within the first minute after the status ID time. Only short, unambiguous spot prices matching the worker’s asset, direction and value qualify. An hourly observation cannot verify a brief print or prove a crossing. Missing metadata or a changed page format can leave the list empty.

Inspect `leads.json` privately. It contains links, UTC times, price levels and hashes without the full text or market outcomes. Keep the source pages to verify those hashes. The screen excludes known status IDs, prior author dates, conflicting text and repeated levels within the sample. It also checks prices retained in the local queue. Compare against other private exports and published prices before import. Choose the earliest eligible report per author per UTC date. Do not select by market outcome. Move only the reviewed `links.txt` into the incoming directory under a unique name. Neither a matching preview nor a market reading establishes original authorship, edits, media context or availability. Check these before publication. If any remain uncertain, hold the post.

## Directory searches

Open **Radar discovery → Plan Radar searches from a CSV** in Receipts for Chrome 0.9.0. Choose a trusted `Account-prospects.csv` from the operator’s directory check. A fresh plan excludes accounts already in the bundled roster or the device’s reconciled shortlist. The extension cannot see the private review queue. The operator should exclude pending handles before preparing a round.

Use the exact header below in a UTF-8 CSV, up to 5,000 data rows and 2 MiB. Quote fields containing commas. The [parser tests](../test/radar-directory.test.ts) include a synthetic example.

```csv
handle,collection,followers,measured,lastPost,postsPerWeek,niches,profile,manualSearch,credit,source
```

- Use the bare handle, `priority` or `explore`, an unrounded integer follower count of at least 100,000 and UTC timestamps ending in Z for the measurement and latest post. Both must be within 30 days of loading. Frequency and space-separated topic slugs are optional. Leave `manualSearch` empty. The planner ignores supplied search URLs.
- For a handle h in lowercase, the profile must be `https://topkols.com/kol/h`, the credit `Data: TopKOLs, https://topkols.com/kol/h` and the source `Data: TopKOLs, https://topkols.com`. These checks preserve attribution. The file alone cannot prove authorship, follower count or provenance. Conflicting rows for one handle are excluded together.
- The December pilot used English crypto accounts. Priority required seven or more posts per week and at least one of news, research, bitcoin, trading, macro or onchain. Keep a separate exploratory sample and measure submitted links, eligible author-days, misses and released originals by round. The labels never affect scoring.

Pick a collection, group and date range before seeing market outcomes. Each plan freezes the group order and thirteen adjacent four-week windows at load. Choose **Copy Radar query**, run it yourself and verify the originals. **Preview posts** opens the opt-in form for a single handle. Follow the same chronological and review rules as the watchlist. Closing the tab discards the plan. Reload the file to refresh exclusions.

Automatic capture retains the newest 2,000 links. Export before reaching capacity. A manual paste that would exceed capacity after deduplication is rejected without changing the saved list or clearing the paste.

## Radar collection rounds

1. Start in Chrome 0.9.0 with **Watchlist** and **Search these accounts together**. The current 538 accounts below ten divide into 108 groups of at most five. **Previous** and **Next** switch groups. **Earlier** and **Later** cover thirteen consecutive four-week periods, starting with the 28 most recent completed UTC days. The oldest day can be partially outside the rolling intake window. Pick the interval before checking market outcomes.
2. Copy the suggested query and run it yourself in Radar. Confirm the handles, dates and original posts in the results. If search filters are unavailable, use **Find posts** for a single author and add the public links manually. Neither the planner nor the date filter makes requests. The opt-in scanner works only on visible Radar results. Ordinary X search does not feed it.
3. Use **New dates only** to see the earliest saved link per uncovered author-day in the last 364 days. The bundled exclusions reserve ledger IDs, known edit versions, historical feeds and forecasts. A saved link is a lead. Check for earlier originals, including those omitted by the filter or unavailable in search. Use a later post only after ruling out earlier candidates by content. Do not replace a miss. Existing selections remain selected across filters, with a count of hidden items. Preview all links before sharing.

## Collect and review

1. Use **Radar discovery** and optionally **Include watchlist posts** in Chrome. Readers initiate searches. Select up to 25 links or use the website to preview a file in batches. Only explicitly confirmed public URLs enter the hosted queue. Use **Check a post** for a private check.
2. For an authorized offline JSONL archive, each line needs a canonical public `url`, complete `text` and precise ISO `archivedAt` or `postedAt`. Supply reply, repost, quote and truncation flags when available. The local shortlist checks status ID time and screens literal spot headlines. It vetoes conflicting bylines, timestamps outside tolerance and conflicting source flags. It excludes published IDs, checked author-days, repeated text and known prices for that author before any market comparison. Prior link files reserve both IDs and author-days. Include all earlier referrals in those files, even when a referral did not score. The shortlist uses eligible originals to estimate distance to ten. A price level can recur independently, so deduplication trades some coverage for fewer duplicate reviews. Preserve the source, hash, permission, dates and exclusions privately. The output contains candidate URLs only. Spot reports are a narrow sample.
3. Queue a reviewed list locally or use the confirmed hosted route. Keep the two inboxes separate. Do not submit the same export through both. An hourly desktop job reads only deliberate files inside its incoming directory. The hosted timer runs independently and never receives desktop exports on its own.

```sh
mkdir -p data/operator/incoming
bun run shortlist source.jsonl data/leads.txt previous-links.txt
# After screening links, place an approved file in data/operator/incoming.
python3 scripts/hourly.py data/operator
python3 scripts/hourly.py data/operator --status-only
```

After a parser correction, the operator can run `bun --no-env-file run review reconsider original-links.txt` against the intended queue. Use the same queue directory as for the regular worker. Supply 1–25 distinct canonical public links with their exact authors, one per line. Only active links still within the rolling window, with a single unscored attempt and no comparisons, qualify. Validation rejects the entire list if any link is invalid. The normal lease, rate limits and provider backoff still apply. A partial pass may leave undispatched links. Inspect the results before deciding which links still need review. Reconsideration preserves intake time and cannot reopen a scored post, renew an expired link or sign an approval.

The final argument listing previous links is optional. The default isolated queue lives in the private directory under `queue/`. Use `--queue /absolute/path/to/existing-directory` to reuse an existing contributions.sqlite. The hourly job writes dated CSV, URL list, private JSONL, market replay report and HTML review form as appropriate. The CSV and URL list report newly processed links. When a new report shares an author and UTC date with a report from a previous pass, the JSONL and form contain both in publication order. The metrics field `priorSameDay` counts resurfaced entries. Do not count them twice. Use one decision file for the combined sample and check for any earlier decisions on the same links before staging. Its metrics log contains counts only. Keep access restricted, remove obsolete private exports according to retention, and never add them to the site or Git. Do not run a second scheduler on the same queue.

The desktop worker measures elapsed time between local passes independently of new submissions. It flags `localGap` after 90 minutes. A read-only status probe cannot reset this timer. Check the prior UTC time and the hourly log on resumption, including skipped collection days and the oldest outstanding links. A local job cannot report during a desktop outage. Railway has its own inbox and its own last-completed time. Leave expired records and failed reads out of the totals.

For the hosted worker run the following from the authorized operator environment with its mounted volume. For a local queue outside the default data folder, supply its absolute directory as `RAILWAY_VOLUME_MOUNT_PATH` for the review CLI. The offline reviewer works without the volume once an export has been saved.

```sh
umask 077
bun run review status
bun run review export > data/review.jsonl
bun run review:form --verify data/review.jsonl data/review.html data/review.proof.json
```

Use `--verify` with the original inbox to attach the current evidence to a private form. The optional last argument writes the proof from that same verification pass. A form without that switch can preview exported rows but cannot confirm a separate supporting chart. Never copy decisions between differing exports or evidence versions. If a review was started on an earlier form, keep that record and reconfirm the affected entries on a new verified form.

Open the generated HTML privately. Inspect the original post, author, date, quotes, full context and every supported claim before revealing the market reading. Reject incomplete or edited evidence, duplicate reports, promotions, predictions, unsupported currency, ambiguous timing and unresolved bylines. Confirm the market window, exact unit, comparator, observation at or before publication, source digest and tolerance. A reading within a directional margin cannot establish a crossing. Use the exclusion reasons, save progress and resume from the downloaded decisions. No review data is posted by the form.

Start with the earliest original on each author’s UTC date. If the source alone disqualifies it, select the specific reason and confirm the source exclusion before revealing any market reading. A generic same-day duplicate, an outside-sample decision or an exclusion after revealing results cannot make a later post eligible. Keep both a genuine hit and a genuine miss under the same rule. If an earlier original was misclassified after a reveal, set the day aside for independent review. The form records the reviewer's choices. It cannot establish that a person inspected a source.

The hourly worker issues a new private form when an earlier unprocessed or retrying post stops blocking review. It keeps a fingerprint of each held record while it remains in the local inbox. The `reviewBlocked` count includes unresolved earlier reports and `reviewRefreshed` counts existing checks released from that hold. A refreshed form may exist with no new links, CSV or checked posts. Preserve earlier work and reconcile decisions before using a new form.

Read the proof after independently checking the source. Run it again with a fresh output name before staging. The proof checks each candidate against the current local inbox and replays the market reading without a network request. The operator makes the final decision.

| Proof field | Meaning and action |
|---|---|
| `exact` | The original chart digest, request, fetch time, observation and verdict matched. Confirm the claim and attribution separately. |
| `corroborated` | A separate pinned request reproduced the same observation time, value and verdict. Preserve its own source metadata. This cannot recover the original response. |
| `missing`, `invalid` or `mismatch` | Hold the post and resolve the missing or conflicting evidence. Never select the more favorable reading. |
| `changedPosts` | The record expired, changed or was removed. Reconcile with a fresh export. |
| `sameAuthorDay` | These are one-based positions in the review form. Select at most one eligible original per author and UTC date. |
| `earlierOutsideSet` | An earlier report from that author and date is pending, retrying or ready in another set. Wait for the worker to resolve pending cases. Assess reviewable reports together in a fresh verified form. |

Neither a proof nor the hourly job approves any post. If a saved excerpt contains additional ambiguous figures, a timed target or a liquidation claim, set the entire post aside. Never count a margin-only directional match as evidence of a crossing.

### Recover a missing public chart

For a `missing` CoinGecko figure, use the original worker and the exact private JSONL export used by `review:proof`. Pick the one-based post position in the proof and the one-based figure within that post. The example below checks the first figure of the first post. Check the proof again for the **whole export** because several posts can share that chart.

```sh
bun --no-env-file run review:recover data/review.jsonl 1 1
bun --no-env-file run review:proof data/review.jsonl data/rechecked.proof.json
```

This explicit operation reserves one request from the same 12-chart hourly limit. It makes a single unauthenticated GET to the original public USD range with redirects and retries disabled. A 429 pauses the shared worker budget. If you already have a legitimate later call record from the ledger, append `--record /private/path/later-call.json` to the recovery command to work offline. Preserve the actual fetch time and keep all files private.

The URL and full response SHA-256 must match, the fetch must be strictly later, and the reading, observation time and verdict must replay. Recovery occupies a spare slot in the bounded 32-record proof store. It cannot displace a stored proof or seed the live chart cache. A busy worker can still evict older records. A missing archive file, stale export, earlier unresolved report, invalid source or conflicting reading must stay on hold.

Treat the new pin as `corroborated`. Preserve both timestamps. Regenerate decisions, model review and independent human review for any newly eligible records, using the current supporting pin. Keep any earlier objections. A replacement, missing or expired pin stops staging. The operation never changes the original grade, approves a post or alters public totals.

### Export from the original worker

The public status route shows aggregate counters only. A desktop pass cannot retrieve hosted submissions. Use an authorized private operator shell on the machine with the original mounted inbox. The checkout supplies this command on both Railway and the desktop. It never opens a new listening port. Keep the queue, chart caches and credentials on their original host.

```sh
umask 077
bun --no-env-file run review:export /data/review-001 --limit 25
```

This example assumes the existing Railway volume is mounted at `/data` with the corresponding environment variable. Locally, use a fresh directory under the private operator folder. Select the original inbox by its mount path. The command opens SQLite read-only, selects the oldest author-days by intake time and groups same-day alternatives by publication order. Every checked public day remains reserved, including dates outside the stricter growth count. It includes misses and unresolved market readings for inspection. A protected output directory contains `review.jsonl`, `market-proof.json` and the unsigned `review.html`. A zero count creates no directory.

A page contains 1–100 author-days, default 25, with at most 250 posts. Use the returned `nextCursor` with `--cursor` and a new directory for the next page. A null cursor ends the current snapshot. A single day over 250 entries requires separate operator handling. If a previously exported day changes, restart paging and reconcile against earlier exports by ID before review. Repeated exports do not add checks. This is a snapshot reader, not a delivery or disposition log.

Move private materials only through an authorized channel. A copy can help a reviewer inspect sources offline. Run the panel on the trusted machine with the models, then return the original inputs and exact panel files to the queue host. Generate audit packets and stage there. A copied proof alone cannot establish that a link is still active. Remove stale copies at expiry. No raw queue rows, evidence files or declarations belong on a public URL, in Git or in deployment logs.

## Publish a reviewed batch

Reconcile the same rows against a fresh queue export. Remove expired, withdrawn or quarantined links. Start a new review for any changed evidence. Keep raw data, decisions, votes, reviewer aliases and downloads in a private directory. Publication requires separate model QA and a human batch decision.

### Sampled review

Generate a proposed sheet from an authorized export and its market proof.

```sh
bun run review:form --verify data/review.jsonl data/review.html data/review.proof.json
bun run review:sampled data/review.jsonl data/review.proof.json data/review-decisions.json data/review-audit.json
```

The rule reads each post through the public embed and includes it only when the fetched author matches the link, every money, percent or magnitude figure in the text is one of the checked claims, the wording reports a level rather than hedging or predicting ("around", "near", "if", "will", a question), the text has no liquidation, candle or "wiped" context, and every claim replayed exact or corroborated against its pinned chart. Posts with extra figures or hedged wording are held as ambiguous. Posts the rule cannot settle (missing text, a different author, missing or changed market evidence) stay pending, so staging refuses the set until a person decides them.

The preliminary audit file draws one in twenty by random salt and may be empty. It is useful for early checks. Flags on the generated sheet describe what the rule accepted. Human approval is a separate step on the final batch.

### Multi-model QA

Run the panel on the exact proposed sheet. Keep the source text private. Use only authorized, non-metered model access. If it is unavailable, leave the batch pending.

```sh
bun run review:qa data/review-decisions.json.posts.jsonl data/review-decisions.json data/review-decisions-qa.json data/qa-report.json
bun run release audit data/review.jsonl data/review-decisions-qa.json data/qa-report.json data/batch-audit.html
```

- **Blind.** Each model sees the author, time, text and claims. It never sees the rule's answer, the market reading or another vote.
- **One objection holds the post.** Nothing passes on a majority. A missing vote leaves the post pending, and staging refuses the set.
- **Traps.** Each group hides two negative controls and one positive control. Passing a negative voids the group for that model. A failed call gets one retry. A completed reply that fails validation gets none. Keep the failed report for diagnosis. Do not reroll controls to obtain a pass. Holding a positive produces a warning.
- **Access.** The subscription CLIs use an empty directory and a short environment allowlist. Claude tools are disabled. A Codex read-only sandbox can still run commands. Verify subscription coverage and tool permissions before using a CLI with untrusted text.

The default panel is Claude Opus, Sonnet and Haiku. They come from one vendor and can share blind spots. Add another vendor with `--models claude:opus,claude:sonnet,codex:default` when that CLI is available. `--audit` checks published posts and changes nothing.

The stage command refuses a batch without a panel report that matches its exact decisions file and clears every included post. Changing a decision means running the panel again. This catches a skipped or stale panel, not a forged report. The panel reads text only: it cannot see images, judge market data or spot same-day duplicates, which the other steps handle.

### Optional offline panel

Use `--local` on the QA command when both [pinned weights](../src/local-models.ts) are already installed in `~/.ollama/models`. This mode starts a separate loopback server on a temporary port with [cloud features disabled](https://docs.ollama.com/faq). It verifies the startup log and model digests. It never pulls weights or falls back to a hosted model. Keep the local server and runtime trusted.

```sh
bun --no-env-file run review:qa data/review-decisions.json.posts.jsonl data/review-decisions.json data/review-decisions-qa.json data/qa-report.json --local
```

Qwen 2.5 7B and the local 27B model run serially. Each request contains one post or control and returns one [structured vote](https://docs.ollama.com/api/chat). Each result must match its input ID. Long inputs, truncated replies and failed controls cannot clear the group. Inspect the errors, warnings, votes and pinned digests in the private report. On December 20 each selected model passed 15 synthetic controls in a single-item trial. A third model failed five and was excluded. A later group failed a negative control and stayed pending. These checks do not estimate accuracy on real posts. The models share a lineage, so the offline path requires a person to verify **every proposed inclusion**. It avoids metered inference but consumes local compute and reviewer time.

### Human batch approval

Open `data/batch-audit.html` locally. It starts with blank decisions and hides market outcomes until the reviewer checks authorship and context. The audit always selects at least one proposed inclusion. It sorts status IDs by their SHA-256 digest and takes the first 5%, rounded up. Repeating the panel with the same inclusions keeps the same draw. This is a reproducible spot check, not a random population estimate.

The audit also includes every proposed addition for an account crossing ten checks in either the public or growth count, every separate-chart and Binance comparison, and all same-day alternatives for the included reports. Earlier batches still need their own approvals. Check the originals including images and links. Apply the same rules to hits and misses. Check the comparison times, asset, reference and any tolerance margin. Record an exclusion if warranted. If a decision differs, return the batch for correction and repeat QA. Do not change an answer to clear staging.

A person who agrees with the proposed batch enters a private alias, confirms the declaration and downloads `human-approval.json`. A progress file cannot be used instead. The approval is bound to the exact decisions, panel report, sample and evidence. It records a person's declaration without independently authenticating their identity. Automation must never supply it.

```sh
bun run release stage data/review.jsonl data/review-decisions-qa.json data/qa-report.json data/human-approval.json data/approved.json
```

Run staging against the same mounted inbox. The command rechecks every review record against the current queue and replays each included comparison from stored market data. It refuses changed, quarantined or expired submissions, unresolved earlier reports and missing or inconsistent readings. A corroborating chart must match the specific source the reviewer saw. It is stored under `corroboration` alongside the original reference. An archive reading replays from the stored Binance files: a missing file holds the post, and a file whose SHA-256 differs from the pin is invalid. Archive figures carry a `basis` pin and never a corroborating chart. Review promptly because a busy queue can evict charts before the 30-day link expiry. Hold missing evidence until it can be reproduced.

The stage command requires a disposition for every candidate, explicit confirmation for every included post, consistent source windows, tenable timestamps and matching arithmetic. It refuses duplicate IDs, forecasts and multiple community reports per author per UTC day, including across registered batches. An approved batch can include fewer than ten posts for an author. Only the combined current sample confers a rank.

New public batches carry a review method, a count of sampled inclusions and a digest of the sanitized content. The build rejects a missing record or subsequent edits. Five AI-only batches from December 18 are pinned by their historical digests in [the legacy list](../examples/community-ai-only.json). They remain visible in published totals and are excluded from the stricter growth measure. The public build validates the schema, exact post time derived from each ID, sources, verdict arithmetic, review flags and counts independently. It rejects raw text, unknown fields, forecast or historical-feed IDs and repeated author dates. It cannot independently establish bylines, reproduce private market payloads or substitute for a reviewer. Binance archive files are public, so anyone can download a pinned day and repeat that reading.

Copy only the reviewed, sanitized output to `examples/community-YYYYMMDD-NN-counts.json`. Add its stem without `-counts.json` to [the manifest](../examples/community-batches.json) in a reviewed commit. Regenerate the board, roster and extension. Keep the dated hackathon recording and historical sample fixed. The public build refreshes the homepage, social description, chart proportions, leaderboard evidence counts and README from the same current records. The latest batch check time supplies the snapshot date. Compare the new totals with both CSVs. Regression tests keep the original December baseline separate from new publications. Inspect any changes to ranks, selected candidates and public files. Use the existing release branch after review.

```sh
bun run build:leaderboard
bun run growth
python3 scripts/package-extension.py
bun test
python3 -B -m unittest discover -s test -p 'test_*.py'
bun run typecheck
bun run demo
bun run test:browser
bun run bench:growth 116700
```

The last command is an offline simulation with three shared assets, a synthetic clock and mock providers. It verifies duplicate handling, cache reuse, expiry, throughput and provisional export consistency. It never changes public scores. Run it separately from short CI checks. Verify both production aliases against the release files, the queue status, the extension ZIP and the paid stream's standby state. Revert a bad batch via the manifest and regenerate all outputs.

### Separate author approvals

When one disputed source would delay unrelated authors, prepare a private JSON list naming the three original files for each panel. Include all applicable, non-overlapping exports from the same inbox. Paths are relative to the list. Keep the original reports unchanged.

```json
[
  {"export":"round1/review.jsonl","decisions":"round1/decisions-qa.json","panel":"round1/qa-report.json"},
  {"export":"round2/review.jsonl","decisions":"round2/decisions-qa.json","panel":"round2/qa-report.json"}
]
```

```sh
bun --no-env-file run review:authors audit data/inputs.json data/author-review
```

Open the private `index.html` inside that new directory. Each account receives one packet across the specified parent panels. Every proposed inclusion, exclusion and same-day alternative requires human review, including misses. Work in publication order and apply the same source rules as the batch workflow. A blocked author stays in `index.json` with a reason. The HTML contains only reviewable links and hold labels. Never approve a disputed packet. If a decision changes, repeat the affected QA and regenerate the forms. Do not delete individual rows or leave out a relevant parent to clear a hold.

Use Download progress before closing. For a reviewed account only, the reviewer enters their alias, confirms the declaration and downloads a separate approval. Each record binds the whole author packet, relevant original sheets, reports and replay evidence. A batch approval and an author approval are distinct. Never stage both for the same posts.

To combine signed accounts, list their private approval file paths in a JSON array in `data/approvals.json`. The stage command rechecks all requested authors together against the original inbox and current public sample. Any invalid declaration or changed submission stops the entire requested release. Other authors can be staged separately with their own approvals. Only the resulting sanitized batch follows the manifest process above.

```sh
bun --no-env-file run review:authors stage data/inputs.json data/approvals.json data/approved.json
```

## Weekly scorecard

After the first import, seed the private measurement log from production. Use the same operator directory and optional `--queue` path as the hourly job.

```sh
python3 -B scripts/scorecard.py data/operator
```

The first observation counts zero growth. The hourly job then refreshes the observation once per UTC day. It checks the production CSV and coverage file byte for byte against the checkout before recording counts. A mismatch leaves the last confirmed observation intact. `workspace` is local. `scorecards.jsonl` records the two actual observation timestamps and distinct ID additions and removals against the last observation before Monday UTC. If `priorSunday` is false, report only the measured interval. Keep `public-observations.json` private.

Read `published` as the public ledger total, including earlier AI decisions. `reviewScope` removes unapproved community additions and recomputes ranks from the remaining posts. Use `reviewScope.originals.checked` and `reviewScope.originals.ranked` for the goal. These group known edits and preserve any miss. The field `supersededOnly` counts originals checked only on earlier versions. The December 16 starting sample is historical and carries no new attestation. The weekly additions and removals remain raw public-ID changes. The independent CSV calculation must match the goal counters on the public coverage page before a new observation is recorded. `personallySampled` counts only inclusions checked in the final human sample. The same author can occur across sources, so never sum per-source author-day counts to calculate growth.

Before a first local import, an operator can map the exact file's SHA-256 hex digest to `radar`, `extension`, `archive`, `publisher`, `directory`, `other` or `unknown` in `sources.json` beside the incoming directory. A retry cannot overwrite the original source. Expiration and quarantine remove the attribution. Older and unlabeled rows stay unknown. Public overlap describes the active inbox and provides no proof that a specific source caused publication. The provisional inventory also includes previously held rows until expiry.

Measure new published distinct status IDs, new ranks, ranks independent of handle-only records, usable links by source, rejection reasons, queue age and retries, chart calls per checked post, reviewer minutes per accepted post and any added API spend. Separate the share of clean posts from the share of matching figures. Report abstentions and missed coverage. Compute new publications from successive public snapshots, never by summing cumulative queue gauges. A flat intake period means no new evidence arrived.
