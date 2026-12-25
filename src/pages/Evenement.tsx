/** Mode Événement de Pito : « Pito, Tonton Codjo a donné 10 000 », « Pito, dépense bâches 25 000 ». */
import { useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Check, Gift, PartyPopper, Pencil, Plus, Receipt, Trash2 } from 'lucide-react';
import { db, nowIso, uid } from '../db/db';
import { remove, save } from '../db/repo';
import { useData } from '../state';
import { fmtDate, today } from '../engine/date';
import { fmt } from '../engine/money';
import { splitCalls } from '../engine/commerce';
import { parseParty, partyQuestion, sumParty, type MoveKind, type Party, type PartyMove, type PartyTalk, type PartyType } from '../engine/party';
import { ASSISTANT_NAME, WAKE } from '../voice/speech';
import { useAttentive } from '../voice/useAttentive';
import { useQuick } from '../voice/useDraft';
import { partySheet } from '../engine/sheet';
import { ModeCard, Row } from '../ui/ModeCard';
import { Badge, Button, Card, Empty, Field, Input, Modal, Money, MoneyInput, PageHeader, Select, Stat, Tabs, useUI } from '../ui/ui';

const TYPES: { value: PartyType; label: string }[] = [{ value: 'mariage', label: 'Mariage' }, { value: 'bapteme', label: 'Baptême' }, { value: 'funerailles', label: 'Funérailles' }, { value: 'anniversaire', label: 'Anniversaire' }, { value: 'autre', label: 'Autre' }];

export default function Evenement() {
  const { main } = useData();
  const parties = useLiveQuery(() => db.parties.toArray(), []);
  const [sel, setSel] = useState<string | null>(null);
  const [form, setForm] = useState<Party | null>(null);
  const list = [...(parties ?? [])].sort((x, y) => Number(x.status === 'done') - Number(y.status === 'done') || (y.createdAt ?? '').localeCompare(x.createdAt ?? ''));
  const cur = list.find((p) => p.id === sel) ?? list[0];
  const create = () => setForm({ id: uid(), name: '', type: 'mariage', day: today(), currency: main, status: 'open' });
  return (
    <div>
      <PageHeader title="Événement" subtitle={`Mariage, baptême, funérailles : ${ASSISTANT_NAME} note les dons reçus et les dépenses.`} actions={cur && <Button size="sm" icon={<Plus size={15} />} onClick={create}>Nouvel événement</Button>} />
      {!parties ? null : !cur ? <Card><Empty icon={<PartyPopper size={36} />} title="Aucun événement" text="Crée l'événement, puis Pito notera chaque don et chaque dépense." action={<Button variant="primary" onClick={create}>Créer un événement</Button>} /></Card>
        : <Room key={cur.id} p={cur} list={list} onPick={setSel} onEdit={() => setForm(cur)} />}
      {form && <PartyForm key={form.id} row={form} isNew={!list.some((p) => p.id === form.id)} onClose={() => setForm(null)} onSaved={setSel} />}
    </div>
  );
}

function Room({ p, list, onPick, onEdit }: { p: Party; list: Party[]; onPick: (id: string) => void; onEdit: () => void }) {
  const all = useLiveQuery(() => db.partyMoves.toArray(), []);
  const rows = useMemo(() => (all ?? []).filter((m) => m.partyId === p.id).sort((x, y) => y.at.localeCompare(x.at)), [all, p.id]);
  const sum = useMemo(() => sumParty(rows), [rows]);
  const [tab, setTab] = useState<MoveKind>('gift');
  const [edit, setEdit] = useState<PartyMove | null>(null);
  const ui = useUI();
  const waiting = rows.filter((m) => m.pending);
  const shown = rows.filter((m) => m.kind === tab);
  const text = (m: PartyMove | PartyTalk) => [m.label, m.what, m.amount != null && fmt(m.amount, p.currency)].filter(Boolean).join(', ');

  const a = useAttentive(hear, { onEnd: async () => { q.close(); return { say: `Fiche enregistrée. ${await totalText()}` }; } });
  const q = useQuick<PartyTalk>(a, {
    parse: (words) => { const t = parseParty(words.join(' '), { main: p.currency }); return t ? [t] : []; },
    missing: ([t]) => (t.amount == null && !t.what ? (t.kind === 'gift' ? `${t.label} a donné combien ?` : `${t.label}, combien ?`) : null),
    note: async ([t]) => {
      const m: PartyMove = { id: uid(), partyId: p.id, day: today(), at: nowIso(), ...t, currency: p.currency };
      await save('partyMoves', m, `${t.kind === 'gift' ? 'Don' : 'Dépense'} : ${t.label}`); setTab(t.kind);
      return { ids: [m.id], say: `${text(t)}. Noté.` };
    },
    undo: async (ids) => { for (const id of ids) await remove('partyMoves', id, 'Annulé à la voix'); },
  });
  async function totalText() {
    const s = sumParty((await db.partyMoves.toArray()).filter((m) => m.partyId === p.id));
    return `${p.name}. Dons en argent, ${fmt(s.gifts, p.currency)}.${s.kind ? ` Dons en nature : ${s.kind}.` : ''} ${s.givers} donateur${s.givers > 1 ? 's' : ''} en tout. Dépenses, ${fmt(s.costs, p.currency)}. ${s.left >= 0 ? `Il reste ${fmt(s.left, p.currency)}.` : `Il manque ${fmt(-s.left, p.currency)}.`}`;
  }
  const total = async () => a.say(await totalText());
  async function hear(heard: string) {
    const { before, calls } = splitCalls(heard, WAKE);
    if (before) await q.add(before);
    for (const c of calls) {
      if (await q.control(c)) continue;
      if (partyQuestion(c)) { q.close(); await total(); continue; }
      if (!(await q.begin(c))) return false;
    }
  }
  const byHand = (kind: MoveKind) => setEdit({ id: uid(), partyId: p.id, day: today(), at: nowIso(), kind, label: '', amount: null, currency: p.currency, pay: 'cash' });
  return (
    <>
      <ModeCard id="evenement" a={a} onStop={() => { q.close(); a.stop(); }} sheet={partySheet(p, rows)}
        tips={<>
          <li>Un don : <b>« {ASSISTANT_NAME}, Tonton Codjo a donné 10 000 »</b>.</li>
          <li>En nature : <b>« {ASSISTANT_NAME}, Awa a offert deux casiers de bière »</b>.</li>
          <li>Une dépense : <b>« {ASSISTANT_NAME}, dépense bâches 25 000 »</b>. Pour le total : <b>« {ASSISTANT_NAME}, le bilan »</b>.</li>
        </>}>
        <p className="text-base font-bold">{q.open ? 'Je t\'écoute…' : `Dis « ${ASSISTANT_NAME}, Awa a donné 5 000 ».`}</p>
        {rows[0] && <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">Dernière note : {text(rows[0])}</p>}
      </ModeCard>
      <div className="mb-4 flex items-end gap-2"><Field label="Événement" className="min-w-0 flex-1"><Select value={p.id} disabled={a.on} options={list.map((x) => ({ value: x.id, label: x.name }))} onChange={(e) => onPick(e.target.value)} /></Field><Button icon={<Pencil size={15} />} onClick={onEdit}>Modifier</Button></div>
      <div className="mb-4 grid grid-cols-2 gap-3">
        <Stat label="Dons en argent" value={fmt(sum.gifts, p.currency)} hint={`${sum.givers} donateur${sum.givers > 1 ? 's' : ''}${sum.kind ? ` · ${sum.kind} en nature` : ''}`} tone="brand" icon={<Gift size={15} />} />
        <Stat label="Dépenses" value={fmt(sum.costs, p.currency)} icon={<Receipt size={15} />} />
      </div>
      <Card className="mb-4"><dl className="space-y-1.5 text-sm"><Row k={sum.left >= 0 ? 'Il reste' : 'Il manque'} v={fmt(Math.abs(sum.left), p.currency)} bold />{sum.momo !== 0 && <><Row k="En espèces" v={fmt(sum.cash, p.currency)} /><Row k="Par Mobile Money" v={fmt(sum.momo, p.currency)} /></>}</dl></Card>
      {waiting.length > 0 && <div className="mb-4 flex items-center gap-3 rounded-2xl bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-500/10 dark:text-amber-200"><span className="min-w-0 flex-1">{waiting.length} note{waiting.length > 1 ? 's' : ''} à confirmer. Elles ne comptent pas encore.</span><Button size="sm" variant="primary" icon={<Check size={14} />} onClick={async () => { for (const m of waiting) await save('partyMoves', { ...m, pending: false }, `Confirmé : ${m.label}`); ui.toast('Confirmé'); }}>Tout confirmer</Button></div>}
      <Card title="Dons et dépenses" pad={false} action={<><Button size="sm" icon={<Plus size={14} />} onClick={() => byHand('gift')}>Don</Button><Button size="sm" icon={<Plus size={14} />} onClick={() => byHand('cost')}>Dépense</Button></>}>
        <div className="px-4 sm:px-5"><Tabs value={tab} onChange={setTab} items={[{ value: 'gift', label: 'Dons' }, { value: 'cost', label: 'Dépenses' }]} /></div>
        {!shown.length ? <Empty icon={tab === 'gift' ? <Gift size={32} /> : <Receipt size={32} />} title={tab === 'gift' ? 'Aucun don noté' : 'Aucune dépense notée'} text="Dis-le à Pito, ou ajoute-le à la main." /> : <ul className="divide-y divide-slate-100 p-2 dark:divide-slate-800">{shown.map((m) => (
          <li key={m.id}><button onClick={() => setEdit(m)} className="flex w-full items-center justify-between gap-3 rounded-2xl px-3 py-3 text-left hover:bg-slate-50 dark:hover:bg-white/5"><span className="min-w-0"><span className="block truncate text-sm font-bold">{m.label}</span><span className="block text-xs text-slate-500">{[m.what, fmtDate(m.day, 'long'), m.pay === 'momo' && 'Mobile Money'].filter(Boolean).join(' · ')}</span></span><span className="flex shrink-0 items-center gap-2">{m.pending && <Badge tone="amber">À confirmer</Badge>}{m.amount != null ? <Money v={m.amount} cur={m.currency} className="text-sm font-bold" /> : <Badge tone="gold">En nature</Badge>}</span></button></li>))}</ul>}
      </Card>
      <p className="mt-3 text-xs text-slate-500">Cet argent reste à part : il ne change pas tes comptes FinPilot.</p>
      {edit && <MoveForm key={edit.id} row={edit} isNew={!rows.some((m) => m.id === edit.id)} onClose={() => setEdit(null)} />}
    </>
  );
}

function PartyForm({ row, isNew, onClose, onSaved }: { row: Party; isNew: boolean; onClose: () => void; onSaved: (id: string) => void }) {
  const ui = useUI();
  const [p, setP] = useState(row);
  async function ok() {
    if (!p.name.trim()) { ui.toast('Donne un nom à l\'événement.', 'err'); return; }
    await save('parties', { ...p, name: p.name.trim() }, `Événement : ${p.name}`); onSaved(p.id); onClose();
  }
  async function del() {
    if (!(await ui.confirm({ title: `Supprimer « ${row.name} » ?`, text: 'Tous ses dons et toutes ses dépenses seront effacés.', danger: true, confirmLabel: 'Supprimer' }))) return;
    for (const m of (await db.partyMoves.toArray()).filter((x) => x.partyId === p.id)) await remove('partyMoves', m.id, `Supprimé avec ${row.name}`);
    await remove('parties', p.id, `Événement supprimé : ${row.name}`); onClose();
  }
  return (
    <Modal open onClose={onClose} title={isNew ? 'Nouvel événement' : 'Modifier l\'événement'} footer={<>{!isNew && <Button variant="danger" icon={<Trash2 size={16} />} onClick={() => void del()}>Supprimer</Button>}<Button variant="primary" onClick={() => void ok()}>Enregistrer</Button></>}>
      <div className="space-y-4"><Field label="Nom"><Input value={p.name} placeholder="Mariage de Rose" autoFocus onChange={(e) => setP({ ...p, name: e.target.value })} /></Field><Field label="Type"><Select value={p.type} options={TYPES} onChange={(e) => setP({ ...p, type: e.target.value as PartyType })} /></Field><Field label="Date"><Input type="date" value={p.day} onChange={(e) => e.target.value && setP({ ...p, day: e.target.value })} /></Field></div>
    </Modal>
  );
}
function MoveForm({ row, isNew, onClose }: { row: PartyMove; isNew: boolean; onClose: () => void }) {
  const ui = useUI();
  const [m, setM] = useState(row);
  const gift = m.kind === 'gift';
  async function ok() {
    if (!m.amount && !(gift && m.what?.trim())) { ui.toast(gift ? 'Écris le montant ou ce qui a été offert.' : 'Écris le montant.', 'err'); return; }
    await save('partyMoves', { ...m, label: m.label.trim() || (gift ? 'Anonyme' : 'Dépense'), what: gift ? m.what?.trim() || undefined : undefined, amount: m.amount || null, pending: false }, `${gift ? 'Don' : 'Dépense'} : ${m.label}`); onClose();
  }
  return (
    <Modal open onClose={onClose} title={gift ? 'Don' : 'Dépense'} footer={<>{!isNew && <Button variant="danger" icon={<Trash2 size={16} />} onClick={async () => { if (await ui.confirm({ title: 'Supprimer cette ligne ?', text: 'Le total va changer.', danger: true, confirmLabel: 'Supprimer' })) { await remove('partyMoves', m.id, `Supprimé : ${row.label}`); onClose(); } }}>Supprimer</Button>}<Button variant="primary" onClick={() => void ok()}>Enregistrer</Button></>}>
      <div className="space-y-4"><Field label={gift ? 'De la part de' : 'Pour quoi'}><Input value={m.label} placeholder={gift ? 'Tonton Codjo' : 'Bâches'} onChange={(e) => setM({ ...m, label: e.target.value })} /></Field>
        <Field label="Montant"><MoneyInput value={m.amount} currency={m.currency} fixedCurrency onChange={(v) => setM({ ...m, amount: v })} /></Field>
        {gift && <Field label="Don en nature (facultatif)"><Input value={m.what ?? ''} placeholder="2 casiers de bière" onChange={(e) => setM({ ...m, what: e.target.value })} /></Field>}
        <Field label="Payé par"><Select value={m.pay} options={[{ value: 'cash', label: 'Espèces' }, { value: 'momo', label: 'Mobile Money' }]} onChange={(e) => setM({ ...m, pay: e.target.value as 'cash' | 'momo' })} /></Field></div>
    </Modal>
  );
}
