/// <reference lib="webworker" />
/** Empreinte d'une voix, calculée sur l'appareil : le son ne quitte jamais le téléphone. */
import * as ort from 'onnxruntime-web/wasm';
import { fbank, trimSilence } from './fbank';

type Msg = { type: 'load'; base: string } | { type: 'embed'; id: number; audio: Float32Array };
let session: Promise<ort.InferenceSession> | null = null;

/** Fichier servi par l'app, gardé sur le téléphone après le premier téléchargement. */
async function file(url: string): Promise<ArrayBuffer> {
  const box = await caches.open('finpilot-voix').catch(() => null);
  const hit = await box?.match(url);
  if (hit) return hit.arrayBuffer();
  const r = await fetch(url);
  if (!r.ok) throw new Error('Could not locate voice model');
  const data = await r.arrayBuffer();
  // Fichier absent : l'hébergement répond avec la page d'accueil. On regarde le contenu, car Firebase
  // annonce aussi « text/html » pour le vrai modèle quand il le compresse.
  if (new Uint8Array(data, 0, Math.min(1, data.byteLength))[0] === 0x3c) throw new Error('Could not locate voice model');
  await box?.put(url, new Response(data.slice(0))).catch(() => {});
  return data;
}
async function load(base: string) {
  const [wasm, model] = await Promise.all([file(new URL('ort/ort-wasm-simd-threaded.wasm', base).href), file(new URL('voix/voix-proprietaire.onnx', base).href)]);
  ort.env.wasm.wasmBinary = wasm;
  ort.env.wasm.numThreads = 1;
  return ort.InferenceSession.create(model, { executionProviders: ['wasm'] });
}

self.onmessage = async (e: MessageEvent<Msg>) => {
  const m = e.data;
  try {
    if (m.type === 'load') {
      session ??= load(m.base);
      await session;
      postMessage({ type: 'ready' });
      return;
    }
    if (!session) throw new Error('Modèle non chargé');
    const x = trimSilence(m.audio);
    const { data, frames } = fbank(x);
    if (frames < 60) { postMessage({ type: 'result', id: m.id, vec: null, seconds: x.length / 16000 }); return; }
    const s = await session;
    const out = await s.run({ [s.inputNames[0]]: new ort.Tensor('float32', data, [1, frames, 80]) });
    postMessage({ type: 'result', id: m.id, vec: Array.from(out[s.outputNames[0]].data as Float32Array), seconds: x.length / 16000 });
  } catch (err) {
    if (m.type === 'load') session = null;
    postMessage({ type: 'error', id: (m as { id?: number }).id, message: String((err as Error)?.message ?? err) });
  }
};
