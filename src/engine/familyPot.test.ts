import { describe, expect, it } from 'vitest';
import { beninDay, leftToday, limitFor, overLimit, periodKey, potOf, spentOn, tampered } from './familyPot';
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
  it('plafond par personne et par jour, compté sur l\'heure d\'enregistrement', () => {
    const L: FamilySettings = { ...S, dailyLimit: 10000 };
    const at = (h: string) => new Date(`2026-12-06T${h}+01:00`).toISOString();
    const a = e({ kind: 'depense', amount: 6000, createdAt: at('09:00:00'), date: '2026-12-01' });
    const b = e({ kind: 'depense', amount: 3000, createdAt: at('12:00:00') });
    const other = e({ kind: 'depense', amount: 9000, author: 'koffi', createdAt: at('12:00:00') });
    const list = [a, b, other];
    expect(spentOn(list, 'awa', '2026-12-06')).toBe(9000);
    expect(leftToday(list, L, 'awa', '2026-12-06')).toBe(1000);
    expect(leftToday(list, L, 'koffi', '2026-12-06')).toBe(1000);
    expect(leftToday(list, L, 'awa', '2026-12-07')).toBe(10000);
    expect(leftToday(list, S, 'awa', '2026-12-06')).toBeNull();
    const c = e({ kind: 'depense', amount: 2000, createdAt: at('18:00:00') });
    expect([...overLimit([...list, c], L)]).toEqual([c.id]);
  });
  it('plafond différent pour chaque membre', () => {
    const L: FamilySettings = { ...S, dailyLimit: 99999, limits: { awa: 3000, koffi: 0 } };
    expect(limitFor(L, 'awa')).toBe(3000);
    expect(limitFor(L, 'koffi')).toBe(0);
    expect(limitFor(L, 'papa')).toBe(0);
    const at = new Date('2026-12-06T10:00:00+01:00').toISOString();
    const a = e({ kind: 'depense', amount: 4000, createdAt: at });
    const k = e({ kind: 'depense', amount: 50000, author: 'koffi', createdAt: at });
    expect(leftToday([a, k], L, 'awa', '2026-12-06')).toBe(0);
    expect(leftToday([a, k], L, 'koffi', '2026-12-06')).toBeNull();
    expect([...overLimit([a, k], L)]).toEqual([a.id]);
  });
  it('jour du Bénin et lignes modifiées hors de l\'app', () => {
    expect(beninDay(new Date('2026-12-06T23:30:00Z'))).toBe('2026-12-07');
    expect(beninDay(new Date('2026-12-06T22:59:00Z'))).toBe('2026-12-06');
    expect(tampered(e({ kind: 'depense', amount: 5000 }))).toBe(false);
    expect(tampered(e({ kind: 'depense', amount: 5000, srvKind: 'depense', srvSpend: 5000 }))).toBe(false);
    expect(tampered(e({ kind: 'depense', amount: 50000, srvKind: 'depense', srvSpend: 500 }))).toBe(true);
    expect(tampered(e({ kind: 'depense', amount: 50000, srvKind: 'apport', srvSpend: 0 }))).toBe(true);
  });
  it('plafond par semaine (lundi → dimanche) ou par mois', () => {
    expect(periodKey('2026-12-13', 'week')).toBe('2026-12-07');
    expect(periodKey('2026-12-07', 'week')).toBe('2026-12-07');
    expect(periodKey('2026-12-06', 'week')).toBe('2026-11-30');
    expect(periodKey('2026-12-31', 'month')).toBe('2026-12');
    const at = (d: string) => new Date(`${d}T10:00:00+01:00`).toISOString();
    const list = [e({ kind: 'depense', amount: 4000, createdAt: at('2026-12-07') }), e({ kind: 'depense', amount: 3000, createdAt: at('2026-12-02') })];
    const W: FamilySettings = { ...S, limits: { awa: 10000 }, limitPeriods: { awa: 'week' } };
    const M: FamilySettings = { ...S, limits: { awa: 10000 }, limitPeriods: { awa: 'month' } };
    expect(leftToday(list, W, 'awa', '2026-12-09')).toBe(6000);
    expect(leftToday(list, M, 'awa', '2026-12-09')).toBe(3000);
    expect(leftToday(list, M, 'awa', '2027-01-02')).toBe(10000);
  });
});
