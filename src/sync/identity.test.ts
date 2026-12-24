import { describe, expect, it } from 'vitest';
import { authSecret, loginError, newLoginError, normalizeLogin, passwordError } from './identity';

describe('identifiant', () => {
  it('normalise les numéros béninois', () => {
    expect(normalizeLogin('01 97 12 34 56')).toBe('+2290197123456');
    expect(normalizeLogin('97123456')).toBe('+2290197123456');
    expect(normalizeLogin('00229 01 97 12 34 56')).toBe('+2290197123456');
    expect(normalizeLogin('+225 07 07 07 07 07')).toBe('+2250707070707');
    expect(normalizeLogin(' Awa@Mail.BJ ')).toBe('awa@mail.bj');
  });
  it('refuse un identifiant invalide', () => {
    expect(loginError('abc')).not.toBeNull();
    expect(loginError('01 97 12 34 56')).toBeNull();
  });
  it('nouveau compte : refuse un numéro avec un chiffre en trop ou en moins', () => {
    expect(newLoginError('01 68 77 92 916')).not.toBeNull();
    expect(newLoginError('01 97 12 34 5')).not.toBeNull();
    expect(newLoginError('+229 01 97 12 34 567')).not.toBeNull();
    expect(newLoginError('01 97 12 34 56')).toBeNull();
    expect(newLoginError('97 12 34 56')).toBeNull();
    expect(newLoginError('+225 07 07 07 07 07')).toBeNull();
    expect(newLoginError('awa@mail.bj')).toBeNull();
  });
  it('mot de passe', () => {
    expect(passwordError('1234567890')).not.toBeNull();
    expect(passwordError('Cotonou2026')).toBeNull();
  });
  it('dérivé identique au serveur', async () => {
    // valeur calculée avec server/sync/identity.py auth_secret("Cotonou2026", "+2290197123456")
    expect(await authSecret('Cotonou2026', '+2290197123456')).toBe('BqFLn4SRWBbzoYSl/ZRDKvaNj//4G1aUaKzAMDGG6/0=');
  });
});
