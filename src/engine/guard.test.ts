import { describe, expect, it } from 'vitest';
import { REF, s } from './fixture.benin';
import { Ledger } from './ledger';
import { route } from './flows';
import { answer, turn, type FlowEnv } from './flow';
import { sumsSaid } from './guard';

const e: FlowEnv = { s, L: new Ledger(s, REF), ref: REF, main: 'XOF' };
const first = (said: string) => { const r = route(said, e); return r.flow ? turn(r.flow, e, '', true) : null; };
describe('garde-fou : jamais un récapitulatif faux', () => {
  it.each([
    'j\'ai vendu un téléphone 60000, il a donné 20000', 'j\'ai payé le menuisier 45000, reste 15000', 'entre 3000 et 4000 de taxi',
    'j\'ai annulé la commande, le vendeur m\'a rendu 6000', 'remise de 1000 sur un pagne de 7000', 'j\'ai reçu mon salaire moins 20000 d\'avance',
    'j\'ai payé le loyer de novembre et décembre', 'Awa a cotisé pour Bertin', 'Awa a versé 10000 mais pas pour la tontine', 'on a tiré la tontine, Awa a reçu 20000',
    'j\'ai payé mille cinq', 'j\'ai rechargé mon compte MoMo de 10000', 'j\'ai mis 5000 pour la moto', 'prépare 25000 pour le loyer', 'j\'ai payé 8000 moins la réduction',
    'j\'ai payé la couturière 12000 avec 3000 de remise', 'j\'ai payé le loyer de novembre',
  ])('demande : %s', (said) => expect(first(said)?.stage).not.toBe('confirm'));
  it.each([
    ['trois fois 2000 de zém', 6000], ['j\'ai dépensé la moitié de 10000', 5000], ['sur les 50000 j\'ai dépensé 18000', 18000], ['j\'ai payé 1500 de zém hier', 1500], ['j\'ai payé 2000 et le reste demain', 2000], ['j\'ai payé 4000 par jour pendant trois jours', 12000], ['on n\'a plus de gaz, j\'ai payé 6500', 6500],
    ['j\'ai acheté un sac de riz de 25 kilos à 19500', 19500], ['j\'ai mis 3000 francs d\'essence dans la moto', 3000], ['j\'ai transféré 25000 d\'Ecobank vers MoMo', 25000], ['jeudi dernier Koffi m\'a remboursé 6000', 6000],
  ] as [string, number][])('compte juste : %s', (said, n) => { const t = first(said)!; expect(t.stage).toBe('confirm'); expect(t.st.data.amount).toBe(n); });
  it('le jour dit est le jour noté', () => expect(first('mardi j\'ai payé 4000 au mécanicien')!.st.data.date).toBe('2026-12-01'));
  it('après la question, le montant répondu est récité', () => {
    const t = answer(first('j\'ai payé le menuisier 45000, reste 15000')!.st, '45000', e);
    expect(t.stage).toBe('confirm'); expect(t.st.data.amount).toBe(45000);
  });
  it('les dates et les durées ne sont pas des montants', () => expect(sumsSaid('le 15 décembre 2026 j\'ai payé 5 000 pour 3 mois')).toEqual([5000]));
  it.each(['j\'ai donné 10000 à Rodrigue pour le rembourser', 'pour ma dette j\'ai envoyé 10000 à Rodrigue', 'hier j\'ai viré 10000 à Rodrigue pour ma dette', 'j\'ai fait un remboursement de 10000 à Rodrigue'])('la dette baisse : %s', (said) => { const t = first(said)!; expect(t.st.id).toBe('debtPay'); expect(t.st.data.amount).toBe(10000); });
  it('à quelqu\'un à qui je ne dois rien, Pito le dit', () => expect(first('j\'ai payé 5000 à Koffi pour le rembourser')!.stage).toBe('blocked'));
  it.each(['note 6000 de la caisse de la tontine pour la salle', 'j\'ai utilisé 6000 de la caisse de la tontine pour l\'eau', 'il a fallu 6000 de la caisse de la tontine pour le transport', 'avec la caisse de l\'association on a commandé une bâche à 6000'])('dépense de la caisse : %s', (said) => expect(first(said)!.st.id).toBe('cotisExpense'));
  it('mettre dans la caisse n\'est pas une dépense de la caisse', () => expect(first('j\'ai mis 5000 dans la caisse de la tontine')!.st.id).toBe('cotisPay'));
});
