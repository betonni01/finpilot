import { describe, expect, it } from 'vitest';
import { Ledger } from './ledger';
import { ask } from './assistant';
import { REF, s } from './fixture.benin';

// Le compte type, avec deux salaires notés (octobre, novembre), une couture et deux versements pour la moto.
const now = '2026-10-01T10:00:00.000Z';
const inc = (date: string, amount: number, label: string, categoryId: string) => ({ id: 'i' + date + label, kind: 'income' as const, date, amount, accountId: 'bq', label, categoryId, createdAt: now, updatedAt: now });
const L = new Ledger({
  ...s,
  txs: [...s.txs, inc('2026-10-28', 180000, 'Salaire', 'salaire'), inc('2026-11-28', 180000, 'Salaire', 'salaire'), inc('2026-11-15', 25000, 'Couture', 'freelance')],
  goalMoves: [{ id: 'gm1', goalId: 'g1', date: '2026-10-30', amount: 50000, createdAt: now }, { id: 'gm2', goalId: 'g1', date: '2026-11-30', amount: 50000, createdAt: now }],
}, REF);

const CASES: [string, string][] = [
  ['Quelle est ma plus grosse dépense le mois dernier ?', 'Pagnes mariage, 45 000'],
  ["C'est quoi ma plus grosse dépense en courses ?", 'ces 3 derniers mois (courses)'],
  ['Ma plus petite dépense ?', 'Zém, 600'],
  ['Combien de fois je suis allé au maquis ce mois ?', '**3 fois**'],
  ['Combien de zém cette semaine ?', '**6 fois**'],
  ['Combien je dépense par jour en moyenne ?', 'par jour**'],
  ['Je dépense combien en moyenne chaque semaine pour le transport ?', 'par semaine** pour les déplacements'],
  ['Quelle est ma dernière dépense ?', 'Tes dernières dépenses'],
  ['Quand ai-je payé la SBEE la dernière fois ?', 'SBEE, 9 000 F CFA** le 3 décembre 2026'],
  ["La dernière fois que j'ai payé le loyer ?", 'prochain paiement le 10 décembre 2026'],
  ["Quel jour j'ai le plus dépensé ce mois ?", 'jeudi 3 décembre 2026'],
  ["Combien j'ai économisé le mois dernier ?", '**63 200 F CFA** gardés'],
  ["Combien j'ai gardé ce mois ?", 'Aucun revenu noté ce mois-ci'],
  ['Est-ce que je dépense plus que je gagne ?', '**Non**'],
  ['Est-ce que je vis au-dessus de mes moyens ?', '**Non**'],
  ['Quelle part de mon salaire part dans le loyer ?', '**21 %**'],
  ['Quelles sont mes dépenses fixes ?', '**65 000 F CFA par mois**'],
  ["D'où vient mon argent ?", 'Salaire : 360 000'],
  ["Quand j'aurai ma moto ?", 'Il manque **500 000'],
  ['Combien il me manque pour la moto ?', 'il faudrait mettre 71 429'],
  ["Qui me doit de l'argent ?", 'Koffi : 30 000'],
  ["À qui je dois de l'argent ?", 'Rodrigue : 50 000'],
  ['Quel budget est dépassé ?', 'Aucun budget dépassé'],
  ["Combien je dois payer d'ici la fin du mois ?", '**65 000 F CFA** (2 paiements)'],
  ['Est-ce que j\'ai des factures en retard ?', 'Rien en retard'],
  ['Quel compte a le plus d\'argent ?', 'surtout sur **Ecobank**'],
  ['Combien j\'ai en mobile money au total ?', 'En Mobile Money'],
  ['Si je réduis le maquis de moitié, combien j\'économise par an ?', 'soit **130 000 F CFA par an**'],
  ['Si je ne prends plus de zém ?', 'En arrêtant complètement'],
  ['Si je réduis les courses de 10 000 par mois ?', '**10 000 F CFA par mois**'],
  ['En combien de temps je peux avoir 200 000 ?', 'en **3 mois**'],
  ['Combien de jours avant le salaire ?', 'Encore **22 jours**'],
  ['Combien j\'ai versé dans la tontine depuis le début ?', 'il reste 40 000 F CFA à rattraper'],
  ['Combien j\'ai reçu de mon salaire le mois dernier ?', 'Salaire reçu le mois dernier : **180 000'],
  ['Quelle catégorie a le plus augmenté ?', 'Habillement : **+45 000'],
  ['Combien me coûte le téléphone par an ?', '**24 000 F CFA par an**'],
  ['Combien j\'ai dépensé le week-end dernier ?', 'le week-end dernier : **12 600'],
  ['Combien je peux dépenser aujourd\'hui ?', 'par jour**'],
  ['Est-ce que je peux acheter une télé à 150 000 ?', ': télé à 150 000'],
  ['Bonjour', 'Bon'], // Bonjour, Bonsoir ou Bonne nuit selon l'heure où le test tourne
  ['Merci', 'Avec plaisir'],
  ['On est quel jour ?', 'dimanche 6 décembre 2026'],
  ["C'est quoi le reste à vivre ?", '**reste à vivre**'],
  ["C'est quoi une tontine ?", '**tontine**'],
];

describe('assistant : encore plus de questions', () => {
  it.each(CASES)('%s', (q, expected) => {
    expect(ask(L, q).text.join('\n').replace(/ | /g, ' ')).toContain(expected);
  });
});
