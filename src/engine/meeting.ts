/** Mode Réunion de tontine : Pito fait l'appel, note qui est là et qui a payé, puis lit le résumé. */
import { extractAmount, norm } from './voice';
import { deName, plain } from './spoken';
import { fmt, toMinor } from './money';
import { allPeriods } from './standing';
import type { DStr } from './date';
import type { Cotisation, CotisPayment, Participant } from './types';

/** here : null = pas encore appelé. amount : versé pendant la réunion ; null = pas encore répondu. */
export interface Mark { here: boolean | null; amount: number | null }
export interface Meeting { id: string; cotisationId: string; period: DStr; day: DStr; at: string; marks: Record<string, Mark>; status: 'open' | 'saved'; /** ma part est déjà sortie de mon compte (évite de payer deux fois après une coupure) */ booked?: boolean; createdAt?: string; updatedAt?: string }

export type Answer = { type: 'mark'; here: boolean; amount: number | null } | { type: 'skip' } | { type: 'repeat' } | null;
/** Réponse à « Awa, as-tu payé ? ». due : ce qui reste à payer pour ce tour. null = on n'a pas compris. */
export function parseAnswer(said: string, due: number, currency: string): Answer {
  const t = plain(said).replace(/\bpas mal\b/g, ' ').trim();
  if (!t) return null;
  if (/^(?:passe|suivante?|saute|au suivant|on continue|continue)\b/.test(t)) return { type: 'skip' };
  if (/^(?:repete|quoi|pardon|comment|hein)\b/.test(t)) return { type: 'repeat' };
  const away = /\babsente?\b|\b(?:n'est |est |il est |elle est )?pas (?:la|venue?|presente?|arrivee?|encore (?:la|arrivee?|venue?))\b|\bn'est pas\b|\bpersonne\b|\bvoyage\b/.test(t);
  const a = extractAmount(t, currency);
  const none = /\b(?:pas (?:encore )?(?:paye|donne|verse|cotise|l'argent|d'argent)|pas encore|rien|oublie|demain|plus tard|la prochaine fois|semaine prochaine|apres)\b|^(?:non|nan)\b/.test(t);
  if (a && a.value > 0 && !/\bpas (?:encore )?(?:paye|donne|verse)\b/.test(t)) return { type: 'mark', here: !away, amount: toMinor(a.value, currency) };
  if (none) return { type: 'mark', here: !away, amount: 0 };
  if (/\b(?:paye|payee|donne|verse|cotise|envoye|remis|complet|regle|a jour)\b/.test(t)) return { type: 'mark', here: !away, amount: due };
  if (away) return { type: 'mark', here: false, amount: 0 };
  if (/\b(?:presente?|je suis la|suis la|est la|ici)\b/.test(t)) return { type: 'mark', here: true, amount: null };
  if (/^(?:oui|ouais|ok|d'accord|c'est (?:bon|fait)|voila|tiens|tenez|bien sur|deja)\b/.test(t)) return { type: 'mark', here: true, amount: due };
  return null;
}
/** Membre nommé dans une phrase (« Koffi a payé 5 000 »). Aucun si deux membres correspondent aussi bien. */
export function findMember(said: string, members: Participant[]): { member: Participant; rest: string } | null {
  const t = ` ${plain(said)} `;
  const hits = members.map((m) => ({ m, k: norm(m.name).replace(/-/g, ' ') })).filter((x) => x.k.length > 1 && t.includes(` ${x.k} `)).sort((a, b) => b.k.length - a.k.length);
  if (!hits.length || (hits[1] && hits[1].k.length === hits[0].k.length)) return null;
  return { member: hits[0].m, rest: t.replace(` ${hits[0].k} `, ' ').trim() };
}

export const rollOrder = (c: Pick<Cotisation, 'participants'>) => [...c.participants].sort((a, b) => (a.order ?? 99) - (b.order ?? 99));
export const paidFor = (pays: CotisPayment[], c: Pick<Cotisation, 'id'>, pid: string, period: DStr) => pays.reduce((a, p) => a + (p.cotisationId === c.id && p.participantId === pid && p.period === period ? p.amount : 0), 0);
/** Tours proposés : les derniers jusqu'à aujourd'hui et le prochain. Par défaut, le dernier où il manque un versement. */
export function rounds(c: Cotisation, pays: CotisPayment[], ref: DStr): { list: DStr[]; pick: DStr } {
  const all = allPeriods(c, ref);
  const past = all.filter((d) => d <= ref);
  const next = allPeriods(c, `${Number(ref.slice(0, 4)) + 2}${ref.slice(4)}`).find((d) => d > ref);
  const list = [...past.slice(-6), ...(next ? [next] : [])];
  if (!list.length) list.push(c.startDate);
  const last = past[past.length - 1];
  const full = (d: DStr) => c.participants.every((p) => paidFor(pays, c, p.id, d) >= c.amount);
  return { list, pick: last && (!full(last) || !next) ? last : next ?? list[0] };
}
/** Celui qui prend la caisse à ce tour (tontines seulement). */
export function beneficiary(c: Cotisation, period: DStr): Participant | null {
  if (c.type !== 'tontine' || !c.participants.length) return null;
  const i = allPeriods(c, period).indexOf(period);
  const o = rollOrder(c);
  return i < 0 ? null : o[i % o.length];
}

export interface MeetSum { here: Participant[]; absent: Participant[]; now: number; before: number; full: Participant[]; missing: { p: Participant; left: number }[]; toCall: Participant[] }
export function sumMeeting(m: Pick<Meeting, 'marks' | 'period'>, c: Cotisation, pays: CotisPayment[]): MeetSum {
  const s: MeetSum = { here: [], absent: [], now: 0, before: 0, full: [], missing: [], toCall: [] };
  for (const p of rollOrder(c)) {
    const k = m.marks[p.id], was = paidFor(pays, c, p.id, m.period), now = k?.amount ?? 0;
    s.before += was; s.now += now;
    if (k?.here === true) s.here.push(p); else if (k?.here === false) s.absent.push(p);
    if (was + now >= c.amount) s.full.push(p); else s.missing.push({ p, left: c.amount - was - now });
    if (!k || k.here === null || k.amount === null) s.toCall.push(p);
  }
  return s;
}
const names = (l: string[]) => (l.length < 2 ? l.join('') : `${l.slice(0, -1).join(', ')} et ${l[l.length - 1]}`);
/** Résumé lu à toute l'assemblée. */
export function meetingLines(m: Pick<Meeting, 'marks' | 'period'>, c: Cotisation, pays: CotisPayment[], me = 'l\'organisateur'): string[] {
  const nm = (p: Participant) => (norm(p.name) === 'moi' ? me : p.name);
  const s = sumMeeting(m, c, pays), total = s.now + s.before, ben = beneficiary(c, m.period);
  const out = [`${c.name}. ${s.full.length} membre${s.full.length > 1 ? 's' : ''} sur ${c.participants.length} ${s.full.length > 1 ? 'ont' : 'a'} payé toute la part.`, `Reçu aujourd'hui : ${fmt(s.now, c.currency)}.${s.before ? ` Total pour ce tour : ${fmt(total, c.currency)}.` : ''}`];
  out.push(s.missing.length ? `Il manque ${names(s.missing.map((x) => `${nm(x.p)}, ${fmt(x.left, c.currency)}`))}.` : 'Tout le monde a payé. Bravo !');
  if (s.absent.length) out.push(`Absent${s.absent.length > 1 ? 's' : ''} : ${names(s.absent.map(nm))}.`);
  if (ben) out.push(`C'est le tour ${deName(nm(ben))}.`);
  return out;
}
