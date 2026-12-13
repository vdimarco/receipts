"""Generate the narration with kokoro-onnx and the Kokoro v1.0 English voice pack."""
import sys
from pathlib import Path
import soundfile as sf
from kokoro_onnx import Kokoro
folder = Path(sys.argv[1])
engine = Kokoro(str(folder/'kokoro-v1.0.int8.onnx'),str(folder/'voices-v1.0.bin'))
lines = [
 "This post on X says Bitcoin gained one point seven percent in a day.",
 "With Receipts running in Chrome, look at the colors on that first line.",
 "Green means the price was close. Hover over the red percentage to check the gain.",
 "Coin Gecko shows five point one percent for the same day.",
 "Here's another post. See the green highlight on sixty dollars and twenty-eight cents?",
 "The tooltip shows the price when the post went up, and where it came from.",
 "Scroll down for the full list of sources, right under the post.",
 "Try Receipts on X. The setup guide is on GitHub."
]
for i,line in enumerate(lines):
 audio,sr=engine.create(line,voice='af_heart',speed=1.03,lang='en-us')
 print(i,len(audio)/sr,flush=True)
 sf.write(folder/f'take{i}.wav',audio,sr)
