/** Caisse commune de la famille : solde, versements à confirmer, et où en est chacun. */
import { standingOf, type Standing } from './standing';
import type { FamilyEntry, FamilySettings } from '../sync/family';

export interface PotView {
  /** versements confirmés (ou notés directement) moins dépenses */
  balance: number;
  /** envois Mobile Money déclarés, pas encore confirmés */
  pending: FamilyEntry[];
  /** réponse de celui qui tient la caisse, par id d'apport */
  answers: Map<number, boolean>;
  standings: Map<string, Standing>;
  /** l'apport compte-t-il dans la caisse ? */
  counts: (e: FamilyEntry) => boolean;
}

export function potOf(entries: FamilyEntry[], settings: FamilySettings | null, members: string[], ownerEmail: string, ref: string): PotView {
  const holder = settings?.collect?.holder;
  const answers = new Map<number, boolean>();
  // Seul celui qui tient la caisse (ou le créateur) peut confirmer : une confirmation d'un autre membre est ignorée.
  for (const e of [...entries].sort((a, b) => a.id - b.id)) {
    if (e.kind === 'confirm' && e.ref != null && (e.author === holder || e.author === ownerEmail)) answers.set(e.ref, !!e.ok);
  }
  const counts = (e: FamilyEntry) => e.kind === 'apport' && (e.status !== 'declared' || answers.get(e.id) === true);
  const balance = entries.reduce((a, e) => a + (counts(e) ? e.amount : e.kind === 'depense' ? -e.amount : 0), 0);
  const pending = entries.filter((e) => e.kind === 'apport' && e.status === 'declared' && !answers.has(e.id));
  const standings = new Map<string, Standing>();
  if (settings?.share && settings.share > 0) {
    const plan = { amount: settings.share, freq: 'monthly' as const, startDate: settings.shareStart ?? ref.slice(0, 8) + '01' };
    const pays = entries.filter((e) => counts(e) && e.period).map((e) => ({ participantId: e.author, period: e.period!, amount: e.amount }));
    for (const m of members) standings.set(m, standingOf(plan, pays, m, ref));
  }
  return { balance, pending, answers, standings, counts };
}
