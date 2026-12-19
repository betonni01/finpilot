import { useNavigate } from 'react-router-dom';
import { Wallet } from 'lucide-react';
import { useData } from '../state';

/** Compte tout neuf : aucune opération et aucun solde saisi. On n'affiche alors ni montant négatif ni « Risqué »,
 *  qui inquiètent quelqu'un qui n'a encore rien entré. */
export function useFresh() {
  const { s } = useData();
  return s.txs.length === 0 && s.accounts.every((x) => !x.initialBalance);
}

export function FreshNote({ what }: { what: string }) {
  const nav = useNavigate();
  return (
    <div className="soft rounded-3xl bg-white p-6 text-center dark:bg-panel">
      <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-brand-50 text-brand-700 dark:bg-brand-500/15 dark:text-brand-300"><Wallet size={22} /></span>
      <p className="mt-3 font-bold">{what} apparaîtront ici</p>
      <p className="mt-1 text-sm text-slate-500">Indique d'abord combien tu as sur tes comptes.</p>
      <button onClick={() => nav('/argent?v=comptes')} className="mt-4 h-12 rounded-2xl bg-brand-600 px-5 text-sm font-bold text-white">Indiquer mes soldes</button>
    </div>
  );
}
