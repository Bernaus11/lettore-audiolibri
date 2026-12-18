// Built-in voices (Piper), run off the main thread so the page stays responsive.
// Text -> phonemes with espeak-ng (WASM) -> audio with the ONNX voice model -> WAV.
// Voice models are downloaded once and kept in the browser's Cache Storage.

const ORT = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.18.0/dist/';
const PHON = 'https://cdn.jsdelivr.net/npm/@mintplex-labs/piper-tts-web@1.0.5/dist/piper-o91UDS6e.js';
const PW = 'https://cdn.jsdelivr.net/npm/@diffusionstudio/piper-wasm@1.0.0/build/piper_phonemize';
const HF = 'https://huggingface.co/diffusionstudio/piper-voices/resolve/main/';
const CACHE = 'piper-voci-v1';

let ort = null, createPh = null;
const sess = {}, cfg = {}, loading = {};

// it_IT-paola-medium -> it/it_IT/paola/medium/it_IT-paola-medium.onnx
function modelUrl(id) {
  const [loc, name, q] = id.split('-');
  return `${HF}${loc.split('_')[0]}/${loc}/${name}/${q}/${id}.onnx`;
}

async function libs() {
  if (!ort) {
    const m = await import(ORT + 'esm/ort.wasm.min.js');
    ort = m.InferenceSession ? m : m.default;
    ort.env.wasm.wasmPaths = ORT;
    ort.env.wasm.numThreads = 1;
  }
  if (!createPh) createPh = (await import(PHON)).createPiperPhonemize;
}

async function getFile(url, onp) {
  const c = await caches.open(CACHE);
  let r = await c.match(url);
  if (r) return r.arrayBuffer();
  r = await fetch(url);
  if (!r.ok) throw new Error('download ' + r.status);
  const total = +r.headers.get('Content-Length') || 0;
  const rd = r.body.getReader(), parts = [];
  let got = 0, last = 0;
  for (;;) {
    const { done, value } = await rd.read();
    if (done) break;
    parts.push(value); got += value.length;
    if (onp && Date.now() - last > 250) { last = Date.now(); onp(got, total); }
  }
  const blob = new Blob(parts);
  try { await c.put(url, new Response(blob, { headers: { 'Content-Type': 'application/octet-stream' } })); } catch (e) {}
  return blob.arrayBuffer();
}

function load(id) {
  if (sess[id]) return Promise.resolve();
  return loading[id] ??= (async () => {
    await libs();
    const u = modelUrl(id);
    cfg[id] = JSON.parse(new TextDecoder().decode(await getFile(u + '.json')));
    const buf = await getFile(u, (loaded, total) => postMessage({ type: 'progress', voice: id, loaded, total }));
    postMessage({ type: 'progress', voice: id, loaded: 1, total: 1, ready: true });
    sess[id] = await ort.InferenceSession.create(buf, { executionProviders: ['wasm'] });
  })().finally(() => { delete loading[id]; });
}

function phonemes(text, voice) {
  return new Promise((res, rej) => {
    let done = false;
    createPh({
      print: d => { if (done) return; done = true; try { res(JSON.parse(d).phoneme_ids); } catch (e) { rej(e); } },
      printErr: () => {},
      locateFile: u => u.endsWith('.wasm') ? PW + '.wasm' : u.endsWith('.data') ? PW + '.data' : u
    }).then(m => {
      m.callMain(['-l', voice, '--input', JSON.stringify([{ text }]), '--espeak_data', '/espeak-ng-data']);
      setTimeout(() => { if (!done) { done = true; rej(new Error('fonemi non generati')); } }, 8000);
    }).catch(rej);
  });
}

function wav(pcm, rate) {
  const n = pcm.length, v = new DataView(new ArrayBuffer(44 + n * 2));
  const s = (o, t) => { for (let i = 0; i < t.length; i++) v.setUint8(o + i, t.charCodeAt(i)); };
  s(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); s(8, 'WAVE'); s(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  s(36, 'data'); v.setUint32(40, n * 2, true);
  for (let i = 0, p = 44; i < n; i++, p += 2) { const x = Math.max(-1, Math.min(1, pcm[i])); v.setInt16(p, x < 0 ? x * 32768 : x * 32767, true); }
  return v.buffer;
}

async function synth(id, text, len) {
  await load(id);
  const c = cfg[id];
  const ids = await phonemes(text, c.espeak.voice);
  const L = BigInt64Array.from(ids, x => BigInt(x));
  const feeds = {
    input: new ort.Tensor('int64', L, [1, L.length]),
    input_lengths: new ort.Tensor('int64', BigInt64Array.from([BigInt(L.length)]), [1]),
    scales: new ort.Tensor('float32', Float32Array.from([c.inference.noise_scale, c.inference.length_scale * len, c.inference.noise_w]), [3])
  };
  if (c.speaker_id_map && Object.keys(c.speaker_id_map).length) feeds.sid = new ort.Tensor('int64', BigInt64Array.from([0n]), [1]);
  const out = await sess[id].run(feeds);
  return wav(out.output.data, c.audio.sample_rate);
}

async function stored() {
  const c = await caches.open(CACHE);
  return (await c.keys()).map(r => r.url).filter(u => u.endsWith('.onnx')).map(u => decodeURIComponent(u.split('/').pop()).replace(/\.onnx$/, ''));
}

async function remove(id) {
  const c = await caches.open(CACHE), u = modelUrl(id);
  await c.delete(u); await c.delete(u + '.json');
  delete sess[id]; delete cfg[id];
}

// One synthesis at a time: the ONNX session is not meant for parallel runs.
let chain = Promise.resolve();
const reply = (id, p) => p.then(r => postMessage({ id, ...r }, r.wav ? [r.wav] : [])).catch(e => postMessage({ id, type: 'error', message: String(e && e.message || e) }));

onmessage = ({ data: m }) => {
  if (m.type === 'synth') chain = chain.then(() => reply(m.id, synth(m.voice, m.text, m.len || 1).then(w => ({ type: 'audio', wav: w }))));
  else if (m.type === 'load') reply(m.id, load(m.voice).then(() => ({ type: 'loaded' })));
  else if (m.type === 'list') reply(m.id, stored().then(v => ({ type: 'stored', voices: v })));
  else if (m.type === 'remove') reply(m.id, remove(m.voice).then(() => ({ type: 'removed' })));
};
