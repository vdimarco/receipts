# Audit a watchlist on X

The worker receives public posts from [X Filtered Stream](https://docs.x.com/x-api/posts/filtered-stream/introduction), extracts claims, checks them with the Receipts verifier and writes a separate local leaderboard. It only covers posts that match the installed rules while the connection is open. Delivery and verification both take time.

## Check a link or claim now

[Open the checker](https://receipts-blush.vercel.app/live.html) or run `bun run serve:live` on Bun 1.4+ and open [localhost](http://127.0.0.1:8080/). The server can stay online without starting the paid feed. Its status reflects the connection, and its watchlist size describes planned coverage. It does not report the hackathon sample as live activity.

- For an X URL in the direct archive, the checker shows saved evidence and labels the result. Otherwise it asks [X oEmbed](https://docs.x.com/x-for-websites/oembed-api) for an attributable public excerpt. Incomplete, protected or unavailable posts may fail. The verifier uses eligible CoinGecko observations at or before publication. The timestamps show the available resolution.
- For pasted text, the checker verifies a current claim such as `$SOL at $150`. A market timestamp must be present and no more than five minutes old. Text is processed in memory. Link checks send the canonical URL to X when needed. Asset lookups and time ranges go to CoinGecko. Neither path writes visitor submissions to the database or uses operator API keys.
- `POST /api/check` accepts JSON with one field, `url` or `text`. Expect a maximum of 2,000 characters, three assets and twelve claims. Use the local extension for liquidity and holder checks. The public service shares a limit of four simultaneous checks, 60 check requests per minute and 24 upstream market calls per minute. Provider quotas can further limit coverage.
- `GET /api/replay` replays the saved example. `GET /api/health` reports availability and worker state. `GET /api/live` returns automatic counts, the 15 latest events and up to 15 ranked accounts, excluding numeric author IDs. The page refreshes active results every 15 seconds while visible. Paste and replay results never enter that feed.

## Host a worker

Build the root Dockerfile for a single service with a persistent volume mounted at `/data`. On Railway the service reads `RAILWAY_VOLUME_MOUNT_PATH` and binds to the injected `PORT` on all interfaces. The local default is loopback on 8080. Configure the public page’s API origin in `site/live-config.js` and the allowed site in `src/live-service.ts` if you change domains. Use `/api/health` for readiness.

Only enable paid intake after setting the provider spending cap and the matching rules described below. Set `X_BEARER_TOKEN` privately on the worker. Supply a new `RECEIPTS_LIVE_RUN_ID` and positive integer limits for `RECEIPTS_LIVE_MAX_EVENTS`, `RECEIPTS_LIVE_MAX_CALLS` and `RECEIPTS_LIVE_MINUTES` (up to 1,440). Optional `RECEIPTS_LIVE_PER_MINUTE` defaults to 20 market calls. `RECEIPTS_WATCHLIST` can name a smaller watchlist file. The server reserves each run ID on disk before contacting X, including attempts that fail. Restarting a consumed run leaves the worker paused. Do not reset the volume to retry. Configure retention and removal of deleted posts before publishing automatic results.

## Try it offline

Run from the repository root with Bun 1.4 or later.

```sh
bun run live demo
bun run live plan
bun run live plan --watchlist accounts/crypto-kols.txt
```

The demo uses an in-memory database, a simulated X connection and saved CoinGecko responses. It reconstructs the two market-cap claims and the undated target in the December 12 example. It sends the same post twice and checks that exactly one post counts. SOL is within tolerance, HYPE is outside tolerance and the target stays unscored. The replay uses a placeholder author ID that never enters the live database.

The planner prints a JSON object containing the proposed rules. Both commands work offline. By default the planner uses all 538 handles in the December 16 snapshot. The optional watchlist accepts one handle per line, optionally followed by a vertical bar and a name. The included shorter list contains 115 accounts. A handle is a discovery hint. Once posts arrive, rankings use the numeric X author ID.

## Enable a paid run

1. Use an X developer project with [filtered stream access](https://docs.x.com/x-api/posts/filtered-stream/quickstart). Set a [spending limit in the developer console](https://docs.x.com/x-api/getting-started/pricing) before connecting. Author expansions, buffered posts and reconnects can affect charges. The local event limit cannot guarantee a dollar amount.
2. Start with a short watchlist. Review the output of `bun run live plan --watchlist accounts/crypto-kols.txt`. Install the exact rule values and tags on a dedicated X app using [X's rules endpoint](https://docs.x.com/x-api/posts/filtered-stream/quickstart). The worker only reads rules. It refuses to connect if the installed set differs or has extra rules. It never deletes or replaces app rules.
3. Provide `X_BEARER_TOKEN` in the environment. The existing optional CoinGecko API configuration works here too. Set the provider rate to fit your plan. No Solana wallet is needed. The worker never signs a transaction. When hosted, the service exposes recent automatic results and rankings publicly.
4. Only when ready to incur X charges, run a bounded session. This example requests at most five minutes, 100 incoming frames and 100 upstream verification requests. A separate process can run the status command while checks arrive.

```sh
bun run live watch --allow-paid-x --watchlist accounts/crypto-kols.txt --max-events 100 --max-calls 100 --minutes 5 --per-minute 20
bun run live status
```

Use the same watchlist for planning and watching. Omit the watchlist from both commands to use the full snapshot. The example numbers are operating limits, never cost estimates. Stop with Ctrl+C.

## Read the results

Output is newline-delimited JSON. A post event includes its URL, author, publication time, checks, source retrieval times and response hashes. Compare `claim` and `observed` in the units of the metric. Prices and market caps are in USD. Changes, holder shares and distance from the all-time high are percentages. Where available, `observedAt` is the provider’s timestamp. Each source’s `fetchedAt` is the time Receipts requested it. Market data is powered by [CoinGecko API](https://www.coingecko.com/en/api). On-chain liquidity uses [GeckoTerminal](https://www.geckoterminal.com/).

The worker keeps results in `data/live.sqlite`. Each X post ID counts once across restarts. Raw post bodies and provider URLs are excluded. An account needs ten distinct checked posts to rank. The score is the lower bound of the same 90% Wilson interval used in the extension. Forecasts and unsupported claims do not earn ranking credit. The extension's own scores, public dashboard and hackathon submission stay separate.

## Operating limits

- One connection feeds three checkers with room for 32 pending posts. When the queue fills, the worker closes the stream and drains accepted work. A run can also stop on a provider limit, a timeout or an interruption. Review the end-of-run counts before restarting.
- A post that needs a spot check has a one-minute window. Older posts over one hour use the historical verification path. Posts between these windows are skipped. For spot market claims the worker rejects missing timestamps, quotes older than one minute before the post, and quotes dated after verification. Holder and liquidity data expose retrieval times only. Incomplete provider responses and late spot checks cannot affect an account. They remain eligible for redelivery.
- The worker reuses concurrent market requests. It caches successful CoinGecko reads for up to ten seconds and search results for five minutes, keeping the original retrieval time. Retries and Solana RPC calls count toward the provider request limit.
- The connection retries a limited number of times. Missed events are not automatically backfilled. The queue is in memory and pending work may be lost on a crash. It skips events identified as edits so an edited post cannot add a second vote. It does not remove the original or handle deletions automatically. Keep the database private and apply a retention and deletion policy before operating a public service.
- This is a single-machine pilot. For larger deployments, separate the X reader from the verifiers with a durable queue, share request budgets and cached observations across workers, and publish aggregates from a database with idempotent writes. Follow X's plan and connection limits.

For a repeatable load test, `bun run scripts/bench-live.ts 1000` sends 11,000 synthetic events for 1,000 fixture accounts through the decoder, checkers, cache and SQLite. The benchmark shares one asset and one clock tick across all posts. It measures local processing only. Live throughput also depends on X delivery, distinct assets, provider quotas and network latency.

## Review contributed links

The [operator guide](GROWTH.md) covers the batch workflow, review forms, quality gates and growth targets. The website accepts up to 2,000 inputs for local preview. Each confirmed batch sends 1–25 unique canonical links as `{"urls":[...]}` to `POST /api/contribute/batch`. The whole request is validated before intake. The shared per-minute limit counts links. A 202 acknowledges receipt and does not disclose prior presence, eligibility or rank.

The hosted service accepts an explicit `POST /api/contribute` with the canonical public X post URL as its only field. On Railway the inbox requires a mounted volume. It has a 50,000-link limit and a shared limit of 30 submissions per minute. Suggestions and provisional results expire after 30 days with hourly cleanup. Repeats do not extend retention. A conflicting author quarantines the status ID. Private checks use an independent route.

At startup and then hourly, the review worker takes up to 60 unseen links and 12 public CoinGecko chart requests. It rotates through authors, prioritizes those closest to ten and reserves every fourth slot for the oldest pending links. The rolling read and chart budgets persist across restarts. Completed weeks can reuse public chart data in a cache limited to 128 windows for at most 30 days. It uses public X oEmbed and public USD charts without provider keys. A batch shares a chart per supported asset and UTC week. Each post gets its own timestamp cutoff, with no observation more than two hours old. Price, market cap, explicit moves and 24-hour volume are supported. Provisional evidence records the numeric comparisons and the source URL, fetch time and response hash. The worker skips unavailable historical ranges and known forecast or published IDs. It defers provider failures for up to three attempts and stops a pass on throttling. It stores no post text. The aggregate `GET /api/review-status` reports the latest completed pass, including counts awaiting review and retrying.

For local review, export links from the extension. Run the following commands from the repository root. The import accepts a Radar JSON export or a whitespace-separated file of canonical public status URLs. Profile links are skipped. Only the run command makes public requests.

```sh
bun run review import receipts-radar.json
bun run review run
bun run review export > data/review.jsonl
```

For a mounted worker use the [read-only private export](GROWTH.md#export-from-the-original-worker) on the host containing the database. The hosted aggregate status cannot supply the original evidence. The local redirection example assumes a private data directory and a new file. Keep the file private. Review each URL and its provisional checks against the original public post and market source. Include misses under the same sampling rules as matches. Only reviewed evidence belongs in a new published batch following the [coverage method](COVERAGE.md). Run the leaderboard builder, rebuild the Radar roster, and run the replay tests before release. Intake never opens a paid stream or changes a public rank.
