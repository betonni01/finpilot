import { describe, expect, it } from 'vitest';
import { isOldHost, moveWay, newHomeReady, NEW_HOST, safeToMove } from './moving';

describe('déménagement vers miniyi.bj', () => {
  it('seules les anciennes adresses proposent de déménager', () => {
    expect(isOldHost('finpilot-pilotage.web.app')).toBe(true);
    expect(isOldHost(NEW_HOST)).toBe(false);
    expect(isOldHost('localhost')).toBe(false);
  });
  it('choisit le bon chemin', () => {
    expect(moveWay({ enabled: true, access: 'x', email: 'a' })).toBe('account');
    expect(moveWay({ enabled: true, email: 'a' })).toBe('reconnect');
    expect(moveWay({ enabled: false, email: '' })).toBe('none');
    expect(moveWay(undefined)).toBe('none');
  });
  it('ne laisse pas partir tant que tout n\'est pas envoyé', () => {
    const t = Date.parse('2026-12-29T10:00:00Z');
    const ok = { lastError: null, lastSyncAt: '2026-12-29T10:00:05Z' };
    expect(safeToMove(ok, 0, t)).toBe(true);
    expect(safeToMove(ok, 2, t)).toBe(false);
    expect(safeToMove({ ...ok, lastError: 'Hors ligne' }, 0, t)).toBe(false);
    expect(safeToMove({ ...ok, lastSyncAt: '2026-12-29T09:00:00Z' }, 0, t)).toBe(false);
    expect(safeToMove(undefined, 0, t)).toBe(false);
  });
  it('reste muet tant que la nouvelle adresse ne répond pas', async () => {
    expect(await newHomeReady((async () => { throw new Error('dns'); }) as never)).toBe(false);
    expect(await newHomeReady((async () => new Response('<html>', { status: 200 })) as never)).toBe(false);
    expect(await newHomeReady((async () => new Response('{"app":"finpilot"}')) as never)).toBe(true);
  });
});
