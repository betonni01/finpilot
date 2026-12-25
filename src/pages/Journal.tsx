import { useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/db';
import { Badge, Card, Input, Modal, PageHeader, Select, Button } from '../ui/ui';
import { useData } from '../state';
import { auditRows, type AuditCtx } from '../engine/auditView';
import type { AuditEntry } from '../engine/types';

const ENT: Record<string, string> = { accounts: 'Compte', txs: 'Opération', rules: 'Paiement régulier', occurrences: 'Échéance payée', debts: 'Dette', goals: 'Objectif', goalMoves: 'Épargne', cotisations: 'Cotisation', cotisPayments: 'Versement', cotisExpenses: 'Caisse', projects: 'Projet', categories: 'Catégorie', budgets: 'Budget', wishes: 'Envie', docs: 'Document', scenarios: 'Simulation', settings: 'Réglages', rates: 'Taux de change', shopLines: 'Vente ou achat', shopDays: 'Caisse du jour', shopProducts: 'Produit', shopCredits: 'Crédit client', trips: 'Course ou frais', meetings: 'Réunion de tontine', orders: 'Commande', errands: 'Marché', parties: 'Événement', partyMoves: 'Don ou dépense', system: 'Application' };

export default function Journal() {
  const [ent, setEnt] = useState('');
  const [q, setQ] = useState('');
  const [limit, setLimit] = useState(200);
  const [detail, setDetail] = useState<AuditEntry | null>(null);
  const { s, main } = useData();
  const ctx = useMemo<AuditCtx>(() => {
    const t = s as unknown as Record<string, { id: string; name?: string; label?: string; person?: string }[]>;
    return {
      name: (table, id) => { const x = t[table]?.find((r) => r.id === id); return x ? x.name ?? x.label ?? x.person : undefined; },
      accCur: (id) => s.accounts.find((a) => a.id === id)?.currency,
      main,
    };
  }, [s, main]);
  const rowsOf = detail ? auditRows(detail, ctx) : [];
  const rows = useLiveQuery(async () => {
    const all = (await db.audit.toArray()).sort((a, b) => b.at.localeCompare(a.at)).slice(0, 5000);
    return all.filter((r) => (!ent || r.entity === ent) && (!q || r.summary.toLowerCase().includes(q.toLowerCase())));
  }, [ent, q]) ?? [];
  return (
    <div className="space-y-5">
      <PageHeader title="Journal" subtitle="Ce qui a été ajouté, modifié ou supprimé, avec la date et le motif." />
      <Card>
        <div className="grid gap-2 sm:grid-cols-2">
          <Input placeholder="Rechercher dans les motifs…" value={q} onChange={(e) => setQ(e.target.value)} />
          <Select value={ent} onChange={(e) => setEnt(e.target.value)} options={[{ value: '', label: 'Tous les éléments' }, ...Object.entries(ENT).map(([k, v]) => ({ value: k, label: v }))]} />
        </div>
      </Card>
      <Card pad={false}>
        <ul className="divide-y divide-slate-100 dark:divide-slate-800">
          {rows.slice(0, limit).map((r) => (
            <li key={r.id}>
              <button className="flex w-full items-center justify-between gap-3 px-4 py-2.5 text-left hover:bg-slate-50 dark:hover:bg-slate-800/40 sm:px-5" onClick={() => setDetail(r)}>
                <div className="min-w-0"><div className="truncate text-sm">{r.summary || `${ENT[r.entity] ?? r.entity} ${r.action}`}</div><div className="text-xs text-slate-500">{new Date(r.at).toLocaleString('fr-FR')}</div></div>
                <div className="flex shrink-0 gap-1"><Badge>{ENT[r.entity] ?? r.entity}</Badge><Badge tone={r.action === 'create' ? 'green' : r.action === 'delete' ? 'red' : 'blue'}>{r.action === 'create' ? 'création' : r.action === 'delete' ? 'suppression' : 'modification'}</Badge></div>
              </button>
            </li>
          ))}
          {!rows.length && <li className="p-6 text-center text-sm text-slate-500">Aucune entrée.</li>}
        </ul>
        {rows.length > limit && <div className="p-4 text-center"><Button onClick={() => setLimit(limit + 300)}>Afficher plus</Button></div>}
      </Card>
      <Modal open={!!detail} onClose={() => setDetail(null)} title={detail?.summary || (detail ? `${ENT[detail.entity] ?? 'Élément'} : ${detail.action === 'create' ? 'création' : detail.action === 'delete' ? 'suppression' : 'modification'}` : 'Détail')}>
        {detail && <p className="mb-3 text-xs text-slate-500">{new Date(detail.at).toLocaleString('fr-FR')} · {ENT[detail.entity] ?? 'Élément'} · {detail.action === 'create' ? 'création' : detail.action === 'delete' ? 'suppression' : 'modification'}</p>}
        {rowsOf.length ? (
          <ul className="divide-y divide-slate-100 rounded-2xl bg-slate-50 px-3 text-sm dark:divide-white/5 dark:bg-white/5">
            {rowsOf.map((r) => (
              <li key={r.label} className="py-2.5">
                <div className="text-xs font-semibold text-slate-500">{r.label}</div>
                {detail?.action === 'update'
                  ? <div className="mt-0.5 flex flex-wrap items-center gap-x-2"><span className="text-slate-500 line-through">{r.before ?? 'vide'}</span><span aria-hidden="true">→</span><b>{r.after ?? 'vide'}</b></div>
                  : <div className="mt-0.5 font-semibold">{r.after ?? r.before}</div>}
              </li>
            ))}
          </ul>
        ) : <p className="text-sm text-slate-500">Pas d'autre détail pour cette activité.</p>}
      </Modal>
    </div>
  );
}
