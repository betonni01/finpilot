import { describe, expect, it } from 'vitest';
import { askCalc } from './calc';
import { rephrase } from './rephrase';

const say = (t: string) => askCalc(t, 'XOF')?.text[0].replace(/[\u00a0\u202f]/g, ' ') ?? null;
describe('calculs', () => {
  it.each([
    ['calcule 15 pour cent de 80000', '12 000'], ['partage 90000 entre 4 personnes', '22 500'], ['partage 100 000 francs entre 3', '33 333'],
    ['combien font 3 fois 2500', '7 500'], ['si je mets 1000 par jour j\'aurai combien dans un an', '365 000'], ['si je mets 5000 par mois j\'aurai combien en 2 ans', '120 000'],
  ])('%s', (q, r) => expect(say(q)).toContain(r));
  it.each(['j\'ai payé 5000 pour 4 personnes', 'répartis mon revenu', 'crée un objectif de 50000'])('laisse passer : %s', (q) => expect(askCalc(q, 'XOF')).toBeNull());
});
describe('un seul montant compte', () => {
  it.each([
    ['Awa a versé 5000 sur 10000', 'Awa a versé 5000'], ['j\'ai vendu à 4 000 au lieu de 6 000 francs', 'j\'ai vendu à 4 000'], ['j\'ai payé 15000 sur les 40000 du loyer', 'j\'ai payé 15000 du loyer'],
    ['j\'ai payé 3500 pas 5300', 'j\'ai payé 3500'], ['j\'ai payé 50000 sur 6 mois', 'j\'ai payé 50000 sur 6 mois'], ['j\'ai mis 5000 sur MoMo', 'j\'ai mis 5000 sur MoMo'],
  ])('%s', (a, b) => expect(rephrase(a, 'XOF').trim()).toBe(b));
});
