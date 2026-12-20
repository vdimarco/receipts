# Working on Receipts

Use Bun 1.4+ at the repo root. There are no runtime package dependencies. `bun run start` binds the extension API to 127.0.0.1 on port 8787. Serve the landing page from `site/` with a static file server supporting byte ranges to test seeking.

## Checks

- `bun run serve:live` serves the web checker on port 8080. It uses the separate database in `data/` and can start paid intake when configured. For offline HTTP checks run `bun test test/live-service.test.ts`.
- `bun run live demo` replays the stream offline, and `bun run live plan` only prints watchlist rules. For stream changes use the tests in `test/live*.test.ts` and `test/x-stream.test.ts`. `bun run scripts/bench-live.ts 1000` is a synthetic load test. The paid watch command is separate and writes to `data/live.sqlite`.

- `bun test` uses offline fixtures and loopback servers. Start with a focused file when debugging. Inspect failures before retrying.
- `bun run demo` replays archived claims offline. `bun run build:study` regenerates `site/study-data.js` from `examples/kol-results.json`. Include any generated changes with the source.
- `bun run build:leaderboard` rebuilds the expanded `site/leaderboard-data.js` from the roster, archive, four receipt examples and the public batches, including `examples/radar-counts.json`, `examples/supplement-counts.json` and `examples/financial-counts.json`. The separate January feed sample comes from `examples/feeds-2022.json`. Run `bun test test/feed-archive.test.ts` to check it. The expansion and the dated X follower counts live in `examples/expansion-counts.json` and `examples/board-reach.json`. Use `bun test test/pilot.test.ts` to replay the published comparisons offline. Keep raw X and market responses outside the repository. The `--report path/to/scores.json` option writes a separate offline board under `out/`. Never commit user reports.
- Run `bun run scripts/build-forecasts.ts` to rebuild the forecast archive from the compact observations.
- `bun run src/example-scores.ts` rebuilds both Markdown reports in `examples/` from the saved data. Review the diff after scoring changes. Preserve the historical JSON.
- `bun run typecheck` and `bun run test:browser` use optional development tools. The latter drives the real unpacked extension against a disposable local server and synthetic X markup, then opens the downloaded site offline. Set `RECEIPTS_SHOTS` to an existing directory outside the checkout to capture images.
- Run `bun run scripts/bench-api.ts` for serial, warm loopback reads or `bun run scripts/bench-scores.ts 100000` for a synthetic score index. The million-post variant uses substantially more memory.
- The CI steps live in `.github/workflows/checks.yml`. To install the optional tooling locally, run the following commands.

```sh
npm install --no-save --package-lock=false --ignore-scripts typescript@7.0.2 @types/bun@1.4.5 playwright@1.49.1
./node_modules/.bin/playwright install chromium
```

## Conventions

- Check the opt-in contribution path with `bun test test/contributions.test.ts test/review.test.ts`. The hosted process runs keyless checks of queued contributions on startup and hourly. Keep user exports and review databases under ignored `data/`.
- Test missing-chart recovery offline with `bun test test/review-recover.test.ts test/review-proof.test.ts`. The operator command `review:recover` uses one real chart reservation unless supplied a saved record. See [the recovery procedure](docs/GROWTH.md#recover-a-missing-public-chart).
- After changing publication logic, run `bun test test/publication-roundtrip.test.ts` for a two-batch rehearsal in a temporary directory. Use `python3 -B -m unittest discover -s test -p test_review_hourly.py` for held reports and refreshes. The leaderboard build also refreshes the marked homepage, leaderboard and README metrics.
- After changing published records, forecast IDs or feed IDs, run `bun run growth` to refresh the archive reader’s local exclusions. Run `bun test test/archive-model.test.ts` and `node test/archive-browser.cjs` with inert fixtures. Never include an actual user export in tests.
- Radar discovery is opt-in and keeps links local. After a snapshot roster change, run `bun run scripts/build-radar-roster.ts` and `bun test test/radar-model.test.ts` to verify the bundled exclusions.
- Keep the Manifest V3 extension build-free. Use text nodes for untrusted content. Keep provider keys on the local server. The popup and records page share `extension/records.css`.
- Keep claim interpretation in `src/claims.ts` and verdict rules in `src/verify.ts`. Missing or ambiguous evidence cannot count as a win or a loss. Preserve source references on figures.
- Use the record functions in `src/scores.ts` to change an indexed store. The server and batch grader each expect sole write access to their score file. Use `--data` or `RECEIPTS_DATA` to isolate a batch.
- The importer can incur charges. The CLI and live server can submit transactions when a wallet is configured. Use injected fixtures and disposable paths for repeatable tests.

## Coverage and publication

- Read docs/GROWTH.md before processing public contributions. Never commit raw queue exports, operator forms or decisions. New batches require the model report and an independent human approval from `bun run release audit` before staging. Never fill or sign a human declaration for an operator. The optional `review:qa --local` mode requires pinned, preinstalled models and full human review. For growth, use `reviewScope.originals` to count known edits once. Keep the published ID ledger separate. Only sanitized approved batches belong in examples/community-batches.json.
- For private operator handoff run `bun test test/review-export.test.ts test/review-authors.test.ts test/community-days.test.ts` and `node test/review-form-browser.cjs` with disposable fixtures. Use `review:export` on the original worker. Author-scoped declarations from `review:authors audit` require every decision for that author and cannot be exchanged for whole-batch approval.
- Run `bun run build:leaderboard && bun run growth && python3 scripts/package-extension.py` after changing evidence. Repackage the extension after any extension change. Keep site/Receipts-Chrome.zip byte-reproducible.
- Use `bun test test/growth.test.ts test/review.test.ts test/contributions.test.ts` for focused checks, then `bun test`, `bun run typecheck` and `bun run test:browser`. `bun run bench:growth 116700` uses offline fixtures only. Keep simulated counts separate from published metrics.
