/** Mode Artisan de Pito : « Pito, commande pour Awa, une robe à 15 000, avance 5 000, livraison vendredi ». */
import { useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { CalendarClock, Check, Plus, Scissors, Trash2, Wallet } from 'lucide-react';
import { db, nowIso, uid } from '../db/db';
import { remove, save } from '../db/repo';
import { useData } from '../state';
import { fmtDate, today } from '../engine/date';
import { fmt } from '../engine/money';
import { splitCalls } from '../engine/commerce';
import { findClient, personKey } from '../engine/credit';
import { hearOrder, openOrder, orderLate, orderLeft, orderPaid, orderQuestion, sortOrders, sumOrders, type Order, type OrderStatus, type OrderTalk } from '../engine/orders';
import { ASSISTANT_NAME, WAKE } from '../voice/speech';
import { useAttentive } from '../voice/useAttentive';
import { useDraft } from '../voice/useDraft';
import { ordersSheet } from '../engine/sheet';
import { LastNote, ModeCard } from '../ui/ModeCard';
import { Badge, Button, Card, Empty, Field, Input, Modal, Money, MoneyInput, PageHeader, Select, Stat, Tabs, useUI } from '../ui/ui';

const STATUS: { value: OrderStatus; label: string }[] = [{ value: 'todo', label: 'À faire' }, { value: 'ready', label: 'Prête' }, { value: 'done', label: 'Livrée' }];

export default function Artisan() {
  const { main } = useData();
  const all = useLiveQuery(() => db.orders.toArray(), []);
  const ref = today();
  const [tab, setTab] = useState<'open' | 'done'>('open');
  const [edit, setEdit] = useState<Order | null>(null);
  const live = useMemo(() => sortOrders((all ?? []).filter((o) => !o.pending)), [all]);
  const waiting = (all ?? []).filter((o) => o.pending);
  const sum = sumOrders(all ?? [], ref);
  // Une commande livrée mais pas entièrement payée reste sous les yeux.
  const list = live.filter((o) => (o.status === 'done' && orderLeft(o) === 0) === (tab === 'done'));
  const people = [...new Set((all ?? []).map((o) => o.who))];

  // ---------------------------------------------------------------- écoute
  const read = () => db.orders.toArray();
  const clients = async () => [...new Set((await read()).map((o) => o.who))];
  const a = useAttentive(hear, { onEnd: async () => {
    await d.flush();
    const x = sumOrders(await read(), today());
    return { say: `Carnet enregistré. ${x.open} commande${x.open > 1 ? 's' : ''} en cours. Reste à recevoir : ${fmt(x.left, main)}.` };
  } });
  const ready = (t: OrderTalk | null) => !!t?.who && (t.type === 'new' ? !!t.what && t.price != null : t.type === 'pay' ? !!(t.advance || t.all) : true);
  const d = useDraft<OrderTalk | null>(a, {
    main, ready, extra: ['dueDate', 'advance'],
    parse: async (words) => (words.length ? hearOrder(words, { main, ref: today(), people: await clients() }) : null),
    fix: (t, v) => (t ? (t.type === 'new' ? { ...t, price: v } : { ...t, advance: v, all: undefined }) : t),
    missing: (t) => (!t ? 'Dis par exemple : commande pour Awa, une robe à quinze mille, avance cinq mille, livraison vendredi.' : !t.who ? 'C\'est pour qui ?' : t.type === 'pay' ? `Combien a donné ${t.who} ?` : !t.what ? `Qu'est-ce que ${t.who} commande ?` : 'À quel prix ?'),
    recap, store,
  });
  async function recap(t: OrderTalk | null): Promise<{ say: string; stop?: boolean }> {
    if (!t) return { say: '', stop: true };
    if (t.type === 'new') return { say: `Commande de ${t.who} : ${t.what}, ${fmt(t.price!, main)}.${t.advance ? ` Avance : ${fmt(t.advance, main)}. Reste : ${fmt(Math.max(0, t.price! - t.advance), main)}.` : ' Pas d\'avance.'}${t.dueDate ? ` Livraison le ${fmtDate(t.dueDate, 'long')}.` : ' Pas de date de livraison.'}` };
    const o = openOrder(await read(), t.who, t.type === 'pay');
    if (!o) return { say: `Je ne trouve pas de commande en cours pour ${t.who}.`, stop: true };
    if (t.type === 'status') return { say: `${o.what}, pour ${o.who} : ${t.status === 'done' ? 'livrée' : 'prête'}.${t.status === 'done' && orderLeft(o) > 0 ? ` Attention, il reste ${fmt(orderLeft(o), o.currency)} à payer.` : ''}` };
    const v = t.all ? orderLeft(o) : t.advance!;
    if (v <= 0) return { say: `${o.who} a déjà tout payé.`, stop: true };
    const left = (o.price ?? 0) - orderPaid(o) - v;
    return { say: `${o.who} donne ${fmt(v, o.currency)} pour ${o.what}.${left > 0 ? ` Il restera ${fmt(left, o.currency)}.` : left === 0 ? ' Tout est payé.' : ` Attention : c'est ${fmt(-left, o.currency)} de trop.`}` };
  }
  async function store(t: OrderTalk | null): Promise<() => Promise<void>> {
    if (!t) return async () => {};
    const l = await read(), who = findClient(t.who!, l.map((o) => o.who)) ?? t.who!;
    if (t.type === 'new') {
      const o: Order = { id: uid(), day: today(), at: nowIso(), who, what: t.what!, price: t.price!, currency: main, dueDate: t.dueDate ?? null, pays: t.advance ? [{ id: uid(), day: today(), amount: t.advance, pay: t.pay }] : [], status: 'todo' };
      await save('orders', o, `Commande : ${o.what} pour ${o.who}`);
      return async () => { await remove('orders', o.id, 'Annulé à la voix'); };
    }
    const o = openOrder(l, who, t.type === 'pay'); if (!o) return async () => {};
    if (t.type === 'status') await save('orders', { ...o, status: t.status! }, `Commande ${t.status === 'done' ? 'livrée' : 'prête'} : ${o.what} pour ${o.who}`);
    else await save('orders', { ...o, pays: [...o.pays, { id: uid(), day: today(), amount: t.all ? orderLeft(o) : t.advance!, pay: t.pay }] }, `Paiement de ${o.who} pour ${o.what}`);
    return async () => { await save('orders', o, 'Annulé à la voix'); };
  }
  async function hear(heard: string) {
    const { before, calls } = splitCalls(heard, WAKE);
    if (before) await d.hear(before);
    for (const c of calls) {
      if (await d.control(c)) continue;
      const q = orderQuestion(c, { ref: today(), people: await clients() });
      if (!q) { if (!(await d.begin(c))) return false; continue; }
      await d.flush();
      const l = sortOrders((await read()).filter((o) => !o.pending));
      if (q.type === 'client') {
        const mine = l.filter((o) => personKey(o.who) === personKey(q.who) && (o.status !== 'done' || orderLeft(o) > 0));
        await a.say(mine.length ? mine.slice(0, 4).map((o) => `${o.what}, ${STATUS.find((x) => x.value === o.status)!.label.toLowerCase()}. Reste ${fmt(orderLeft(o), o.currency)}.${o.dueDate && o.status !== 'done' ? ` Pour le ${fmtDate(o.dueDate, 'long')}.` : ''}`).join(' ') : `${q.who} n'a pas de commande en cours.`);
      } else {
        const due = l.filter((o) => o.status !== 'done' && (!q.date || (!!o.dueDate && o.dueDate <= q.date)));
        await a.say(due.length ? `${due.length} commande${due.length > 1 ? 's' : ''} à livrer. ${due.slice(0, 5).map((o) => `${o.what} pour ${o.who}${o.dueDate ? `, le ${fmtDate(o.dueDate, 'long')}` : ''}`).join('. ')}.` : 'Rien à livrer.');
      }
    }
  }
  const t = d.draft?.talk;
  const byHand = () => setEdit({ id: uid(), day: today(), at: nowIso(), who: '', what: '', price: null, currency: main, dueDate: null, pays: [], status: 'todo' });

  return (
    <div>
      <PageHeader title="Artisan" subtitle={`Couture, coiffure, mécanique : ${ASSISTANT_NAME} note tes commandes et tes avances.`} />
      <ModeCard id="artisan" a={a} onStop={() => { a.enqueue(d.flush); a.stop(); }} sheet={ordersSheet(live, ref, main)}
        tips={<>
          <li><b>« {ASSISTANT_NAME}, commande pour Awa, une robe à 15 000, avance 5 000, livraison vendredi »</b></li>
          <li>Elle paie encore : <b>« {ASSISTANT_NAME}, Awa a donné 3 000 »</b>.</li>
          <li><b>« {ASSISTANT_NAME}, la commande de Awa est prête »</b>, ou <b>« qu'est-ce que je dois livrer demain ? »</b></li>
        </>}>
        {d.draft ? (
          <>
            <div className="text-base font-extrabold">{t?.who ?? 'Je t\'écoute…'}</div>
            {t && <p className="text-sm">{t.type === 'status' ? (t.status === 'done' ? 'Commande livrée' : 'Commande prête') : t.type === 'pay' ? 'Paiement' : t.what ?? 'Quelle commande ?'}</p>}
            {t && t.type !== 'status' && <div className="mt-1 flex justify-between text-lg font-extrabold"><span>{t.type === 'pay' ? 'Reçu' : 'Prix'}</span>{(t.type === 'pay' ? t.advance : t.price) ? <Money v={(t.type === 'pay' ? t.advance : t.price)!} cur={main} /> : <span className="text-amber-700 dark:text-amber-400">{t.all ? 'tout le reste' : 'montant ?'}</span>}</div>}
            {t?.type === 'new' && (t.advance || t.dueDate) && <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">{[t.advance && `avance ${fmt(t.advance, main)}`, t.dueDate && `livraison le ${fmtDate(t.dueDate, 'long')}`].filter(Boolean).join(' · ')}</p>}
            <div className="mt-4 grid grid-cols-2 gap-2"><Button variant="primary" icon={<Check size={16} />} disabled={!t || !ready(t)} onClick={() => a.enqueue(d.note)}>Noter</Button><Button onClick={() => a.enqueue(d.cancel)}>Annuler</Button></div>
          </>
        ) : d.last ? <LastNote text={d.last} onCancel={() => a.enqueue(d.cancel)} /> : <p className="text-base font-bold">Dis « {ASSISTANT_NAME}, commande pour… ».</p>}
      </ModeCard>

      {waiting.length > 0 && <Card title="À confirmer" subtitle="Ces commandes ne comptent pas encore." className="mb-4"><ul className="space-y-3">{waiting.map((o) => (
        <li key={o.id} className="rounded-2xl bg-amber-50 p-3 dark:bg-amber-500/10"><button className="flex w-full justify-between gap-3 text-left text-sm font-bold" onClick={() => setEdit(o)}><span>{o.who} · {o.what}</span><Money v={o.price ?? 0} cur={o.currency} /></button>
          <div className="mt-2 grid grid-cols-2 gap-2"><Button size="sm" variant="primary" icon={<Check size={14} />} onClick={() => void save('orders', { ...o, pending: false }, `Commande confirmée : ${o.what}`)}>Confirmer</Button><Button size="sm" onClick={() => void remove('orders', o.id, `Commande supprimée : ${o.what}`)}>Supprimer</Button></div></li>))}</ul></Card>}

      <div className="mb-4 grid grid-cols-2 gap-3">
        <Stat label="En cours" value={String(sum.open)} hint={sum.late ? `${sum.late} en retard` : undefined} tone={sum.late ? 'bad' : 'default'} icon={<CalendarClock size={15} />} />
        <Stat label="Reste à recevoir" value={fmt(sum.left, main)} tone="brand" icon={<Wallet size={15} />} />
      </div>
      <Card title="Commandes" pad={false} action={<Button size="sm" icon={<Plus size={14} />} onClick={byHand}>Commande</Button>}>
        <div className="px-4 sm:px-5"><Tabs value={tab} onChange={setTab} items={[{ value: 'open', label: 'En cours' }, { value: 'done', label: 'Terminées' }]} /></div>
        {!list.length ? <Empty icon={<Scissors size={32} />} title={tab === 'open' ? 'Aucune commande en cours' : 'Rien de terminé'} text={tab === 'open' ? 'Dicte ta première commande, ou ajoute-la à la main.' : 'Une commande livrée et payée arrive ici.'} /> : (
          <ul className="divide-y divide-slate-100 p-2 dark:divide-slate-800">{list.map((o) => (
            <li key={o.id}><button onClick={() => setEdit(o)} className="flex w-full items-start gap-3 rounded-2xl px-3 py-3 text-left hover:bg-slate-50 dark:hover:bg-white/5">
              <span className="min-w-0 flex-1"><span className="block truncate text-sm font-bold">{o.what}</span><span className="block text-xs text-slate-500">{o.who}{o.dueDate ? ` · pour le ${fmtDate(o.dueDate, 'long')}` : ''}</span>
                <span className="mt-1 flex flex-wrap gap-1"><Badge tone={o.status === 'ready' ? 'green' : 'slate'}>{STATUS.find((x) => x.value === o.status)!.label}</Badge>{orderLate(o, ref) && <Badge tone="red">En retard</Badge>}</span></span>
              <span className="text-right"><Money v={o.price ?? 0} cur={o.currency} className="block text-sm font-bold" /><span className="text-xs text-slate-500">{orderLeft(o) ? `reste ${fmt(orderLeft(o), o.currency)}` : 'payé'}</span></span>
            </button></li>))}</ul>
        )}
      </Card>
      <p className="mt-3 text-xs text-slate-500">Ces commandes restent dans le mode Artisan : elles ne changent pas tes comptes FinPilot.</p>
      {edit && <OrderForm key={edit.id} row={edit} isNew={!(all ?? []).some((o) => o.id === edit.id)} people={people} onClose={() => setEdit(null)} />}
    </div>
  );
}

function OrderForm({ row, isNew, people, onClose }: { row: Order; isNew: boolean; people: string[]; onClose: () => void }) {
  const ui = useUI();
  const [o, setO] = useState(row);
  const [more, setMore] = useState<number | null>(null);
  const set = (p: Partial<Order>) => setO((x) => ({ ...x, ...p }));
  const next: Order = more ? { ...o, pays: [...o.pays, { id: uid(), day: today(), amount: more, pay: 'cash' }] } : o;
  async function ok() {
    if (!o.who.trim() || !o.what.trim()) { ui.toast('Écris le client et la commande.', 'err'); return; }
    await save('orders', { ...next, who: findClient(o.who, people) ?? o.who.trim(), what: o.what.trim(), pending: false }, `Commande : ${o.what} pour ${o.who}`);
    ui.toast('Enregistré'); onClose();
  }
  async function del() {
    if (!(await ui.confirm({ title: 'Supprimer cette commande ?', text: 'Ses avances seront effacées aussi.', danger: true, confirmLabel: 'Supprimer' }))) return;
    await remove('orders', o.id, `Commande supprimée : ${row.what}`); onClose();
  }
  return (
    <Modal open onClose={onClose} title={isNew ? 'Nouvelle commande' : 'Commande'} footer={<>{!isNew && <Button variant="danger" icon={<Trash2 size={16} />} onClick={() => void del()}>Supprimer</Button>}<Button variant="primary" onClick={() => void ok()}>Enregistrer</Button></>}>
      <div className="space-y-4">
        <Field label="Client"><Input list="order-people" value={o.who} onChange={(e) => set({ who: e.target.value })} /></Field>
        <datalist id="order-people">{people.map((p) => <option key={p} value={p} />)}</datalist>
        <Field label="Commande"><Input value={o.what} placeholder="Robe, tresses, réparation…" onChange={(e) => set({ what: e.target.value })} /></Field>
        <Field label="Prix"><MoneyInput value={o.price} currency={o.currency} fixedCurrency onChange={(v) => set({ price: v })} /></Field>
        <Field label="Livraison (facultatif)"><Input type="date" value={o.dueDate ?? ''} onChange={(e) => set({ dueDate: e.target.value || null })} /></Field>
        <Field label="État"><Select value={o.status} options={STATUS} onChange={(e) => set({ status: e.target.value as OrderStatus })} /></Field>
        {o.pays.length > 0 && <div><div className="mb-1 text-xs font-medium text-slate-600 dark:text-slate-400">Déjà reçu</div><ul className="space-y-1 text-sm">{o.pays.map((p) => <li key={p.id} className="flex items-center justify-between gap-3"><span>{fmtDate(p.day, 'long')}{p.pay === 'momo' ? ' · Mobile Money' : ''}</span><span className="flex items-center gap-1"><Money v={p.amount} cur={o.currency} className="font-bold" /><button className="p-2 text-rose-600" aria-label="Retirer ce paiement" onClick={() => set({ pays: o.pays.filter((x) => x.id !== p.id) })}><Trash2 size={15} /></button></span></li>)}</ul></div>}
        <Field label={o.pays.length ? 'Nouveau paiement reçu' : 'Avance reçue'}><MoneyInput value={more} currency={o.currency} fixedCurrency onChange={setMore} /></Field>
        <div className="flex justify-between text-lg font-extrabold"><span>Reste à payer</span><Money v={orderLeft(next)} cur={o.currency} /></div>
      </div>
    </Modal>
  );
}
