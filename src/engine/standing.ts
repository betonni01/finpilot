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
  // Numéro d'un autre pays (Togo, Niger, Côte d'Ivoire…) ou autre portefeuille : pas de code USSD proposé.
  autre: { label: 'Autre réseau', color: '#64748b' },
};

/** Numéro béninois lisible : +229 01 97 12 34 56. */
/**
 * Pays pris en charge pour les numéros Mobile Money : indicatif, nombre de chiffres du numéro national,
 * et le 0 de tête à retirer (Nigeria, Ghana, France…). Le Bénin reste le pays par défaut.
 */
export const PHONE_COUNTRIES: { code: string; name: string; dial: string; len: number[]; trunk?: boolean }[] = [
  { code: 'BJ', name: 'Bénin', dial: '229', len: [10] },
  { code: 'TG', name: 'Togo', dial: '228', len: [8] },
  { code: 'NE', name: 'Niger', dial: '227', len: [8] },
  { code: 'BF', name: 'Burkina Faso', dial: '226', len: [8] },
  { code: 'CI', name: "Côte d'Ivoire", dial: '225', len: [10] },
  { code: 'ML', name: 'Mali', dial: '223', len: [8] },
  { code: 'SN', name: 'Sénégal', dial: '221', len: [9] },
  { code: 'GN', name: 'Guinée', dial: '224', len: [9] },
  { code: 'NG', name: 'Nigeria', dial: '234', len: [10], trunk: true },
  { code: 'GH', name: 'Ghana', dial: '233', len: [9], trunk: true },
  { code: 'CM', name: 'Cameroun', dial: '237', len: [9] },
  { code: 'GA', name: 'Gabon', dial: '241', len: [8] },
  { code: 'CD', name: 'RD Congo', dial: '243', len: [9], trunk: true },
  { code: 'FR', name: 'France', dial: '33', len: [9], trunk: true },
];
const byDial = (digits: string) => PHONE_COUNTRIES.find((c) => digits.startsWith(c.dial));

export function prettyPhone(p: string): string {
  const d = p.replace(/\D/g, '');
  const c = byDial(d) ?? PHONE_COUNTRIES[0];
  const local = d.startsWith(c.dial) ? d.slice(c.dial.length) : d;
  return `+${c.dial} ${local.replace(/(\d{2})(?=\d)/g, '$1 ')}`.trim();
}
/**
 * Numéro saisi → format international (+229XXXXXXXXXX), ou null s'il n'est pas valable.
 * Sans indicatif, c'est un numéro béninois (10 chiffres, ou 8 pour l'ancien plan). Avec « + » ou « 00 »,
 * l'indicatif doit être celui d'un pays pris en charge et le numéro avoir la bonne longueur.
 */
export function normPhone(p: string): string | null {
  const raw = p.trim();
  let d = raw.replace(/\D/g, '');
  const intl = raw.startsWith('+') || d.startsWith('00');
  if (d.startsWith('00')) d = d.slice(2);
  if (intl || (d.startsWith('229') && d.length > 10)) {
    const c = byDial(d);
    if (!c) return null;
    let local = d.slice(c.dial.length);
    if (c.code === 'BJ' && local.length === 8) local = '01' + local;
    if (c.trunk && local.length === c.len[0] + 1 && local.startsWith('0')) local = local.slice(1);
    return c.len.includes(local.length) ? `+${c.dial}${local}` : null;
  }
  if (d.length === 8) d = '01' + d;
  return d.length === 10 ? `+229${d}` : null;
}
/** Message d'erreur commun quand un numéro n'est pas reconnu. */
export const PHONE_HELP = 'Numéro invalide. Au Bénin : 10 chiffres, par exemple 01 97 00 00 00. Autre pays : commence par l\'indicatif, par exemple +228 90 00 00 00.';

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
