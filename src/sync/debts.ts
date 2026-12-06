/** Suivi chiffré d'une dette. Le serveur ne reçoit que le chiffré, et la notification ne contient pas le montant. */
import { db } from '../db/db';
import { save } from '../db/repo';
import { debtMovements, toDebtView } from '../engine/debtShare';
import { newShareSecret, sealJson } from '../engine/tontineShare';
import type { Debt } from '../engine/types';
import { emitSharePublished, notifyBoard } from './board';
import { api } from './sync';

export async function publishDebt(d: Debt, opts?: { notify?: boolean; title?: string; body?: string }) {
  if (!d.shareId || !d.shareKey) return;
  const [txs, accounts, settings, rates] = await Promise.all([
    db.txs.toArray(), db.accounts.toArray(), db.settings.get('main'), db.rates.toArray(),
  ]);
  const movements = debtMovements(d, txs, accounts, settings?.mainCurrency ?? d.currency, rates);
  const payload = sealJson(d.shareKey, toDebtView(d, movements));
  const owner_seat = d.direction === 'dette' ? 'debtor' : 'creditor';
  await api(`/shares/${d.shareId}/`, { method: 'PUT', body: JSON.stringify({ payload, owner_seat }) });
  emitSharePublished(d.shareId);
  if (opts?.notify) {
    await notifyBoard(d.shareId, {
      title: opts.title ?? 'Dette à vérifier',
      body: opts.body ?? 'Un remboursement a été enregistré. Ouvre le suivi pour le signer.',
      path: '/dettes',
    }).catch(() => {});
  }
}

export async function enableDebtShare(d: Debt) {
  const secret = d.shareId && d.shareKey ? { id: d.shareId, key: d.shareKey } : newShareSecret();
  const next = { ...d, shareId: secret.id, shareKey: secret.key };
  await save('debts', next, 'Suivi de dette activé');
  await publishDebt(next);
  return next;
}

export async function disableDebtShare(d: Debt) {
  if (d.shareId) await api(`/shares/${d.shareId}/`, { method: 'DELETE' }).catch(() => {});
  const next = { ...d, shareId: undefined, shareKey: undefined };
  await save('debts', next, 'Suivi de dette coupé');
  return next;
}
