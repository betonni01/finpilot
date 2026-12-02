import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Eye, RefreshCw } from 'lucide-react';
import { fmt, sum } from '../engine/money';
import { fmtDate, today } from '../engine/date';
import { periodsOf, type TontineView } from '../engine/tontineShare';
import { fetchShare, forgetFollow } from '../sync/tontine';
import { ApiError } from '../sync/sync';
import { Badge, Button, Card, Money, PageHeader, Stat } from '../ui/ui';
import { DebtSigns, TontineSigns } from './Validation';

type Loaded = Awaited<ReturnType<typeof fetchShare>>;

export default function Suivi() {
  const { id = '', key = '' } = useParams();
  const [board, setBoard] = useState<Loaded | null>(null);
  const [err, setErr] = useState('');
  const [loading, setLoading] = useState(true);

  async function load() {
    setLoading(true); setErr('');
    try { setBoard(await fetchShare(id, key)); }
    catch (e) {
      setBoard(null);
      setErr(e instanceof ApiError && e.status === 401
        ? 'Connecte ton compte dans Paramètres, puis rouvre ce lien.'
        : (e as Error).message);
    } finally { setLoading(false); }
  }
  useEffect(() => { load(); }, [id, key]); // eslint-disable-line
  const title = board?.kind === 'debt' ? board.view.person : board?.view.name;

  return (
    <div className="space-y-5">
      <PageHeader title={title ?? 'Suivi'} subtitle={board?.kind === 'debt'
        ? 'Tu suis les remboursements. Si tu es d\'accord, tu signes. Tu ne peux pas modifier les montants.'
        : 'Lecture seule. Tu vois qui a versé, et tu signes ton propre versement.'}
        actions={<Button icon={<RefreshCw size={15} />} onClick={load} disabled={loading}>Actualiser</Button>} />
      {err && <Card><p className="text-sm text-rose-600">{err}</p><Link to="/parametres" className="mt-2 inline-block text-sm font-medium text-brand-600 hover:underline">Ouvrir les paramètres</Link></Card>}
      {loading && !board && !err && <p className="text-sm text-slate-500">Chargement…</p>}
      {board?.kind === 'tontine' && (
        <>
          <Board view={board.view} updated={board.updatedAt} onForget={async () => { await forgetFollow(id); setBoard(null); setErr('Retiré de tes suivis. Le lien reste valable si tu le rouvres.'); }} />
          <TontineSigns boardId={id} view={board.view} owner={board.owner} mySeat={board.mySeat} claims={board.claims} />
        </>
      )}
      {board?.kind === 'debt' && (
        <>
          <div className="flex flex-wrap items-center gap-2 text-sm text-slate-500">
            <Badge tone="slate"><Eye size={12} className="mr-1 inline" />Lecture seule</Badge>
            <button onClick={async () => { await forgetFollow(id, 'debt-follows'); setBoard(null); setErr('Retiré de tes suivis. Le lien reste valable si tu le rouvres.'); }} className="text-xs text-slate-400 hover:text-rose-600">Ne plus suivre</button>
          </div>
          <DebtSigns boardId={id} view={board.view} owner={board.owner} ownerSeat={board.ownerSeat} mySeat={board.mySeat} />
        </>
      )}
    </div>
  );
}

export function Board({ view, updated, onForget }: { view: TontineView; updated?: string; onForget?: () => void }) {
  const ref = today();
  const periods = periodsOf(view, ref).slice(-8);
  const paidFor = (pid: string, period: string) => sum(view.payments.filter((p) => p.participantId === pid && p.period === period).map((p) => p.amount));
  const order = [...view.participants].sort((a, b) => (a.order ?? 99) - (b.order ?? 99));
  const all = periodsOf(view, ref);
  const collected = sum(view.payments.map((p) => p.amount));
  const spent = sum(view.expenses.map((e) => e.amount));
  const late = order.filter((p) => all.filter((d) => d < ref).some((d) => paidFor(p.id, d) < view.amount));
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2 text-sm text-slate-500">
        <Badge tone="slate"><Eye size={12} className="mr-1 inline" />Lecture seule</Badge>
        {view.organizer && <span>Organisée par {view.organizer}</span>}
        {updated && <span>Publiée le {fmtDate(updated.slice(0, 10), 'long')}</span>}
        {onForget && <button onClick={onForget} className="text-xs text-slate-400 hover:text-rose-600">Ne plus suivre</button>}
      </div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Collecté" value={fmt(collected, view.currency)} />
        <Stat label="Dépenses de la caisse" value={fmt(spent, view.currency)} />
        <Stat label="Solde collectif" value={fmt(collected - spent, view.currency)} tone="brand" />
        <Stat label="En retard" value={String(late.length)} tone={late.length ? 'bad' : 'good'} />
      </div>
      <Card pad={false}>
        <div className="scroll-thin overflow-x-auto px-4 py-3">
          <table className="w-full text-sm">
            <thead><tr className="text-xs text-slate-500"><th className="py-2 pr-3 text-left font-medium">Participant</th>{periods.map((p) => <th key={p} className="px-1.5 py-2 text-center font-medium">{fmtDate(p, 'day').replace(/^\S+\s/, '')}</th>)}</tr></thead>
            <tbody>
              {order.map((p) => (
                <tr key={p.id} className="border-t border-slate-100 dark:border-slate-800">
                  <td className="whitespace-nowrap py-2 pr-3 font-medium">{p.name}</td>
                  {periods.map((d) => {
                    const v = paidFor(p.id, d);
                    const st = v >= view.amount ? 'ok' : v > 0 ? 'part' : d < ref ? 'late' : 'todo';
                    const ben = view.type === 'tontine' && order[all.indexOf(d) % order.length]?.id === p.id;
                    return <td key={d} className="px-1 py-1 text-center"><span className={`inline-flex h-8 min-w-12 items-center justify-center rounded-lg px-1 text-xs font-medium ${st === 'ok' ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-300' : st === 'part' ? 'bg-amber-100 text-amber-800' : st === 'late' ? 'bg-rose-100 text-rose-700' : 'bg-slate-100 text-slate-500 dark:bg-slate-800'} ${ben ? 'ring-2 ring-violet-400' : ''}`}>{st === 'ok' ? '✓' : st === 'part' ? fmt(v, view.currency, { compact: true }) : st === 'late' ? 'retard' : '-'}</span></td>;
                  })}
                </tr>
              ))}
            </tbody>
          </table>
          {view.type === 'tontine' && <p className="mt-2 text-xs text-slate-500">Le contour violet marque le bénéficiaire du tour. Personne ne peut cocher une case depuis ici.</p>}
        </div>
      </Card>
      {!!view.expenses.length && <Card title="Dépenses de la caisse"><ul className="space-y-1 text-sm">{view.expenses.map((e, i) => <li key={i} className="flex justify-between"><span>{fmtDate(e.date)} · {e.label}</span><Money v={e.amount} cur={view.currency} /></li>)}</ul></Card>}
    </div>
  );
}
