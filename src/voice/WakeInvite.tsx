import { useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { Mic } from 'lucide-react';
import { Button, Modal, Toggle, useUI } from '../ui/ui';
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

/** Sur l'accueil, toujours visible : activer ou couper l'appel par le nom sans passer par les Paramètres. */
export function WakeCard() {
  const on = useWake();
  const ui = useUI();
  const { open, awake } = useVoice();
  if (on === null || !wakeSupported()) return null;
  const toggle = async (v: boolean) => {
    try {
      if (v) await enableWake(); else await setVoicePrefs({ wake: false });
      ui.toast(v ? `C'est activé : dis « ${ASSISTANT_NAME} »` : `${ASSISTANT_NAME} n'écoute plus son nom. Touche le micro pour lui parler.`);
    } catch (e) { ui.toast((e as Error).message, 'err'); }
  };
  return (
    <div className="soft mt-6 flex items-center gap-3.5 rounded-3xl bg-white p-4 dark:bg-panel">
      <button type="button" onClick={() => open()} aria-label={`Parler à ${ASSISTANT_NAME}`} className="relative flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-brand-600 text-white dark:bg-brand-500 dark:text-slate-950">
        <Mic size={22} />{awake && <span className="absolute right-0 top-0 h-3 w-3 animate-pulse rounded-full bg-emerald-400 ring-2 ring-white dark:ring-panel" />}
      </button>
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-bold">{on ? `Dis « ${ASSISTANT_NAME} », je t'écoute` : `Appelle ${ASSISTANT_NAME} à haute voix`}</span>
        <span className="block text-xs text-slate-600 dark:text-slate-300">{on ? '« Pito, j\'ai payé 500 francs de zém »' : 'Active, puis dis son nom : sans toucher l\'écran.'}</span>
      </span>
      <Toggle checked={on} onChange={toggle} label={<span className="sr-only">Appeler {ASSISTANT_NAME} par son nom</span>} />
    </div>
  );
}
