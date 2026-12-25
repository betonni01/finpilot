/**
 * Mode Commerce de Pito : le commerçant dit « Pito », Pito ouvre une ligne (numéro, heure, acheteur 1, 2, 3…)
 * et note ce qui se dit pendant la vente. Le soir, la caisse comptée est comparée à la fiche.
 * Seule la fiche de vente est modifiée par la voix ici : aucun compte, aucune dette, aucun réglage.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { AlertTriangle, Check, ChevronLeft, ChevronRight, Mic, MicOff, Package, Plus, ShoppingBag, Store, Trash2, Truck, Wallet } from 'lucide-react';
import { db, nowIso, uid } from '../db/db';
import { remove, save } from '../db/repo';
import { useData } from '../state';
import { addDays, fmtDate, today } from '../engine/date';
import { fmt } from '../engine/money';
import { changeDue, defaultWho, findProduct, lineIssues, lineTotal, nextNumber, parseTalk, readCall, splitCalls, sumDay, type ShopItem, type ShopKind, type ShopLine, type ShopPay, type ShopProduct } from '../engine/commerce';
import { ASSISTANT_NAME, getVoicePrefs, listenAlways, micSupported, speak, stopSpeaking, toSpoken, WAKE, type Listener, type VoicePrefs } from '../voice/speech';
import { Badge, Button, Card, cx, Empty, Field, haptic, Input, Modal, Money, MoneyInput, PageHeader, Select, Stat, Tabs, useUI } from '../ui/ui';

const PAY: { value: ShopPay; label: string }[] = [{ value: 'cash', label: 'Espèces' }, { value: 'momo', label: 'Mobile Money' }, { value: 'credit', label: 'À crédit' }];
const ISSUE = { price: 'Prix à compléter', total: 'Total différent', change: 'Monnaie à vérifier', short: 'Billet trop petit' } as const;
const timeOf = (iso: string) => new Date(iso).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
const itemText = (i: ShopItem) => `${i.qty !== 1 ? `${String(i.qty).replace('.', ',')} ` : ''}${i.name}`;
/** Sans parole nouvelle, la ligne en cours se termine seule. */
const QUIET_MS = 20000, EMPTY_MS = 45000, IDLE_STOP_MS = 2 * 3600e3;

/** Petit son : « je t'écoute » sans parler par-dessus l'acheteur. */
function beep() {
  try {
    const c = new AudioContext(); const o = c.createOscillator(); const g = c.createGain();
    o.frequency.value = 880; g.gain.setValueAtTime(0.12, c.currentTime); g.gain.exponentialRampToValueAtTime(0.001, c.currentTime + 0.18);
    o.connect(g); g.connect(c.destination); o.start(); o.stop(c.currentTime + 0.2); o.onended = () => { c.close().catch(() => {}); };
  } catch { /* pas de son sur cet appareil */ }
}

export default function Commerce() {
  const { main } = useData();
  const ui = useUI();
  const [day, setDay] = useState(today());
  const lines = useLiveQuery(() => db.shopLines.toArray(), []);
  const products = useLiveQuery(() => db.shopProducts.toArray(), []);
  const dayRow = useLiveQuery(() => db.shopDays.get(day), [day]);
  const [edit, setEdit] = useState<ShopLine | null>(null);
  const [count, setCount] = useState(false);
  const [prods, setProds] = useState(false);

  // ---------------------------------------------------------------- écoute
  const [on, setOn] = useState(false);
  const [live, setLive] = useState(false);
  const [partial, setPartial] = useState('');
  const [cur, setCur] = useState<ShopLine | null>(null);
  const curRef = useRef<ShopLine | null>(null);
  const words = useRef<string[]>([]);
  const listener = useRef<Listener | null>(null);
  const prefs = useRef<VoicePrefs | null>(null);
  const onRef = useRef(false);
  const run = useRef(0);
  const quiet = useRef<number>();
  const lastHeard = useRef(Date.now());
  const chain = useRef<Promise<void>>(Promise.resolve());
  const prodRef = useRef<ShopProduct[]>([]);
  prodRef.current = products ?? [];
  const show = (l: ShopLine | null) => { curRef.current = l; setCur(l); };

  const mute = useCallback(() => { run.current++; listener.current?.abort(); listener.current = null; setLive(false); setPartial(''); }, []);
  const stop = useCallback(() => {
    onRef.current = false; setOn(false); mute(); stopSpeaking(); clearTimeout(quiet.current);
    window.dispatchEvent(new CustomEvent('finpilot-wake-pause', { detail: false }));
  }, [mute]);
  // La fonction change à chaque rendu : l'écoute appelle toujours la dernière version.
  const hearRef = useRef<(t: string) => void>(() => {});
  const listenNow = useCallback(() => {
    if (!onRef.current || !prefs.current || document.visibilityState !== 'visible') return;
    listener.current?.abort();
    const mine = ++run.current;
    listener.current = listenAlways(prefs.current, {
      onText: (t) => { if (mine === run.current) hearRef.current(t); },
      onPartial: (t) => { if (mine === run.current) setPartial(t); },
      onLive: (v) => { if (mine === run.current) setLive(v); },
      onFatal: (why) => {
        if (mine !== run.current) return;
        stop();
        ui.toast(why === 'not-allowed' ? 'Autorise le micro pour FinPilot dans les réglages du navigateur.' : why === 'audio-capture' ? 'Aucun micro trouvé.' : 'L\'écoute ne marche pas sur ce téléphone pour l\'instant. Tu peux ajouter les ventes à la main.', 'err');
      },
    });
  }, [stop, ui]);

  async function say(text: string) {
    if (!prefs.current?.speak || !onRef.current) return;
    mute(); // Pito ne doit pas s'entendre lui-même
    const mine = run.current;
    await speak(toSpoken([text]), prefs.current).catch(() => {});
    if (onRef.current && mine === run.current) setTimeout(() => { if (mine === run.current) listenNow(); }, 250);
  }

  async function start() {
    prefs.current = await getVoicePrefs();
    onRef.current = true; setOn(true); setDay(today()); lastHeard.current = Date.now();
    window.dispatchEvent(new CustomEvent('finpilot-wake-pause', { detail: true }));
    haptic('ok'); beep();
    setTimeout(listenNow, 350);
  }

  function arm() {
    clearTimeout(quiet.current);
    const c = curRef.current; if (!c) return;
    quiet.current = window.setTimeout(() => { enqueue(() => finish(true)); }, c.items.length || c.said != null ? QUIET_MS : EMPTY_MS);
  }
  async function open(kind: ShopKind) {
    await finish(false);
    const d = today();
    const n = nextNumber((await db.shopLines.toArray()).filter((l) => l.day === d), kind);
    words.current = [];
    show({ id: uid(), day: d, kind, n, at: nowIso(), who: defaultWho(kind, n), items: [], currency: main, said: null, pay: 'cash', given: null, back: null });
    setDay(d); haptic('ok'); beep(); arm();
  }
  async function add(text: string) {
    const c = curRef.current; if (!c || !text.trim()) return;
    words.current.push(text);
    const next = { ...c, ...parseTalk(words.current.join('. '), { currency: c.currency, products: prodRef.current }) };
    show(next); arm();
    // Gardé au fur et à mesure : rien n'est perdu si le téléphone s'éteint.
    if (next.items.length || next.said != null) await db.shopLines.put({ ...next, updatedAt: nowIso() }); else await db.shopLines.delete(next.id);
  }
  /** Termine la ligne en cours. Une ligne vide n'est pas gardée. */
  async function finish(aloud: boolean) {
    clearTimeout(quiet.current);
    const c = curRef.current; if (!c) return;
    show(null); words.current = [];
    if (!c.items.length && c.said == null) return;
    await save('shopLines', c, `${c.kind === 'sale' ? 'Vente' : 'Achat'} : ${c.who}`);
    if (aloud) {
      const missing = c.items.filter((i) => i.amount == null).map((i) => i.name);
      const due = changeDue(c);
      void say(`${c.who} : ${c.items.map((i) => `${itemText(i)}${i.amount != null ? ` ${fmt(i.amount, c.currency)}` : ''}`).join(', ')}. Total ${fmt(lineTotal(c), c.currency)}.${missing.length ? ` Il manque le prix de ${missing.join(' et ')}.` : ''}${due && c.back == null ? ` Monnaie à rendre : ${fmt(due, c.currency)}.` : ''}`);
    }
  }
  async function cancel() {
    clearTimeout(quiet.current);
    const c = curRef.current;
    if (!c) { ui.toast('Rien en cours. Pour supprimer une ligne, touche-la dans la fiche.', 'info'); return; }
    show(null); words.current = [];
    await db.shopLines.delete(c.id); ui.toast(`${c.who} : annulé`, 'info');
  }
  // Les phrases sont traitées l'une après l'autre, dans l'ordre où elles ont été dites.
  function enqueue(f: () => Promise<void>) { chain.current = chain.current.then(f).catch(() => ui.toast('Cette phrase n\'a pas pu être notée.', 'err')); }
  hearRef.current = (heard) => {
    lastHeard.current = Date.now(); setPartial('');
    enqueue(async () => {
      const { before, calls } = splitCalls(heard, WAKE);
      await add(before);
      for (const c of calls) {
        const call = readCall(c);
        if (call.type === 'open') { await open(call.kind); await add(call.rest); }
        else if (call.type === 'done') await finish(true);
        else if (call.type === 'cancel') await cancel();
        else if (call.type === 'pause') { await finish(false); stop(); ui.toast(`${ASSISTANT_NAME} n'écoute plus`, 'info'); }
        else { await finish(false); stop(); setCount(true); }
      }
    });
  };

  // Écran allumé, pas de verrouillage pendant la vente ; arrêt seul après 2 h sans un mot.
  useEffect(() => {
    if (!on) return;
    let lock: { release: () => Promise<void> } | null = null; let gone = false;
    const hold = async () => { try { const l = await (navigator as Navigator & { wakeLock?: { request: (t: 'screen') => Promise<{ release: () => Promise<void> }> } }).wakeLock?.request('screen') ?? null; if (gone) l?.release().catch(() => {}); else lock = l; } catch { /* refusé (batterie faible) */ } };
    const vis = () => { if (document.visibilityState === 'visible') { void hold(); listenNow(); } else mute(); };
    void hold();
    document.addEventListener('visibilitychange', vis);
    const t = window.setInterval(() => {
      if (Date.now() - lastHeard.current > IDLE_STOP_MS) { stop(); return; }
      if (document.visibilityState === 'visible') window.dispatchEvent(new Event('finpilot-activity'));
    }, 30000);
    return () => { gone = true; lock?.release().catch(() => {}); document.removeEventListener('visibilitychange', vis); clearInterval(t); };
  }, [on, listenNow, mute, stop]);
  const finishRef = useRef(finish); finishRef.current = finish;
  useEffect(() => () => { if (onRef.current) stop(); void finishRef.current(false); }, [stop]);

  // ---------------------------------------------------------------- fiche
  const list = useMemo(() => (lines ?? []).filter((l) => l.day === day).sort((a, b) => b.at.localeCompare(a.at)), [lines, day]);
  const sum = useMemo(() => sumDay(list, dayRow), [list, dayRow]);
  const isToday = day === today();
  async function byHand(kind: ShopKind) {
    await finish(false);
    const n = nextNumber((lines ?? []).filter((l) => l.day === day), kind);
    setEdit({ id: uid(), day, kind, n, at: nowIso(), who: defaultWho(kind, n), items: [{ name: '', qty: 1, amount: null }], currency: main, said: null, pay: 'cash', given: null, back: null });
  }

  return (
    <div>
      <PageHeader title="Commerce" subtitle={`${ASSISTANT_NAME} note tes ventes et tes achats pendant que tu parles avec tes clients.`}
        actions={<Button size="sm" icon={<Package size={15} />} onClick={() => setProds(true)}>Mes produits</Button>} />

      <Card className="mb-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div><div className="mb-1 text-xs font-medium text-slate-500">Mode de {ASSISTANT_NAME}</div>
            <Tabs value={on ? 'commerce' : 'normal'} onChange={(v) => { if (v === 'commerce') { if (!on) void start(); } else { enqueue(() => finish(false)); stop(); } }} items={[{ value: 'normal', label: 'Normal' }, { value: 'commerce', label: 'Commerce' }]} /></div>
          {on && <Badge tone={live ? 'green' : 'amber'}><Mic size={13} />{live ? 'J\'écoute' : 'Un instant…'}</Badge>}
        </div>
        {!on ? (
          <div className="mt-4">
            {micSupported()
              ? <Button variant="primary" className="h-14 w-full text-base" icon={<Mic size={20} />} onClick={() => void start()}>Démarrer</Button>
              : <p className="flex gap-2 text-sm text-slate-600 dark:text-slate-300"><MicOff size={18} className="shrink-0" />Ce navigateur ne permet pas l'écoute. Tu peux ajouter les ventes à la main.</p>}
            <ul className="mt-3 space-y-1 text-sm text-slate-600 dark:text-slate-300">
              <li>Un acheteur arrive : dis <b>« {ASSISTANT_NAME} »</b>, puis parle avec lui.</li>
              <li>Tu achètes de la marchandise : dis <b>« {ASSISTANT_NAME}, achat »</b>.</li>
              <li>C'est fini : dis <b>« {ASSISTANT_NAME}, c'est bon »</b>. Le soir : <b>« {ASSISTANT_NAME}, fin de journée »</b>.</li>
            </ul>
            <p className="mt-3 text-xs text-slate-500">Garde l'écran allumé et FinPilot ouvert. Préviens tes clients que {ASSISTANT_NAME} note la commande. FinPilot ne garde pas le son, seulement les articles et les montants. Avec Internet, l'écoute passe par le service vocal du navigateur (Google ou Apple).</p>
          </div>
        ) : (
          <div className="mt-4 rounded-2xl bg-brand-50 p-4 dark:bg-brand-500/10" aria-live="polite">
            {cur ? (
              <>
                <div className="flex items-center justify-between gap-2"><span className="text-base font-extrabold">{cur.kind === 'sale' ? 'Vente' : 'Achat'} n° {cur.n} · {cur.who}</span><span className="text-xs text-slate-500">{timeOf(cur.at)}</span></div>
                {cur.items.length ? <ul className="mt-2 space-y-1 text-sm">{cur.items.map((i) => <li key={i.name} className="flex justify-between gap-3"><span>{itemText(i)}</span>{i.amount == null ? <span className="text-amber-700 dark:text-amber-400">prix ?</span> : <Money v={i.amount} cur={cur.currency} />}</li>)}</ul> : <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">Je t'écoute…</p>}
                {(cur.items.length > 0 || cur.said != null) && <div className="mt-2 flex justify-between border-t border-brand-600/15 pt-2 text-lg font-extrabold"><span>Total</span><Money v={lineTotal(cur)} cur={cur.currency} /></div>}
                {changeDue(cur) ? <div className="mt-1 flex justify-between text-sm font-semibold"><span>Monnaie à rendre</span><Money v={changeDue(cur)!} cur={cur.currency} /></div> : null}
              </>
            ) : <p className="text-base font-bold">Dis « {ASSISTANT_NAME} » quand un acheteur arrive.</p>}
            {partial && <p className="mt-2 text-sm italic text-slate-500">{partial}</p>}
            <div className="mt-4 grid grid-cols-2 gap-2">
              {cur
                ? <><Button variant="primary" icon={<Check size={16} />} onClick={() => enqueue(() => finish(true))}>C'est bon</Button><Button onClick={() => enqueue(cancel)}>Annuler</Button></>
                : <><Button variant="primary" icon={<ShoppingBag size={16} />} onClick={() => enqueue(() => open('sale'))}>Acheteur</Button><Button icon={<Truck size={16} />} onClick={() => enqueue(() => open('purchase'))}>Achat</Button></>}
            </div>
          </div>
        )}
      </Card>

      <div className="mb-3 flex items-center justify-between gap-2">
        <button onClick={() => setDay(addDays(day, -1))} className="soft rounded-full bg-white p-2.5 dark:bg-panel" aria-label="Jour précédent"><ChevronLeft size={18} /></button>
        <span className="text-center text-sm font-bold">{isToday ? 'Fiche d\'aujourd\'hui' : `Fiche du ${fmtDate(day, 'long')}`}</span>
        <button disabled={isToday} onClick={() => setDay(addDays(day, 1))} className="soft rounded-full bg-white p-2.5 disabled:opacity-40 dark:bg-panel" aria-label="Jour suivant"><ChevronRight size={18} /></button>
      </div>
      <div className="mb-4 grid grid-cols-2 gap-3">
        <Stat label="Ventes" value={fmt(sum.sales, main)} hint={`${sum.count} vente${sum.count > 1 ? 's' : ''}`} tone="brand" icon={<Store size={15} />} />
        <Stat label="Achats" value={fmt(sum.purchases, main)} icon={<Truck size={15} />} />
      </div>

      <Card title="Caisse du soir" className="mb-4" action={<Button size="sm" variant={dayRow?.counted == null ? 'primary' : 'secondary'} icon={<Wallet size={15} />} onClick={() => setCount(true)}>{dayRow?.counted == null ? 'Compter la caisse' : 'Recompter'}</Button>}>
        <dl className="space-y-1.5 text-sm">
          <Row k="Argent de départ" v={fmt(dayRow?.float ?? 0, main)} />
          <Row k="Ventes en espèces" v={`+ ${fmt(sum.cashIn, main)}`} />
          <Row k="Achats en espèces" v={`− ${fmt(sum.cashOut, main)}`} />
          <Row k="Tu devrais avoir" v={fmt(sum.expected, main)} bold />
          {dayRow?.counted != null && <Row k="Tu as compté" v={fmt(dayRow.counted, main)} bold />}
          {sum.momo > 0 && <Row k="Reçu par Mobile Money (à part)" v={fmt(sum.momo, main)} />}
          {sum.credit > 0 && <Row k="Vendu à crédit (à récupérer)" v={fmt(sum.credit, main)} />}
        </dl>
        {sum.gap != null && <Gap gap={sum.gap} cur={main} toCheck={sum.toCheck} wrong={sum.wrongChange} />}
      </Card>

      <Card title="Ventes et achats" pad={false} action={<><Button size="sm" icon={<Plus size={14} />} onClick={() => void byHand('sale')}>Vente</Button><Button size="sm" icon={<Plus size={14} />} onClick={() => void byHand('purchase')}>Achat</Button></>}>
        {list.length === 0 ? <Empty icon={<ShoppingBag size={32} />} title="Rien de noté ce jour" text={`Démarre le mode Commerce et dis « ${ASSISTANT_NAME} », ou ajoute une vente à la main.`} /> : (
          <ul className="divide-y divide-slate-100 p-2 dark:divide-slate-800">
            {list.map((l) => {
              const issues = lineIssues(l);
              return (
                <li key={l.id}><button onClick={() => { if (curRef.current?.id === l.id) enqueue(async () => { await finish(false); setEdit(l); }); else setEdit(l); }} className="flex w-full items-start gap-3 rounded-2xl px-3 py-3 text-left hover:bg-slate-50 dark:hover:bg-white/5">
                  <span className={cx('flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-xs font-bold', l.kind === 'sale' ? 'bg-brand-50 text-brand-700 dark:bg-brand-500/15 dark:text-brand-300' : 'bg-gold-100 text-gold-700 dark:bg-gold-500/15 dark:text-gold-300')}>{l.n}</span>
                  <span className="min-w-0 flex-1"><span className="block text-sm font-bold">{l.who} <span className="font-normal text-slate-500">· {timeOf(l.at)}</span></span>
                    <span className="block text-sm text-slate-600 dark:text-slate-300">{l.items.map(itemText).join(', ') || 'Sans détail'}</span>
                    {(issues.length > 0 || l.pay !== 'cash' || l.kind === 'purchase') && <span className="mt-1 flex flex-wrap gap-1">{l.kind === 'purchase' && <Badge tone="gold">Achat</Badge>}{l.pay !== 'cash' && <Badge>{PAY.find((p) => p.value === l.pay)!.label}</Badge>}{issues.map((i) => <Badge key={i} tone="amber"><AlertTriangle size={12} />{ISSUE[i]}</Badge>)}</span>}</span>
                  <Money v={l.kind === 'sale' ? lineTotal(l) : -lineTotal(l)} cur={l.currency} className="text-sm font-bold" />
                </button></li>
              );
            })}
          </ul>
        )}
      </Card>
      {sum.top.length > 0 && <Card title="Le plus vendu" className="mt-4"><dl className="space-y-1.5 text-sm">{sum.top.slice(0, 5).map((t) => <Row key={t.name} k={`${t.name} × ${String(t.qty).replace('.', ',')}`} v={fmt(t.amount, main)} />)}</dl></Card>}

      {edit && <LineForm key={edit.id} line={edit} isNew={!(lines ?? []).some((l) => l.id === edit.id)} products={products ?? []} onClose={() => setEdit(null)} />}
      {count && <CountForm key={day} day={day} currency={main} row={dayRow} onClose={() => setCount(false)} />}
      {prods && <Products list={products ?? []} currency={main} onClose={() => setProds(false)} />}
    </div>
  );
}

function Row({ k, v, bold }: { k: string; v: string; bold?: boolean }) {
  return <div className={cx('flex justify-between gap-3', bold && 'text-base font-extrabold')}><dt className={bold ? '' : 'text-slate-600 dark:text-slate-300'}>{k}</dt><dd className="num whitespace-nowrap">{v}</dd></div>;
}

function Gap({ gap, cur, toCheck, wrong }: { gap: number; cur: string; toCheck: number; wrong: number }) {
  if (gap === 0) return <p className="mt-4 flex items-center gap-2 rounded-2xl bg-emerald-50 p-3 text-sm font-semibold text-emerald-800 dark:bg-emerald-500/10 dark:text-emerald-300"><Check size={18} />Ta caisse est juste. Bravo !</p>;
  return (
    <div className={cx('mt-4 rounded-2xl p-3 text-sm', gap < 0 ? 'bg-rose-50 text-rose-900 dark:bg-rose-500/10 dark:text-rose-200' : 'bg-amber-50 text-amber-900 dark:bg-amber-500/10 dark:text-amber-200')}>
      <p className="text-base font-extrabold">{gap < 0 ? `Il manque ${fmt(-gap, cur)}` : `Il y a ${fmt(gap, cur)} de plus`}</p>
      <ul className="mt-1 list-disc space-y-0.5 pl-5">
        {wrong !== 0 && <li>{wrong < 0 ? `Tu as trop rendu de monnaie : ${fmt(-wrong, cur)}.` : `Tu n'as pas assez rendu de monnaie : ${fmt(wrong, cur)}.`} Regarde les lignes « Monnaie à vérifier ».</li>}
        {toCheck > 0 && <li>{toCheck} ligne{toCheck > 1 ? 's sont' : ' est'} à vérifier dans la fiche.</li>}
        <li>{gap < 0 ? 'Vérifie aussi l\'argent sorti de la caisse sans être noté.' : 'Une vente n\'a peut-être pas été notée.'}</li>
      </ul>
    </div>
  );
}

function LineForm({ line, isNew, products, onClose }: { line: ShopLine; isNew: boolean; products: ShopProduct[]; onClose: () => void }) {
  const ui = useUI();
  const [l, setL] = useState(line);
  const [learn, setLearn] = useState(false);
  const set = (p: Partial<ShopLine>) => setL((x) => ({ ...x, ...p }));
  const setItem = (i: number, p: Partial<ShopItem>) => set({ items: l.items.map((x, k) => (k === i ? { ...x, ...p, usual: p.amount !== undefined ? undefined : x.usual } : x)) });
  const clean = { ...l, who: l.who.trim() || defaultWho(l.kind, l.n), items: l.items.filter((i) => i.name.trim()).map((i) => ({ ...i, name: i.name.trim() })) };
  const due = changeDue(clean);
  const fresh = clean.items.filter((i) => i.amount != null && i.qty > 0 && !findProduct(i.name, products));
  async function ok() {
    if (!clean.items.length && clean.said == null) { ui.toast('Écris au moins un article ou un total.', 'err'); return; }
    await save('shopLines', clean, `${l.kind === 'sale' ? 'Vente' : 'Achat'} : ${clean.who}`);
    if (learn) for (const i of fresh) await save('shopProducts', { id: uid(), name: i.name, price: Math.round(i.amount! / i.qty), currency: l.currency }, `Produit : ${i.name}`);
    ui.toast('Enregistré'); onClose();
  }
  async function del() {
    if (!(await ui.confirm({ title: `Supprimer « ${line.who} » ?`, text: 'Cette ligne sera retirée de la fiche.', danger: true, confirmLabel: 'Supprimer' }))) return;
    await remove('shopLines', l.id, `Ligne supprimée : ${line.who}`); onClose();
  }
  return (
    <Modal open onClose={onClose} title={`${l.kind === 'sale' ? 'Vente' : 'Achat'} n° ${l.n}`} footer={<>{!isNew && <Button variant="danger" icon={<Trash2 size={16} />} onClick={() => void del()}>Supprimer</Button>}<Button variant="primary" onClick={() => void ok()}>Enregistrer</Button></>}>
      <div className="space-y-4">
        <Field label={l.kind === 'sale' ? 'Acheteur' : 'Fournisseur'}><Input value={l.who} onChange={(e) => set({ who: e.target.value })} /></Field>
        <div className="space-y-3">
          <div className="text-xs font-medium text-slate-600 dark:text-slate-400">Articles (nombre, nom, prix de la ligne)</div>
          {l.items.map((i, k) => (
            <div key={k} className="space-y-2 rounded-2xl bg-slate-50 p-3 dark:bg-white/5">
              <div className="flex gap-2"><div className="w-16 shrink-0"><Input aria-label="Nombre" inputMode="decimal" value={String(i.qty).replace('.', ',')} onChange={(e) => setItem(k, { qty: Number(e.target.value.replace(',', '.')) || 0 })} /></div><Input aria-label="Article" placeholder="Article" value={i.name} onChange={(e) => setItem(k, { name: e.target.value })} /></div>
              <div className="flex items-start gap-2"><div className="flex-1"><MoneyInput value={i.amount} currency={l.currency} fixedCurrency placeholder="Prix" onChange={(v) => setItem(k, { amount: v })} /></div><button type="button" onClick={() => set({ items: l.items.filter((_, x) => x !== k) })} className="h-11 px-3 text-sm font-semibold text-rose-600">Retirer</button></div>
              {i.usual && <p className="text-xs text-slate-500">Prix habituel, non dit pendant la vente.</p>}
            </div>
          ))}
          <Button size="sm" variant="soft" icon={<Plus size={14} />} onClick={() => set({ items: [...l.items, { name: '', qty: 1, amount: null }] })}>Ajouter un article</Button>
        </div>
        <Field label="Total annoncé (si différent)"><MoneyInput value={l.said} currency={l.currency} fixedCurrency placeholder={String(lineTotal({ ...clean, said: null }))} onChange={(v) => set({ said: v })} /></Field>
        <Field label="Payé par"><Select value={l.pay} options={PAY} onChange={(e) => set({ pay: e.target.value as ShopPay })} /></Field>
        {l.pay === 'cash' && <div className="grid grid-cols-2 gap-3"><Field label="Billet donné"><MoneyInput value={l.given} currency={l.currency} fixedCurrency onChange={(v) => set({ given: v })} /></Field><Field label="Monnaie rendue" hint={due != null ? `À rendre : ${fmt(due, l.currency)}` : undefined}><MoneyInput value={l.back} currency={l.currency} fixedCurrency onChange={(v) => set({ back: v })} /></Field></div>}
        {l.kind === 'sale' && fresh.length > 0 && <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={learn} onChange={(e) => setLearn(e.target.checked)} className="h-5 w-5 accent-brand-600" />Retenir ces prix pour {ASSISTANT_NAME}</label>}
        <div className="flex justify-between text-lg font-extrabold"><span>Total</span><Money v={lineTotal(clean)} cur={l.currency} /></div>
      </div>
    </Modal>
  );
}

function CountForm({ day, currency, row, onClose }: { day: string; currency: string; row?: { float: number; counted: number | null }; onClose: () => void }) {
  const [float, setFloat] = useState<number | null>(row?.float ?? null);
  const [counted, setCounted] = useState<number | null>(row?.counted ?? null);
  async function ok() {
    await save('shopDays', { id: day, currency, float: float ?? 0, counted, countedAt: counted == null ? undefined : nowIso() }, 'Caisse du jour');
    onClose();
  }
  return (
    <Modal open onClose={onClose} title="Compter la caisse" footer={<Button variant="primary" onClick={() => void ok()}>Comparer</Button>}>
      <div className="space-y-4">
        <Field label="Argent de départ ce matin" hint="La monnaie que tu avais avant la première vente."><MoneyInput value={float} currency={currency} fixedCurrency onChange={setFloat} /></Field>
        <Field label="Argent dans la caisse maintenant" hint="Compte seulement les billets et les pièces."><MoneyInput value={counted} currency={currency} fixedCurrency onChange={setCounted} /></Field>
      </div>
    </Modal>
  );
}

function Products({ list, currency, onClose }: { list: ShopProduct[]; currency: string; onClose: () => void }) {
  const ui = useUI();
  const [name, setName] = useState(''); const [price, setPrice] = useState<number | null>(null);
  async function add() {
    if (!name.trim()) return;
    const same = findProduct(name, list);
    await save('shopProducts', { ...(same ?? { id: uid() }), name: same?.name ?? name.trim(), price, currency }, `Produit : ${name.trim()}`);
    ui.toast(same ? `Prix de ${same.name} mis à jour` : 'Produit ajouté'); setName(''); setPrice(null);
  }
  return (
    <Modal open onClose={onClose} title="Mes produits">
      <p className="mb-3 text-sm text-slate-600 dark:text-slate-300">{ASSISTANT_NAME} reconnaît mieux les produits de cette liste. Si personne ne dit le prix, il met ton prix habituel.</p>
      <div className="space-y-2 rounded-2xl bg-slate-50 p-3 dark:bg-white/5"><Input placeholder="Produit (ex. Atassi)" value={name} onChange={(e) => setName(e.target.value)} /><MoneyInput value={price} currency={currency} fixedCurrency placeholder="Prix habituel" onChange={setPrice} /><Button variant="primary" className="w-full" disabled={!name.trim()} onClick={() => void add()}>Ajouter</Button></div>
      <ul className="mt-3 divide-y divide-slate-100 dark:divide-slate-800">
        {[...list].sort((a, b) => a.name.localeCompare(b.name)).map((p) => <li key={p.id} className="flex items-center justify-between gap-3 py-2.5 text-sm"><button className="min-w-0 flex-1 text-left font-semibold" onClick={() => { setName(p.name); setPrice(p.price); }}>{p.name}</button><span className="num">{p.price == null ? 'sans prix' : fmt(p.price, p.currency)}</span><button onClick={() => void remove('shopProducts', p.id, `Produit supprimé : ${p.name}`)} className="p-2 text-rose-600" aria-label={`Supprimer ${p.name}`}><Trash2 size={16} /></button></li>)}
      </ul>
    </Modal>
  );
}
