/** Relevé de dette publié : chiffré ici, la clé voyage seulement dans le lien. */
import { convert, type RateRow } from './money';
import { fmt } from './money';
import type { Debt, DebtCorrection, Tx } from './types';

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
  /** corrections importantes, avec date et motif (anciennes versions publiées : absent) */
  corrections?: DebtCorrection[];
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
    movements, corrections: d.corrections ?? [], publishedAt: new Date().toISOString(),
  };
}

const dateFr = (d?: string | null) => (d ? d.split('-').reverse().join('/') : 'aucune');
/**
 * Ce qui change d'important entre deux versions d'une dette. Ces changements demandent un motif et restent
 * dans l'historique : pas de modification silencieuse.
 */
export function debtChanges(before: Debt, after: Debt): Omit<DebtCorrection, 'at' | 'reason'>[] {
  const out: Omit<DebtCorrection, 'at' | 'reason'>[] = [];
  if (before.initialAmount !== after.initialAmount || before.currency !== after.currency) {
    out.push({ what: 'Montant initial', before: fmt(before.initialAmount, before.currency), after: fmt(after.initialAmount, after.currency) });
  }
  if (before.person.trim() !== after.person.trim()) out.push({ what: 'Personne', before: before.person, after: after.person });
  if ((before.createdAt ?? '') !== (after.createdAt ?? '')) out.push({ what: 'Date', before: dateFr(before.createdAt), after: dateFr(after.createdAt) });
  if ((before.dueDate ?? null) !== (after.dueDate ?? null)) out.push({ what: 'Date limite', before: dateFr(before.dueDate), after: dateFr(after.dueDate) });
  if ((before.rate ?? 0) !== (after.rate ?? 0)) out.push({ what: 'Taux annuel', before: `${before.rate ?? 0} %`, after: `${after.rate ?? 0} %` });
  return out;
}

/** Ajoute les corrections à la dette (horodatées, avec le motif). */
export function withCorrections(before: Debt, after: Debt, reason: string, at = new Date().toISOString()): Debt {
  const changes = debtChanges(before, after);
  if (!changes.length) return { ...after, corrections: before.corrections ?? [] };
  return { ...after, corrections: [...(before.corrections ?? []), ...changes.map((c) => ({ ...c, at, reason: reason.trim() }))] };
}
