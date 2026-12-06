/** Publication et lecture d'une tontine partagée. Le serveur ne reçoit que le chiffré. */
import { db } from '../db/db';
import { save } from '../db/repo';
import { getKey, openText, sealText } from '../db/secure';
import { openShared } from '../engine/shareOpen';
import { newShareSecret, sealView, toView } from '../engine/tontineShare';
import type { Cotisation } from '../engine/types';
import { emitSharePublished, notifyBoard, readBoard, watchBoard } from './board';
import { api, ApiError } from './sync';

export interface Follow { id: string; key: string; name: string; addedAt: string }

const TONTINE_FOLLOWS = 'tontine-follows';

export async function loadFollows(metaId = TONTINE_FOLLOWS): Promise<Follow[]> {
  const key = getKey();
  const row = await db.meta.get(metaId);
  if (!key || !row?.sealed) return [];
  try { return JSON.parse(openText(key, String(row.sealed))) as Follow[]; } catch { return []; }
}

export async function rememberFollow(f: Follow, metaId = TONTINE_FOLLOWS) {
  const key = getKey();
  if (!key) throw new Error('Ouvre d\'abord ton coffre.');
  const list = (await loadFollows(metaId)).filter((x) => x.id !== f.id);
  await db.meta.put({ id: metaId, sealed: sealText(key, JSON.stringify([f, ...list].slice(0, 30))) });
}

export async function forgetFollow(id: string, metaId = TONTINE_FOLLOWS) {
  const key = getKey();
  if (!key) return;
  const list = (await loadFollows(metaId)).filter((x) => x.id !== id);
  await db.meta.put({ id: metaId, sealed: sealText(key, JSON.stringify(list)) });
}

export async function publishCotisation(c: Cotisation, opts?: { notify?: boolean }) {
  if (!c.shareId || !c.shareKey) return;
  const [payments, expenses] = await Promise.all([db.cotisPayments.toArray(), db.cotisExpenses.toArray()]);
  const payload = sealView(c.shareKey, toView(c, payments, expenses));
  const res = await api(`/shares/${c.shareId}/`, { method: 'PUT', body: JSON.stringify({ payload, owner_seat: 'organizer' }) }) as { updated_at: string };
  emitSharePublished(c.shareId);
  await inviteMembers(c.id).catch(() => {});
  if (opts?.notify) {
    await notifyBoard(c.shareId, {
      title: 'Tontine à vérifier',
      body: 'Un versement a été enregistré. Ouvre le suivi pour le signer.',
      path: '/cotisations',
    }).catch(() => {});
  }
  return res;
}

/** Dépose une invitation chiffrée pour chaque membre qui a un numéro et ne l'a pas encore reçue.
 *  On ne sait jamais si le numéro est inscrit : le lien reste à envoyer soi-même (WhatsApp, SMS). */
export async function inviteMembers(cotisationId: string) {
  const c = await db.cotisations.get(cotisationId);
  if (!c?.shareId || !c.shareKey) return 0;
  const todo = c.participants.filter((p) => p.phone && p.phone !== p.invitedPhone && p.id !== c.myParticipantId);
  if (!todo.length) return 0;
  const { inviteByPhone } = await import('./mailbox');
  const from = (await db.settings.get('main'))?.userName ?? '';
  const done = new Set<string>();
  for (const p of todo) {
    try {
      await inviteByPhone(p.phone!, { kind: 'tontine', id: c.shareId, key: c.shareKey, seat: p.id, title: c.name, from });
      done.add(p.id);
    } catch { /* on réessaiera à la prochaine publication */ }
  }
  if (!done.size) return 0;
  const fresh = (await db.cotisations.get(cotisationId)) ?? c;
  await save('cotisations', { ...fresh, participants: fresh.participants.map((p) => done.has(p.id) ? { ...p, invitedPhone: p.phone } : p) }, 'Invitations envoyées aux membres');
  return done.size;
}

export async function enableShare(c: Cotisation) {
  const secret = c.shareId && c.shareKey ? { id: c.shareId, key: c.shareKey } : newShareSecret();
  const next = { ...c, shareId: secret.id, shareKey: secret.key };
  await save('cotisations', next, 'Suivi de tontine activé');
  await publishCotisation(next);
  return next;
}

export async function disableShare(c: Cotisation) {
  if (c.shareId) await api(`/shares/${c.shareId}/`, { method: 'DELETE' }).catch(() => {});
  const next = { ...c, shareId: undefined, shareKey: undefined };
  await save('cotisations', next, 'Suivi de tontine coupé');
  return next;
}

export async function fetchShare(id: string, key: string) {
  const info = await readBoard(id);
  await watchBoard(id).catch(() => {});
  let opened: ReturnType<typeof openShared>;
  try { opened = openShared(key, info.payload); }
  catch { throw new ApiError('Ce lien ne permet pas de lire le suivi.', 400); }
  const name = opened.kind === 'tontine' ? opened.view.name : opened.view.person;
  await rememberFollow({ id, key, name, addedAt: new Date().toISOString() }, opened.kind === 'debt' ? 'debt-follows' : TONTINE_FOLLOWS).catch(() => {});
  return { ...opened, ...info, id, key };
}
