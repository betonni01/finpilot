/** Mode Marché de Pito : un budget, chaque achat dit à voix haute, et un avertissement avant de le dépasser. */
import { useMemo, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { AlertTriangle, Check, Plus, ShoppingBasket, Trash2 } from 'lucide-react';
import { db, nowIso, uid } from '../db/db';
import { convertBetween, newTx, remove, save } from '../db/repo';
import { useData, useOptions } from '../state';
import { fmtDate, today } from '../engine/date';
import { fmt } from '../engine/money';
import type { Ledger } from '../engine/ledger';
import type { Account } from '../engine/types';
import { splitCalls, type ShopItem } from '../engine/commerce';
import { budgetCheck, errandSum, parseErrand, type Errand, type ErrandItem } from '../engine/errand';
import { errandSheet } from '../engine/sheet';
import { readControl } from '../engine/modes';
import { parseConfirm } from '../engine/voice';
import { ASSISTANT_NAME, WAKE } from '../voice/speech';
import { beep, useAttentive } from '../voice/useAttentive';
import { SheetModal } from '../ui/SheetExport';
import { ModeCard } from '../ui/ModeCard';
import { Button, Card, cx, Empty, Field, haptic, Input, Modal, Money, MoneyInput, PageHeader, Progress, Select, useUI } from '../ui/ui';

const itemText = (i: ShopItem) => `${i.qty !== 1 ? `${String(i.qty).replace('.', ',')} ` : ''}${i.name}`;
const OPEN_MS = 12000;
/** Le marché se paie d'habitude en espèces. */
const cashFirst = (all: Account[], open: { value: string }[]) => (open.find((x) => all.find((y) => y.id === x.value)?.type === 'especes') ?? open[0])?.value ?? '';
/** Une seule dépense dans les comptes pour tout le marché. */
async function closeErrand(e: Errand, account: string | null, L: Ledger) {
  let txId: string | undefined;
  if (account) {
    const t = newTx({ kind: 'expense', amount: await convertBetween(errandSum(e), e.currency, L.accCur(account)), accountId: account, label: 'Marché', categoryId: 'courses', notes: e.items.map((i) => `${itemText(i)} ${fmt(i.amount, e.currency)}`).join(', ') });
    await save('txs', t, 'Dépense du marché'); txId = t.id;
  }
  await save('errands', { ...e, status: 'done' as const, txId }, 'Marché terminé');
}

export default function Marche() {
  const { s, L, main } = useData();
  const o = useOptions();
  const account = cashFirst(s.accounts, o.accounts);
  const ui = useUI();
  const all = useLiveQuery(() => db.errands.toArray(), []);
  const cur = useMemo(() => (all ?? []).filter((e) => e.status === 'open').sort((x, y) => y.at.localeCompare(x.at))[0], [all]);
  const past = (all ?? []).filter((e) => e.status === 'done').sort((x, y) => y.at.localeCompare(x.at));
  const [budget, setBudget] = useState(false);
  const [edit, setEdit] = useState<ErrandItem | null>(null);
  const [end, setEnd] = useState(false);
  const [out, setOut] = useState<Errand | null>(null);
  const spent = cur ? errandSum(cur) : 0;
  const check = budgetCheck(cur?.budget ?? null, spent);

  const getCur = async (): Promise<Errand> => (await db.errands.toArray()).filter((e) => e.status === 'open').sort((x, y) => y.at.localeCompare(x.at))[0]
    ?? { id: uid(), day: today(), at: nowIso(), budget: null, currency: main, items: [], status: 'open', createdAt: nowIso() };
  /** Gardé au fur et à mesure ; le journal ne retient que la fin du marché. */
  const put = (e: Errand) => db.errands.put({ ...e, updatedAt: nowIso() });

  // ---------------------------------------------------------------- écoute
  /** achat entendu, en attente d'un prix */
  const hold = useRef<ShopItem[] | null>(null);
  const [asking, setAsking] = useState<string | null>(null);
  const openUntil = useRef(0);
  const last = useRef<string[]>([]);
  /** l'achat vient de dépasser le budget : « non » suffit pour le retirer */
  const overUntil = useRef(0);
  const a = useAttentive(hear, { onEnd: async () => {
    setHold(null);
    const e = await getCur(), t = errandSum(e);
    if (!e.items.length) return { empty: true, say: 'Rien n\'est noté pour ce marché.' };
    const rest = e.budget ? (t <= e.budget ? ` Tu as gardé ${fmt(e.budget - t, e.currency)} sur ton budget.` : ` Tu as dépassé ton budget de ${fmt(t - e.budget, e.currency)}.`) : '';
    // « Seulement ma voix » : rien ne sort d'un compte sans un geste.
    if (a.locked() || !account) { setEnd(true); return { done: false, say: `Marché fini. Total : ${fmt(t, e.currency)}.${rest} Ouvre la fiche pour l'enregistrer.` }; }
    await closeErrand(e, account, L);
    return { say: `Fiche enregistrée. Total : ${fmt(t, e.currency)}, noté dans tes dépenses, compte ${s.accounts.find((x) => x.id === account)!.name}.${rest}` };
  } });
  const setHold = (h: ShopItem[] | null) => { hold.current = h; setAsking(h ? `${h.map(itemText).join(', ')} : quel prix ?` : null); };

  const left = (e: Errand, add = 0) => {
    const c = budgetCheck(e.budget, errandSum(e), add);
    return c.level === 'none' ? `Total : ${fmt(errandSum(e) + add, e.currency)}.` : c.level === 'over' ? `Tu as dépassé ton budget de ${fmt(-c.left!, e.currency)}.` : `Il te reste ${fmt(c.left!, e.currency)}.${c.level === 'near' ? ' Attention, tu arrives au bout.' : ''}`;
  };
  async function buy(items: ShopItem[]) {
    const missing = items.find((i) => i.amount == null);
    if (missing) { setHold(items); openUntil.current = Date.now() + OPEN_MS + 4000; await a.say(`${missing.name}, combien ?`); return; }
    const e = await getCur();
    const rows = items.map((i) => ({ id: uid(), name: i.name, qty: i.qty, amount: i.amount! }));
    const next = { ...e, items: [...e.items, ...rows] };
    const over = budgetCheck(e.budget, errandSum(next)).level === 'over';
    await put(next); setHold(null); last.current = rows.map((r) => r.id); haptic(over ? 'err' : 'ok');
    await a.say(`${rows.map((r) => `${itemText(r)}, ${fmt(r.amount, e.currency)}`).join('. ')}. ${over ? 'Attention ! ' : ''}${left(next)}${over ? ' Si tu ne le prends pas, dis non.' : ''}`);
    overUntil.current = over ? Date.now() + OPEN_MS : 0;
  }
  async function talk(text: string): Promise<boolean> {
    const h = hold.current;
    const r = parseErrand(text, { main });
    if (!r) return false;
    if (h && r.type === 'buy' && r.items.length === 1 && r.items[0].name === 'Achat') {
      let done = false;
      await buy(h.map((i) => (i.amount == null && !done ? ((done = true), { ...i, amount: r.items[0].amount }) : i))); return true;
    }
    if (r.type === 'budget') { const e = { ...(await getCur()), budget: r.amount }; await put(e); await a.say(`Budget : ${fmt(r.amount, e.currency)}. ${e.items.length ? left(e) : 'Dis-moi chaque achat.'}`); }
    else if (r.type === 'left') await a.say(left(await getCur()));
    else if (r.type === 'done') a.finish();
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
    if (before && Date.now() < overUntil.current && (parseConfirm(before) === false || /\blaisse\b/.test(before))) { overUntil.current = 0; await cancel(); }
    else if (before && (hold.current || Date.now() < openUntil.current)) { if (await talk(before) && !hold.current) openUntil.current = 0; }
    for (const c of calls) {
      const ctl = readControl(c);
      if (ctl === 'pause') { a.stop(); ui.toast(`${ASSISTANT_NAME} n'écoute plus`, 'info'); continue; }
      if (ctl === 'cancel') { await cancel(); continue; }
      if (ctl === 'yes') continue;
      setHold(null);
      if (c && (await talk(c))) continue;
      if (c && !a.visible()) return false;
      beep(); openUntil.current = Date.now() + OPEN_MS;
    }
  }

  async function saveItem(i: ErrandItem) { const e = await getCur(); await put({ ...e, items: e.items.some((x) => x.id === i.id) ? e.items.map((x) => (x.id === i.id ? i : x)) : [...e.items, i] }); setEdit(null); }
  async function delItem(id: string) { const e = await getCur(); await put({ ...e, items: e.items.filter((x) => x.id !== id) }); setEdit(null); }

  return (
    <div>
      <PageHeader title="Marché" subtitle={`Dis chaque achat : ${ASSISTANT_NAME} compte et t'avertit avant que tu dépasses.`} />
      <ModeCard id="marche" a={a} sheet={errandSheet(cur?.items.length ? cur : past[0])}
        tips={<>
          <li>D'abord : <b>« {ASSISTANT_NAME}, budget 10 000 »</b>.</li>
          <li>À chaque achat : <b>« {ASSISTANT_NAME}, tomate 500 »</b>. À la fin : <b>« c'est tout bon »</b>.</li>
          <li>Tu hésites : <b>« {ASSISTANT_NAME}, je peux prendre un poulet à 3 500 ? »</b></li>
        </>}>
        <p className="text-base font-bold">{asking ?? (cur?.budget ? `Dis « ${ASSISTANT_NAME}, tomate 500 ».` : `Dis « ${ASSISTANT_NAME}, budget 10 000 ».`)}</p>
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
      {past.length > 0 && <Card title="Marchés passés" subtitle="Touche un marché pour l'exporter." className="mt-4"><ul className="space-y-1 text-sm">{past.slice(0, 8).map((e) => <li key={e.id} className="flex items-center justify-between gap-3"><button className="min-w-0 flex-1 py-1 text-left" onClick={() => setOut(e)}>{fmtDate(e.day, 'long')}<span className="text-slate-500"> · {e.items.length} achat{e.items.length > 1 ? 's' : ''}</span></button><span className="flex items-center gap-1"><Money v={errandSum(e)} cur={e.currency} className="font-bold" /><button className="p-2 text-rose-600" aria-label="Supprimer ce marché" onClick={async () => { if (await ui.confirm({ title: 'Supprimer ce marché ?', text: e.txId ? 'La dépense notée dans tes comptes reste.' : 'La liste des achats sera effacée.', danger: true, confirmLabel: 'Supprimer' })) await remove('errands', e.id, 'Marché supprimé'); }}><Trash2 size={15} /></button></span></li>)}</ul></Card>}

      {budget && <BudgetForm v={cur?.budget ?? null} currency={main} onClose={() => setBudget(false)} onOk={async (v) => { await put({ ...(await getCur()), budget: v }); setBudget(false); }} />}
      {edit && <ItemForm key={edit.id} item={edit} isNew={!cur?.items.some((i) => i.id === edit.id)} currency={main} onClose={() => setEdit(null)} onOk={(i) => void saveItem(i)} onDelete={() => void delItem(edit.id)} />}
      {out && <SheetModal doc={errandSheet(out)!} onClose={() => setOut(null)} />}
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
  const { s, L } = useData();
  const o = useOptions();
  const ui = useUI();
  const [acc, setAcc] = useState(cashFirst(s.accounts, o.accounts));
  const [busy, setBusy] = useState(false);
  const total = errandSum(e);
  async function ok(withTx: boolean) {
    if (busy) return; setBusy(true);
    await closeErrand(e, withTx && acc ? acc : null, L);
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
