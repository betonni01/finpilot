/**
 * Écoute attentive, commune à tous les modes de Pito : écran allumé, micro coupé pendant que Pito parle,
 * arrêt seul après 2 h sans un mot. L'écoute continue quand on change de page (voir ModeHost) et cède le micro
 * à la conversation avec Pito quand sa feuille est ouverte.
 * Comprises ici pour tous les modes : changer de mode, Discret, phrase de fin, et ce qui s'adresse à Pito lui-même.
 */
import { useCallback, useContext, useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { splitCalls } from '../engine/commerce';
import { discreetWanted, endWanted, forPito, MODES, modeWanted, outingWanted, type End, type ModeId } from '../engine/modes';
import { ASSISTANT_NAME, getVoicePrefs, listenAlways, setVoicePrefs, speak, stopSpeaking, toSpoken, type Listener, type VoicePrefs, WAKE } from './speech';
import { ModeCtx, release, setEnded, setLiveMode, takeOver } from './running';
import { useVoice } from './VoiceAssistant';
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
  /** « Seulement ma voix » est activé : une fiche qui change les comptes se termine en touchant l'écran */ locked: () => boolean;
  goMode: (id: ModeId) => void;
  /** l'écran du mode est affiché */ visible: () => boolean;
  /** Termine la fiche, comme à la voix. */ finish: () => void;
}
/** Fin d'une fiche : ce que Pito dit ; done faux si la fiche n'est pas terminée (il manque un geste) ; empty : rien à enregistrer. */
export interface Close { say: string; done?: boolean; empty?: boolean }
export interface AttentiveDef {
  onStart?: () => void;
  /** Enregistre et ferme la fiche. */ onEnd: () => Promise<Close>;
  /** La phrase de fin compte-t-elle maintenant ? named : dite après « Pito ». */ ends?: (e: End, named: boolean) => boolean;
}
/** « C'est fini » tout court ne compte qu'après « Pito » : autour du téléphone, tout le monde le dit. */
const ENDS = (e: End, named: boolean) => named || e !== 'short';

/** onHeard est toujours la dernière version donnée ; il répond faux quand la phrase n'est pas pour ce mode. */
export function useAttentive(onHeard: (t: string) => Promise<boolean | void>, def: AttentiveDef): Attentive {
  const { id: self, visible } = useContext(ModeCtx);
  const pito = useVoice();
  const seen = useRef(visible); seen.current = visible;
  const busy = useRef(pito.opened); busy.current = pito.opened;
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
  const hearAll = useRef<(t: string) => Promise<void>>(async () => {});
  const talking = useRef(false);
  const lastHeard = useRef(Date.now());
  const chain = useRef<Promise<void>>(Promise.resolve());
  const hearRef = useRef(onHeard); hearRef.current = onHeard;
  const defRef = useRef(def); defRef.current = def;

  const mute = useCallback(() => { run.current++; listener.current?.abort(); listener.current = null; setLive(false); setPartial(''); }, []);
  const stopRef = useRef<() => void>(() => {});
  const stop = useCallback(() => {
    if (!onRef.current) return;
    onRef.current = false; setOn(false); mute(); stopSpeaking(); release(stopRef.current);
    window.dispatchEvent(new CustomEvent('finpilot-wake-pause', { detail: false }));
  }, [mute]);
  stopRef.current = stop;
  const enqueue = useCallback((f: () => Promise<void> | void) => { chain.current = chain.current.then(f).catch(() => ui.toast('Cette phrase n\'a pas pu être notée.', 'err')); }, [ui]);
  const listenNow = useCallback(() => {
    if (!onRef.current || talking.current || busy.current || !prefs.current || document.visibilityState !== 'visible') return;
    listener.current?.abort();
    const mine = ++run.current;
    listener.current = listenAlways(prefs.current, {
      onText: (t) => { if (mine !== run.current) return; lastHeard.current = Date.now(); setPartial(''); enqueue(() => hearAll.current(t)); },
      onPartial: (t) => { if (mine === run.current) setPartial(t); },
      onLive: (v) => { if (mine === run.current) { setLive(v); setLiveMode(stopRef.current, v); } },
      onFatal: (why) => {
        if (mine !== run.current) return;
        stop();
        ui.toast(why === 'not-allowed' ? 'Autorise le micro pour FinPilot dans les réglages du navigateur.' : why === 'audio-capture' ? 'Aucun micro trouvé.' : 'L\'écoute ne marche pas sur ce téléphone pour l\'instant. Tu peux tout noter à la main.', 'err');
      },
    });
  }, [enqueue, stop, ui]);

  const say = useCallback(async (text: string) => {
    if (!prefs.current?.speak || !onRef.current || busy.current) return;
    mute(); // Pito ne doit pas s'entendre lui-même
    const mine = run.current; talking.current = true;
    await speak(toSpoken([text]), prefs.current).catch(() => {});
    if (mine !== run.current) return; // une autre phrase a pris la suite, ou l'écoute est arrêtée
    talking.current = false;
    if (onRef.current) setTimeout(() => { if (mine === run.current) listenNow(); }, 250);
  }, [listenNow, mute]);

  /** La fiche est enregistrée, Pito le dit, puis l'écoute s'arrête. */
  async function finish() {
    const r = await defRef.current.onEnd();
    if (r.done === false) { await say(r.say); return; }
    const name = MODES.find((m) => m.id === self)!.label;
    if (!r.empty) ui.toast(`${name} : fiche enregistrée`);
    await say(r.say);
    const away = !seen.current;
    stop();
    if (away && !r.empty) setEnded({ id: self, text: `${name} : fiche enregistrée`, at: Date.now() });
  }
  hearAll.current = async (t) => {
    const { before, calls } = splitCalls(t, WAKE);
    const ends = (said: string, named: boolean) => { const e = endWanted(said); return !!e && (defRef.current.ends ?? ENDS)(e, named); };
    if (before) { if (ends(before, false)) return finish(); await hearRef.current(before); }
    for (const c of calls) {
      if (!onRef.current) return;
      const quiet = discreetWanted(c), mode = modeWanted(c);
      if (quiet !== null) {
        await setVoicePrefs({ discreet: quiet });
        await say(quiet ? 'D\'accord. Je ne dis plus tes montants à voix haute.' : 'Je dis de nouveau les montants.');
      } else if (mode) { goMode(mode.id); if (mode.id !== self) return; }
      else if (ends(c, true)) return finish();
      else if (outingWanted(c) || forPito(c, !seen.current)) { pito.open(c); return; }
      else if ((await hearRef.current(`${ASSISTANT_NAME}, ${c}`)) === false && c && !seen.current) { pito.open(c); return; }
    }
  };

  const start = useCallback(async () => {
    if (onRef.current) return;
    const mine = ++starts.current;
    onRef.current = true; talking.current = false;
    [prefs.current, lock.current] = await Promise.all([getVoicePrefs(), voiceLockOn().catch(() => false)]);
    if (!onRef.current || mine !== starts.current) return;
    takeOver({ id: self, live: false, stop: stopRef.current });
    setOn(true); lastHeard.current = Date.now();
    window.dispatchEvent(new CustomEvent('finpilot-wake-pause', { detail: true }));
    haptic('ok'); beep();
    defRef.current.onStart?.();
    setTimeout(listenNow, 350);
  }, [listenNow, self]);

  const goMode = useCallback((id: ModeId) => { nav(MODES.find((m) => m.id === id)!.to, id === self ? undefined : { state: { listen: onRef.current } }); }, [nav, self]);
  // Changement de mode à la voix : le nouvel écran reprend l'écoute.
  useEffect(() => {
    if (!(loc.state as { listen?: boolean } | null)?.listen || loc.pathname !== MODES.find((m) => m.id === self)!.to) return;
    nav(loc.pathname, { replace: true, state: null });
    void start();
  }, [loc.state]); // eslint-disable-line react-hooks/exhaustive-deps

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
  // La feuille de Pito est ouverte : il a le micro. À la fermeture, le mode reprend.
  useEffect(() => {
    if (!on) return;
    if (pito.opened) { mute(); talking.current = false; return; }
    const t = setTimeout(listenNow, 400); return () => clearTimeout(t);
  }, [pito.opened]); // eslint-disable-line react-hooks/exhaustive-deps
  // Bouton « Arrêter » de la notification dans l'appli Android
  useEffect(() => { window.addEventListener('finpilot-listen-stop', stop); return () => window.removeEventListener('finpilot-listen-stop', stop); }, [stop]);

  return { on, live, partial, start, stop, say, enqueue, isOn: () => onRef.current, locked: () => lock.current, goMode, visible: () => seen.current, finish: () => enqueue(finish) };
}
