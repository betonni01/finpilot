import { describe, expect, it } from 'vitest';
import { fixLocalWords, parseVoice, pickHeard, type VoiceContext } from './voice';
import { DEFAULT_CATEGORIES } from '../db/db';

// Phrases telles qu'on les dit au Bénin (zém, SBEE, tontine, MoMo…) et telles que les rendent les transcriptions.
const ctx: VoiceContext = { main: 'XOF', ref: '2026-12-06',
  accounts: [
    { id: 'mtn', name: 'MTN MoMo', type: 'mobile', currency: 'XOF', archived: false, liquid: true, projectId: null },
    { id: 'moov', name: 'Moov Money', type: 'mobile', currency: 'XOF', archived: false, liquid: true, projectId: null },
    { id: 'esp', name: 'Espèces', type: 'especes', currency: 'XOF', archived: false, liquid: true, projectId: null },
    { id: 'bq', name: 'Ecobank', type: 'banque', currency: 'XOF', archived: false, liquid: true, projectId: null },
  ],
  categories: DEFAULT_CATEGORIES.map((c) => ({ id: c.id, name: c.name, kind: c.kind })),
  debts: [{ id: 'd1', person: 'Koffi', direction: 'creance', archived: false }, { id: 'd2', person: 'Rodrigue', direction: 'dette', archived: false }],
};

const P: [string, string][] = [
  ["J'ai payé 500 francs de zém", 'expense 500 deplacements'],
  ["J'ai pris le zem à 300", 'expense 300 deplacements'],
  ["J'ai acheté du riz à 2500 au marché Dantokpa", 'expense 2500 courses'],
  ["Recharge de crédit 1000 sur MTN", 'expense 1000 telephone'],
  ["J'ai acheté des unités pour 1000", 'expense 1000 telephone'],
  ["Forfait internet 2000 Moov", 'expense 2000 internet|telephone'],
  ["J'ai mis 5000 d'essence dans la moto", 'expense 5000 carburant'],
  ["J'ai reçu mon salaire de 150 mille", 'income 150000 salaire'],
  ["Maman m'a envoyé 20000 par MoMo", 'income 20000 dons-recus'],
  ["J'ai envoyé 10000 à ma mère par MTN", 'expense 10000 aide-familiale'],
  ["J'ai cotisé 5000 à la tontine", 'expense 5000 cotisations'],
  ["J'ai payé la SBEE 12500", 'expense 12500 electricite'],
  ["Facture SONEB 4000", 'expense 4000 eau'],
  ["J'ai retiré 20000 sur mon MoMo", 'transfer 20000 mtn->esp'],
  ["J'ai déposé 10000 sur mon compte Moov", 'transfer 10000 ?->moov'],
  ["Koffi m'a remboursé 5000", 'debt received 5000'],
  ["J'ai prêté 10000 à Rodrigue", 'debt lend 10000'],
  ["Combien il me reste ce mois ?", 'question'],
  ["Deux mille cinq cents francs pour le pain hier", 'expense 2500 courses date-1'],
  ["J'ai mangé au maquis 1500", 'expense 1500 restaurants'],
  ["Achat de pagne 7500", 'expense 7500 habillement'],
  ["J'ai vendu des marchandises pour 35000", 'income 35000 commerce'],
  ["J'ai payé l'écolage des enfants 50000", 'expense 50000 scolarite'],
  ["J'ai donné 2000 à l'église", 'expense 2000 cadeaux'],
  ["J'ai payé 3000 à l'hôpital", 'expense 3000 sante'],
  ["Ouvre mes tontines", 'nav /cotisations'],
  ["J'ai acheté une bouteille de gaz à 6500", 'expense 6500 hygiene|courses'],
  ["Dix mille francs reçus de mon client", 'income 10000 commerce|freelance'],
  ["J'ai payé 1000 de transport", 'expense 1000 deplacements'],
  ["J'ai payé 25 mille de loyer", 'expense 25000 loyer'],
  ["Gbaka 200", 'expense 200 deplacements'],
  ["J'ai dépensé 1500 au marché", 'expense 1500 courses'],
  ["Un client m'a payé 15000 par Moov", 'income 15000 commerce'],
  ["j'ai acheté du pain 250", 'expense 250 courses'],
  ["J'ai payé le tailleur 8000", 'expense 8000 habillement'],
  ["Coiffure 2000", 'expense 2000 hygiene'],
  ["Puis-je acheter un téléphone à 80000 ?", 'question'],
  ["Taxi moto 500 hier", 'expense 500 deplacements date-1'],
  ["J'ai reçu 5000 de ma tontine", 'income 5000 '],
  ["Médicaments 3500 à la pharmacie", 'expense 3500 sante'],
  ["Ce matin j'ai payé 400 de zém pour aller au boulot", 'expense 400 deplacements'],
  ["Essence 3000", 'expense 3000 carburant'],
  ["J'ai payé la facture SBEE de 18 mille", 'expense 18000 electricite'],
  ["Mon frère m'a donné 5000", 'income 5000 dons-recus'],
  ["J'ai donné 3000 à mon petit frère", 'expense 3000 aide-familiale'],
  ["Achat de tomates 500 et oignons 300", 'expense 500 courses'],
  ["J'ai payé 15 mille pour les fournitures scolaires", 'expense 15000 scolarite'],
  ["Recharge MTN 500", 'expense 500 telephone|transfer'],
  ["J'ai rechargé mon Moov de 10000 depuis Ecobank", 'transfer 10000 bq->moov'],
  ["Retrait 50 mille à la banque", 'transfer 50000 bq->esp'],
  ["Combien j'ai dépensé en zém ce mois ?", 'question'],
  ["Est-ce que je peux payer l'écolage le mois prochain ?", 'question'],
  ["Quête à l'église 1000 dimanche", 'expense 1000 cadeaux'],
  ["J'ai cotisé 2000 pour les funérailles de Tonton", 'expense 2000 cotisations|cadeaux'],
  ["Vente de pagnes 45000", 'income 45000 commerce'],
  ["Paie reçue 200 mille", 'income 200000 salaire'],
  ["Pass internet 1500", 'expense 1500 internet'],
  ["J'ai acheté une ordonnance à 7000", 'expense 7000 sante'],
  ["Mise de tontine 10 000", 'expense 10000 cotisations'],
  ["J'ai bu une sucrerie 300", 'expense 300 restaurants'],
  ["Prix du gaz 6000", 'expense 6000 hygiene'],
  ["J'ai emprunté 20000 à Koffi", 'debt borrow 20000'],
  ["J'ai remboursé 5000 à Rodrigue", 'debt repay 5000'],
  ["Affiche mon budget", 'nav /budgets'],
  ["Un million cinq cent mille de loyer pour l'année", 'expense 1500000 loyer'],
  ["J'ai payé 2000 pour le savon et la lessive", 'expense 2000 hygiene'],
  ["Taxi pour Calavi 1500", 'expense 1500 deplacements'],
  ["Ma tante m'a envoyé 25 mille sur Moov", 'income 25000 dons-recus'],
  ["J'ai acheté du poisson à 1200", 'expense 1200 courses'],
  ["Frais de retrait 300", 'expense 300 '],
  ["J'ai payé l'abonnement Canal 5000", 'expense 5000 abonnements'],
  ["J'ai offert 5000 pour le mariage de Sandra", 'expense 5000 cadeaux'],
  ["Déjeuner 1000", 'expense 1000 restaurants'],
  ["Ticket de bus 200", 'expense 200 deplacements'],
  ["J'ai touché 80 mille de ma boutique", 'income 80000 commerce'],
  ["J'ai fait le plein 10 000", 'expense 10000 carburant'],
  ["Combien il me reste sur MoMo ?", 'question'],
  ["Envoie 5000 de MTN vers Moov", 'transfer 5000 mtn->moov'],
  ["J'ai payé le docteur 4000", 'expense 4000 sante'],
  ["Cotisation association 2500", 'expense 2500 cotisations'],
  ["J'ai payé 500 de pain et 200 de lait", 'expense 500 courses'],
  ["Cadeau pour l'anniversaire de Lucie 3000", 'expense 3000 cadeaux'],
  ["J'ai perdu 1000", 'expense 1000 '],
  ["Aïcha m'a remboursé 2000", 'debt received 2000'],
  ["Electricité 7500 hier", 'expense 7500 electricite date-1'],
  ["J'ai payé le zem 500 ce matin", 'expense 500 deplacements'],
  ["Recharge Celtiis 1000", 'expense 1000 telephone'],
  ["J'ai déposé 50 mille à la banque", 'transfer 50000'],
  ["Mon patron m'a payé 120 000", 'income 120000'],
  ["Achat de gaz 6500", 'expense 6500 hygiene'],
  ["J'ai donné 2000 à la quête", 'expense 2000 cadeaux'],
  ["Facture SBEE 9000 avec MoMo", 'expense 9000 electricite'],
  ["J'ai vendu des pagnes pour 45 mille", 'income 45000 commerce'],
  ["J'ai mangé au maquis 1500", 'expense 1500 restaurants'],
  ["Pass internet 2000", 'expense 2000 internet'],
  ["Écolage du petit 35 000", 'expense 35000 scolarite'],
  ["Médicaments 3200 à la pharmacie", 'expense 3200 sante'],
  ["J'ai retiré 10 000 sur Moov", 'transfer 10000 moov->esp'],
  ["Mon frère m'a donné 5000", 'income 5000 dons-recus'],
  ["J'ai prêté 15 000 à Koffi", 'debt lend 15000'],
  ["Loyer 40 000", 'expense 40000 loyer'],
  ["Est-ce que je peux acheter un téléphone à 90 000 ?", 'question'],
  ["Tontine 10 000 samedi dernier", 'expense 10000 cotisations'],
  ["Coiffure 2500", 'expense 2500 hygiene'],
  ["J'ai payé 1 million 200 mille pour la moto", 'expense 1200000'],
  ["J'ai payé 5 000 F de zem.", 'expense 5000 deplacements'],
  ["Zem 500 F CFA", 'expense 500 deplacements'],
  ["J'ai payé 15.000 francs pour le loyer", 'expense 15000 loyer'],
  ["J'ai acheté du riz à 12 500 FCFA.", 'expense 12500 courses'],
  ["J'ai reçu 1,5 million de ma boutique", 'income 1500000 commerce'],
  ["Recharge MTN 1 000 francs CFA", 'expense 1000 telephone'],
  ["J'ai payé deux mille cinq cents pour le gaz", 'expense 2500 hygiene'],
  ["Sbee 10 mille", 'expense 10000 electricite'],
  ["J'ai payé 25\u202f000 F au tailleur", 'expense 25000 habillement'],
  ["Loyer 1.200.000", 'expense 1200000 loyer'],
  ["J'ai payé 1 250 000 pour la moto", 'expense 1250000'],
];

const describeIntent = (r: any, ref: string) => {
  if (r.type === 'tx') return `${r.kind} ${r.amount} ${r.categoryId ?? '-'}${r.date !== ref ? ' date' + (r.date === '2026-12-05' ? '-1' : r.date) : ''}`;
  if (r.type === 'transfer') return `transfer ${r.amount} ${r.fromId ?? '?'}->${r.toId ?? '?'}`;
  if (r.type === 'debt') return `debt ${r.action} ${r.amount} ${r.person}`;
  if (r.type === 'nav') return `nav ${r.to}`;
  return r.type;
};

describe('assistant vocal : phrases du quotidien au Bénin', () => {
  it.each(P)('%s', (phrase, exp) => {
    const got = describeIntent(parseVoice(phrase, ctx), ctx.ref);
    const [k, a, c] = exp.split(' ');
    expect(got.startsWith(k), got).toBe(true);
    if (a) expect(got, got).toContain(' ' + a);
    if (c) expect(c.split('|').some((x) => got.includes(x)), got).toBe(true);
  });
});

describe('mots locaux mal écrits par la dictée du téléphone', () => {
  const F: [string, string][] = [
    ['Zème 500', 'zém 500'], ['facture S B E E 9000', 'facture SBEE 9000'], ['facture esbé 9000', 'facture SBEE 9000'],
    ['Recharge celtis 1000', 'Recharge Celtiis 1000'], ['20 mille sur mauve money', '20 mille sur Moov Money'], ['sur moov money', 'sur Moov Money'], ['celtis cash 500', 'Celtiis Cash 500'], ['mtn momo', 'MTN MoMo'],
    ['retrait de 5000 sur mo mo', 'retrait de 5000 sur MoMo'], ['marché dans tokpa 12000', 'marché Dantokpa 12000'],
    ['facture sonèbe 4000', 'facture SONEB 4000'], ['M T N 500', 'MTN 500'], ['zémidjan 300', 'zémidjan 300'], ['cinq milles', 'cinq mille'],
  ];
  it.each(F)('%s', (heard, fixed) => expect(fixLocalWords(heard)).toBe(fixed));
  it('le sens est retrouvé', () => {
    expect((parseVoice('Zème 500', ctx) as any).categoryId).toBe('deplacements');
    expect((parseVoice('facture S B E E 9000', ctx) as any).categoryId).toBe('electricite');
    expect((parseVoice('maman m\'a envoyé 20 mille sur mauve money', ctx) as any).accountId).toBe('moov');
  });
  it('garde la proposition qui a du sens', () => {
    expect(pickHeard(['zen 500', 'zém 500'], ctx)).toBe('zém 500');
    expect(pickHeard(["j'ai payé", "j'ai payé 2000 de pain"], ctx)).toBe("j'ai payé 2000 de pain");
    expect(pickHeard(["combien j'ai dépensé ce mois", "combien j'ai dépensé ce mois 2000"], ctx)).toBe("combien j'ai dépensé ce mois");
    expect(pickHeard(['zém 500', 'zen 500'], ctx)).toBe('zém 500');
  });
});
