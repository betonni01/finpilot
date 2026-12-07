import { describe, expect, it } from 'vitest';
import { Ledger } from './ledger';
import { REF, s } from './fixture.benin';
import type { Tx } from './types';

const at = '2026-12-01T10:00:00.000Z';
const adj = (p: Partial<Tx>): Tx => ({ id: 'adj' + Math.random(), kind: 'income', date: '2026-12-03', amount: 170000, accountId: 'mtn', label: 'Ajustement de rapprochement', categoryId: 'divers', adjustment: true, createdAt: at, updatedAt: at, ...p });

describe('« Corriger le solde »', () => {
  it('change le solde du compte sans compter un revenu ni une dépense du mois', () => {
    const base = new Ledger(s, REF);
    const up = new Ledger({ ...s, txs: [...s.txs, adj({}), adj({ kind: 'expense', amount: 5000 })] }, REF);
    expect(up.balances.get('mtn')).toBe(base.balances.get('mtn')! + 170000 - 5000);
    expect(up.incomeBetween('2026-12-01', REF)).toBe(base.incomeBetween('2026-12-01', REF));
    expect(up.expenseBetween('2026-12-01', REF)).toBe(base.expenseBetween('2026-12-01', REF));
  });
  it('reconnaît aussi les anciennes corrections, enregistrées sans le marqueur', () => {
    const old = adj({ adjustment: undefined });
    const L = new Ledger({ ...s, txs: [...s.txs, old] }, REF);
    expect(L.classify(old)).toBe('neutre');
    expect(L.classify({ ...old, label: 'Salaire' })).toBe('revenu');
  });
});
