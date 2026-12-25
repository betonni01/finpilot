/**
 * Verrou par la voix : Pito n'exécute une action dite à voix haute que si la voix ressemble à celle du propriétaire.
 * L'empreinte (192 nombres, pas un enregistrement) est scellée par le coffre et reste sur cet appareil, jamais synchronisée.
 * C'est un filtre, pas une serrure : une voix proche, imitée ou enregistrée peut passer. Le code du coffre reste la vraie protection.
 */
import { db } from '../db/db';
import { getKey, openText, sealText } from '../db/secure';
import { cosine, to16k } from './fbank';

const ID = 'voice-lock';
/** Mesuré sur 68 voix (phrases d'environ 2 s) : vers 0,45, environ 2 inconnus sur 100 passent. */
export const MATCH = 0.45;
export const PHRASE = 'Pito, c\'est bien moi';
/** Phrases d'apprentissage : naturelles, avec des sons variés, et la phrase de signature. */
export const ENROLL = [
  `Pito, c'est bien moi, tu peux enregistrer.`,
  'Je dois cinq mille francs à Koffi pour vendredi.',
  'Ajoute une dépense de deux mille francs pour le marché.',
  `Pito, c'est bien moi, et je confirme cette opération.`,
];

export const voiceLockSupported = () => !__SINGLE__ && typeof Worker !== 'undefined' && typeof WebAssembly !== 'undefined' && typeof caches !== 'undefined' && !!navigator.mediaDevices?.getUserMedia;
declare const __SINGLE__: boolean;

export async function voiceLockOn(): Promise<boolean> { return !!(await db.meta.get(ID)); }
async function readPrint(): Promise<number[] | null> {
  const row = await db.meta.get(ID);
  const k = getKey();
  if (!row?.sealed || !k) return null;
  try { return JSON.parse(openText(k, String(row.sealed))) as number[]; } catch { return null; }
}
export async function savePrint(vecs: number[][]) {
  const k = getKey();
  if (!k) throw new Error('Ouvre d\'abord ton coffre.');
  await db.meta.put({ id: ID, sealed: sealText(k, JSON.stringify(average(vecs))), at: new Date().toISOString() });
  window.dispatchEvent(new Event('finpilot-voice-prefs'));
}
export async function removePrint() { await db.meta.delete(ID); window.dispatchEvent(new Event('finpilot-voice-prefs')); }

export function average(vecs: number[][]): number[] {
  const out = new Array(vecs[0].length).fill(0) as number[];
  for (const v of vecs) { const n = Math.hypot(...v) || 1; v.forEach((x, i) => { out[i] += x / n / vecs.length; }); }
  return out.map((x) => Math.round(x * 1e5) / 1e5);
}
/** Les enregistrements se ressemblent-ils assez ? Renvoie le numéro de celui à refaire, ou -1. */
export function oddOne(vecs: number[][]): number {
  const scores = vecs.map((v, i) => cosine(v, average(vecs.filter((_, j) => j !== i))));
  const low = Math.min(...scores);
  return low < MATCH ? scores.indexOf(low) : -1;
}

// ------------------------------------------------------------------ calcul
let worker: Worker | null = null;
let ready: Promise<void> | null = null;
let seq = 0;
const waiting = new Map<number, { res: (v: { vec: number[] | null; seconds: number }) => void; rej: (e: Error) => void }>();
export function loadVoiceModel(): Promise<void> {
  if (ready) return ready;
  worker ??= new Worker(new URL('./voiceprint.worker.ts', import.meta.url), { type: 'module' });
  const w = worker;
  ready = new Promise<void>((res, rej) => {
    w.onmessage = (e) => {
      const d = e.data;
      if (d.type === 'ready') res();
      else if (d.type === 'result') { waiting.get(d.id)?.res(d); waiting.delete(d.id); }
      else if (d.type === 'error') {
        if (d.id != null) { waiting.get(d.id)?.rej(new Error(d.message)); waiting.delete(d.id); } else { ready = null; rej(new Error('Je n\'arrive pas à préparer la reconnaissance de ta voix. Vérifie ta connexion, puis réessaie.')); }
      }
    };
    w.onerror = () => { ready = null; rej(new Error('La reconnaissance de la voix ne marche pas sur ce téléphone.')); };
    w.postMessage({ type: 'load', base: document.baseURI });
  });
  return ready;
}
export async function embed(audio: Float32Array): Promise<{ vec: number[] | null; seconds: number }> {
  await loadVoiceModel();
  const id = ++seq;
  return new Promise((res, rej) => {
    const timer = setTimeout(() => { waiting.delete(id); rej(new Error('La vérification de la voix a pris trop de temps.')); }, 20000);
    waiting.set(id, { res: (v) => { clearTimeout(timer); res(v); }, rej: (e) => { clearTimeout(timer); rej(e); } });
    const copy = audio.slice();
    worker!.postMessage({ type: 'embed', id, audio: copy }, [copy.buffer]);
  });
}
export type Check = 'ok' | 'other' | 'short';
/** Est-ce la voix du propriétaire ? short : pas assez de voix pour le dire. */
export async function checkVoice(audio: Float32Array): Promise<Check> {
  const print = await readPrint();
  if (!print) return 'other';
  const { vec, seconds } = await embed(audio);
  if (!vec || seconds < 0.9) return 'short';
  return cosine(vec, print) >= MATCH ? 'ok' : 'other';
}

// ------------------------------------------------------------------ enregistrement
export interface Recording { done: Promise<Float32Array>; stop: () => void; abort: () => void }
/** Enregistre une phrase, jusqu'au silence. Le son reste en mémoire et n'est jamais gardé. */
export function record(onLevel?: (v: number) => void, onLive?: () => void, maxMs = 8000): Recording {
  let stream: MediaStream | null = null, ctx: AudioContext | null = null, node: ScriptProcessorNode | null = null;
  let over = false;
  let finish: (e?: Error) => void = () => {};
  const done = new Promise<Float32Array>((res, rej) => {
    const parts: Float32Array[] = [];
    let len = 0, rate = 16000;
    finish = (e) => {
      if (over) return;
      over = true;
      try { node?.disconnect(); } catch { /* déjà coupé */ }
      stream?.getTracks().forEach((t) => t.stop());
      ctx?.close().catch(() => {});
      if (e) { rej(e); return; }
      const all = new Float32Array(len); let o = 0;
      for (const p of parts) { all.set(p, o); o += p.length; }
      res(to16k(all, rate));
    };
    (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: { ideal: 1 }, noiseSuppression: true, echoCancellation: true, autoGainControl: true } });
        if (over) { stream.getTracks().forEach((t) => t.stop()); return; }
        ctx = new AudioContext(); await ctx.resume().catch(() => {});
        rate = ctx.sampleRate;
        node = ctx.createScriptProcessor(4096, 1, 1);
        const block = (4096 / rate) * 1000;
        let noise = 0.004, warm = 0, heard = 0, quiet = 0, total = 0;
        node.onaudioprocess = (e) => {
          if (over) return;
          const x = new Float32Array(e.inputBuffer.getChannelData(0));
          parts.push(x); len += x.length; total += block;
          let r = 0; for (const v of x) r += v * v; r = Math.sqrt(r / x.length);
          onLevel?.(Math.min(1, r * 8));
          // Les premiers instants donnent le bruit de la pièce, sauf si la personne parle déjà.
          if (warm < 3) { noise = Math.min(0.02, Math.max(noise, r)); warm++; }
          const hot = r > Math.max(0.01, noise * 2.2);
          if (hot) { heard += block; quiet = 0; } else quiet += block;
          if ((heard > 500 && quiet > 900) || total > maxMs || (heard < 200 && total > 6000)) finish();
        };
        ctx.createMediaStreamSource(stream).connect(node); node.connect(ctx.destination);
        onLive?.();
      } catch (err) {
        finish(new Error((err as DOMException)?.name === 'NotAllowedError' ? 'Accès au micro refusé : autorise-le dans les réglages du navigateur.' : 'Le micro ne répond pas. Réessaie.'));
      }
    })();
  });
  done.catch(() => {});
  return { done, stop: () => finish(), abort: () => finish(new Error('')) };
}
