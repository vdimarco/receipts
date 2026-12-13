# Narrated walkthrough on X

[Watch the 35-second walkthrough](docs/Receipts-walkthrough.mp4) with English narration and music.

The video uses original X screenshots from the December 12 extension run. The cursor and scroll are animated. The first [post](https://x.com/DustsCapital/status/2131777748506919223) shows a 1.7% Bitcoin gain. The [saved check](examples/dusts.result.json) returned 5.1%, shown in the left caption. The second [post](https://x.com/pranaycrypto/status/2131719150292640004) shows the tooltip with the historical price and source.

To render, install Pillow, NumPy, kokoro-onnx, soundfile, FFmpeg, fontconfig, Inter and DejaVu Sans Mono. Put kokoro-v1.0.int8.onnx and voices-v1.0.bin from [Kokoro ONNX](https://github.com/thewh1teagle/kokoro-onnx/releases/tag/model-files-v1.0) in a temporary directory. Run these commands from the repository root, replacing /tmp with that directory.

```sh
python docs/demo/voice.py /tmp
python docs/demo/walkthrough.py /tmp
```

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
