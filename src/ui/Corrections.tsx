import type { Debt } from '../engine/types';

/** Historique des corrections d'une dette : date, ce qui a changé, motif. */
export function Corrections({ list }: { list: NonNullable<Debt['corrections']> }) {
  return (
    <div>
      <div className="mb-1 text-xs font-semibold text-slate-500 dark:text-slate-400">Corrections ({list.length})</div>
      <ul className="space-y-1.5 text-sm">
        {[...list].reverse().map((c, i) => (
          <li key={i} className="rounded-lg bg-slate-50 px-3 py-2 dark:bg-slate-800/50">
            <div><b>{c.what}</b> : {c.before} → {c.after}</div>
            <div className="text-xs text-slate-500 dark:text-slate-400">{new Date(c.at).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' })} · Motif : {c.reason}</div>
          </li>
        ))}
      </ul>
    </div>
  );
}
