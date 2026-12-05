import { lazy, Suspense } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useData } from '../state';
import { EmbeddedCtx, cx } from '../ui/ui';
import { fmt } from '../engine/money';
import { PlanGate } from '../ui/PlanGate';

const Accounts = lazy(() => import('./Accounts'));
const Savings = lazy(() => import('./Savings'));
const Cotisations = lazy(() => import('./Cotisations'));
const Debts = lazy(() => import('./Debts'));

const SEGS = [
  { k: 'comptes', label: 'Comptes', el: <Accounts /> },
  { k: 'epargne', label: 'Épargne', el: <Savings /> },
  { k: 'tontines', label: 'Tontines', el: <Cotisations /> },
  { k: 'dettes', label: 'Dettes', el: <PlanGate feature="debts"><Debts /></PlanGate> },
] as const;

/** « Mon argent » : comptes, épargne, tontines et dettes réunis sous un seul onglet. */
export default function MyMoney() {
  const { L, main } = useData();
  const [q, setQ] = useSearchParams();
  const seg = SEGS.find((x) => x.k === q.get('v')) ?? SEGS[0];
  return (
    <div>
      <div className="mb-4 flex flex-wrap items-end justify-between gap-2">
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight sm:text-3xl">Mon argent</h1>
          <p className="mt-0.5 text-sm text-slate-500 dark:text-slate-400">Patrimoine net : <b className="num text-slate-800 dark:text-slate-100">{fmt(L.netWorth(), main)}</b></p>
        </div>
      </div>
      <div className="sticky top-[64px] z-20 -mx-4 bg-canvas/85 px-4 pb-3 pt-1 backdrop-blur-xl lg:top-0 dark:bg-night/85">
        <div className="grid max-w-xl grid-cols-4 gap-1 rounded-2xl bg-slate-200/60 p-1 dark:bg-white/5" role="tablist">
          {SEGS.map((x) => (
            <button key={x.k} role="tab" aria-selected={seg.k === x.k} onClick={() => setQ({ v: x.k }, { replace: true })}
              className={cx('rounded-xl py-2 text-[13px] font-bold transition sm:text-sm', seg.k === x.k ? 'bg-white text-slate-900 shadow-sm dark:bg-panel dark:text-white' : 'text-slate-500 dark:text-slate-400')}>{x.label}</button>
          ))}
        </div>
      </div>
      <Suspense fallback={<div className="py-16 text-center text-sm text-slate-400">Chargement…</div>}>
        <EmbeddedCtx.Provider value={true}><div key={seg.k} className="anim-fade">{seg.el}</div></EmbeddedCtx.Provider>
      </Suspense>
    </div>
  );
}
