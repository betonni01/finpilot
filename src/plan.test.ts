import { describe, expect, it } from 'vitest';
import { PLANS, planFor, planInfo } from './plan';

describe('formules Bénin', () => {
  it('prix en FCFA', () => {
    expect(PLANS.map((p) => [p.code, p.month, p.year])).toEqual([['decouverte', 0, 0], ['essentiel', 500, 5000], ['pro', 800, 8000], ['famille', 1200, 12000]]);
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
  it('10 en Free, 20 en Essentiel, sans limite ensuite', () => {
    expect(PLANS.map((p) => p.limits.participants)).toEqual([10, 20, undefined, undefined]);
  });
});
