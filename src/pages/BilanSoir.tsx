/** Mode Bilan du soir : Pito pose quelques questions, et la journée entre dans les comptes. */
import { useEffect, useRef, useState } from 'react';
import { ArrowDownLeft, ArrowUpRight, Check, Plus, Trash2 } from 'lucide-react';
import { uid } from '../db/db';
import { activeProfile } from '../db/profiles';
import { convertBetween, goalMovement, newTx, save } from '../db/repo';
import { useData, useOptions } from '../state';
import { today } from '../engine/date';
import { fmt, toMinor } from '../engine/money';
import { splitCalls } from '../engine/commerce';
import { alreadyNoted, nothingMore, parseDay, type DayItem } from '../engine/evening';
import { daySheet } from '../engine/sheet';
import { readControl } from '../engine/modes';
import { extractAmount } from '../engine/voice';
import { plain } from '../engine/spoken';
import { ASSISTANT_NAME, WAKE } from '../voice/speech';
import { useAttentive } from '../voice/useAttentive';
import { ModeCard } from '../ui/ModeCard';
import { Badge, Button, Card, Empty, Field, haptic, Input, Modal, Money, MoneyInput, PageHeader, Select, Toggle, useUI } from '../ui/ui';

type Line = DayItem & { id: string; keep: boolean };
type Step = 'in' | 'out' | 'more' | 'save' | 'end';
const ASK: Record<Exclude<Step, 'end'>, string> = {
  in: 'Combien d\'argent as-tu reçu aujourd\'hui, et de quoi ?',
  out: 'Qu\'est-ce que tu as dépensé ? Dis chaque chose avec son prix.',
  more: 'Tu n\'oublies rien ? Transport, crédit téléphone, cadeau ?',
  save: 'As-tu mis de l\'argent de côté ?',
};
/** Lignes pas encore enregistrées : elles restent si on va voir une autre page. */
let kept: { key: string; lines: Line[]; aside: number | null } | null = null;
/** Après une réponse, le temps d'ajouter autre chose ; sans aucune réponse, Pito passe. */
const NEXT_MS = 5000, SILENCE_MS = 12000;

export default function BilanSoir() {
  const { s, L, main } = useData();
  const o = useOptions();
  const ui = useUI();
  const day = today();
  const key = `${activeProfile().id}|${day}`;
  const before = kept?.key === key ? kept : null;
  const [lines, setLines] = useState<Line[]>(before?.lines ?? []);
  const lref = useRef<Line[]>(lines);
  const goals = s.goals.filter((g) => !g.archived);
  const [goalId, setGoalId] = useState(goals[0]?.id ?? '');
  const [aside, setAside] = useState<number | null>(before?.aside ?? null);
  const asideRef = useRef<number | null>(aside);
  const keepDay = () => { kept = { key, lines: lref.current, aside: asideRef.current }; };
  const put = (l: Line[]) => { lref.current = l; setLines(l); keepDay(); };
  const putAside = (v: number | null) => { asideRef.current = v; setAside(v); keepDay(); };
  const [acc, setAcc] = useState('');
  const account = acc || (o.accounts.find((x) => s.accounts.find((y) => y.id === x.value)?.type === 'especes') ?? o.accounts[0])?.value || '';
  const [edit, setEdit] = useState<Line | null>(null);
  const [busy, setBusy] = useState(false);
  const noted = s.txs.filter((t) => t.date === day && (t.kind === 'income' || t.kind === 'expense') && !t.adjustment);
  const total = (l: Line[], k: DayItem['kind']) => l.reduce((t, i) => t + (i.keep && i.kind === k ? i.amount : 0), 0);

  // ---------------------------------------------------------------- questions
  const [step, setStep] = useState<Step | null>(null);
  const sref = useRef<Step | null>(null);
  const steps: Step[] = ['in', 'out', 'more', ...(goals.length ? ['save' as const] : []), 'end'];
  const go = (x: Step | null) => { sref.current = x; setStep(x); };
  const timer = useRef<number>();
  const a = useAttentive(hear, {
    onStart: () => a.enqueue(() => ask('in')),
    onEnd: async () => {
      clearTimeout(timer.current); go('end');
      const l = lref.current, side = asideRef.current;
      if (!l.length && !side) { go(null); return { empty: true, say: 'Rien à noter aujourd\'hui. Bonne nuit !' }; }
      const said = `Reçu, ${fmt(total(l, 'income'), main)}. Dépensé, ${fmt(total(l, 'expense'), main)}.${side ? ` Mis de côté, ${fmt(side, main)}.` : ''}${l.some((x) => !x.keep) ? ' Certaines lignes étaient déjà notées, je ne les ai pas comptées.' : ''}`;
      // « Seulement ma voix » : rien n'entre dans les comptes sans un geste.
      if (a.locked() || !account) return { done: false, say: `Voici ta journée. ${said} Touche Enregistrer.` };
      await store(); go(null);
      return { say: `Ta journée est enregistrée. ${said} Bonne nuit !` };
    },
  });
  useEffect(() => () => clearTimeout(timer.current), []);
  const wait = (ms: number) => { clearTimeout(timer.current); timer.current = window.setTimeout(() => a.enqueue(() => (a.isOn() && sref.current && sref.current !== 'end' ? next() : undefined)), ms); };
  async function ask(x: Step, before = '') {
    clearTimeout(timer.current); go(x);
    if (x === 'end') { if (before) await a.say(before); a.finish(); return; }
    await a.say(`${before} ${ASK[x]}`.trim());
    if (sref.current === x) wait(SILENCE_MS);
  }
  const next = (before = '') => ask(steps[Math.min(steps.length - 1, steps.indexOf(sref.current ?? 'in') + 1)], before);
  async function hear(heard: string) {
    const { before, calls } = splitCalls(heard, WAKE);
    if (before) await talk(before);
    for (const c of calls) {
      const ctl = readControl(c);
      if (ctl === 'pause') { stop(); continue; }
      if (ctl === 'cancel') { put(lref.current.slice(0, -1)); ui.toast('Dernière ligne retirée', 'info'); continue; }
      await talk(c);
    }
  }
  async function talk(text: string) {
    const x = sref.current; if (!x || !text) return;
    if (x === 'end') return;
    if (x === 'save') {
      const n = extractAmount(plain(text), main);
      if (n) { putAside(toMinor(n.value, main)); haptic('ok'); return next('C\'est noté.'); }
      if (nothingMore(text)) return next();
      return;
    }
    const kind = x === 'in' ? 'income' : 'expense';
    const got = parseDay(text, kind, { main, categories: s.categories });
    if (got.length) {
      put([...lref.current, ...got.map((i) => ({ ...i, id: uid(), keep: !alreadyNoted(i, s.txs, day) }))]);
      haptic('ok'); wait(NEXT_MS); return;
    }
    if (nothingMore(text)) await next();
  }
  function stop() { clearTimeout(timer.current); a.stop(); go(null); }

  async function store() {
    if (busy || !account) return;
    setBusy(true);
    try {
      const cur = L.accCur(account), momo = s.accounts.find((x) => x.type === 'mobile' && !x.archived);
      for (const i of lref.current.filter((x) => x.keep)) {
        const to = i.pay === 'momo' && momo ? momo : { id: account, currency: cur };
        await save('txs', newTx({ kind: i.kind, amount: await convertBetween(i.amount, main, to.currency), accountId: to.id, date: day, label: i.label, categoryId: i.categoryId, notes: 'Bilan du soir' }), `Bilan du soir : ${i.label}`);
        // Retirée dès qu'elle est enregistrée : recommencer après une coupure ne la note pas deux fois.
        put(lref.current.filter((x) => x.id !== i.id));
      }
      const g = goals.find((x) => x.id === goalId);
      if (asideRef.current && g) { await goalMovement(g, await convertBetween(asideRef.current, main, g.currency), day, 'Bilan du soir', account); putAside(null); }
      put([]);
    } catch (e) { ui.toast((e as Error).message || 'Enregistrement impossible. Réessaie.', 'err'); throw e; } finally { setBusy(false); }
  }
  const sheet = daySheet(day, noted.map((t) => ({ kind: t.kind as 'income' | 'expense', label: t.label, category: s.categories.find((c) => c.id === t.categoryId)?.name, account: s.accounts.find((x) => x.id === t.accountId)?.name, amount: t.amount, currency: L.accCur(t.accountId), main: L.txMain(t) })), main);
  const i = total(lines, 'income'), e = total(lines, 'expense');
  const has = lines.some((l) => l.keep) || !!aside;

  return (
    <div>
      <PageHeader title="Bilan du soir" subtitle={`${ASSISTANT_NAME} te pose quelques questions, et ta journée est notée.`} />
      <ModeCard id="soir" a={a} sheet={sheet} onStop={stop} startLabel="Commencer le bilan"
        tips={<>
          <li>{ASSISTANT_NAME} pose une question, tu réponds : <b>« taxi 500, manger 1 000 »</b>.</li>
          <li>Rien à dire ? Réponds <b>« rien »</b>.</li>
          <li>À la fin, ou quand tu dis <b>« c'est tout bon »</b>, il enregistre et redit tout.</li>
        </>}>
        <p className="text-base font-bold">{step === 'end' ? 'Voici ta journée.' : step ? ASK[step] : 'Un instant…'}</p>
        {step && step !== 'end' && <Button className="mt-3 w-full" onClick={() => a.enqueue(() => next())}>Question suivante</Button>}
      </ModeCard>
      {noted.length > 0 && <p className="mb-4 rounded-2xl bg-slate-100 px-4 py-3 text-sm text-slate-600 dark:bg-white/5 dark:text-slate-300">Déjà noté aujourd'hui : {noted.slice(0, 4).map((t) => `${t.label} ${fmt(t.amount, L.accCur(t.accountId))}`).join(', ')}{noted.length > 4 ? ` et ${noted.length - 4} autres` : ''}.</p>}
      <Card title="Ta journée" pad={false} action={<><Button size="sm" icon={<Plus size={14} />} onClick={() => setEdit({ id: uid(), keep: true, kind: 'income', label: '', amount: 0, categoryId: 'divers' })}>Reçu</Button><Button size="sm" icon={<Plus size={14} />} onClick={() => setEdit({ id: uid(), keep: true, kind: 'expense', label: '', amount: 0, categoryId: 'divers' })}>Dépensé</Button></>}>
        {!lines.length && !aside ? <Empty icon={<Check size={32} />} title="Rien pour l'instant" text="Commence le bilan, ou ajoute tes lignes à la main." /> : (
          <div className="px-4 pb-4 sm:px-5">
            <ul className="divide-y divide-slate-100 dark:divide-slate-800">{lines.map((l) => (
              <li key={l.id}><button onClick={() => setEdit(l)} className="flex w-full items-center gap-3 py-3 text-left">
                <span className="text-slate-500">{l.kind === 'income' ? <ArrowDownLeft size={18} /> : <ArrowUpRight size={18} />}</span>
                <span className="min-w-0 flex-1"><span className="block truncate text-sm font-bold">{l.label}</span><span className="text-xs text-slate-500">{s.categories.find((c) => c.id === l.categoryId)?.name}</span></span>
                {!l.keep && <Badge tone="amber">Déjà noté</Badge>}
                <Money v={l.kind === 'income' ? l.amount : -l.amount} cur={main} className="text-sm font-bold" /></button></li>))}</ul>
            <dl className="mt-2 space-y-1 border-t border-slate-100 pt-3 text-sm dark:border-slate-800"><div className="flex justify-between"><dt>Reçu</dt><dd className="num font-bold">{fmt(i, main)}</dd></div><div className="flex justify-between"><dt>Dépensé</dt><dd className="num font-bold">{fmt(e, main)}</dd></div></dl>
            <div className="mt-4 space-y-3">
              {o.accounts.length ? <Field label="Compte utilisé" hint="Ce que tu dis payé par MoMo va sur ton compte Mobile Money."><Select value={account} options={o.accounts} onChange={(x) => setAcc(x.target.value)} /></Field> : <p className="text-sm">Crée d'abord un compte dans « Mon argent ».</p>}
              {goals.length > 0 && <div className="grid grid-cols-2 gap-3"><Field label="Mis de côté"><MoneyInput value={aside} currency={main} fixedCurrency onChange={putAside} /></Field><Field label="Pour"><Select value={goalId} options={goals.map((g) => ({ value: g.id, label: g.name }))} onChange={(x) => setGoalId(x.target.value)} /></Field></div>}
              <Button variant="primary" className="h-14 w-full text-base" icon={<Check size={18} />} disabled={!has || busy || !account} onClick={() => a.enqueue(async () => { await store(); ui.toast('Ta journée est enregistrée'); stop(); })}>Enregistrer ma journée</Button>
            </div>
          </div>
        )}
      </Card>
      {edit && <LineForm key={edit.id} line={edit} isNew={!lines.some((l) => l.id === edit.id)} currency={main} onClose={() => setEdit(null)} onDelete={() => { put(lines.filter((l) => l.id !== edit.id)); setEdit(null); }} onOk={(l) => { put(lines.some((x) => x.id === l.id) ? lines.map((x) => (x.id === l.id ? l : x)) : [...lines, l]); setEdit(null); }} />}
    </div>
  );
}

function LineForm({ line, isNew, currency, onOk, onDelete, onClose }: { line: Line; isNew: boolean; currency: string; onOk: (l: Line) => void; onDelete: () => void; onClose: () => void }) {
  const { s } = useData();
  const [l, setL] = useState(line);
  const cats = s.categories.filter((c) => !c.archived && (c.kind === l.kind || c.kind === 'both')).map((c) => ({ value: c.id, label: c.name, group: c.group }));
  return (
    <Modal open onClose={onClose} title={l.kind === 'income' ? 'Argent reçu' : 'Dépense'} footer={<>{!isNew && <Button variant="danger" icon={<Trash2 size={16} />} onClick={onDelete}>Retirer</Button>}<Button variant="primary" disabled={l.amount <= 0} onClick={() => onOk({ ...l, label: l.label.trim() || (l.kind === 'income' ? 'Revenu du jour' : 'Dépense du jour') })}>Valider</Button></>}>
      <div className="space-y-4"><Field label="Quoi"><Input value={l.label} onChange={(e) => setL({ ...l, label: e.target.value })} /></Field><Field label="Montant"><MoneyInput value={l.amount || null} currency={currency} fixedCurrency onChange={(v) => setL({ ...l, amount: v ?? 0 })} /></Field><Field label="Catégorie"><Select value={l.categoryId} options={cats} onChange={(e) => setL({ ...l, categoryId: e.target.value })} /></Field>{!isNew && <Toggle checked={l.keep} onChange={(v) => setL({ ...l, keep: v })} label="Compter cette ligne" />}</div>
    </Modal>
  );
}
