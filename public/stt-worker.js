// Speech to text for Voice, run on this computer (transformers.js): Moonshine, made for live
// speech and quick on any processor, or Whisper (WebGPU when the computer has it).
// The library (from cdn.jsdelivr.net) and the model (from Hugging Face) are downloaded once and kept
// in the browser's cache. The library and the speech engine it loads are checked against pinned
// SHA-384 hashes before they run, so a changed copy on the CDN is refused. Audio never leaves this computer: only the text goes back.
//   in:  { type: 'load', model, device }     out: { type: 'progress', percent } / { type: 'ready', device } / { type: 'error', message }
//   in:  { type: 'audio', id, audio, fast, phrases }  out: { type: 'text', id, text, ms }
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

// The exact version of each model, so a changed one is never picked up by itself.
const REVISIONS = {
  'onnx-community/moonshine-tiny-ONNX': 'a6da1241cd305dcd64eab1edbd615f2bb9aabb95',
  'onnx-community/moonshine-base-ONNX': 'b1e9b6aae3c3c7298f10c3798393fdf38e8fbbad',
  'onnx-community/whisper-tiny.en': '794207fec2761281fe63a23a94b7e9f53a4efbc1',
  'onnx-community/whisper-base.en': '51eefc0af78b103839eda9e7e4f4186acc6517fe',
  'onnx-community/whisper-small.en': '482fb8ba081b6e906f92efe103622316b2a0cc69',
  'onnx-community/whisper-base': '27a07b4b52b3a4c5886134bb4320e93e1a4bbc7c',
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
let TensorType = null;

// ---------- "did that sound like one of your voice actions?" ----------
// Short words said alone are often written down wrong: "TNT" comes out as "Dnt" or "Tint". So the
// same model is also asked how well the sound fits each of your phrases. Measured with 16 made-up
// voices and 31 other short words ("didn't", "tent", "my craft", "keeper"): these limits found
// nearly every phrase and mistook none of the others for one. `behind`: how much worse than what
// was written down it may fit; `worst`: how badly it may fit at all. Longer is harder to mix up.
const LIMITS = { spelled: { behind: 4.5, worst: 7.5 }, short: { behind: 2.5, worst: 6 }, long: { behind: 3.5, worst: 6.5 }, words: { behind: 9, worst: 10 } };
const limitFor = (p, spelled) => LIMITS[spelled ? 'spelled' : plain(p).length < 6 ? 'short' : plain(p).length > 8 && plain(p).includes(' ') ? 'words' : 'long'];
const MIXED_UP = { t: 'dk', d: 't', k: 't', p: 'b', b: 'p', g: 'd' }; // first letters it hears as each other
const plain = (s) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/** How the model might write a phrase. */
function spellings(phrase) {
  const p = phrase.replace(/[.,!?]+$/, '').trim();
  const spelled = /^[A-Z]{2,5}$/.test(p) || /^[b-df-hj-np-tv-xz]{2,5}$/i.test(p); // TNT, GG, HP
  const cap = (s) => s[0].toUpperCase() + s.slice(1);
  const low = p.toLowerCase();
  const all = spelled ? [p.toUpperCase(), cap(low), ...[...(MIXED_UP[low[0]] ?? '')].map((c) => cap(c + low.slice(1)))] : [p, cap(p)];
  return { spelled, texts: [...new Set(all.flatMap((t) => [t, `${t}.`, `${t},`]))] };
}

/** The phrase the sound fits about as well as what was written down, or null. */
async function soundsLike(audio, text, phrases) {
  const said = plain(text);
  const count = said ? said.split(' ').length : 0;
  const want = phrases.filter((p) => plain(p) && count <= plain(p).split(' ').length + 2);
  if (!count || !want.length || want.some((p) => ` ${said} `.includes(` ${plain(p)} `))) return null;
  const { model, tokenizer, processor } = asr;
  const start = model.config.decoder_start_token_id ?? 1;
  const eos = model.config.eos_token_id ?? 2;
  const ids = (t) => tokenizer.encode(t, { add_special_tokens: false });
  const { input_values } = await processor(audio);
  const encoded = new TensorType(Object.values(await model.sessions.model.run({ input_values: input_values.ort_tensor }))[0]);
  /** Log-probability of each token at one place. */
  const logAt = (logits, place) => {
    const size = logits.dims[2];
    const row = logits.data.subarray(place * size, (place + 1) * size);
    let max = -Infinity;
    for (const v of row) if (v > max) max = v;
    let sum = 0;
    for (const v of row) sum += Math.exp(v - max);
    return (token) => row[token] - max - Math.log(sum);
  };
  const run = async (tokens) => {
    const input = [start, ...tokens];
    const { logits } = await model({ encoder_outputs: encoded, decoder_input_ids: new TensorType('int64', BigInt64Array.from(input.map(BigInt)), [1, input.length]) });
    return { logits, score: [...tokens, eos].reduce((s, token, i) => s + logAt(logits, i)(token), 0) };
  };
  const written = await run(ids(text));
  const first = logAt(written.logits, 0);
  let best = null;
  for (const phrase of want) {
    const { spelled, texts } = spellings(phrase);
    const limit = limitFor(phrase, spelled);
    for (const t of texts) {
      const tokens = ids(t);
      if (first(tokens[0]) < -limit.worst) continue; // can't get there any more: saves nearly all the work
      const { score } = await run(tokens);
      if (score >= -limit.worst && score >= written.score - limit.behind && score > (best?.score ?? -Infinity)) best = { phrase, score };
    }
  }
  return best?.phrase ?? null;
}

async function load(model, wanted) {
  const { pipeline, env, Tensor } = await importChecked();
  env.allowLocalModels = false;
  TensorType = Tensor;
  if (!asr) {
    const [mjs, wasm] = await Promise.all(Object.entries(ENGINE_SHA384).map(([name, sha]) => fetchChecked(ENGINE + name, sha)));
    // Kept for as long as the worker runs: the library loads them when it starts the model.
    env.backends.onnx.wasm.wasmPaths = {
      mjs: URL.createObjectURL(new Blob([mjs], { type: 'text/javascript' })),
      wasm: URL.createObjectURL(new Blob([wasm], { type: 'application/wasm' })),
    };
  }
  const revision = REVISIONS[model];
  if (!revision) throw new Error('Pick another speech model.');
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
        revision,
        dtype: { encoder_model: 'fp32', decoder_model_merged: 'q4' },
        progress_callback,
      });
      device = 'webgpu';
      return;
    } catch (err) {
      postMessage({ type: 'note', message: `GPU speech didn't start (${err.message}); using the CPU instead.` });
    }
  }
  asr = await pipeline('automatic-speech-recognition', model, { device: 'wasm', dtype: 'q8', revision, progress_callback });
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
      // Moonshine's own limit is 6 tokens per whole second, which cuts short phrases off ("Mine" for "Minecraft").
      const opts = m.fast ? { max_new_tokens: Math.ceil((m.audio.length / 16000) * 7) + 6 } : m.multilingual ? { task: 'transcribe' } : {};
      const out = await asr(m.audio, opts);
      let text = String(out?.text ?? '').trim();
      // Up to 3 seconds: a word or two said alone, not a whole sentence.
      if (m.fast && text && m.phrases?.length && m.audio.length <= 48000) text = (await soundsLike(m.audio, text, m.phrases).catch(() => null)) ?? text;
      postMessage({ type: 'text', id: m.id, text, ms: Math.round(performance.now() - t0) });
    }
  } catch (err) {
    postMessage({ type: 'error', message: err?.message || String(err) });
  }
};
