import { describe, expect, it } from 'vitest';
import { Ledger } from './ledger';
import { ask } from './assistant';
import { REF, s } from './fixture.benin';
import { historyFloor } from '../plan';

const free = { has: () => false, limit: (k: string) => (k === 'history_months' ? 3 : undefined) };
const full = { has: () => true, limit: () => undefined };

describe('historique limité en Free', () => {
  it('donne le 1er jour du mois, 2 mois avant', () => {
    expect(historyFloor(free, REF)).toEqual({ months: 3, floor: '2026-10-01' });
    expect(historyFloor(full, REF).floor).toBe('0000-01-01');
  });
  it('Pito propose Essentiel pour une période plus ancienne, et répond pour une période visible', () => {
    const L = new Ledger(s, REF);
    const lim = historyFloor(free, REF);
    const old = ask(L, "Combien j'ai payé de SBEE l'année dernière ?", undefined, lim);
    expect(old.text[0]).toContain('Avec Free');
    expect(old.actions?.[0].to).toBe('/abonnement?formule=essentiel');
    const recent = ask(L, "Combien j'ai dépensé au maquis le mois dernier ?", undefined, lim);
    expect(recent.text.join(' ')).toContain('Restaurants le mois dernier');
    const fullAns = ask(L, "Combien j'ai payé de SBEE l'année dernière ?", undefined, historyFloor(full, REF));
    expect(fullAns.text[0]).not.toContain('Avec Free');
  });
});

import { effective, untilOf } from '../plan';
describe('fin de formule hors ligne', () => {
  const ess = { code: 'essentiel', name: 'Essentiel', status: 'active', features: ['debts'], limits: {}, at: '' };
  it('garde la formule avant la date de fin, repasse en Free après', () => {
    const until = untilOf({ expires_at: '2026-12-10T00:00:00Z' })!;
    expect(until).toBe('2026-12-13T00:00:00.000Z');
    expect(untilOf({ expires_at: '2026-12-10T00:00:00Z', grace_until: '2026-12-15T00:00:00Z' })).toBe('2026-12-15T00:00:00Z');
    expect(effective({ ...ess, until }, Date.parse('2026-12-12T00:00:00Z')).code).toBe('essentiel');
    expect(effective({ ...ess, until }, Date.parse('2026-12-14T00:00:00Z')).code).toBe('decouverte');
    expect(effective({ ...ess, until: null }, Date.parse('2030-01-01')).code).toBe('essentiel');
  });
});
