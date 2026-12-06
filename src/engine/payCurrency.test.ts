import { describe, expect, it } from 'vitest';
import { convert, curShort, payCurrencies } from './money';

describe('devise d\'une opération', () => {
  it('propose la devise du compte en premier, puis FCFA, euro, dollar', () => {
    expect(payCurrencies('XOF').slice(0, 3).map((c) => c.value)).toEqual(['XOF', 'EUR', 'USD']);
    expect(payCurrencies('EUR').slice(0, 3).map((c) => c.value)).toEqual(['EUR', 'XOF', 'USD']);
    expect(payCurrencies('XOF')[0].label).toBe('FCFA');
  });
  it('affiche un nom court', () => {
    expect(curShort('XOF')).toBe('F');
    expect(curShort('EUR')).toBe('€');
    expect(curShort('NGN')).toBe('NGN');
  });
  it('50 € payés depuis un compte en FCFA = 32 798 F (parité fixe)', () => {
    const rates = [{ currency: 'XOF', rate: 1 / 655.957, updatedAt: '' }];
    expect(convert(5000, 'EUR', 'XOF', 'EUR', rates)).toBe(32798);
  });
});
