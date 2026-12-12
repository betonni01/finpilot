import { describe, expect, it } from 'vitest';
import { Ledger } from './ledger';
import { ask } from './assistant';
import { REF, s } from './fixture.benin';

const L = new Ledger(s, REF);
// « Combien je peux dépenser… » doit toujours donner ce qu'on peut dépenser, pas la date du salaire ni le solde prévu.
describe('ce que je peux dépenser', () => {
  for (const q of ["Combien je peux dépenser jusqu'à mon prochain salaire ?", "Pito, combien je peux dépenser jusqu'au prochain salaire", "Combien est-ce que je peux dépenser aujourd'hui ?", 'je peux dépenser combien par jour']) {
    it(q, () => expect(ask(L, q).text[0]).toMatch(/Tu peux dépenser environ .* par jour/));
  }
  it('la date du salaire reste une question à part', () => expect(ask(L, 'Quand tombe mon prochain salaire ?').text[0]).toMatch(/^Salaire/));
});
