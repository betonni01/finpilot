/**
 * Mode Sortie : l'enregistrement et l'alerte vivent ici, hors des écrans, pour continuer quand on change de page.
 * L'alerte réessaie jusqu'à avoir la réponse du serveur. Elle n'est « envoyée » que lorsque le serveur l'a dit.
 */
import { useSyncExternalStore } from 'react';
import { db, uid } from '../db/db';
import { getKey, isVaultOn } from '../db/secure';
import { addPiece, odb, outingKey, tidyOutings, type Gap } from '../db/outings';
import { cancelAlert, closeAlert, moveAlert, pushAlert, readAlert, type Close, type Place, type ServerAlert } from '../sync/alerts';
import { ApiError } from '../sync/sync';

export type Phase = 'idle' | 'starting' | 'on';
/** sending : première tentative ; waiting : pas encore partie, on réessaie ; sent : reçue par le serveur ; refused : à corriger à la main ;
 *  undoing : annulation en cours sans réponse ; undone : rien n'était parti ; late : trop vieille, jamais partie. */
export type AlertStep = 'sending' | 'waiting' | 'sent' | 'refused' | 'undoing' | 'undone' | 'late';
export interface AlertInfo { key: string; at: number; step: AlertStep; why?: string; server?: ServerAlert; how?: Close; closing?: boolean }
export interface OutingState { phase: Phase; since: number; rec: string | null; /** pourquoi ça n'enregistre pas */ problem: string | null; gaps: number; black: boolean; place: Place | null; /** la position est refusée ou introuvable */ lost: string | null; alert: AlertInfo | null }

let st: OutingState = { phase: 'idle', since: 0, rec: null, problem: null, gaps: 0, black: false, place: null, lost: null, alert: null };
const subs = new Set<() => void>();
function set(p: Partial<OutingState>) { st = { ...st, ...p }; subs.forEach((f) => f()); }
function setAlert(p: Partial<AlertInfo>) { if (st.alert) set({ alert: { ...st.alert, ...p } }); }
export const outing = () => st;
export const useOuting = () => useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f); }; }, outing);
export const setBlack = (black: boolean) => set({ black });

// ------------------------------------------------------------------ enregistrement
const MAX_MS = 12 * 3600e3;
const PIECE_MS = 5000;
const TYPES = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus'];
let recorder: MediaRecorder | null = null;
let stream: MediaStream | null = null;
let chain: Promise<void> = Promise.resolve();
let beat = 0;
let lock: { release: () => Promise<void> } | null = null;
let hiddenAt = 0;
let gaps: Gap[] = [];

async function holdScreen() {
  try {
    const l = await (navigator as Navigator & { wakeLock?: { request: (t: 'screen') => Promise<{ release: () => Promise<void> }> } }).wakeLock?.request('screen');
    if (st.phase === 'on') lock = l ?? null; else l?.release().catch(() => {});
  } catch { /* refusé (batterie faible) */ }
}
function onVisible() {
  if (document.visibilityState !== 'visible') { hiddenAt = Date.now(); return; }
  void holdScreen();
  if (recorder && hiddenAt && Date.now() - hiddenAt > 3000 && st.rec) {
    gaps.push({ from: hiddenAt, to: Date.now() });
    set({ gaps: gaps.length });
    void odb.outings.update(st.rec, { gaps: [...gaps] });
  }
  hiddenAt = 0;
}
/** Une autre écoute s'arrête et rend le micro à « Pito » : pendant une sortie, il reste en pause. */
const keepPaused = (e: Event) => { if (st.phase === 'on' && !(e as CustomEvent).detail) setTimeout(() => { if (st.phase === 'on') pausePito(true); }, 0); };
const pausePito = (on: boolean) => window.dispatchEvent(new CustomEvent('finpilot-wake-pause', { detail: on }));

function lostMic(problem: string) {
  if (st.phase === 'idle') return;
  try { recorder?.stop(); } catch { /* déjà arrêté */ }
  recorder = null;
  stream?.getTracks().forEach((t) => t.stop()); stream = null;
  set({ problem });
}

async function record() {
  if (typeof MediaRecorder === 'undefined' || !navigator.mediaDevices?.getUserMedia) throw new Error('Ce navigateur ne sait pas enregistrer.');
  const key = await outingKey();
  const free = await navigator.storage?.estimate?.().catch(() => undefined);
  if (free?.quota && free.quota - (free.usage ?? 0) < 30e6) throw new Error('Il ne reste presque plus de place sur ce téléphone.');
  try { stream = await navigator.mediaDevices.getUserMedia({ audio: { noiseSuppression: false, echoCancellation: false, autoGainControl: true } }); }
  catch (e) { throw new Error((e as Error).name === 'NotFoundError' ? 'Aucun micro trouvé.' : 'Le micro est refusé. Autorise-le pour FinPilot dans les réglages du navigateur.'); }
  if (outing().phase !== 'starting') { stream.getTracks().forEach((t) => t.stop()); stream = null; return; }
  const type = TYPES.find((t) => { try { return MediaRecorder.isTypeSupported(t); } catch { return false; } });
  const r = new MediaRecorder(stream, { ...(type ? { mimeType: type } : {}), audioBitsPerSecond: 32000 });
  const rec = uid(); const t0 = Date.now(); let n = 0; let size = 0;
  gaps = [];
  await odb.outings.put({ id: rec, startedAt: new Date(t0).toISOString(), endedAt: null, ms: 0, size: 0, mime: (r.mimeType || type || 'audio/webm').split(';')[0], gaps: [], keep: false, alertAt: null });
  r.ondataavailable = (e) => {
    if (!e.data.size) return;
    const i = n++;
    chain = chain.then(async () => {
      const bytes = new Uint8Array(await e.data.arrayBuffer());
      size += bytes.length;
      await addPiece(rec, i, bytes, key, { size, ms: Date.now() - t0 });
    }).catch(() => { if (recorder === r) lostMic('L\'enregistrement s\'est arrêté : plus de place sur ce téléphone. Ce qui précède est gardé.'); });
  };
  r.onerror = () => { if (recorder === r) lostMic('L\'enregistrement s\'est arrêté. Ce qui précède est gardé.'); };
  stream.getAudioTracks()[0].onended = () => { if (recorder === r) lostMic('Le micro a été coupé, par un appel ou une autre application. Ce qui précède est gardé.'); };
  recorder = r;
  r.start(PIECE_MS);
  set({ rec });
}

export async function startOuting() {
  if (st.phase !== 'idle') return;
  set({ phase: 'starting', problem: null, gaps: 0, rec: null, since: Date.now() });
  window.dispatchEvent(new Event('finpilot-listen-stop')); // d'abord : l'arrêt d'un mode rendrait le micro à « Pito »
  pausePito(true);
  let problem: string | null = null;
  try { await record(); } catch (e) { problem = (e as Error).message; }
  if (outing().phase !== 'starting') return;
  set({ phase: 'on', problem });
  window.addEventListener('finpilot-wake-pause', keepPaused);
  document.addEventListener('visibilitychange', onVisible);
  void holdScreen(); void locate(false);
  beat = window.setInterval(() => {
    if (Date.now() - st.since > MAX_MS) { void stopOuting(); return; }
    // Sans geste, l'app se verrouillerait pendant la sortie.
    if (document.visibilityState === 'visible') window.dispatchEvent(new Event('finpilot-activity'));
    if (!st.place || Date.now() - st.place.at > 120e3) void locate(false);
  }, 30e3);
}

export async function stopOuting() {
  if (st.phase === 'idle') return;
  const { rec, since } = st;
  const r = recorder; recorder = null;
  set({ phase: 'idle', black: false, rec: null });
  clearInterval(beat);
  window.removeEventListener('finpilot-wake-pause', keepPaused);
  document.removeEventListener('visibilitychange', onVisible);
  lock?.release().catch(() => {}); lock = null;
  if (r && r.state !== 'inactive') await new Promise<void>((res) => { r.addEventListener('stop', () => res(), { once: true }); try { r.stop(); } catch { res(); } });
  stream?.getTracks().forEach((t) => t.stop()); stream = null;
  pausePito(false);
  await chain;
  if (rec) await odb.outings.update(rec, { endedAt: new Date().toISOString(), ms: Date.now() - since });
}

// ------------------------------------------------------------------ position
let locating: Promise<Place | null> | null = null;
export function locate(precise: boolean): Promise<Place | null> {
  if (!navigator.geolocation) { set({ lost: 'Ce navigateur ne donne pas la position.' }); return Promise.resolve(null); }
  if (locating && !precise) return locating;
  const p = new Promise<Place | null>((res) => navigator.geolocation.getCurrentPosition(
    (g) => { const place = { lat: g.coords.latitude, lon: g.coords.longitude, accuracy: g.coords.accuracy, at: Math.min(Date.now(), g.timestamp || Date.now()) }; set({ place, lost: null }); res(place); },
    (e) => { set({ lost: e.code === 1 ? 'La position est refusée. Autorise-la pour FinPilot dans les réglages du navigateur.' : 'La position est introuvable pour l\'instant.' }); res(null); },
    { enableHighAccuracy: precise, timeout: precise ? 25e3 : 20e3, maximumAge: precise ? 0 : 60e3 },
  )).finally(() => { if (locating === p) locating = null; });
  locating = p;
  return p;
}

// ------------------------------------------------------------------ alerte
const PENDING = 'alert-pending';
const LATE_MS = 15 * 60e3;
let run = 0;
let abort: AbortController | null = null;
let wake: (() => void) | null = null;
const pause = (ms: number) => new Promise<void>((res) => { const t = setTimeout(res, ms); wake = () => { clearTimeout(t); res(); }; });
if (typeof window !== 'undefined') window.addEventListener('online', () => wake?.());
/** Gardé sur le téléphone : après un rechargement, l'alerte reprend et « C'était une erreur » reste possible. */
const remember = (key: string | null, at = 0, how?: Close, sent?: number) => Promise.resolve(key ? db.meta.put({ id: PENDING, key, at, how, sent }) : db.meta.delete(PENDING)).then(() => {}, () => {});

/** Réessayer sert-il à quelque chose ? Oui pour tout, sauf un refus clair du serveur. */
function hopeless(e: unknown): string | null {
  if (!(e instanceof ApiError)) return null;
  if (e.status === 401) return isVaultOn() && !getKey() ? null : 'Ton compte n\'est pas connecté.';
  return e.status >= 400 && e.status < 500 && ![408, 425, 429].includes(e.status) ? e.message : null;
}
async function insist<T>(mine: number, f: (signal: AbortSignal) => Promise<T>, onFail: () => void): Promise<T | null> {
  for (let i = 0; mine === run; i++) {
    const a = new AbortController(); abort = a;
    const t = setTimeout(() => a.abort(), 30e3);
    try { return await f(a.signal); }
    catch (e) {
      if (mine !== run) return null;
      const why = hopeless(e);
      if (why) { setAlert({ step: 'refused', why }); return null; }
      onFail();
    } finally { clearTimeout(t); }
    await pause(Math.min(15e3, 2000 + i * 1000));
  }
  return null;
}

/** L'appui. Tout part d'ici : aucune question, aucun son. */
export function sendAlert() {
  const a = st.alert;
  if (a && (a.step === 'sending' || a.step === 'waiting')) { wake?.(); return; }
  const key = uid();
  set({ alert: { key, at: Date.now(), step: 'sending' } });
  void remember(key, Date.now());
  if (st.rec) void odb.outings.update(st.rec, { alertAt: new Date().toISOString(), keep: true });
  void deliverAlert(key);
}
async function deliverAlert(key: string) {
  const mine = ++run; abort?.abort(); wake?.();
  const precise = locate(true);
  const server = await insist(mine, (signal) => pushAlert(key, st.place, signal), () => setAlert({ step: 'waiting' }));
  if (!server || mine !== run) return;
  setAlert({ step: 'sent', server }); void remember(key, st.alert?.at, undefined, server.id);
  void precise.then(async (p) => { if (!p || mine !== run) return; const s = await moveAlert(server.id, p); if (mine === run) setAlert({ server: s }); }).catch(() => {});
  void follow(mine, server.id);
}
/** Suit l'alerte : ce qui est parti, si le contact l'a vue, et la position qui change. */
async function follow(mine: number, id: number) {
  const t0 = Date.now(); let moved = Date.now();
  while (mine === run && st.alert?.server?.status === 'active' && Date.now() - t0 < 6 * 3600e3) {
    const age = Date.now() - t0;
    await pause(age < 60e3 ? 4000 : 20e3);
    if (mine !== run) return;
    if (st.phase === 'on' || location.hash.startsWith('#/sortie')) window.dispatchEvent(new Event('finpilot-activity'));
    try {
      let s: ServerAlert | null = null;
      if (Date.now() - moved > (age < 600e3 ? 30e3 : 120e3)) { moved = Date.now(); const p = await locate(true); if (p) s = await moveAlert(id, p); }
      s ??= await readAlert(id);
      if (mine === run) setAlert({ server: s });
    } catch { /* réseau : au prochain tour */ }
  }
}
/** « C'était une erreur » ou « Je suis en sécurité ». */
export async function endAlert(how: Close) {
  const a = st.alert;
  if (!a || a.closing) return;
  if (a.server) {
    setAlert({ closing: true });
    try { const server = await closeAlert(a.server.id, how); ended(server); setAlert({ closing: false }); }
    catch (e) { setAlert({ closing: false }); throw e; }
    return;
  }
  await undo(a.key, a.at, how);
}
function ended(server: ServerAlert) {
  const mine = ++run; wake?.();
  setAlert({ step: 'sent', server }); void remember(null);
  // Ce qui est parti pour prévenir de la fin (e-mail, notification) se sait quelques secondes après.
  setTimeout(() => { if (mine === run) void readAlert(server.id).then((s) => { if (mine === run) setAlert({ server: s }); }).catch(() => {}); }, 6000);
}
/** Sans réponse du serveur, on ne sait pas si l'appui est arrivé : on le lui demande, jusqu'à avoir la réponse. */
async function undo(key: string, at: number, how: Close) {
  const mine = ++run; abort?.abort(); wake?.();
  setAlert({ step: 'undoing', how });
  await remember(key, at, how);
  const r = await insist(mine, () => cancelAlert(key, how), () => {});
  if (!r || mine !== run) return;
  if (r.status === 'none') { void remember(null); setAlert({ step: 'undone' }); } else ended(r as ServerAlert);
}
export function clearAlert() { run++; abort?.abort(); wake?.(); void remember(null); set({ alert: null }); }

/** À l'ouverture de l'app : reprend une alerte restée sans réponse. Trop vieille, elle ne part pas toute seule. */
let resumed = false;
export async function resumeOuting() {
  if (resumed) return;
  resumed = true;
  void tidyOutings(st.rec).catch(() => {});
  const p = (await db.meta.get(PENDING).catch(() => undefined)) as { key: string; at: number; how?: Close; sent?: number } | undefined;
  if (!p || st.alert) return;
  if (p.sent) {
    const server = await readAlert(p.sent).catch(() => null);
    if (st.alert) return;
    if (!server) { resumed = false; return; } // réseau : la page Sortie réessaiera
    if (server.status !== 'active') { void remember(null); return; }
    set({ alert: { key: p.key, at: p.at, step: 'sent', server } });
    void follow(++run, server.id);
    return;
  }
  set({ alert: { key: p.key, at: p.at, step: 'sending' } });
  if (p.how) { void undo(p.key, p.at, p.how); return; }
  if (Date.now() - p.at > LATE_MS) { setAlert({ step: 'late' }); return; }
  void deliverAlert(p.key);
}
