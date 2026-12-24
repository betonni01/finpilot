/** Payer sa part de cotisation directement au numéro qui encaisse, et confirmer côté organisateur. */
import { useEffect, useState } from 'react';
import { Check, Copy, Phone, X } from 'lucide-react';
import { Badge, Button, Field, Input, Modal, cx, useUI } from './ui';
import { fmt } from '../engine/money';
import { fmtDate } from '../engine/date';
import { OPERATORS, canDialUssd, ussdHref, prettyPhone, type Standing } from '../engine/standing';
import { digestOf } from '../engine/signDigest';
import { openJson, sealJson } from '../engine/tontineShare';
import { declRef, listSignatures, parseDeclRef, signLine, type Declared, type DeclaredAnswer, type Sig } from '../sync/board';
import type { Collect } from '../engine/types';

export function StandingPill({ s, currency, className }: { s: Standing; currency: string; className?: string }) {
  const tone = s.state === 'late' ? 'bg-rose-100 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300' : s.state === 'due' ? 'bg-amber-100 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300' : s.state === 'ahead' ? 'bg-sky-100 text-sky-800 dark:bg-sky-500/15 dark:text-sky-300' : 'bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300';
  const text = s.state === 'late' ? `En retard · ${fmt(s.owed, currency)}` : s.state === 'due' ? `À payer aujourd'hui` : s.state === 'ahead' ? `En avance · ${s.aheadBy} échéance${s.aheadBy > 1 ? 's' : ''}` : 'À jour';
  return <span className={cx('inline-flex items-center rounded-full px-2.5 py-1 text-xs font-bold', tone, className)}>{text}</span>;
}

export async function copy(text: string, ui: ReturnType<typeof useUI>, what: string) {
  try { await navigator.clipboard.writeText(text); ui.toast(`${what} copié.`); } catch { ui.toast(text, 'info'); }
}

/**
 * Fiche de paiement : le membre envoie l'argent lui-même avec son Mobile Money, au numéro choisi à l'ouverture.
 * FinPilot ne touche pas l'argent : il garde la trace et prévient le receveur, qui confirme.
 */
export function PayShareSheet({ open, onClose, collect, amount, currency, period, allowPartial, onDeclare }: {
  open: boolean; onClose: () => void; collect: Collect; amount: number; currency: string; period: string; allowPartial?: boolean;
  onDeclare: (d: { amount: number; momoRef?: string }) => Promise<void>;
}) {
  const ui = useUI();
  const [momoRef, setMomoRef] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (open) setMomoRef(''); }, [open]);
  const op = OPERATORS[collect.operator];
  const local = collect.phone.replace(/^\+229/, '');
  const major = String(currency === 'XOF' || currency === 'XAF' ? amount : amount / 100);
  async function done() {
    setBusy(true);
    try { await onDeclare({ amount, momoRef: momoRef.trim() || undefined }); ui.toast('C\'est noté. Le receveur est prévenu et va confirmer.'); onClose(); }
    catch (e) { ui.toast((e as Error).message, 'err'); }
    finally { setBusy(false); }
  }
  return (
    <Modal open={open} onClose={onClose} title="Payer ma part">
      <div className="space-y-4">
        <div className="rounded-3xl bg-linear-to-br from-brand-600 to-emerald-500 p-5 text-white">
          <div className="text-sm font-semibold opacity-90">Échéance du {fmtDate(period, 'long')}</div>
          <div className="num mt-1 text-4xl font-extrabold">{fmt(amount, currency)}</div>
          <div className="mt-3 text-sm opacity-95">à envoyer à <b>{collect.name}</b></div>
        </div>
        <ol className="space-y-3 text-sm">
          <li className="rounded-2xl bg-slate-50 p-3 dark:bg-white/5">
            <div className="mb-2 font-bold">1. Envoie l'argent avec ton Mobile Money</div>
            <div className="flex items-center gap-3">
              <span className="h-9 w-9 shrink-0 rounded-xl" style={{ background: op.color }} />
              <div className="min-w-0 flex-1"><div className="font-semibold">{op.label}</div><div className="num text-lg font-extrabold">{prettyPhone(collect.phone)}</div></div>
            </div>
            <div className="mt-3 grid grid-cols-2 gap-2">
              <Button size="sm" variant="soft" icon={<Copy size={14} />} onClick={() => copy(local, ui, 'Numéro')}>Copier le numéro</Button>
              <Button size="sm" variant="soft" icon={<Copy size={14} />} onClick={() => copy(major, ui, 'Montant')}>Copier le montant</Button>
            </div>
            <a href={`tel:${local}`} className="mt-2 flex items-center justify-center gap-2 rounded-xl py-2 text-xs font-semibold text-brand-700 dark:text-brand-300"><Phone size={13} />Appeler {collect.name} en cas de doute</a>
            {op.ussd && (canDialUssd()
              ? <a href={ussdHref(op.ussd)} className="mt-1 flex h-10 items-center justify-center gap-2 rounded-xl bg-white text-xs font-bold ring-1 ring-slate-200 dark:bg-panel dark:ring-white/10">Ouvrir le menu {op.label} <span className="num">{op.ussd}</span></a>
              : <p className="mt-1 text-center text-xs text-slate-500">Menu {op.label} : tape <b className="num">{op.ussd}</b></p>)}
            <p className="mt-2 text-xs text-slate-500">Fais le transfert depuis l'application {op.label} ou ce menu, puis vérifie le nom affiché avant de valider.</p>
            {collect.operator !== 'celtiis' && <p className="mt-2 text-xs text-slate-500">Ton compte est chez {collect.operator === 'mtn' ? 'Moov Money' : 'MTN MoMo'} ? Depuis le 2 novembre 2026, MTN MoMo et Moov Money s'envoient de l'argent entre eux (PI-SPI de la BCEAO) : rubrique « PI-SPI » dans l'appli, ou <span className="num">*880#</span> option 8 chez MTN, <span className="num">*855*6#</span> chez Moov. Gratuit jusqu'à 8 000 F par jour.</p>}
          </li>
          <li className="rounded-2xl bg-slate-50 p-3 dark:bg-white/5">
            <div className="mb-2 font-bold">2. Dis-le ici</div>
            <Field label="Référence du transfert (dans le SMS de confirmation)" hint="Facultatif, mais elle aide le receveur à retrouver ton paiement."><Input value={momoRef} onChange={(e) => setMomoRef(e.target.value.slice(0, 40))} placeholder="ex. 1234567890" /></Field>
          </li>
        </ol>
        {allowPartial === false && <p className="text-xs text-slate-500">Cette cotisation demande la part entière.</p>}
        <Button variant="primary" className="h-12 w-full" icon={<Check size={16} />} disabled={busy} onClick={done}>J'ai envoyé {fmt(amount, currency)}</Button>
      </div>
    </Modal>
  );
}

/** Déclarer un paiement direct sur le suivi partagé (membre). */
export async function declarePayment(boardId: string, key: string, pid: string, period: string, d: Declared) {
  const sealed = sealJson(key, d);
  await signLine(boardId, { kind: 'declared', ref: declRef(pid, period), role: 'payer', digest: await digestOf(d), sealed });
}

export interface DeclaredLine { pid: string; period: string; d: Declared; answer?: DeclaredAnswer; payer: Sig }
/** Les paiements déclarés d'un suivi, avec la réponse de l'organisateur. */
export async function readDeclared(boardId: string, key: string): Promise<DeclaredLine[]> {
  const sigs = await listSignatures(boardId);
  const out: DeclaredLine[] = [];
  for (const s of sigs) {
    if (s.kind !== 'declared' || s.role !== 'payer' || !s.sealed) continue;
    const at = parseDeclRef(s.ref);
    if (!at) continue;
    try {
      const d = openJson(key, s.sealed) as Declared;
      const a = sigs.find((x) => x.kind === 'declared' && x.role === 'organizer' && x.ref === s.ref && x.sealed);
      let answer: DeclaredAnswer | undefined;
      if (a?.sealed) { try { const v = openJson(key, a.sealed) as DeclaredAnswer; if (a.signedAt >= s.signedAt) answer = v; } catch { /* illisible */ } }
      out.push({ ...at, d, answer, payer: s });
    } catch { /* détail illisible : ignoré */ }
  }
  return out;
}

export async function answerDeclared(boardId: string, key: string, line: DeclaredLine, ok: boolean) {
  const a: DeclaredAnswer = { ok, at: new Date().toISOString() };
  await signLine(boardId, { kind: 'declared', ref: declRef(line.pid, line.period), role: 'organizer', digest: await digestOf(a), sealed: sealJson(key, a) });
}

/** Liste « À confirmer » pour l'organisateur. */
export function ToConfirm({ lines, names, currency, onAnswer }: { lines: DeclaredLine[]; names: Record<string, string>; currency: string; onAnswer: (l: DeclaredLine, ok: boolean) => Promise<void> }) {
  const [busy, setBusy] = useState('');
  if (!lines.length) return null;
  return (
    <div className="rounded-3xl bg-amber-50 p-4 ring-1 ring-amber-200 dark:bg-amber-500/10 dark:ring-amber-500/30">
      <div className="mb-1 font-bold text-amber-900 dark:text-amber-200">Paiements à confirmer ({lines.length})</div>
      <p className="mb-3 text-xs text-amber-900/80 dark:text-amber-200/80">Vérifie ton Mobile Money avant de confirmer : l'argent a été envoyé directement sur ton numéro.</p>
      <ul className="space-y-2">
        {lines.map((l) => {
          const k = l.pid + l.period;
          return (
            <li key={k} className="rounded-2xl bg-white p-3 text-sm dark:bg-panel">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0"><div className="font-bold">{names[l.pid] ?? l.d.name ?? 'Un membre'}</div><div className="text-xs text-slate-500">Échéance du {fmtDate(l.period)} · envoyé le {fmtDate(l.d.at.slice(0, 10))} · {OPERATORS[l.d.operator as keyof typeof OPERATORS]?.label ?? l.d.operator}{l.d.momoRef ? ` · réf. ${l.d.momoRef}` : ''}</div></div>
                <div className="num shrink-0 font-extrabold">{fmt(l.d.amount, currency)}</div>
              </div>
              <div className="mt-2 grid grid-cols-2 gap-2">
                <Button size="sm" variant="ghost" icon={<X size={14} />} disabled={!!busy} onClick={async () => { setBusy(k); try { await onAnswer(l, false); } finally { setBusy(''); } }}>Pas reçu</Button>
                <Button size="sm" variant="primary" icon={<Check size={14} />} disabled={!!busy} onClick={async () => { setBusy(k); try { await onAnswer(l, true); } finally { setBusy(''); } }}>Bien reçu</Button>
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

export function DeclaredBadge({ line }: { line?: DeclaredLine }) {
  if (!line) return null;
  if (!line.answer) return <Badge tone="amber">Envoyé, en attente de confirmation</Badge>;
  return line.answer.ok ? <Badge tone="green">Reçu par l'organisateur</Badge> : <Badge tone="red">L'organisateur ne l'a pas reçu</Badge>;
}
