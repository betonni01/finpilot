/**
 * Écoute attentive, commune à tous les modes de Pito : écran allumé, micro coupé pendant que Pito parle,
 * « Pito » en veille ailleurs dans l'app, arrêt seul après 2 h sans un mot ou en quittant l'écran.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { splitCalls } from '../engine/commerce';
import { discreetWanted, MODES, type ModeId } from '../engine/modes';
import { getVoicePrefs, listenAlways, setVoicePrefs, speak, stopSpeaking, toSpoken, type Listener, type VoicePrefs, WAKE } from './speech';
import { voiceLockOn } from './voiceprint';
import { haptic, useUI } from '../ui/ui';

const IDLE_STOP_MS = 2 * 3600e3;

/** Petit son : « je t'écoute » sans parler par-dessus les gens. */
export function beep() {
  try {
    const c = new AudioContext(); const o = c.createOscillator(); const g = c.createGain();
    o.frequency.value = 880; g.gain.setValueAtTime(0.12, c.currentTime); g.gain.exponentialRampToValueAtTime(0.001, c.currentTime + 0.18);
    o.connect(g); g.connect(c.destination); o.start(); o.stop(c.currentTime + 0.2); o.onended = () => { c.close().catch(() => {}); };
  } catch { /* pas de son sur cet appareil */ }
}

export interface Attentive {
  on: boolean; live: boolean; partial: string; start: () => Promise<void>; stop: () => void;
  /** Pito parle, puis réécoute ; la promesse finit quand il a fini de parler */ say: (text: string) => Promise<void>;
  /** Traite les phrases l'une après l'autre, dans l'ordre où elles ont été dites. */ enqueue: (f: () => Promise<void> | void) => void;
  /** écoute en cours (à lire dans une fonction différée) */ isOn: () => boolean;
  /** « Seulement ma voix » est activé : la voix seule ne suffit pas pour enregistrer */ locked: () => boolean;
  goMode: (id: ModeId) => void;
}

/** onHeard est toujours la dernière version donnée. */
export function useAttentive(onHeard: (t: string) => Promise<void> | void, onStart?: () => void): Attentive {
  const ui = useUI();
  const nav = useNavigate();
  const loc = useLocation();
  const [on, setOn] = useState(false);
  const [live, setLive] = useState(false);
  const [partial, setPartial] = useState('');
  const listener = useRef<Listener | null>(null);
  const prefs = useRef<VoicePrefs | null>(null);
  const lock = useRef(false);
  const onRef = useRef(false);
  const run = useRef(0);
  const starts = useRef(0);
  const discreetRef = useRef<(t: string) => Promise<boolean>>(async () => false);
  const talking = useRef(false);
  const lastHeard = useRef(Date.now());
  const chain = useRef<Promise<void>>(Promise.resolve());
  const hearRef = useRef(onHeard); hearRef.current = onHeard;
  const startRef = useRef(onStart); startRef.current = onStart;

  const mute = useCallback(() => { run.current++; listener.current?.abort(); listener.current = null; setLive(false); setPartial(''); }, []);
  const stop = useCallback(() => {
    if (!onRef.current) return;
    onRef.current = false; setOn(false); mute(); stopSpeaking();
    window.dispatchEvent(new CustomEvent('finpilot-wake-pause', { detail: false }));
  }, [mute]);
  const enqueue = useCallback((f: () => Promise<void> | void) => { chain.current = chain.current.then(f).catch(() => ui.toast('Cette phrase n\'a pas pu être notée.', 'err')); }, [ui]);
  const listenNow = useCallback(() => {
    if (!onRef.current || talking.current || !prefs.current || document.visibilityState !== 'visible') return;
    listener.current?.abort();
    const mine = ++run.current;
    listener.current = listenAlways(prefs.current, {
      onText: (t) => { if (mine !== run.current) return; lastHeard.current = Date.now(); setPartial(''); enqueue(async () => { if (!(await discreetRef.current(t))) await hearRef.current(t); }); },
      onPartial: (t) => { if (mine === run.current) setPartial(t); },
      onLive: (v) => { if (mine === run.current) setLive(v); },
      onFatal: (why) => {
        if (mine !== run.current) return;
        stop();
        ui.toast(why === 'not-allowed' ? 'Autorise le micro pour FinPilot dans les réglages du navigateur.' : why === 'audio-capture' ? 'Aucun micro trouvé.' : 'L\'écoute ne marche pas sur ce téléphone pour l\'instant. Tu peux tout noter à la main.', 'err');
      },
    });
  }, [enqueue, stop, ui]);

  const say = useCallback(async (text: string) => {
    if (!prefs.current?.speak || !onRef.current) return;
    mute(); // Pito ne doit pas s'entendre lui-même
    const mine = run.current; talking.current = true;
    await speak(toSpoken([text]), prefs.current).catch(() => {});
    if (mine !== run.current) return; // une autre phrase a pris la suite, ou l'écoute est arrêtée
    talking.current = false;
    if (onRef.current) setTimeout(() => { if (mine === run.current) listenNow(); }, 250);
  }, [listenNow, mute]);

  /** « Pito, mode discret » marche dans tous les modes. */
  discreetRef.current = async (t) => {
    const want = splitCalls(t, WAKE).calls.map(discreetWanted).find((v) => v !== null);
    if (want === undefined) return false;
    await setVoicePrefs({ discreet: want });
    await say(want ? 'D\'accord. Je ne dis plus tes montants à voix haute.' : 'Je dis de nouveau les montants.');
    return true;
  };

  const start = useCallback(async () => {
    if (onRef.current) return;
    const mine = ++starts.current;
    onRef.current = true; talking.current = false;
    [prefs.current, lock.current] = await Promise.all([getVoicePrefs(), voiceLockOn().catch(() => false)]);
    if (!onRef.current || mine !== starts.current) return;
    setOn(true); lastHeard.current = Date.now();
    window.dispatchEvent(new CustomEvent('finpilot-wake-pause', { detail: true }));
    haptic('ok'); beep();
    startRef.current?.();
    setTimeout(listenNow, 350);
  }, [listenNow]);

  const goMode = useCallback((id: ModeId) => { nav(MODES.find((m) => m.id === id)!.to, { state: { listen: onRef.current } }); }, [nav]);
  // Changement de mode à la voix : le nouvel écran reprend l'écoute.
  useEffect(() => {
    if (!(loc.state as { listen?: boolean } | null)?.listen) return;
    nav(loc.pathname, { replace: true, state: null });
    void start();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!on) return;
    let wl: { release: () => Promise<void> } | null = null; let gone = false;
    const hold = async () => { try { const l = await (navigator as Navigator & { wakeLock?: { request: (t: 'screen') => Promise<{ release: () => Promise<void> }> } }).wakeLock?.request('screen') ?? null; if (gone) l?.release().catch(() => {}); else wl = l; } catch { /* refusé (batterie faible) */ } };
    const vis = () => { if (document.visibilityState === 'visible') { void hold(); listenNow(); } else if (!talking.current) mute(); };
    void hold();
    document.addEventListener('visibilitychange', vis);
    const t = window.setInterval(() => {
      if (Date.now() - lastHeard.current > IDLE_STOP_MS) { stop(); return; }
      if (document.visibilityState === 'visible') window.dispatchEvent(new Event('finpilot-activity'));
    }, 30000);
    return () => { gone = true; wl?.release().catch(() => {}); document.removeEventListener('visibilitychange', vis); clearInterval(t); };
  }, [on, listenNow, mute, stop]);
  useEffect(() => () => stop(), [stop]);
  // Bouton « Arrêter » de la notification dans l'appli Android
  useEffect(() => { window.addEventListener('finpilot-listen-stop', stop); return () => window.removeEventListener('finpilot-listen-stop', stop); }, [stop]);

  return { on, live, partial, start, stop, say, enqueue, isOn: () => onRef.current, locked: () => lock.current, goMode };
}
