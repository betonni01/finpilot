import { describe, expect, it } from 'vitest';
import { REF, s } from './fixture.benin';
import { Ledger } from './ledger';
import { route } from './flows';
import { turn, type FlowEnv } from './flow';
import { ask } from './assistant';

const L = new Ledger(s, REF);
const e: FlowEnv = { s, L, ref: REF, main: 'XOF' };
const first = (said: string) => { const r = route(said, e); if (!r.flow) return { r, id: undefined, stage: undefined, say: '' }; const t = turn(r.flow, e, '', true); return { r, id: r.flow.id, stage: t.stage, say: t.say.replace(/[\u00a0\u202f]/g, ' ') }; };

describe('dans le doute, Pito demande ou ne note rien', () => {
  it.each([
    ['Koffi m\'a rendu 5000 et Awa 3000', /une par une/],
    ['j\'ai vendu 3 pagnes à 5000, ça fait 12000', /ne tombe pas juste/],
    ['Rodrigue m\'a rendu 2000 hier', /C'est l'inverse/],
    ['la semaine dernière j\'ai payé 5000 de carburant', /quel jour/],
    ['l\'autre jour Koffi m\'a rendu 2000', /quel jour/],
    ['j\'ai payé 5 francs de pain', /et pas 5 000/],
  ])('%s', (said, re) => { const x = first(said); expect(x.say).toMatch(re); });
});
describe('le compte est juste', () => {
  it.each([
    ['j\'ai vendu 3 pagnes à 5000, ça fait 15000', '15 000 F CFA'],
    ['j\'ai vendu 3 savons à 1500, ça fait 1500', '1 500 F CFA'],
    ['j\'ai acheté deux savons, 1200 francs', '1 200 F CFA'],
  ])('%s', (said, sum) => { const x = first(said); expect(x.stage).toBe('confirm'); expect(x.say).toContain(sum); });
});
describe('une question ne note jamais rien', () => {
  it.each(['est-ce qu\'Awa a payé ?', 'combien m\'a rapporté le riz', 'qui n\'a pas cotisé ?'])('%s', (said) => expect(route(said, e).flow).toBeUndefined());
});
describe('pas compris, ou pas possible : deux réponses différentes', () => {
  it('dit ce qu\'il ne peut pas faire, avec une autre voie', () => expect(route('mets de la musique', e).cant).toMatch(/Je ne peux pas/));
  it('dit qu\'il n\'a pas compris', () => { const a = ask(L, 'bidule machin chose'); expect(a.unknown).toBe(true); expect(a.text[0]).toMatch(/pas compris/); });
});
describe('montants : une part, un ajout, plusieurs tours', () => {
  it.each([
    ['j\'ai payé la moitié du loyer', '20 000 F CFA'],
    ['j\'ai payé 3 mois de loyer', '120 000 F CFA'],
    ['Awa a payé 3 tours', '30 000 F CFA'],
    ['Koffi m\'a versé la moitié', '15 000 F CFA'],
    ['augmente mon budget restaurant de 5000', '25 000 F CFA'],
    ['baisse mon budget restaurant de 5000', '15 000 F CFA'],
    ['le loyer passe à 45000 le mois prochain', '45 000 F CFA'],
    ['j\'ai donné 3000 sur les 10000 que je devais à Rodrigue', '3 000 F CFA à Rodrigue'],
  ])('%s', (said, sum) => { const x = first(said); expect(x.stage).toBe('confirm'); expect(x.say).toContain(sum); });
});
describe('l\'argent va dans le bon sens', () => {
  it.each([
    ['j\'ai reçu un virement de 75000 sur Ecobank', { id: 'tx', kind: 'income' }],
    ['j\'ai mis 10000 sur mon compte épargne', { id: 'transfer' }],
    ['j\'ai récupéré ma moto au garage pour 15000', { id: 'choose' }],
    ['je vais payer 5000 au maçon demain', { id: 'rule' }],
    ['il faut payer 15000 d\'écolage le 20 janvier', { id: 'rule' }],
  ] as [string, { id: string; kind?: string }][])('%s', (said, w) => { const x = first(said); expect(x.id).toBe(w.id); if (w.kind) expect(x.r.flow!.data.kind).toBe(w.kind); });
});
