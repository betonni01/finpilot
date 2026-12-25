/** Son → 80 bandes de fréquences (comme Kaldi), l'entrée du modèle qui reconnaît une voix. Calcul pur, testable sans navigateur. */
export const RATE = 16000;
const LEN = 400, HOP = 160, FFT = 512, MELS = 80;
const mel = (f: number) => 1127 * Math.log(1 + f / 700);

const WINDOW = Float64Array.from({ length: LEN }, (_, i) => Math.pow(0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (LEN - 1)), 0.85));
const BANKS = (() => {
  const lo = mel(20), step = (mel(RATE / 2) - lo) / (MELS + 1);
  return Array.from({ length: MELS }, (_, m) => {
    const a = lo + m * step, b = a + step, c = b + step;
    const w: [number, number][] = [];
    for (let k = 0; k < FFT / 2; k++) {
      const x = mel((k * RATE) / FFT);
      if (x > a && x < c) w.push([k, x <= b ? (x - a) / (b - a) : (c - x) / (c - b)]);
    }
    return w;
  });
})();

function fft(re: Float64Array, im: Float64Array) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const a = (-2 * Math.PI) / len;
    for (let k = 0; k < len / 2; k++) {
      const wr = Math.cos(a * k), wi = Math.sin(a * k);
      for (let i = k; i < n; i += len) {
        const j = i + len / 2;
        const xr = re[j] * wr - im[j] * wi, xi = re[j] * wi + im[j] * wr;
        re[j] = re[i] - xr; im[j] = im[i] - xi; re[i] += xr; im[i] += xi;
      }
    }
  }
}

/** Matrice trames × 80, moyenne retirée. */
export function fbank(x: Float32Array): { data: Float32Array; frames: number } {
  const frames = x.length < LEN ? 0 : 1 + Math.floor((x.length - LEN) / HOP);
  const data = new Float32Array(frames * MELS);
  const re = new Float64Array(FFT), im = new Float64Array(FFT);
  for (let f = 0; f < frames; f++) {
    re.fill(0); im.fill(0);
    let mean = 0;
    for (let i = 0; i < LEN; i++) { re[i] = x[f * HOP + i]; mean += re[i]; }
    mean /= LEN;
    for (let i = 0; i < LEN; i++) re[i] -= mean;
    for (let i = LEN - 1; i > 0; i--) re[i] -= 0.97 * re[i - 1];
    re[0] -= 0.97 * re[0];
    for (let i = 0; i < LEN; i++) re[i] *= WINDOW[i];
    fft(re, im);
    for (let m = 0; m < MELS; m++) {
      let e = 0;
      for (const [k, w] of BANKS[m]) e += w * (re[k] * re[k] + im[k] * im[k]);
      data[f * MELS + m] = Math.log(Math.max(e, 1.1920929e-7));
    }
  }
  for (let m = 0; m < MELS; m++) {
    let s = 0;
    for (let f = 0; f < frames; f++) s += data[f * MELS + m];
    s /= frames || 1;
    for (let f = 0; f < frames; f++) data[f * MELS + m] -= s;
  }
  return { data, frames };
}

/** Retire les silences du début et de la fin (et garde un petit bord). */
export function trimSilence(x: Float32Array): Float32Array {
  const n = 160;
  const e: number[] = [];
  for (let i = 0; i + n <= x.length; i += n) { let s = 0; for (let j = i; j < i + n; j++) s += x[j] * x[j]; e.push(Math.sqrt(s / n)); }
  const max = e.reduce((a, b) => Math.max(a, b), 0);
  const t = Math.max(max * 0.08, 1e-4);
  const a = e.findIndex((v) => v > t);
  if (a < 0) return new Float32Array(0);
  let b = e.length - 1;
  while (e[b] <= t) b--;
  return x.slice(Math.max(0, a * n - 800), Math.min(x.length, (b + 1) * n + 800));
}
export function cosine(a: ArrayLike<number>, b: ArrayLike<number>): number {
  let d = 0, p = 0, q = 0;
  for (let i = 0; i < a.length; i++) { d += a[i] * b[i]; p += a[i] * a[i]; q += b[i] * b[i]; }
  return p && q ? d / Math.sqrt(p * q) : 0;
}
/** Ramène à 16 kHz en moyennant (évite le repliement d'un simple saut d'échantillons). */
export function to16k(x: Float32Array, rate: number): Float32Array {
  if (rate === RATE) return x;
  const step = rate / RATE;
  const out = new Float32Array(Math.floor(x.length / step));
  for (let i = 0; i < out.length; i++) {
    const a = Math.floor(i * step), b = Math.max(a + 1, Math.min(x.length, Math.floor((i + 1) * step)));
    let s = 0;
    for (let j = a; j < b; j++) s += x[j];
    out[i] = s / (b - a);
  }
  return out;
}
