// @vitest-environment node
import 'fake-indexeddb/auto';
import { beforeEach, expect, it } from 'vitest';
import { addPiece, keepContact, KEEP_DAYS, keptContact, odb, outingBlob, outingKey, rekeyOutings, tidyOutings, type Outing } from './outings';
import { randomBytes, setKey } from './secure';

const at = new Date('2026-12-25T20:00:00Z');
const outing = (id: string, p: Partial<Outing> = {}): Outing => ({ id, startedAt: at.toISOString(), endedAt: null, ms: 0, size: 0, mime: 'audio/webm', gaps: [], keep: false, alertAt: null, ...p });
const bytes = (s: string) => new TextEncoder().encode(s);
let dek: Uint8Array;
beforeEach(async () => { await Promise.all([odb.outings.clear(), odb.pieces.clear(), odb.keys.clear()]); dek = randomBytes(32); setKey(dek); });

it('le son est chiffré sur le téléphone et se relit dans l\'ordre', async () => {
  const key = await outingKey(); const o = outing('a'); await odb.outings.put(o);
  await addPiece('a', 1, bytes('soir'), key, { size: 8 }); await addPiece('a', 0, bytes('bon'), key, { size: 3 });
  expect(await (await outingBlob(o)).text()).toBe('bonsoir');
  expect((await odb.pieces.toArray()).some((p) => new TextDecoder().decode(p.data).includes('bon'))).toBe(false);
});
it('reste lisible quand la clé du coffre change, illisible sans elle', async () => {
  const key = await outingKey(); await odb.outings.put(outing('a')); await addPiece('a', 0, bytes('preuve'), key, { size: 6 });
  await keepContact({ name: 'Awa' });
  const next = randomBytes(32); await rekeyOutings(dek, next); setKey(next);
  expect(await (await outingBlob(outing('a'))).text()).toBe('preuve');
  expect(await keptContact()).toEqual({ name: 'Awa' });
  expect(JSON.stringify(await odb.keys.toArray())).not.toContain('Awa');
  setKey(randomBytes(32)); await expect(outingBlob(outing('a'))).rejects.toThrow();
});
it('ferme un enregistrement coupé net et efface les vieux, sauf ceux qu\'on garde', async () => {
  const key = await outingKey(); const old = new Date(at.getTime() - (KEEP_DAYS + 1) * 86400e3).toISOString();
  await odb.outings.bulkPut([outing('coupé'), outing('vide'), outing('vieux', { startedAt: old, size: 1, endedAt: old }), outing('gardé', { startedAt: old, size: 1, endedAt: old, keep: true }), outing('en cours')]);
  await addPiece('coupé', 0, bytes('x'), key, { size: 1 }); await addPiece('vieux', 0, bytes('x'), key, {});
  await tidyOutings('en cours', at.getTime());
  expect((await odb.outings.toArray()).map((o) => o.id).sort()).toEqual(['coupé', 'en cours', 'gardé']);
  expect((await odb.outings.get('coupé'))!.endedAt).toBeTruthy();
  expect(await odb.pieces.where('rec').equals('vieux').count()).toBe(0);
});
