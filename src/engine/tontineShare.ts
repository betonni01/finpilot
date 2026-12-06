/** Grille de tontine publiée : chiffrée ici, la clé voyage seulement dans le lien. */
import { addDays } from './date';
import { occurrenceDates } from './recurrence';
import { b64, openBytes, randomBytes, sealText, unb64 } from '../db/secure';
import type { Collect, Cotisation, CotisExpense, CotisPayment, Freq } from './types';

export interface TontineView {
  name: string;
  type: string;
  amount: number;
  currency: string;
  freq: Freq;
  startDate: string;
  endDate?: string | null;
  organizer?: string;
  participants: { id: string; name: string; order?: number }[];
  payments: { participantId: string; period: string; amount: number; date: string }[];
  expenses: { label: string; amount: number; date: string }[];
  publishedAt: string;
  /** numéro qui encaisse (paiement direct) */
  collect?: Collect | null;
  allowPartial?: boolean;
}

export function b64url(u: Uint8Array): string {
  return b64(u).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}
export function unb64url(s: string): Uint8Array {
  const pad = s.length % 4 === 0 ? '' : '='.repeat(4 - (s.length % 4));
  return unb64(s.replace(/-/g, '+').replace(/_/g, '/') + pad);
}

export function newShareSecret() {
  return { id: b64url(randomBytes(16)), key: b64url(randomBytes(32)) };
}

export function toView(c: Cotisation, payments: CotisPayment[], expenses: CotisExpense[]): TontineView {
  return {
    name: c.name, type: c.type, amount: c.amount, currency: c.currency, freq: c.freq,
    startDate: c.startDate, endDate: c.endDate, organizer: c.organizer,
    participants: c.participants.map((p) => ({ id: p.id, name: p.name, order: p.order })),
    payments: payments.filter((p) => p.cotisationId === c.id).map((p) => ({ participantId: p.participantId, period: p.period, amount: p.amount, date: p.date })),
    expenses: expenses.filter((e) => e.cotisationId === c.id).map((e) => ({ label: e.label, amount: e.amount, date: e.date })),
    publishedAt: new Date().toISOString(),
    collect: c.collect ?? null, allowPartial: c.allowPartial !== false,
  };
}

export function sealJson(key: string, value: unknown): string {
  return sealText(unb64url(key), JSON.stringify(value));
}
export function openJson(key: string, payload: string): unknown {
  return JSON.parse(new TextDecoder().decode(openBytes(unb64url(key), unb64(payload))));
}
export function sealView(key: string, view: TontineView): string {
  return sealJson(key, view);
}
export function openView(key: string, payload: string): TontineView {
  const v = openJson(key, payload) as TontineView;
  if (!v || typeof v.name !== 'string' || !Array.isArray(v.participants)) throw new Error('Suivi illisible.');
  return v;
}

export function shareLink(id: string, key: string) {
  const base = `${location.origin}${location.pathname}`.replace(/\/$/, '');
  return `${base}/#/suivi/${id}/${key}`;
}
export function parseShareRef(text: string): { id: string; key: string } | null {
  const m = text.trim().match(/([A-Za-z0-9_-]{16,64})\/([A-Za-z0-9_-]{40,64})/);
  return m ? { id: m[1], key: m[2] } : null;
}

export function periodsOf(v: Pick<TontineView, 'freq' | 'startDate' | 'endDate'>, ref: string): string[] {
  const end = v.endDate && v.endDate < addDays(ref, 31) ? v.endDate : ref;
  const ps = v.freq === 'once' ? [v.startDate] : occurrenceDates({ freq: v.freq, interval: 1, startDate: v.startDate, endDate: v.endDate }, v.startDate, end);
  return ps.length ? ps : [v.startDate];
}
