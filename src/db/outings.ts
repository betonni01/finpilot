/**
 * Enregistrements du mode Sortie : une base à part, sur ce téléphone seulement, jamais synchronisée.
 * Le son est chiffré morceau par morceau (toutes les 5 s) : si le téléphone s'éteint, ce qui précède reste lisible.
 * La clé des enregistrements est elle-même chiffrée par la clé du coffre.
 */
import Dexie, { type Table } from 'dexie';
import { b64, getKey, openBytes, openText, randomBytes, sealBytes, sealText, unb64 } from './secure';
import { activeProfile } from './profiles';

/** Moments où l'écran était éteint ou l'app cachée : le téléphone coupe le micro. */
export interface Gap { from: number; to: number }
export interface Outing { id: string; startedAt: string; endedAt: string | null; ms: number; size: number; mime: string; gaps: Gap[]; keep: boolean; alertAt?: string | null }
interface Piece { id: string; rec: string; at: number; data: Uint8Array }
interface KeyRow { id: string; k: string; prev?: string }

export const KEEP_DAYS = 30;
class OutingDB extends Dexie {
  outings!: Table<Outing, string>;
  pieces!: Table<Piece, string>;
  keys!: Table<KeyRow, string>;
  constructor(name: string) { super(name); this.version(1).stores({ outings: 'id', pieces: 'id, rec', keys: 'id' }); }
}
export const outingDbName = (profileDb: string) => `${profileDb}-sortie`;
export const odb = new OutingDB(outingDbName(typeof indexedDB !== 'undefined' && typeof localStorage !== 'undefined' ? activeProfile().dbName : 'finpilot'));

export async function outingKey(): Promise<Uint8Array> {
  const dek = getKey();
  if (!dek) throw new Error('Rouvre FinPilot avec ton code, puis réessaie.');
  const row = await odb.keys.get('main');
  for (const k of [row?.k, row?.prev]) { if (k) { try { return unb64(openText(dek, k)); } catch { /* clé du coffre changée : on essaie l'autre */ } } }
  if (row && (await odb.outings.count())) throw new Error('Les anciens enregistrements ne peuvent plus être ouverts. Efface-les pour en faire de nouveaux.');
  const key = randomBytes(32);
  await odb.keys.put({ id: 'main', k: sealText(dek, b64(key)) });
  return key;
}
/** Le contact, gardé chiffré sur le téléphone : son numéro reste disponible sans internet. */
export async function keepContact(c: unknown) { await odb.keys.put({ id: 'contact', k: sealText(await outingKey(), JSON.stringify(c)) }); }
export async function keptContact<T>(): Promise<T | null> { const row = await odb.keys.get('contact'); return row ? (JSON.parse(openText(await outingKey(), row.k)) as T) : null; }
/** La clé du coffre change (connexion à un compte) : les enregistrements restent lisibles avec la nouvelle comme avec l'ancienne. */
export async function rekeyOutings(from: Uint8Array | null, to: Uint8Array) {
  const row = await odb.keys.get('main');
  if (!row || !from) return;
  await odb.keys.put({ id: 'main', k: sealText(to, openText(from, row.k)), prev: row.k });
}
export async function addPiece(rec: string, n: number, bytes: Uint8Array, key: Uint8Array, patch: Partial<Outing>) {
  await odb.transaction('rw', odb.pieces, odb.outings, async () => {
    await odb.pieces.put({ id: `${rec}|${String(n).padStart(6, '0')}`, rec, at: Date.now(), data: sealBytes(key, bytes) });
    await odb.outings.update(rec, patch);
  });
}
export async function outingBlob(o: Outing): Promise<Blob> {
  const key = await outingKey();
  const rows = (await odb.pieces.where('rec').equals(o.id).toArray()).sort((a, b) => a.id.localeCompare(b.id));
  return new Blob(rows.map((r) => openBytes(key, r.data) as BlobPart), { type: o.mime });
}
export async function removeOuting(id: string) {
  await odb.transaction('rw', odb.pieces, odb.outings, async () => { await odb.pieces.where('rec').equals(id).delete(); await odb.outings.delete(id); });
}
/** À l'ouverture : ferme un enregistrement coupé net (batterie vide, app fermée) et efface les vieux, sauf ceux qu'on garde. */
export async function tidyOutings(current: string | null, now = Date.now()) {
  for (const o of await odb.outings.toArray()) {
    if (o.id === current) continue;
    if (!o.endedAt) {
      if (!o.size) { await removeOuting(o.id); continue; }
      const last = (await odb.pieces.where('rec').equals(o.id).toArray()).reduce((m, p) => Math.max(m, p.at), 0);
      await odb.outings.update(o.id, { endedAt: new Date(last || now).toISOString() });
    }
    if (!o.keep && now - Date.parse(o.startedAt) > KEEP_DAYS * 86400e3) await removeOuting(o.id);
  }
}
