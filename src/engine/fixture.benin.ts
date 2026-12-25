/** Compte béninois type pour les tests de l'assistant : salaire le 28, zém, maquis, SBEE, tontine, épargne moto. */
import { DEFAULT_CATEGORIES, DEFAULT_SETTINGS } from '../db/db';
import type { Snapshot, Rule, Tx } from './types';
export const REF = '2026-12-06'; const now = '2026-10-01T10:00:00.000Z';
let n = 0;
const tx = (p: Partial<Tx>): Tx => ({ id: 't' + n++, kind: 'expense', date: '2026-12-02', amount: 0, accountId: 'mtn', label: 't', createdAt: now, updatedAt: now, ...p });
const rule = (p: Partial<Rule>): Rule => ({ id: 'r' + n++, label: 'r', kind: 'expense', amount: 0, accountId: 'bq', freq: 'monthly', interval: 1, startDate: '2026-10-01', certainty: 'certaine', essential: false, active: true, createdAt: now, updatedAt: now, ...p });
const acc = (id: string, name: string, type: any, bal: number, liquid = true) => ({ id, name, type, currency: 'XOF', initialBalance: bal, openedAt: '2026-10-01', archived: false, liquid, createdAt: now, updatedAt: now });
const txs: Tx[] = [];
for (const m of ['10', '11', '12']) {
  const days = m === '12' ? [1, 2, 3, 4, 5, 6] : Array.from({ length: 28 }, (_, i) => i + 1);
  for (const d of days) {
    const ds = `2026-${m}-${String(d).padStart(2, '0')}`;
    txs.push(tx({ date: ds, amount: 600, categoryId: 'deplacements', label: 'Zém', accountId: 'esp' }));
    if (d % 2) txs.push(tx({ date: ds, amount: 1500, categoryId: 'restaurants', label: 'Maquis' }));
    if (d % 7 === 0) txs.push(tx({ date: ds, amount: 12000, categoryId: 'courses', label: 'Marché Dantokpa' }));
  }
  txs.push(tx({ date: `2026-${m}-03`, amount: 9000, categoryId: 'electricite', label: 'SBEE' }));
  txs.push(tx({ date: `2026-${m}-04`, amount: 2000, categoryId: 'telephone', label: 'Crédit MTN' }));
}
txs.push(tx({ date: '2026-11-20', amount: 45000, categoryId: 'habillement', label: 'Pagnes mariage' }));
export const s: Snapshot = {
  accounts: [acc('mtn', 'MTN MoMo', 'mobile', 85000), acc('moov', 'Moov Money', 'mobile', 20000), acc('esp', 'Espèces', 'especes', 40000), acc('bq', 'Ecobank', 'banque', 250000), acc('ep', 'Épargne Ecobank', 'epargne', 300000, false)],
  txs, occurrences: [], goals: [{ id: 'g1', name: 'Moto', target: 600000, currency: 'XOF', priority: 2, isEmergency: false, deadline: '2027-06-30', accountId: 'ep', archived: false, createdAt: now }], goalMoves: [],
  rules: [rule({ label: 'Salaire', kind: 'income', amount: 180000, startDate: '2026-12-28' }), rule({ label: 'Loyer', amount: 40000, startDate: '2026-12-10', essential: true, categoryId: 'loyer' }), rule({ label: 'Écolage', amount: 25000, startDate: '2026-12-15', categoryId: 'scolarite', essential: true })],
  debts: [{ id: 'd1', direction: 'creance', person: 'Koffi', initialAmount: 30000, currency: 'XOF', createdAt: '2026-11-01', dueDate: '2026-12-20', priority: 2, archived: false }, { id: 'd2', direction: 'dette', person: 'Rodrigue', initialAmount: 50000, currency: 'XOF', createdAt: '2026-11-10', dueDate: '2027-01-15', priority: 1, archived: false }],
  cotisations: [{ id: 'c1', name: 'Tontine du marché', type: 'tontine', amount: 10000, currency: 'XOF', freq: 'monthly', startDate: '2026-09-01', participants: [{ id: 'me', name: 'Moi' }, { id: 'p2', name: 'Awa' }], myParticipantId: 'me', collective: false, archived: false, createdAt: now }],
  cotisPayments: [], cotisExpenses: [], projects: [], categories: DEFAULT_CATEGORIES as any,
  budgets: [{ id: 'b1', categoryId: 'restaurants', amount: 20000, period: 'monthly', rollover: false, active: true, createdAt: now }],
  wishes: [], scenarios: [], settings: { ...DEFAULT_SETTINGS, mainCurrency: 'XOF', safetyThreshold: 20000 } as any, rates: [],
};
/** Le même, avec ma part de tontine suivie dans les paiements prévus : le cas normal d'un membre. */
export const sMember: Snapshot = { ...s, rules: [...s.rules, rule({ label: 'Tontine du marché', amount: 10000, startDate: '2026-12-01', cotisationId: 'c1', accountId: 'mtn' })] };
