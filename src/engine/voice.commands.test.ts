import { describe, expect, it } from 'vitest';
import { parseVoice, type VoiceContext, type VoiceIntent } from './voice';
import { DEFAULT_CATEGORIES } from '../db/db';

const ctx: VoiceContext = { main: 'XOF', ref: '2026-12-06',
  accounts: [
    { id: 'mtn', name: 'MTN MoMo', type: 'mobile', currency: 'XOF', archived: false, liquid: true, projectId: null },
    { id: 'esp', name: 'Espèces', type: 'especes', currency: 'XOF', archived: false, liquid: true, projectId: null },
  ],
  categories: DEFAULT_CATEGORIES.map((c) => ({ id: c.id, name: c.name, kind: c.kind })),
  debts: [{ id: 'd1', person: 'Koffi', direction: 'creance', archived: false }],
  cotisations: [{ id: 'c1', name: 'Tontine du quartier', type: 'tontine', archived: false, amount: 10000, currency: 'XOF' }],
};
const p = (t: string) => parseVoice(t, ctx);
const sum = (i: VoiceIntent): string => {
  switch (i.type) {
    case 'nav': return `nav ${i.to}`;
    case 'theme': return `theme ${i.mode}`;
    case 'cotis': return `cotis ${i.cotisationId ?? '?'} ${i.amount ?? ''}`.trim();
    case 'budget': return `budget ${i.categoryId ?? 'tout'} ${i.amount} ${i.period}`;
    case 'goal': return `goal ${i.name} ${i.amount}${i.deadline ? ' ' + i.deadline : ''}`;
    case 'lastTx': return `last ${i.action} ${i.which}${i.value ? ' ' + i.value : ''}${i.currency ? ' ' + i.currency : ''}`;
    default: return i.type;
  }
};

const CASES: [string, string][] = [
  ['Ouvre mon argent', 'nav /argent'],
  ['Va dans les outils', 'nav /outils'],
  ['Montre-moi la famille', 'nav /famille'],
  ['Ouvre mon abonnement', 'nav /abonnement'],
  ['Affiche ma formule', 'nav /abonnement'],
  ['Retour à l\'accueil', 'nav /'],
  ['Ouvre le tableau de bord', 'nav /tableau'],
  ['Ouvre puis-je me le permettre', 'nav /outils?afford=1'],
  ['Ouvre mes dettes', 'nav /dettes'],
  ['Mode nuit', 'theme dark'],
  ['Passe en mode sombre', 'theme dark'],
  ['Active le mode jour', 'theme light'],
  ['Mets l\'écran clair', 'theme light'],
  ['J\'ai versé ma part de tontine', 'cotis c1'],
  ['J\'ai payé ma cotisation de la tontine du quartier', 'cotis c1'],
  ['J\'ai cotisé 10 000 à la tontine', 'cotis c1 10000'],
  ['Mets un budget de 20 mille pour les restaurants', 'budget restaurants 20000 monthly'],
  ['Crée un budget de 15000 francs pour le transport', 'budget deplacements 15000 monthly'],
  ['Budget de 5000 par semaine pour le crédit téléphone', 'budget telephone 5000 weekly'],
  ['Fixe un budget de 150 mille par mois', 'budget tout 150000 monthly'],
  ['Crée un objectif de 500 mille pour une moto', 'goal Moto 500000'],
  ['Je veux épargner pour une moto 450 mille avant juin', 'goal Moto 450000 2027-06-30'],
  ['Objectif de 200 mille pour le fonds d\'urgence dans 6 mois', 'goal Fonds d\'urgence 200000 2027-06-06'],
  ['Supprime la dernière opération', 'last delete any'],
  ['Efface ma dernière dépense', 'last delete expense'],
  ['Annule la dernière saisie', 'last delete any'],
  ['Corrige la dernière dépense', 'last edit expense'],
  ['Corrige la dernière opération c\'était 3000', 'last edit any 3000'],
  ['Modifie la dernière dépense le montant est 2500 francs', 'last edit expense 2500 XOF'],
  ['Corrige la dernière dépense, c\'était 12 euros', 'last edit expense 12 EUR'],
  ['Je veux mettre de côté 300 mille pour l\'écolage', 'goal Écolage 300000'],
  ['Limite le budget maquis à 10 mille', 'budget restaurants 10000 monthly'],
  ['J\'ai donné ma part à la tontine du quartier', 'cotis c1'],
  ['Passe en mode nuit stp', 'theme dark'],
  ['Quel est mon objectif moto', 'question'],
  ['Est-ce que j\'ai payé ma tontine ce mois', 'question'],
  // Ce qui marchait avant ne doit pas changer
  ['J\'ai payé 500 francs de zém', 'tx'],
  ['Koffi m\'a remboursé 5000', 'debt'],
  ['Combien j\'ai dépensé ce mois', 'question'],
  ['Combien il me reste sur mon budget restaurants', 'question'],
  ['Simule une moto à 450 mille', 'simulate'],
];

describe('commandes à la voix', () => {
  for (const [said, want] of CASES) it(said, () => expect(sum(p(said))).toBe(want));
});
