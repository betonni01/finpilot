import { useState, type ReactNode } from 'react';
import { loginIntent, setLoginIntent } from '../security/Vault';
import { Plus, Upload, X, ChevronLeft, Smartphone, Banknote, Landmark, PiggyBank, Wallet, ArrowDownLeft, Home } from 'lucide-react';
import { Input, MoneyInput, Select, currencyOptions, cx, useUI } from '../ui/ui';
import { useData } from '../state';
import { save, updateSettings, readBackup, restoreBackup, changeMainCurrency } from '../db/repo';
import { nowIso, uid } from '../db/db';
import { addMonths, startOfMonth, today } from '../engine/date';
import type { AccountType } from '../engine/types';
import { ConnectForm } from './SyncSettings';
import { ChevronRight } from 'lucide-react';
import logoMark from '../assets/logo-mark.webp';
import { activeProfile, updateProfile } from '../db/profiles';

interface AccDraft { name: string; type: AccountType; currency: string; balance: number | null }

export default function Onboarding() {
  const { s } = useData();
  const ui = useUI();
  const [step, setStep] = useState(-1);
  const [name, setName] = useState(s.settings.userName || (activeProfile().name !== 'Mon profil' ? activeProfile().name : ''));
  const [cur, setCur] = useState('XOF');
  const [thr, setThr] = useState<number | null>(15000);
  const [accs, setAccs] = useState<AccDraft[]>([{ name: 'Mobile Money', type: 'mobile', currency: 'XOF', balance: null }, { name: 'Espèces', type: 'especes', currency: 'XOF', balance: null }]);
  const [income, setIncome] = useState<{ amount: number | null; day: number; label: string }>({ amount: null, day: 28, label: 'Revenu' });
  const [rent, setRent] = useState<{ amount: number | null; day: number }>({ amount: null, day: 5 });
  const [busy, setBusy] = useState(false);
  const [intent, setIntent] = useState(loginIntent);

  async function finish() {
    setBusy(true);
    try {
      if (cur !== s.settings.mainCurrency) await changeMainCurrency(cur).catch(() => updateSettings({ mainCurrency: cur }));
      const at = nowIso();
      const created: string[] = [];
      for (const a of accs.filter((x) => x.name.trim())) {
        const id = uid(); created.push(id);
        await save('accounts', { id, name: a.name.trim(), type: a.type, currency: a.currency, initialBalance: a.balance ?? 0, openedAt: today(), archived: false, liquid: a.type !== 'epargne', projectId: null, createdAt: at, updatedAt: at }, 'Compte créé (démarrage)');
      }
      const main = created[0];
      const dayIn = (d: number) => { const t = today(); const base = t.slice(0, 8) + String(Math.min(d, 28)).padStart(2, '0'); return base >= t ? base : addMonths(base, 1); };
      if (main && income.amount) await save('rules', { id: uid(), label: income.label || 'Revenu', kind: 'income', amount: income.amount, accountId: main, freq: 'monthly', interval: 1, startDate: dayIn(income.day), certainty: 'certaine', essential: false, active: true, categoryId: 'salaire', createdAt: at, updatedAt: at }, 'Revenu récurrent');
      if (main && rent.amount) await save('rules', { id: uid(), label: 'Loyer', kind: 'expense', amount: rent.amount, accountId: main, freq: 'monthly', interval: 1, startDate: dayIn(rent.day), certainty: 'certaine', essential: true, active: true, categoryId: 'loyer', createdAt: at, updatedAt: at }, 'Charge récurrente');
      await updateSettings({ userName: name.trim(), safetyThreshold: thr ?? 0, onboarded: true }, 'Configuration initiale');
      if (name.trim()) updateProfile(activeProfile().id, { name: name.trim() });
      void startOfMonth;
    } finally { setBusy(false); }
  }
  async function restore(f: File) {
    try {
      const text = await f.text();
      let pwd: string | undefined;
      if (JSON.parse(text).encrypted) pwd = prompt('Mot de passe de la sauvegarde') ?? undefined;
      await restoreBackup(await readBackup(text, pwd));
      ui.toast('Sauvegarde restaurée');
    } catch (e) { ui.toast((e as Error).message, 'err'); }
  }

  if (step === -1) return (
    <div className="mx-auto flex min-h-full max-w-md flex-col bg-white dark:bg-panel lg:my-8 lg:min-h-0 lg:overflow-hidden lg:rounded-[2rem] lg:shadow-xl">
      <div className="relative flex flex-col items-center overflow-hidden bg-linear-to-br from-brand-700 via-brand-600 to-emerald-400 px-7 pb-14 pt-[max(2.5rem,env(safe-area-inset-top))] text-center text-white">
        <span className="pointer-events-none absolute -bottom-24 -left-10 h-52 w-52 rounded-full bg-gold-300/25 blur-2xl" />
        <img src={logoMark} alt="" className="relative h-14 w-14 rounded-2xl bg-white p-1.5 shadow-lg" />
        <h1 className="relative mt-5 text-[1.75rem] font-extrabold leading-tight tracking-tight">{intent === 'new' ? 'Crée ton compte' : intent === 'join' ? 'Connecte-toi' : 'Ton argent, enfin clair.'}</h1>
        <p className="relative mt-1 min-h-6 text-[15px] text-white/85">{intent ? 'Étape 2 sur 2 : ton numéro et ton mot de passe' : 'Budget, tontines et épargne au même endroit.'}</p>
      </div>
      <div className="relative -mt-8 flex flex-1 flex-col rounded-t-[2rem] bg-white px-6 pb-[max(2rem,env(safe-area-inset-bottom))] pt-7 dark:bg-panel">
        <ConnectForm screen join={intent !== 'new'} onSwitch={(c) => setIntent(c ? 'new' : 'join')} onDone={(r) => { setLoginIntent(null); if (r === 'new') setStep(0); else setTimeout(() => setStep(0), 1500); }} />
        <label className="mt-auto flex cursor-pointer items-center justify-center pt-8 gap-1.5 text-xs text-slate-500 hover:text-slate-700 dark:hover:text-slate-200"><Upload size={13} />Restaurer une sauvegarde<input type="file" accept="application/json,.json" className="hidden" onChange={(e) => e.target.files?.[0] && restore(e.target.files[0])} /></label>
      </div>
    </div>
  );

  const TYPES = [{ value: 'mobile', label: 'Mobile Money' }, { value: 'especes', label: 'Espèces' }, { value: 'banque', label: 'Banque' }, { value: 'epargne', label: 'Épargne' }, { value: 'portefeuille', label: 'Portefeuille' }];
  const ICON: Record<string, ReactNode> = { mobile: <Smartphone size={18} />, especes: <Banknote size={18} />, banque: <Landmark size={18} />, epargne: <PiggyBank size={18} />, portefeuille: <Wallet size={18} /> };
  const setAcc = (i: number, p: Partial<AccDraft>) => setAccs(accs.map((x, j) => (j === i ? { ...x, ...p } : x)));
  const steps = [
    { title: 'Faisons connaissance', text: 'Trois petites étapes et c\'est prêt.' },
    { title: 'Où est ton argent ?', text: 'Indique ce que tu as aujourd\'hui.' },
    { title: 'Ton revenu et ton loyer', text: 'Facultatif : tu peux passer.' },
  ];
  const label = 'mb-1.5 block text-[13px] font-semibold text-slate-700 dark:text-slate-300';
  const big = 'h-14 rounded-2xl text-base';

  return (
    <div className="mx-auto flex min-h-full max-w-md flex-col bg-white dark:bg-panel lg:my-8 lg:min-h-0 lg:overflow-hidden lg:rounded-[2rem] lg:shadow-xl">
      <div className="relative flex flex-col items-center overflow-hidden bg-linear-to-br from-brand-700 via-brand-600 to-emerald-400 px-7 pb-14 pt-[max(2.5rem,env(safe-area-inset-top))] text-center text-white">
        <span className="pointer-events-none absolute -bottom-24 -left-10 h-52 w-52 rounded-full bg-gold-300/25 blur-2xl" />
        {step > 0 && <button onClick={() => setStep(step - 1)} className="absolute left-4 top-[max(1rem,env(safe-area-inset-top))] flex h-10 w-10 items-center justify-center rounded-full bg-white/15 transition active:scale-95" aria-label="Retour"><ChevronLeft size={22} /></button>}
        <img src={logoMark} alt="" className="relative h-14 w-14 rounded-2xl bg-white p-1.5 shadow-lg" />
        <h1 className="relative mt-5 text-[1.75rem] font-extrabold leading-tight tracking-tight">{steps[step].title}</h1>
        <p className="relative mt-1 min-h-6 text-[15px] text-white/85">{steps[step].text}</p>
        <div className="relative mt-4 flex gap-1.5" aria-label={`Étape ${step + 1} sur 3`}>{[0, 1, 2].map((i) => <span key={i} className={cx('h-1.5 rounded-full transition-all duration-300', i === step ? 'w-6 bg-white' : 'w-1.5 bg-white/45')} />)}</div>
      </div>
      <div key={step} className="anim-fade relative -mt-8 flex flex-1 flex-col rounded-t-[2rem] bg-white px-6 pb-[max(1.5rem,env(safe-area-inset-bottom))] pt-8 dark:bg-panel">
        {step === 0 && (
          <div className="space-y-5">
            <label className="block"><span className={label}>Ton prénom</span><Input className={big} value={name} onChange={(e) => setName(e.target.value)} placeholder="ex. Aïcha" autoFocus /></label>
            <label className="block"><span className={label}>Ta monnaie</span><Select className={big} value={cur} onChange={(e) => { const next = e.target.value; setAccs((list) => list.map((a) => a.currency === cur ? { ...a, currency: next } : a)); setCur(next); }} options={currencyOptions} /></label>
            <div><span className={label}>Toujours garder au moins</span><MoneyInput value={thr} onChange={setThr} currency={cur} /><p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">FinPilot te prévient avant que tu descendes en dessous.</p></div>
          </div>
        )}
        {step === 1 && (
          <div className="space-y-3">
            {accs.map((a, i) => (
              <div key={i} className="rounded-3xl bg-slate-50 p-4 ring-1 ring-slate-900/5 dark:bg-white/5 dark:ring-white/10">
                <div className="flex items-center gap-3">
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-brand-100 text-brand-700 dark:bg-brand-500/15 dark:text-brand-300">{ICON[a.type] ?? <Wallet size={18} />}</span>
                  <input value={a.name} onChange={(e) => setAcc(i, { name: e.target.value })} placeholder="Nom du compte" className="min-w-0 flex-1 bg-transparent text-base font-semibold outline-none placeholder:text-slate-400" />
                  {accs.length > 1 && <button className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-slate-500 transition hover:bg-rose-50 hover:text-rose-600 active:scale-95" onClick={() => setAccs(accs.filter((_, j) => j !== i))} aria-label="Retirer ce compte"><X size={18} /></button>}
                </div>
                <div className="mt-3 grid grid-cols-[1fr_6rem] gap-2">
                  <Select value={a.type} onChange={(e) => setAcc(i, { type: e.target.value as AccountType })} options={TYPES} aria-label="Type de compte" />
                  <Select value={a.currency} onChange={(e) => setAcc(i, { currency: e.target.value })} options={currencyOptions.map((c) => ({ value: c.value, label: c.value }))} aria-label="Monnaie" />
                </div>
                <div className="mt-2"><MoneyInput value={a.balance} onChange={(v) => setAcc(i, { balance: v })} currency={a.currency} placeholder="Solde aujourd'hui" /></div>
              </div>
            ))}
            <button className="flex h-12 w-full items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-slate-200 text-sm font-semibold text-brand-700 transition active:scale-[.99] dark:border-white/10 dark:text-brand-300" onClick={() => setAccs([...accs, { name: '', type: 'mobile', currency: cur, balance: null }])}><Plus size={16} />Ajouter un compte</button>
          </div>
        )}
        {step === 2 && (
          <div className="space-y-3">
            <div className="rounded-3xl bg-slate-50 p-4 ring-1 ring-slate-900/5 dark:bg-white/5 dark:ring-white/10">
              <div className="flex items-center gap-3"><span className="flex h-10 w-10 items-center justify-center rounded-2xl bg-brand-100 text-brand-700 dark:bg-brand-500/15 dark:text-brand-300"><ArrowDownLeft size={18} /></span><input value={income.label} onChange={(e) => setIncome({ ...income, label: e.target.value })} className="min-w-0 flex-1 bg-transparent text-[15px] font-semibold outline-none" aria-label="Nom du revenu" /></div>
              <div className="mt-3 grid grid-cols-[1fr_6.5rem] gap-2">
                <MoneyInput value={income.amount} onChange={(v) => setIncome({ ...income, amount: v })} currency={accs[0]?.currency ?? cur} placeholder="Par mois" />
                <label className="relative block"><span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-xs text-slate-500">le</span><Input type="number" min={1} max={31} className="pl-8" value={income.day} onChange={(e) => setIncome({ ...income, day: Number(e.target.value) })} aria-label="Jour de versement" /></label>
              </div>
            </div>
            <div className="rounded-3xl bg-slate-50 p-4 ring-1 ring-slate-900/5 dark:bg-white/5 dark:ring-white/10">
              <div className="flex items-center gap-3"><span className="flex h-10 w-10 items-center justify-center rounded-2xl bg-gold-100 text-gold-700 dark:bg-gold-400/15 dark:text-gold-300"><Home size={18} /></span><span className="text-[15px] font-semibold">Loyer</span></div>
              <div className="mt-3 grid grid-cols-[1fr_6.5rem] gap-2">
                <MoneyInput value={rent.amount} onChange={(v) => setRent({ ...rent, amount: v })} currency={accs[0]?.currency ?? cur} placeholder="Par mois" />
                <label className="relative block"><span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-xs text-slate-500">le</span><Input type="number" min={1} max={31} className="pl-8" value={rent.day} onChange={(e) => setRent({ ...rent, day: Number(e.target.value) })} aria-label="Jour de paiement" /></label>
              </div>
            </div>
            <p className="px-1 text-xs text-slate-500 dark:text-slate-400">Les autres factures s'ajoutent plus tard dans « Factures et revenus ».</p>
          </div>
        )}
        <div className="mt-auto pt-8">
          <button onClick={() => (step < 2 ? setStep(step + 1) : finish())} disabled={busy} className="flex h-14 w-full items-center justify-center gap-2 rounded-2xl bg-linear-to-r from-brand-600 to-emerald-500 text-base font-bold text-white shadow-lg shadow-brand-700/25 transition active:scale-[.98] disabled:opacity-60">
            {step < 2 ? 'Continuer' : 'Commencer'}<ChevronRight size={18} />
          </button>
        </div>
      </div>
    </div>
  );
}
