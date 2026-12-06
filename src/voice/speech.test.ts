import { describe, expect, it } from 'vitest';
import { splitSpoken, toSpoken } from './speech';

describe('lecture à voix haute', () => {
  it('lit toute une réponse de plusieurs phrases, découpée en morceaux courts', () => {
    const long = Array.from({ length: 8 }, (_, i) => `Phrase numéro ${i + 1} avec quelques mots pour faire une réponse assez longue.`).join(' ');
    const parts = splitSpoken(toSpoken([long]));
    expect(parts.length).toBeGreaterThanOrEqual(4);
    expect(parts.every((p) => p.length <= 160)).toBe(true);
    expect(parts.join(' ')).toContain('Phrase numéro 8');
  });
  it('coupe une phrase sans ponctuation sur un espace', () => {
    const parts = splitSpoken('mot '.repeat(100).trim());
    expect(parts.every((p) => p.length <= 160 && !p.startsWith(' '))).toBe(true);
    expect(parts.join(' ').split(' ').length).toBe(100);
  });
  it('signale la suite à l\'écran seulement pour une réponse très longue', () => {
    expect(toSpoken(['Court.'])).not.toMatch(/suite/);
    expect(toSpoken(['Une phrase. '.repeat(120)])).toMatch(/La suite est à l'écran\.$/);
  });
});
