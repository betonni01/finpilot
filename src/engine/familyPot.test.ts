import { describe, expect, it } from 'vitest';
import { potOf } from './familyPot';
import type { FamilyEntry, FamilySettings } from '../sync/family';

const S: FamilySettings = { budget: 0, currency: 'XOF', share: 5000, shareStart: '2026-11-01', collect: { holder: 'maman', name: 'Maman', operator: 'mtn', phone: '+2290197000000' } };
let n = 0;
const e = (p: Partial<FamilyEntry>): FamilyEntry => ({ id: ++n, author: 'awa', createdAt: '', kind: 'apport', label: '', amount: 5000, currency: 'XOF', date: '2026-12-06', ...p });

describe('caisse commune', () => {
  it('un envoi déclaré ne compte qu\'une fois confirmé par celui qui tient la caisse', () => {
    const a = e({ period: '2026-12-01', status: 'declared' });
    const fake = e({ kind: 'confirm', ref: a.id, ok: true, author: 'awa', amount: 0 });
    let v = potOf([a, fake], S, ['awa'], 'papa', '2026-12-06');
    expect(v.balance).toBe(0);
    expect(v.pending.map((x) => x.id)).toEqual([a.id]);
    const ok = e({ kind: 'confirm', ref: a.id, ok: true, author: 'maman', amount: 0 });
    v = potOf([a, fake, ok], S, ['awa'], 'papa', '2026-12-06');
    expect(v.balance).toBe(5000);
    expect(v.pending).toEqual([]);
  });
  it('les dépenses sortent de la caisse ; un refus ne compte pas', () => {
    const a = e({ status: 'declared', period: '2026-11-01' });
    const no = e({ kind: 'confirm', ref: a.id, ok: false, author: 'maman', amount: 0 });
    const cash = e({ author: 'maman', amount: 20000 });
    const spend = e({ kind: 'depense', amount: 7000, author: 'papa' });
    expect(potOf([a, no, cash, spend], S, [], 'papa', '2026-12-06').balance).toBe(13000);
  });
  it('état de chacun avec la part du mois', () => {
    const nov = e({ period: '2026-11-01' });
    const dec = e({ period: '2026-12-01' });
    const v = potOf([nov, dec, e({ author: 'koffi', period: '2026-11-01' })], S, ['awa', 'koffi'], 'papa', '2026-12-06');
    expect(v.standings.get('awa')?.state).toBe('ok');
    expect(v.standings.get('koffi')?.state).toBe('late');
    expect(v.standings.get('koffi')?.owed).toBe(5000);
  });
});
