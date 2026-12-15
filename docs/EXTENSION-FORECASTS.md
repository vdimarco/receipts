# Checking a forecast on X

With the local server running and the extension enabled, open a post with a direct USD target and a deadline. A statement such as `$SOL will hit $250 within 2 hours` has both. Select **Check forecast** beside a target to look up what happened. Open **Forecast evidence** for the starting price, relevant readings, UTC timestamps and CoinGecko source.

**Hit** means an observed price met the target after publication and by the deadline. **Miss** requires coverage through the deadline with no gap over two hours. A brief crossing between samples can still go unseen. **Pending** means the window was still open at the time shown. Select **Update forecast** to check again. **Unscorable** means the evidence cannot settle the call.

The regular check detects targets locally. Its `forecasts` field sits alongside the signed result. Each click sends the same post and the target’s text offset to the loopback server at `POST /forecast`. The server parses the post again and issues at most one CoinGecko chart request. Only the mapped asset, currency and time range go to CoinGecko. Retries and refreshes require another click.

The query starts two hours before publication and ends at the earlier of the deadline and the check time. The extension limits the elapsed forecast window to 89 days to keep the chart under 90 days. It uses the [shared symbol map](../src/prediction-report.ts) and [forecast rules](../src/predictions.ts). Missing data, conflicting prices or a target already met when posted cannot earn a hit or a miss.

Forecast outcomes stay in the tab. They never change the account score, signed result, Solana memo or saved evidence files. The [archived forecasts](FORECASTS.md) are a separate snapshot.
