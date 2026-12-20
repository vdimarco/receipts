"""Build a deterministic, extension-only ZIP for Chrome's Load unpacked flow."""
import json
from pathlib import Path
from zipfile import ZipFile, ZipInfo

base = Path(__file__).resolve().parent.parent
files = """
background.js brand.svg content.css content.js inter-LICENSE.txt inter.woff2
leaderboard.html leaderboard.js manifest.json popup.html popup.js radar-content.js
radar-directory.html radar-directory.css radar-directory.js radar-directory-page.js
radar-model.js radar-roster.js radar-worker.js radar.css radar.html radar.js
ranked.js records.css
""".split()
output = base / "site/Receipts-Chrome.zip"
with ZipFile(output, "w") as archive:
    for filename in sorted(files):
        info = ZipInfo("extension/" + filename)
        info.external_attr = 0o100644 << 16
        archive.writestr(info, (base / info.filename).read_bytes())
with ZipFile(output) as archive:
    assert not archive.testzip()
    manifest = json.loads(archive.read("extension/manifest.json"))
    for script in manifest["content_scripts"]:
        assert all(name in files for name in script["js"] + script.get("css", []))
    print(f"Receipts {manifest['version']} · {len(files)} files · {output.name}")
