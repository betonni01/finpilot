/** Deux façons de noter à la voix dans un mode, sans demander de confirmation : une phrase complète redite (crédit, commandes), ou en court (courses, dons). */
import { useEffect, useRef, useState } from 'react';
import { readControl } from '../engine/modes';
import { extractAmount, parseConfirm } from '../engine/voice';
import { plain } from '../engine/spoken';
import { toMinor } from '../engine/money';
import { ASSISTANT_NAME } from './speech';
import { beep, type Attentive } from './useAttentive';
import { haptic, useUI } from '../ui/ui';

/** Petite pause avant de noter (la phrase continue peut-être), temps avant de demander ce qui manque, puis temps pour corriger. */
const NOTE_MS = 1300, ASK_MS = 7000, FIX_MS = 15000;

export interface DraftState<T> { words: string[]; talk: T; asked: boolean }
export interface DraftDef<T> {
  main: string;
  /** toutes les phrases depuis « Pito » → ce qui est compris ; [] : rien encore */ parse: (words: string[]) => T | Promise<T>;
  ready: (t: T) => boolean; /** question sur ce qui manque */ missing: (t: T) => string;
  /** « non, 2 000 » */ fix: (t: T, amount: number) => T;
  /** ce que Pito redit ; stop : rien à noter */ recap: (t: T) => Promise<{ say: string; stop?: boolean }>;
  /** précisions acceptées juste après la note (« à payer vendredi ») */ extra: (keyof NonNullable<T> & string)[];
  /** note et renvoie de quoi annuler */ store: (t: T) => Promise<() => Promise<void>>;
}
/** « Awa, 1 500 » puis « à payer vendredi » : ce que la nouvelle phrase précise (null sinon). */
function added(a: unknown, b: unknown, extra: string[]): Record<string, unknown> | null {
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return null;
  const x = a as Record<string, unknown>, y = b as Record<string, unknown>;
  const more = Object.entries(y).filter(([k, v]) => extra.includes(k) && v != null && x[k] == null);
  return more.length ? Object.fromEntries(more) : null;
}
/** Pito note tout de suite et redit. « Non, 2 000 » corrige, « Pito, annule » efface. */
export function useDraft<T>(a: Attentive, def: DraftDef<T>) {
  const ui = useUI();
  const [draft, setDraft] = useState<DraftState<T> | null>(null);
  const ref = useRef<DraftState<T> | null>(null);
  const [last, setLast] = useState<string | null>(null);
  const done = useRef<{ words: string[]; talk: T; undo: () => Promise<void>; at: number } | null>(null);
  const timer = useRef<number>();
  const defRef = useRef(def); defRef.current = def;
  const show = (d: DraftState<T> | null) => { ref.current = d; setDraft(d); };
  const wait = (ms: number, f: () => Promise<void>) => { clearTimeout(timer.current); timer.current = window.setTimeout(() => a.enqueue(f), ms); };

  /** Répond faux si rien n'a été compris. */
  async function begin(rest: string): Promise<boolean> {
    await flush();
    show({ words: [], talk: await defRef.current.parse([]), asked: false }); haptic('ok'); beep();
    if (rest) { const ok = await add(rest); if (!ok && !a.visible()) { clearTimeout(timer.current); show(null); } else if (!ok) wait(ASK_MS, ask); return ok; }
    wait(ASK_MS, ask); return true;
  }
  async function add(text: string): Promise<boolean> {
    const d = ref.current; if (!d || !text.trim()) return false;
    const words = [...d.words, text];
    const talk = await defRef.current.parse(words);
    if (JSON.stringify(talk) === JSON.stringify(d.talk)) return false; // un bruit, rien de nouveau
    show({ ...d, words, talk });
    if (defRef.current.ready(talk)) wait(NOTE_MS, note); else wait(d.asked ? 1500 : ASK_MS, d.asked ? again : ask);
    return true;
  }
  /** Il manque quelque chose : Pito le demande, puis redemande seulement si la réponse a apporté du nouveau. */
  async function ask() {
    const d = ref.current; if (!d || d.asked || defRef.current.ready(d.talk)) return;
    show({ ...d, asked: true });
    await a.say(defRef.current.missing(d.talk));
  }
  async function again() { const d = ref.current; if (d) { show({ ...d, asked: false }); await ask(); } }
  async function note() {
    clearTimeout(timer.current);
    const d = ref.current; if (!d || !defRef.current.ready(d.talk)) return;
    show(null);
    const r = await defRef.current.recap(d.talk); // avant de noter : « te devra … en tout » part de l'état d'avant
    if (r.stop) { await a.say(r.say); return; }
    const undo = await defRef.current.store(d.talk);
    done.current = { words: d.words, talk: d.talk, undo, at: Date.now() };
    setLast(r.say); haptic('ok'); ui.toast('Noté');
    await a.say(`${r.say} C'est noté.`);
    if (done.current) done.current.at = Date.now();
  }
  /** Ce qui est complet est noté ; le reste est abandonné, et on le dit. */
  async function flush() {
    clearTimeout(timer.current);
    const d = ref.current; if (!d) return;
    if (!defRef.current.ready(d.talk)) { show(null); if (d.words.length) ui.toast('Phrase incomplète : pas notée', 'info'); return; }
    show(null);
    const r = await defRef.current.recap(d.talk);
    if (!r.stop) { const undo = await defRef.current.store(d.talk); done.current = { words: d.words, talk: d.talk, undo, at: Date.now() }; setLast(r.say); }
  }
  async function cancel() {
    clearTimeout(timer.current);
    if (ref.current) { show(null); ui.toast('Annulé', 'info'); return; }
    const l = done.current; done.current = null; setLast(null);
    if (!l) { ui.toast('Rien à annuler. Pour supprimer une note, touche-la.', 'info'); return; }
    await l.undo(); await a.say('C\'est annulé.');
  }
  const redo = async (words: string[], talk: T) => { const l = done.current; done.current = null; await l?.undo(); show({ words, talk, asked: false }); await note(); };
  /** Phrase dite sans « Pito » : réponse à une question, ou correction de la note qui vient d'être faite. */
  async function hear(text: string) {
    if (ref.current) { await add(text); return; }
    const l = done.current; if (!l || Date.now() - l.at > FIX_MS) return;
    const c = parseConfirm(text), n = extractAmount(plain(text), defRef.current.main);
    if (c === false && n) return redo(l.words, defRef.current.fix(l.talk, toMinor(n.value, defRef.current.main)));
    if (c === false) return cancel();
    if (c === true) return;
    const words = [...l.words, text];
    const more = added(await defRef.current.parse(l.words), await defRef.current.parse(words), defRef.current.extra);
    if (more) await redo(words, { ...l.talk, ...more }); // une correction déjà faite (« non, 2 000 ») est gardée
  }
  /** Consigne dite après « Pito » (pause, oui, annule) ; vrai si c'en était une. */
  async function control(c: string): Promise<boolean> {
    const ctl = readControl(c);
    if (ctl === 'yes') { await note(); return true; }
    if (ctl === 'cancel') { await cancel(); return true; }
    if (ctl === 'pause') { await flush(); a.stop(); ui.toast(`${ASSISTANT_NAME} n'écoute plus`, 'info'); return true; }
    return false;
  }
  const flushRef = useRef(flush); flushRef.current = flush;
  useEffect(() => () => { void flushRef.current(); }, []);
  return { draft, last, begin, hear, note, cancel, flush, control };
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

  /** Répond faux si rien n'a été compris. */
  async function begin(rest: string): Promise<boolean> { close(); keep(); beep(); const ok = await add(rest); if (!ok && rest && !a.visible()) close(); return ok || !rest; }
  async function add(text: string): Promise<boolean> {
    if (!words.current || !text.trim()) return false;
    words.current.push(text);
    const l = defRef.current.parse(words.current);
    if (!l.length) { words.current.pop(); return false; }
    const q = defRef.current.missing(l);
    if (q) { await a.say(q); if (words.current) keep(); return true; }
    close(); haptic('ok');
    const r = await defRef.current.note(l); last.current = r.ids;
    await a.say(r.say);
    return true;
  }
  async function cancel() {
    if (words.current?.length) { close(); ui.toast('Annulé', 'info'); return; }
    const ids = last.current; last.current = []; close();
    if (!ids.length) { ui.toast('Rien à annuler. Pour supprimer une ligne, touche-la.', 'info'); return; }
    await defRef.current.undo(ids); await a.say('C\'est annulé.');
  }
  async function control(c: string): Promise<boolean> {
    const ctl = readControl(c);
    if (ctl === 'pause') { close(); a.stop(); ui.toast(`${ASSISTANT_NAME} n'écoute plus`, 'info'); return true; }
    if (ctl === 'cancel') { await cancel(); return true; }
    return ctl === 'yes';
  }
  return { open, isOpen: () => !!words.current, begin, add, close, cancel, control };
}
