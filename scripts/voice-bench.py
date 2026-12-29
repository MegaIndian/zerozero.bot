"""Run from the checkout with the local venv. Only aggregate scores leave Electron."""
import ctypes as c
import json
import os
from pathlib import Path
import re
import statistics
import subprocess
import sys
import threading
import time

import psutil


def off_air():
    if not any(p.info["name"] == "obs64.exe" for p in psutil.process_iter(["name"])):
        return
    log = max((Path(os.environ["APPDATA"]) / "obs-studio/logs").glob("*.txt"), key=lambda f: f.stat().st_mtime)
    switches = re.findall(r"==== Streaming (Start|Stop)", log.read_text(errors="ignore"))
    if switches and switches[-1] == "Start":
        raise RuntimeError("OBS is streaming")


class Item(c.Structure):
    _fields_ = [("name", c.c_wchar_p), ("status", c.c_uint32), ("value", c.c_int64)]


pdh = c.windll.pdh
query, counter = c.c_void_p(), c.c_void_p()


def check(status):
    if status:
        raise RuntimeError(f"PDH status {status}")


check(pdh.PdhOpenQueryW(None, 0, c.byref(query)))
check(pdh.PdhAddEnglishCounterW(query, r"\GPU Process Memory(*)\Dedicated Usage", 0, c.byref(counter)))


def dedicated(pids):
    check(pdh.PdhCollectQueryData(query))
    size, count = c.c_uint32(), c.c_uint32()
    read = pdh.PdhGetFormattedCounterArrayW
    read(counter, 0x400, c.byref(size), c.byref(count), None)
    buf = c.create_string_buffer(size.value + 65536)
    size.value = len(buf)
    check(read(counter, 0x400, c.byref(size), c.byref(count), buf))
    rows = c.cast(buf, c.POINTER(Item))
    if not count.value:
        raise RuntimeError("GPU counters unavailable")
    return sum(rows[i].value for i in range(count.value)
               if rows[i].status <= 1 and int(rows[i].name.split("_")[1]) in pids)


def run(model):
    off_air()
    env = os.environ.copy()
    env.pop("ELECTRON_RUN_AS_NODE", None)
    proc = psutil.Popen([sys.argv[1], "scripts/voice-bench.mjs", model],
                        env=env, stdout=subprocess.PIPE, text=True)
    info = {}

    def collect():
        for line in proc.stdout:
            if line.startswith("BENCH "):
                info.update(json.loads(line[6:]))

    reader = threading.Thread(target=collect, daemon=True)
    reader.start()
    baseline, rows, cpu = [], [], {}
    last_check = 0
    peak = 0
    try:
        while proc.poll() is None:
            now = time.time() * 1000
            if now - last_check > 1000:
                off_air()
                last_check = now
            rss = private = engine = 0
            inference = set()
            for p in [proc] + proc.children(recursive=True):
                try:
                    with p.oneshot():
                        t = p.cpu_times()
                        cpu[p.pid] = t.user + t.system
                        mem = p.memory_info()
                        rss += mem.rss
                        private += mem.private
                        if (p.pid == info.get("renderer") if model == "auto" else p.name().lower() == "python.exe"):
                            inference.add(p.pid)
                            engine += mem.rss
                except psutil.NoSuchProcess:
                    continue
            if "renderer" in info and "begin" not in info and len(baseline) < 10:
                baseline.append(rss)
            peak = max(peak, rss)
            if info.get("begin", float("inf")) <= now <= info.get("end", 0):
                if not inference:
                    raise RuntimeError("Inference process missing")
                rows.append((now, sum(cpu.values()), rss, private, engine, dedicated(inference)))
            time.sleep(.09)
    finally:
        if proc.poll() is None:
            for child in proc.children(recursive=True):
                try:
                    child.kill()
                except psutil.NoSuchProcess:
                    pass
            proc.kill()
        proc.wait()
        reader.join(5)
    if proc.returncode or "errors" not in info or len(rows) < 30:
        raise RuntimeError(f"{model} failed: {proc.returncode}")
    seconds = (rows[-1][0] - rows[0][0]) / 1000
    pct = (rows[-1][1] - rows[0][1]) * 100 / seconds / psutil.cpu_count()
    mb = lambda x: round(x / 1e6, 1)
    top = lambda i: max(row[i] for row in rows)
    return dict(model=model, logical=psutil.cpu_count(), seconds=round(seconds, 2), samples=len(rows),
                cpuPercent=round(pct, 3), peakMB=mb(top(2)), privateCommitMB=mb(top(3)),
                incrementalMB=mb(top(2) - statistics.median(baseline)), loadInclusiveMB=mb(peak),
                inferenceProcessMB=mb(top(4)), dedicatedBytes=top(5),
                **{k: info[k] for k in ("partial", "final", "errors", "total", "hits", "keywords")})


results = []
for model in ["moonshine-small", "auto"]:
    results.append(run(model))
    print(json.dumps(results[-1]), flush=True)
Path(".moonshine/results.json").write_text(json.dumps(results, indent=2) + "\n")
