/** Mode Trajet de Pito, pour zémidjans et taxis : « Pito, course de 500 », « Pito, essence 2 000 ». Le soir, le vrai bénéfice. */
import { useEffect, useMemo, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Bike, Check, ChevronLeft, ChevronRight, Fuel, Plus, Trash2 } from 'lucide-react';
import { db, nowIso, uid } from '../db/db';
import { remove, save } from '../db/repo';
import { useData } from '../state';
import { addDays, fmtDate, today } from '../engine/date';
import { fmt } from '../engine/money';
import { splitCalls } from '../engine/commerce';
import { modeWanted, readControl } from '../engine/modes';
import { parseTrips, sumTrips, tripQuestion, type TripRow, type TripTalk } from '../engine/trips';
import { ASSISTANT_NAME, WAKE } from '../voice/speech';
import { beep, useAttentive } from '../voice/useAttentive';
import { ModeCard, Row } from '../ui/ModeCard';
import { Badge, Button, Card, cx, Empty, Field, haptic, Input, Modal, Money, MoneyInput, PageHeader, Select, Stat, useUI } from '../ui/ui';

/** Temps laissé pour finir la phrase après « Pito ». */
const OPEN_MS = 12000;
const timeOf = (iso: string) => new Date(iso).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
const dayRows = (rows: TripRow[], day: string) => rows.filter((r) => r.day === day);
const profitText = (v: number, cur: string) => (v < 0 ? `Pour l'instant, tu perds ${fmt(-v, cur)}` : `Bénéfice : ${fmt(v, cur)}`);

export default function Trajet() {
  const { main } = useData();
  const ui = useUI();
  const all = useLiveQuery(() => db.trips.toArray(), []);
  const [day, setDay] = useState(today());
  const list = useMemo(() => dayRows(all ?? [], day).sort((x, y) => y.at.localeCompare(x.at)), [all, day]);
  const sum = useMemo(() => sumTrips(list), [list]);
  const waiting = list.filter((r) => r.pending);
  const [edit, setEdit] = useState<TripRow | null>(null);
  const isToday = day === today();

  // ---------------------------------------------------------------- écoute
  /** phrases entendues depuis « Pito », tant qu'il manque un montant ; null = Pito attend son nom */
  const words = useRef<string[] | null>(null);
  const [open, setOpen] = useState(false);
  const timer = useRef<number>();
  const mine = useRef<string[]>([]);
  const a = useAttentive(hear, () => setDay(today()));
  const listenOpen = (on: boolean) => { clearTimeout(timer.current); words.current = on ? words.current ?? [] : null; setOpen(on); if (on) timer.current = window.setTimeout(() => listenOpen(false), OPEN_MS); };

  async function note(list: TripTalk[]) {
    const d = today(); setDay(d);
    const rows: TripRow[] = list.map((x) => ({ id: uid(), day: d, at: nowIso(), kind: x.kind, label: x.label, qty: x.qty, amount: x.amount!, currency: main, pay: x.pay, ...(a.locked() ? { pending: true } : {}) }));
    for (const r of rows) await save('trips', r, `${r.kind === 'ride' ? 'Course' : 'Dépense'} : ${r.label}`);
    mine.current = rows.map((r) => r.id); haptic('ok');
    const s = sumTrips(dayRows(await db.trips.toArray(), d));
    await a.say(`${rows.map((r) => `${r.label}, ${fmt(r.amount, main)}`).join('. ')}. ${a.locked() ? 'À confirmer à l\'arrêt.' : `Noté. ${profitText(s.profit, main)}.`}`);
  }
  async function add(text: string) {
    if (!words.current || !text.trim()) return;
    words.current.push(text);
    const t = parseTrips(words.current.join(', '), { main }).filter((x) => x.amount !== 0);
    if (!t.length) { words.current.pop(); return; }
    const missing = t.find((x) => x.amount == null);
    if (!missing) { listenOpen(false); await note(t); return; }
    await a.say(`${missing.label}, combien ?`);
    if (words.current) listenOpen(true);
  }
  async function cancel() {
    if (words.current?.length) { listenOpen(false); ui.toast('Annulé', 'info'); return; }
    const ids = mine.current; mine.current = []; listenOpen(false);
    if (!ids.length) { ui.toast('Rien à annuler. Pour supprimer une ligne, touche-la.', 'info'); return; }
    for (const id of ids) await remove('trips', id, 'Annulé à la voix');
    await a.say('C\'est annulé.');
  }
  async function total() {
    const s = sumTrips(dayRows(await db.trips.toArray(), today()));
    await a.say(`${s.count} course${s.count > 1 ? 's' : ''}, ${fmt(s.rides, main)}. Dépenses, ${fmt(s.costs, main)}. ${s.profit < 0 ? `Tu perds ${fmt(-s.profit, main)}.` : `Ton vrai bénéfice : ${fmt(s.profit, main)}.`}`);
  }
  async function hear(heard: string) {
    const { before, calls } = splitCalls(heard, WAKE);
    if (before) { if (words.current && tripQuestion(before)) { listenOpen(false); await total(); } else await add(before); }
    for (const c of calls) {
      const mode = modeWanted(c), ctl = readControl(c);
      if (mode) { listenOpen(false); if (mode.id !== 'trajet') a.goMode(mode.id); continue; }
      if (ctl === 'pause') { listenOpen(false); a.stop(); ui.toast(`${ASSISTANT_NAME} n'écoute plus`, 'info'); continue; }
      if (ctl === 'cancel') { await cancel(); continue; }
      if (ctl === 'yes') continue;
      if (tripQuestion(c)) { listenOpen(false); await total(); continue; }
      words.current = null; listenOpen(true); beep();
      await add(c);
    }
  }
  useEffect(() => () => clearTimeout(timer.current), []);

  const byHand = (kind: TripRow['kind']) => setEdit({ id: uid(), day, at: nowIso(), kind, label: kind === 'ride' ? 'Course' : 'Essence', qty: 1, amount: 0, currency: main, pay: 'cash' });
  const confirmAll = async () => { for (const r of waiting) await save('trips', { ...r, pending: false }, `Confirmé : ${r.label}`); ui.toast('Confirmé'); };

  return (
    <div>
      <PageHeader title="Trajet" subtitle={`Zém ou taxi : dis tes courses et tes dépenses, ${ASSISTANT_NAME} calcule ton vrai bénéfice.`} />
      <ModeCard id="trajet" a={a} onStop={() => { listenOpen(false); a.stop(); }}
        note="Démarre avant de partir, téléphone fixé et écran allumé. Ne touche pas l'écran en roulant."
        tips={<>
          <li>Après une course : <b>« {ASSISTANT_NAME}, course de 500 »</b>.</li>
          <li>Une dépense : <b>« {ASSISTANT_NAME}, essence 2 000 »</b>.</li>
          <li>Une erreur : <b>« {ASSISTANT_NAME}, annule »</b>. Le soir : <b>« {ASSISTANT_NAME}, le bilan »</b>.</li>
        </>}>
        <p className="text-base font-bold">{open ? 'Je t\'écoute…' : `Dis « ${ASSISTANT_NAME}, course de 500 ».`}</p>
        {isToday && list[0] && <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">Dernière note : {list[0].label}, {fmt(list[0].amount, list[0].currency)}</p>}
      </ModeCard>

      <div className="mb-3 flex items-center justify-between gap-2">
        <button onClick={() => setDay(addDays(day, -1))} className="soft rounded-full bg-white p-2.5 dark:bg-panel" aria-label="Jour précédent"><ChevronLeft size={18} /></button>
        <span className="text-center text-sm font-bold">{isToday ? 'Aujourd\'hui' : fmtDate(day, 'long')}</span>
        <button disabled={isToday} onClick={() => setDay(addDays(day, 1))} className="soft rounded-full bg-white p-2.5 disabled:opacity-40 dark:bg-panel" aria-label="Jour suivant"><ChevronRight size={18} /></button>
      </div>
      <div className="mb-4 grid grid-cols-2 gap-3">
        <Stat label="Courses" value={fmt(sum.rides, main)} hint={`${sum.count} course${sum.count > 1 ? 's' : ''}`} icon={<Bike size={15} />} />
        <Stat label="Dépenses" value={fmt(sum.costs, main)} icon={<Fuel size={15} />} />
      </div>
      <Card title="Ton vrai bénéfice" className="mb-4">
        <div className={cx('num text-3xl font-extrabold', sum.profit < 0 ? 'text-rose-600' : 'text-brand-700 dark:text-brand-300')}>{fmt(sum.profit, main)}</div>
        <dl className="mt-3 space-y-1.5 text-sm">
          <Row k="Courses" v={`+ ${fmt(sum.rides, main)}`} />
          {sum.by.map((b) => <Row key={b.label} k={b.label} v={`− ${fmt(b.amount, main)}`} />)}
          {sum.momo !== 0 && <><Row k="En espèces" v={fmt(sum.cash, main)} bold /><Row k="Par Mobile Money" v={fmt(sum.momo, main)} /></>}
        </dl>
      </Card>
      {waiting.length > 0 && <div className="mb-4 flex items-center gap-3 rounded-2xl bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-500/10 dark:text-amber-200"><span className="min-w-0 flex-1">{waiting.length} note{waiting.length > 1 ? 's' : ''} à confirmer. Elles ne comptent pas encore.</span><Button size="sm" variant="primary" icon={<Check size={14} />} onClick={() => void confirmAll()}>Tout confirmer</Button></div>}

      <Card title="Courses et dépenses" pad={false} action={<><Button size="sm" icon={<Plus size={14} />} onClick={() => byHand('ride')}>Course</Button><Button size="sm" icon={<Plus size={14} />} onClick={() => byHand('cost')}>Dépense</Button></>}>
        {list.length === 0 ? <Empty icon={<Bike size={32} />} title="Rien de noté ce jour" text={`Démarre le mode et dis « ${ASSISTANT_NAME}, course de 500 », ou ajoute une course à la main.`} /> : (
          <ul className="divide-y divide-slate-100 p-2 dark:divide-slate-800">{list.map((r) => (
            <li key={r.id}><button onClick={() => setEdit(r)} className="flex w-full items-center gap-3 rounded-2xl px-3 py-3 text-left hover:bg-slate-50 dark:hover:bg-white/5">
              <span className={cx('flex h-9 w-9 shrink-0 items-center justify-center rounded-xl', r.kind === 'ride' ? 'bg-brand-50 text-brand-700 dark:bg-brand-500/15 dark:text-brand-300' : 'bg-gold-100 text-gold-700 dark:bg-gold-500/15 dark:text-gold-300')}>{r.kind === 'ride' ? <Bike size={17} /> : <Fuel size={17} />}</span>
              <span className="min-w-0 flex-1"><span className="block truncate text-sm font-bold">{r.label}</span><span className="block text-xs text-slate-500">{timeOf(r.at)}{r.pay === 'momo' ? ' · Mobile Money' : ''}</span></span>
              {r.pending && <Badge tone="amber">À confirmer</Badge>}
              <Money v={r.kind === 'ride' ? r.amount : -r.amount} cur={r.currency} className="text-sm font-bold" />
            </button></li>))}</ul>
        )}
      </Card>
      <p className="mt-3 text-xs text-slate-500">Ces courses restent dans le mode Trajet : elles ne changent pas tes comptes FinPilot.</p>
      {edit && <TripForm key={edit.id} row={edit} isNew={!(all ?? []).some((r) => r.id === edit.id)} onClose={() => setEdit(null)} />}
    </div>
  );
}

function TripForm({ row, isNew, onClose }: { row: TripRow; isNew: boolean; onClose: () => void }) {
  const ui = useUI();
  const [r, setR] = useState(row);
  const set = (p: Partial<TripRow>) => setR((x) => ({ ...x, ...p }));
  async function ok() {
    if (r.amount <= 0) { ui.toast('Écris le montant.', 'err'); return; }
    await save('trips', { ...r, label: r.label.trim() || (r.kind === 'ride' ? 'Course' : 'Dépense'), pending: false }, `${r.kind === 'ride' ? 'Course' : 'Dépense'} : ${r.label}`);
    ui.toast('Enregistré'); onClose();
  }
  async function del() {
    if (!(await ui.confirm({ title: `Supprimer « ${row.label} » ?`, text: 'Cette ligne sera retirée de la journée.', danger: true, confirmLabel: 'Supprimer' }))) return;
    await remove('trips', r.id, `Supprimé : ${row.label}`); onClose();
  }
  return (
    <Modal open onClose={onClose} title={r.kind === 'ride' ? 'Course' : 'Dépense'} footer={<>{!isNew && <Button variant="danger" icon={<Trash2 size={16} />} onClick={() => void del()}>Supprimer</Button>}<Button variant="primary" onClick={() => void ok()}>Enregistrer</Button></>}>
      <div className="space-y-4">
        <Field label="Type"><Select value={r.kind} options={[{ value: 'ride', label: 'Course' }, { value: 'cost', label: 'Dépense' }]} onChange={(e) => set({ kind: e.target.value as TripRow['kind'] })} /></Field>
        <Field label="Montant"><MoneyInput value={r.amount || null} currency={r.currency} fixedCurrency onChange={(v) => set({ amount: v ?? 0 })} /></Field>
        <Field label={r.kind === 'ride' ? 'Course' : 'Pour quoi'}><Input value={r.label} onChange={(e) => set({ label: e.target.value })} /></Field>
        <Field label="Payé par"><Select value={r.pay} options={[{ value: 'cash', label: 'Espèces' }, { value: 'momo', label: 'Mobile Money' }]} onChange={(e) => set({ pay: e.target.value as TripRow['pay'] })} /></Field>
      </div>
    </Modal>
  );
}
