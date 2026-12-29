# Moonshine Small Streaming for Stream Voice

This Windows source build adds a model to the existing Voice feature. It uses the official moonshine-voice 0.1.6 Windows x64 CPU runtime with the English Small Streaming quantized_26_11_02 model (142.5 MB). The model and packages stay in the ignored .moonshine directory. The normal packaged installer does not include them.

## Setup

Use the checkout root, 64-bit Python 3.12 and PowerShell. The first three commands are one-time local setup. They need internet access for the packages and model.

```powershell
python -m venv .moonshine
.\.moonshine\Scripts\python -m pip install moonshine-voice==0.1.6 psutil==7.2.2
.\.moonshine\Scripts\python -c "import moonshine_voice as m; m.get_model_for_language('en', m.ModelArch.SMALL_STREAMING, cache_root='.moonshine/models')"
```

Use the source deployment with ZZB_STREAM_VOICE=1 and ZZB_LISTENER_EXE pointing at Electron. In the Stream profile, open **Voice > Microphone and speed**, read the performance warning and turn on **Use Moonshine Small Streaming**. This switch is off by default. While it is on, the speech model menu shows your previous choice and is disabled. Turn the switch off to use that model again. The existing microphone switch arms Voice. Only fresh OBS and channel permission can start it. Automatic remains the default. The Test profile cannot open the Stream gate. Use the fixture below for off-air testing.

The helper verifies the eight files against desktop/moonshine-files.json before capture. It uses the virtual environment's underlying interpreter in isolated mode with project packages only. It receives 16 kHz mono float samples over a private pipe in 80 ms blocks, keeps one native stream and uses a 250 ms speech detection window. No microphone API, model download or audio file is used by the helper. A load error, timeout or backed-up queue stops listening. Recheck setup and toggle Voice to retry. Switching away, revoking permission or losing the listener discards unfinished audio. The desktop checks permission before and after inference. The server checks it again in heard().

Text changes use the talking stage, and native endpointing emits final. Small Streaming has no separate pause event or Auto's short-phrase acoustic rescoring. Check any voice actions that depend on early recognition before relying on them. The same final-only archive, saving switch, retention controls and saved-speech source restrictions apply.

## Repeat the isolated comparison

Run off air. The monitor checks the latest OBS Studio log before and during each run and aborts on a streaming start. It cannot detect a broadcast made with another app. Use an existing Electron 45.6.1 executable. The commands below assume the desktop development dependency is present. Substitute the executable path if it is elsewhere.

```powershell
Get-Content scripts/voice-fixtures.ps1 -Raw | powershell.exe -NoProfile -NonInteractive -Command -
.\.moonshine\Scripts\python scripts/voice-bench.py .\desktop\node_modules\electron\dist\electron.exe
npm.cmd test
```

The fixtures use the installed Windows David and Zira voices at three rates. The benchmark writes generated WAV files and aggregate results under .moonshine. The real engine test runs when the fixtures exist. Auto may download its normal hash-checked Transformers.js and WASM assets and revision-pinned model on the first run.

## Windows benchmark, December 27, 2026

Intel Core i7-12700KF, 20 logical processors. [Per-clip timing and resource results](moonshine-results.json). One measured run per model after tuning on this same small set. These figures describe clean synthetic speech. No isolated gameplay mic track with a known reference was identified. No user audio, mic, live connection, game or FPS measurement was involved.

| Measurement | Small Streaming | Auto English Base |
| --- | ---: | ---: |
| Whole-PC CPU average | 1.812% | 2.172% |
| Peak listener working set during scoring | 673.3 MB | 863.5 MB |
| Peak including startup | 673.3 MB | 1087.8 MB |
| Added working set over idle listener | 332.8 MB | 514.0 MB |
| Inference process working set | 316.8 MB helper | 562.0 MB renderer |
| Peak listener private commit | 418.3 MB | 641.1 MB |
| Dedicated GPU bytes observed for inference | 0 | 0 |
| First partial mean / median / max | 447 / 362 / 785 ms | 449 / 404 / 741 ms |
| First partial under 500 ms | 7/10 | 8/10 |
| Final after speech mean / median / max | 484 / 414 / 846 ms | 521 / 506 / 607 ms |
| Word error rate | 2/91 (2.20%) | 4/91 (4.40%) |
| Gaming terms recovered | 23/24 | 21/24 |

Both models received identical 16 kHz PCM paced at 128 samples per 8 ms through the actual Voice renderer, with a simulated audio source and an isolated loopback receiver in place of the bot. Hardware acceleration was disabled for the benchmark. Small used the production preload, IPC and Python helper. Automatic resolved to the existing Fast English Base q8 WASM worker. Each run used a fresh Electron process, one excluded warmup phrase, then ten phrases with at least 1.6 seconds of quiet between them, about 38.8 seconds including trailing silence. No action phrases were configured. Capture processing, the server's archive writes, OBS, game and chat costs are excluded.

Times run from the first sample above 400/32768 amplitude to the first nonempty non-final result, and from the last such sample to the last final received for that clip. All clips produced both. WER sums per-clip word edit distances on lowercase alphanumeric tokens from final text. Term recall counts exact target tokens in the corresponding clip. The 160 ms update interval with default speech detection initially averaged 557 ms to first partial. Shortening both intervals improved that mean. The small sample and tuning on the same clips limit generalization.

Windows process sampling ran about every 103 ms. CPU sums listener-tree user and kernel time divided by elapsed time and 20 logical processors. Working set sums resident bytes across the tree, including shared pages that can be counted more than once. Added usage subtracts the median of ten pre-load samples. Private commit is a separate measure. MB uses decimal units. The inference processes have different scopes because Auto shares the renderer. Windows GPU Process Memory counters were matched by inference PID. Zero means no dedicated allocations observed during scoring. Sampling can miss brief peaks. The full listener exceeded 500 MB for both models, and neither delivered every first partial within 500 ms.
