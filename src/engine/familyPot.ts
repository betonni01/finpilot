/** Caisse commune de la famille : solde, versements à confirmer, et où en est chacun. */
import { standingOf, type Standing } from './standing';
import type { FamilyEntry, FamilySettings, LimitPeriod } from '../sync/family';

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

/** Jour à l'heure du Bénin (UTC+1, sans heure d'été), le même que celui du serveur pour le plafond. */
export function beninDay(d: Date = new Date()): string {
  return new Date(d.getTime() + 3600_000).toISOString().slice(0, 10);
}

/** Jour d'une ligne, d'après l'heure d'enregistrement donnée par le serveur (on ne peut pas tricher en changeant la date). */
export function entryDay(e: Pick<FamilyEntry, 'createdAt' | 'date'>): string {
  const d = e.createdAt ? new Date(e.createdAt) : null;
  if (!d || Number.isNaN(d.getTime())) return e.date;
  return beninDay(d);
}

/** Ligne dont le type ou le montant chiffré ne correspond pas à ce que le serveur a contrôlé (app modifiée). */
export function tampered(e: FamilyEntry): boolean {
  if (!e.srvKind) return false; // ligne enregistrée avant le contrôle par le serveur
  if (e.srvKind !== e.kind) return true;
  return e.kind === 'depense' && e.srvSpend !== Math.round(e.amount);
}

/** Période du plafond d'une personne : par jour (défaut), par semaine (lundi → dimanche) ou par mois. */
export function periodFor(settings: FamilySettings | null, who: string): LimitPeriod {
  return settings?.limitPeriods?.[who] ?? 'day';
}
/** Clé de la période qui contient ce jour (AAAA-MM-JJ) : le jour, le lundi de la semaine, ou le mois. */
export function periodKey(day: string, period: LimitPeriod = 'day'): string {
  if (period === 'month') return day.slice(0, 7);
  if (period === 'week') {
    const d = new Date(`${day}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
    return d.toISOString().slice(0, 10);
  }
  return day;
}
export const PERIOD_WORDS: Record<LimitPeriod, { of: string; again: string; per: string }> = {
  day: { of: 'du jour', again: 'demain', per: 'jour' },
  week: { of: 'de la semaine', again: 'lundi', per: 'semaine' },
  month: { of: 'du mois', again: 'le 1er du mois', per: 'mois' },
};

/** Dépenses de la maison notées par une personne pendant la période qui contient ce jour. */
export function spentOn(entries: FamilyEntry[], author: string, day: string, period: LimitPeriod = 'day'): number {
  const k = periodKey(day, period);
  return entries.reduce((a, e) => a + (e.kind === 'depense' && e.author === author && periodKey(entryDay(e), period) === k ? e.amount : 0), 0);
}

/** Ce qu'une personne peut encore dépenser aujourd'hui ; null s'il n'y a pas de plafond. */
export function limitFor(settings: FamilySettings | null, who: string): number {
  if (!settings) return 0;
  if (settings.limits) return settings.limits[who] ?? 0;
  return settings.dailyLimit ?? 0;
}

export function leftToday(entries: FamilyEntry[], settings: FamilySettings | null, author: string, day: string): number | null {
  const lim = limitFor(settings, author);
  if (lim <= 0) return null;
  return Math.max(0, lim - spentOn(entries, author, day, periodFor(settings, author)));
}

/** Lignes de dépense qui ont fait passer leur auteur au-dessus du plafond du jour (visibles par tous). */
export function overLimit(entries: FamilyEntry[], settings: FamilySettings | null): Set<number> {
  const out = new Set<number>();
  const run = new Map<string, number>();
  for (const e of [...entries].sort((a, b) => a.id - b.id)) {
    if (e.kind !== 'depense') continue;
    const k = `${e.author}|${periodKey(entryDay(e), periodFor(settings, e.author))}`;
    const t = (run.get(k) ?? 0) + e.amount;
    run.set(k, t);
    const lim = limitFor(settings, e.author);
    if (lim > 0 && t > lim) out.add(e.id);
  }
  return out;
}
