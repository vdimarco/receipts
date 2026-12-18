# Price forecasts

[Open the archive](../site/forecasts.html) and expand a row to see the X post link, deadline and recorded prices. The snapshot stops at **16:00 UTC on December 15, 2026**. Forecasts have no effect on the leaderboard, which checks factual claims at publication.

We reviewed 84 public X posts selected by forecast searches. Five contained a direct USD price call with a specific deadline and a usable starting price. Across 5,809 hourly observations after publication, one call hit, three missed and one was still open. The sixth row comes from the earlier [Havochl_ example](../examples/havochl.result.json). Its HYPE target had no deadline, so it remains unscorable.

| Original post | USD threshold | Last eligible day in UTC | Result at snapshot | Samples |
| --- | ---: | --- | --- | ---: |
| [FOSX44](https://x.com/FOSX44/status/2130195981702488136) | BTC ≤ $26,000 | Dec 31, 2026 | Pending | 177 |
| [doctor_memecoin](https://x.com/doctor_memecoin/status/2105957419939451228) | BTC ≥ $100,000 | Oct 31, 2026 | Miss | 710 |
| [cryptorbion](https://x.com/cryptorbion/status/2100298863068229985) | ETH ≥ $5,000 | Nov 30, 2026 | Miss | 1,804 |
| [CryptoXDElon](https://x.com/CryptoXDElon/status/2086718408121299318) | BTC < $60,000 | Jul 31, 2027 | Hit | 2,457 |
| [fuelkek](https://x.com/fuelkek/status/2029145506631258589) | BTC ≥ $100,000 | Mar 31, 2026 | Miss | 661 |
| [Havochl_](https://x.com/Havochl_/status/2131680778711167218) | HYPE $1,000 | Unspecified | Unscorable | 0 |

CryptoXDElon's call resolved early. The starting sample was $65,248.67. The first sample below $60,000 was $59,402.03 on November 20 at 16:00 UTC. Each count stops at the first hit, deadline or snapshot, whichever came first.

## Interpretation and limits

- We excluded questions, odds, third-party predictions, apparent jokes, ranges, vague or impossible dates and calls requiring a condition or a sequence of prices. Each included target had an explicit dollar sign. The sample is small and selected by search. It cannot establish anyone's overall forecasting skill.
- [The parser](../src/predictions.ts) treats calendar dates as UTC. “By December” means before December 1. “By December 1” includes all of December 1. “Before August 2027” ends July 31. An omitted year means the publication year. A relative window starts at the publication timestamp.
- A generic hit or reach is an upside target. An explicit fall or drop is a downside target. Touching counts except for strict terms such as “below” and “above.” A target already reached at the baseline yields an inconclusive result.
- A baseline is the latest CoinGecko USD observation at or before the post, at most two hours old. Only later observations can trigger a hit. The general evaluator needs coverage without gaps over two hours to call a miss. The archive builder has a stricter input format and validates uninterrupted observations on the hour. Brief moves between samples can go undetected. A miss means no qualifying sample was recorded.
- An open call stays pending in this fixed archive until the evidence is refreshed. CoinGecko links provide market context. A new download may have different precision, sampling times or revised prices.

## Rebuild the published snapshot offline

1. From the repository root with Bun 1.4 or later, inspect [the saved comparisons](../examples/forecast-observations.json). Each dated record gives the source link, publication time, price rule, baseline, final observation and a count with the highest or lowest observed price and its time for each UTC day. The last day stops at the first hit if one occurred.
2. Run the tests before rebuilding. They verify status IDs against publication times, check hourly coverage and replay the thresholds against daily extremes. They also compare the generated browser file byte for byte with the saved file.
3. Regenerate [the browser file](../site/forecasts-data.js) and open [the archive](../site/forecasts.html). The build uses the saved snapshot time and makes no network requests.

```sh
bun test test/predictions.test.ts
bun run scripts/build-forecasts.ts
bun test test/predictions.test.ts
```

## Verify against private source files

The public data retains post links, public handles, dates and numerical evidence. Full post text, raw price series and provider credentials stay outside the repository. The public replay checks the saved arithmetic. It cannot recover omitted hourly prices or verify the authors' wording. Use the original links to inspect context.

For a full local cross-check, keep both input files outside the checkout.

1. Prepare a JSON object keyed by CoinGecko IDs such as `bitcoin` and `ethereum`. Each value is an array of `[Unix milliseconds, USD price]` pairs from the historical chart, covering each full measurement window and the preceding baseline hour.
2. Optionally provide a private JSON array of candidates with string fields `id`, `handle`, `postedAt` and `text`. Use the original publication timestamp in ISO format and preserve the original wording. The undated demonstration comes from its separate saved receipt.
3. Run the builder with the price path alone to compare all daily summaries. Supply the second path to compare the dated calls parsed from the private posts and graded against the hourly data. A mismatch stops the build before it writes the public file.

```sh
bun run scripts/build-forecasts.ts --verify-prices /private/prices.json
bun run scripts/build-forecasts.ts --verify-prices /private/prices.json /private/posts.json
```

For a new reviewed batch, [buildPredictionReport](../src/prediction-report.ts) takes the selected posts, chart map and an explicit snapshot date. Pass its rows, chart map and ISO snapshot time to [summarizeForecasts](../scripts/build-forecasts.ts). Check that `replayForecasts` reproduces the report before saving the numerical archive. Review changes to the source links and counts, then repeat the offline checks. The verification commands only replay the existing selection.
