/** Reconnaissance vocale (navigateur ou Whisper sur l'appareil) et lecture des réponses à voix haute. */
import { db } from '../db/db';
import { cleanTranscript } from '../engine/voice';
import { endOfTalk, withoutEnd } from '../engine/endPhrase';
import { PITO_HEARD } from '../engine/pitoName';

export type Engine = 'auto' | 'browser' | 'local';
export interface VoicePrefs { id: 'voice'; enabled: boolean; engine: Engine; model: 'onnx-community/whisper-tiny' | 'onnx-community/whisper-base' | 'onnx-community/whisper-small'; allowRemoteModel: boolean; speak: boolean; rate: number; voiceURI?: string; vocalConfirm: boolean; continuous: boolean; /** mode Discret : aucun montant dit à haute voix */ discreet?: boolean;
  /** l'app écoute son nom (« Pito ») tant qu'elle est ouverte à l'écran */ wake: boolean }
export const DEFAULT_VOICE: VoicePrefs = { id: 'voice', enabled: true, engine: 'auto', model: 'onnx-community/whisper-tiny', allowRemoteModel: true, speak: true, rate: 1, vocalConfirm: true, continuous: false, wake: false };
/** Nom de l'assistant. */
export const ASSISTANT_NAME = 'Pito';
/** Gardé ici pour que rien ne puisse être lu à haute voix en l'oubliant : speak() le vérifie toujours. */
let discreet = false;
export async function getVoicePrefs(): Promise<VoicePrefs> { const p: VoicePrefs = { ...DEFAULT_VOICE, ...((await db.meta.get('voice')) as Partial<VoicePrefs> | undefined) }; discreet = !!p.discreet; return p; }
const SEEN = 'Le détail est à l\'écran.';
/** Mode Discret : les phrases qui portent un montant ne sont pas dites. */
export function hush(text: string): string {
  const money = /\d[\d\s\u00a0\u202f.,]*(?:f\b|fcfa|cfa|francs?|euros?|€|dollars?|\$|£|livres|mille|millions?|pour ?cent|%)|\d{3,}|\d[\s\u00a0\u202f.]\d{3}/i;
  const parts = text.match(/[^.!?…]+(?:[.!?…]+(?=\s|$)|$|[.](?=\d))/g) ?? [text];
  // « 1.500 F » ou « 2.5 » : un point entre deux chiffres ne finit pas la phrase.
  const whole: string[] = [];
  for (const p of parts) { const prev = whole[whole.length - 1]; if (prev && /\d\.$/.test(prev) && /^\d/.test(p)) whole[whole.length - 1] = prev + p; else whole.push(p); }
  let told = false;
  return whole.map((p) => p.trim()).filter(Boolean).map((p) => { if (!money.test(p)) return p; if (told) return ''; told = true; return SEEN; }).filter(Boolean).join(' ');
}
export async function setVoicePrefs(p: Partial<VoicePrefs>) {
  await db.meta.put({ ...(await getVoicePrefs()), ...p });
  if (p.discreet !== undefined) discreet = p.discreet;
  if (typeof window !== 'undefined') window.dispatchEvent(new Event('finpilot-voice-prefs'));
}

declare const __SINGLE__: boolean;
// ------------------------------------------------------------------ reconnaissance du navigateur
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type SR = any;
const SRClass = (): SR | null => (typeof window === 'undefined' ? null : (window as SR).SpeechRecognition || (window as SR).webkitSpeechRecognition || null);
export const browserSttSupported = () => !!SRClass();
const isAndroid = () => typeof navigator !== 'undefined' && /Android/i.test(navigator.userAgent);
export const localSttSupported = () => !__SINGLE__ && typeof Worker !== 'undefined' && typeof WebAssembly !== 'undefined' && !!navigator.mediaDevices?.getUserMedia;
export const micSupported = () => browserSttSupported() || localSttSupported();

export interface Listener { stop(): void; abort(): void }
export interface ListenHandlers { /** plus un mot depuis une minute : le texte est gardé, à la personne de dire si c'est fini */ onAsleep?: (t: string) => void; onPartial?: (t: string) => void; onFinal: (t: string, alternatives?: string[]) => void; onError: (msg: string) => void; onState?: (s: 'listening' | 'processing' | 'loading' | 'idle') => void; onLevel?: (v: number) => void; /** son de la phrase, seulement quand l'écoute se fait sur l'appareil */ onAudio?: (x: Float32Array) => void; onProgress?: (pct: number, file?: string) => void; onHint?: (t: string) => void }

const ERRORS: Record<string, string> = {
  'not-allowed': "Accès au micro refusé : autorise-le dans les réglages du navigateur.", 'service-not-allowed': "Reconnaissance vocale indisponible dans ce navigateur.",
  'no-speech': "Je n'ai rien entendu. Réessaie en parlant près du micro.", network: 'La reconnaissance du navigateur nécessite Internet. Active la reconnaissance privée sur l\'appareil pour un usage hors ligne.',
  'audio-capture': 'Aucun micro détecté.', aborted: '',
};

// Le navigateur n'accepte qu'une écoute à la fois. Si on en ouvre une pendant que la précédente (l'écoute de « Pito »)
// se ferme encore, Chrome répond « network » et l'app disait à tort « pas connecté ». On attend donc qu'elle soit finie.
let lastEnded: Promise<void> = Promise.resolve();
/** Note cette écoute comme la courante ; renvoie l'attente de la fin de la précédente (800 ms au plus). */
let running = 0; // écoutes démarrées et pas encore finies
function track(r: SR): Promise<void> | null {
  const before = running > 0 ? Promise.race([lastEnded, new Promise<void>((res) => setTimeout(res, 800))]) : null;
  let done: () => void = () => {};
  lastEnded = new Promise<void>((res) => { done = res; });
  r.addEventListener?.('start', () => { running++; });
  r.addEventListener?.('end', () => { running = Math.max(0, running - 1); done(); });
  setTimeout(() => done(), 1500); // au pire, on n'attend pas plus
  return before;
}
/** Démarre tout de suite si rien n'écoute (le téléphone garde le geste de l'utilisateur), sinon après la fin de l'autre. */
function startWhenFree(before: Promise<void> | null, go: () => void) {
  if (before) before.then(go); else go();
}
const networkMessage = () => (typeof navigator !== 'undefined' && navigator.onLine === false
  ? ERRORS.network
  : "Le service d'écoute du navigateur ne répond pas pour l'instant. Touche le micro pour réessayer, ou écris ta phrase.");

/**
 * Le service d'écoute du navigateur est parfois indisponible sur un téléphone (Chrome Android passe par l'appli Google,
 * absente, désactivée ou bloquée) : il répond « network » alors qu'Internet marche. En mode automatique, on bascule
 * alors sur la reconnaissance de l'appareil (Whisper) pour le reste de la session.
 */
// Retenu sur l'appareil 3 jours : on ne refait pas attendre la personne à chaque ouverture, puis on réessaie Google.
const BROKEN_KEY = 'finpilot-stt-broken';
let browserBroken = (() => { try { return Date.now() - Number(localStorage.getItem(BROKEN_KEY) || 0) < 3 * 864e5; } catch { return false; } })();
function markBroken() { browserBroken = true; try { localStorage.setItem(BROKEN_KEY, String(Date.now())); } catch { /* stockage indisponible */ } }
export const browserSttBroken = () => browserBroken;

/**
 * Quand une écoute se termine-t-elle ?
 * - end : seulement quand la personne dit « j'ai fini » ou « c'est tout » (ou touche le bouton). Un silence ne suffit jamais.
 * - sans end : une réponse courte à une question de Pito (« oui », un montant) ; elle finit après un petit silence.
 */
export interface Until { end?: boolean; /** déjà entendu juste avant (« Pito, note 500… ») */ seed?: string; /** la réponse est complète : inutile d'attendre plus */ complete?: (t: string) => boolean }
const GRACE = 650;      // après « c'est tout » : laisse la place à « … ce que j'ai dépensé »
const SHORT = 1100;     // réponse complète
const ANSWER = 2400;    // réponse pas encore comprise : la personne cherche ses mots
const ASLEEP = 60_000;  // plus un mot depuis une minute : « Tu as fini ? »
const NOBODY = 20_000;  // rien dit du tout

/** Décide de la fin d'après le texte entendu. Commun à l'écoute du navigateur et à celle de l'appareil. */
function ending(u: Until, h: ListenHandlers, text: () => string, finish: () => void, nobody: () => void) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const set = (ms: number, f: () => void) => { clearTimeout(timer); timer = setTimeout(f, ms); };
  const check = () => {
    const t = text();
    if (!t) { set(u.end ? NOBODY : 9000, nobody); return; }
    if (endOfTalk(t) !== null) return set(GRACE, finish);
    if (u.complete?.(t)) return set(SHORT, finish);
    if (!u.end) return set(ANSWER, finish);
    set(ASLEEP, () => { if (h.onAsleep) h.onAsleep(text()); else finish(); });
  };
  return { check, clear: () => clearTimeout(timer) };
}

function listenBrowser(h: ListenHandlers, onBroken?: () => boolean, u: Until = {}): Listener {
  const C = SRClass();
  let r: SR = null;
  // kept : ce qui a été dit avant la dernière pause. Sur Android, Google ferme l'écoute à chaque pause : on la rouvre et on ajoute la suite.
  let kept = u.seed?.trim() ?? '', final = '', interim = '', done = false, cancelled = false, userStop = false, fails = 0, silence = false;
  let segments: string[][] = [];
  let again: ReturnType<typeof setTimeout> | undefined;
  const text = () => [kept, final, interim].map((x) => x.trim()).filter(Boolean).join(' ');
  const close = () => { done = true; clock.clear(); clearTimeout(again); try { r?.abort(); } catch { /* déjà fermée */ } };
  const finish = () => {
    if (done) return;
    const raw = text();
    const alone = !kept && segments.length === 1 && !interim.trim();
    close();
    h.onState?.('idle');
    const t = cleanTranscript(withoutEnd(raw));
    if (!t) { h.onError(ERRORS['no-speech']); return; }
    const alts = alone ? segments[0].map((x) => cleanTranscript(withoutEnd(x))).filter(Boolean) : [];
    h.onFinal(t, alts.length > 1 ? [t, ...alts.filter((a) => a !== t)] : undefined);
  };
  const clock = ending(u, h, text, finish, finish);
  const run = () => {
    if (done || cancelled) return;
    const rec = new C(); r = rec;
    const settled = track(rec);
    // Continu sur ordinateur : Chrome coupe souvent la phrase au premier silence si continuous est faux.
    // Sur Android, le mode continu de Chrome renvoie souvent du silence (aucun texte) : une phrase à la fois.
    rec.lang = 'fr-FR'; rec.interimResults = true; rec.continuous = !isAndroid();
    // Plusieurs propositions : si la première n'a pas de sens (« zen 500 »), une autre peut en avoir (« zém 500 »).
    rec.maxAlternatives = 3;
    silence = false;
    rec.onresult = (e: SR) => {
      if (done || rec !== r) return;
      fails = 0; interim = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const res = e.results[i];
        const t = String(res[0].transcript);
        if (res.isFinal) {
          final = (final + ' ' + t).trim();
          segments.push(Array.from({ length: Math.min(3, res.length ?? 1) }, (_, k) => String(res[k]?.transcript ?? '')));
        } else interim += t;
      }
      h.onPartial?.(text());
      clock.check();
    };
    rec.onerror = (e: SR) => {
      if (done || rec !== r) return;
      if (e.error === 'no-speech') { silence = true; return; }
      if (e.error === 'aborted') return;
      const heard = !!text();
      if (e.error === 'network' && heard && fails++ < 4) return; // une coupure de réseau au milieu : on rouvre, rien n'est perdu
      close();
      if ((e.error === 'network' || e.error === 'service-not-allowed') && !heard && onBroken?.()) return;
      const m = e.error === 'network' ? networkMessage() : ERRORS[e.error] ?? `Erreur de reconnaissance (${e.error})`;
      if (heard) { h.onAsleep?.(text()); if (h.onAsleep) return; }
      h.onState?.('idle');
      if (m) h.onError(m);
    };
    rec.onend = () => {
      if (done || cancelled || rec !== r) return;
      if (userStop) { finish(); return; }
      const t = text();
      // Sur Android, l'écoute de Google se ferme parfois sans rien rendre ni dire d'erreur : on passe sur l'écoute du téléphone.
      if (!t && !silence && isAndroid() && onBroken?.()) { close(); return; }
      if (t && (endOfTalk(t) !== null || (!u.end && u.complete?.(t)))) { finish(); return; }
      kept = t; final = ''; interim = '';
      again = setTimeout(run, fails ? 600 * fails : 80);
    };
    // Démarre seulement quand l'écoute précédente est bien fermée.
    startWhenFree(settled, () => {
      if (cancelled || done || rec !== r) return;
      try { rec.start(); } catch {
        // Encore occupée : un second essai un peu plus tard.
        setTimeout(() => { if (cancelled || done || rec !== r) return; try { rec.start(); } catch { close(); h.onState?.('idle'); h.onError('Le micro est encore occupé. Touche-le à nouveau dans un instant.'); } }, 500);
      }
    });
  };
  h.onState?.('listening');
  if (kept) h.onPartial?.(kept);
  clock.check();
  run();
  return {
    stop: () => { if (done) return; userStop = true; clock.clear(); clearTimeout(again); try { r?.stop(); } catch { finish(); } setTimeout(finish, 900); },
    abort: () => { cancelled = true; close(); },
  };
}

/** Longue demande écoutée sur l'appareil : passages transcrits un par un, micro toujours ouvert, jusqu'à « j'ai fini ». */
function listenLocalLong(h: ListenHandlers, prefs: VoicePrefs, u: Until): Listener {
  let said = u.seed?.trim() ?? '', done = false;
  let mic: LocalListener;
  const close = () => { done = true; clock.clear(); mic.abort(); };
  const finish = () => { if (done) return; close(); h.onState?.('idle'); const t = cleanTranscript(withoutEnd(said)); if (t) h.onFinal(t); else h.onError(ERRORS['no-speech']); };
  const clock = ending(u, h, () => said, finish, finish);
  h.onState?.('loading');
  const off = onModelProgress((p) => { if (typeof p.progress === 'number') h.onProgress?.(p.progress, p.file); });
  mic = hearLocal(prefs, (x) => {
    const c = cleanTranscript(x);
    if (done || !c) return;
    said = `${said} ${c}`.trim(); h.onPartial?.(said); clock.check();
  }, (why) => { if (done) return; done = true; clock.clear(); off(); h.onState?.('idle'); h.onError(ERRORS[why] ?? (typeof navigator !== 'undefined' && navigator.onLine === false ? OFFLINE_NO_MODEL : 'La reconnaissance vocale a eu un problème. Réessaie, ou tape ta phrase.')); },
  (live) => { if (done || !live) return; off(); h.onState?.('listening'); if (said) h.onPartial?.(said); clock.check(); },
  { waiting: 6, maxMs: 20_000, onLevel: h.onLevel, onAudio: h.onAudio, onVoice: () => clock.check() });
  return { stop: () => { if (done) return; clock.clear(); h.onState?.('processing'); mic.flush().then(finish, finish); }, abort: () => { if (!done) close(); } };
}

// ------------------------------------------------------------------ réveil par le nom
/** Le nom de l'assistant, tel que la dictée l'écrit. */
export const WAKE = new RegExp(`\\b(?:${PITO_HEARD})\\b`);
const normW = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^\p{L}\p{N}' ]/gu, ' ').replace(/\s+/g, ' ').trim();
/** Si la phrase contient le nom de l'assistant : ce qui est dit après (« Pito, ouvre mon argent » → « ouvre mon argent »), sinon null. */
export function wakeAfter(heard: string): string | null {
  const t = normW(heard);
  const m = t.match(WAKE);
  if (!m) return null;
  return heard.trim().split(/\s+/).slice(t.slice(0, m.index).split(' ').filter(Boolean).length + 1).join(' ').replace(/^[\s,.!?:;-]+/, '').trim();
}
export const wakeSupported = () => browserSttSupported() || localSttSupported();
/**
 * Écoute en continu jusqu'à entendre le nom de l'assistant, puis appelle onWake avec la suite de la phrase.
 * Utilise la reconnaissance du navigateur (Internet) : un modèle hors ligne qui tourne sans arrêt viderait la batterie.
 */
export function listenForWake(onWake: (after: string) => void, onFatal: (msg: string) => void, onLive?: (live: boolean) => void): Listener {
  const C = SRClass();
  let stopped = false, fails = 0, heardOnce = false;
  let r: SR = null;
  let restart: ReturnType<typeof setTimeout> | undefined;
  const run = () => {
    if (stopped || !C) return;
    r = new C();
    const settled = track(r);
    r.onstart = () => onLive?.(true);
    r.lang = 'fr-FR'; r.continuous = !isAndroid(); r.interimResults = true; r.maxAlternatives = 3;
    let woke: string | null = null;
    let settle: ReturnType<typeof setTimeout> | undefined;
    const fire = () => { if (stopped || woke === null) return; stopped = true; clearTimeout(settle); try { r.abort(); } catch { /* */ } onWake(woke); };
    r.onresult = (e: SR) => {
      fails = 0; heardOnce = true;
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const res = e.results[i];
        for (let k = 0; k < Math.min(3, res.length ?? 1); k++) {
          const a = wakeAfter(String(res[k]?.transcript ?? ''));
          if (a === null) continue;
          woke = a.length > (woke?.length ?? -1) ? a : woke;
          break;
        }
      }
      // Le nom est entendu : on laisse finir la phrase (« Pito, ouvre mon argent ») avant d'ouvrir.
      if (woke !== null) { clearTimeout(settle); settle = setTimeout(fire, 1100); }
    };
    r.onerror = (e: SR) => {
      if (e.error === 'not-allowed' || e.error === 'service-not-allowed' || e.error === 'audio-capture') { stopped = true; onLive?.(false); onFatal(e.error); return; }
      if (e.error === 'network') {
        fails++;
        // Le service d'écoute ne répond jamais sur ce téléphone : on arrête et on le dit, au lieu d'écouter dans le vide.
        if (!heardOnce && fails >= 3) { markBroken(); stopped = true; onLive?.(false); onFatal('network'); }
      }
    };
    // Chrome renvoie parfois « network » en continu quand personne ne parle : on espace les relances au lieu d'insister.
    r.onend = () => { if (woke !== null) { fire(); return; } if (!stopped) restart = setTimeout(run, fails > 2 ? 15000 : fails ? 3000 : 300); };
    const rec = r;
    startWhenFree(settled, () => { if (stopped || rec !== r) return; try { rec.start(); } catch { if (!stopped) restart = setTimeout(run, 2000); } });
  };
  run();
  const end = () => { stopped = true; clearTimeout(restart); onLive?.(false); try { r?.abort(); } catch { /* déjà arrêté */ } };
  return { stop: end, abort: end };
}

// ------------------------------------------------------------------ réveil par le nom, sur l'appareil
/**
 * Pour les téléphones où l'écoute de Google ne marche pas : le micro reste ouvert tant que l'app est à l'écran,
 * et seuls les courts passages de voix (moins de 7 s) sont transcrits sur l'appareil pour y chercher « Pito ».
 */
export function listenForWakeLocal(prefs: VoicePrefs, onWake: (after: string) => void, onFatal: (msg: string) => void, onLive?: (live: boolean) => void): Listener {
  const l: Listener = hearLocal(prefs, (t) => { const after = wakeAfter(t); if (after !== null) { l.stop(); onWake(cleanTranscript(after)); } }, onFatal, onLive);
  return l;
}
/** Micro ouvert en continu, transcrit sur l'appareil par courts passages. waiting = passages gardés pendant qu'un autre est transcrit. */
interface LocalListener extends Listener { /** termine le passage en cours et attend sa transcription */ flush(): Promise<void> }
interface LocalOpts { waiting?: number; maxMs?: number; onLevel?: (v: number) => void; onAudio?: (a: Float32Array) => void; /** quelqu'un parle en ce moment */ onVoice?: () => void }
function hearLocal(prefs: VoicePrefs, onText: (t: string) => void, onFatal: (msg: string) => void, onLive?: (live: boolean) => void, { waiting = 0, maxMs = 7000, onLevel, onAudio, onVoice }: LocalOpts = {}): LocalListener {
  let cut: (() => void) | null = null;
  let stopped = false, busy = 0;
  let chain: Promise<void> = Promise.resolve();
  let stream: MediaStream | null = null; let ctx: AudioContext | null = null; let node: ScriptProcessorNode | null = null;
  const end = () => { if (stopped) return; stopped = true; onLive?.(false); try { node?.disconnect(); } catch { /* */ } stream?.getTracks().forEach((t) => t.stop()); ctx?.close().catch(() => {}); };
  (async () => {
    try {
      if (!(await isLocalModelCached(prefs.model)) && navigator.onLine === false) { end(); return; }
      await loadLocalModel(prefs.model, prefs.allowRemoteModel);
      if (stopped) return;
      stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: { ideal: 1 }, noiseSuppression: true, echoCancellation: true, autoGainControl: true } });
      if (stopped) { stream.getTracks().forEach((t) => t.stop()); return; }
      ctx = new AudioContext(); await ctx.resume().catch(() => {});
      const rate = ctx.sampleRate;
      const src = ctx.createMediaStreamSource(stream);
      node = ctx.createScriptProcessor(4096, 1, 1);
      const pre: Float32Array[] = []; let seg: Float32Array[] | null = null; let segLen = 0; let quiet = 0; let noise = 0.004; let warm = 0;
      const blockMs = (4096 / rate) * 1000;
      node.onaudioprocess = (e) => {
        if (stopped) return;
        const x = new Float32Array(e.inputBuffer.getChannelData(0));
        let rms = 0; for (const v of x) rms += v * v; rms = Math.sqrt(rms / x.length);
        if (warm < 8) { noise = Math.max(noise, rms); warm++; return; }
        const hot = rms > Math.max(0.012, noise * 2.8);
        onLevel?.(Math.min(1, rms * 8)); if (hot) onVoice?.();
        if (!seg) {
          pre.push(x); if (pre.length > 3) pre.shift();
          if (!noise || !hot) { noise = noise * 0.95 + rms * 0.05; return; }
          seg = [...pre]; segLen = pre.reduce((a, b) => a + b.length, 0); quiet = 0; pre.length = 0;
          return;
        }
        seg.push(x); segLen += x.length;
        quiet = hot ? 0 : quiet + blockMs;
        const ms = (segLen / rate) * 1000;
        if (quiet > 700 || ms > maxMs) close(ms);
      };
      const close = (ms: number) => {
        if (!seg) return;
        const parts = seg; seg = null;
        if (ms < 450 || busy > waiting) return;
        busy++;
        const all = new Float32Array(segLen); let o = 0; for (const p of parts) { all.set(p, o); o += p.length; }
        const step = rate / 16000; const out = new Float32Array(Math.floor(all.length / step));
        for (let i = 0; i < out.length; i++) out[i] = all[Math.floor(i * step)];
        onAudio?.(out.slice());
        chain = chain.then(() => (stopped ? '' : transcribe(out))).then((t) => {
          busy--;
          if (!stopped && t) onText(t);
        }).catch(() => { busy--; });
      };
      cut = () => { if (seg) close((segLen / rate) * 1000); };
      src.connect(node); node.connect(ctx.destination);
      onLive?.(true);
    } catch (err) {
      end();
      const name = (err as DOMException)?.name;
      onFatal(name === 'NotAllowedError' ? 'not-allowed' : 'local');
    }
  })();
  return { stop: end, abort: end, flush: () => { cut?.(); return chain.then(() => {}); } };
}

/** Le nom, d'abord avec Google ou Apple ; là où ce service ne marche pas, avec l'écoute du téléphone. */
export function startWake(prefs: VoicePrefs, onWake: (after: string) => void, onFatal: (msg: string) => void, onLive?: (live: boolean) => void): Listener {
  const local = prefs.engine !== 'browser' && localSttSupported();
  if (local && (browserBroken || !browserSttSupported() || prefs.engine === 'local')) return listenForWakeLocal(prefs, onWake, onFatal, onLive);
  let cur: Listener;
  cur = listenForWake(onWake, (why) => {
    if (why === 'network' && local) { cur = listenForWakeLocal(prefs, onWake, onFatal, onLive); return; }
    onFatal(why);
  }, onLive);
  return { stop: () => cur.stop(), abort: () => cur.abort() };
}

/**
 * Écoute continue (mode Commerce) : rend chaque phrase entendue jusqu'à l'arrêt. Le silence n'est pas une erreur.
 * onFatal : 'not-allowed', 'audio-capture', 'network' ou 'local'.
 */
export function listenAlways(prefs: VoicePrefs, h: { onText: (t: string) => void; onPartial?: (t: string) => void; onFatal: (msg: string) => void; onLive?: (live: boolean) => void }): Listener {
  const C = SRClass();
  const local = prefs.engine !== 'browser' && localSttSupported();
  const onDevice = () => hearLocal(prefs, (t) => { const c = cleanTranscript(t); if (c) h.onText(c); }, h.onFatal, h.onLive, { waiting: 3 });
  if (local && (browserBroken || !C || prefs.engine === 'local')) return onDevice();
  if (!C) { h.onFatal('service-not-allowed'); return { stop: () => {}, abort: () => {} }; }
  let stopped = false, fails = 0, heardOnce = false;
  let r: SR = null; let other: Listener | null = null;
  let restart: ReturnType<typeof setTimeout> | undefined;
  const run = () => {
    if (stopped) return;
    const rec = new C(); r = rec;
    const settled = track(rec);
    rec.lang = 'fr-FR'; rec.continuous = !isAndroid(); rec.interimResults = true; rec.maxAlternatives = 3;
    let interim = '';
    const give = (t: string) => { const c = cleanTranscript(t); if (c && !stopped) h.onText(c); };
    rec.onstart = () => { if (!stopped) h.onLive?.(true); };
    rec.onresult = (e: SR) => {
      if (stopped) return;
      fails = 0; heardOnce = true; interim = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const res = e.results[i];
        const alts = Array.from({ length: Math.min(3, res.length ?? 1) }, (_, k) => String(res[k]?.transcript ?? ''));
        // Le nom de l'assistant compte même s'il n'est que dans la 2e ou la 3e proposition.
        const best = alts.find((a) => WAKE.test(normW(a))) ?? alts[0];
        if (res.isFinal) give(best); else interim += best;
      }
      h.onPartial?.(interim.trim());
    };
    rec.onerror = (e: SR) => {
      if (stopped) return;
      if (e.error === 'not-allowed' || e.error === 'service-not-allowed' || e.error === 'audio-capture') { stopped = true; h.onLive?.(false); h.onFatal(e.error); return; }
      if (e.error === 'network') {
        fails++;
        if (!heardOnce && fails >= 3) { stopped = true; h.onLive?.(false); if (local) { markBroken(); other = onDevice(); } else h.onFatal('network'); }
      }
    };
    rec.onend = () => {
      if (stopped || rec !== r) return;
      // Une phrase coupée avant sa version finale n'est pas perdue.
      if (interim.trim()) { give(interim); interim = ''; h.onPartial?.(''); }
      restart = setTimeout(run, fails > 2 ? 8000 : fails ? 2000 : 120);
    };
    startWhenFree(settled, () => { if (stopped || rec !== r) return; try { rec.start(); } catch { if (!stopped) restart = setTimeout(run, 1500); } });
  };
  run();
  const end = () => { if (other) { other.stop(); other = null; } stopped = true; clearTimeout(restart); h.onLive?.(false); try { r?.abort(); } catch { /* déjà arrêté */ } };
  return { stop: end, abort: end };
}

function transcribe(audio: Float32Array): Promise<string> {
  const id = ++seq;
  return new Promise<string>((res, rej) => {
    const timer = setTimeout(() => { pending.delete(id); rej(new Error('trop long')); }, 20000);
    pending.set(id, { res: (t) => { clearTimeout(timer); res(t); }, rej: (e) => { clearTimeout(timer); rej(e); } });
    getWorker().postMessage({ type: 'transcribe', id, audio }, [audio.buffer]);
  });
}

// ------------------------------------------------------------------ Whisper sur l'appareil
const OFFLINE_NO_MODEL = "Sans Internet, la voix a besoin du modèle hors ligne, qui n'est pas encore sur ce téléphone. Quand tu as du Wi-Fi : Paramètres › Voix › Télécharger (environ 40 Mo). En attendant, tape ta phrase.";
/** Erreurs techniques du modèle vocal, dites simplement. */
function friendlyModelError(err: unknown): string {
  const m = String((err as Error)?.message ?? err);
  if (/Could not locate|Failed to fetch|NetworkError|network|fetch|ERR_INTERNET|Load failed/i.test(m)) {
    return typeof navigator !== 'undefined' && navigator.onLine === false ? OFFLINE_NO_MODEL : 'Je n\'arrive pas à télécharger le modèle vocal. Vérifie ta connexion, puis réessaie.';
  }
  if (/memory|allocation|out of memory|OOM|RangeError/i.test(m)) return 'Ton téléphone manque de mémoire pour la voix hors ligne. Choisis « Léger » dans Paramètres › Voix, ou utilise la voix avec Internet.';
  if (/trop de temps/.test(m)) return m;
  return 'La reconnaissance vocale a eu un problème. Réessaie, ou tape ta phrase.';
}
let worker: Worker | null = null;
let ready: Promise<void> | null = null;
let readyModel = '';
let seq = 0;
const pending = new Map<number, { res: (t: string) => void; rej: (e: Error) => void }>();
type Progress = { status: string; file?: string; progress?: number; loaded?: number; total?: number };
const progressListeners = new Set<(p: Progress) => void>();
export function onModelProgress(f: (p: Progress) => void) { progressListeners.add(f); return () => progressListeners.delete(f); }

function getWorker() {
  if (!worker) {
    worker = new Worker(new URL('./whisper.worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (e) => {
      const d = e.data;
      if (d.type === 'progress') progressListeners.forEach((f) => f(d.p));
      if (d.type === 'result') { pending.get(d.id)?.res(d.text); pending.delete(d.id); }
      if (d.type === 'error' && d.id != null) { pending.get(d.id)?.rej(new Error(d.message)); pending.delete(d.id); }
    };
  }
  return worker;
}
/** Modèles déjà chargés sur l'appareil. */
const localReady = new Set<string>();
export const isPhone = () => typeof navigator !== 'undefined' && /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
/**
 * Là où l'écoute de Google ou d'Apple ne marche pas : prépare l'écoute du téléphone en arrière-plan
 * (téléchargée une seule fois, pas sur données mobiles ni en mode économie de données).
 */
export async function prepareLocalOnPhone(prefs: VoicePrefs): Promise<void> {
  if (!prefs.enabled || prefs.engine !== 'auto' || !localSttSupported() || !(browserBroken || !browserSttSupported())) return;
  if (await isLocalModelCached(prefs.model)) { localReady.add(prefs.model); return; }
  const c = (navigator as Navigator & { connection?: { type?: string; saveData?: boolean } }).connection;
  if (navigator.onLine === false || c?.saveData || c?.type === 'cellular') return;
  await loadLocalModel(prefs.model, prefs.allowRemoteModel).catch(() => {});
}

/** Charge (et télécharge au premier usage) le modèle de reconnaissance privée. */
export function loadLocalModel(model: string, allowRemote: boolean): Promise<void> {
  if (ready && readyModel === model) return ready;
  readyModel = model;
  ready = new Promise<void>((res, rej) => {
    const w = getWorker();
    const h = (e: MessageEvent) => {
      if (e.data.type === 'ready') { w.removeEventListener('message', h); localReady.add(model); res(); }
      if (e.data.type === 'error' && e.data.id == null) { w.removeEventListener('message', h); ready = null; rej(new Error(explainLoadError(e.data.message))); }
    };
    w.addEventListener('message', h);
    w.postMessage({ type: 'load', model, base: document.baseURI, allowRemote });
  });
  return ready;
}
function explainLoadError(m: string) {
  if (/fetch|network|404|Could not locate/i.test(m)) return "Modèle vocal introuvable. Vérifie la connexion, ou choisis « Navigateur » dans les paramètres vocaux : c'est immédiat.";
  return `Chargement du modèle impossible : ${m}`;
}
export async function isLocalModelCached(model: string): Promise<boolean> {
  try { const keys = await (await caches.open('transformers-cache')).keys(); return keys.some((k) => k.url.includes(model.split('/')[1]) && /encoder/.test(k.url)); } catch { return false; }
}

/** Enregistre jusqu'au silence (ou 20 s), puis transcrit sur l'appareil. */
function listenLocal(h: ListenHandlers, prefs: VoicePrefs): Listener {
  let stopped = false, aborted = false;
  let stream: MediaStream | null = null; let ctx: AudioContext | null = null; let rec: MediaRecorder | null = null;
  const chunks: Blob[] = [];
  const cleanup = () => { stream?.getTracks().forEach((t) => t.stop()); ctx?.close().catch(() => {}); };
  const stop = () => { if (stopped) return; stopped = true; if (rec && rec.state !== 'inactive') rec.stop(); else cleanup(); };
  (async () => {
    try {
      // Sans Internet, le modèle doit déjà être sur le téléphone : on le dit avant de faire parler pour rien.
      if (typeof navigator !== 'undefined' && navigator.onLine === false && !(await isLocalModelCached(prefs.model))) { h.onState?.('idle'); h.onError(OFFLINE_NO_MODEL); return; }
      const loading = loadLocalModel(prefs.model, prefs.allowRemoteModel);
      loading.catch((err) => { if (aborted) return; aborted = true; stop(); h.onState?.('idle'); h.onError(friendlyModelError(err)); });
      stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: { ideal: 1 }, noiseSuppression: true, echoCancellation: true, autoGainControl: true } });
      const audioCtx = new AudioContext();
      ctx = audioCtx;
      await audioCtx.resume().catch(() => {});
      const src = audioCtx.createMediaStreamSource(stream);
      const an = ctx.createAnalyser(); an.fftSize = 1024; src.connect(an);
      const buf = new Float32Array(an.fftSize);
      const mime = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'].find((t) => MediaRecorder.isTypeSupported(t));
      rec = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream);
      rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
      rec.onstop = async () => {
        cleanup();
        if (aborted) return;
        h.onState?.('processing');
        try {
          const audio = await decodeTo16k(new Blob(chunks, { type: rec!.mimeType || 'audio/webm' }));
          if (audio.length < 16000 * 0.35) { h.onState?.('idle'); return h.onError("Je n'ai rien entendu. Parle un peu plus près du micro."); }
          h.onAudio?.(audio.slice());
          h.onState?.('loading');
          const off = onModelProgress((p) => { if (typeof p.progress === 'number') h.onProgress?.(p.progress, p.file); });
          let text = '';
          try {
            await loading;
            h.onState?.('processing');
            const id = ++seq;
            text = await new Promise<string>((res, rej) => {
              const timer = setTimeout(() => { pending.delete(id); rej(new Error("La transcription a pris trop de temps. Réessaie, ou choisis « Navigateur » dans les paramètres vocaux.")); }, 40000);
              pending.set(id, { res: (t) => { clearTimeout(timer); res(t); }, rej: (e) => { clearTimeout(timer); rej(e); } });
              getWorker().postMessage({ type: 'transcribe', id, audio }, [audio.buffer]);
            });
          } finally { off(); }
          h.onState?.('idle');
          const t = cleanTranscript(text);
          if (t) h.onFinal(t); else h.onError("Je n'ai rien compris. Réessaie en parlant un peu plus fort.");
        } catch (err) { h.onState?.('idle'); h.onError(friendlyModelError(err)); }
      };
      rec.start(250);
      h.onState?.('listening');
      const t0 = performance.now(); let lastVoice = t0; let heard = false; let noise = 0.004; let warm = 0;
      const tick = () => {
        if (stopped) return;
        if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
        an.getFloatTimeDomainData(buf);
        let rms = 0; for (const v of buf) rms += v * v; rms = Math.sqrt(rms / buf.length);
        h.onLevel?.(Math.min(1, rms * 8));
        const now = performance.now();
        if (warm < 6) { noise = Math.max(noise, rms); warm++; }
        const hot = rms > Math.max(0.01, noise * 2.6);
        if (hot) { lastVoice = now; heard = true; }
        // Un silence un peu long, pour ne pas couper une phrase au milieu d'une pause.
        const endSilence = heard && now - lastVoice > 1100 && now - t0 > 800;
        if (endSilence || now - t0 > 22000 || (!heard && now - t0 > 6500)) return stop();
        requestAnimationFrame(tick);
      };
      tick();
    } catch (err) {
      cleanup(); h.onState?.('idle');
      const name = (err as DOMException)?.name;
      h.onError(name === 'NotAllowedError' ? ERRORS['not-allowed'] : name === 'NotFoundError' ? ERRORS['audio-capture'] : (err as Error).message);
    }
  })();
  return { stop, abort: () => { aborted = true; stop(); } };
}

async function decodeTo16k(blob: Blob): Promise<Float32Array> {
  const ab = await blob.arrayBuffer();
  const tmp = new AudioContext();
  const decoded = await tmp.decodeAudioData(ab);
  tmp.close().catch(() => {});
  const off = new OfflineAudioContext(1, Math.ceil(decoded.duration * 16000), 16000);
  const src = off.createBufferSource(); src.buffer = decoded; src.connect(off.destination); src.start();
  const out = await off.startRendering();
  return out.getChannelData(0).slice();
}

export function resolveEngine(prefs: VoicePrefs): 'browser' | 'local' | null {
  if (prefs.engine === 'browser') return browserSttSupported() ? 'browser' : null;
  if (prefs.engine === 'local') return localSttSupported() ? 'local' : null;
  // automatique : le navigateur répond tout de suite. Whisper seulement hors ligne ou si le navigateur ne sait pas écouter.
  const online = typeof navigator === 'undefined' || navigator.onLine;
  if (online && browserSttSupported()) return 'browser';
  if (localSttSupported()) return 'local';
  return browserSttSupported() ? 'browser' : null;
}

export function listen(prefs: VoicePrefs, h: ListenHandlers, u: Until = {}): Listener | null {
  const onDevice = (x: ListenHandlers) => (u.end ? listenLocalLong(x, prefs, u) : listenLocal(x, prefs));
  const e = resolveEngine(prefs);
  if (!e) { h.onError(prefs.engine === 'browser' ? "La reconnaissance du navigateur n'est pas disponible ici." : "La reconnaissance privée n'est pas disponible sur cet appareil. Tu peux choisir « Navigateur » dans les paramètres, en sachant que l'audio sort alors de l'appareil."); return null; }
  if (e === 'local') return onDevice(h);
  if (prefs.engine !== 'auto' || !localSttSupported()) return listenBrowser(h, undefined, u);
  // Google (ou Apple) d'abord, le plus rapide ; l'écoute du téléphone seulement là où ce service ne marche pas.
  if (browserBroken) return onDevice(h);
  let cur: Listener;
  cur = listenBrowser(h, () => {
    markBroken();
    let told = false;
    cur = onDevice({ ...h, onState: (st) => { h.onState?.(st); if (st === 'listening' && !told) { told = true; h.onHint?.("L'écoute de Google ne répond pas sur ce téléphone : je t'écoute avec le téléphone lui-même. Redis ta phrase."); } } });
    return true;
  }, u);
  return { stop: () => cur.stop(), abort: () => cur.abort() };
}

// ------------------------------------------------------------------ synthèse vocale
export const ttsSupported = () => typeof window !== 'undefined' && 'speechSynthesis' in window;
/**
 * Note d'une voix : plus elle est haute, plus elle sonne humain. Les voix « neuronales » (Natural, Premium, Enhanced,
 * Neural) et celles de Google sont bien plus naturelles que les vieilles voix du système (Hortense, eSpeak…).
 */
export function voiceScore(v: Pick<SpeechSynthesisVoice, 'name' | 'lang' | 'localService' | 'voiceURI'>): number {
  const id = `${v.name} ${v.voiceURI}`.toLowerCase();
  let s = 0;
  if (/natural|neural|premium|enhanced|amélioré|ameliore|wavenet|studio/.test(id)) s += 60;
  if (/google/.test(id)) s += 35;
  if (/fr-fr-x-[a-z]+-(?:local|network)/.test(id)) s += 30; // voix Google sur Android
  if (/\b(?:amélie|amelie|thomas|audrey|aurélie|aurelie|marie|daniel|denise|henri|eloise|vivienne|remy|rémy|josephine|brigitte)\b/.test(id)) s += 15;
  if (/espeak|hortense|julie|paul|pico|compact|robot|novelty|bad news|bells|boing|bubbles|cellos|good news|jester|organ|superstar|trinoids|whisper|zarvox|wobble|albert|bahh/.test(id)) s -= 50;
  if (/^fr[-_]fr/i.test(v.lang)) s += 8;
  else if (/^fr[-_](?:ca|ch|be)/i.test(v.lang)) s += 2;
  if (v.localService) s += 5; // marche sans Internet, à qualité égale
  return s;
}
export function frenchVoices(): SpeechSynthesisVoice[] {
  if (!ttsSupported()) return [];
  return speechSynthesis.getVoices()
    .filter((v) => v.lang.toLowerCase().startsWith('fr'))
    .sort((a, b) => voiceScore(b) - voiceScore(a));
}
function pickVoice(uri?: string): SpeechSynthesisVoice | undefined {
  // Hors ligne, les voix « en ligne » se taisent : on prend la meilleure voix du téléphone.
  const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
  const fr = offline ? frenchVoices().filter((v) => v.localService) : frenchVoices();
  if (uri) { const chosen = speechSynthesis.getVoices().find((v) => v.voiceURI === uri); if (chosen && (!offline || chosen.localService)) return chosen; }
  return fr[0];
}
export function stopSpeaking() { speakRun++; if (ttsSupported()) speechSynthesis.cancel(); }
/** Texte affichable → texte à prononcer (sans mise en forme, emoji ni symboles gênants). */
export function toSpoken(lines: string[], max = 900): string {
  // Chaque ligne garde sa ponctuation : c'est elle qui donne les pauses et l'intonation (questions, exclamations).
  let t = lines.map((l) => l.replace(/^\s*\d+\.\s+/, '').replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}]/gu, '').trim())
    .filter(Boolean).map((l) => (/[.!?…:;]$/.test(l) ? l : `${l}.`)).join(' ')
    .replace(/\*\*/g, '').replace(/\s[−-]\s/g, ' moins ')
    .replace(/\b(\d{2})\/(\d{2})\/(\d{4})\b/g, (_, d, m) => `${Number(d)} ${['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'][Number(m) - 1]}`).replace(/[•→]/g, ',')
    .replace(/\s+([.!?…,;:])/g, (m, p) => (/[!?:;]/.test(p) ? ` ${p}` : p)).replace(/([!?])\s*\./g, '$1').replace(/\.{3}/g, '…').replace(/\s+/g, ' ').trim();
  t = t.replace(/(\d)\s(?=\d{3}(?!\d))/g, '$1').replace(/(\d+),(\d{2}) €/g, (_, a, b) => (b === '00' ? `${a} euros` : `${a} euros ${b}`)).replace(/ €/g, ' euros').replace(/F CFA|FCFA/g, 'francs CFA').replace(/ %/g, ' pour cent');
  if (t.length > max) { const cut = t.slice(0, max); t = cut.slice(0, Math.max(cut.lastIndexOf('. '), cut.lastIndexOf(', '), 80)) + '. La suite est à l\'écran.'; }
  return t;
}
/**
 * Découpe en phrases, une par une : chaque phrase est dite séparément, avec sa propre intonation et une vraie
 * respiration avant la suivante. Une phrase trop longue (Chrome Android coupe les lectures longues) est coupée
 * sur une virgule.
 */
export function splitSpoken(text: string, max = 160): string[] {
  const pieces: string[] = [];
  for (const sentence of text.match(/[^.!?…]+(?:[.!?…]+(?=\s|$)|$)/g) ?? [text]) {
    let rest = sentence.trim();
    while (rest.length > max) {
      const cut = rest.slice(0, max);
      const at = Math.max(cut.lastIndexOf(', '), cut.lastIndexOf(' : '), cut.lastIndexOf(' '));
      const i = at > 40 ? at + 1 : max;
      pieces.push(rest.slice(0, i).trim()); rest = rest.slice(i).trim();
    }
    if (rest) pieces.push(rest);
  }
  // Un mot isolé (« Oui. », « Bien. ») reste collé à la phrase suivante, sinon la voix hache.
  const out: string[] = [];
  for (const p of pieces) {
    const prev = out[out.length - 1];
    if (prev && prev.split(' ').length <= 1 && !/[?]$/.test(prev) && prev.length + 1 + p.length <= max) out[out.length - 1] = `${prev} ${p}`;
    else out.push(p);
  }
  return out;
}
export type Tone = 'normal' | 'serious';
/**
 * Intonation d'une phrase : une question monte vraiment, une exclamation est un peu plus vive, une phrase
 * sérieuse (alerte) est plus posée. Le débit reste celui choisi dans Réglages, juste un peu plus calme.
 * pause = respiration après la phrase, en millisecondes.
 */
export function prosodyOf(piece: string, tone: Tone = 'normal'): { rate: number; pitch: number; pause: number } {
  const p = piece.trim();
  if (/\?$/.test(p)) return { rate: 0.96, pitch: 1.12, pause: 380 };
  if (/!$/.test(p)) return { rate: 0.97, pitch: 1.06, pause: 320 };
  if (/…$/.test(p)) return { rate: 0.94, pitch: 1, pause: 450 };
  if (/[:;]$/.test(p)) return { rate: 0.96, pitch: 1, pause: 220 };
  if (/,$/.test(p) || !/[.]$/.test(p)) return { rate: 0.96, pitch: 1, pause: 150 };
  if (tone === 'serious') return { rate: 0.92, pitch: 0.96, pause: 380 };
  return { rate: 0.96, pitch: 1, pause: 300 };
}
let speakRun = 0;
function sayOne(text: string, prefs: Pick<VoicePrefs, 'rate' | 'voiceURI'> & { pitch?: number }, run: number): Promise<boolean> {
  return new Promise((res) => {
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const done = (ok: boolean) => { if (settled) return; settled = true; clearTimeout(timer); res(ok && run === speakRun); };
    // Filet de sécurité large (voix lente, débit réglé bas) : il ne doit jamais couper une phrase en cours.
    const arm = () => { clearTimeout(timer); timer = setTimeout(() => done(true), 4000 + (text.length * 120) / Math.max(0.5, prefs.rate || 1)); };
    const u = new SpeechSynthesisUtterance(text);
    u.lang = 'fr-FR'; u.rate = prefs.rate; u.pitch = prefs.pitch ?? 1;
    const v = pickVoice(prefs.voiceURI);
    if (v) u.voice = v;
    u.onstart = arm; u.onboundary = arm;
    u.onend = () => done(true);
    u.onerror = (e) => done(e.error !== 'interrupted' && e.error !== 'canceled');
    speechSynthesis.speak(u);
    // Chrome laisse parfois la synthèse en pause : rien ne sort et onend n'arrive jamais.
    if (speechSynthesis.paused) speechSynthesis.resume();
    arm();
  });
}
export function speak(text: string, prefs: Pick<VoicePrefs, 'rate' | 'voiceURI'>, tone: Tone = 'normal'): Promise<void> {
  if (!ttsSupported() || !text) return Promise.resolve();
  if (discreet) text = hush(text);
  const run = ++speakRun;
  const ready = speechSynthesis.getVoices().length ? Promise.resolve() : new Promise<void>((r) => {
    const on = () => { speechSynthesis.removeEventListener('voiceschanged', on); r(); };
    speechSynthesis.addEventListener('voiceschanged', on);
    setTimeout(on, 350);
  });
  return ready.then(async () => {
    if (run !== speakRun) return;
    speechSynthesis.cancel();
    const parts = splitSpoken(text);
    for (const [i, part] of parts.entries()) {
      if (run !== speakRun) return;
      const pr = prosodyOf(part, tone);
      if (!(await sayOne(part, { ...prefs, rate: (prefs.rate || 1) * pr.rate, pitch: pr.pitch }, run))) break;
      // Une vraie respiration entre deux phrases.
      if (i < parts.length - 1) await new Promise((r) => setTimeout(r, pr.pause));
    }
    // Si une phrase n'a jamais fini, on coupe vraiment : sinon la suite sort encore quand le micro se rouvre.
    if (run === speakRun && speechSynthesis.speaking) { try { speechSynthesis.cancel(); } catch { /* déjà arrêté */ } }
  });
}
