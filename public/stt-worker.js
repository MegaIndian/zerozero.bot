// Speech to text for AI auto-Predictions, run on this computer with Whisper
// (transformers.js; WebGPU when the computer has it, otherwise WebAssembly on the CPU).
// The library and the model are downloaded once and kept in the browser's cache.
// Audio never leaves this computer: only the text goes back to the page.
//   in:  { type: 'load', model, device }     out: { type: 'progress', percent } / { type: 'ready', device } / { type: 'error', message }
//   in:  { type: 'audio', id, audio }        out: { type: 'text', id, text, ms }
const LIB = 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.3.2/dist/transformers.min.js';

let asr = null;
let device = 'wasm';

async function load(model, wanted) {
  const { pipeline, env } = await import(LIB);
  env.allowLocalModels = false;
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
      postMessage({ type: 'text', id: m.id, text: String(out?.text ?? '').trim(), ms: Math.round(performance.now() - t0) });
    }
  } catch (err) {
    postMessage({ type: 'error', message: err?.message || String(err) });
  }
};
