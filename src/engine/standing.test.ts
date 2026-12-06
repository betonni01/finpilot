import { describe, expect, it } from 'vitest';
import { normPhone, prettyPhone, standingOf } from './standing';

const v = { amount: 10000, freq: 'monthly' as const, startDate: '2026-10-05' };
const pay = (period: string, amount = 10000) => ({ participantId: 'awa', period, amount });

describe('état d\'un membre', () => {
  it('en retard : échéances passées non payées', () => {
    const s = standingOf(v, [pay('2026-10-05')], 'awa', '2026-12-06');
    expect(s.state).toBe('late');
    expect(s.owed).toBe(20000);
    expect(s.latePeriods).toEqual(['2026-11-05', '2026-12-05']);
    expect(s.next).toEqual({ period: '2026-11-05', amount: 10000 });
  });
  it('part payée à moitié', () => {
    const s = standingOf(v, [pay('2026-10-05'), pay('2026-11-05'), pay('2026-12-05', 4000)], 'awa', '2026-12-06');
    expect(s.owed).toBe(6000);
    expect(s.next).toEqual({ period: '2026-12-05', amount: 6000 });
  });
  it('à payer aujourd\'hui : pas encore en retard', () => {
    const s = standingOf(v, [pay('2026-10-05'), pay('2026-11-05')], 'awa', '2026-12-05');
    expect(s.state).toBe('due');
    expect(s.owed).toBe(10000);
    expect(s.latePeriods).toEqual([]);
  });
  it('à jour', () => {
    const s = standingOf(v, [pay('2026-10-05'), pay('2026-11-05'), pay('2026-12-05')], 'awa', '2026-12-06');
    expect(s.state).toBe('ok');
    expect(s.next?.period).toBe('2027-01-05');
  });
  it('en avance', () => {
    const s = standingOf(v, ['2026-10-05', '2026-11-05', '2026-12-05', '2027-01-05', '2027-02-05'].map((d) => pay(d)), 'awa', '2026-12-06');
    expect(s.state).toBe('ahead');
    expect(s.aheadBy).toBe(2);
    expect(s.next?.period).toBe('2027-03-05');
  });
});

describe('numéro Mobile Money', () => {
  it('accepte les formats courants', () => {
    expect(normPhone('01 97 12 34 56')).toBe('+2290197123456');
    expect(normPhone('+229 0197123456')).toBe('+2290197123456');
    expect(normPhone('97123456')).toBe('+2290197123456');
    expect(normPhone('12345')).toBeNull();
    // Autres pays : avec l'indicatif
    expect(normPhone('+228 90 12 34 56')).toBe('+22890123456');
    expect(normPhone('00225 07 12 34 56 78')).toBe('+2250712345678');
    expect(normPhone('+234 0803 123 4567')).toBe('+2348031234567');
    expect(normPhone('+221 77 123 45 67')).toBe('+221771234567');
    expect(normPhone('+228 90 12 34')).toBeNull();
    expect(normPhone('+999 12345678')).toBeNull();
    expect(prettyPhone('+22890123456')).toBe('+228 90 12 34 56');
    expect(prettyPhone('+2290197123456')).toBe('+229 01 97 12 34 56');
    expect(prettyPhone('+2290197123456')).toBe('+229 01 97 12 34 56');
  });
});

import { OPERATORS as OPS, ussdHref } from './standing';
describe('codes Mobile Money', () => {
  it('ouvre le menu avec le # encodé', () => {
    expect(ussdHref(OPS.mtn.ussd!)).toBe('tel:*880%23');
    expect(OPS.moov.ussd).toBe('*855#');
    expect(OPS.celtiis.ussd).toBe('*889#');
  });
});
