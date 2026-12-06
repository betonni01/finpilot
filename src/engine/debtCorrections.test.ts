import { describe, expect, it } from 'vitest';
import { debtChanges, toDebtView, withCorrections } from './debtShare';
import type { Debt } from './types';

const base: Debt = { id: 'd1', direction: 'creance', person: 'Koffi', initialAmount: 100000, currency: 'XOF', createdAt: '2026-11-01', priority: 2, archived: false };

describe('corrections de dette', () => {
  it('repère les changements importants et ignore le reste', () => {
    expect(debtChanges(base, { ...base, notes: 'rien', priority: 1 })).toEqual([]);
    const c = debtChanges(base, { ...base, initialAmount: 80000, dueDate: '2027-01-15' });
    expect(c.map((x) => x.what)).toEqual(['Montant initial', 'Date limite']);
    expect(c[0].before).toMatch(/100\s000/);
    expect(c[0].after).toMatch(/80\s000/);
    expect(c[1]).toMatchObject({ before: 'aucune', after: '15/01/2027' });
  });
  it('garde l\'historique, avec date et motif, et le publie pour l\'autre personne', () => {
    const once = withCorrections(base, { ...base, initialAmount: 80000 }, ' erreur de saisie ', '2026-12-06T10:00:00Z');
    const twice = withCorrections(once, { ...once, person: 'Koffi A.' }, 'nom complet', '2026-12-07T10:00:00Z');
    expect(twice.corrections).toHaveLength(2);
    expect(twice.corrections![0]).toMatchObject({ what: 'Montant initial', reason: 'erreur de saisie', at: '2026-12-06T10:00:00Z' });
    expect(withCorrections(twice, { ...twice, notes: 'x' }, '').corrections).toHaveLength(2);
    expect(toDebtView(twice, []).corrections).toHaveLength(2);
  });
});
