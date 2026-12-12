# Live run of Receipts (instructions for a Claude Code session on your computer)

Repo: github.com/vdimarco/receipts (public, main). Needs bun 1.4+.
Goal: the first live run against CoinGecko and Solana, saved as examples in the repo, plus 2 to 4 screenshots of the extension on x.com.

1. Clone the repo and run `bun test` (21 tests should pass).
2. Without a CoinGecko key (public API) unless V has put COINGECKO_API_KEY in .env himself. Never copy the key from his mail or write it into any file that git tracks.
3. Run the CLI on these real posts from 12 Dec 2026 (text as shown on X; pass --posted-at):
   - x.com/Havochl_/status/2131680778711167218, posted 2026-12-12T09:21:17Z ("$SOL mcap is at $34B", "$HYPE mcap is $18B")
   - x.com/DustsCapital/status/2131777748506919223, posted 2026-12-12T15:46:36Z (prices, 24h and 7d moves)
   - x.com/ScarlettMetaX/status/2131798493178036552, posted 2026-12-12T17:09:02Z (market update)
   - x.com/pranaycrypto/status/2131719150292640004, posted 2026-12-12T11:53:45Z ("$HYPE $60.28", "$SOL $58.05")
   Copy each post's text from the page itself, not from this note.
4. Receipts: `bun run src/keygen.ts` (devnet keypair, ignored by git), set SOLANA_KEYPAIR in .env, run one check again and confirm the explorer link opens a devnet transaction whose memo is `receipts:v1:<hash>`.
5. Save each run's out/*.result.json and out/*.calls.json under examples/ (check that no API key appears in them), and fix anything the live data shows is wrong in the parser or verdicts, with a test.
6. Start the server (`bun run src/server.ts`), load extension/ unpacked in Chrome (chrome://extensions, Developer mode, Load unpacked), open the posts above and take 2 to 4 screenshots for docs/screenshots/. Add them to the README.
7. Update the README's "Not built, or not yet run live" section to match what ran. Commit and push to main. Post nothing on X.
