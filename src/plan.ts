import { useEffect, useState } from 'react';
import { api, getConfig, onConfig, updateSyncConfig, type SyncConfig } from './sync/sync';

/** Formules FINPILOT adaptées au Bénin (décembre 2026). Le serveur fait foi ; cette copie sert hors ligne et sans compte. */
export type PlanCode = 'decouverte' | 'essentiel' | 'pro' | 'famille';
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
];
export const planInfo = (code: string) => PLANS.find((p) => p.code === code) ?? PLANS[0];
/** Première formule qui ouvre cette fonction. */
export const planFor = (f: Feature) => PLANS.find((p) => p.features.includes(f)) ?? PLANS[1];

type Known = NonNullable<SyncConfig['plan']>;
const FREE: Known = { code: 'decouverte', name: 'Free', status: 'active', features: [], limits: PLANS[0].limits, at: '' };

let cached: Known | null = null;
let fetched = false;
const subs = new Set<(p: Known) => void>();
const emit = (p: Known) => { cached = p; subs.forEach((l) => l(p)); };

function fromConfig(c?: SyncConfig): Known { return c?.access && c.plan ? c.plan : FREE; }

/** Demande au serveur la formule en cours et la garde pour le hors-ligne. */
export async function refreshPlan(): Promise<Known> {
  const c = await getConfig();
  if (!c?.access) { emit(FREE); return FREE; }
  try {
    const me = await api('/billing/me/');
    const a = me.access as { plan: string; plan_name: string; status: string; features: Record<string, boolean>; limits: Record<string, number> };
    const next: Known = { code: a.plan, name: a.plan_name, status: a.status, features: Object.keys(a.features).filter((k) => a.features[k]), limits: a.limits ?? {}, at: new Date().toISOString() };
    await updateSyncConfig({ plan: next });
    emit(next);
    return next;
  } catch { const known = fromConfig(c); emit(known); return known; }
}

export function usePlan() {
  const [p, setP] = useState<Known>(cached ?? FREE);
  useEffect(() => {
    subs.add(setP);
    const off = onConfig((c) => { const n = fromConfig(c); if (!cached || n.code !== cached.code || n.at !== cached.at) emit(n); });
    if (!cached) getConfig().then((c) => emit(fromConfig(c))).catch(() => {});
    if (!fetched) { fetched = true; refreshPlan().catch(() => {}); }
    return () => { subs.delete(setP); off(); };
  }, []);
  return {
    code: p.code as PlanCode,
    name: p.name,
    has: (f: Feature) => p.features.includes(f),
    /** Limite de la formule, ou undefined si sans limite. */
    limit: (k: string): number | undefined => (p.limits[k] ? p.limits[k] : undefined),
  };
}
