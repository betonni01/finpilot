import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { historyFloor, planFor, usePlan } from '../plan';
import { useNavigate, Link } from 'react-router-dom';
import { Mic, Square, Send, Check, X, Pencil, Volume2, VolumeX, RotateCcw } from 'lucide-react';
import { useData } from '../state';
import { Button, Modal, cx, useUI, Badge } from '../ui/ui';
import { TxForm } from '../ui/forms';
import { endOfTalk } from '../engine/endPhrase';
import { ask, linesToSpeak, type Answer } from '../engine/assistant';
import { pickHeard, stripEcho, YES } from '../engine/voice';
import { answer as answerFlow, askText, confirm, defOf, pickAnswer, answersNow, rows, say as sayOf, turn, type FlowEnv, type FlowState, type Turn } from '../engine/flow';
import { route, type Routed } from '../engine/flows';
import { plain } from '../engine/spoken';
import { fmt } from '../engine/money';
import { updateSettings } from '../db/repo';
import { lockVault } from '../db/vault';
import { getConfig, syncNow } from '../sync/sync';
import { ASSISTANT_NAME, getVoicePrefs, setVoicePrefs, listen, startWake, type Until, micSupported, prepareLocalOnPhone, speak, stopSpeaking, toSpoken, wakeSupported, type Listener, type Tone, type VoicePrefs } from './speech';
import { checkVoice, loadVoiceModel, PHRASE, record, voiceLockOn, type Recording } from './voiceprint';
import { runFlow } from './actions';
import { enableWake } from './WakeInvite';
import { activeProfile, showPicker } from '../db/profiles';
import type { Tx } from '../engine/types';

const Ctx = createContext<{ open: (text?: string) => void; supported: boolean; awake: boolean; /** la feuille de Pito est ouverte */ opened: boolean }>({ open: () => {}, supported: false, awake: false, opened: false });
export const useVoice = () => useContext(Ctx);

type Phase = 'idle' | 'listening' | 'processing' | 'answer' | 'error';

export function VoiceProvider({ children }: { children: ReactNode }) {
  const [openState, setOpen] = useState<{ n: number; text?: string; woke?: boolean } | null>(null);
  const open = useCallback((text?: string) => setOpen((o) => ({ n: (o?.n ?? 0) + 1, text })), []);
  // Réveil par le nom : l'app écoute « Pito » seulement quand elle est à l'écran et que l'assistant est fermé.
  const [wake, setWake] = useState(false);
  const prefsRef = useRef<VoicePrefs | null>(null);
  const [visible, setVisible] = useState(typeof document === 'undefined' || document.visibilityState === 'visible');
  useEffect(() => {
    const read = () => getVoicePrefs().then((p) => { prefsRef.current = p; setWake(p.enabled && p.wake && wakeSupported()); }).catch(() => {});
    const vis = () => setVisible(document.visibilityState === 'visible');
    read();
    window.addEventListener('finpilot-voice-prefs', read);
    document.addEventListener('visibilitychange', vis);
    return () => { window.removeEventListener('finpilot-voice-prefs', read); document.removeEventListener('visibilitychange', vis); };
  }, []);
  // Sur téléphone : préparer l'écoute du téléphone lui-même (modèle téléchargé une fois, en Wi-Fi), quelques secondes après l'ouverture.
  useEffect(() => {
    const t = setTimeout(() => { getVoicePrefs().then(prepareLocalOnPhone).catch(() => {}); }, 6000);
    return () => clearTimeout(t);
  }, []);
  // Sur téléphone, le navigateur n'ouvre le micro qu'après un geste : on attend le premier toucher sur l'app.
  // Le code tapé à l'ouverture compte comme ce geste.
  const [armed, setArmed] = useState(() => typeof navigator !== 'undefined' && !!navigator.userActivation?.hasBeenActive);
  const [awake, setAwake] = useState(false);
  // Le test du micro (Paramètres › Voix) met l'écoute du nom en pause : une seule écoute à la fois.
  const [paused, setPaused] = useState(false);
  useEffect(() => {
    const h = (e: Event) => setPaused(!!(e as CustomEvent).detail);
    window.addEventListener('finpilot-wake-pause', h);
    return () => window.removeEventListener('finpilot-wake-pause', h);
  }, []);
  const ui = useUI();
  useEffect(() => {
    if (armed) return;
    const go = () => setArmed(true);
    window.addEventListener('pointerdown', go, { once: true });
    return () => window.removeEventListener('pointerdown', go);
  }, [armed]);
  useEffect(() => {
    if (!wake || !armed || !visible || openState || paused) return;
    if (!prefsRef.current) return;
    const l = startWake(prefsRef.current,
      (after) => setOpen((o) => ({ n: (o?.n ?? 0) + 1, text: after.length > 2 ? after : undefined, woke: true })),
      (why) => {
        setWake(false);
        ui.toast(why === 'not-allowed' ? `${ASSISTANT_NAME} ne peut pas écouter son nom : autorise le micro pour FinPilot dans les réglages du navigateur. Tu peux toujours toucher le micro en haut.` : why === 'network' ? `Sur ce téléphone, le service d'écoute du navigateur ne répond pas : ${ASSISTANT_NAME} ne peut pas entendre son nom. Touche le micro en haut, il t'écoutera avec la reconnaissance de l'appareil.` : `${ASSISTANT_NAME} ne peut pas écouter son nom sur ce téléphone. Touche le micro en haut pour lui parler.`, 'err');
      },
      setAwake,
    );
    return () => { l.abort(); setAwake(false); };
  }, [wake, armed, visible, openState, paused]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const h = (e: KeyboardEvent) => { if ((e.key === 'v' || e.key === 'V') && !(e.target as HTMLElement)?.closest('input,textarea,select,[contenteditable]') && !e.metaKey && !e.ctrlKey && !e.altKey) { e.preventDefault(); open(); } };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [open]);
  return (
    <Ctx.Provider value={{ open, supported: micSupported(), awake, opened: !!openState }}>
      {children}
      {openState && <VoiceSheet key={openState.n} initialText={openState.text} woke={openState.woke} onClose={() => setOpen(null)} />}
    </Ctx.Provider>
  );
}

export function MicButton({ className, size = 20, label }: { className?: string; size?: number; label?: string }) {
  const { open, awake } = useVoice();
  // Point vert : l'app écoute son nom en ce moment (« Pito, … »).
  return <button onClick={() => open()} className={cx(className, !/\bfixed\b/.test(className ?? '') && 'relative')} aria-label={`${ASSISTANT_NAME}, l'assistant vocal${awake ? ` (j'écoute « ${ASSISTANT_NAME} »)` : ''}`} title={awake ? `Dis « ${ASSISTANT_NAME} » pour me parler` : `${ASSISTANT_NAME}, l'assistant vocal (V)`}><Mic size={size} />{label}{awake && <span className="absolute right-1 top-1 h-2 w-2 animate-pulse rounded-full bg-emerald-500 ring-2 ring-white dark:ring-slate-900" />}</button>;
}

/** Ce qu'on attend de la personne à la voix. */
type Mode = 'free' | 'flow' | 'more' | 'asleep';
/** Rappelle à voix haute la phrase de fin, les premières fois seulement. */
function teachEnd(): string {
  try { const n = Number(localStorage.getItem('finpilot-end-said') || 0); if (n >= 3) return ''; localStorage.setItem('finpilot-end-said', String(n + 1)); return ' Dis « j\'ai fini » quand tu as terminé.'; } catch { return ''; }
}
const YES_ONLY = /^(?:oui|ouvre|ouvre la page)$/;
/** La réponse à la question en cours est-elle déjà claire ? */
function heardAnswer(t: string, f: Turn, e: FlowEnv): boolean {
  const p = plain(t);
  if (f.stage === 'confirm') return /^(?:oui|ouais|ok|d'accord|je confirme|confirme|vas y|c'est bon|annule|non)$/.test(p);
  return f.stage === 'ask' && !!f.slot && f.slot.kind !== 'text' && f.slot.kind !== 'person' && answersNow(f.st, t, e);
}
const BYE = /^(?:non|nan|rien|c'est (?:bon|tout|fini)|ca va|merci|non merci|au revoir|ok|d'accord|termine|a plus|a bientot)(?:\s+(?:merci|pito|c'est (?:bon|tout)|rien|ca va|rien d'autre))*$/;

function VoiceSheet({ onClose, initialText, woke }: { onClose: () => void; initialText?: string; woke?: boolean }) {
  const { s, L, main } = useData();
  const plan = usePlan();
  const envRef = useRef<FlowEnv>({ s, L, ref: L.ref, main });
  envRef.current = { s, L, ref: L.ref, main, limit: plan.limit, has: plan.has };
  const voiceCtx = () => ({ accounts: s.accounts, categories: s.categories, debts: s.debts, main, ref: L.ref });
  const ui = useUI();
  const nav = useNavigate();
  const [prefs, setPrefs] = useState<VoicePrefs | null>(null);
  const [phase, setPhase] = useState<Phase>('idle');
  const [text, setText] = useState('');
  const [partial, setPartial] = useState('');
  const [greeting, setGreeting] = useState('');
  const wokeIdle = useRef(!!woke && !initialText);
  const [level, setLevel] = useState(0);
  const [err, setErr] = useState('');
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [flow, setFlowState] = useState<Turn | null>(null);
  const flowRef = useRef<Turn | null>(null);
  const setFlow = (t: Turn | null) => { flowRef.current = t; setFlowState(t); };
  const [handOff, setHandOff] = useState<{ page: string; say: string } | null>(null);
  const [finished, setFinished] = useState('');
  const [edit, setEdit] = useState<Partial<Tx> | null>(null);
  const [muted, setMuted] = useState(false);
  const mutedRef = useRef(false);
  const listener = useRef<Listener | null>(null);
  const mode = useRef<Mode>('free');
  const heardRef = useRef<(t: string, mode: Mode) => void>(() => {});
  const [hint, setHint] = useState('');
  const [loadPct, setLoadPct] = useState<number | null>(null);
  const spokenRef = useRef('');
  const askCtx = useRef<Answer['ctx']>(undefined);
  const followUp = useRef(false);
  const echoes = useRef(0);
  const silences = useRef(0);
  const epoch = useRef(0);
  const later = useRef<ReturnType<typeof setTimeout> | null>(null);
  const startRef = useRef<(m?: Mode, seed?: string) => void>(() => {});
  /** l'écoute en cours attend « j'ai fini » */
  const [untilEnd, setUntilEnd] = useState(false);
  const kept = useRef('');
  const busy = useRef(false);
  // Verrou par la voix : sons de la conversation (écoute sur l'appareil seulement) et dernière vérification réussie.
  const lockOn = useRef(false);
  const audios = useRef<Float32Array[]>([]);
  const trusted = useRef(0);
  const recording = useRef<Recording | null>(null);
  const [signing, setSigning] = useState(false);
  const cancelLater = () => { if (later.current) { clearTimeout(later.current); later.current = null; } };
  const quiet = () => { listener.current?.abort(); recording.current?.abort(); stopSpeaking(); };

  const say = useCallback(async (t: string, tone: Tone = 'normal') => {
    if (!prefs?.speak || mutedRef.current || !t) return;
    spokenRef.current = t;
    await speak(t, prefs, tone);
  }, [prefs]);

  // ---------------------------------------------------------------- écoute
  /** Une demande va jusqu'à « j'ai fini ». Une réponse courte à une question de Pito (oui, un nom, un montant) finit d'elle-même. */
  const untilOf = (m: Mode, seed?: string): Until => {
    const f = m === 'flow' ? flowRef.current : null;
    if (m === 'asleep') return { complete: (t) => YES.test(plain(t)) || BYE.test(plain(t)) || /^(?:non|pas encore|attends?)$/.test(plain(t)) };
    if (m === 'more') return { end: true, complete: (t) => BYE.test(plain(t)) || YES_ONLY.test(plain(t)) };
    if (!f) return { end: true, seed };
    if (f.stage === 'ask' && f.slot && (f.slot.kind === 'names' || (f.slot.kind === 'text' && /message/i.test(f.slot.label)))) return { end: true };
    return { complete: (t) => heardAnswer(t, f, envRef.current) };
  };
  const start = useCallback((m: Mode = 'free', seed?: string) => {
    if (!prefs || !micSupported()) return;
    cancelLater();
    const mine = ++epoch.current;
    stopSpeaking();
    listener.current?.abort();
    mode.current = m;
    setErr(''); setPartial(seed ?? '');
    const until = untilOf(m, seed);
    setUntilEnd(!!until.end);
    const arm = () => {
      if (epoch.current !== mine) return;
      listener.current = listen(prefs, {
        onPartial: setPartial,
        onProgress: (pct) => setLoadPct(pct),
        onHint: (t) => { if (epoch.current === mine) setHint(t); },
        onState: (st) => {
          if (st === 'loading') { setPhase('processing'); setHint('Je prépare le modèle vocal, une seule fois…'); return; }
          if (st === 'processing') { setPhase('processing'); setHint('Je transcris…'); return; }
          if (st === 'listening') { setPhase('listening'); setHint(''); setLoadPct(null); }
        },
        onLevel: setLevel,
        onAsleep: (t) => { if (epoch.current === mine) asleep(t); },
        onAudio: (x) => { if (lockOn.current) audios.current.push(x); },
        onFinal: (heard, alternatives) => {
          setPartial(''); setLoadPct(null);
          window.dispatchEvent(new Event('finpilot-activity'));
          const f = m === 'flow' ? flowRef.current : null;
          if (m === 'asleep') { heardRef.current(heard, m); return; }
          // Le téléphone a hésité : on garde la proposition qui répond à la question, ou qui a du sens.
          const t = !alternatives ? heard : f ? pickAnswer(alternatives, f.st, envRef.current) : m === 'more' ? heard : pickHeard(alternatives, voiceCtx());
          const fresh = f ? answerEcho(t, spokenRef.current) : stripEcho(t, spokenRef.current);
          if (!fresh) {
            if (echoes.current++ < 1) { followUp.current = true; startRef.current(m); }
            else { echoes.current = 0; followUp.current = false; setErr(''); setPhase('idle'); }
            return;
          }
          echoes.current = 0; silences.current = 0;
          followUp.current = false;
          heardRef.current(fresh, m);
        },
        onError: (msg) => {
          if (!msg) return;
          setLoadPct(null);
          const silent = /rien entendu|rien compris/i.test(msg);
          if (m === 'asleep' && silent) { setPhase('idle'); setText(kept.current); setErr('J\'ai gardé ce que tu as dit. Touche « Envoyer », ou le micro pour continuer.'); return; }
          // Appelé par son nom mais rien demandé ensuite : il se retire sans message d'erreur, comme un assistant de téléphone.
          if (wokeIdle.current && silent) { onClose(); return; }
          if (m === 'more' && silent) { if (flowRef.current) setPhase('idle'); else onClose(); return; }
          if (m === 'flow' && flowRef.current && silent) { unheard(); return; }
          if (followUp.current && silent) { followUp.current = false; setErr(''); setPhase('idle'); return; }
          setErr(msg); setPhase(flowRef.current ? 'idle' : 'error');
        },
      }, until);
    };
    // Laisse retomber le haut-parleur avant de rouvrir le micro, sinon la question suivante est l'ancienne réponse.
    if (spokenRef.current) later.current = setTimeout(arm, 320);
    else arm();
  }, [prefs]); // eslint-disable-line
  startRef.current = start;

  /** Plus un mot depuis une minute : rien n'est fait, le texte est gardé et Pito demande si c'est fini. */
  async function asleep(t: string) {
    const mine = ++epoch.current;
    listener.current?.abort();
    kept.current = t; setPartial(t); setPhase('idle');
    await say('Tu as fini ?');
    if (epoch.current === mine) startRef.current('asleep');
  }

  /** Pas de réponse à une question : il la repose une fois, puis attend sans insister. */
  async function unheard() {
    const f = flowRef.current;
    if (!f) return;
    if (silences.current++ > 0) { setPhase('idle'); setErr('Je n\'ai rien entendu. Touche le micro pour répondre, ou écris ta réponse.'); return; }
    const mine = epoch.current;
    setPhase('idle');
    await say(f.stage === 'ask' && f.slot ? `Je n'ai pas entendu. ${toSpoken([askText(f.slot, f.st, envRef.current)])}` : f.stage === 'fix' ? 'Je n\'ai pas entendu. Que veux-tu changer ?' : 'Je n\'ai pas entendu. Dis oui pour confirmer, ou non pour corriger.');
    if (epoch.current === mine && flowRef.current) startRef.current('flow');
  }

  useEffect(() => {
    getVoicePrefs().then(setPrefs);
    voiceLockOn().then((on) => { lockOn.current = on; if (on) loadVoiceModel().catch(() => {}); }).catch(() => {});
    return () => { cancelLater(); epoch.current++; quiet(); };
  }, []);
  useEffect(() => {
    if (!prefs) return;
    // Appelé par son nom avec un début de phrase : il écoute la suite, jusqu'à « j'ai fini ».
    if (initialText && woke && micSupported()) { const done = endOfTalk(initialText); if (done) { setText(done); handle(done, true); } else start('free', initialText); }
    else if (initialText) { setText(initialText); handle(initialText, !!woke); }
    else if (woke) {
      // « Pito » : il répond comme un assistant de téléphone, puis écoute la demande.
      const pn = activeProfile().name;
      const first = (s.settings.userName || (pn !== 'Mon profil' && pn !== 'Nouveau' ? pn : '') || '').trim().split(/\s+/)[0];
      const hello = `Oui${first ? `, ${first}` : ''} ? Je t'écoute.`;
      setGreeting(hello);
      (async () => { await say(hello + teachEnd()); if (micSupported()) start(); })();
    }
    else if (micSupported()) start();
    else { setErr("La reconnaissance vocale n'est pas disponible ici : écris ta demande ci-dessous."); setPhase('error'); }
  }, [prefs]); // eslint-disable-line

  // ---------------------------------------------------------------- compréhension
  async function handle(raw: string, spoken = false) {
    const t = raw.trim();
    if (!t || busy.current) return;
    wokeIdle.current = false;
    if (!spoken) { listener.current?.abort(); audios.current = []; }
    setPhase('processing'); setErr(''); setFinished(''); setHandOff(null);
    const r = route(t, envRef.current);
    if (r.cmd) return command(r.cmd);
    if (r.hand) {
      setAnswer(null); setFlow(null); setHandOff(r.hand); setPhase('idle');
      await say(toSpoken([r.hand.say]));
      return;
    }
    if (r.cant || r.lost) {
      // Deux réponses bien différentes : « je ne peux pas » (compris) et « je n'ai pas compris ».
      const a: Answer = r.lost ?? { text: [r.cant!], level: 'info' };
      setFlow(null); setAnswer(a); setPhase('answer');
      return listenAfter(toSpoken(linesToSpeak({ ...a, text: a.text.slice(0, 2) })));
    }
    if (r.flow) return open(r.flow);
    const intent = r.intent!;
    if (intent.type === 'theme') {
      await updateSettings({ theme: intent.mode }, 'Apparence changée à la voix');
      setPhase('idle'); await say(intent.mode === 'dark' ? 'Mode nuit activé.' : intent.mode === 'light' ? 'Mode jour activé.' : 'L\'apparence suit maintenant ton téléphone.'); onClose(); return;
    }
    if (intent.type === 'nav') { setPhase('idle'); await say(`J'ouvre ${intent.label}.`); nav(intent.to); onClose(); return; }
    if (intent.type === 'simulate') {
      setPhase('idle');
      await say(`Je simule ${intent.label} à ${toSpoken([fmt(intent.amount, intent.currency)])}.`);
      nav(`/simulations?objet=${encodeURIComponent(intent.label)}&prix=${intent.amount}${intent.installments ? `&fois=${intent.installments}` : ''}`); onClose(); return;
    }
    if (intent.type === 'incomplete') { setErr(`Il me manque ${intent.missing}. Peux-tu répéter avec ${intent.missing} ?`); setPhase('error'); await say(`Il me manque ${intent.missing}.`); return; }
    const a = ask(L, t, askCtx.current, historyFloor(plan, L.ref));
    askCtx.current = a.ctx;
    setFlow(null); setAnswer(a); setPhase('answer');
    const said = toSpoken(linesToSpeak(a));
    if (said && said === spokenRef.current) {
      await say('Même réponse qu\'à l\'instant. Pose une question différente.');
      return;
    }
    await listenAfter(said, a.level === 'risque' || a.level === 'tendu' ? 'serious' : 'normal');
  }
  /** Dit la réponse, puis rouvre le micro pour la suite. */
  async function listenAfter(said: string, tone: Tone = 'normal') {
    const mine = epoch.current;
    await say(said, tone);
    if (epoch.current !== mine) return;
    followUp.current = true;
    later.current = setTimeout(() => { later.current = null; if (epoch.current === mine) startRef.current(); }, 280);
  }

  async function command(c: NonNullable<Routed['cmd']>) {
    setPhase('idle');
    if (c === 'close') { onClose(); return; }
    if (c === 'back') { onClose(); nav(-1); return; }
    if (c === 'profile') { await say('Choisis le profil.'); showPicker(); return; }
    if (c === 'wakeOn' || c === 'wakeOff') {
      try { if (c === 'wakeOn') await enableWake(); else await setVoicePrefs({ wake: false }); } catch (e) { const m = (e as Error).message; setErr(m); await say(m); return; }
      const m = c === 'wakeOn' ? `C'est activé. Dis « ${ASSISTANT_NAME} » quand tu veux.` : 'D\'accord, je n\'écoute plus mon nom.';
      ui.toast(m); await say(m); onClose(); return;
    }
    if (c === 'faster' || c === 'slower') {
      const rate = Math.min(1.6, Math.max(0.6, Math.round(((prefs?.rate ?? 1) + (c === 'faster' ? 0.2 : -0.2)) * 10) / 10));
      await setVoicePrefs({ rate });
      if (prefs) { setPrefs({ ...prefs, rate }); await speak(c === 'faster' ? 'Je parle plus vite, comme ça.' : 'Je parle plus lentement, comme ça.', { ...prefs, rate }); }
      onClose(); return;
    }
    if (c === 'rates' || c === 'read') {
      try {
        if (c === 'rates') { const { refreshRates } = await import('../db/rates'); await refreshRates(true); }
        else { const { listNotices, markNotice } = await import('../sync/board'); for (const n of await listNotices()) await markNotice(n.id); }
        const m = c === 'rates' ? 'Les taux de change sont à jour.' : 'Tes notifications sont marquées comme lues.';
        ui.toast(m); await say(m); onClose();
      } catch (e) { const m = `Ça n'a pas marché : ${(e as Error).message}`; setErr(m); await say(m); }
      return;
    }
    if (c === 'lock') { await say('Je verrouille l\'application.'); onClose(); lockVault(); return; }
    if (c === 'discreet' || c === 'aloud') { await setVoicePrefs({ discreet: c === 'discreet' }); await say(c === 'discreet' ? 'D\'accord. Je ne dis plus tes montants à voix haute.' : 'Je dis de nouveau les montants.'); onClose(); return; }
    if (c === 'mute' || c === 'unmute') {
      const on = c === 'unmute';
      await setVoicePrefs({ speak: on });
      if (prefs) setPrefs({ ...prefs, speak: on });
      if (on && prefs) await speak('Je parle de nouveau.', prefs); else stopSpeaking();
      ui.toast(on ? 'Je lis de nouveau mes réponses.' : 'Je ne parle plus. Dis « parle » pour me réentendre.');
      onClose(); return;
    }
    if (!(await getConfig())?.access) { const m = 'Tu n\'as pas de compte connecté sur ce téléphone.'; setErr(m); await say(m); return; }
    await say('Je mets tes données à jour.');
    try { await syncNow(); ui.toast('Données à jour'); await say('C\'est à jour.'); onClose(); } catch (e) { const m = `La mise à jour n'a pas marché : ${(e as Error).message}`; setErr(m); await say(m); }
  }

  /** Nouvelle action : elle avance question par question jusqu'au « oui ». */
  async function open(st: FlowState) {
    const def = defOf(st);
    let cur = st;
    if (st.id === 'logout' && !(await getConfig())?.access) cur = { ...st, data: { ...st.data, local: true } };
    silences.current = 0;
    if (def.feature && !plan.has(def.feature)) {
      const need = planFor(def.feature);
      setAnswer(null);
      return show({ st: cur, stage: 'blocked', say: `Cette action est dans la formule ${need.name}, à ${fmt(need.month, 'XOF')} par mois. Veux-tu que j'ouvre la page des formules ?` }, '/abonnement');
    }
    return show(turn(cur, envRef.current, '', true));
  }

  const [gate, setGate] = useState<string | null>(null);
  const gateRef = useRef<string | null>(null);
  gateRef.current = gate;
  async function show(t: Turn, page: string | null = null) {
    cancelLater();
    const mine = ++epoch.current;
    listener.current?.abort();
    setAnswer(null); setErr(''); setText(''); setGate(page);
    if (t.stage === 'cancel') { setFlow(null); setPhase('idle'); setFinished(t.say); await say(t.say); if (epoch.current === mine) more(); return; }
    setFlow(t); setPhase('idle');
    await say(toSpoken([t.say]));
    if (epoch.current !== mine) return;
    if (t.stage === 'blocked') { more(); return; }
    if (t.stage === 'confirm' && !prefs?.vocalConfirm) return;
    start('flow');
  }

  /** Réponse à la question en cours, dite ou écrite. */
  async function reply(t: string, spoken: boolean) {
    const f = flowRef.current;
    if (!f || busy.current) return;
    if (!spoken) audios.current = [];
    if (f.stage === 'blocked') { setFlow(null); return handle(t, spoken); }
    setPhase('processing');
    const next = f.stage === 'ask' ? answerFlow(f.st, t, envRef.current) : confirm(f.st, t, envRef.current);
    if (next.stage === 'yes') return validate(spoken);
    return show(next);
  }

  heardRef.current = (t, m) => {
    if (m === 'asleep') {
      const p = plain(t);
      const all = kept.current;
      if (YES.test(p) || endOfTalk(t) !== null || BYE.test(p) && !/^(?:non|nan)\b/.test(p)) { heardRef.current(all, flowRef.current ? 'flow' : 'free'); return; }
      start('free', /^(?:non|nan|pas encore|attends?)$/.test(p) ? all : `${all} ${t}`); return;
    }
    setText(t);
    if (m === 'flow' && flowRef.current) { reply(t, true); return; }
    if (m === 'more' && flowRef.current && YES.test(plain(t))) { nav(gateRef.current ?? defOf(flowRef.current.st).page); onClose(); return; }
    if (m === 'more' && BYE.test(plain(t))) { setPhase('idle'); say('D\'accord. À bientôt !').then(onClose); return; }
    handle(t, true);
  };

  // ---------------------------------------------------------------- voix du propriétaire
  /** Signature vocale : la personne dit une courte phrase, comparée à l'empreinte enregistrée sur ce téléphone. */
  async function owner(danger: boolean): Promise<boolean> {
    if (!danger && Date.now() - trusted.current < 120_000) return true;
    const ok = () => { trusted.current = Date.now(); return true; };
    // Écoute sur l'appareil : on a déjà le son de la conversation, inutile de faire répéter.
    const heard = audios.current; audios.current = [];
    if (heard.length) {
      try {
        const res = await Promise.all(heard.map((x) => checkVoice(x)));
        if (res.includes('ok') && !res.includes('other')) return ok();
      } catch { /* on passe à la signature */ }
    }
    setSigning(true);
    try {
      for (let i = 0; i < 2; i++) {
        const mine = ++epoch.current;
        setPhase('processing'); setHint(''); setErr('');
        await say(i ? 'Je n\'ai pas reconnu ta voix. Encore une fois.' : `Pour vérifier que c'est toi, dis : « ${PHRASE} ».`);
        await new Promise((r) => setTimeout(r, 320));
        if (epoch.current !== mine) return false;
        const rec = record(setLevel, () => setPhase('listening'));
        recording.current = rec;
        const audio = await rec.done;
        recording.current = null;
        setPhase('processing'); setHint('Je vérifie ta voix…');
        if ((await checkVoice(audio)) === 'ok') return ok();
      }
    } finally { setSigning(false); setHint(''); recording.current = null; }
    const m = 'Ce n\'est pas la voix du propriétaire, je ne fais rien.';
    setErr(`${m} Tu peux confirmer avec le bouton.`); setPhase('idle');
    await say(m);
    return false;
  }

  // ---------------------------------------------------------------- enregistrement
  /** spoken : confirmé à la voix. Le bouton, lui, suppose le téléphone déjà déverrouillé par le code. */
  async function validate(spoken: boolean) {
    const f = flowRef.current;
    if (!f || f.stage === 'blocked' || busy.current) return;
    busy.current = true;
    listener.current?.abort();
    const def = defOf(f.st);
    try {
      if (spoken && lockOn.current && !(await owner(!!def.danger))) return;
      const out = f.st.id === 'logout';
      if (out) await say(f.st.data.local ? 'Je verrouille l\'application. À bientôt !' : 'Je te déconnecte. À bientôt !');
      setPhase('processing'); setHint('J\'enregistre…');
      const page = await runFlow(f.st, envRef.current);
      const done = sayOf(def.done, f.st.data, envRef.current);
      ui.toast(done);
      setFlow(null); setHint(''); setPhase('idle');
      if (out) { onClose(); return; }
      if (page) { say(toSpoken([done])); nav(page); onClose(); return; }
      setFinished(done);
      busy.current = false;
      const mine = ++epoch.current;
      // À la voix, la conversation continue : « Autre chose ? ». Au bouton, il se retire.
      const go = (spoken || prefs?.continuous) && micSupported();
      await say(go ? `${toSpoken([done])} Autre chose ?` : toSpoken([done]));
      if (epoch.current !== mine) return;
      if (go) more(); else onClose();
    } catch (e) {
      const m = (e as Error).message;
      setHint(''); setPhase('idle');
      if (!m) return;
      setErr(m);
      await say(toSpoken([m]));
    } finally { busy.current = false; }
  }
  function more() { if (micSupported() && prefs?.vocalConfirm) start('more'); }

  /** Toucher une ligne du récapitulatif : Pito redemande cette seule information. */
  function redo(key: string) {
    const f = flowRef.current;
    if (!f || busy.current) return;
    quiet();
    show(turn({ ...f.st, fix: false, redo: key }, envRef.current));
  }
  function openEditor() {
    const f = flowRef.current;
    if (!f) return;
    epoch.current++; quiet();
    const d = f.st.data;
    const old = d.txId ? s.txs.find((x) => x.id === d.txId) : undefined;
    if (f.st.id === 'transfer') setEdit({ kind: 'transfer', amount: d.amount, accountId: d.fromId, toAccountId: d.toId, date: d.date, label: d.label });
    else setEdit({ ...(old ?? { kind: d.kind }), amount: d.amount, accountId: d.accountId, date: d.date, label: d.label, categoryId: d.categoryId, payee: d.payee, method: d.method });
  }

  const listening = phase === 'listening';
  const lines = flow ? rows(flow.st, envRef.current) : [];
  const choices = flow?.stage === 'ask' && flow.slot?.kind === 'choice' ? flow.slot.options?.(flow.st.data, envRef.current) ?? [] : [];
  const editable = flow && (flow.st.id === 'tx' || flow.st.id === 'transfer');
  return (
    <>
      <Modal open={!edit} onClose={() => { epoch.current++; quiet(); onClose(); }} title={<span className="flex items-center gap-2"><Mic size={18} />{ASSISTANT_NAME}{prefs && <Badge tone="slate">{prefs.engine === 'local' ? 'privé, sur l\'appareil' : prefs.engine === 'browser' ? 'navigateur' : 'automatique'}</Badge>}</span>}>
        <div className="space-y-4">
          {flow && !signing && <p role="status" className="text-center text-base font-semibold">{flow.stage === 'confirm' && !defOf(flow.st).question ? 'Puis-je confirmer ?' : flow.say}</p>}
          {signing && <p role="status" className="text-center text-base font-semibold">Dis : « {PHRASE} »</p>}
          <div className="flex flex-col items-center gap-3 py-2">
            <button onClick={() => (listening ? (signing ? recording.current?.stop() : listener.current?.stop()) : start(flow && flow.stage !== 'blocked' ? 'flow' : 'free'))} disabled={phase === 'processing' || !micSupported()}
              className={cx('relative flex h-20 w-20 items-center justify-center rounded-full text-white shadow-lg transition', listening ? 'bg-rose-500' : 'bg-brand-600 dark:bg-brand-500 dark:text-slate-950', phase === 'processing' && 'opacity-60')} aria-label={listening ? 'Arrêter' : 'Parler'}>
              {listening && <span className="absolute inset-0 animate-ping rounded-full bg-rose-400/40" style={{ transform: `scale(${1 + level * 0.6})` }} />}
              {listening ? <Square size={26} /> : <Mic size={30} />}
            </button>
            <div className="min-h-5 text-center text-sm text-slate-500">
              {listening ? (hint ? hint : signing ? 'Je vérifie que c\'est bien toi…' : flow ? (flow.stage === 'confirm' ? 'Dis « oui », « non », ou ce qu\'il faut changer…' : 'Je t\'écoute…') : finished ? 'Autre chose ? Parle, ou ferme.' : answer ? 'Autre question ? Parle, je m\'arrête quand tu t\'arrêtes.' : greeting || 'Je t\'écoute… parle, je m\'arrête quand tu t\'arrêtes.') : phase === 'processing' ? (hint || 'Je réfléchis…') : flow ? (flow.stage === 'blocked' ? 'Touche le micro pour demander autre chose' : 'Touche le micro pour répondre') : answer ? 'Touche le micro pour une autre question' : 'Touche le micro et parle'}
              {loadPct != null && phase === 'processing' && <div className="text-xs text-slate-500">{Math.round(loadPct)} %</div>}
            </div>
            {partial && <p className="text-center text-base italic text-slate-700 dark:text-slate-200">« {partial} »</p>}
            {listening && untilEnd && !signing && <>
              <p className="text-center text-sm font-medium text-slate-600 dark:text-slate-300">Prends ton temps. Dis « j'ai fini » ou « c'est tout » quand tu as terminé.</p>
              {partial && <Button variant="primary" icon={<Check size={16} />} onClick={() => listener.current?.stop()}>J'ai fini</Button>}
            </>}
          </div>

          {err && <div role="alert" className="rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-800 dark:bg-amber-500/10 dark:text-amber-300">{err}</div>}
          {finished && !flow && <div className="flex items-center gap-2 rounded-xl bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-800 dark:bg-emerald-500/10 dark:text-emerald-300"><Check size={16} className="shrink-0" />{finished}</div>}

          {choices.length > 1 && choices.length <= 12 && <div className="flex flex-wrap justify-center gap-2">{choices.map((o) => <button key={o.id} type="button" onClick={() => { quiet(); reply(o.label, false); }} className="min-h-10 rounded-full bg-slate-100 px-3.5 py-2 text-sm font-medium text-slate-800 dark:bg-slate-800 dark:text-slate-200">{o.label}</button>)}</div>}

          {flow && (
            <div className="rounded-xl ring-1 ring-slate-200 dark:ring-slate-700">
              <div className="border-b border-slate-100 px-4 py-2.5 font-medium dark:border-slate-800">{sayOf(defOf(flow.st).title, flow.st.data, envRef.current)}</div>
              {lines.length > 0 && <div className="divide-y divide-slate-100 text-sm dark:divide-slate-800">{lines.map((l) => (
                <button key={l.key} type="button" disabled={!l.editable || flow.stage === 'blocked'} onClick={() => redo(l.key)} aria-label={`Changer : ${l.k}, ${l.v}`} className="flex w-full items-center justify-between gap-3 px-4 py-2.5 text-left">
                  <span className="text-slate-500">{l.k}</span><span className="flex items-center gap-2 text-right font-medium">{l.v}{l.editable && flow.stage !== 'blocked' && <Pencil size={13} className="shrink-0 text-slate-500" />}</span>
                </button>))}</div>}
              <div className="flex flex-wrap justify-end gap-2 border-t border-slate-100 px-4 py-3 dark:border-slate-800">
                <Button variant="ghost" icon={<X size={15} />} onClick={() => { epoch.current++; quiet(); setFlow(null); setErr(''); setPhase('idle'); }}>Annuler</Button>
                {flow.stage === 'blocked' && <Button onClick={() => { nav(gate ?? defOf(flow.st).page); onClose(); }}>{gate ? 'Voir les formules' : 'Ouvrir la page'}</Button>}
                {editable && flow.stage !== 'blocked' && <Button icon={<Pencil size={15} />} onClick={openEditor}>Modifier</Button>}
                {flow.stage === 'confirm' && <Button variant="primary" icon={<Check size={15} />} onClick={() => { epoch.current++; quiet(); validate(false); }}>Confirmer</Button>}
              </div>
            </div>
          )}

          {handOff && (
            <div className="space-y-3 rounded-xl bg-slate-50 px-4 py-3 text-sm dark:bg-slate-800/60">
              <p>{handOff.say}</p>
              <Button size="sm" variant="primary" onClick={() => { nav(handOff.page); onClose(); }}>Ouvrir la page</Button>
            </div>
          )}

          {answer && (
            <div className="space-y-1.5 rounded-xl bg-slate-50 px-4 py-3 text-sm dark:bg-slate-800/60">
              {answer.text.map((l, j) => <p key={j}>{l.split(/(\*\*[^*]+\*\*)/g).map((x, k) => (x.startsWith('**') ? <b key={k}>{x.slice(2, -2)}</b> : <span key={k}>{x}</span>))}</p>)}
              {answer.suggestions?.length ? <div className="flex flex-wrap gap-2 pt-1">{answer.suggestions.map((x) => <button key={x} type="button" onClick={() => { setText(x); handle(x); }} className="rounded-full bg-white px-3 py-1.5 text-left text-xs font-medium text-slate-700 ring-1 ring-slate-200 dark:bg-slate-800 dark:text-slate-200 dark:ring-slate-700">{x}</button>)}</div> : null}
              {answer.actions?.length ? <div className="flex flex-wrap gap-3 pt-1">{answer.actions.map((a) => <Link key={a.to} to={a.to} onClick={onClose} className="text-xs font-medium text-brand-600 hover:underline">{a.label} →</Link>)}</div> : null}
            </div>
          )}

          <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); if (!text.trim()) return; epoch.current++; quiet(); if (flow) reply(text, false); else handle(text); }}>
            <input value={text} onChange={(e) => setText(e.target.value)} placeholder={flow && flow.stage !== 'blocked' ? '…ou écris ta réponse' : '…ou écris ta demande'} className="h-10 min-w-0 flex-1 rounded-lg bg-slate-100 px-3 text-base focus:outline-none focus:ring-2 focus:ring-brand-500 dark:bg-slate-800" />
            <Button type="submit" icon={<Send size={15} />} aria-label="Envoyer" />
            <Button type="button" variant="ghost" icon={muted ? <VolumeX size={15} /> : <Volume2 size={15} />} onClick={() => { mutedRef.current = !muted; setMuted(!muted); stopSpeaking(); }} aria-label={muted ? 'Activer la voix' : 'Couper la voix'} />
          </form>
          {phase === 'error' && micSupported() && <div className="flex justify-center"><Button size="sm" variant="soft" icon={<RotateCcw size={14} />} onClick={() => start()}>Réessayer</Button></div>}
          {!flow && !answer && !finished && !handOff && <Examples onPick={(t) => { setText(t); handle(t); }} />}
          {prefs && !prefs.wake && wakeSupported() && !flow && !answer && !finished && !handOff && (
            <button type="button" onClick={async () => { try { await enableWake(); setPrefs({ ...prefs, wake: true }); ui.toast(`C'est activé : dis « ${ASSISTANT_NAME} » quand l'app est ouverte.`); } catch (e) { ui.toast((e as Error).message, 'err'); } }} className="w-full rounded-xl bg-brand-50 px-3 py-2.5 text-left text-xs font-semibold text-brand-800 dark:bg-brand-500/10 dark:text-brand-200">
              Astuce : appelle-moi par mon nom, « {ASSISTANT_NAME} », sans toucher l'écran. Touche ici pour l'activer.
            </button>
          )}
        </div>
      </Modal>
      <TxForm open={!!edit} onClose={() => { setEdit(null); onClose(); }} initial={edit ?? undefined} />
    </>
  );
}

/** Le micro a-t-il repris la question de Pito ? Une réponse courte reprend souvent un mot de la question (« Moov Money ») : elle compte. */
export function answerEcho(heard: string, spoken: string): string | null {
  const h = plain(heard);
  return h.split(' ').length >= 5 && ` ${plain(spoken)} `.includes(` ${h} `) ? null : heard;
}

function Examples({ onPick }: { onPick: (t: string) => void }) {
  const ex = ['Crée-moi une dette', 'Je dois 5 000 à Koffi pour vendredi', 'Zém 500', "Maman m'a envoyé 20 mille sur Moov", 'Crée une tontine', 'Je peux dépenser combien par jour ?', "Combien j'ai sur MoMo ?", 'Déconnecte-moi'];
  return (
    <div>
      <div className="mb-1.5 text-xs text-slate-500">Exemples (touche pour essayer) :</div>
      <div className="flex flex-wrap gap-1.5">{ex.map((e) => <button key={e} onClick={() => onPick(e)} className="rounded-full bg-slate-100 px-2.5 py-1 text-xs hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700">{e}</button>)}</div>
    </div>
  );
}
