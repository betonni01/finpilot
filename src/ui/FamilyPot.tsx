import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowDownToLine, Fingerprint, Lock, Plus, ShoppingBag, ShieldCheck, Trash2, Wallet } from 'lucide-react';
import { Badge, Button, Field, Input, Modal, MoneyInput, Toggle, cx, useUI } from './ui';
import { ApiError } from '../sync/sync';
import { fmt } from '../engine/money';
import { fmtDate } from '../engine/date';
import { PHONE_HELP, normPhone, prettyPhone } from '../engine/standing';
import { STATUS_LABEL, getPot, proofFrom, proofFromFingerprint, savePotRules, simulatePayment, spendAction, spendPot, topupPot, type PotState } from '../sync/pot';
import { who, type FamilyInfo } from '../sync/family';
import { PERIOD_WORDS } from '../engine/familyPot';
import { forgetSync, hasBiometric, rememberMore } from '../security/biometric';


/**
 * Cagnotte de la famille : les parents versent, chacun paie un vendeur avec son numéro Mobile Money.
 * L'enfant n'a pas d'argent sur lui ; le serveur applique le plafond (jour, semaine ou mois), l'accord d'un parent et le blocage.
 */
export function FamilyPot({ fam, onSettings, onFcfa, onState }: { fam: FamilyInfo; onSettings?: () => void; onFcfa?: () => void; onState?: (s: PotState | null) => void }) {
  const [showAll, setShowAll] = useState(false);
  const ui = useUI();
  const [st, setSt] = useState<PotState | null>(null);
  const [pay, setPay] = useState<null | 'achat' | 'transfert'>(null);
  const [give, setGive] = useState(false);
  const [rules, setRules] = useState(false);
  const cur = 'XOF';
  const proof = useProof();

  const load = useCallback(async () => {
    let s: PotState | null = null;
    try { s = await getPot(); } catch { /* pas de cagnotte */ }
    setSt(s);
    onState?.(s);
  }, [onState]);
  // la devise ou les règles de la famille changent : la cagnotte se met à jour
  useEffect(() => { load(); }, [load, fam.id, fam.currency, fam.limits, fam.limit_periods, fam.suspended?.at]);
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

  if (!st.currency_ok) {
    return (
      <div className="soft space-y-2 rounded-3xl bg-white p-5 dark:bg-panel">
        <div className="flex items-center gap-2 text-sm font-bold"><Wallet size={16} />Cagnotte de la famille</div>
        <p className="text-sm text-slate-500">{onFcfa || onSettings ? 'Elle marche en FCFA.' : `Elle marche en FCFA : demande à ${who(fam.owner_email)} de passer la famille en FCFA.`}</p>
        {onFcfa ? <Button size="sm" variant="primary" onClick={onFcfa}>Passer en FCFA</Button> : onSettings && <Button size="sm" onClick={onSettings}>Choisir la devise</Button>}
      </div>
    );
  }
  const me = fam.me;
  const awaiting = st.spends.filter((s) => s.status === 'awaiting');
  const toAnswer = st.parent ? awaiting : [];
  const mineWaiting = awaiting.filter((s) => s.author === me);
  const history = [
    ...st.spends.filter((s) => s.status !== 'awaiting').map((s) => ({ at: s.created_at, out: true, who: s.author, amount: s.amount, text: s.kind === 'transfert' ? 'Retrait' : (st.vendors.find((v) => v.phone === s.phone)?.name || s.label || 'Achat'), status: s.status === 'sent' ? '' : STATUS_LABEL[s.status], bad: ['failed', 'refused', 'cancelled'].includes(s.status), id: `s${s.id}` })),
    ...st.deposits.map((d) => ({ at: d.created_at, out: false, who: d.author, amount: d.amount, text: 'Versement', status: d.status === 'succeeded' ? '' : d.status === 'failed' ? 'échec' : d.status, bad: d.status !== 'succeeded', id: d.reference })),
  ].sort((a, b) => b.at.localeCompare(a.at)).slice(0, 20);

  const act = async (id: number, action: 'accept' | 'refuse' | 'cancel') => {
    try {
      if (action === 'accept') { if ((await proof.withProof((p) => spendAction(id, action, p))) === null) return; }
      else await spendAction(id, action);
      ui.toast(action === 'accept' ? 'Paiement accepté et envoyé.' : action === 'refuse' ? 'Demande refusée.' : 'Demande annulée.'); }
    catch (e) { ui.toast((e as Error).message, 'err'); }
    load();
  };

  return (
    <div className="soft space-y-3 rounded-3xl bg-white p-5 dark:bg-panel">
      <div className="flex items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-500"><Wallet size={14} />Cagnotte de la famille{st.test_mode && <Badge tone="gold">mode test</Badge>}</div>
          <div className="num text-3xl font-extrabold">{fmt(st.balance, cur)}</div>
                  </div>
        {st.parent && <Button size="sm" variant="ghost" icon={<ShieldCheck size={14} />} onClick={() => setRules(true)}>Sécurité</Button>}
      </div>

      {st.hold_until && !st.me_blocked && (
        <p className="flex items-start gap-2 rounded-xl bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-900 dark:bg-amber-500/10 dark:text-amber-200"><Lock size={14} className="mt-0.5 shrink-0" />Nouvelle connexion : par sécurité, tes paiements reprennent le {new Date(st.hold_until).toLocaleString('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}.</p>
      )}
      {st.me_blocked
        ? <p className="flex items-center gap-2 rounded-xl bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700 dark:bg-rose-500/10 dark:text-rose-300"><Lock size={14} />Paiements bloqués par un parent.</p>
        : st.left_today != null && <p className={cx('rounded-xl px-3 py-2 text-xs font-semibold', st.left_today > 0 ? 'bg-slate-50 text-slate-600 dark:bg-white/5 dark:text-slate-300' : 'bg-rose-50 text-rose-700 dark:bg-rose-500/10 dark:text-rose-300')}>{st.left_today > 0 ? `Reste ${PERIOD_WORDS[st.limit_period ?? 'day'].of} : ${fmt(st.left_today, cur)}` : `Plafond atteint. Ça revient ${PERIOD_WORDS[st.limit_period ?? 'day'].again}.`}</p>}

      {/* Cagnotte vide : la première chose à faire est d'y mettre de l'argent, le bouton passe en premier. */}
      {st.balance <= 0 && (
        <>
          <p className="text-sm text-slate-500">La cagnotte est vide. Commence par y mettre de l'argent.</p>
          <Button variant="primary" className="h-12 w-full" icon={<Plus size={16} />} disabled={!fam.active || st.suspended} onClick={() => setGive(true)}>Mettre de l'argent</Button>
        </>
      )}
      <div className="grid grid-cols-2 gap-2">
        <Button variant="primary" className="h-12" icon={<ShoppingBag size={16} />} disabled={!fam.active || st.suspended || st.me_blocked || !!st.hold_until || st.left_today === 0 || st.balance <= 0} onClick={() => setPay('achat')}>Dépenser</Button>
        <Button variant="primary" className="h-12" icon={<ArrowDownToLine size={16} />} disabled={!fam.active || st.suspended || st.me_blocked || !!st.hold_until || st.left_today === 0 || st.balance <= 0} onClick={() => setPay('transfert')}>Transférer</Button>
      </div>
      {st.balance > 0 && <Button className="h-11 w-full" icon={<Plus size={16} />} disabled={!fam.active || st.suspended} onClick={() => setGive(true)}>Mettre de l'argent</Button>}

      {mineWaiting.map((s) => (
        <div key={s.id} className="flex items-center justify-between gap-2 rounded-xl bg-amber-50 px-3 py-2 text-xs dark:bg-amber-500/10">
          <span><b className="num">{fmt(s.amount, cur)}</b> : attend un parent</span>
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
          {(showAll ? history : history.slice(0, 3)).map((h) => (
            <li key={h.id} className="flex items-center gap-2">
              <span className="min-w-0 flex-1"><span className="block truncate">{h.text}</span><span className="text-xs text-slate-500">{who(h.who)} · {fmtDate(h.at.slice(0, 10))}{h.status && <> · <span className={h.bad ? 'text-rose-600' : ''}>{h.status}</span></>}</span></span>
              <span className={cx('num font-semibold', h.bad ? 'text-slate-400 line-through' : h.out ? 'text-rose-600' : 'text-brand-700 dark:text-brand-300')}>{h.out ? '−' : '+'}{fmt(h.amount, cur)}</span>
            </li>))}
          {history.length > 3 && <li><button className="text-xs font-semibold text-brand-700 dark:text-brand-300" onClick={() => setShowAll((v) => !v)}>{showAll ? 'Voir moins' : `Tout voir (${history.length})`}</button></li>}
        </ul>
      )}

      {proof.modal}
      <PayForm parent={st.parent} withProof={proof.withProof} vendors={st.vendors} mode={pay} myNumber={st.my_number} left={st.left_today} balance={st.balance} approveAbove={st.parent ? 0 : st.approve_above} onClose={() => setPay(null)} onDone={() => { setPay(null); load(); }} />
      <GiveForm open={give} test={st.test_mode} onClose={() => setGive(false)} onDone={() => { setGive(false); load(); }} />
      {st.parent && <RulesForm open={rules} st={st} fam={fam} onClose={() => setRules(false)} onDone={() => { setRules(false); load(); }} />}
    </div>
  );
}

function PayForm({ parent, withProof, vendors, mode, myNumber, left, balance, approveAbove, onClose, onDone }: { parent: boolean; withProof: <T>(run: (proof: string) => Promise<T>) => Promise<T | null>; vendors: { phone: string; name: string }[]; mode: null | 'achat' | 'transfert'; myNumber: string; left: number | null; balance: number; approveAbove: number; onClose: () => void; onDone: () => void }) {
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
    if (!p || !p.startsWith('+229')) { ui.toast(transfer ? (parent ? 'Enregistre d\'abord ton numéro Mobile Money dans « Sécurité ».' : 'Demande à un parent d\'enregistrer ton numéro Mobile Money.') : PHONE_HELP, 'err'); return; }
    if (!amount) return;
    const needsOk = approveAbove > 0 && amount > approveAbove;
    if (!(await ui.confirm({ title: `${needsOk ? 'Demander' : 'Envoyer'} ${fmt(amount, 'XOF')} au ${prettyPhone(p)} ?`, text: needsOk ? 'Ce montant demande l\'accord d\'un parent. L\'argent part dès qu\'il accepte.' : transfer ? 'L\'argent arrive sur ton Mobile Money. Tu pourras le retirer dans un point de retrait.' : 'L\'argent part tout de suite.' }))) return;
    setBusy(true);
    try {
      const s = await withProof((pr) => spendPot(mode!, amount, p, label.trim(), pr));
      if (!s) return;
      ui.toast(s.status === 'awaiting' ? (parent ? 'Demande envoyée à l\'autre parent.' : 'Demande envoyée à tes parents.') : s.status === 'failed' ? (s.error || 'L\'envoi a échoué. L\'argent est resté dans la cagnotte.') : transfer ? 'Argent envoyé sur ton Mobile Money.' : 'Paiement envoyé au vendeur.', s.status === 'failed' ? 'err' : undefined);
      onDone();
    } catch (e) {
      const d = e instanceof ApiError ? e.data : {};
      ui.toast(d.code === 'daily_limit' && Number(d.left) > 0 ? `${String(d.detail ?? 'Plafond atteint.')} Il te reste ${fmt(Number(d.left), 'XOF')}.` : (e as Error).message, 'err');
    } finally { setBusy(false); }
  };
  return (
    <Modal open={open} onClose={onClose} title={transfer ? 'Transférer vers mon Mobile Money' : 'Dépenser : achat'} footer={<><Button variant="ghost" onClick={onClose}>Annuler</Button><Button variant="primary" disabled={busy || (transfer ? !myNumber : !phone.trim()) || !amount || tooMuch} onClick={send}>Envoyer</Button></>}>
      <div className="space-y-3">
        {transfer
          ? <p className="rounded-xl bg-slate-50 px-3 py-2 text-sm dark:bg-white/5">{myNumber ? <>L'argent part sur <b className="num">{prettyPhone(myNumber)}</b>{parent ? ', ton numéro enregistré dans « Sécurité »' : ', ton numéro enregistré par tes parents'}. Tu le retires ensuite en espèces dans un point de retrait.</> : parent ? 'Ton numéro Mobile Money n\'est pas encore enregistré. Ajoute-le dans « Sécurité ».' : 'Aucun numéro Mobile Money n\'est enregistré pour toi. Demande à un parent de l\'ajouter dans « Sécurité ».'}</p>
          : <Field label="Numéro Mobile Money du vendeur" hint="Pas encore Celtiis.">
              <Input inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="01 97 00 00 00" autoFocus />
            </Field>}
        {!transfer && vendors.length > 0 && (
          <div className="flex flex-wrap gap-1.5">{vendors.map((v) => <button key={v.phone} type="button" className="rounded-full bg-slate-100 px-3 py-1 text-xs font-semibold dark:bg-white/10" onClick={() => setPhone(prettyPhone(v.phone).replace('+229 ', ''))}>{v.name || prettyPhone(v.phone)}</button>)}</div>
        )}
        <Field label="Montant"><MoneyInput value={amount} onChange={setAmount} currency="XOF" fixedCurrency /></Field>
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
    <Modal open={open} onClose={onClose} title="Mettre de l'argent dans la cagnotte" footer={<><Button variant="ghost" onClick={onClose}>Annuler</Button><Button variant="primary" disabled={busy || !amount || amount < 100} onClick={go}>Continuer</Button></>}>
      <div className="space-y-3">
        <Field label="Montant"><MoneyInput value={amount} onChange={setAmount} currency="XOF" fixedCurrency /></Field>
        <p className="text-xs text-slate-500">{test ? 'Mode test : aucun vrai argent n\'est prélevé.' : 'Tu vas sur la page sécurisée de FedaPay pour payer par MTN, Moov, Celtiis ou carte. L\'argent reste chez FedaPay.'}</p>
      </div>
    </Modal>
  );
}

function RulesForm({ open, st, fam, onClose, onDone }: { open: boolean; st: PotState; fam: FamilyInfo; onClose: () => void; onDone: () => void }) {
  const ui = useUI();
  const [above, setAbove] = useState<number | null>(null);
  const [blocked, setBlocked] = useState<string[]>([]);
  const [limitManagers, setLimitManagers] = useState<string[]>([]);
  const [managers, setManagers] = useState<string[]>([]);
  const [wallets, setWallets] = useState<Record<string, string>>({});
  const [vendors, setVendors] = useState<{ phone: string; name: string }[]>([]);
  const [only, setOnly] = useState(false);
  const [vName, setVName] = useState('');
  const [vPhone, setVPhone] = useState('');
  useEffect(() => {
    if (!open) return;
    setAbove(st.approve_above || null); setBlocked(st.blocked); setManagers(st.managers); setLimitManagers(fam.limit_managers ?? []); setOnly(st.vendors_only); setVendors(st.vendors);
    setWallets(Object.fromEntries(Object.entries(st.wallets).map(([k, v]) => [k, prettyPhone(v).replace('+229 ', '')])));
  }, [open, st]);
  const addVendor = () => {
    const p = normPhone(vPhone);
    if (!p || !p.startsWith('+229')) { ui.toast(PHONE_HELP, 'err'); return; }
    setVendors((v) => [...v.filter((x) => x.phone !== p), { phone: p, name: vName.trim() }]); setVName(''); setVPhone('');
  };
  const others = fam.members.filter((m) => !m.owner && m.status === 'active');
  const flip = (list: string[], v: string, on: boolean) => on ? [...new Set([...list, v])] : list.filter((x) => x !== v);
  const save = async () => {
    try {
      const w: Record<string, string> = {};
      for (const [k, v] of Object.entries(wallets)) {
        if (!v.trim()) continue;
        const p = normPhone(v);
        if (!p || !p.startsWith('+229')) { ui.toast(`${who(k)} : ${PHONE_HELP}`, 'err'); return; }
        w[k] = p;
      }
      await savePotRules({ approve_above: Math.round(above ?? 0), blocked, wallets: w, vendors, vendors_only: only, ...(fam.owner ? { managers, limit_managers: limitManagers.filter((m) => managers.includes(m)) } : {}) });
      ui.toast('Sécurité de la cagnotte enregistrée.');
      onDone();
    } catch (e) { ui.toast((e as Error).message, 'err'); }
  };
  return (
    <Modal open={open} onClose={onClose} title="Sécurité de la cagnotte" footer={<><Button variant="ghost" onClick={onClose}>Annuler</Button><Button variant="primary" onClick={save}>Enregistrer</Button></>}>
      <div className="space-y-4">
        <Field label="Accord d'un parent au-delà de" hint="Vide = jamais."><MoneyInput value={above} onChange={setAbove} currency="XOF" fixedCurrency placeholder="Jamais" /></Field>
        <div className="space-y-2">
          <div className="text-sm font-semibold">Bloquer un membre</div>
          <p className="text-xs text-slate-500">Téléphone perdu ou volé ? Plus aucun paiement.</p>
          {others.filter((m) => fam.owner || !st.managers.includes(m.email)).map((m) => (
            <Toggle key={m.email} checked={blocked.includes(m.email)} onChange={(v) => setBlocked((b) => flip(b, m.email, v))} label={`${who(m.email)}${managers.includes(m.email) ? ' (parent)' : ''}`} />
          ))}
          {!others.length && <p className="text-xs text-slate-500">Invite d'abord des membres.</p>}
        </div>
        <div className="space-y-2">
          <div className="text-sm font-semibold">Numéro Mobile Money de chacun</div>
          <p className="text-xs text-slate-500">« Transférer » envoie seulement ici.</p>
          {fam.members.filter((m) => m.status === 'active').map((m) => (
            <div key={m.email} className="grid grid-cols-[1fr_9.5rem] items-center gap-3">
              <span className="truncate text-sm font-medium">{m.owner ? `${who(m.email)} (créateur)` : who(m.email)}</span>
              <Input inputMode="tel" value={wallets[m.email] ?? ''} onChange={(e) => setWallets((x) => ({ ...x, [m.email]: e.target.value }))} placeholder="01 97 00 00 00" />
            </div>
          ))}
        </div>
        <div className="space-y-2">
          <div className="text-sm font-semibold">Vendeurs autorisés</div>
          <Toggle checked={only} onChange={setOnly} label="« Dépenser » seulement chez ces vendeurs" />
          {vendors.map((v) => (
            <div key={v.phone} className="flex items-center justify-between gap-2 text-sm">
              <span className="truncate">{v.name || 'Vendeur'} · <span className="num">{prettyPhone(v.phone)}</span></span>
              <button aria-label={`Retirer ${v.name || v.phone}`} className="p-1 text-slate-500 hover:text-rose-600" onClick={() => setVendors((x) => x.filter((y) => y.phone !== v.phone))}><Trash2 size={14} /></button>
            </div>
          ))}
          <div className="grid grid-cols-[1fr_8.5rem_auto] gap-2">
            <Input value={vName} onChange={(e) => setVName(e.target.value)} placeholder="ex. Maman Bouillie" />
            <Input inputMode="tel" value={vPhone} onChange={(e) => setVPhone(e.target.value)} placeholder="01 97 00 00 00" />
            <Button size="sm" disabled={!vPhone.trim()} onClick={addVendor}>Ajouter</Button>
          </div>
        </div>
        {fam.owner && others.length > 0 && (
          <div className="space-y-2">
            <div className="text-sm font-semibold">Parents qui gèrent avec toi</div>
            <p className="text-xs text-slate-500">Ils acceptent les demandes et bloquent.</p>
            {others.map((m) => (
              <div key={m.email} className="space-y-1">
                <Toggle checked={managers.includes(m.email)} onChange={(v) => setManagers((x) => flip(x, m.email, v))} label={who(m.email)} />
                {managers.includes(m.email) && <div className="pl-6"><Toggle checked={limitManagers.includes(m.email)} onChange={(v) => setLimitManagers((x) => flip(x, m.email, v))} label="règle aussi les plafonds" /></div>}
              </div>
            ))}
          </div>
        )}
      </div>
    </Modal>
  );
}

/** Demande l'empreinte, ou la phrase secrète du compte si l'empreinte n'est pas réglée sur ce téléphone. */
export function useProof() {
  const ui = useUI();
  const [waiting, setWaiting] = useState<null | ((v: string | null) => void)>(null);
  const [phrase, setPhrase] = useState('');
  const [busy, setBusy] = useState(false);
  const [bio, setBio] = useState(false);
  const [keep, setKeep] = useState(true);
  const typed = useRef('');
  const fromBio = useRef(false);
  useEffect(() => { hasBiometric().then(setBio).catch(() => setBio(false)); }, []);
  const ask = useCallback(async (): Promise<string | null> => {
    typed.current = '';
    fromBio.current = false;
    try { const f = await proofFromFingerprint(); if (f) { fromBio.current = true; return f; } } catch { /* empreinte refusée : on demande la phrase */ }
    setPhrase('');
    return new Promise<string | null>((resolve) => setWaiting(() => resolve));
  }, []);
  const done = (v: string | null) => { waiting?.(v); setWaiting(null); };
  const modal = (
    <Modal open={!!waiting} onClose={() => done(null)} title="Confirme que c'est bien toi" footer={<><Button variant="ghost" onClick={() => done(null)}>Annuler</Button><Button variant="primary" disabled={busy || !phrase} onClick={async () => { setBusy(true); try { const pr = await proofFrom(phrase); typed.current = bio && keep ? phrase : ''; done(pr); } catch (e) { ui.toast((e as Error).message, 'err'); } finally { setBusy(false); } }}>Valider</Button></>}>
      <div className="space-y-3">
        <p className="flex items-start gap-2 text-sm text-slate-600 dark:text-slate-300"><Fingerprint size={18} className="mt-0.5 shrink-0" />Tape le mot de passe de ton compte FinPilot (pas le code du coffre). Celui qui a seulement ton téléphone ne pourra pas payer.</p>
        <Field label="Mot de passe du compte"><Input type="password" autoComplete="current-password" value={phrase} onChange={(e) => setPhrase(e.target.value)} autoFocus /></Field>
        {bio && <Toggle checked={keep} onChange={setKeep} label="La prochaine fois, valider avec mon empreinte" />}
      </div>
    </Modal>
  );
  /** Après un paiement accepté par le serveur (mot de passe juste) : l'empreinte pourra le donner la prochaine fois. */
  const confirmed = useCallback(() => { const p = typed.current; typed.current = ''; if (p) rememberMore({ sync: p }).catch(() => {}); }, []);
  /** Mot de passe donné par l'empreinte mais refusé (il a changé depuis) : on l'oublie, la personne le retape une fois. */
  const stale = useCallback(async (e: unknown): Promise<boolean> => {
    if (!(e instanceof ApiError) || e.data.code !== 'proof' || !fromBio.current) return false;
    fromBio.current = false;
    await forgetSync().catch(() => {});
    ui.toast('Ton empreinte gardait un ancien mot de passe. Tape ton mot de passe une fois.', 'info');
    return true;
  }, [ui]);
  /** Donne la preuve à `run` ; si l'empreinte gardait un ancien mot de passe, redemande le mot de passe et réessaie une fois. */
  const withProof = useCallback(async <T,>(run: (proof: string) => Promise<T>): Promise<T | null> => {
    let p = await ask();
    if (!p) return null;
    try { const r = await run(p); confirmed(); return r; }
    catch (e) {
      if (!(await stale(e))) throw e;
      p = await ask();
      if (!p) return null;
      const r = await run(p); confirmed(); return r;
    }
  }, [ask, confirmed, stale]);
  return { ask, modal, confirmed, withProof };
}
