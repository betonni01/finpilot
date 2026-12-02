import { describe, expect, it } from 'vitest';
import { digestOf, monthBody, paymentBody, repaymentBody } from './signDigest';

describe('empreintes de signature', () => {
  it('reste stable et change avec le montant', async () => {
    const a = paymentBody('p1', '2026-11-01', 5000, ['2026-11-02', '2026-11-01']);
    const b = paymentBody('p1', '2026-11-01', 5000, ['2026-11-01', '2026-11-02']);
    expect(await digestOf(a)).toBe(await digestOf(b));
    expect(await digestOf(paymentBody('p1', '2026-11-01', 4000, ['2026-11-01']))).not.toBe(await digestOf(a));
    const month = monthBody('2026-11-01', [
      { participantId: 'b', amount: 1, dates: ['2026-11-02'] },
      { participantId: 'a', amount: 1, dates: ['2026-11-01'] },
    ]);
    expect(month.lines.map((l) => l.participantId)).toEqual(['a', 'b']);
    expect(await digestOf(repaymentBody('tx', '2026-11-03', 1500))).toHaveLength(64);
  });
});
