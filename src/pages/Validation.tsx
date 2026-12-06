import { useEffect, useMemo, useState } from 'react';
import { useData } from '../state';
import { Button, Card, Field, Input, Select, useUI } from '../ui/ui';
import { fmtDate, today } from '../engine/date';
import { fmt, sum } from '../engine/money';
import { debtMovements, type DebtView } from '../engine/debtShare';
import { Corrections } from '../ui/Corrections';
import { digestOf, monthBody, paymentBody, repaymentBody } from '../engine/signDigest';
import { openShared } from '../engine/shareOpen';
import { periodsOf, shareLink, toView, type TontineView } from '../engine/tontineShare';
import type { Cotisation, Debt } from '../engine/types';
import { claimSeat, listSignatures, onSharePublished, readBoard, releaseSeat, signLine, type Claim, type Sig } from '../sync/board';
import { disableDebtShare, enableDebtShare, publishDebt } from '../sync/debts';
import { publishCotisation } from '../sync/tontine';

function found(sigs: Sig[], kind: Sig['kind'], ref: string, role: Sig['role']) {
  return sigs.find((s) => s.kind === kind && s.ref === ref && s.role === role);
}
function labelOf(sig: Sig | undefined, digest?: string) {
  if (!digest) return 'calcul…';
  if (!sig) return 'pas encore signé';
  return sig.digest === digest ? `signé · ${sig.email}` : 'à signer de nouveau';
}
function fresh(sig: Sig | undefined, digest?: string) {
  return !!sig && !!digest && sig.digest === digest;
}
function Status({ text }: { text: string }) {
  const tone = text.startsWith('signé') ? 'text-emerald-700 dark:text-emerald-300' : text.startsWith('à signer') ? 'text-amber-700 dark:text-amber-300' : 'text-slate-500';
  return <span className={tone}>{text}</span>;
}
function gridKey(v: TontineView) {
  return JSON.stringify({
    amount: v.amount,
    participants: v.participants.map((p) => p.id),
    payments: [...v.payments].map((p) => [p.participantId, p.period, p.amount, p.date].join('~')).sort(),
  });
}

export function TontineSigns({ boardId, view, owner, mySeat, claims, stale, onRepublish }: {
  boardId: string; view: TontineView; owner: boolean; mySeat: string | null; claims: Claim[];
  stale?: boolean; onRepublish?: () => Promise<void>;
}) {
  const period = periodsOf(view, today()).slice(-1)[0] ?? view.startDate;
  const order = useMemo(() => [...view.participants].sort((a, b) => (a.order ?? 99) - (b.order ?? 99)), [view]);
  const lines = useMemo(() => order.map((p) => {
    const rows = view.payments.filter((x) => x.participantId === p.id && x.period === period);
    return { p, amount: sum(rows.map((r) => r.amount)), dates: rows.map((r) => r.date) };
  }), [order, view, period]);
  const [digests, setDigests] = useState<Record<string, string>>({});
  const [sigs, setSigs] = useState<Sig[]>([]);
  const [seats, setSeats] = useState(claims);
  const [mine, setMine] = useState(mySeat);
  const [pick, setPick] = useState(mySeat ?? order[0]?.id ?? '');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState('');
  useEffect(() => setSeats(claims), [claims]);
  useEffect(() => { setMine(mySeat); if (mySeat) setPick(mySeat); }, [mySeat, boardId]);
  useEffect(() => {
    let stop = false;
    listSignatures(boardId).then((rows) => { if (!stop) setSigs(rows); }).catch((e) => { if (!stop) setErr((e as Error).message); });
    return () => { stop = true; };
  }, [boardId, view.publishedAt]);
  useEffect(() => {
    let stop = false;
    (async () => {
      const next: Record<string, string> = {};
      const full: { participantId: string; amount: number; dates: string[] }[] = [];
      for (const line of lines) {
        if (line.amount <= 0) continue;
        next[line.p.id] = await digestOf(paymentBody(line.p.id, period, line.amount, line.dates));
        full.push({ participantId: line.p.id, amount: line.amount, dates: line.dates });
      }
      next.month = await digestOf(monthBody(period, full));
      if (!stop) setDigests(next);
    })();
    return () => { stop = true; };
  }, [lines, period]);

  async function reload() {
    setSigs(await listSignatures(boardId));
  }
  async function sign(kind: 'payment' | 'month', ref: string, role: 'payer' | 'organizer', digest: string) {
    setBusy(ref + role); setErr('');
    try { await signLine(boardId, { kind, ref, role, digest }); await reload(); }
    catch (e) { setErr((e as Error).message); }
    finally { setBusy(''); }
  }
  async function claim() {
    if (!pick) return;
    setBusy('claim'); setErr('');
    try { await claimSeat(boardId, pick); setMine(pick); }
    catch (e) { setErr((e as Error).message); }
    finally { setBusy(''); }
  }
  async function release(seat: string) {
    setBusy(seat); setErr('');
    try {
      await releaseSeat(boardId, seat);
      setSeats((xs) => xs.filter((x) => x.seat !== seat));
      if (mine === seat) setMine(null);
    } catch (e) { setErr((e as Error).message); }
    finally { setBusy(''); }
  }

  const blockers: string[] = [];
  if (owner) {
    if (!lines.length) blockers.push('Aucun participant');
    for (const line of lines) {
      if (line.amount < view.amount) blockers.push(`${line.p.name} n'a pas encore versé sa part`);
      else if (!fresh(found(sigs, 'payment', `${line.p.id}|${period}`, 'payer'), digests[line.p.id])) blockers.push(`la signature de ${line.p.name} manque`);
      else if (!fresh(found(sigs, 'payment', `${line.p.id}|${period}`, 'organizer'), digests[line.p.id])) blockers.push(`ta signature manque pour ${line.p.name}`);
    }
  }
  const monthSig = found(sigs, 'month', period, 'organizer');

  return (
    <Card title={`Validation · ${fmtDate(period, 'long')}`} subtitle="Chacun signe son versement. L'organisateur signe aussi, puis clôture le tour quand tout le monde a suivi.">
      {err && <p className="mb-2 text-sm text-rose-600">{err}</p>}
      {stale && <div className="mb-3 flex flex-wrap items-center gap-2 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:bg-amber-500/10 dark:text-amber-200"><span>La grille a changé. Republie-la : les signatures portent sur ce que les autres voient.</span>{onRepublish && <Button size="sm" disabled={!!busy} onClick={() => { setBusy('pub'); onRepublish().catch((e) => setErr((e as Error).message)).finally(() => setBusy('')); }}>Republier</Button>}</div>}
      <ul className="divide-y divide-slate-100 dark:divide-slate-800">
        {lines.map((line) => {
          const ref = `${line.p.id}|${period}`;
          const digest = digests[line.p.id];
          const payer = found(sigs, 'payment', ref, 'payer');
          const orga = found(sigs, 'payment', ref, 'organizer');
          const who = seats.find((s) => s.seat === line.p.id);
          return (
            <li key={line.p.id} className="py-2 text-sm">
              <div className="flex items-center justify-between gap-2"><span className="font-medium">{line.p.name}</span><span>{line.amount > 0 ? fmt(line.amount, view.currency) : 'pas encore versé'}</span></div>
              {line.amount > 0 && (
                <div className="mt-1 space-y-1 text-xs">
                  <div>Celui qui a versé : <Status text={labelOf(payer, digest)} /></div>
                  <div>Organisateur : <Status text={labelOf(orga, digest)} /></div>
                  {!stale && digest && mine === line.p.id && !fresh(payer, digest) && <Button size="sm" disabled={!!busy} onClick={() => sign('payment', ref, 'payer', digest)}>Signer mon versement</Button>}
                  {!stale && digest && owner && !fresh(orga, digest) && <Button size="sm" disabled={!!busy} onClick={() => sign('payment', ref, 'organizer', digest)}>Signer en organisateur</Button>}
                </div>
              )}
              {owner && who && <div className="mt-1 text-xs text-slate-500">{who.email} a pris ce nom. <button className="text-rose-600 hover:underline" disabled={!!busy} onClick={() => release(who.seat)}>Retirer</button></div>}
            </li>
          );
        })}
      </ul>
      <div className="mt-3 space-y-2 text-sm">
        <div>Clôture du tour : <Status text={labelOf(monthSig, digests.month)} /></div>
        {owner && !fresh(monthSig, digests.month) && (blockers.length
          ? <p className="text-xs text-slate-500">{blockers.join(' · ')}</p>
          : <Button size="sm" disabled={!!busy || !digests.month || !!stale} onClick={() => { if (digests.month) sign('month', period, 'organizer', digests.month); }}>Clôturer le tour</Button>)}
      </div>
      {!!order.length && (
        <div className="mt-3 flex flex-wrap items-end gap-2">
          <Field label="Je suis" className="min-w-40 flex-1"><Select value={pick} onChange={(e) => setPick(e.target.value)} options={order.map((p) => ({ value: p.id, label: p.name }))} /></Field>
          <Button size="sm" disabled={!!busy || !pick} onClick={claim}>C'est moi</Button>
          {mine && <span className="pb-2 text-xs text-slate-500">Tu signes pour {order.find((p) => p.id === mine)?.name ?? 'toi'}</span>}
        </div>
      )}
      <p className="mt-3 text-xs text-slate-500">Signer confirme le versement tel qu'il est affiché. Si le montant change, il faudra signer à nouveau. Le serveur ne voit pas les montants.</p>
    </Card>
  );
}

export function TontineSignMount({ c }: { c: Cotisation }) {
  const { s } = useData();
  const [remote, setRemote] = useState<{ view: TontineView; owner: boolean; mySeat: string | null; claims: Claim[] } | null>(null);
  const [err, setErr] = useState('');
  const local = useMemo(() => toView(c, s.cotisPayments, s.cotisExpenses), [c, s.cotisPayments, s.cotisExpenses]);
  async function load() {
    if (!c.shareId || !c.shareKey) return;
    try {
      const info = await readBoard(c.shareId);
      const opened = openShared(c.shareKey, info.payload);
      if (opened.kind !== 'tontine') throw new Error('Ce suivi n\'est pas une tontine.');
      setRemote({ view: opened.view, owner: info.owner, mySeat: info.mySeat, claims: info.claims });
      setErr('');
    } catch (e) { setErr((e as Error).message); }
  }
  useEffect(() => {
    load();
    return onSharePublished((id) => { if (id === c.shareId) load(); });
  }, [c.shareId]); // eslint-disable-line
  if (!c.shareId || !c.shareKey) return null;
  if (err && !remote) return <Card title="Validation"><p className="text-sm text-rose-600">{err}</p></Card>;
  if (!remote) return <Card title="Validation"><p className="text-sm text-slate-500">Chargement des signatures…</p></Card>;
  const stale = gridKey(local) !== gridKey(remote.view);
  return (
    <TontineSigns boardId={c.shareId} view={remote.view} owner={remote.owner} mySeat={remote.mySeat} claims={remote.claims} stale={stale}
      onRepublish={async () => { await publishCotisation(c, { notify: true }); await load(); }} />
  );
}

export function DebtSigns({ boardId, view, owner, ownerSeat, mySeat, stale, onRepublish }: {
  boardId: string; view: DebtView; owner: boolean; ownerSeat: string; mySeat: string | null;
  stale?: boolean; onRepublish?: () => Promise<void>;
}) {
  const ownerRole = ownerSeat === 'creditor' ? 'creditor' : 'debtor';
  const other = ownerRole === 'debtor' ? 'creditor' : 'debtor';
  const [mine, setMine] = useState<string | null>(mySeat);
  const [sigs, setSigs] = useState<Sig[]>([]);
  const [digests, setDigests] = useState<Record<string, string>>({});
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState('');
  const myRole = owner ? ownerRole : (mine === 'debtor' || mine === 'creditor' ? mine : null);
  useEffect(() => setMine(mySeat), [mySeat, boardId]);
  useEffect(() => {
    let stop = false;
    listSignatures(boardId).then((rows) => { if (!stop) setSigs(rows); }).catch((e) => { if (!stop) setErr((e as Error).message); });
    return () => { stop = true; };
  }, [boardId, view.publishedAt]);
  useEffect(() => {
    let stop = false;
    (async () => {
      const next: Record<string, string> = {};
      for (const m of view.movements) next[m.id] = await digestOf(repaymentBody(m.id, m.date, m.amount));
      if (!stop) setDigests(next);
    })();
    return () => { stop = true; };
  }, [view]);
  async function reload() { setSigs(await listSignatures(boardId)); }
  async function sign(ref: string, role: 'debtor' | 'creditor', digest: string) {
    setBusy(ref + role); setErr('');
    try { await signLine(boardId, { kind: 'repayment', ref, role, digest }); await reload(); }
    catch (e) { setErr((e as Error).message); }
    finally { setBusy(''); }
  }
  const paid = sum(view.movements.map((m) => m.amount));
  const side = (role: 'debtor' | 'creditor') => role === 'debtor' ? 'Celui qui doit' : 'Celui qui reçoit';
  return (
    <Card title="Signatures des remboursements" subtitle="Les deux personnes signent chaque versement. La notification dans le compte ne contient pas le montant.">
      {err && <p className="mb-2 text-sm text-rose-600">{err}</p>}
      <div className="mb-3 grid grid-cols-3 gap-3 text-sm"><div>Initial<br /><b>{fmt(view.initialAmount, view.currency)}</b></div><div>Remboursé<br /><b>{fmt(paid, view.currency)}</b></div><div>Reste<br /><b>{fmt(Math.max(0, view.initialAmount - paid), view.currency)}</b></div></div>
      {stale && <div className="mb-3 flex flex-wrap items-center gap-2 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:bg-amber-500/10 dark:text-amber-200"><span>Un remboursement n'est pas encore publié.</span>{onRepublish && <Button size="sm" disabled={!!busy} onClick={() => { setBusy('pub'); onRepublish().catch((e) => setErr((e as Error).message)).finally(() => setBusy('')); }}>Republier</Button>}</div>}
      {!owner && mine !== other && <Button size="sm" disabled={!!busy} onClick={async () => { setBusy('claim'); setErr(''); try { await claimSeat(boardId, other); setMine(other); } catch (e) { setErr((e as Error).message); } finally { setBusy(''); } }}>{other === 'creditor' ? "Je suis la personne à qui on doit cet argent" : "Je suis la personne qui doit cet argent"}</Button>}
      {myRole === 'debtor' || myRole === 'creditor' ? <p className="mb-2 text-xs text-slate-500">Tu signes en tant que {side(myRole).toLowerCase()}.</p> : null}
      {(view.corrections?.length ?? 0) > 0 && <div className="mb-3 rounded-xl bg-amber-50 p-3 dark:bg-amber-500/10"><Corrections list={view.corrections!} /></div>}
      {!view.movements.length && <p className="text-sm text-slate-500">Aucun remboursement pour l'instant.</p>}
      <ul className="divide-y divide-slate-100 dark:divide-slate-800">
        {view.movements.map((m) => {
          const digest = digests[m.id];
          const debtor = found(sigs, 'repayment', m.id, 'debtor');
          const creditor = found(sigs, 'repayment', m.id, 'creditor');
          return (
            <li key={m.id} className="py-2 text-sm">
              <div className="flex items-center justify-between gap-2"><span>{fmtDate(m.date)}{m.note ? ` · ${m.note}` : ''}</span><b>{fmt(m.amount, view.currency)}</b></div>
              <div className="mt-1 space-y-1 text-xs">
                <div>{side('debtor')} : <Status text={labelOf(debtor, digest)} /></div>
                <div>{side('creditor')} : <Status text={labelOf(creditor, digest)} /></div>
                {!stale && digest && myRole && !fresh(myRole === 'debtor' ? debtor : creditor, digest) && (
                  <Button size="sm" disabled={!!busy} onClick={() => sign(m.id, myRole, digest)}>Signer ce remboursement</Button>
                )}
              </div>
            </li>
          );
        })}
      </ul>
      <p className="mt-3 text-xs text-slate-500">Signer confirme que tu as vu ce remboursement et que tu es d'accord. Si le montant change, il faudra signer à nouveau.</p>
    </Card>
  );
}

export function DebtSignMount({ d }: { d: Debt }) {
  const { s } = useData();
  const ui = useUI();
  const [remote, setRemote] = useState<{ view: DebtView; owner: boolean; ownerSeat: string; mySeat: string | null } | null>(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  async function load() {
    if (!d.shareId || !d.shareKey) { setRemote(null); return; }
    try {
      const info = await readBoard(d.shareId);
      const opened = openShared(d.shareKey, info.payload);
      if (opened.kind !== 'debt') throw new Error('Ce suivi n\'est pas une dette.');
      setRemote({ view: opened.view, owner: info.owner, ownerSeat: info.ownerSeat, mySeat: info.mySeat });
      setErr('');
    } catch (e) { setErr((e as Error).message); }
  }
  useEffect(() => {
    load();
    return onSharePublished((id) => { if (id === d.shareId) load(); });
  }, [d.shareId]); // eslint-disable-line
  let moveErr = '';
  let localKey = '';
  try {
    const moves = debtMovements(d, s.txs, s.accounts, s.settings.mainCurrency, s.rates);
    localKey = JSON.stringify(moves.map((m) => [m.id, m.date, m.amount]));
  } catch (e) { moveErr = (e as Error).message; }
  const stale = !!remote && localKey !== JSON.stringify(remote.view.movements.map((m) => [m.id, m.date, m.amount]));

  if (!d.shareId || !d.shareKey) {
    return (
      <div className="mt-4 space-y-2 text-sm">
        <p>Invite la personne concernée. Avec un compte, elle suit chaque remboursement et reçoit une notification quand tu en enregistres un. Vous signez tous les deux. Le message ne contient pas le montant.</p>
        {err && <p className="text-rose-600">{err}</p>}
        <Button variant="primary" disabled={busy} onClick={async () => { setBusy(true); setErr(''); try { await enableDebtShare(d); ui.toast('Suivi activé'); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); } }}>Activer le suivi</Button>
      </div>
    );
  }
  return (
    <div className="mt-4 space-y-3">
      <Field label="Lien à envoyer"><Input readOnly value={shareLink(d.shareId, d.shareKey)} onFocus={(e) => e.target.select()} /></Field>
      <div className="flex flex-wrap gap-2">
        <Button onClick={() => navigator.clipboard.writeText(shareLink(d.shareId!, d.shareKey!)).then(() => ui.toast('Lien copié'))}>Copier le lien</Button>
        <a className="inline-flex h-11 items-center rounded-xl bg-[#25d366] px-4 text-sm font-bold text-white" target="_blank" rel="noreferrer"
          href={`https://wa.me/${(d.phone ?? '').replace(/\D/g, '')}?text=${encodeURIComponent(`Bonjour ${d.person}, voici le suivi de notre dette sur FinPilot : ${shareLink(d.shareId!, d.shareKey!)}`)}`}>WhatsApp</a>
        <Button variant="ghost" disabled={busy} onClick={async () => { setBusy(true); try { await disableDebtShare(d); setRemote(null); ui.toast('Suivi coupé'); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); } }}>Couper le suivi</Button>
      </div>
      {d.phone && <p className="text-xs text-slate-500">{d.invitedPhone === d.phone ? 'Invitation déposée pour ce numéro. ' : ''}Si {d.person} a FinPilot avec ce numéro vérifié, l'invitation l'attend dans l'application. Envoie quand même le lien.</p>}
      {moveErr && <p className="text-sm text-rose-600">{moveErr}</p>}
      {err && <p className="text-sm text-rose-600">{err}</p>}
      {remote && (
        <DebtSigns boardId={d.shareId} view={remote.view} owner={remote.owner} ownerSeat={remote.ownerSeat} mySeat={remote.mySeat} stale={stale || !!moveErr}
          onRepublish={async () => { await publishDebt(d, { notify: true }); await load(); }} />
      )}
    </div>
  );
}
