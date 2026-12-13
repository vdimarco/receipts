# Does the $18B claim check out?

[Watch the demo](docs/Receipts.mp4) · 35 seconds · 1080p · Music and on-screen text

The video replays a [post on X](https://x.com/Havochl_/status/2131680778711167218) from December 12, 2026. The post put Hyperliquid’s market cap at $18B. The historical figure in the [saved check](examples/havochl.result.json) was $14.25B.

The renderer loads an excerpt into Chromium and runs the extension’s content script and CSS. A local stand-in for Chrome messaging returns the saved result. The pointer follows the positions of the marked claims. The video uses the extension’s tooltips and source list. The label “now” inside the extension means the time of the original check.

| Time | What to look for |
| --- | --- |
| 0:05 | The extension highlights claims in the post. |
| 0:10 | Hover over the red claim to see the $3.75B gap. |
| 0:15 | The Solana figure falls within 1% of the historical value. |
| 0:20 | The grey mark identifies a forecast. |
| 0:25 | Source 5 shows the historical CoinGecko request for Hyperliquid. |

## Render locally

Use Python 3.12 with Pillow, NumPy and Playwright. Install FFmpeg with libx264, fontconfig, Inter and DejaVu Sans Mono. From the repository root run the following commands.

```sh
python -m pip install pillow numpy playwright
python -m playwright install chromium
python docs/demo/render.py
```

Set CHROME to a Chromium executable to use an existing installation. The renderer replaces docs/Receipts.mp4. Use the preview argument to check the layout in /tmp/proof.jpg before rendering. Font metrics can vary by system.
