import { useCallback, useEffect, useState } from 'react';
import { ArrowDownToLine, Lock, ShoppingBag, ShieldCheck, Wallet } from 'lucide-react';
import { Badge, Button, Field, Input, Modal, MoneyInput, Toggle, cx, useUI } from './ui';
import { ApiError } from '../sync/sync';
import { fmt } from '../engine/money';
import { fmtDate } from '../engine/date';
import { PHONE_HELP, normPhone, prettyPhone } from '../engine/standing';
import { STATUS_LABEL, getPot, savePotRules, simulatePayment, spendAction, spendPot, topupPot, type PotState } from '../sync/pot';
import type { FamilyInfo } from '../sync/family';

const who = (email: string) => email.split('@')[0];

/**
 * Cagnotte de la famille : les parents versent, chacun paie un vendeur avec son numéro Mobile Money.
 * L'enfant n'a pas d'argent sur lui ; le serveur applique le plafond du jour, l'accord d'un parent et le blocage.
 */
export function FamilyPot({ fam }: { fam: FamilyInfo }) {
  const ui = useUI();
  const [st, setSt] = useState<PotState | null>(null);
  const [pay, setPay] = useState<null | 'achat' | 'transfert'>(null);
  const [give, setGive] = useState(false);
  const [rules, setRules] = useState(false);
  const cur = 'XOF';

  const load = useCallback(async () => { try { setSt(await getPot()); } catch { setSt(null); } }, []);
  useEffect(() => { load(); }, [load]);
  // Une demande qui attend un parent ou un envoi en cours : on regarde de nouveau toutes les 15 s.
  useEffect(() => {
    if (!st?.spends.some((s) => s.status === 'awaiting' || s.status === 'sending')) return;
    const t = setInterval(load, 15000);
    return () => clearInterval(t);
  }, [st, load]);

  if (!st) return null;
  if (!st.open) {
    return (
      <div className="soft rounded-3xl bg-white p-5 dark:bg-panel">
        <div className="flex items-center gap-2 text-sm font-bold"><Wallet size={16} />Cagnotte de la famille</div>
        <p className="mt-1 text-sm text-slate-500">Bientôt : les parents versent dans une cagnotte, et les enfants paient le vendeur depuis l'app, sans argent sur eux. Elle ouvrira dès que notre partenaire de paiement aura donné son accord.</p>
      </div>
    );
  }

  const me = fam.me;
  const awaiting = st.spends.filter((s) => s.status === 'awaiting');
  const toAnswer = st.parent ? awaiting : [];
  const mineWaiting = awaiting.filter((s) => s.author === me);
  const history = [
    ...st.spends.filter((s) => s.status !== 'awaiting').map((s) => ({ at: s.created_at, out: true, who: s.author, amount: s.amount, text: `${s.label || (s.kind === 'transfert' ? 'Transfert' : 'Achat')} · ${s.kind === 'transfert' ? 'vers son MoMo' : prettyPhone(s.phone)}`, status: STATUS_LABEL[s.status], bad: ['failed', 'refused', 'cancelled'].includes(s.status), id: `s${s.id}` })),
    ...st.deposits.map((d) => ({ at: d.created_at, out: false, who: d.author, amount: d.amount, text: 'Versement', status: d.status === 'succeeded' ? 'reçu' : d.status === 'failed' ? 'échec' : d.status, bad: d.status !== 'succeeded', id: d.reference })),
  ].sort((a, b) => b.at.localeCompare(a.at)).slice(0, 20);

  const act = async (id: number, action: 'accept' | 'refuse' | 'cancel') => {
    try { await spendAction(id, action); ui.toast(action === 'accept' ? 'Paiement accepté et envoyé.' : action === 'refuse' ? 'Demande refusée.' : 'Demande annulée.'); }
    catch (e) { ui.toast((e as Error).message, 'err'); }
    load();
  };

  return (
    <div className="soft space-y-3 rounded-3xl bg-white p-5 dark:bg-panel">
      <div className="flex items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-500"><Wallet size={14} />Cagnotte de la famille{st.test_mode && <Badge tone="gold">mode test</Badge>}</div>
          <div className="num text-3xl font-extrabold">{fmt(st.balance, cur)}</div>
          <div className="text-xs text-slate-500">{st.test_mode ? 'Pas de vrai argent pour le moment.' : 'L\'argent est gardé chez FedaPay, pas chez FinPilot.'}</div>
        </div>
        {st.parent && <Button size="sm" variant="ghost" icon={<ShieldCheck size={14} />} onClick={() => setRules(true)}>Sécurité</Button>}
      </div>

      {st.me_blocked
        ? <p className="flex items-center gap-2 rounded-xl bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700 dark:bg-rose-500/10 dark:text-rose-300"><Lock size={14} />Un parent a bloqué tes paiements. Demande-lui de te débloquer.</p>
        : st.left_today != null && <p className={cx('rounded-xl px-3 py-2 text-xs font-semibold', st.left_today > 0 ? 'bg-slate-50 text-slate-600 dark:bg-white/5 dark:text-slate-300' : 'bg-rose-50 text-rose-700 dark:bg-rose-500/10 dark:text-rose-300')}>{st.left_today > 0 ? `Aujourd'hui, tu peux encore payer ${fmt(st.left_today, cur)}.` : `Tu as utilisé tes ${fmt(st.limit, cur)} du jour. Ça revient demain.`}</p>}

      <div className="grid grid-cols-2 gap-2">
        <Button variant="primary" className="h-12" icon={<ShoppingBag size={16} />} disabled={!fam.active || st.me_blocked || st.left_today === 0 || st.balance <= 0} onClick={() => setPay('achat')}>Dépenser</Button>
        <Button variant="primary" className="h-12" icon={<ArrowDownToLine size={16} />} disabled={!fam.active || st.me_blocked || st.left_today === 0 || st.balance <= 0} onClick={() => setPay('transfert')}>Transférer</Button>
      </div>
      <Button className="h-11 w-full" disabled={!fam.active} onClick={() => setGive(true)}>Verser dans la cagnotte</Button>

      {mineWaiting.map((s) => (
        <div key={s.id} className="flex items-center justify-between gap-2 rounded-xl bg-amber-50 px-3 py-2 text-xs dark:bg-amber-500/10">
          <span>Ta demande de <b className="num">{fmt(s.amount, cur)}</b> attend l'accord d'un parent.</span>
          <Button size="sm" variant="ghost" onClick={() => act(s.id, 'cancel')}>Annuler</Button>
        </div>
      ))}

      {toAnswer.length > 0 && (
        <div className="rounded-2xl bg-amber-50 p-3 ring-1 ring-amber-200 dark:bg-amber-500/10 dark:ring-amber-500/30">
          <div className="mb-2 text-sm font-bold text-amber-900 dark:text-amber-200">Demandes à accepter ({toAnswer.length})</div>
          <ul className="space-y-2">{toAnswer.map((s) => (
            <li key={s.id} className="rounded-xl bg-white p-3 text-sm dark:bg-panel">
              <div className="flex justify-between gap-2"><span><b>{who(s.author)}</b> {s.kind === 'transfert' ? 'veut retirer en espèces' : 'veut payer'} <span className="block text-xs text-slate-500">{s.label || 'sans libellé'} · <span className="num">{prettyPhone(s.phone)}</span></span></span><b className="num">{fmt(s.amount, cur)}</b></div>
              <div className="mt-2 grid grid-cols-2 gap-2">
                <Button size="sm" variant="ghost" onClick={() => act(s.id, 'refuse')}>Refuser</Button>
                <Button size="sm" variant="primary" onClick={() => act(s.id, 'accept')}>Accepter</Button>
              </div>
            </li>))}</ul>
        </div>
      )}

      {history.length > 0 && (
        <ul className="space-y-1.5 border-t border-slate-100 pt-3 text-sm dark:border-white/5">
          {history.map((h) => (
            <li key={h.id} className="flex items-center gap-2">
              <span className="min-w-0 flex-1"><span className="block truncate">{h.text}</span><span className="text-xs text-slate-500">{who(h.who)} · {fmtDate(h.at.slice(0, 10))} · <span className={h.bad ? 'text-rose-600' : ''}>{h.status}</span></span></span>
              <span className={cx('num font-semibold', h.bad ? 'text-slate-400 line-through' : h.out ? 'text-rose-600' : 'text-brand-700 dark:text-brand-300')}>{h.out ? '−' : '+'}{fmt(h.amount, cur)}</span>
            </li>))}
        </ul>
      )}

      <PayForm mode={pay} myNumber={st.my_number} left={st.left_today} balance={st.balance} approveAbove={st.parent ? 0 : st.approve_above} onClose={() => setPay(null)} onDone={() => { setPay(null); load(); }} />
      <GiveForm open={give} test={st.test_mode} onClose={() => setGive(false)} onDone={() => { setGive(false); load(); }} />
      {st.parent && <RulesForm open={rules} st={st} fam={fam} onClose={() => setRules(false)} onDone={() => { setRules(false); load(); }} />}
    </div>
  );
}

function PayForm({ mode, myNumber, left, balance, approveAbove, onClose, onDone }: { mode: null | 'achat' | 'transfert'; myNumber: string; left: number | null; balance: number; approveAbove: number; onClose: () => void; onDone: () => void }) {
  const open = !!mode;
  const transfer = mode === 'transfert';
  const ui = useUI();
  const [phone, setPhone] = useState('');
  const [amount, setAmount] = useState<number | null>(null);
  const [label, setLabel] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (open) { setPhone(''); setAmount(null); setLabel(''); } }, [open]);
  const cap = Math.min(balance, left ?? Infinity);
  const tooMuch = (amount ?? 0) > cap;
  const send = async () => {
    const p = transfer ? myNumber : normPhone(phone);
    if (!p || !p.startsWith('+229')) { ui.toast(transfer ? 'Ajoute d\'abord ton numéro Mobile Money dans ton compte.' : PHONE_HELP, 'err'); return; }
    if (!amount) return;
    const needsOk = approveAbove > 0 && amount > approveAbove;
    if (!(await ui.confirm({ title: `${needsOk ? 'Demander' : 'Envoyer'} ${fmt(amount, 'XOF')} au ${prettyPhone(p)} ?`, text: needsOk ? 'Ce montant demande l\'accord d\'un parent. L\'argent part dès qu\'il accepte.' : transfer ? 'L\'argent arrive sur ton Mobile Money. Tu pourras le retirer dans un point de retrait.' : 'Vérifie bien le numéro avec le vendeur : l\'argent part tout de suite.' }))) return;
    setBusy(true);
    try {
      const s = await spendPot(mode!, amount, p, label.trim());
      ui.toast(s.status === 'awaiting' ? 'Demande envoyée à tes parents.' : s.status === 'failed' ? (s.error || 'L\'envoi a échoué. L\'argent est resté dans la cagnotte.') : transfer ? 'Argent envoyé sur ton Mobile Money.' : 'Paiement envoyé au vendeur.', s.status === 'failed' ? 'err' : undefined);
      onDone();
    } catch (e) {
      const d = e instanceof ApiError ? e.data : {};
      ui.toast(d.code === 'daily_limit' ? (Number(d.left) > 0 ? `Plafond du jour : il te reste ${fmt(Number(d.left), 'XOF')}.` : 'Tu as atteint ton plafond du jour.') : (e as Error).message, 'err');
    } finally { setBusy(false); }
  };
  return (
    <Modal open={open} onClose={onClose} title={transfer ? 'Transférer vers mon Mobile Money' : 'Dépenser : achat'} footer={<><Button variant="ghost" onClick={onClose}>Annuler</Button><Button variant="primary" disabled={busy || (transfer ? !myNumber : !phone.trim()) || !amount || tooMuch} onClick={send}>Envoyer</Button></>}>
      <div className="space-y-3">
        {transfer
          ? <p className="rounded-xl bg-slate-50 px-3 py-2 text-sm dark:bg-white/5">{myNumber ? <>L'argent part sur <b className="num">{prettyPhone(myNumber)}</b>, le numéro de ton compte. Tu le retires ensuite en espèces dans un point de retrait.</> : 'Ton compte n\'a pas de numéro Mobile Money du Bénin. Ajoute-le dans ton compte pour pouvoir transférer.'}</p>
          : <Field label="Numéro Mobile Money du vendeur" hint="Le vendeur ne prend pas l'argent numérique ? Utilise plutôt « Transférer », puis retire en espèces. Les numéros Celtiis ne peuvent pas encore recevoir.">
              <Input inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="01 97 00 00 00" autoFocus />
            </Field>}
        <Field label="Montant"><MoneyInput value={amount} onChange={setAmount} currency="XOF" /></Field>
        <Field label="Pour quoi ?"><Input value={label} onChange={(e) => setLabel(e.target.value)} placeholder={transfer ? 'ex. Taxi-moto' : 'ex. Petit déjeuner'} /></Field>
        <p className={cx('rounded-xl px-3 py-2 text-xs font-semibold', tooMuch ? 'bg-rose-50 text-rose-700 dark:bg-rose-500/10 dark:text-rose-300' : 'bg-slate-50 text-slate-600 dark:bg-white/5 dark:text-slate-300')}>
          {tooMuch ? `C'est trop : tu peux payer ${fmt(cap, 'XOF')} au plus.` : `Tu peux payer jusqu'à ${fmt(cap, 'XOF')}.`}{approveAbove > 0 ? ` Au-delà de ${fmt(approveAbove, 'XOF')}, un parent doit accepter.` : ''}
        </p>
      </div>
    </Modal>
  );
}

function GiveForm({ open, test, onClose, onDone }: { open: boolean; test: boolean; onClose: () => void; onDone: () => void }) {
  const ui = useUI();
  const [amount, setAmount] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (open) setAmount(null); }, [open]);
  const go = async () => {
    if (!amount) return;
    setBusy(true);
    try {
      const r = await topupPot(amount);
      if (r.redirect_url) { location.href = r.redirect_url; return; }
      await simulatePayment(r.payment.reference);
      ui.toast('Versement test ajouté à la cagnotte.');
      onDone();
    } catch (e) { ui.toast((e as Error).message, 'err'); } finally { setBusy(false); }
  };
  return (
    <Modal open={open} onClose={onClose} title="Verser dans la cagnotte" footer={<><Button variant="ghost" onClick={onClose}>Annuler</Button><Button variant="primary" disabled={busy || !amount || amount < 100} onClick={go}>Continuer</Button></>}>
      <div className="space-y-3">
        <Field label="Montant"><MoneyInput value={amount} onChange={setAmount} currency="XOF" /></Field>
        <p className="text-xs text-slate-500">{test ? 'Mode test : aucun vrai argent n\'est prélevé.' : 'Tu vas sur la page sécurisée de FedaPay pour payer par MTN, Moov, Celtiis ou carte. L\'argent reste chez FedaPay.'}</p>
      </div>
    </Modal>
  );
}

function RulesForm({ open, st, fam, onClose, onDone }: { open: boolean; st: PotState; fam: FamilyInfo; onClose: () => void; onDone: () => void }) {
  const ui = useUI();
  const [above, setAbove] = useState<number | null>(null);
  const [blocked, setBlocked] = useState<string[]>([]);
  const [managers, setManagers] = useState<string[]>([]);
  useEffect(() => { if (open) { setAbove(st.approve_above || null); setBlocked(st.blocked); setManagers(st.managers); } }, [open, st]);
  const others = fam.members.filter((m) => !m.owner && m.status === 'active');
  const flip = (list: string[], v: string, on: boolean) => on ? [...new Set([...list, v])] : list.filter((x) => x !== v);
  const save = async () => {
    try {
      await savePotRules({ approve_above: Math.round(above ?? 0), blocked, ...(fam.owner ? { managers } : {}) });
      ui.toast('Sécurité de la cagnotte enregistrée.');
      onDone();
    } catch (e) { ui.toast((e as Error).message, 'err'); }
  };
  return (
    <Modal open={open} onClose={onClose} title="Sécurité de la cagnotte" footer={<><Button variant="ghost" onClick={onClose}>Annuler</Button><Button variant="primary" onClick={save}>Enregistrer</Button></>}>
      <div className="space-y-4">
        <Field label="Accord d'un parent au-delà de" hint="Au-dessus de ce montant, le paiement attend que toi ou un autre parent acceptiez. Laisse vide pour ne jamais demander."><MoneyInput value={above} onChange={setAbove} currency="XOF" placeholder="Jamais" /></Field>
        <div className="space-y-2">
          <div className="text-sm font-semibold">Bloquer un membre</div>
          <p className="text-xs text-slate-500">Téléphone perdu ou volé ? Bloque la personne : plus aucun paiement ne part de son compte jusqu'à ce que tu la débloques. Le plafond par jour se règle dans « Réglages ».</p>
          {others.filter((m) => fam.owner || !st.managers.includes(m.email)).map((m) => (
            <Toggle key={m.email} checked={blocked.includes(m.email)} onChange={(v) => setBlocked((b) => flip(b, m.email, v))} label={`${who(m.email)}${managers.includes(m.email) ? ' (parent)' : ''}`} />
          ))}
          {!others.length && <p className="text-xs text-slate-500">Invite d'abord des membres.</p>}
        </div>
        {fam.owner && others.length > 0 && (
          <div className="space-y-2">
            <div className="text-sm font-semibold">Parents qui gèrent avec toi</div>
            <p className="text-xs text-slate-500">Ils peuvent accepter les demandes et bloquer un enfant.</p>
            {others.map((m) => <Toggle key={m.email} checked={managers.includes(m.email)} onChange={(v) => setManagers((x) => flip(x, m.email, v))} label={who(m.email)} />)}
          </div>
        )}
      </div>
    </Modal>
  );
}
