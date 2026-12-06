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
  await inviteDebtor(d.id).catch(() => {});
  if (opts?.notify) {
    await notifyBoard(d.shareId, {
      title: opts.title ?? 'Dette à vérifier',
      body: opts.body ?? 'Un remboursement a été enregistré. Ouvre le suivi pour le signer.',
      path: '/dettes',
    }).catch(() => {});
  }
}

/** L'autre personne de la dette reçoit une invitation si on a son numéro (jamais de « numéro inscrit » affiché). */
export async function inviteDebtor(debtId: string) {
  const d = await db.debts.get(debtId);
  if (!d?.shareId || !d.shareKey || !d.phone || d.phone === d.invitedPhone) return false;
  const { inviteByPhone } = await import('./mailbox');
  const from = (await db.settings.get('main'))?.userName ?? '';
  // Si je dois l'argent, l'autre est le créancier ; si on me doit, l'autre est le débiteur.
  const seat = d.direction === 'dette' ? 'creditor' : 'debtor';
  await inviteByPhone(d.phone, { kind: 'debt', id: d.shareId, key: d.shareKey, seat, title: d.label || 'Dette entre vous', from });
  const fresh = (await db.debts.get(debtId)) ?? d;
  await save('debts', { ...fresh, invitedPhone: d.phone }, 'Invitation envoyée');
  return true;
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
