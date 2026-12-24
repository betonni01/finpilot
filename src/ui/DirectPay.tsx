/** Payer sa formule par Mobile Money direct : envoyer l'argent au numéro de FinPilot, puis donner la référence du SMS. */
import { useState } from 'react';
import { Check, Clock, Copy } from 'lucide-react';
import { Button, Field, Input, useUI } from './ui';
import { copy } from './PayShare';
import { fmt } from '../engine/money';
import { OPERATORS, canDialUssd, prettyPhone, ussdHref } from '../engine/standing';
import { api } from '../sync/sync';

export type DirectAccount = { operator: 'mtn' | 'moov' | 'celtiis'; label: string; phone: string; name: string };
export type DirectTx = { reference: string; status: string; amount: number; currency: string; label: string; direct?: DirectAccount | null };

export function DirectPay({ pay, onSent, onCancel }: { pay: DirectTx; onSent: () => void; onCancel: () => void }) {
  const ui = useUI();
  const [sms, setSms] = useState('');
  const [busy, setBusy] = useState(false);
  const to = pay.direct;
  if (!to) return <div className="py-4 text-center text-sm text-slate-500">Ce numéro ne reçoit plus de paiement. Annule et recommence.<Button className="mt-4 w-full" onClick={onCancel}>Annuler ce paiement</Button></div>;
  const op = OPERATORS[to.operator];
  const local = to.phone.replace(/^\+229/, '');
  const send = async () => {
    setBusy(true);
    try { await api(`/payments/${pay.reference}/sent/`, { method: 'POST', body: JSON.stringify({ sms_ref: sms }) }); onSent(); }
    catch (e) { ui.toast((e as Error).message, 'err'); }
    finally { setBusy(false); }
  };
  return (
    <div className="space-y-3 text-sm">
      <div className="rounded-2xl bg-slate-50 p-4 dark:bg-white/5">
        <div className="font-bold">1. Envoie {fmt(pay.amount, pay.currency)}</div>
        <div className="mt-3 flex items-center gap-3">
          <span className="h-9 w-9 shrink-0 rounded-xl" style={{ background: op.color }} />
          <div className="min-w-0 flex-1"><div className="num text-lg font-extrabold">{prettyPhone(to.phone)}</div><div className="text-xs text-slate-500 dark:text-slate-400">{to.label}, au nom de <b>{to.name}</b></div></div>
        </div>
        <div className="mt-3 grid grid-cols-2 gap-2">
          <Button size="sm" variant="soft" icon={<Copy size={14} />} onClick={() => copy(local, ui, 'Numéro')}>Copier le numéro</Button>
          <Button size="sm" variant="soft" icon={<Copy size={14} />} onClick={() => copy(String(pay.amount), ui, 'Montant')}>Copier le montant</Button>
        </div>
        {op.ussd && (canDialUssd()
          ? <a href={ussdHref(op.ussd)} className="mt-2 flex h-10 items-center justify-center gap-2 rounded-xl bg-white text-xs font-bold ring-1 ring-slate-200 dark:bg-panel dark:ring-white/10">Ouvrir le menu {op.label} <span className="num">{op.ussd}</span></a>
          : <p className="mt-2 text-center text-xs text-slate-500">Menu {op.label} : tape <b className="num">{op.ussd}</b></p>)}
        {to.operator !== 'celtiis' && <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">Tu es chez {to.operator === 'mtn' ? 'Moov Money' : 'MTN MoMo'} ? Tu peux aussi envoyer vers ce numéro : {to.operator === 'mtn' ? <><span className="num">*855*6#</span>, ou</> : <><span className="num">*880#</span> option 8, ou</>} « PI-SPI » dans l'appli.</p>}
        <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">Vérifie que le nom affiché est bien <b>{to.name}</b> avant de valider. Les frais de transfert de ton opérateur sont en plus.</p>
      </div>
      <div className="rounded-2xl bg-slate-50 p-4 dark:bg-white/5">
        <div className="mb-2 font-bold">2. Tape la référence du SMS</div>
        <Field label="Référence du transfert" hint="Elle est dans le SMS de confirmation de ton opérateur."><Input value={sms} onChange={(e) => setSms(e.target.value.slice(0, 40))} placeholder="ex. 1234567890" autoComplete="off" /></Field>
      </div>
      <Button variant="primary" className="h-14 w-full text-base" icon={<Check size={18} />} disabled={busy || sms.trim().length < 6} onClick={send}>J'ai envoyé {fmt(pay.amount, pay.currency)}</Button>
      <p className="text-center text-xs text-slate-500 dark:text-slate-400">Tu peux quitter l'app pour faire le transfert : ce paiement t'attend dans « Ta formule ».</p>
      <Button variant="ghost" className="w-full" onClick={onCancel}>Annuler, je n'ai rien envoyé</Button>
    </div>
  );
}

export function DirectWaiting({ onClose }: { onClose: () => void }) {
  return (
    <div className="py-4 text-center">
      <span className="mx-auto flex h-20 w-20 items-center justify-center rounded-full bg-gold-100 text-gold-700 dark:bg-gold-400/15 dark:text-gold-300"><Clock size={34} /></span>
      <h3 className="mt-5 text-xl font-extrabold">Merci, on vérifie</h3>
      <p className="mx-auto mt-2 max-w-xs text-sm text-slate-500 dark:text-slate-400">Ta formule s'active dès que nous avons vu ton argent arriver. Tu reçois une notification.</p>
      <Button variant="primary" className="mt-6 w-full" onClick={onClose}>D'accord</Button>
    </div>
  );
}
