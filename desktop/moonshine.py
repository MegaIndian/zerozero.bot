"""80 ms mono float32 PCM in, one JSON response per block out. No capture or network."""
from pathlib import Path
import array
import hashlib
import json
import sys

root = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(root / ".moonshine/Lib/site-packages"))
from moonshine_voice import ModelArch, Transcriber
from moonshine_voice.transcriber import LineCompleted, LineTextChanged, Error

model = root / ".moonshine/models/download.moonshine.ai/model/small-streaming-en/quantized_26_11_02"
for name, expected in json.loads(Path(__file__).with_name("moonshine-files.json").read_text()).items():
    with (model / name).open("rb") as f:
        if hashlib.file_digest(f, "sha256").hexdigest() != expected:
            raise ValueError("Unexpected model file")

events = []


def receive(event):
    if isinstance(event, Error):
        events.append(None)
    elif isinstance(event, LineCompleted) or (isinstance(event, LineTextChanged) and not event.line.is_complete):
        line = event.line
        if line.text.strip():
            events.append(dict(number=str(line.line_id), text=line.text.strip(),
                               stage="final" if isinstance(event, LineCompleted) else "talking",
                               offset=round(line.start_time * 1000)))


with Transcriber(str(model), ModelArch.SMALL_STREAMING,
                 update_interval=0.08, options={"vad_window_duration": "0.25"}) as engine:
    with engine.create_stream() as stream:
        stream.add_listener(receive)
        stream.start()
        print("[]", flush=True)
        while len(block := sys.stdin.buffer.read(1280 * 4)) == 1280 * 4:
            stream.add_audio(array.array("f", block), 16000)
            if None in events:
                raise RuntimeError("Stream failed")
            print(json.dumps(events), flush=True)
            events.clear()
        # Discard the tail on revocation. Never flush after permission ends.
