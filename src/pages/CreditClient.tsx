/**
 * Mode Crédit client de Pito : « Pito, Awa a pris 1 500 à crédit ». Pito note dans le carnet et redit ; « non, 2 000 » corrige.
 */
import { useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { useNavigate } from 'react-router-dom';
import { AlertTriangle, BookUser, Check, Plus, Trash2, Users } from 'lucide-react';
import { db, nowIso, uid } from '../db/db';
import { remove, save } from '../db/repo';
import { useData } from '../state';
import { fmtDate, today } from '../engine/date';
import { fmt } from '../engine/money';
import { creditBook, creditQuestion, findClient, hearCredit, personKey, type BookClient, type CreditKind, type CreditRow, type CreditTalk } from '../engine/credit';
import { splitCalls } from '../engine/commerce';
import { deName } from '../engine/spoken';
import { ASSISTANT_NAME, WAKE } from '../voice/speech';
import { useAttentive } from '../voice/useAttentive';
import { useDraft } from '../voice/useDraft';
import { creditSheet } from '../engine/sheet';
import { SheetButton } from '../ui/SheetExport';
import { LastNote, ModeCard } from '../ui/ModeCard';
import { Badge, Button, Card, cx, Empty, Field, Input, Modal, Money, MoneyInput, PageHeader, Select, Stat, useUI } from '../ui/ui';

const KINDS: { value: CreditKind; label: string }[] = [{ value: 'take', label: 'A pris à crédit' }, { value: 'pay', label: 'A remboursé' }];

export default function CreditClient() {
  const { main } = useData();
  const ui = useUI();
  const rows = useLiveQuery(() => db.shopCredits.toArray(), []);
  const lines = useLiveQuery(() => db.shopLines.toArray(), []);
  const ref = today();
  const book = useMemo(() => creditBook(rows ?? [], lines ?? [], ref), [rows, lines, ref]);
  const open = book.filter((c) => c.owed > 0);
  const waiting = (rows ?? []).filter((r) => r.pending).sort((x, y) => y.at.localeCompare(x.at));
  const total = open.reduce((s, c) => s + (c.currency === main ? c.owed : 0), 0);
  const [edit, setEdit] = useState<CreditRow | null>(null);
  const [sel, setSel] = useState<string | null>(null);
  const [showPaid, setShowPaid] = useState(false);
  const client = book.find((c) => c.key === sel);

  // ---------------------------------------------------------------- écoute
  /** Toujours l'état réel de la base : une note vient peut-être d'être ajoutée. */
  const fresh = async () => creditBook(await db.shopCredits.toArray(), await db.shopLines.toArray(), today());
  const names = (b: BookClient[]) => [...new Set(b.map((c) => c.who))];
  const owedBy = (b: BookClient[], who?: string) => (who ? b.find((c) => c.key === `${personKey(who)}|${main}`)?.owed ?? 0 : 0);
  const ready = (t: CreditTalk) => !!t.kind && !!t.who && !!(t.amount || t.all);

  const a = useAttentive(hear, { onEnd: async () => {
    await d.flush();
    const b = (await fresh()).filter((c) => c.owed > 0), sum = b.reduce((s, c) => s + (c.currency === main ? c.owed : 0), 0);
    return { say: b.length ? `Carnet enregistré. ${b.length} client${b.length > 1 ? 's te doivent' : ' te doit'} ${fmt(sum, main)}.` : 'Carnet enregistré. Personne ne te doit rien.' };
  } });
  const d = useDraft<CreditTalk>(a, {
    parse: async (words) => hearCredit(words, { main, ref: today(), people: names(await fresh()) }),
    ready, extra: ['dueDate'], fix: (t, v) => ({ ...t, amount: v, all: undefined }), main,
    missing: ({ kind, who, amount, all }) => (!kind && !who ? 'Dis par exemple : Awa a pris mille cinq cents à crédit.' : !who ? 'C\'est pour qui ?' : !kind ? `${who} a pris à crédit, ou a remboursé ?` : !amount && !all ? 'Quel montant ?' : 'Redis, s\'il te plaît.'),
    recap, store,
  });
  async function build(t: CreditTalk): Promise<CreditRow[]> {
    const { kind, who, all, advance, what, dueDate, day, pay } = t;
    const amount = t.amount ?? (all ? owedBy(await fresh(), who) : 0);
    if (!who || !kind || amount <= 0) return [];
    const base = { day: day ?? today(), who, currency: main };
    const out: CreditRow[] = [{ ...base, id: uid(), at: nowIso(), kind, amount, what, ...(kind === 'take' ? { dueDate: dueDate ?? null } : { pay }) }];
    if (kind === 'take' && advance) out.push({ ...base, id: uid(), at: nowIso(), kind: 'pay', amount: advance, pay });
    return out;
  }
  async function recap(t: CreditTalk): Promise<{ say: string; stop?: boolean }> {
    const b = await fresh(), list = await build(t), who = t.who!, before = owedBy(b, who);
    if (!list.length) return { say: `${who} ne te doit rien.`, stop: true };
    const after = list.reduce((s, r) => s + (r.kind === 'take' ? r.amount : -r.amount), before);
    const [r, adv] = list;
    const known = !!findClient(who, names(b));
    const first = r.kind === 'take'
      ? `${known ? '' : 'Nouveau client. '}${who} a pris ${r.what ? `${r.what}, ` : ''}${fmt(r.amount, main)} à crédit.${adv ? ` Avance : ${fmt(adv.amount, main)}.` : ''}${r.dueDate ? ` À payer le ${fmtDate(r.dueDate, 'long')}.` : ''}`
      : `${who} a remboursé ${fmt(r.amount, main)}.`;
    return { say: first + (after > 0 ? ` ${who} te devra ${fmt(after, main)} en tout.` : after === 0 ? ` ${who} ne te devra plus rien.` : ` Attention : c'est ${fmt(-after, main)} de plus que son crédit.`) };
  }
  async function store(t: CreditTalk) {
    const list = await build(t);
    for (const r of list) await save('shopCredits', r, `${r.kind === 'take' ? 'Crédit' : 'Remboursement'} : ${r.who}`);
    return async () => { for (const r of list) await remove('shopCredits', r.id, 'Annulé à la voix'); };
  }
  async function answer(q: NonNullable<ReturnType<typeof creditQuestion>>) {
    const b = (await fresh()).filter((c) => c.owed > 0);
    if (q.type === 'one') {
      const c = b.find((x) => personKey(x.who) === personKey(q.who));
      return a.say(c ? `${c.who} te doit ${fmt(c.owed, c.currency)}.${c.due ? ` ${c.late ? 'C\'était pour' : 'C\'est pour'} le ${fmtDate(c.due, 'long')}.` : ''}` : `${q.who} ne te doit rien.`);
    }
    if (!b.length) return a.say('Personne ne te doit rien.');
    const sum = b.reduce((s, c) => s + (c.currency === main ? c.owed : 0), 0);
    return a.say(`${b.length} client${b.length > 1 ? 's te doivent' : ' te doit'} ${fmt(sum, main)}. ${b.slice(0, 5).map((c) => `${c.who}, ${fmt(c.owed, c.currency)}`).join('. ')}.${b.length > 5 ? ' La suite est à l\'écran.' : ''}`);
  }
  async function hear(heard: string) {
    const { before, calls } = splitCalls(heard, WAKE);
    if (before) await d.hear(before);
    for (const c of calls) {
      if (await d.control(c)) continue;
      const q = creditQuestion(c, names(await fresh()));
      if (q) { await d.flush(); await answer(q); continue; }
      if (!(await d.begin(c))) return false;
    }
  }

  const byHand = (kind: CreditKind, who = '') => setEdit({ id: uid(), day: today(), at: nowIso(), who, kind, amount: 0, currency: main, dueDate: null, pay: 'cash' });
  const confirm = (r: CreditRow) => save('shopCredits', { ...r, pending: false }, `${r.kind === 'take' ? 'Crédit' : 'Remboursement'} confirmé : ${r.who}`);
  const talk = d.draft?.talk;
  const shown = showPaid ? book : open;

  return (
    <div>
      <PageHeader title="Crédit client" subtitle={`${ASSISTANT_NAME} garde la liste de qui te doit quoi.`} />
      <ModeCard id="credit" a={a} onStop={() => { a.enqueue(d.flush); a.stop(); }} sheet={creditSheet(book, ref, main)}
        tips={<>
          <li>Un client prend à crédit : <b>« {ASSISTANT_NAME}, Awa a pris 1 500 à crédit »</b>.</li>
          <li>Il te paie : <b>« {ASSISTANT_NAME}, Awa a payé 500 »</b>.</li>
          <li>Une erreur : <b>« non, 2 000 »</b> ou <b>« {ASSISTANT_NAME}, annule »</b>. Pour savoir : <b>« {ASSISTANT_NAME}, qui me doit ? »</b></li>
        </>}>
        {talk ? (
          <>
            <div className="text-base font-extrabold">{talk.who ?? 'Qui ?'}</div>
            <div className="mt-1 flex justify-between gap-3 text-lg font-extrabold"><span>{talk.kind === 'pay' ? 'A remboursé' : talk.kind === 'take' ? 'A pris à crédit' : 'Je t\'écoute…'}</span>{talk.amount ? <Money v={talk.amount} cur={main} /> : talk.all ? <span>Tout</span> : talk.kind && <span className="text-amber-700 dark:text-amber-400">montant ?</span>}</div>
            {(talk.what || talk.advance || talk.dueDate) && <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">{[talk.what, talk.advance && `avance ${fmt(talk.advance, main)}`, talk.dueDate && `à payer le ${fmtDate(talk.dueDate, 'long')}`].filter(Boolean).join(' · ')}</p>}
            <div className="mt-4 grid grid-cols-2 gap-2">
              <Button variant="primary" icon={<Check size={16} />} disabled={!ready(talk)} onClick={() => a.enqueue(d.note)}>Noter</Button>
              <Button onClick={() => a.enqueue(d.cancel)}>Annuler</Button>
            </div>
          </>
        ) : d.last ? <LastNote text={d.last} onCancel={() => a.enqueue(d.cancel)} /> : <p className="text-base font-bold">Dis « {ASSISTANT_NAME}, Awa a pris 1 500 à crédit ».</p>}
      </ModeCard>

      {waiting.length > 0 && (
        <Card title="À confirmer" subtitle="Ces notes ne comptent pas encore." className="mb-4">
          <ul className="space-y-3">{waiting.map((r) => (
            <li key={r.id} className="rounded-2xl bg-amber-50 p-3 dark:bg-amber-500/10">
              <button className="flex w-full justify-between gap-3 text-left text-sm font-bold" onClick={() => setEdit(r)}><span>{r.who} · {r.kind === 'take' ? 'a pris à crédit' : 'a remboursé'}</span><Money v={r.amount} cur={r.currency} /></button>
              <div className="mt-2 grid grid-cols-2 gap-2"><Button size="sm" variant="primary" icon={<Check size={14} />} onClick={() => void confirm(r)}>Confirmer</Button><Button size="sm" onClick={() => void remove('shopCredits', r.id, `Note supprimée : ${r.who}`)}>Supprimer</Button></div>
            </li>))}</ul>
        </Card>
      )}

      <div className="mb-4 grid grid-cols-2 gap-3">
        <Stat label="On te doit" value={fmt(total, main)} tone="brand" icon={<BookUser size={15} />} />
        <Stat label="Clients" value={String(open.length)} hint={open.some((c) => c.late) ? `${open.filter((c) => c.late).length} en retard` : undefined} tone={open.some((c) => c.late) ? 'bad' : 'default'} icon={<Users size={15} />} />
      </div>

      <Card title="Qui te doit" pad={false} action={<><Button size="sm" icon={<Plus size={14} />} onClick={() => byHand('take')}>Crédit</Button><Button size="sm" icon={<Plus size={14} />} onClick={() => byHand('pay')}>Paiement</Button></>}>
        {shown.length === 0 ? <Empty icon={<BookUser size={32} />} title="Personne ne te doit rien" text={`Démarre le mode et dis « ${ASSISTANT_NAME}, Awa a pris 1 500 à crédit », ou ajoute un crédit à la main.`} /> : (
          <ul className="divide-y divide-slate-100 p-2 dark:divide-slate-800">{shown.map((c) => (
            <li key={c.key}><button onClick={() => setSel(c.key)} className="flex w-full items-center gap-3 rounded-2xl px-3 py-3 text-left hover:bg-slate-50 dark:hover:bg-white/5">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-brand-50 text-sm font-bold text-brand-700 dark:bg-brand-500/15 dark:text-brand-300">{c.who.charAt(0).toUpperCase()}</span>
              <span className="min-w-0 flex-1"><span className="block truncate text-sm font-bold">{c.who}</span><span className="block text-xs text-slate-500">{c.owed <= 0 ? 'A tout payé' : c.due ? `Promis pour le ${fmtDate(c.due, 'long')}` : `Dernière note le ${fmtDate(c.last.slice(0, 10), 'long')}`}</span></span>
              {c.late && <Badge tone="red">En retard</Badge>}
              <Money v={Math.max(0, c.owed)} cur={c.currency} className="text-sm font-bold" />
            </button></li>))}</ul>
        )}
        {book.length > open.length && <button onClick={() => setShowPaid(!showPaid)} className="w-full px-5 py-3 text-sm font-semibold text-brand-700 dark:text-brand-300">{showPaid ? 'Cacher ceux qui ont tout payé' : `Voir ceux qui ont tout payé (${book.length - open.length})`}</button>}
      </Card>
      <p className="mt-3 text-xs text-slate-500">Les ventes à crédit du mode Commerce arrivent ici toutes seules : ne les dis pas une deuxième fois. Ce carnet est à part de tes comptes et de « Dettes et prêts ».</p>

      {client && !edit && <ClientSheet c={client} rows={rows ?? []} onEdit={setEdit} onAdd={(k) => byHand(k, client.who)} onClose={() => setSel(null)} />}
      {edit && <CreditForm key={edit.id} row={edit} isNew={!(rows ?? []).some((r) => r.id === edit.id)} people={names(book)} onClose={() => setEdit(null)} />}
    </div>
  );
}

function ClientSheet({ c, rows, onEdit, onAdd, onClose }: { c: BookClient; rows: CreditRow[]; onEdit: (r: CreditRow) => void; onAdd: (k: CreditKind) => void; onClose: () => void }) {
  const nav = useNavigate();
  return (
    <Modal open onClose={onClose} title={c.who} footer={<><Button onClick={() => onAdd('take')}>Nouveau crédit</Button><Button variant="primary" onClick={() => onAdd('pay')}>Noter un paiement</Button></>}>
      <div className="flex justify-between text-lg font-extrabold"><span>{c.owed < 0 ? 'Payé en trop' : 'Te doit'}</span><Money v={Math.abs(c.owed)} cur={c.currency} /></div>
      {c.late && <p className="mt-1 text-sm font-semibold text-rose-600">Le crédit {deName(c.who)} devait être payé le {fmtDate(c.due, 'long')}.</p>}
      <ul className="mt-3 divide-y divide-slate-100 dark:divide-slate-800">{[...c.entries].reverse().map((e) => (
        <li key={e.id}><button className="flex w-full items-start justify-between gap-3 py-3 text-left text-sm" onClick={() => { const r = rows.find((x) => x.id === e.id); if (r) onEdit(r); else nav('/commerce'); }}>
          <span className="min-w-0"><span className="block font-semibold">{e.kind === 'take' ? e.what || 'Crédit' : `Remboursement${e.pay === 'momo' ? ' par Mobile Money' : ''}`}</span><span className="block text-xs text-slate-500">{fmtDate(e.day, 'long')}{e.dueDate ? ` · à payer le ${fmtDate(e.dueDate, 'long')}` : ''}</span>
            {(e.shop || e.twice) && <span className="mt-1 flex flex-wrap gap-1">{e.shop && <Badge>Vente du mode Commerce</Badge>}{e.twice && <Badge tone="amber"><AlertTriangle size={12} />Noté deux fois ?</Badge>}</span>}</span>
          <span className={cx('num whitespace-nowrap font-bold', e.kind === 'pay' && 'text-emerald-700 dark:text-emerald-400')}>{e.kind === 'take' ? '+' : '−'} {fmt(e.amount, c.currency)}</span>
        </button></li>))}</ul>
      <SheetButton doc={creditSheet([c], today(), c.currency)!} className="mt-3 w-full" />
    </Modal>
  );
}

function CreditForm({ row, isNew, people, onClose }: { row: CreditRow; isNew: boolean; people: string[]; onClose: () => void }) {
  const ui = useUI();
  const [r, setR] = useState(row);
  const set = (p: Partial<CreditRow>) => setR((x) => ({ ...x, ...p }));
  async function ok() {
    if (!r.who.trim() || r.amount <= 0) { ui.toast('Écris le nom et le montant.', 'err'); return; }
    const who = findClient(r.who, people) ?? r.who.trim();
    await save('shopCredits', { ...r, who, what: r.what?.trim() || undefined, dueDate: r.kind === 'take' ? r.dueDate ?? null : null, pay: r.kind === 'pay' ? r.pay ?? 'cash' : undefined, pending: false }, `${r.kind === 'take' ? 'Crédit' : 'Remboursement'} : ${who}`);
    ui.toast('Enregistré'); onClose();
  }
  async function del() {
    if (!(await ui.confirm({ title: 'Supprimer cette note ?', text: `Le total ${deName(row.who)} va changer.`, danger: true, confirmLabel: 'Supprimer' }))) return;
    await remove('shopCredits', r.id, `Note supprimée : ${row.who}`); onClose();
  }
  return (
    <Modal open onClose={onClose} title={isNew ? (r.kind === 'take' ? 'Nouveau crédit' : 'Nouveau paiement') : 'Modifier la note'} footer={<>{!isNew && <Button variant="danger" icon={<Trash2 size={16} />} onClick={() => void del()}>Supprimer</Button>}<Button variant="primary" onClick={() => void ok()}>Enregistrer</Button></>}>
      <div className="space-y-4">
        <Field label="Client"><Input list="credit-people" value={r.who} placeholder="Nom du client" onChange={(e) => set({ who: e.target.value })} /></Field>
        <datalist id="credit-people">{people.map((p) => <option key={p} value={p} />)}</datalist>
        <Field label="Type"><Select value={r.kind} options={KINDS} onChange={(e) => set({ kind: e.target.value as CreditKind })} /></Field>
        <Field label="Montant"><MoneyInput value={r.amount || null} currency={r.currency} fixedCurrency onChange={(v) => set({ amount: v ?? 0 })} /></Field>
        {r.kind === 'take'
          ? <><Field label="Articles (facultatif)"><Input value={r.what ?? ''} onChange={(e) => set({ what: e.target.value })} /></Field><Field label="À payer avant le (facultatif)"><Input type="date" value={r.dueDate ?? ''} onChange={(e) => set({ dueDate: e.target.value || null })} /></Field></>
          : <Field label="Payé par" hint="Un paiement en espèces est ajouté à la caisse du soir du mode Commerce."><Select value={r.pay ?? 'cash'} options={[{ value: 'cash', label: 'Espèces' }, { value: 'momo', label: 'Mobile Money' }]} onChange={(e) => set({ pay: e.target.value as 'cash' | 'momo' })} /></Field>}
        <Field label="Date"><Input type="date" value={r.day} max={today()} onChange={(e) => e.target.value && set({ day: e.target.value })} /></Field>
      </div>
    </Modal>
  );
}
