import { useEffect, useMemo, useState } from 'react';
import { Search, Download, Trash2, Paperclip, Plus, ArrowRight, FileSpreadsheet, ChevronLeft, ChevronRight, SlidersHorizontal } from 'lucide-react';
import { useData, useOptions } from '../state';
import { Badge, Button, Card, Empty, Field, Input, Modal, Money, PageHeader, Select, useUI, download, cx } from '../ui/ui';
import { TxForm, KIND_LABEL } from '../ui/forms';
import { deleteTx } from '../db/repo';
import { addDays, addMonths, endOfMonth, fmtDate, monthLabel, startOfMonth } from '../engine/date';
import { fmt, toMajor } from '../engine/money';
import { exportRows } from '../ui/exporters';
import { useGuard } from '../ui/PlanGate';
import { historyFloor, usePlan } from '../plan';
import { Link, useSearchParams } from 'react-router-dom';
import type { Tx } from '../engine/types';

const CHIPS = [{ value: '', label: 'Tout' }, { value: 'expense', label: 'Dépenses' }, { value: 'income', label: 'Revenus' }, { value: 'transfer', label: 'Transferts' }];
const PERIODS = [
  { value: 'month', label: 'Mois par mois' }, { value: 'last', label: 'Mois dernier' }, { value: '30', label: '30 derniers jours' },
  { value: '90', label: '3 derniers mois' }, { value: 'year', label: 'Cette année' }, { value: 'all', label: 'Tout' }, { value: 'custom', label: 'Personnalisée' },
];


export default function Transactions() {
  const { s, L, main } = useData();
  const o = useOptions();
  const ui = useUI();
  const [period, setPeriod] = useState('month');
  const [from, setFrom] = useState(startOfMonth(L.ref));
  const [to, setTo] = useState(endOfMonth(L.ref));
  const [kind, setKind] = useState('');
  const [acc, setAcc] = useState('');
  const [cat, setCat] = useState('');
  const [proj, setProj] = useState('');
  const [q, setQ] = useState('');
  const [min, setMin] = useState('');
  const [edit, setEdit] = useState<Partial<Tx> | null>(null);
  const [limit, setLimit] = useState(200);
  const [offset, setOffset] = useState(0);
  const [sheet, setSheet] = useState(false);
  const plan = usePlan();
  const guard = useGuard();
  // Free : on montre les derniers mois seulement. Les anciennes opérations restent gardées et comptent dans les soldes.
  const { months, floor } = historyFloor(plan, L.ref);

  const range = useMemo(() => {
    const r = L.ref;
    switch (period) {
      case 'month': { const m = addMonths(startOfMonth(r), offset); return [m, endOfMonth(m)]; }
      case 'last': { const p = addDays(startOfMonth(r), -1); return [startOfMonth(p), endOfMonth(p)]; }
      case '30': return [addDays(r, -29), r];
      case '90': return [addDays(r, -89), r];
      case 'year': return [r.slice(0, 4) + '-01-01', r.slice(0, 4) + '-12-31'];
      case 'all': return ['0000-01-01', '9999-12-31'];
      default: return [from, to];
    }
  }, [period, from, to, L.ref, offset]);

  const list = useMemo(() => {
    const qq = q.trim().toLowerCase();
    const mn = Number(min.replace(',', '.'));
    return s.txs.filter((t) => {
      if (t.date < range[0] || t.date > range[1] || t.date < floor) return false;
      if (kind && t.kind !== kind) return false;
      if (acc && t.accountId !== acc && t.toAccountId !== acc) return false;
      if (cat && t.categoryId !== cat) return false;
      if (proj && t.projectId !== proj) return false;
      if (min && Number.isFinite(mn) && toMajor(t.amount, L.accCur(t.accountId)) < mn) return false;
      if (qq && !`${t.label} ${t.payee ?? ''} ${t.notes ?? ''} ${o.cat(t.categoryId)?.name ?? ''}`.toLowerCase().includes(qq)) return false;
      return true;
    }).sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : b.createdAt.localeCompare(a.createdAt)));
  }, [s.txs, range, kind, acc, cat, proj, q, min, o, L, floor]);
  const hidden = useMemo(() => (months ? s.txs.filter((t) => t.date < floor).length : 0), [s.txs, floor, months]);

  const totals = useMemo(() => {
    let inc = 0, exp = 0, neutral = 0;
    for (const t of list) { const c = L.classify(t); const v = L.txMain(t); if (c === 'revenu') inc += v; else if (c === 'depense') exp += v; else neutral += v; }
    return { inc, exp, neutral };
  }, [list, L]);

  const groups = useMemo(() => {
    const g: { date: string; items: Tx[] }[] = [];
    for (const t of list.slice(0, limit)) { const last = g[g.length - 1]; if (last && last.date === t.date) last.items.push(t); else g.push({ date: t.date, items: [t] }); }
    return g;
  }, [list, limit]);

  const rows = () => list.map((t) => ({
    Date: t.date, Type: KIND_LABEL[t.kind], Libellé: t.label, 'Bénéficiaire/Source': t.payee ?? '', Compte: o.accName(t.accountId), 'Vers compte': t.toAccountId ? o.accName(t.toAccountId) : '',
    Catégorie: o.cat(t.categoryId)?.name ?? '', Montant: toMajor(t.amount, L.accCur(t.accountId)) * (t.kind === 'income' || t.kind === 'debt_borrow' || t.kind === 'loan_back' ? 1 : -1), Devise: L.accCur(t.accountId),
    [`Montant (${main})`]: toMajor(L.txMain(t), main), Projet: s.projects.find((p) => p.id === t.projectId)?.name ?? '', Mode: t.method ?? '', Priorité: t.priority ?? '', Commentaire: t.notes ?? '',
  }));

  async function del(t: Tx) {
    if (await ui.confirm({ title: 'Supprimer cette opération ?', text: `${t.label} · ${fmt(t.amount, L.accCur(t.accountId))} du ${fmtDate(t.date)}. Les soldes, dettes et échéances liées seront recalculés. L'opération reste tracée dans le journal.`, danger: true, confirmLabel: 'Supprimer' })) {
      await deleteTx(t); ui.toast('Opération supprimée');
    }
  }

  // Pito : « montre mes dépenses de la semaine dernière », « exporte mes dépenses en PDF ».
  const [params, setParams] = useSearchParams();
  const [file, setFile] = useState('');
  useEffect(() => {
    if (![...params.keys()].length) return;
    const du = params.get('du'), au = params.get('au');
    if (du && au) { setFrom(du); setTo(au); setPeriod(du === '0000-01-01' ? 'all' : 'custom'); }
    setKind(params.get('type') ?? ''); setQ(params.get('q') ?? '');
    if (params.get('fichier')) { setLimit(1e6); setFile(params.get('fichier')!); }
    setParams({}, { replace: true });
  }, [params]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!file) return;
    const t = setTimeout(() => { setFile(''); guard('export', () => (file === 'pdf' ? window.print() : download(exportRows(rows(), file as 'csv'), `finpilot-operations-${range[0]}.${file}`))); }, 700);
    return () => clearTimeout(t);
  }, [file]); // eslint-disable-line react-hooks/exhaustive-deps

  const extra = [period !== 'month', !!acc, !!cat, !!proj, !!min].filter(Boolean).length;
  const reset = () => { setPeriod('month'); setOffset(0); setAcc(''); setCat(''); setProj(''); setMin(''); };
  return (
    <div className="space-y-4">
      <PageHeader title="Opérations" subtitle="Ce qui a vraiment été encaissé, payé ou transféré."
        actions={<>
          <Button size="sm" variant="ghost" icon={<Download size={15} />} onClick={() => guard('export', () => download(exportRows(rows(), 'csv'), `finpilot-transactions-${range[0]}.csv`))}>CSV</Button>
          <Button size="sm" variant="ghost" icon={<FileSpreadsheet size={15} />} onClick={() => guard('export', () => download(exportRows(rows(), 'xlsx'), `finpilot-transactions-${range[0]}.xlsx`))}>Excel</Button>
          <span className="hidden lg:block"><Button size="sm" variant="primary" icon={<Plus size={15} />} onClick={() => setEdit({})}>Nouvelle opération</Button></span>
        </>} />

      {period === 'month' ? (
        <div className="flex items-center justify-between rounded-2xl bg-white p-1.5 soft dark:bg-panel">
          <button aria-label="Mois précédent" onClick={() => setOffset(offset - 1)} className="flex h-10 w-10 items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 dark:hover:bg-white/5"><ChevronLeft size={18} /></button>
          <span className="text-[15px] font-bold capitalize">{monthLabel(range[0].slice(0, 7))}</span>
          <button aria-label="Mois suivant" disabled={offset >= 0} onClick={() => setOffset(Math.min(0, offset + 1))} className="flex h-10 w-10 items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 disabled:opacity-30 dark:hover:bg-white/5"><ChevronRight size={18} /></button>
        </div>
      ) : (
        <button onClick={() => setSheet(true)} className="w-full rounded-2xl bg-white p-3 text-center text-sm font-bold soft dark:bg-panel">{PERIODS.find((x) => x.value === period)?.label}{period === 'custom' ? ` : ${fmtDate(from)} au ${fmtDate(to)}` : ''}</button>
      )}

      <div className="grid grid-cols-3 gap-2 rounded-3xl bg-white p-4 soft dark:bg-panel">
        <div><div className="text-xs font-semibold text-slate-500 dark:text-slate-400">Entrées</div><div className="num text-[15px] font-extrabold text-emerald-600 dark:text-emerald-400">{fmt(totals.inc, main)}</div></div>
        <div><div className="text-xs font-semibold text-slate-500 dark:text-slate-400">Sorties</div><div className="num text-[15px] font-extrabold text-rose-600">{fmt(totals.exp, main)}</div></div>
        <div className="text-right"><div className="text-xs font-semibold text-slate-500 dark:text-slate-400">Solde</div><div className="num text-[15px] font-extrabold">{fmt(totals.inc - totals.exp, main, { sign: true })}</div><div className="text-[11px] text-slate-500">{list.length} opération(s)</div></div>
      </div>

      {hidden > 0 && range[0] < floor && (
        <Link to="/abonnement?formule=essentiel" className="block rounded-2xl bg-gold-50 px-4 py-3 text-sm text-gold-700 dark:bg-gold-400/10 dark:text-gold-300">
          Avec Free, tu vois les {months} derniers mois. {hidden} opération(s) plus ancienne(s) restent gardées et comptent dans tes soldes. <b>Voir tout l'historique avec Essentiel</b>
        </Link>
      )}

      <div className="flex gap-2">
        <div className="relative min-w-0 flex-1"><Search size={16} className="absolute left-3.5 top-3.5 text-slate-500" /><Input className="pl-10" placeholder="Rechercher" value={q} onChange={(e) => setQ(e.target.value)} /></div>
        <button onClick={() => setSheet(true)} className={cx('relative flex h-11 shrink-0 items-center gap-1.5 rounded-xl px-3 text-sm font-bold', extra ? 'bg-brand-600 text-white dark:bg-brand-500 dark:text-slate-950' : 'bg-white text-slate-700 soft dark:bg-panel dark:text-slate-200')}>
          <SlidersHorizontal size={16} />Filtres{extra ? ` (${extra})` : ''}
        </button>
      </div>
      <div className="no-scrollbar -mx-4 flex gap-2 overflow-x-auto px-4">
        {CHIPS.map((c) => <button key={c.value} onClick={() => setKind(c.value)} className={cx('shrink-0 rounded-full px-4 py-2 text-sm font-bold transition', kind === c.value ? 'bg-brand-600 text-white dark:bg-brand-500 dark:text-slate-950' : 'bg-white text-slate-600 soft dark:bg-panel dark:text-slate-300')}>{c.label}</button>)}
      </div>

      <Modal open={sheet} onClose={() => setSheet(false)} title="Filtres" footer={<><Button variant="ghost" onClick={() => { reset(); setSheet(false); }}>Tout effacer</Button><Button variant="primary" onClick={() => setSheet(false)}>Voir {list.length} opération(s)</Button></>}>
        <div className="space-y-3">
          <Field label="Période"><Select value={period} onChange={(e) => { setPeriod(e.target.value); setOffset(0); }} options={PERIODS} /></Field>
          {period === 'custom' && <div className="grid grid-cols-2 gap-3"><Field label="Du"><Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></Field><Field label="Au"><Input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></Field></div>}
          <Field label="Type"><Select value={kind} onChange={(e) => setKind(e.target.value)} options={[{ value: '', label: 'Tous les types' }, ...Object.entries(KIND_LABEL).map(([k, v]) => ({ value: k, label: v }))]} /></Field>
          <Field label="Compte"><Select value={acc} onChange={(e) => setAcc(e.target.value)} options={[{ value: '', label: 'Tous les comptes' }, ...s.accounts.map((a) => ({ value: a.id, label: a.name }))]} /></Field>
          <Field label="Catégorie"><Select value={cat} onChange={(e) => setCat(e.target.value)} options={[{ value: '', label: 'Toutes catégories' }, ...o.catOpts('all')]} /></Field>
          {o.projects.length > 0 && <Field label="Projet"><Select value={proj} onChange={(e) => setProj(e.target.value)} options={[{ value: '', label: 'Tous projets' }, ...o.projects]} /></Field>}
          <Field label="Montant minimum"><Input inputMode="decimal" value={min} onChange={(e) => setMin(e.target.value)} placeholder="ex. 5000" /></Field>
        </div>
      </Modal>
      {!list.length ? (
        <Card><Empty title="Aucune opération" text="Modifie les filtres ou enregistre ta première opération (raccourci : touche N)." action={<Button variant="primary" onClick={() => setEdit({})}>Ajouter</Button>} /></Card>
      ) : (
        <Card pad={false}>
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {groups.map((g) => (
              <div key={g.date}>
                <div className="sticky top-[64px] z-10 bg-white/95 px-4 pb-1.5 pt-3 text-xs font-bold capitalize text-slate-500 backdrop-blur lg:top-0 dark:bg-panel/95 sm:px-5">{fmtDate(g.date, 'day')} {g.date.slice(0, 4)}</div>
                {g.items.map((t) => {
                  const c = o.cat(t.categoryId);
                  const cls = L.classify(t);
                  const sign = t.kind === 'transfer' ? 0 : ['revenu', 'dette', 'recouvrement', 'retour_projet'].includes(cls) || ((cls === 'hors_perimetre' || cls === 'neutre') && t.kind === 'income') ? 1 : -1;
                  return (
                    <div key={t.id} role="button" tabIndex={0} onClick={() => setEdit(t)} onKeyDown={(e) => { if (e.key === 'Enter') setEdit(t); }} className="group flex cursor-pointer items-center gap-3 px-4 py-3 transition hover:bg-slate-50 active:bg-slate-100 sm:px-5 dark:hover:bg-slate-800/40 dark:active:bg-slate-800/60">
                      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl text-base" style={{ background: (c?.color ?? '#94a3b8') + '22' }}>{t.kind === 'transfer' ? '⇄' : c?.icon ?? (sign > 0 ? '↓' : '↑')}</span>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 text-[15px] font-semibold"><span className="truncate">{t.label}</span>{t.docIds?.length ? <Paperclip size={12} className="shrink-0 text-slate-500" /> : null}</div>
                        <div className="mt-0.5 flex min-w-0 items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
                          <span className="truncate">{o.accName(t.accountId)}{t.toAccountId && <> <ArrowRight size={10} className="inline" /> {o.accName(t.toAccountId)}</>}{c && <> · {c.name}</>}</span>
                          {t.kind !== 'income' && t.kind !== 'expense' ? <Badge tone="blue">{KIND_LABEL[t.kind]}</Badge>
                            : cls === 'apport_projet' ? <Badge tone="violet">Apport projet</Badge>
                            : cls === 'hors_perimetre' ? <Badge tone="violet">Projet</Badge>
                            : cls === 'neutre' ? <Badge>Correction du solde</Badge>
                            : t.ruleId ? <Badge>prévue</Badge> : null}
                        </div>
                      </div>
                      <div className="shrink-0 text-right">
                        <Money v={sign === 0 ? t.amount : sign * t.amount} cur={L.accCur(t.accountId)} colored={sign !== 0} className="text-[15px] font-bold" />
                        {t.origCurrency && t.origAmount ? <div className="text-[11px] text-slate-500">{fmt(t.origAmount, t.origCurrency)}</div> : null}
                        {t.toAmount && t.toAccountId && L.accCur(t.toAccountId) !== L.accCur(t.accountId) && <div className="text-[11px] text-slate-500">→ {fmt(t.toAmount, L.accCur(t.toAccountId))}</div>}
                      </div>
                      <div className="hidden gap-0.5 opacity-0 group-hover:opacity-100 lg:flex">
                        <button className="rounded-lg p-1.5 text-slate-500 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-500/10" onClick={(e) => { e.stopPropagation(); del(t); }} aria-label="Supprimer"><Trash2 size={15} /></button>
                      </div>
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
          {list.length > limit && <div className="p-4 text-center"><Button onClick={() => setLimit(limit + 300)}>Afficher plus ({list.length - limit} restantes)</Button></div>}
        </Card>
      )}
      <TxForm open={!!edit} onClose={() => setEdit(null)} initial={edit ?? undefined} onDelete={edit?.id ? () => { const t = edit as Tx; setEdit(null); del(t); } : undefined} />
    </div>
  );
}
