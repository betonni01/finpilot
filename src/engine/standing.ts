/** Où en est un membre d'une cotisation : en retard, à jour ou en avance, et ce qu'il doit payer maintenant. */
import { addDays } from './date';
import { occurrenceDates } from './recurrence';
import type { Freq, MomoOperator } from './types';

export interface Standing {
  /** due : à payer aujourd'hui, pas encore en retard */
  state: 'late' | 'due' | 'ok' | 'ahead';
  /** reste dû sur les échéances passées ou du jour */
  owed: number;
  /** nombre d'échéances à venir déjà payées */
  aheadBy: number;
  /** prochaine échéance à payer (la plus ancienne non soldée) et ce qui reste à y verser */
  next?: { period: string; amount: number };
  /** échéances passées non soldées (en retard) */
  latePeriods: string[];
}

type Plan = { amount: number; freq: Freq; startDate: string; endDate?: string | null };
type Paid = { participantId: string; period: string; amount: number };

export function allPeriods(v: Plan, until: string): string[] {
  if (v.freq === 'once') return [v.startDate];
  const end = v.endDate && v.endDate < until ? v.endDate : until;
  return occurrenceDates({ freq: v.freq, interval: 1, startDate: v.startDate, endDate: v.endDate }, v.startDate, end);
}

export function standingOf(v: Plan, payments: Paid[], pid: string, ref: string): Standing {
  const paid = (d: string) => payments.filter((p) => p.participantId === pid && p.period === d).reduce((a, p) => a + p.amount, 0);
  const periods = allPeriods(v, addDays(ref, 400));
  const due = periods.filter((d) => d <= ref);
  const later = periods.filter((d) => d > ref);
  const unpaid = due.filter((d) => paid(d) < v.amount);
  const latePeriods = unpaid.filter((d) => d < ref);
  const owed = unpaid.reduce((a, d) => a + (v.amount - paid(d)), 0);
  let aheadBy = 0;
  for (const d of later) { if (paid(d) >= v.amount) aheadBy++; else break; }
  const open = periods.find((d) => paid(d) < v.amount);
  return {
    state: latePeriods.length ? 'late' : owed > 0 ? 'due' : aheadBy > 0 ? 'ahead' : 'ok',
    owed, aheadBy, latePeriods,
    next: open ? { period: open, amount: v.amount - paid(open) } : undefined,
  };
}

export const OPERATORS: Record<MomoOperator, { label: string; color: string; ussd?: string }> = {
  // Codes publiés par l'ARCEP Bénin (juillet 2026) : ils ouvrent le menu principal du portefeuille.
  mtn: { label: 'MTN MoMo', color: '#ffcc00', ussd: '*880#' },
  moov: { label: 'Moov Money', color: '#0055a5', ussd: '*855#' },
  celtiis: { label: 'Celtiis Cash', color: '#e30613', ussd: '*889#' },
};

/** Numéro béninois lisible : +229 01 97 12 34 56. */
export function prettyPhone(p: string): string {
  const d = p.replace(/\D/g, '');
  const local = d.startsWith('229') ? d.slice(3) : d;
  return `+229 ${local.replace(/(\d{2})(?=\d)/g, '$1 ')}`.trim();
}
/** Numéro saisi → +229XXXXXXXXXX, ou null s'il n'a pas 10 chiffres (nouveau plan béninois) ou 8 (ancien). */
export function normPhone(p: string): string | null {
  let d = p.replace(/\D/g, '');
  if (d.startsWith('00229')) d = d.slice(5); else if (d.startsWith('229') && d.length > 10) d = d.slice(3);
  if (d.length === 8) d = '01' + d;
  return d.length === 10 ? `+229${d}` : null;
}

export function standingLabel(s: Standing, fmtMoney: (n: number) => string): string {
  if (s.state === 'late') return `En retard : ${fmtMoney(s.owed)}`;
  if (s.state === 'due') return `À payer aujourd'hui : ${fmtMoney(s.owed)}`;
  if (s.state === 'ahead') return `En avance de ${s.aheadBy} échéance${s.aheadBy > 1 ? 's' : ''}`;
  return 'À jour';
}

/** Lien qui ouvre le clavier du téléphone avec le code (le # doit être encodé). */
export const ussdHref = (code: string) => `tel:${code.replace(/#/g, '%23')}`;
/** L'iPhone refuse d'ouvrir un code * # depuis un lien : on affiche alors le code à taper. */
export const canDialUssd = () => typeof navigator !== 'undefined' && !/iPhone|iPad|iPod/i.test(navigator.userAgent);
