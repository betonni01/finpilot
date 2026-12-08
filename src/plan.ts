import { useEffect, useState } from 'react';
import { api, getConfig, onConfig, updateSyncConfig, type SyncConfig } from './sync/sync';

/** Formules FINPILOT adaptées au Bénin (décembre 2026). Le serveur fait foi ; cette copie sert hors ligne et sans compte. */
export type PlanCode = 'decouverte' | 'essentiel' | 'pro' | 'famille' | 'groupes';
export type Feature =
  | 'debts' | 'simulations' | 'history_full' | 'sharing' | 'reminders' | 'mobile_money'
  | 'budget_advanced' | 'stats_advanced' | 'goals_advanced' | 'export' | 'support_priority' | 'family';

const ESSENTIEL: Feature[] = ['debts', 'simulations', 'history_full', 'sharing', 'reminders', 'mobile_money'];
const PRO: Feature[] = [...ESSENTIEL, 'budget_advanced', 'stats_advanced', 'goals_advanced', 'export', 'support_priority'];

export type PlanInfo = { code: PlanCode; name: string; month: number; year: number; trial: number; features: Feature[]; limits: Record<string, number>; pitch: string; items: string[] };
export const PLANS: PlanInfo[] = [
  { code: 'decouverte', name: 'Free', month: 0, year: 0, trial: 0, features: [], limits: { cotisations: 1, participants: 3, history_months: 3 }, pitch: 'Pour bien démarrer',
    items: ['Revenus et dépenses sans limite', 'Budget et épargne de base', 'Historique des 3 derniers mois', '1 tontine ou cotisation, jusqu\'à 3 membres', '« Puis-je me le permettre ? »'] },
  { code: 'essentiel', name: 'Essentiel', month: 500, year: 5000, trial: 7, features: ESSENTIEL, limits: { cotisations: 5, participants: 20 }, pitch: 'Pour tout suivre au quotidien',
    items: ['Historique complet', 'Dettes et créances, avec rappels', 'Jusqu\'à 5 tontines et cotisations, 20 membres chacune', 'Simulations : crédit, achat en plusieurs fois', 'Paiement des cotisations par Mobile Money ou carte'] },
  { code: 'pro', name: 'Pro', month: 800, year: 8000, trial: 0, features: PRO, limits: {}, pitch: 'Pour commerçants et tontiniers',
    items: ['Tontines sans limite, avec autant de membres que tu veux', 'Export Excel et CSV de tes opérations', 'Statistiques et objectifs avancés', 'Assistance prioritaire'] },
  { code: 'famille', name: 'Famille', month: 1200, year: 12000, trial: 0, features: [...PRO, 'family'], limits: { members: 5 }, pitch: 'Pour toute la maison',
    items: ['Tout Pro, pour 5 personnes', 'Budget commun de la maison', 'Chacun garde son espace privé'] },
  { code: 'groupes', name: 'Groupes', month: 1500, year: 15000, trial: 0, features: [...PRO, 'family'], limits: { members: 5, families: 3 }, pitch: 'Plusieurs familles ou groupes',
    items: ['Tout Famille, pour 3 familles ou groupes', 'Ta maison, celle des parents, une association…', 'Une cagnotte et des règles pour chacune'] },
];
/** Formules avec familles (5 personnes comprises, places en plus à 50 F par mois). */
export const isFamilyPlan = (code?: string | null) => code === 'famille' || code === 'groupes';
/** Premier jour du mois, n mois avant la date donnée (AAAA-MM-JJ). */
export function backMonths(iso: string, n: number) {
  const [y, m] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1 - n, 1)).toISOString().slice(0, 10);
}
/** Free : on ne montre que les derniers mois. Date la plus ancienne visible, ou '0000-01-01' sans limite. */
export function historyFloor(p: { has: (f: Feature) => boolean; limit: (k: string) => number | undefined }, ref: string) {
  const months = p.has('history_full') ? undefined : p.limit('history_months');
  return { months, floor: months ? backMonths(ref, months - 1) : '0000-01-01' };
}
export const planInfo = (code: string) => PLANS.find((p) => p.code === code) ?? PLANS[0];
/** Première formule qui ouvre cette fonction. */
export const planFor = (f: Feature) => PLANS.find((p) => p.features.includes(f)) ?? PLANS[1];
/** Rang de la formule : Free < Essentiel < Pro < Famille < Groupes. Chacune contient toute la précédente. */
export const planRank = (code: string) => Math.max(0, PLANS.findIndex((p) => p.code === code));
/** Formule à proposer pour une fonction, ou null si la formule actuelle la contient déjà (jamais une formule plus petite). */
export function upgradeFor(f: Feature, current: string) {
  const need = planFor(f);
  return planRank(need.code) > planRank(current) ? need : null;
}

type Known = NonNullable<SyncConfig['plan']>;
const FREE: Known = { code: 'decouverte', name: 'Free', status: 'active', features: [], limits: PLANS[0].limits, at: '' };

let cached: Known | null = null;
let fetched = false;
const subs = new Set<(p: Known) => void>();
const emit = (p: Known) => { cached = p; subs.forEach((l) => l(p)); };

function fromConfig(c?: SyncConfig): Known { return c?.access && c.plan ? c.plan : FREE; }

/** Délai laissé hors ligne après la fin d'une période quand le serveur n'a pas encore donné de date de grâce. */
const OFFLINE_GRACE_DAYS = 3;
/** Fin des droits vue par l'app : la date de grâce, sinon la fin de période plus un petit délai. */
export function untilOf(a: { expires_at?: string | null; grace_until?: string | null }): string | null {
  if (a.grace_until) return a.grace_until;
  if (!a.expires_at) return null;
  return new Date(Date.parse(a.expires_at) + OFFLINE_GRACE_DAYS * 86_400_000).toISOString();
}
/** La formule gardée en mémoire, ou Free si sa date de fin est passée (même sans réseau). */
export function effective(p: Known, now = Date.now()): Known {
  return p.until && p.code !== 'decouverte' && Date.parse(p.until) <= now ? { ...FREE, at: p.at } : p;
}

let lastFetch = 0;
const REFRESH_MS = 30 * 60_000;
/** Redemande la formule quand on revient sur l'app (au plus toutes les 30 min) et toutes les 6 h. */
function watchPlan() {
  if (typeof window === 'undefined') return;
  const again = () => { if (Date.now() - lastFetch > REFRESH_MS) refreshPlan().catch(() => {}); };
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') again(); });
  window.addEventListener('online', again);
  setInterval(() => refreshPlan().catch(() => {}), 6 * 3_600_000);
}

/** Demande au serveur la formule en cours et la garde pour le hors-ligne. */
export async function refreshPlan(): Promise<Known> {
  const c = await getConfig();
  if (!c?.access) { emit(FREE); return FREE; }
  try {
    lastFetch = Date.now();
    const me = await api('/billing/me/');
    const a = me.access as { plan: string; plan_name: string; status: string; features: Record<string, boolean>; limits: Record<string, number>; expires_at?: string | null; grace_until?: string | null };
    const next: Known = { code: a.plan, name: a.plan_name, status: a.status, features: Object.keys(a.features).filter((k) => a.features[k]), limits: a.limits ?? {}, at: new Date().toISOString(), until: untilOf(a) };
    await updateSyncConfig({ plan: next });
    emit(next);
    return next;
  } catch { const known = fromConfig(c); emit(known); return known; }
}

export function usePlan() {
  const [raw, setP] = useState<Known>(cached ?? FREE);
  useEffect(() => {
    subs.add(setP);
    const off = onConfig((c) => { const n = fromConfig(c); if (!cached || n.code !== cached.code || n.at !== cached.at) emit(n); });
    if (!cached) getConfig().then((c) => emit(fromConfig(c))).catch(() => {});
    if (!fetched) { fetched = true; refreshPlan().catch(() => {}); watchPlan(); }
    return () => { subs.delete(setP); off(); };
  }, []);
  // À la date de fin, l'écran repasse en Free sans attendre le serveur (minuteur limité à 1 jour).
  const [, tick] = useState(0);
  useEffect(() => {
    if (!raw.until || raw.code === 'decouverte') return;
    const left = Date.parse(raw.until) - Date.now();
    if (left <= 0 || left > 86_400_000) return;
    const t = setTimeout(() => { tick((n) => n + 1); refreshPlan().catch(() => {}); }, left + 1000);
    return () => clearTimeout(t);
  }, [raw.until, raw.code]);
  const p = effective(raw);
  return {
    code: p.code as PlanCode,
    name: p.name,
    has: (f: Feature) => p.features.includes(f),
    /** Limite de la formule, ou undefined si sans limite. */
    limit: (k: string): number | undefined => (p.limits[k] ? p.limits[k] : undefined),
  };
}
