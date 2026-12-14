// Speech to text for AI auto-Predictions, run on this computer with Whisper
// (transformers.js; WebGPU when the computer has it, otherwise WebAssembly on the CPU).
// The library (from cdn.jsdelivr.net) and the model (from Hugging Face) are downloaded once and kept
// in the browser's cache. The library and the speech engine it loads are checked against pinned
// SHA-384 hashes before they run, so a changed copy on the CDN is refused. Audio never leaves this computer: only the text goes back.
//   in:  { type: 'load', model, device }     out: { type: 'progress', percent } / { type: 'ready', device } / { type: 'error', message }
//   in:  { type: 'audio', id, at, audio }    out: { type: 'text', id, at, text, ms }
const LIB = 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.3.2/dist/transformers.min.js';
// openssl dgst -sha384 -binary transformers.min.js | openssl base64 -A  (the npm package's own file)
const LIB_SHA384 = 'xFDNfwR3J/vPYzGjMr1VSM8LHIcA+ii2Ha4x+6WAuISKpT9I0dxgF/mVQW+I0kSd';

// The speech engine (onnxruntime-web) this version of the library asks for. The library would download
// these by itself without checking them. Same command, on the files in that npm package's dist folder;
// change both lists together.
const ENGINE = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.0-dev.20260914-8d85527a0/dist/';
const ENGINE_SHA384 = {
  'ort-wasm-simd-threaded.asyncify.mjs': 'ik7L7J2uXfXmGuWHh3yOUDPpUslz/dJjcvZgdX5hcItLjxlkEpUF7mpCcATr3Dg8',
  'ort-wasm-simd-threaded.asyncify.wasm': 'JuzrCV6BUmTUbsgNhgU94qo0vZ4l3w0VqgQAKPm0La2hXL9kmv8P9pGenfsWJY9c',
};

/** Downloads a file and gives it back only when it is exactly the expected one. */
async function fetchChecked(link, sha384) {
  const res = await fetch(link, { cache: 'force-cache' });
  if (!res.ok) throw new Error(`Could not download the speech library (HTTP ${res.status}). Check the internet connection.`);
  const code = await res.arrayBuffer();
  const hash = btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.digest('SHA-384', code))));
  if (hash !== sha384) throw new Error('The speech library downloaded from the CDN was not the expected file, so it was not run.');
  return code;
}

async function importChecked() {
  const code = await fetchChecked(LIB, LIB_SHA384);
  const url = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }));
  try {
    return await import(url);
  } finally {
    URL.revokeObjectURL(url);
  }
}

let asr = null;
let device = 'wasm';

async function load(model, wanted) {
  const { pipeline, env } = await importChecked();
  env.allowLocalModels = false;
  if (!asr) {
    const [mjs, wasm] = await Promise.all(Object.entries(ENGINE_SHA384).map(([name, sha]) => fetchChecked(ENGINE + name, sha)));
    // Kept for as long as the worker runs: the library loads them when it starts the model.
    env.backends.onnx.wasm.wasmPaths = {
      mjs: URL.createObjectURL(new Blob([mjs], { type: 'text/javascript' })),
      wasm: URL.createObjectURL(new Blob([wasm], { type: 'application/wasm' })),
    };
  }
  const files = new Map();
  const progress_callback = (p) => {
    if (p.status === 'progress' && p.total) {
      files.set(p.file, [p.loaded, p.total]);
      let loaded = 0;
      let total = 0;
      for (const [l, t] of files.values()) { loaded += l; total += t; }
      postMessage({ type: 'progress', percent: Math.round((loaded / total) * 100) });
    }
  };
  if (wanted === 'webgpu') {
    try {
      asr = await pipeline('automatic-speech-recognition', model, {
        device: 'webgpu',
        dtype: { encoder_model: 'fp32', decoder_model_merged: 'q4' },
        progress_callback,
      });
      device = 'webgpu';
      return;
    } catch (err) {
      postMessage({ type: 'note', message: `GPU speech didn't start (${err.message}); using the CPU instead.` });
    }
  }
  asr = await pipeline('automatic-speech-recognition', model, { device: 'wasm', dtype: 'q8', progress_callback });
  device = 'wasm';
}

onmessage = async (e) => {
  const m = e.data;
  try {
    if (m.type === 'load') {
      await load(m.model, m.device);
      postMessage({ type: 'ready', device });
    } else if (m.type === 'audio') {
      if (!asr) return;
      const t0 = performance.now();
      const out = await asr(m.audio, m.multilingual ? { task: 'transcribe' } : {});
      postMessage({ type: 'text', id: m.id, at: m.at, text: String(out?.text ?? '').trim(), ms: Math.round(performance.now() - t0) });
    }
  } catch (err) {
    postMessage({ type: 'error', message: err?.message || String(err) });
  }
};
