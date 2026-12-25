import { useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { AudioLines, Mic } from 'lucide-react';
import { Button, Modal, useUI } from '../ui/ui';
import { ASSISTANT_NAME, getVoicePrefs, setVoicePrefs, wakeSupported } from './speech';
import { useVoice } from './VoiceAssistant';

/** Demande le micro tout de suite (le téléphone n'accepte qu'après un geste), puis active l'appel par le nom. */
export async function enableWake(): Promise<void> {
  if (navigator.mediaDevices?.getUserMedia) {
    try {
      const st = await navigator.mediaDevices.getUserMedia({ audio: true });
      st.getTracks().forEach((t) => t.stop());
    } catch (e) {
      const n = (e as DOMException)?.name;
      throw new Error(n === 'NotAllowedError'
        ? 'Le micro est bloqué. Autorise-le pour FinPilot dans les réglages du navigateur (le cadenas, à côté de l\'adresse), puis réessaie.'
        : n === 'NotFoundError' ? 'Aucun micro trouvé sur cet appareil.' : 'Le micro ne répond pas. Ferme les autres applis qui l\'utilisent, puis réessaie.');
    }
  }
  await setVoicePrefs({ enabled: true, wake: true });
}
/** null : pas encore lu. */
export function useWake(): boolean | null {
  const [on, setOn] = useState<boolean | null>(null);
  useEffect(() => {
    const read = () => { getVoicePrefs().then((p) => setOn(p.enabled && p.wake)).catch(() => {}); };
    read();
    window.addEventListener('finpilot-voice-prefs', read);
    return () => window.removeEventListener('finpilot-voice-prefs', read);
  }, []);
  return on;
}

const ASKED = 'finpilot-wake-asked';
const asked = () => { try { return sessionStorage.getItem(ASKED) === '1'; } catch { return false; } };

/** À chaque ouverture de l'app, tant que ce n'est pas activé : « Veux-tu m'appeler par mon nom ? ». Une fois par ouverture, sur l'accueil. */
export function WakeInvite() {
  const on = useWake();
  const { opened } = useVoice();
  const loc = useLocation();
  const [show, setShow] = useState(false);
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  useEffect(() => {
    if (on !== false || loc.pathname !== '/' || opened || asked() || !wakeSupported()) return;
    const t = setTimeout(() => { try { sessionStorage.setItem(ASKED, '1'); } catch { /* navigation privée */ } setShow(true); }, 900);
    return () => clearTimeout(t);
  }, [on, loc.pathname, opened]);
  // Il a dit « Pito » : la conversation prend la place de la question.
  useEffect(() => { if (opened) setShow(false); }, [opened]);
  const yes = async () => {
    setBusy(true); setErr('');
    try { await enableWake(); setDone(true); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <Modal open={show} onClose={() => setShow(false)} title={done ? 'C\'est activé' : 'Parle-moi, je m\'occupe du reste'}>
      <div className="space-y-4 pb-2 text-center">
        <span className="mx-auto flex h-20 w-20 items-center justify-center rounded-full bg-brand-600 text-white shadow-lg dark:bg-brand-500 dark:text-slate-950"><Mic size={34} /></span>
        {done ? (
          <>
            <p className="text-base font-semibold">Essaie maintenant : dis « {ASSISTANT_NAME} »</p>
            <p className="text-sm text-slate-600 dark:text-slate-300">Il te répond, puis tu demandes. Par exemple : « j'ai payé 500 francs de zém », ou « combien je peux dépenser ? ».</p>
            <Button variant="primary" className="h-12 w-full" onClick={() => setShow(false)}>D'accord</Button>
          </>
        ) : (
          <>
            <p className="text-base font-semibold">Veux-tu appeler {ASSISTANT_NAME} à haute voix ?</p>
            <p className="text-sm text-slate-600 dark:text-slate-300">Dis « {ASSISTANT_NAME} », puis ce que tu veux : noter une dépense, préparer un budget, connaître ton solde. Pas besoin de toucher l'écran ni d'écrire.</p>
            <p className="text-xs text-slate-500 dark:text-slate-400">{ASSISTANT_NAME} écoute son nom seulement quand FinPilot est ouvert à l'écran. En général, c'est le service vocal de ton téléphone (Google ou Apple) qui comprend les mots, par Internet.</p>
            {err && <p role="alert" className="text-sm text-rose-600">{err}</p>}
            <div className="space-y-2">
              <Button variant="primary" className="h-12 w-full" disabled={busy} onClick={yes}>{busy ? 'Un instant…' : 'Oui, activer'}</Button>
              <Button variant="ghost" className="h-11 w-full" onClick={() => setShow(false)}>Plus tard</Button>
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}

const IDEAS = ['J\'ai payé 500 francs de zém', 'J\'ai vendu 3 pagnes à 5 000', 'Combien je peux dépenser ?', 'Koffi m\'a rendu 2 000', 'Qui n\'a pas cotisé ?'];

/** Sur l'accueil, sous « Tu peux dépenser » : une barre pour parler à Pito, avec un exemple qui change. L'appel par le nom s'y active d'un geste, et se coupe dans les Paramètres. */
export function PitoBar() {
  const on = useWake();
  const ui = useUI();
  const { open, awake } = useVoice();
  const [i, setI] = useState(0);
  useEffect(() => {
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    const t = setInterval(() => setI((x) => (x + 1) % IDEAS.length), 4500);
    return () => clearInterval(t);
  }, []);
  const activate = async () => {
    try { await enableWake(); ui.toast(`C'est activé : dis « ${ASSISTANT_NAME} »`); } catch (e) { ui.toast((e as Error).message, 'err'); }
  };
  return (
    <div className="soft relative mx-auto flex max-w-md items-center rounded-full bg-white p-1.5 text-left ring-1 ring-brand-600/10 dark:bg-panel dark:ring-brand-400/20">
      <button type="button" onClick={() => open()} aria-label={`Parler à ${ASSISTANT_NAME}`} className="flex min-w-0 flex-1 items-center gap-3 rounded-full text-left transition active:scale-[.99]">
        <span className="pito-orb flex h-12 w-12 shrink-0 items-center justify-center rounded-full text-white"><AudioLines size={22} /></span>
        <span className="min-w-0 flex-1 pr-2">
          <span className="block text-sm font-bold">{on && awake ? `Dis « ${ASSISTANT_NAME} », je t'écoute` : `Parle à ${ASSISTANT_NAME}`}</span>
          <span key={i} className="anim-fade block truncate text-xs text-slate-500 dark:text-slate-400">« {IDEAS[i]} »</span>
        </span>
      </button>
      {on === false && wakeSupported() && <button type="button" onClick={activate} aria-label={`Activer l'appel de ${ASSISTANT_NAME} par son nom`} className="mr-1 h-10 shrink-0 rounded-full bg-brand-50 px-3.5 text-xs font-bold text-brand-700 dark:bg-brand-500/15 dark:text-brand-300">Activer</button>}
      {on && awake && <span className="mr-4 h-2.5 w-2.5 shrink-0 animate-pulse rounded-full bg-emerald-500" aria-hidden="true" />}
    </div>
  );
}
