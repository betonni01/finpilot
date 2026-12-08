import { describe, expect, it } from 'vitest';
import { PLANS, planFor, planInfo, upgradeFor } from './plan';

describe('formules Bénin', () => {
  it('prix en FCFA', () => {
    expect(PLANS.map((p) => [p.code, p.month, p.year])).toEqual([['decouverte', 0, 0], ['essentiel', 500, 5000], ['pro', 800, 8000], ['famille', 1200, 12000], ['groupes', 1500, 15000]]);
  });
  it('chaque formule contient la précédente', () => {
    for (let i = 1; i < PLANS.length; i++) for (const f of PLANS[i - 1].features) expect(PLANS[i].features).toContain(f);
  });
  it('bonne formule pour chaque fonction', () => {
    expect(planFor('debts').name).toBe('Essentiel');
    expect(planFor('export').name).toBe('Pro');
    expect(planFor('family').name).toBe('Famille');
    expect(planInfo('inconnu').code).toBe('decouverte');
  });
});

describe('membres par tontine', () => {
  it('3 en Free, 20 en Essentiel, sans limite ensuite', () => {
    expect(PLANS.map((p) => p.limits.participants)).toEqual([3, 20, undefined, undefined, undefined]);
  });
});

describe('hiérarchie des formules', () => {
  it('Famille contient tout Pro : on ne lui propose jamais Pro ni Essentiel', () => {
    for (const f of ['debts', 'export', 'budget_advanced', 'stats_advanced', 'goals_advanced', 'reminders'] as const) expect(upgradeFor(f, 'famille')).toBeNull();
    expect(upgradeFor('debts', 'pro')).toBeNull();
  });
  it('on propose seulement une formule au-dessus', () => {
    expect(upgradeFor('export', 'decouverte')?.code).toBe('pro');
    expect(upgradeFor('export', 'essentiel')?.code).toBe('pro');
    expect(upgradeFor('family', 'pro')?.code).toBe('famille');
  });
});
