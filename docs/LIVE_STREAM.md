# Audit a watchlist on X

The worker receives public posts from [X Filtered Stream](https://docs.x.com/x-api/posts/filtered-stream/introduction), extracts claims, checks them with the Receipts verifier and writes a separate local leaderboard. It only covers posts that match the installed rules while the connection is open. Delivery and verification both take time.

## Try it offline

Run from the repository root with Bun 1.4 or later.

```sh
bun run live demo
bun run live plan
bun run live plan --watchlist accounts/crypto-kols.txt
```

The demo uses an in-memory database, a simulated X connection and saved CoinGecko responses. It reconstructs the two market-cap claims and the undated target in the December 12 example. It sends the same post twice and checks that exactly one post counts. SOL is within tolerance, HYPE is outside tolerance and the target stays unscored. The replay uses a placeholder author ID that never enters the live database.

The planner prints a JSON object containing the proposed rules. Both commands work offline. By default the planner uses all 536 handles in the December 15 snapshot, grouped into 13 rules. The optional watchlist accepts one handle per line, optionally followed by a vertical bar and a name. The included shorter list contains 115 accounts. A handle is a discovery hint. Once posts arrive, rankings use the numeric X author ID.

## Enable a paid run

1. Use an X developer project with [filtered stream access](https://docs.x.com/x-api/posts/filtered-stream/quickstart). Set a [spending limit in the developer console](https://docs.x.com/x-api/getting-started/pricing) before connecting. Author expansions, buffered posts and reconnects can affect charges. The local event limit cannot guarantee a dollar amount.
2. Start with a short watchlist. Review the output of `bun run live plan --watchlist accounts/crypto-kols.txt`. Install the exact rule values and tags on a dedicated X app using [X's rules endpoint](https://docs.x.com/x-api/posts/filtered-stream/quickstart). The worker only reads rules. It refuses to connect if the installed set differs or has extra rules. It never deletes or replaces app rules.
3. Provide `X_BEARER_TOKEN` in the environment. The existing optional CoinGecko API configuration works here too. Set the provider rate to fit your plan. No Solana wallet is needed. The worker will never sign a transaction or publish results.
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
