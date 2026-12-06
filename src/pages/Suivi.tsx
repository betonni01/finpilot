import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Eye, RefreshCw } from 'lucide-react';
import { fmt, sum } from '../engine/money';
import { fmtDate, today } from '../engine/date';
import { periodsOf, type TontineView } from '../engine/tontineShare';
import { fetchShare, forgetFollow } from '../sync/tontine';
import { ApiError } from '../sync/sync';
import { Badge, Button, Card, Money, PageHeader, Skeleton, Stat } from '../ui/ui';
import { DebtSigns, TontineSigns } from './Validation';
import { OPERATORS, prettyPhone, standingOf } from '../engine/standing';
import { DeclaredBadge, PayShareSheet, StandingPill, declarePayment, readDeclared, type DeclaredLine } from '../ui/PayShare';

type Loaded = Awaited<ReturnType<typeof fetchShare>>;

export default function Suivi() {
  const { id = '', key = '' } = useParams();
  const [board, setBoard] = useState<Loaded | null>(null);
  const [err, setErr] = useState('');
  const [loading, setLoading] = useState(true);
  const [tick, setTick] = useState(0);

  async function load() {
    setLoading(true); setErr('');
    try { setBoard(await fetchShare(id, key)); setTick((t) => t + 1); }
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
      {loading && !board && !err && <Skeleton rows={4} />}
      {board?.kind === 'tontine' && (
        <>
          <MyShare key={tick} boardId={id} shareKey={key} view={board.view} mySeat={board.mySeat} />
          <Board view={board.view} updated={board.updatedAt} onForget={async () => { await forgetFollow(id); setBoard(null); setErr('Retiré de tes suivis. Le lien reste valable si tu le rouvres.'); }} />
          <TontineSigns boardId={id} view={board.view} owner={board.owner} mySeat={board.mySeat} claims={board.claims} />
        </>
      )}
      {board?.kind === 'debt' && (
        <>
          <div className="flex flex-wrap items-center gap-2 text-sm text-slate-500">
            <Badge tone="slate"><Eye size={12} className="mr-1 inline" />Lecture seule</Badge>
            <button onClick={async () => { await forgetFollow(id, 'debt-follows'); setBoard(null); setErr('Retiré de tes suivis. Le lien reste valable si tu le rouvres.'); }} className="text-xs text-slate-500 hover:text-rose-600">Ne plus suivre</button>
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
        {onForget && <button onClick={onForget} className="text-xs text-slate-500 hover:text-rose-600">Ne plus suivre</button>}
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
                  <td className="whitespace-nowrap py-2 pr-3 font-medium"><div>{p.name}</div><StandingPill s={standingOf(view, view.payments, p.id, ref)} currency={view.currency} className="mt-1 px-2 py-0.5 text-[10px]" /></td>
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

/** Le membre voit où il en est et paie sa part directement au numéro de la cotisation. */
function MyShare({ boardId, shareKey, view, mySeat }: { boardId: string; shareKey: string; view: TontineView; mySeat: string | null }) {
  const ref = today();
  const [pay, setPay] = useState(false);
  const [lines, setLines] = useState<DeclaredLine[]>([]);
  const load = () => { readDeclared(boardId, shareKey).then(setLines).catch(() => {}); };
  useEffect(load, [boardId, shareKey]); // eslint-disable-line
  if (!mySeat) {
    return <Card><p className="text-sm">Pour payer ta part et voir où tu en es, indique d'abord qui tu es dans la liste plus bas (« C'est moi »).</p></Card>;
  }
  const me = view.participants.find((p) => p.id === mySeat);
  const s = standingOf(view, view.payments, mySeat, ref);
  const mine = lines.filter((l) => l.pid === mySeat).sort((a, b) => (a.payer.signedAt < b.payer.signedAt ? 1 : -1));
  const waiting = s.next ? mine.find((l) => l.period === s.next!.period && (!l.answer || l.answer.ok)) : undefined;
  return (
    <div className="soft rounded-3xl bg-white p-5 dark:bg-panel">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div><div className="text-xs font-semibold text-slate-500">{me?.name ?? 'Ma part'}</div><div className="num text-3xl font-extrabold">{s.next ? fmt(s.next.amount, view.currency) : fmt(view.amount, view.currency)}</div>{s.next && <div className="text-xs text-slate-500">échéance du {fmtDate(s.next.period, 'long')}{s.latePeriods.length > 1 ? ` · ${s.latePeriods.length} échéances en retard` : ''}</div>}</div>
        <StandingPill s={s} currency={view.currency} />
      </div>
      {mine[0] && <div className="mt-3"><DeclaredBadge line={mine[0]} /></div>}
      {view.collect
        ? <>
            {s.next && !waiting && <Button variant="primary" className="mt-4 h-12 w-full" onClick={() => setPay(true)}>Payer ma part · {fmt(s.next.amount, view.currency)}</Button>}
            {waiting && !waiting.answer && <p className="mt-3 text-sm text-slate-500">Ton paiement du {fmtDate(waiting.d.at.slice(0, 10))} attend la confirmation de {view.collect.name}.</p>}
            <p className="mt-3 flex items-start gap-2 text-xs text-slate-500"><span className="mt-0.5 h-3 w-3 shrink-0 rounded-full" style={{ background: OPERATORS[view.collect.operator].color }} /><span>Les parts vont à <b className="text-slate-700 dark:text-slate-200">{view.collect.name}</b> · {OPERATORS[view.collect.operator].label} · <span className="num whitespace-nowrap">{prettyPhone(view.collect.phone)}</span></span></p>
            {s.next && <PayShareSheet open={pay} onClose={() => setPay(false)} collect={view.collect} amount={s.next.amount} currency={view.currency} period={s.next.period} allowPartial={view.allowPartial}
              onDeclare={async ({ amount, momoRef }) => { await declarePayment(boardId, shareKey, mySeat, s.next!.period, { amount, operator: view.collect!.operator, momoRef, at: new Date().toISOString(), name: me?.name }); load(); }} />}
          </>
        : <p className="mt-3 text-sm text-slate-500">L'organisateur n'a pas encore indiqué de numéro pour encaisser les parts. Demande-lui de l'ajouter.</p>}
    </div>
  );
}
