/** Relevé de dette publié : chiffré ici, la clé voyage seulement dans le lien. */
import { convert, type RateRow } from './money';
import type { Debt, Tx } from './types';

export interface DebtMove { id: string; date: string; amount: number; note?: string }
export interface DebtView {
  kind: 'debt';
  person: string;
  direction: 'dette' | 'creance';
  label?: string;
  currency: string;
  initialAmount: number;
  ownerRole: 'debtor' | 'creditor';
  movements: DebtMove[];
  publishedAt: string;
}

export function debtMovements(
  d: Debt,
  txs: Tx[],
  accounts: { id: string; currency: string }[],
  main: string,
  rates: RateRow[],
): DebtMove[] {
  const kind = d.direction === 'dette' ? 'debt_repay' : 'loan_back';
  return txs
    .filter((t) => t.debtId === d.id && t.kind === kind)
    .map((t) => {
      const cur = accounts.find((a) => a.id === t.accountId)?.currency ?? d.currency;
      const amount = convert(t.amount, cur, d.currency, main, rates, t.date);
      if (t.amount > 0 && amount === 0 && cur !== d.currency) throw new Error('Il manque un taux de change pour publier ce remboursement.');
      return { id: t.id, date: t.date, amount, note: t.notes || undefined };
    })
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.id.localeCompare(b.id)));
}

export function toDebtView(d: Debt, movements: DebtMove[]): DebtView {
  return {
    kind: 'debt', person: d.person, direction: d.direction, label: d.label, currency: d.currency,
    initialAmount: d.initialAmount, ownerRole: d.direction === 'dette' ? 'debtor' : 'creditor',
    movements, publishedAt: new Date().toISOString(),
  };
}
