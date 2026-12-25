/** Deux façons de noter à la voix dans un mode : avec confirmation (argent dû, commandes) ou tout de suite (courses, dons). */
import { useEffect, useRef, useState } from 'react';
import { modeWanted, readControl, type ModeId } from '../engine/modes';
import { extractAmount, parseConfirm } from '../engine/voice';
import { plain } from '../engine/spoken';
import { toMinor } from '../engine/money';
import { ASSISTANT_NAME } from './speech';
import { beep, type Attentive } from './useAttentive';
import { haptic, useUI } from '../ui/ui';

/** Petite pause avant de redire la note, temps avant de demander ce qui manque, puis temps laissé pour répondre. */
const RECAP_MS = 1300, ASK_MS = 7000, ANSWER_MS = 15000;

export interface DraftState<T> { words: string[]; talk: T; stage: 'hear' | 'confirm'; asked: boolean }
export interface DraftDef<T> {
  main: string;
  /** toutes les phrases depuis « Pito » → ce qui est compris */ parse: (words: string[]) => T | Promise<T>;
  ready: (t: T) => boolean; /** question sur ce qui manque */ missing: (t: T) => string;
  /** « non, 2 000 » */ fix: (t: T, amount: number) => T;
  /** ce que Pito redit avant « Je note ? » ; stop : rien à noter */ recap: (t: T) => Promise<{ say: string; stop?: boolean }>;
  store: (t: T, pending: boolean) => Promise<void>;
}
/** Pito redit, attend « oui », puis note. Sans réponse, la note est gardée « à confirmer ». */
export function useDraft<T>(a: Attentive, def: DraftDef<T>) {
  const ui = useUI();
  const [draft, setDraft] = useState<DraftState<T> | null>(null);
  const ref = useRef<DraftState<T> | null>(null);
  const timer = useRef<number>();
  const defRef = useRef(def); defRef.current = def;
  const show = (d: DraftState<T> | null) => { ref.current = d; setDraft(d); };
  const wait = (ms: number, f: () => Promise<void>) => { clearTimeout(timer.current); timer.current = window.setTimeout(() => a.enqueue(f), ms); };

  async function begin(rest: string) {
    await park();
    show({ words: [], talk: await defRef.current.parse([]), stage: 'hear', asked: false }); haptic('ok'); beep();
    if (rest) await add(rest); else wait(ASK_MS, ask);
  }
  async function add(text: string) {
    const d = ref.current; if (!d || !text.trim()) return;
    const words = [...d.words, text];
    const talk = await defRef.current.parse(words);
    if (JSON.stringify(talk) === JSON.stringify(d.talk)) return; // un bruit, rien de nouveau
    show({ ...d, words, talk, stage: 'hear' });
    if (defRef.current.ready(talk)) wait(RECAP_MS, recap); else wait(d.asked ? 1500 : ASK_MS, d.asked ? again : ask);
  }
  /** Il manque quelque chose : Pito le demande, puis redemande seulement si la réponse a apporté du nouveau. */
  async function ask() {
    const d = ref.current; if (!d || d.asked || defRef.current.ready(d.talk)) return;
    show({ ...d, asked: true });
    await a.say(defRef.current.missing(d.talk));
  }
  async function again() { const d = ref.current; if (d) { show({ ...d, asked: false }); await ask(); } }
  async function recap() {
    const d = ref.current; if (!d || !defRef.current.ready(d.talk) || d.stage === 'confirm') return;
    const r = await defRef.current.recap(d.talk);
    if (r.stop) { show(null); await a.say(r.say); return; }
    show({ ...d, stage: 'confirm' });
    await a.say(r.say + (a.locked() ? ' Touche Confirmer.' : ' Je note ?'));
    if (ref.current?.stage === 'confirm') wait(ANSWER_MS, park);
  }
  async function store(pending: boolean) {
    clearTimeout(timer.current);
    const d = ref.current; if (!d) return;
    show(null);
    if (!defRef.current.ready(d.talk)) return;
    await defRef.current.store(d.talk, pending);
    if (pending) ui.toast('Gardé dans « À confirmer »', 'info'); else { haptic('ok'); ui.toast('Noté'); }
  }
  const park = () => store(true);
  async function cancel() {
    clearTimeout(timer.current);
    if (!ref.current) { ui.toast('Rien en cours. Pour supprimer une note, touche-la.', 'info'); return; }
    show(null); ui.toast('Annulé', 'info');
  }
  async function yes(spoken: boolean) {
    const d = ref.current; if (!d) return;
    if (!defRef.current.ready(d.talk)) return ask();
    if (spoken && a.locked()) { await a.say('Seule ta voix peut confirmer. Touche Confirmer à l\'écran.'); return; }
    await store(false);
    if (spoken) await a.say('C\'est noté.');
  }
  /** Phrase dite sans « Pito » : réponse à la question en cours. */
  async function hear(text: string) {
    const d = ref.current; if (!d) return;
    if (d.stage !== 'confirm') return add(text);
    const c = parseConfirm(text), n = extractAmount(plain(text), defRef.current.main);
    if (c === false && n) { show({ ...d, talk: defRef.current.fix(d.talk, toMinor(n.value, defRef.current.main)), stage: 'hear' }); return wait(RECAP_MS, recap); }
    if (c === true) return yes(true);
    if (c === false) return cancel();
    return add(text);
  }
  /** Consigne dite après « Pito » (mode, pause, oui, annule) ; vrai si c'en était une. */
  async function control(c: string, id: ModeId): Promise<boolean> {
    const mode = modeWanted(c), ctl = readControl(c);
    if (mode) { await park(); if (mode.id !== id) a.goMode(mode.id); return true; }
    if (ctl === 'yes') { await yes(true); return true; }
    if (ctl === 'cancel') { await cancel(); return true; }
    if (ctl === 'pause') { await park(); a.stop(); ui.toast(`${ASSISTANT_NAME} n'écoute plus`, 'info'); return true; }
    return false;
  }
  const parkRef = useRef(park); parkRef.current = park;
  useEffect(() => () => { void parkRef.current(); }, []);
  return { draft, begin, hear, yes, cancel, park, control };
}

/** Temps laissé pour finir la phrase après « Pito ». */
const OPEN_MS = 12000;
export interface QuickDef<T> { parse: (words: string[]) => T[]; /** question si une information manque */ missing: (l: T[]) => string | null; note: (l: T[]) => Promise<{ ids: string[]; say: string }>; undo: (ids: string[]) => Promise<void> }
/** Noté tout de suite, redit en court ; « Pito, annule » efface la dernière note. */
export function useQuick<T>(a: Attentive, def: QuickDef<T>) {
  const ui = useUI();
  const words = useRef<string[] | null>(null);
  const [open, setOpen] = useState(false);
  const timer = useRef<number>();
  const last = useRef<string[]>([]);
  const defRef = useRef(def); defRef.current = def;
  const close = () => { clearTimeout(timer.current); words.current = null; setOpen(false); };
  const keep = () => { clearTimeout(timer.current); words.current ??= []; setOpen(true); timer.current = window.setTimeout(close, OPEN_MS); };
  useEffect(() => () => clearTimeout(timer.current), []);

  async function begin(rest: string) { close(); keep(); beep(); await add(rest); }
  async function add(text: string) {
    if (!words.current || !text.trim()) return;
    words.current.push(text);
    const l = defRef.current.parse(words.current);
    if (!l.length) { words.current.pop(); return; }
    const q = defRef.current.missing(l);
    if (q) { await a.say(q); if (words.current) keep(); return; }
    close(); haptic('ok');
    const r = await defRef.current.note(l); last.current = r.ids;
    await a.say(r.say);
  }
  async function cancel() {
    if (words.current?.length) { close(); ui.toast('Annulé', 'info'); return; }
    const ids = last.current; last.current = []; close();
    if (!ids.length) { ui.toast('Rien à annuler. Pour supprimer une ligne, touche-la.', 'info'); return; }
    await defRef.current.undo(ids); await a.say('C\'est annulé.');
  }
  async function control(c: string, id: ModeId): Promise<boolean> {
    const mode = modeWanted(c), ctl = readControl(c);
    if (mode) { close(); if (mode.id !== id) a.goMode(mode.id); return true; }
    if (ctl === 'pause') { close(); a.stop(); ui.toast(`${ASSISTANT_NAME} n'écoute plus`, 'info'); return true; }
    if (ctl === 'cancel') { await cancel(); return true; }
    return ctl === 'yes';
  }
  return { open, isOpen: () => !!words.current, begin, add, close, cancel, control };
}
