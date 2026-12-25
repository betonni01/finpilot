/** Mode Marché de Pito : un budget, chaque achat dit à voix haute, et un avertissement avant de le dépasser. */
import { useMemo, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { AlertTriangle, Check, Plus, ShoppingBasket, Trash2 } from 'lucide-react';
import { db, nowIso, uid } from '../db/db';
import { convertBetween, newTx, remove, save } from '../db/repo';
import { useData, useOptions } from '../state';
import { fmtDate, today } from '../engine/date';
import { fmt } from '../engine/money';
import { splitCalls, type ShopItem } from '../engine/commerce';
import { budgetCheck, errandSum, parseErrand, type Errand, type ErrandItem } from '../engine/errand';
import { modeWanted, readControl } from '../engine/modes';
import { parseConfirm } from '../engine/voice';
import { ASSISTANT_NAME, WAKE } from '../voice/speech';
import { beep, useAttentive } from '../voice/useAttentive';
import { ModeCard } from '../ui/ModeCard';
import { Button, Card, cx, Empty, Field, haptic, Input, Modal, Money, MoneyInput, PageHeader, Progress, Select, useUI } from '../ui/ui';

const itemText = (i: ShopItem) => `${i.qty !== 1 ? `${String(i.qty).replace('.', ',')} ` : ''}${i.name}`;
const OPEN_MS = 12000;

export default function Marche() {
  const { main } = useData();
  const ui = useUI();
  const all = useLiveQuery(() => db.errands.toArray(), []);
  const cur = useMemo(() => (all ?? []).filter((e) => e.status === 'open').sort((x, y) => y.at.localeCompare(x.at))[0], [all]);
  const past = (all ?? []).filter((e) => e.status === 'done').sort((x, y) => y.at.localeCompare(x.at));
  const [budget, setBudget] = useState(false);
  const [edit, setEdit] = useState<ErrandItem | null>(null);
  const [end, setEnd] = useState(false);
  const spent = cur ? errandSum(cur) : 0;
  const check = budgetCheck(cur?.budget ?? null, spent);

  const getCur = async (): Promise<Errand> => (await db.errands.toArray()).filter((e) => e.status === 'open').sort((x, y) => y.at.localeCompare(x.at))[0]
    ?? { id: uid(), day: today(), at: nowIso(), budget: null, currency: main, items: [], status: 'open', createdAt: nowIso() };
  /** Gardé au fur et à mesure ; le journal ne retient que la fin du marché. */
  const put = (e: Errand) => db.errands.put({ ...e, updatedAt: nowIso() });

  // ---------------------------------------------------------------- écoute
  /** achat entendu, en attente d'un prix ou d'un accord parce qu'il dépasse le budget */
  const hold = useRef<{ items: ShopItem[]; why: 'price' | 'over' } | null>(null);
  const [asking, setAsking] = useState<string | null>(null);
  const openUntil = useRef(0);
  const last = useRef<string[]>([]);
  const a = useAttentive(hear);
  const setHold = (h: typeof hold.current) => { hold.current = h; setAsking(h ? `${h.items.map(itemText).join(', ')} : ${h.why === 'price' ? 'quel prix ?' : 'ça dépasse ton budget'}` : null); };

  const left = (e: Errand, add = 0) => {
    const c = budgetCheck(e.budget, errandSum(e), add);
    return c.level === 'none' ? `Total : ${fmt(errandSum(e) + add, e.currency)}.` : c.level === 'over' ? `Tu as dépassé ton budget de ${fmt(-c.left!, e.currency)}.` : `Il te reste ${fmt(c.left!, e.currency)}.${c.level === 'near' ? ' Attention, tu arrives au bout.' : ''}`;
  };
  async function buy(items: ShopItem[], sure = false) {
    const missing = items.find((i) => i.amount == null);
    if (missing) { setHold({ items, why: 'price' }); openUntil.current = Date.now() + OPEN_MS + 4000; await a.say(`${missing.name}, combien ?`); return; }
    const e = await getCur(), add = items.reduce((s, i) => s + i.amount!, 0);
    const c = budgetCheck(e.budget, errandSum(e), add);
    if (c.level === 'over' && !sure && budgetCheck(e.budget, errandSum(e)).level !== 'over') {
      setHold({ items, why: 'over' });
      await a.say(`Attention ! Avec ça, tu dépasses ton budget de ${fmt(-c.left!, e.currency)}. Tu le prends quand même ?`); return;
    }
    const rows = items.map((i) => ({ id: uid(), name: i.name, qty: i.qty, amount: i.amount! }));
    const next = { ...e, items: [...e.items, ...rows] };
    await put(next); setHold(null); last.current = rows.map((r) => r.id); haptic('ok');
    await a.say(`${rows.map((r) => `${itemText(r)}, ${fmt(r.amount, e.currency)}`).join('. ')}. ${left(next)}`);
  }
  async function talk(text: string): Promise<boolean> {
    const h = hold.current;
    if (h?.why === 'over') {
      const c = parseConfirm(text);
      if (c === true) { await buy(h.items, true); return true; }
      if (c === false || /laisse|pas/.test(text)) { setHold(null); await a.say('D\'accord, je ne le compte pas.'); return true; }
    }
    const r = parseErrand(text, { main });
    if (!r) return false;
    if (h?.why === 'price' && r.type === 'buy' && r.items.length === 1 && r.items[0].name === 'Achat') {
      let done = false;
      await buy(h.items.map((i) => (i.amount == null && !done ? ((done = true), { ...i, amount: r.items[0].amount }) : i))); return true;
    }
    if (r.type === 'budget') { const e = { ...(await getCur()), budget: r.amount }; await put(e); await a.say(`Budget : ${fmt(r.amount, e.currency)}. ${e.items.length ? left(e) : 'Dis-moi chaque achat.'}`); }
    else if (r.type === 'left') await a.say(left(await getCur()));
    else if (r.type === 'done') { const e = await getCur(); a.stop(); if (e.items.length) setEnd(true); }
    else if (r.type === 'can') {
      const e = await getCur(), c = budgetCheck(e.budget, errandSum(e), r.amount);
      await a.say(!r.amount ? 'À quel prix ?' : c.level === 'none' ? 'Dis-moi d\'abord ton budget.' : c.level === 'over' ? `Non. Tu dépasserais ton budget de ${fmt(-c.left!, e.currency)}.` : `Oui. Il te resterait ${fmt(c.left!, e.currency)}.`);
    } else await buy(r.items);
    return true;
  }
  async function cancel() {
    if (hold.current) { setHold(null); ui.toast('Annulé', 'info'); return; }
    const ids = last.current; last.current = [];
    if (!ids.length) { ui.toast('Rien à annuler. Pour supprimer un achat, touche-le.', 'info'); return; }
    const e = await getCur(); const next = { ...e, items: e.items.filter((i) => !ids.includes(i.id)) };
    await put(next); await a.say(`C'est annulé. ${left(next)}`);
  }
  async function hear(heard: string) {
    const { before, calls } = splitCalls(heard, WAKE);
    if (before && (hold.current || Date.now() < openUntil.current)) { if (await talk(before) && !hold.current) openUntil.current = 0; }
    for (const c of calls) {
      const mode = modeWanted(c), ctl = readControl(c);
      if (mode) { setHold(null); if (mode.id !== 'marche') a.goMode(mode.id); continue; }
      if (ctl === 'pause') { a.stop(); ui.toast(`${ASSISTANT_NAME} n'écoute plus`, 'info'); continue; }
      if (ctl === 'cancel') { await cancel(); continue; }
      if (hold.current?.why === 'price') setHold(null);
      if (!c || !(await talk(c))) { beep(); openUntil.current = Date.now() + OPEN_MS; }
    }
  }

  async function saveItem(i: ErrandItem) { const e = await getCur(); await put({ ...e, items: e.items.some((x) => x.id === i.id) ? e.items.map((x) => (x.id === i.id ? i : x)) : [...e.items, i] }); setEdit(null); }
  async function delItem(id: string) { const e = await getCur(); await put({ ...e, items: e.items.filter((x) => x.id !== id) }); setEdit(null); }

  return (
    <div>
      <PageHeader title="Marché" subtitle={`Dis chaque achat : ${ASSISTANT_NAME} compte et t'avertit avant que tu dépasses.`} />
      <ModeCard id="marche" a={a}
        tips={<>
          <li>D'abord : <b>« {ASSISTANT_NAME}, budget 10 000 »</b>.</li>
          <li>À chaque achat : <b>« {ASSISTANT_NAME}, tomate 500 »</b>.</li>
          <li>Tu hésites : <b>« {ASSISTANT_NAME}, je peux prendre un poulet à 3 500 ? »</b></li>
        </>}>
        <p className="text-base font-bold">{asking ?? (cur?.budget ? `Dis « ${ASSISTANT_NAME}, tomate 500 ».` : `Dis « ${ASSISTANT_NAME}, budget 10 000 ».`)}</p>
        {asking && hold.current?.why === 'over' && <div className="mt-3 grid grid-cols-2 gap-2"><Button variant="primary" onClick={() => a.enqueue(() => (hold.current ? buy(hold.current.items, true) : undefined))}>Je le prends</Button><Button onClick={() => setHold(null)}>Je laisse</Button></div>}
      </ModeCard>

      <Card className="mb-4" title="Ton budget" action={<Button size="sm" onClick={() => setBudget(true)}>{cur?.budget ? 'Changer' : 'Fixer un budget'}</Button>}>
        <div className={cx('num text-3xl font-extrabold', check.level === 'over' ? 'text-rose-600' : check.level === 'near' ? 'text-amber-700 dark:text-amber-400' : 'text-brand-700 dark:text-brand-300')}>{check.level === 'none' ? fmt(spent, main) : check.level === 'over' ? fmt(-check.left!, main) : fmt(check.left!, main)}</div>
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">{check.level === 'none' ? 'dépensé jusqu\'ici' : check.level === 'over' ? 'de trop par rapport à ton budget' : `encore à dépenser sur ${fmt(cur!.budget!, main)}`}</p>
        {cur?.budget ? <div className="mt-3"><Progress value={Math.min(1, spent / cur.budget)} /></div> : null}
        {check.level === 'near' && <p className="mt-3 flex items-center gap-2 text-sm font-semibold text-amber-700 dark:text-amber-400"><AlertTriangle size={16} />Tu arrives au bout de ton budget.</p>}
      </Card>
      <Card title="Achats" pad={false} action={<Button size="sm" icon={<Plus size={14} />} onClick={() => setEdit({ id: uid(), name: '', qty: 1, amount: 0 })}>Achat</Button>}>
        {!cur?.items.length ? <Empty icon={<ShoppingBasket size={32} />} title="Panier vide" text={`Dis « ${ASSISTANT_NAME}, tomate 500 », ou ajoute un achat à la main.`} /> : <>
          <ul className="divide-y divide-slate-100 p-2 dark:divide-slate-800">{[...cur.items].reverse().map((i) => <li key={i.id}><button onClick={() => setEdit(i)} className="flex w-full justify-between gap-3 rounded-2xl px-3 py-3 text-left text-sm hover:bg-slate-50 dark:hover:bg-white/5"><span className="font-bold">{itemText(i)}</span><Money v={i.amount} cur={cur.currency} className="font-bold" /></button></li>)}</ul>
          <div className="px-4 pb-4 sm:px-5"><div className="mb-3 flex justify-between text-lg font-extrabold"><span>Total</span><Money v={spent} cur={cur.currency} /></div><Button variant="primary" className="w-full" icon={<Check size={16} />} onClick={() => setEnd(true)}>J'ai fini mon marché</Button></div></>}
      </Card>
      {past.length > 0 && <Card title="Marchés passés" className="mt-4"><ul className="space-y-1 text-sm">{past.slice(0, 8).map((e) => <li key={e.id} className="flex items-center justify-between gap-3"><span>{fmtDate(e.day, 'long')}<span className="text-slate-500"> · {e.items.length} achat{e.items.length > 1 ? 's' : ''}</span></span><span className="flex items-center gap-1"><Money v={errandSum(e)} cur={e.currency} className="font-bold" /><button className="p-2 text-rose-600" aria-label="Supprimer ce marché" onClick={async () => { if (await ui.confirm({ title: 'Supprimer ce marché ?', text: e.txId ? 'La dépense notée dans tes comptes reste.' : 'La liste des achats sera effacée.', danger: true, confirmLabel: 'Supprimer' })) await remove('errands', e.id, 'Marché supprimé'); }}><Trash2 size={15} /></button></span></li>)}</ul></Card>}

      {budget && <BudgetForm v={cur?.budget ?? null} currency={main} onClose={() => setBudget(false)} onOk={async (v) => { await put({ ...(await getCur()), budget: v }); setBudget(false); }} />}
      {edit && <ItemForm key={edit.id} item={edit} isNew={!cur?.items.some((i) => i.id === edit.id)} currency={main} onClose={() => setEdit(null)} onOk={(i) => void saveItem(i)} onDelete={() => void delItem(edit.id)} />}
      {end && cur && <EndForm e={cur} onClose={() => setEnd(false)} />}
    </div>
  );
}

function BudgetForm({ v, currency, onOk, onClose }: { v: number | null; currency: string; onOk: (v: number | null) => void; onClose: () => void }) {
  const [x, setX] = useState(v);
  return <Modal open onClose={onClose} title="Budget du marché" footer={<Button variant="primary" onClick={() => onOk(x || null)}>Enregistrer</Button>}><Field label="Tu veux dépenser au plus"><MoneyInput value={x} currency={currency} fixedCurrency autoFocus onChange={setX} /></Field></Modal>;
}
function ItemForm({ item, isNew, currency, onOk, onDelete, onClose }: { item: ErrandItem; isNew: boolean; currency: string; onOk: (i: ErrandItem) => void; onDelete: () => void; onClose: () => void }) {
  const [i, setI] = useState(item);
  return (
    <Modal open onClose={onClose} title={isNew ? 'Nouvel achat' : 'Achat'} footer={<>{!isNew && <Button variant="danger" icon={<Trash2 size={16} />} onClick={onDelete}>Supprimer</Button>}<Button variant="primary" disabled={i.amount <= 0} onClick={() => onOk({ ...i, name: i.name.trim() || 'Achat' })}>Enregistrer</Button></>}>
      <div className="space-y-4"><Field label="Achat"><Input value={i.name} placeholder="Tomate" onChange={(e) => setI({ ...i, name: e.target.value })} /></Field><Field label="Prix payé"><MoneyInput value={i.amount || null} currency={currency} fixedCurrency onChange={(v) => setI({ ...i, amount: v ?? 0 })} /></Field></div>
    </Modal>
  );
}
/** Fin du marché : une seule dépense dans les comptes, si la personne le veut. */
function EndForm({ e, onClose }: { e: Errand; onClose: () => void }) {
  const { L } = useData();
  const o = useOptions();
  const ui = useUI();
  const [acc, setAcc] = useState(o.accounts[0]?.value ?? '');
  const [busy, setBusy] = useState(false);
  const total = errandSum(e);
  async function ok(withTx: boolean) {
    if (busy) return; setBusy(true);
    let txId: string | undefined;
    if (withTx && acc) {
      const t = newTx({ kind: 'expense', amount: await convertBetween(total, e.currency, L.accCur(acc)), accountId: acc, label: 'Marché', categoryId: 'courses', notes: e.items.map((i) => `${itemText(i)} ${fmt(i.amount, e.currency)}`).join(', ') });
      await save('txs', t, 'Dépense du marché'); txId = t.id;
    }
    await save('errands', { ...e, status: 'done' as const, txId }, 'Marché terminé');
    ui.toast(withTx ? 'Marché noté dans tes dépenses' : 'Marché terminé'); onClose();
  }
  return (
    <Modal open onClose={onClose} title="Marché terminé" footer={<><Button disabled={busy} onClick={() => void ok(false)}>Sans noter</Button><Button variant="primary" disabled={busy || !acc} onClick={() => void ok(true)}>Noter la dépense</Button></>}>
      <div className="space-y-4"><div className="flex justify-between text-lg font-extrabold"><span>Total</span><Money v={total} cur={e.currency} /></div>
        {e.budget ? <p className="text-sm text-slate-600 dark:text-slate-300">{total <= e.budget ? `Tu as gardé ${fmt(e.budget - total, e.currency)} sur ton budget. Bravo !` : `Tu as dépassé ton budget de ${fmt(total - e.budget, e.currency)}.`}</p> : null}
        {o.accounts.length > 0 ? <Field label="Payé avec"><Select value={acc} options={o.accounts} onChange={(x) => setAcc(x.target.value)} /></Field> : <p className="text-sm text-slate-600 dark:text-slate-300">Crée d'abord un compte pour noter cette dépense.</p>}</div>
    </Modal>
  );
}
