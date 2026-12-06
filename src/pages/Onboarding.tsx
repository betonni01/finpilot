import { useState } from 'react';
import { Plus, Trash2, Sparkles, Upload } from 'lucide-react';
import { Button, Card, Field, Input, MoneyInput, Select, currencyOptions, useUI } from '../ui/ui';
import { useData } from '../state';
import { save, updateSettings, readBackup, restoreBackup, changeMainCurrency } from '../db/repo';
import { nowIso, uid } from '../db/db';
import { loadDemo } from '../db/demo';
import { addMonths, startOfMonth, today } from '../engine/date';
import type { AccountType } from '../engine/types';
import { ConnectForm } from './SyncSettings';
import { Cloud, UserPlus, LogIn, HardDrive, ChevronRight } from 'lucide-react';
import logoFull from '../assets/logo-full.webp';
import logoMark from '../assets/logo-mark.webp';
import { activeProfile, updateProfile } from '../db/profiles';

interface AccDraft { name: string; type: AccountType; currency: string; balance: number | null }

export default function Onboarding() {
  const { s } = useData();
  const ui = useUI();
  const [step, setStep] = useState(-1);
  const [joinMode, setJoinMode] = useState(false);
  const [name, setName] = useState(s.settings.userName || (activeProfile().name !== 'Mon profil' ? activeProfile().name : ''));
  const [cur, setCur] = useState('XOF');
  const [thr, setThr] = useState<number | null>(15000);
  const [accs, setAccs] = useState<AccDraft[]>([{ name: 'Mobile Money', type: 'mobile', currency: 'XOF', balance: null }, { name: 'Espèces', type: 'especes', currency: 'XOF', balance: null }]);
  const [income, setIncome] = useState<{ amount: number | null; day: number; label: string }>({ amount: null, day: 28, label: 'Revenu' });
  const [rent, setRent] = useState<{ amount: number | null; day: number }>({ amount: null, day: 5 });
  const [busy, setBusy] = useState(false);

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
  async function demo() { setBusy(true); await loadDemo(); setBusy(false); ui.toast("Données d'exemple chargées"); }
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
      <div className="relative overflow-hidden bg-linear-to-br from-brand-700 via-brand-600 to-emerald-400 px-7 pb-16 pt-12 text-white">
        <span className="pointer-events-none absolute -right-16 -top-20 h-64 w-64 rounded-full bg-white/10" />
        <span className="pointer-events-none absolute -bottom-24 -left-10 h-56 w-56 rounded-full bg-gold-300/25 blur-2xl" />
        <span className="pointer-events-none absolute right-10 top-28 h-16 w-16 rounded-full bg-white/10" />
        <div className="relative flex items-center gap-3">
          <img src={logoMark} alt="" className="h-12 w-12 rounded-2xl bg-white p-1.5 shadow-lg" />
          <span className="text-xl font-extrabold tracking-tight">FinPilot</span>
        </div>
        <h1 className="relative mt-9 text-[2rem] font-extrabold leading-[1.1] tracking-tight">Ton argent,<br />enfin clair.</h1>
        <p className="relative mt-3 text-[15px] text-white/85">Budget, tontines et épargne au même endroit.</p>
      </div>
      <div className="relative -mt-8 flex flex-1 flex-col rounded-t-[2rem] bg-white px-6 pb-8 pt-7 dark:bg-panel">
        <ConnectForm screen join onDone={(r) => { if (r === 'new') setStep(0); else setTimeout(() => setStep(0), 1500); }} />
        <label className="mt-auto flex cursor-pointer items-center justify-center pt-8 gap-1.5 text-xs text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"><Upload size={13} />Restaurer une sauvegarde<input type="file" accept="application/json,.json" className="hidden" onChange={(e) => e.target.files?.[0] && restore(e.target.files[0])} /></label>
      </div>
    </div>
  );

  return (
    <div className="mx-auto flex min-h-full max-w-2xl flex-col justify-center px-4 py-10">
      <div className="mb-8 text-center">
        <img src={logoFull} alt="FinPilot" className="mx-auto h-20 w-auto dark:rounded-3xl dark:bg-white dark:px-5 dark:py-3" />
        <h1 className="sr-only">FinPilot</h1>
        
      </div>
      {step === 0 && (
        <Card>
          <div className="space-y-4">
            <Field label="Ton prénom"><Input value={name} onChange={(e) => setName(e.target.value)} placeholder="ex. Aïcha" autoFocus /></Field>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Devise principale" hint="Les totaux s'affichent dans cette devise."><Select value={cur} onChange={(e) => { const next = e.target.value; setAccs((list) => list.map((a) => a.currency === cur ? { ...a, currency: next } : a)); setCur(next); }} options={currencyOptions} /></Field>
              <Field label="Seuil de sécurité" hint="Montant minimal à toujours garder disponible."><MoneyInput value={thr} onChange={setThr} currency={cur} /></Field>
            </div>
            <div className="flex flex-wrap justify-between gap-2 pt-2">
              <Button variant="ghost" onClick={() => setStep(-1)}>Retour</Button>
              <Button variant="primary" onClick={() => setStep(1)}>Continuer</Button>
            </div>
          </div>
        </Card>
      )}
      {step === 1 && (
        <Card title="Tes comptes" subtitle="Mobile Money, espèces, banque ou épargne. Indique le solde d'aujourd'hui.">
          <div className="space-y-2">
            {accs.map((a, i) => (
              <div key={i} className="grid grid-cols-12 gap-2">
                <Input className="col-span-12 sm:col-span-4" value={a.name} onChange={(e) => setAccs(accs.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} placeholder="Nom" />
                <Select className="col-span-5 sm:col-span-3" value={a.type} onChange={(e) => setAccs(accs.map((x, j) => (j === i ? { ...x, type: e.target.value as AccountType } : x)))} options={[{ value: 'banque', label: 'Banque' }, { value: 'epargne', label: 'Épargne' }, { value: 'especes', label: 'Espèces' }, { value: 'mobile', label: 'Mobile money' }, { value: 'portefeuille', label: 'Portefeuille' }]} />
                <Select className="col-span-3 sm:col-span-2" value={a.currency} onChange={(e) => setAccs(accs.map((x, j) => (j === i ? { ...x, currency: e.target.value } : x)))} options={currencyOptions.map((c) => ({ value: c.value, label: c.value }))} />
                <div className="col-span-3 sm:col-span-2"><MoneyInput value={a.balance} onChange={(v) => setAccs(accs.map((x, j) => (j === i ? { ...x, balance: v } : x)))} currency={a.currency} /></div>
                <button className="col-span-1 flex items-center justify-center text-slate-400 hover:text-rose-500" onClick={() => setAccs(accs.filter((_, j) => j !== i))} aria-label="Retirer"><Trash2 size={16} /></button>
              </div>
            ))}
            <Button size="sm" variant="ghost" icon={<Plus size={14} />} onClick={() => setAccs([...accs, { name: '', type: 'mobile', currency: 'XOF', balance: null }])}>Ajouter un compte</Button>
          </div>
          <div className="mt-5 flex justify-between"><Button variant="ghost" onClick={() => setStep(0)}>Retour</Button><Button variant="primary" onClick={() => setStep(2)}>Continuer</Button></div>
        </Card>
      )}
      {step === 2 && (
        <Card title="Un revenu et un loyer, si tu en as" subtitle="Tu peux laisser vide. Le reste s'ajoute ensuite dans Engagements.">
          <div className="space-y-4">
            <div className="grid grid-cols-3 gap-2">
              <Field label="Revenu" className="col-span-3 sm:col-span-1"><Input value={income.label} onChange={(e) => setIncome({ ...income, label: e.target.value })} /></Field>
              <Field label="Montant mensuel" className="col-span-2 sm:col-span-1"><MoneyInput value={income.amount} onChange={(v) => setIncome({ ...income, amount: v })} currency={accs[0]?.currency ?? cur} /></Field>
              <Field label="Jour de versement"><Input type="number" min={1} max={31} value={income.day} onChange={(e) => setIncome({ ...income, day: Number(e.target.value) })} /></Field>
            </div>
            <div className="grid grid-cols-3 gap-2">
              <div className="col-span-3 flex items-end pb-2 text-sm font-medium sm:col-span-1">Loyer</div>
              <Field label="Montant mensuel" className="col-span-2 sm:col-span-1"><MoneyInput value={rent.amount} onChange={(v) => setRent({ ...rent, amount: v })} currency={accs[0]?.currency ?? cur} /></Field>
              <Field label="Jour de paiement"><Input type="number" min={1} max={31} value={rent.day} onChange={(e) => setRent({ ...rent, day: Number(e.target.value) })} /></Field>
            </div>
          </div>
          <div className="mt-5 flex justify-between"><Button variant="ghost" onClick={() => setStep(1)}>Retour</Button><Button variant="primary" onClick={finish} disabled={busy}>Commencer</Button></div>
        </Card>
      )}
    </div>
  );
}
