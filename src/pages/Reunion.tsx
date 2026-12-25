/**
 * Mode Réunion de tontine : Pito appelle chaque membre, note qui est là et qui a payé, puis lit le résumé à tous.
 * Les versements entrent dans la tontine à la fin (« Pito, c'est fini » ou « Enregistrer »), pas au fil des réponses.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { useNavigate } from 'react-router-dom';
import { Check, Megaphone, SkipForward, Users, Volume2, Wallet } from 'lucide-react';
import { db, nowIso, uid } from '../db/db';
import { convertBetween, executeOccurrence, remove, save } from '../db/repo';
import { useData } from '../state';
import { publishCotisation } from '../sync/tontine';
import { fmtDate, today } from '../engine/date';
import { fmt } from '../engine/money';
import { pendingOccurrences } from '../engine/recurrence';
import { splitCalls } from '../engine/commerce';
import { meetingSheet } from '../engine/sheet';
import { readControl } from '../engine/modes';
import { beneficiary, findMember, meetingLines, paidFor, parseAnswer, rollOrder, rounds, sumMeeting, type Mark, type Meeting } from '../engine/meeting';
import { norm } from '../engine/voice';
import { ASSISTANT_NAME, WAKE } from '../voice/speech';
import { useAttentive } from '../voice/useAttentive';
import { SheetModal } from '../ui/SheetExport';
import { ModeCard } from '../ui/ModeCard';
import { Badge, Button, Card, cx, Empty, Field, haptic, Modal, Money, MoneyInput, PageHeader, Select, Stat, useUI } from '../ui/ui';
import type { Cotisation, CotisPayment, Participant } from '../engine/types';

/** Silence après une question : Pito répète une fois, puis passe au suivant. */
const SILENCE_MS = 9000;

export default function Reunion() {
  const { s, L } = useData();
  const nav = useNavigate();
  const list = s.cotisations.filter((c) => !c.archived && c.participants.length > 0);
  const [cid, setCid] = useState<string | null>(null);
  const c = list.find((x) => x.id === cid) ?? list[0];
  if (!c) return (
    <div><PageHeader title="Réunion de tontine" subtitle={`${ASSISTANT_NAME} fait l'appel et note qui a payé.`} />
      <Card><Empty icon={<Users size={36} />} title="Pas encore de tontine" text="Crée d'abord ta tontine avec ses membres. Ensuite, Pito pourra faire l'appel." action={<Button variant="primary" onClick={() => nav('/cotisations')}>Créer une tontine</Button>} /></Card></div>
  );
  return <Room key={c.id} c={c} list={list} onPick={setCid} refDay={L.ref} />;
}

function Room({ c, list, onPick, refDay }: { c: Cotisation; list: Cotisation[]; onPick: (id: string) => void; refDay: string }) {
  const { s, L } = useData();
  const ui = useUI();
  const meetings = useLiveQuery(() => db.meetings.toArray(), []);
  const pays = s.cotisPayments;
  const turn = useMemo(() => rounds(c, pays, refDay), [c, pays, refDay]);
  const [chosen, setChosen] = useState<string | null>(null);
  const current = (meetings ?? []).filter((m) => m.cotisationId === c.id && m.status === 'open').sort((x, y) => y.at.localeCompare(x.at))[0];
  const period = chosen ?? current?.period ?? turn.pick;
  const meeting = (meetings ?? []).find((m) => m.cotisationId === c.id && m.status === 'open' && m.period === period);
  const past = (meetings ?? []).filter((m) => m.cotisationId === c.id && m.status === 'saved').sort((x, y) => y.at.localeCompare(x.at));
  const marks = meeting?.marks ?? {};
  const sum = sumMeeting({ marks, period }, c, pays);
  const order = rollOrder(c);
  const ben = beneficiary(c, period);
  const [part, setPart] = useState<Participant | null>(null);
  const [saving, setSaving] = useState(false);
  const [readOut, setReadOut] = useState(false);
  const [out, setOut] = useState<Meeting | null>(null);
  const isMe = (p: Participant) => p.id === c.myParticipantId || norm(p.name) === 'moi';
  const left = (pid: string) => Math.max(0, c.amount - paidFor(pays, c, pid, period));

  // ---------------------------------------------------------------- notes de la réunion
  const openMeeting = async (): Promise<Meeting | undefined> => (await db.meetings.toArray()).find((m) => m.cotisationId === c.id && m.status === 'open' && m.period === period);
  /** Gardé tout de suite : rien n'est perdu si le téléphone s'éteint. */
  async function mark(pid: string, k: Mark) {
    const m = (await openMeeting()) ?? { id: uid(), cotisationId: c.id, period, day: today(), at: nowIso(), marks: {}, status: 'open' as const, createdAt: nowIso() };
    await db.meetings.put({ ...m, marks: { ...m.marks, [pid]: k }, updatedAt: nowIso() });
    setReadOut(false);
  }

  // ---------------------------------------------------------------- appel
  const [calling, setCalling] = useState<string | null>(null);
  const who = useRef<string | null>(null);
  const passed = useRef<Set<string>>(new Set());
  const again = useRef(false);
  const timer = useRef<number>();
  const [roll, setRoll] = useState(false);
  const setWho = (id: string | null) => { who.current = id; setCalling(id); };
  const a = useAttentive(hear, {
    onStart: () => { passed.current = new Set(); setRoll(true); },
    // Pendant l'appel, tout le monde parle : une fin sans « Pito » doit être nommée.
    ends: (e, named) => named || e === 'sure',
    onEnd: async () => {
      clearTimeout(timer.current); turnNo.current++; setWho(null);
      const m = await openMeeting();
      if (!m) return { empty: true, say: 'Rien n\'est noté pour cette réunion.' };
      const lines = meetingLines(m, c, pays, s.settings.userName).join(' ');
      if (a.locked()) return { done: false, say: `${lines} Pour garder ces versements, touche Enregistrer.` };
      await store();
      return { say: `Réunion enregistrée. ${lines}` };
    },
  });
  // L'appel commence quand l'écoute est lancée et que les notes sont chargées.
  useEffect(() => { if (roll && a.on && meetings) { setRoll(false); a.enqueue(() => next('')); } }, [roll, a.on, meetings]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => clearTimeout(timer.current), []);

  const turnNo = useRef(0);
  const wait = () => {
    clearTimeout(timer.current);
    const mine = ++turnNo.current;
    timer.current = window.setTimeout(() => a.enqueue(async () => {
      if (mine !== turnNo.current) return; // une réponse est arrivée entre-temps
      const p = c.participants.find((x) => x.id === who.current); if (!p || !a.isOn()) return;
      if (!again.current) { again.current = true; await question(p, ''); } else { passed.current.add(p.id); await next('Je passe.'); }
    }), SILENCE_MS);
  };
  async function question(p: Participant, before: string) {
    setWho(p.id);
    const due = left(p.id), some = due < c.amount;
    await a.say(`${before} ${isMe(p) ? `Et toi, as-tu payé ta part ?${some ? ` Reste ${fmt(due, c.currency)}.` : ''}` : `${p.name}. As-tu payé${some ? ` le reste ? ${fmt(due, c.currency)}.` : ' ?'}`}`.trim());
    if (who.current === p.id && a.isOn()) wait();
  }
  /** Membre suivant sans réponse ; à la fin, le résumé. */
  async function next(before: string) {
    if (!a.isOn()) return;
    again.current = false; clearTimeout(timer.current);
    const m = (await openMeeting())?.marks ?? {};
    const p = order.find((x) => left(x.id) > 0 && !passed.current.has(x.id) && (m[x.id]?.amount ?? null) === null);
    if (p) return question(p, before);
    setWho(null);
    await summary(`${before} L'appel est fini.`);
  }
  async function summary(before = '') {
    const m = { marks: (await openMeeting())?.marks ?? {}, period };
    setReadOut(true);
    await a.say([before, ...meetingLines(m, c, pays, s.settings.userName), a.locked() ? 'Pour garder ces versements, touche Enregistrer.' : 'Pour enregistrer, dis : Pito, c\'est fini.'].filter(Boolean).join(' '));
  }
  async function answer(text: string, pid: string, called: boolean): Promise<boolean> {
    const p = c.participants.find((x) => x.id === pid)!;
    const r = parseAnswer(text, left(pid), c.currency);
    if (!r) return false;
    clearTimeout(timer.current); turnNo.current++;
    if (r.type === 'repeat') { if (called) await question(p, ''); return true; }
    if (r.type === 'skip') { if (called) { passed.current.add(pid); await next(''); } return true; }
    await mark(pid, { here: r.here, amount: r.amount }); haptic('ok');
    if (r.amount === null) { setWho(pid); clearTimeout(timer.current); await a.say(`${isMe(p) ? 'Toi' : p.name}, combien as-tu payé ?`); again.current = true; wait(); return true; }
    const said = r.amount > 0 ? `${fmt(r.amount, c.currency)}, noté.` : r.here ? 'Noté, pas encore payé.' : 'Noté, absent.';
    if (called) await next(said);
    else { await a.say(`${p.name} : ${said}`); const w = c.participants.find((x) => x.id === who.current); if (w) await question(w, ''); }
    return true;
  }
  async function hear(heard: string) {
    const { before, calls } = splitCalls(heard, WAKE);
    for (const c1 of calls) {
      const ctl = readControl(c1);
      if (ctl === 'pause') { stop(); return; }
      if (/\b(?:resume|bilan|total)\b/.test(norm(c1))) { clearTimeout(timer.current); setWho(null); await summary(); return; }
      if (/\b(?:appel|reprends|continue)\b/.test(norm(c1))) { passed.current = new Set(); await next(''); return; }
      if (await talk(c1)) return;
      if (c1) return false;
    }
    if (before) await talk(before);
  }
  async function talk(text: string): Promise<boolean> {
    const hit = findMember(text, c.participants.filter((p) => !isMe(p)));
    // « Koffi a payé 5 000 », même si ce n'est pas son tour
    if (hit && hit.member.id !== who.current) {
      if (left(hit.member.id) <= 0) { await a.say(`${hit.member.name} a déjà payé.`); return true; }
      return answer(hit.rest, hit.member.id, false);
    }
    return who.current ? answer(hit ? hit.rest : text, who.current, true) : false;
  }
  function stop() { clearTimeout(timer.current); setWho(null); a.stop(); }

  // ---------------------------------------------------------------- enregistrement
  async function store() {
    if (saving) return;
    const m = await openMeeting(); if (!m) return;
    setSaving(true);
    try {
      const day = today();
      for (const p of order) {
        const amount = m.marks[p.id]?.amount ?? 0;
        // Un numéro fixe par versement : recommencer après une coupure ne note rien deux fois.
        const id = `${m.id}|${p.id}`;
        if (amount <= 0 || (p.id === c.myParticipantId && m.booked) || (await db.cotisPayments.get(id))) continue;
        if (p.id === c.myParticipantId) {
          // Ma part sort aussi de mon compte, comme avec « Payer ma part ».
          const rule = s.rules.find((r) => r.cotisationId === c.id && r.active);
          const due = rule && pendingOccurrences([rule], s.occurrences, period, period, 0, period).find((o) => o.date === period);
          if (rule && due) {
            await executeOccurrence(rule, period, { amount: await convertBetween(amount, c.currency, L.accCur(rule.accountId)), actualDate: day, accountId: rule.accountId, note: 'Réunion de tontine' });
            m.booked = true; await db.meetings.put({ ...m, updatedAt: nowIso() });
            continue;
          }
        }
        await save('cotisPayments', { id, cotisationId: c.id, participantId: p.id, period, amount, date: day, note: 'Réunion de tontine' } as CotisPayment, `Versement de ${p.name} à la réunion`);
      }
      await save('meetings', { ...m, status: 'saved' as const }, `Réunion : ${c.name}`);
      if (c.shareId) await publishCotisation(c, { notify: true }).catch(() => ui.toast('Versements enregistrés. Le suivi en ligne n\'a pas pu être mis à jour.', 'err'));
      setChosen(null); setReadOut(false);
    } catch (e) { ui.toast((e as Error).message || 'La réunion n\'a pas pu être enregistrée. Réessaie.', 'err'); throw e; } finally { setSaving(false); }
  }
  async function drop() {
    if (!meeting || !(await ui.confirm({ title: 'Effacer cette réunion ?', text: 'Les réponses notées aujourd\'hui seront perdues. Les versements déjà dans la tontine ne changent pas.', danger: true, confirmLabel: 'Effacer' }))) return;
    stop(); await remove('meetings', meeting.id, 'Réunion effacée');
  }

  const now = c.participants.find((p) => p.id === calling);
  return (
    <div>
      <PageHeader title="Réunion de tontine" subtitle={`${ASSISTANT_NAME} fait l'appel, note qui a payé, puis lit le résumé à tous.`} />
      <ModeCard id="reunion" a={a} onStop={stop} sheet={meetingSheet(meeting, c, pays)} startLabel={meeting ? 'Reprendre l\'appel' : 'Commencer l\'appel'}
        note={`Pose le téléphone au milieu. Préviens les membres que ${ASSISTANT_NAME} écoute.`}
        tips={<>
          <li>{ASSISTANT_NAME} appelle chaque membre. On répond <b>« oui »</b>, <b>« 2 000 »</b>, <b>« pas encore »</b> ou <b>« absent »</b>.</li>
          <li>À tout moment : <b>« Koffi a payé 5 000 »</b>.</li>
          <li>Pour entendre le résumé : <b>« {ASSISTANT_NAME}, le résumé »</b>. Pour enregistrer : <b>« {ASSISTANT_NAME}, c'est fini »</b>.</li>
        </>}>
        {now ? (
          <>
            <p className="text-sm text-slate-600 dark:text-slate-300">J'appelle</p>
            <p className="text-2xl font-extrabold">{isMe(now) ? 'Toi' : now.name}</p>
            <p className="text-sm text-slate-600 dark:text-slate-300">Part à payer : {fmt(left(now.id), c.currency)}</p>
            <div className="mt-4 grid grid-cols-3 gap-2">
              <Button variant="primary" onClick={() => a.enqueue(async () => { await mark(now.id, { here: true, amount: left(now.id) }); await next(''); })}>Payé</Button>
              <Button onClick={() => a.enqueue(async () => { await mark(now.id, { here: false, amount: 0 }); await next(''); })}>Absent</Button>
              <Button icon={<SkipForward size={16} />} onClick={() => a.enqueue(async () => { passed.current.add(now.id); await next(''); })}>Passer</Button>
            </div>
          </>
        ) : <p className="text-base font-bold">{readOut ? 'L\'appel est fini.' : 'Un instant…'}</p>}
      </ModeCard>

      <div className="mb-4 grid sm:grid-cols-2 gap-3">
        <Field label="Tontine"><Select value={c.id} disabled={a.on} options={list.map((x) => ({ value: x.id, label: x.name }))} onChange={(e) => onPick(e.target.value)} /></Field>
        <Field label="Tour"><Select value={period} disabled={a.on} options={[...new Set([...turn.list, period])].map((d) => ({ value: d, label: fmtDate(d, 'long') }))} onChange={(e) => setChosen(e.target.value)} /></Field>
      </div>
      <div className="mb-4 grid grid-cols-2 gap-3">
        <Stat label="Reçu aujourd'hui" value={fmt(sum.now, c.currency)} hint={`ce tour : ${fmt(sum.now + sum.before, c.currency)} sur ${fmt(c.amount * c.participants.length, c.currency)}`} tone="brand" icon={<Wallet size={15} />} />
        <Stat label="Ont payé" value={`${sum.full.length} sur ${c.participants.length}`} hint={ben ? `tour de ${isMe(ben) ? 'toi' : ben.name}` : undefined} icon={<Users size={15} />} />
      </div>

      <Card title="Les membres" subtitle="Tu peux aussi répondre à la main." pad={false} className="mb-4">
        <ul className="divide-y divide-slate-100 px-4 pb-2 sm:px-5 dark:divide-slate-800">{order.map((p) => {
          const k = marks[p.id], due = left(p.id);
          return (
            <li key={p.id} className={cx('py-3', calling === p.id && 'rounded-xl bg-brand-50 px-2 dark:bg-brand-500/10')}>
              <div className="flex items-center justify-between gap-2"><span className="min-w-0 truncate text-sm font-bold">{p.name}</span>
                {due <= 0 ? <Badge tone="green"><Check size={12} />Déjà payé</Badge>
                  : k?.amount ? <span className="flex items-center gap-2">{!k.here && <Badge>Absent</Badge>}<Badge tone={k.amount >= due ? 'green' : 'amber'}>{k.amount >= due ? 'Payé' : 'En partie'}</Badge><Money v={k.amount} cur={c.currency} className="text-sm font-bold" /></span>
                  : k?.here === false ? <Badge>Absent</Badge> : k?.amount === 0 ? <Badge tone="red">Pas payé</Badge> : <span className="text-xs text-slate-500">{k?.here ? 'Présent' : 'Pas de réponse'}</span>}</div>
              {due > 0 && <div className="mt-2 flex flex-wrap gap-2">
                <Button size="sm" variant={k?.amount && k.amount >= due ? 'primary' : 'secondary'} onClick={() => void mark(p.id, { here: k?.here ?? true, amount: due })}>Payé</Button>
                <Button size="sm" onClick={() => setPart(p)}>Une partie</Button>
                <Button size="sm" onClick={() => void mark(p.id, { here: true, amount: 0 })}>Pas payé</Button>
                <Button size="sm" onClick={() => void mark(p.id, { here: false, amount: 0 })}>Absent</Button>
              </div>}
            </li>
          );
        })}</ul>
      </Card>

      {meeting && (
        <Card title="Résumé" className="mb-4">
          <div className="space-y-1 text-sm">{meetingLines({ marks, period }, c, pays, s.settings.userName).map((l) => <p key={l}>{l}</p>)}</div>
          <Button variant="primary" className="mt-4 h-14 w-full text-base" icon={<Check size={18} />} disabled={saving} onClick={() => { stop(); void store().then(() => ui.toast('Réunion enregistrée. Les versements sont dans la tontine.')).catch(() => {}); }}>{saving ? 'Enregistrement…' : 'Enregistrer la réunion'}</Button>
          <div className="mt-2 grid grid-cols-2 gap-2">{a.on && <Button icon={<Volume2 size={16} />} onClick={() => a.enqueue(() => { clearTimeout(timer.current); setWho(null); return summary(); })}>Lire à tous</Button>}<Button variant="ghost" onClick={() => void drop()}>Effacer</Button></div>
          <p className="mt-2 text-xs text-slate-500">Les versements entrent dans la tontine quand tu enregistres la réunion.{c.shareId ? ' Les membres qui suivent la tontine seront prévenus.' : ''}</p>
        </Card>
      )}
      {past.length > 0 && <Card title="Réunions passées" subtitle="Touche une réunion pour l'exporter."><ul className="space-y-2 text-sm">{past.slice(0, 6).map((m) => { const v = Object.values(m.marks); return <li key={m.id}><button className="flex w-full justify-between gap-3 py-1 text-left" onClick={() => setOut(m)}><span className="flex items-center gap-2"><Megaphone size={15} className="text-slate-500" />{fmtDate(m.day, 'long')}<span className="text-slate-500">{v.filter((k) => k.here).length} présents</span></span><Money v={v.reduce((t, k) => t + (k.amount ?? 0), 0)} cur={c.currency} /></button></li>; })}</ul></Card>}
      {out && <SheetModal doc={meetingSheet(out, c, pays.filter((x) => !x.id.startsWith(`${out.id}|`) && !(out.booked && x.participantId === c.myParticipantId && x.period === out.period && x.date === out.day)))!} onClose={() => setOut(null)} />}
      {part && <PartForm p={part} due={left(part.id)} currency={c.currency} was={marks[part.id]?.amount ?? null} onClose={() => setPart(null)} onOk={(v) => { void mark(part.id, { here: marks[part.id]?.here ?? true, amount: v }); setPart(null); }} />}
    </div>
  );
}

function PartForm({ p, due, currency, was, onOk, onClose }: { p: Participant; due: number; currency: string; was: number | null; onOk: (v: number) => void; onClose: () => void }) {
  const [v, setV] = useState<number | null>(was);
  return (
    <Modal open onClose={onClose} title={p.name} footer={<Button variant="primary" disabled={!v} onClick={() => v && onOk(v)}>Noter</Button>}>
      <Field label="Montant versé" hint={`Part à payer : ${fmt(due, currency)}`}><MoneyInput value={v} currency={currency} fixedCurrency autoFocus onChange={setV} /></Field>
    </Modal>
  );
}
