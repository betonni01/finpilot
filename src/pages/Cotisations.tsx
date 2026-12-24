import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Plus, Pencil, Users, Trash2, Receipt, Share2 } from 'lucide-react';
import { useData, useOptions } from '../state';
import { Badge, Button, Card, Empty, Field, Input, Modal, Money, MoneyInput, PageHeader, Select, Stat, Table, Textarea, Toggle, td, useUI, currencyOptions, cx } from '../ui/ui';
import { ExecuteForm, FREQ_LABEL } from '../ui/forms';
import { remove, save, saveCotisation } from '../db/repo';
import { nowIso, uid } from '../db/db';
import { addDays, fmtDate, today } from '../engine/date';
import { fmt, sum } from '../engine/money';
import { occurrenceDates, pendingOccurrences } from '../engine/recurrence';
import { parseShareRef, shareLink } from '../engine/tontineShare';
import { disableShare, enableShare, loadFollows, publishCotisation, type Follow } from '../sync/tontine';
import { TontineSignMount } from './Validation';
import { MobilePay } from './Abonnement';
import { PLANS, usePlan } from '../plan';
import { useGuard } from '../ui/PlanGate';
import { OPERATORS, PHONE_HELP, normPhone, prettyPhone, standingOf } from '../engine/standing';
import { StandingPill, ToConfirm, answerDeclared, readDeclared, type DeclaredLine } from '../ui/PayShare';
import type { Cotisation, CotisPayment, Freq, MomoOperator, Participant } from '../engine/types';

const TYPES = [{ value: 'tontine', label: 'Tontine' }, { value: 'amis', label: 'Entre amis' }, { value: 'association', label: 'Association' }, { value: 'famille', label: 'Famille' }, { value: 'evenement', label: 'Événement' }, { value: 'projet', label: 'Projet collectif' }, { value: 'autre', label: 'Autre' }];

export default function Cotisations() {
  const { s } = useData();
  const nav = useNavigate();
  const [params] = useSearchParams();
  const [form, setForm] = useState<Partial<Cotisation> | null>(null);
  const [sel, setSel] = useState<string | null>(null);
  const [follows, setFollows] = useState<Follow[]>([]);
  const [link, setLink] = useState('');
  const list = s.cotisations.filter((c) => !c.archived);
  const plan = usePlan();
  const ui = useUI();
  const cap = plan.limit('cotisations');
  const full = cap !== undefined && list.length >= cap;
  const create = () => {
    if (!full) return setForm({});
    const next = PLANS.find((p) => !p.limits.cotisations || p.limits.cotisations > (cap ?? 0)) ?? PLANS[2];
    ui.toast(`Ta formule ${plan.name} permet ${cap} tontine(s) ou cotisation(s). Passe à ${next.name} pour en ajouter.`, 'info');
    nav(`/abonnement?formule=${next.code}`);
  };
  const wanted = params.get('t');
  const cur = sel ? list.find((c) => c.id === sel) : (list.find((c) => wanted && c.shareId === wanted) ?? list[0]);
  useEffect(() => { loadFollows().then(setFollows).catch(() => {}); }, []);
  return (
    <div className="space-y-5">
      <PageHeader title="Tontines et cotisations" subtitle="Tontines, associations et tours. Ta part apparaît dans tes paiements prévus."
        actions={<Button variant="primary" icon={<Plus size={16} />} onClick={create}>Nouvelle cotisation</Button>} />
      {!list.length ? <Card><Empty icon={<Users size={36} />} title="Aucune cotisation" text="Crée une tontine ou une cotisation pour suivre qui a payé, les retards et le solde collectif." action={<Button variant="primary" onClick={() => setForm({})}>Créer</Button>} /></Card> : (
        <>
          <div className="flex flex-wrap gap-2">{list.map((c) => <button key={c.id} onClick={() => setSel(c.id)} className={cx('rounded-xl px-3 py-2 text-left text-sm ring-1', cur?.id === c.id ? 'bg-brand-600 text-white ring-brand-600 dark:bg-brand-500 dark:text-slate-950 dark:ring-brand-500' : 'bg-white ring-slate-900/10 dark:bg-panel dark:ring-white/10')}><div className="font-medium">{c.name}</div><div className="text-xs opacity-70">{TYPES.find((t) => t.value === c.type)?.label} · {fmt(c.amount, c.currency)} {c.freq !== 'once' ? FREQ_LABEL[c.freq].toLowerCase() : ''}</div></button>)}</div>
          {cur && <Detail c={cur} onEdit={() => setForm(cur)} />}
        </>
      )}
      <Card title="Tontines suivies" subtitle="Colle le lien reçu de l'organisateur. Tu verras la grille, sans pouvoir la modifier.">
        <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); const ref = parseShareRef(link); if (!ref) return; nav(`/suivi/${ref.id}/${ref.key}`); }}>
          <Input className="min-w-0 flex-1" value={link} onChange={(e) => setLink(e.target.value)} placeholder="Colle le lien de suivi" />
          <Button type="submit">Ouvrir</Button>
        </form>
        {!!follows.length && <ul className="mt-3 space-y-1 text-sm">{follows.map((f) => <li key={f.id}><Link to={`/suivi/${f.id}/${f.key}`} className="font-medium text-brand-600 hover:underline">{f.name}</Link></li>)}</ul>}
      </Card>
      <CotisForm initial={form} onClose={() => setForm(null)} />
    </div>
  );
}

function periodsOf(c: Cotisation, ref: string) {
  const end = c.endDate && c.endDate < addDays(ref, 31) ? c.endDate : addDays(ref, 0);
  const ps = c.freq === 'once' ? [c.startDate] : occurrenceDates({ freq: c.freq, interval: 1, startDate: c.startDate, endDate: c.endDate }, c.startDate, end);
  return ps.length ? ps : [c.startDate];
}

function Detail({ c, onEdit }: { c: Cotisation; onEdit: () => void }) {
  const { s, L } = useData();
  const ui = useUI();
  const guard = useGuard();
  const [cell, setCell] = useState<{ pid: string; period: string } | null>(null);
  const [exp, setExp] = useState(false);
  const [exec, setExec] = useState(false);
  const periods = periodsOf(c, L.ref).slice(-12);
  const pays = s.cotisPayments.filter((p) => p.cotisationId === c.id);
  const expenses = s.cotisExpenses.filter((e) => e.cotisationId === c.id);
  const collected = sum(pays.map((p) => p.amount));
  const spent = sum(expenses.map((e) => e.amount));
  const expected = c.participants.length * periodsOf(c, L.ref).length * c.amount;
  const paidFor = (pid: string, period: string) => sum(pays.filter((p) => p.participantId === pid && p.period === period).map((p) => p.amount));
  const late = c.participants.map((p) => ({ p, owed: sum(periodsOf(c, L.ref).filter((d) => d < L.ref).map((d) => Math.max(0, c.amount - paidFor(p.id, d)))) })).filter((x) => x.owed > 0);
  const myRule = s.rules.find((r) => r.cotisationId === c.id && r.active);
  const myPending = myRule ? pendingOccurrences([myRule], s.occurrences, L.ref, addDays(L.ref, 31), 365, L.ref)[0] : undefined;
  const [share, setShare] = useState(false);
  const [shareErr, setShareErr] = useState('');
  // Paiements directs déclarés par les membres sur le suivi partagé : l'organisateur confirme la réception.
  const [declared, setDeclared] = useState<DeclaredLine[]>([]);
  const loadDeclared = () => { if (c.shareId && c.shareKey) readDeclared(c.shareId, c.shareKey).then(setDeclared).catch(() => {}); };
  useEffect(loadDeclared, [c.shareId, c.shareKey]); // eslint-disable-line
  const recorded = (l: DeclaredLine) => pays.some((p) => p.participantId === l.pid && p.period === l.period && p.note?.includes(l.payer.signedAt));
  const toConfirm = declared.filter((l) => !l.answer && !recorded(l));
  async function onAnswer(l: DeclaredLine, ok: boolean) {
    try {
      if (ok) {
        await save('cotisPayments', { id: uid(), cotisationId: c.id, participantId: l.pid, period: l.period, amount: l.d.amount, date: l.d.at.slice(0, 10), note: `Mobile Money direct${l.d.momoRef ? ` réf. ${l.d.momoRef}` : ''} · ${l.payer.signedAt}` } as CotisPayment, `Versement reçu de ${c.participants.find((p) => p.id === l.pid)?.name ?? 'un membre'}`);
        await answerDeclared(c.shareId!, c.shareKey!, l, true);
        await publishCotisation(c).catch(() => {});
        ui.toast('Versement confirmé. Le membre est prévenu.');
      } else {
        await answerDeclared(c.shareId!, c.shareKey!, l, false);
        ui.toast('Le membre est prévenu que tu ne l\'as pas reçu.', 'info');
      }
      loadDeclared();
    } catch (e) { ui.toast((e as Error).message, 'err'); }
  }
  const mine = c.myParticipantId ? standingOf(c, pays, c.myParticipantId, L.ref) : null;
  const [sharing, setSharing] = useState(false);
  const order = [...c.participants].sort((a, b) => (a.order ?? 99) - (b.order ?? 99));
  const beneficiary = (i: number) => (c.type === 'tontine' && order.length ? order[i % order.length] : null);
  const allPeriods = periodsOf(c, L.ref);
  return (
    <div className="space-y-4">
      {(() => {
        // Avant le 1er versement : rappeler les numéros qui manquent (invitations et rappels en dépendent).
        const missing = c.participants.filter((p) => p.id !== c.myParticipantId && !p.phone && !/^moi$/i.test(p.name));
        if (!missing.length || pays.length) return null;
        return (
          <div className="flex flex-wrap items-center gap-3 rounded-2xl bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:bg-amber-500/10 dark:text-amber-200">
            <span className="min-w-0 flex-1">Avant le premier versement, ajoute le numéro de {missing.slice(0, 3).map((p) => p.name).join(', ')}{missing.length > 3 ? ` et ${missing.length - 3} autre(s)` : ''}. Ils recevront l'invitation et les rappels.</span>
            <Button size="sm" onClick={onEdit}>Ajouter les numéros</Button>
          </div>
        );
      })()}
      <ToConfirm lines={toConfirm} names={Object.fromEntries(c.participants.map((p) => [p.id, p.name]))} currency={c.currency} onAnswer={onAnswer} />
      {(mine || c.collect) && (
        <div className="soft rounded-3xl bg-white p-4 dark:bg-panel">
          {mine && (
            <div className="flex flex-wrap items-center gap-3">
              <div className="min-w-0 flex-1"><div className="text-xs font-semibold text-slate-500">Ma part</div><div className="num text-2xl font-extrabold">{fmt(mine.next?.amount ?? c.amount, c.currency)}</div>{mine.next && <div className="text-xs text-slate-500">échéance du {fmtDate(mine.next.period, 'long')}</div>}</div>
              <StandingPill s={mine} currency={c.currency} />
              {myRule && myPending
                ? <Button variant="primary" className="w-full sm:w-auto" onClick={() => setExec(true)}>Payer ma part</Button>
                : <Button variant="soft" className="w-full sm:w-auto" onClick={() => c.myParticipantId && mine.next && setCell({ pid: c.myParticipantId, period: mine.next.period })}>Noter mon versement</Button>}
            </div>
          )}
          {c.collect && <div className={cx('flex items-start gap-2 text-xs text-slate-500', mine && 'mt-3 border-t border-slate-100 pt-3 dark:border-white/5')}><span className="mt-0.5 h-3 w-3 shrink-0 rounded-full" style={{ background: OPERATORS[c.collect.operator].color }} /><span>Les parts sont envoyées à <b className="text-slate-700 dark:text-slate-200">{c.collect.name}</b> · {OPERATORS[c.collect.operator].label} · <span className="num whitespace-nowrap">{prettyPhone(c.collect.phone)}</span></span></div>}
        </div>
      )}
      {!c.collect && <button onClick={onEdit} className="w-full rounded-2xl bg-brand-50 px-4 py-3 text-left text-sm font-semibold text-brand-800 dark:bg-brand-500/10 dark:text-brand-200">Ajoute le numéro Mobile Money qui encaisse les parts : les membres pourront payer directement depuis le suivi.</button>}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Total collecté" value={fmt(collected, c.currency)} hint={`attendu à ce jour ${fmt(expected, c.currency)}`} />
        <Stat label="Dépenses de la caisse" value={fmt(spent, c.currency)} />
        <Stat label="Solde collectif" value={fmt(collected - spent, c.currency)} tone="brand" />
        <Stat label="Participants en retard" value={String(late.length)} tone={late.length ? 'bad' : 'good'} hint={late.length ? `${fmt(sum(late.map((l) => l.owed)), c.currency)} dus` : 'tout le monde est à jour'} />
      </div>
      <Card title={c.name} subtitle={`${c.organizer ? `Organisé par ${c.organizer} · ` : ''}${c.participants.length} participants · ${fmt(c.amount, c.currency)} ${c.freq !== 'once' ? FREQ_LABEL[c.freq].toLowerCase() : '(ponctuelle)'} · depuis le ${fmtDate(c.startDate)}`}
        action={<><Button size="sm" variant="ghost" icon={<Share2 size={14} />} onClick={() => { const open = () => { setShareErr(''); setShare(true); }; if (c.shareId) open(); else guard('sharing', open); }}>Suivi</Button><Button size="sm" variant="ghost" icon={<Pencil size={14} />} onClick={onEdit}>Modifier</Button></>} pad={false}>
        <div className="scroll-thin overflow-x-auto px-4 pb-4 sm:px-5">
          <table className="w-full text-sm">
            <thead><tr className="text-xs text-slate-500"><th className="py-2 pr-3 text-left font-medium">Participant</th>{periods.map((p) => <th key={p} className="px-1.5 py-2 text-center font-medium">{c.freq === 'once' ? 'Versement' : fmtDate(p, 'day').replace(/^\S+\s/, '')}</th>)}<th className="py-2 pl-3 text-right font-medium">Total</th></tr></thead>
            <tbody>
              {order.map((p) => (
                <tr key={p.id} className="border-t border-slate-100 dark:border-slate-800">
                  <td className="whitespace-nowrap py-2 pr-3 font-medium"><div>{p.name}{p.id === c.myParticipantId && <Badge tone="blue" className="ml-1">moi</Badge>}</div><StandingPill s={standingOf(c, pays, p.id, L.ref)} currency={c.currency} className="mt-1 px-2 py-0.5 text-[10px]" /></td>
                  {periods.map((d) => {
                    const v = paidFor(p.id, d);
                    const st = v >= c.amount ? 'ok' : v > 0 ? 'part' : d < L.ref ? 'late' : 'todo';
                    const bIdx = allPeriods.indexOf(d);
                    const isBen = beneficiary(bIdx)?.id === p.id;
                    return <td key={d} className="px-1 py-1 text-center"><button title={isBen ? 'Bénéficiaire de ce tour' : ''} onClick={() => setCell({ pid: p.id, period: d })} className={cx('h-8 w-full min-w-12 rounded-lg text-xs font-medium', st === 'ok' ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-300' : st === 'part' ? 'bg-amber-100 text-amber-800 dark:bg-amber-500/20 dark:text-amber-300' : st === 'late' ? 'bg-rose-100 text-rose-700 dark:bg-rose-500/20 dark:text-rose-300' : 'bg-slate-100 text-slate-500 dark:bg-slate-800', isBen && 'ring-2 ring-violet-400')}>{st === 'ok' ? '✓' : st === 'part' ? fmt(v, c.currency, { compact: true }) : st === 'late' ? 'retard' : '-'}</button></td>;
                  })}
                  <td className="py-2 pl-3 text-right"><Money v={sum(pays.filter((x) => x.participantId === p.id).map((x) => x.amount))} cur={c.currency} /></td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-2 text-xs text-slate-500">Clique sur une case pour enregistrer un versement. {c.type === 'tontine' && 'Le contour violet indique le bénéficiaire du tour.'}</p>
        </div>
      </Card>
      {c.shareId && <TontineSignMount c={c} />}
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Dépenses de la caisse" action={<Button size="sm" icon={<Receipt size={14} />} onClick={() => setExp(true)}>Ajouter</Button>}>
          {expenses.length ? <Table head={['Date', 'Objet', 'Montant', '']}>{expenses.sort((a, b) => (a.date < b.date ? 1 : -1)).map((e) => <tr key={e.id}><td className={td + ' text-xs'}>{fmtDate(e.date)}</td><td className={td}>{e.label}</td><td className={td}><Money v={e.amount} cur={c.currency} /></td><td className={td + ' text-right'}><button className="text-slate-500 hover:text-rose-600" onClick={() => remove('cotisExpenses', e.id, 'Dépense de caisse supprimée')}><Trash2 size={14} /></button></td></tr>)}</Table> : <p className="text-sm text-slate-500">Aucune dépense.</p>}
        </Card>
        <Card title={c.type === 'tontine' ? 'Ordre des bénéficiaires' : 'Retards'}>
          {c.type === 'tontine' ? <ol className="space-y-1 text-sm">{allPeriods.slice(0, Math.max(order.length, 1)).map((d, i) => <li key={d} className="flex justify-between"><span>{i + 1}. {beneficiary(i)?.name}</span><span className="text-xs text-slate-500">{fmtDate(d, 'month')} · {fmt(c.amount * c.participants.length, c.currency)}</span></li>)}</ol>
            : late.length ? <ul className="space-y-1 text-sm">{late.map((l) => <li key={l.p.id} className="flex justify-between"><span>{l.p.name}</span><Money v={l.owed} cur={c.currency} className="text-rose-600" /></li>)}</ul> : <p className="text-sm text-slate-500">Aucun retard.</p>}
        </Card>
      </div>
      <PayCell c={c} cell={cell} onClose={() => setCell(null)} />
      <ExpenseForm c={c} open={exp} onClose={() => setExp(false)} />
      {myRule && myPending && <ExecuteForm open={exec} onClose={() => setExec(false)} rule={myRule} date={myPending.date} remaining={myPending.remaining} />}
      <Modal open={share} onClose={() => setShare(false)} title="Suivi pour les autres comptes" footer={<Button variant="ghost" onClick={() => setShare(false)}>Fermer</Button>}>
        <div className="space-y-3 text-sm">
          <p>Les membres qui ont un compte voient la grille, sans pouvoir la modifier. Quand un versement est noté, celui qui a versé signe, tu signes en organisateur, puis tu clôtures le tour une fois que tout le monde a suivi. Le serveur ne reçoit que le texte chiffré, et la notification ne contient pas le montant.</p>
          {shareErr && <p className="text-rose-600">{shareErr}</p>}
          {c.shareId && c.shareKey ? (
            <>
              <Field label="Lien à envoyer"><Input readOnly value={shareLink(c.shareId, c.shareKey)} onFocus={(e) => e.target.select()} /></Field>
              {c.participants.some((p) => p.phone && p.id !== c.myParticipantId) && (
                <ul className="divide-y divide-slate-100 rounded-xl bg-slate-50 px-3 text-sm dark:divide-slate-800 dark:bg-slate-800/50">
                  {c.participants.filter((p) => p.phone && p.id !== c.myParticipantId).map((p) => (
                    <li key={p.id} className="flex items-center justify-between gap-2 py-2">
                      <span className="min-w-0"><span className="block truncate font-medium">{p.name}</span><span className="text-xs text-slate-500">{prettyPhone(p.phone!)}{p.invitedPhone === p.phone ? ' · invitation déposée' : ''}</span></span>
                      <a className="inline-flex h-9 shrink-0 items-center rounded-xl bg-[#25d366] px-3 text-xs font-bold text-white" target="_blank" rel="noreferrer"
                        href={`https://wa.me/${p.phone!.replace(/\D/g, '')}?text=${encodeURIComponent(`Bonjour ${p.name}, voici le suivi de la tontine « ${c.name} » sur FinPilot : ${shareLink(c.shareId!, c.shareKey!)}`)}`}>WhatsApp</a>
                    </li>
                  ))}
                </ul>
              )}
              <p className="text-xs text-slate-500">Si un membre a FinPilot avec ce numéro vérifié, il trouve aussi l'invitation dans l'application. Envoie quand même le lien : on ne peut pas savoir qui est inscrit.</p>
              <div className="flex flex-wrap gap-2">
                <Button onClick={() => navigator.clipboard.writeText(shareLink(c.shareId!, c.shareKey!)).then(() => ui.toast('Lien copié'))}>Copier le lien</Button>
                <Button variant="ghost" disabled={sharing} onClick={async () => { setSharing(true); setShareErr(''); try { await publishCotisation(c); ui.toast('Suivi mis à jour'); } catch (e) { setShareErr((e as Error).message); } finally { setSharing(false); } }}>Republier</Button>
                <Button variant="ghost" disabled={sharing} onClick={async () => { setSharing(true); try { await disableShare(c); setShare(false); ui.toast('Suivi coupé'); } catch (e) { setShareErr((e as Error).message); } finally { setSharing(false); } }}>Couper le suivi</Button>
              </div>
            </>
          ) : (
            <Button variant="primary" disabled={sharing} onClick={async () => { setSharing(true); setShareErr(''); try { await enableShare(c); ui.toast('Suivi activé'); } catch (e) { setShareErr((e as Error).message); } finally { setSharing(false); } }}>Activer le suivi</Button>
          )}
          <p className="text-xs text-slate-500">Ton compte doit être connecté au serveur (Paramètres). Qui possède le lien peut lire la grille : envoie-le seulement aux membres.</p>
        </div>
      </Modal>
    </div>
  );
}

function PayCell({ c, cell, onClose }: { c: Cotisation; cell: { pid: string; period: string } | null; onClose: () => void }) {
  const { s } = useData();
  const ui = useUI();
  const [amount, setAmount] = useState<number | null>(c.amount);
  const [date, setDate] = useState(today());
  useEffect(() => { if (cell) { setAmount(c.amount); setDate(today()); } }, [cell]); // eslint-disable-line
  if (!cell) return null;
  const p = c.participants.find((x) => x.id === cell.pid);
  const existing = s.cotisPayments.filter((x) => x.cotisationId === c.id && x.participantId === cell.pid && x.period === cell.period);
  return (
    <Modal open onClose={onClose} title={`${p?.name} · ${fmtDate(cell.period, 'long')}`} footer={<><Button variant="ghost" onClick={onClose}>Fermer</Button><Button variant="primary" onClick={async () => { if (!amount) return; await save('cotisPayments', { id: uid(), cotisationId: c.id, participantId: cell.pid, period: cell.period, amount, date } as CotisPayment, `Versement de ${p?.name}`); publishCotisation(c, { notify: true }).catch(() => ui.toast('Versement noté. Le suivi en ligne n\'a pas pu être mis à jour.', 'err')); ui.toast('Versement enregistré.'); onClose(); }}>Enregistrer le versement</Button></>}>
      <div className="space-y-3">
        {cell.pid === c.myParticipantId && <p className="rounded-lg bg-sky-50 px-3 py-2 text-xs text-sky-800 dark:bg-sky-500/10 dark:text-sky-300">Pour ta propre part, utilise plutôt « Payer ma part » : le compte sera débité automatiquement.</p>}
        {existing.length > 0 && <ul className="space-y-1 text-sm">{existing.map((e) => <li key={e.id} className="flex items-center justify-between"><span>{fmtDate(e.date)} : {fmt(e.amount, c.currency)}</span><button className="text-slate-500 hover:text-rose-600" onClick={() => remove('cotisPayments', e.id, 'Versement supprimé')}><Trash2 size={14} /></button></li>)}</ul>}
        <div className="grid grid-cols-2 gap-3"><Field label="Montant"><MoneyInput value={amount} onChange={setAmount} currency={c.currency} /></Field><Field label="Date"><Input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field></div>
        <div className="rounded-lg bg-slate-50 p-3 dark:bg-slate-800/50">
          <p className="mb-2 text-xs text-slate-500">Paiement Mobile Money de cette part. Le reçu est sur le compte connecté. La grille locale n'est mise à jour qu'après confirmation.</p>
          <MobilePay amount={amount ?? c.amount} currency={c.currency} label={c.name} groupRef={c.id} expected={c.amount} allowPartial={c.allowPartial !== false} onDone={async () => { if (!amount) return; await save('cotisPayments', { id: uid(), cotisationId: c.id, participantId: cell.pid, period: cell.period, amount, date } as CotisPayment, `Versement Mobile Money de ${p?.name}`); publishCotisation(c, { notify: true }).catch(() => {}); ui.toast('Versement confirmé.'); onClose(); }} />
        </div>
      </div>
    </Modal>
  );
}

function ExpenseForm({ c, open, onClose }: { c: Cotisation; open: boolean; onClose: () => void }) {
  const [label, setLabel] = useState('');
  const [amount, setAmount] = useState<number | null>(null);
  const [date, setDate] = useState(today());
  return (
    <Modal open={open} onClose={onClose} title="Dépense de la caisse commune" footer={<><Button variant="ghost" onClick={onClose}>Annuler</Button><Button variant="primary" onClick={async () => { if (!label || !amount) return; await save('cotisExpenses', { id: uid(), cotisationId: c.id, label, amount, date }, 'Dépense de caisse'); publishCotisation(c).catch(() => {}); setLabel(''); setAmount(null); onClose(); }}>Enregistrer</Button></>}>
      <div className="space-y-3"><Field label="Objet"><Input value={label} onChange={(e) => setLabel(e.target.value)} /></Field><div className="grid grid-cols-2 gap-3"><Field label="Montant"><MoneyInput value={amount} onChange={setAmount} currency={c.currency} /></Field><Field label="Date"><Input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field></div></div>
    </Modal>
  );
}

function CotisForm({ initial, onClose }: { initial: Partial<Cotisation> | null; onClose: () => void }) {
  const plan = usePlan();
  const seats = plan.limit('participants');
  const { main, s } = useData();
  const o = useOptions();
  const ui = useUI();
  const [c, setC] = useState<Partial<Cotisation>>({});
  const [names, setNames] = useState('');
  const [phones, setPhones] = useState<Record<string, string>>({});
  const [mine, setMine] = useState(true);
  const [collect, setCollect] = useState<{ name: string; operator: MomoOperator; phone: string }>({ name: '', operator: 'mtn', phone: '' });
  useEffect(() => {
    if (!initial) return;
    setCollect({ name: initial.collect?.name ?? '', operator: initial.collect?.operator ?? 'mtn', phone: initial.collect?.phone ? prettyPhone(initial.collect.phone).replace('+229 ', '') : '' });
    setC({ type: 'tontine', currency: main, freq: 'monthly', startDate: today(), collective: true, archived: false, accountId: o.accounts[0]?.value, ...initial });
    setNames(initial.participants ? initial.participants.map((p) => p.name).join('\n') : 'Moi\n');
    setPhones(Object.fromEntries((initial.participants ?? []).filter((p) => p.phone).map((p) => [p.name, prettyPhone(p.phone!)])));
    setMine(initial.id ? !!initial.myParticipantId : true);
  }, [initial]); // eslint-disable-line
  const set = (p: Partial<Cotisation>) => setC((x) => ({ ...x, ...p }));
  const usedMonthly = useMemo(() => s.rules.find((r) => r.cotisationId === initial?.id), [s.rules, initial]);
  async function submit() {
    if (!c.name || !c.amount) return ui.toast('Nom et montant requis', 'err');
    const old = initial?.participants ?? [];
    const list = names.split('\n').map((n) => n.trim()).filter(Boolean);
    if (seats && list.length > seats && list.length > old.length) {
      const next = PLANS.find((p) => !p.limits.participants || p.limits.participants > seats) ?? PLANS[2];
      return ui.toast(`Ta formule ${plan.name} permet ${seats} membres par tontine. Avec ${next.name}, ${next.limits.participants ? `jusqu'à ${next.limits.participants}` : 'sans limite'}.`, 'err');
    }
    let collectRow: Cotisation['collect'] = null;
    if (collect.phone.trim()) {
      const phone = normPhone(collect.phone);
      if (!phone) return ui.toast(PHONE_HELP, 'err');
      if (!collect.name.trim()) return ui.toast('Indique au nom de qui est le numéro qui encaisse.', 'err');
      collectRow = { phone, operator: collect.operator, name: collect.name.trim() };
    }
    const participants: Participant[] = [];
    for (const [i, n] of list.entries()) {
      const prev = old.find((p) => p.name === n);
      const typed = (phones[n] ?? '').trim();
      const phone = typed && !/^moi$/i.test(n) ? normPhone(typed) : undefined;
      if (typed && !/^moi$/i.test(n) && !phone) return ui.toast(`Numéro de ${n} : ${PHONE_HELP}`, 'err');
      participants.push({ id: prev?.id ?? uid(), name: n, order: i + 1, ...(phone ? { phone } : {}), ...(prev?.invitedPhone && prev.invitedPhone === phone ? { invitedPhone: phone } : {}) });
    }
    const me = mine ? (participants.find((p) => /^moi$/i.test(p.name)) ?? participants[0]) : undefined;
    const row = { id: uid(), createdAt: nowIso(), ...c, participants, myParticipantId: me?.id ?? null, collect: collectRow } as Cotisation;
    await saveCotisation(row, mine && !!c.accountId);
    if (row.shareId && row.shareKey) await publishCotisation(row).catch(() => ui.toast('Enregistré. Le suivi en ligne n\'a pas pu être mis à jour.', 'err'));
    ui.toast('Cotisation enregistrée.'); onClose();
  }
  return (
    <Modal open={!!initial} onClose={onClose} title={initial?.id ? 'Modifier la cotisation' : 'Nouvelle cotisation'} footer={<>{initial?.id && <Button variant="ghost" className="mr-auto" onClick={async () => { await save('cotisations', { ...(initial as Cotisation), archived: true }, 'Cotisation archivée'); if (usedMonthly) await save('rules', { ...usedMonthly, active: false }, 'Engagement désactivé'); onClose(); }}>Archiver</Button>}<Button variant="ghost" onClick={onClose}>Annuler</Button><Button variant="primary" onClick={submit}>Enregistrer</Button></>}>
      <div className="space-y-3">
        <div className="grid grid-cols-2 gap-3"><Field label="Nom"><Input value={c.name ?? ''} onChange={(e) => set({ name: e.target.value })} autoFocus /></Field><Field label="Type"><Select value={c.type} onChange={(e) => set({ type: e.target.value as Cotisation['type'] })} options={TYPES} /></Field></div>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3"><Field label="Montant par participant"><MoneyInput value={c.amount ?? null} onChange={(v) => set({ amount: v ?? 0 })} currency={c.currency ?? main} fixedCurrency /></Field><Field label="Devise"><Select value={c.currency} onChange={(e) => set({ currency: e.target.value })} options={currencyOptions} /></Field><Field label="Fréquence"><Select value={c.freq} onChange={(e) => set({ freq: e.target.value as Freq })} options={(['once', 'weekly', 'monthly', 'quarterly', 'yearly'] as Freq[]).map((f) => ({ value: f, label: FREQ_LABEL[f] }))} /></Field></div>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3"><Field label={c.freq === 'once' ? 'Date limite' : 'Premier versement'}><Input type="date" value={c.startDate ?? ''} onChange={(e) => set({ startDate: e.target.value })} /></Field><Field label="Fin"><Input type="date" value={c.endDate ?? ''} onChange={(e) => set({ endDate: e.target.value || null })} /></Field><Field label="Organisateur"><Input value={c.organizer ?? ''} onChange={(e) => set({ organizer: e.target.value })} /></Field></div>
        <Field label="Participants (un par ligne, dans l'ordre des bénéficiaires)" hint={`Écris « Moi » pour ta propre participation.${seats ? ` ${names.split('\n').filter((n) => n.trim()).length}/${seats} membres avec ta formule ${plan.name}.` : ''}`}><Textarea rows={5} value={names} onChange={(e) => setNames(e.target.value)} /></Field>
        {names.split('\n').some((n) => n.trim() && !/^moi$/i.test(n.trim())) && (
          <div className="space-y-2 rounded-lg bg-slate-50 p-3 dark:bg-slate-800/50">
            <div className="text-sm font-semibold">Numéros des membres</div>
            <p className="text-xs text-slate-500">Facultatif, tu peux les ajouter plus tard. Un membre qui a FinPilot reçoit l'invitation dans l'application ; sinon tu lui envoies le lien. Les numéros restent chez toi, ils ne sont pas montrés aux autres membres.</p>
            {[...new Set(names.split('\n').map((n) => n.trim()).filter((n) => n && !/^moi$/i.test(n)))].map((n) => (
              <div key={n} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)] items-center gap-2">
                <span className="truncate text-sm">{n}</span>
                <Input inputMode="tel" value={phones[n] ?? ''} onChange={(e) => setPhones((x) => ({ ...x, [n]: e.target.value }))} placeholder="01 97 00 00 00" aria-label={`Numéro de ${n}`} />
              </div>
            ))}
          </div>
        )}
        <div className="space-y-2 rounded-lg bg-slate-50 p-3 dark:bg-slate-800/50">
          <Toggle checked={mine} onChange={setMine} label="Je participe : ajouter ma part à mes paiements prévus" />
          {mine && <Field label="Compte débité pour ma part"><Select value={c.accountId ?? ''} onChange={(e) => set({ accountId: e.target.value })} options={o.accounts} /></Field>}
        </div>
        <div className="space-y-2 rounded-lg bg-slate-50 p-3 dark:bg-slate-800/50">
          <div className="text-sm font-semibold">Numéro qui encaisse les parts</div>
          <p className="text-xs text-slate-500">Les membres envoient leur part directement sur ce numéro Mobile Money. FinPilot ne touche pas l'argent : il note les paiements et prévient celui qui encaisse.</p>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Au nom de"><Input value={collect.name} onChange={(e) => setCollect({ ...collect, name: e.target.value })} placeholder="ex. Awa (organisatrice)" /></Field>
            <Field label="Réseau"><Select value={collect.operator} onChange={(e) => setCollect({ ...collect, operator: e.target.value as MomoOperator })} options={Object.entries(OPERATORS).map(([value, o]) => ({ value, label: o.label }))} /></Field>
          </div>
          <Field label="Numéro"><Input inputMode="tel" value={collect.phone} onChange={(e) => setCollect({ ...collect, phone: e.target.value })} placeholder="01 97 00 00 00" /></Field>
        </div>
        <Toggle checked={c.allowPartial !== false} onChange={(v) => set({ allowPartial: v })} label="Autoriser un paiement partiel de la part" />
        <Field label="Notes"><Textarea rows={2} value={c.notes ?? ''} onChange={(e) => set({ notes: e.target.value })} /></Field>
      </div>
    </Modal>
  );
}
