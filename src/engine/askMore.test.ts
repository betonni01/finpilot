import { describe, expect, it } from 'vitest';
import { Ledger } from './ledger';
import { ask } from './assistant';
import { DEFAULT_CATEGORIES, DEFAULT_SETTINGS } from '../db/db';
import type { Snapshot, Rule, Tx } from './types';
const REF = '2026-12-06'; const now = '2026-10-01T10:00:00.000Z';
let n = 0;
const tx = (p: Partial<Tx>): Tx => ({ id: 't' + n++, kind: 'expense', date: '2026-12-02', amount: 0, accountId: 'mtn', label: 't', createdAt: now, updatedAt: now, ...p });
const rule = (p: Partial<Rule>): Rule => ({ id: 'r' + n++, label: 'r', kind: 'expense', amount: 0, accountId: 'bq', freq: 'monthly', interval: 1, startDate: '2026-10-01', certainty: 'certaine', essential: false, active: true, createdAt: now, updatedAt: now, ...p });
const acc = (id: string, name: string, type: any, bal: number, liquid = true) => ({ id, name, type, currency: 'XOF', initialBalance: bal, openedAt: '2026-10-01', archived: false, liquid, createdAt: now, updatedAt: now });
const txs: Tx[] = [];
for (const m of ['10', '11', '12']) {
  const days = m === '12' ? [1, 2, 3, 4, 5, 6] : Array.from({ length: 28 }, (_, i) => i + 1);
  for (const d of days) {
    const ds = `2026-${m}-${String(d).padStart(2, '0')}`;
    txs.push(tx({ date: ds, amount: 600, categoryId: 'deplacements', label: 'Zém', accountId: 'esp' }));
    if (d % 2) txs.push(tx({ date: ds, amount: 1500, categoryId: 'restaurants', label: 'Maquis' }));
    if (d % 7 === 0) txs.push(tx({ date: ds, amount: 12000, categoryId: 'courses', label: 'Marché Dantokpa' }));
  }
  txs.push(tx({ date: `2026-${m}-03`, amount: 9000, categoryId: 'electricite', label: 'SBEE' }));
  txs.push(tx({ date: `2026-${m}-04`, amount: 2000, categoryId: 'telephone', label: 'Crédit MTN' }));
}
txs.push(tx({ date: '2026-11-20', amount: 45000, categoryId: 'habillement', label: 'Pagnes mariage' }));
const s: Snapshot = {
  accounts: [acc('mtn', 'MTN MoMo', 'mobile', 85000), acc('moov', 'Moov Money', 'mobile', 20000), acc('esp', 'Espèces', 'especes', 40000), acc('bq', 'Ecobank', 'banque', 250000), acc('ep', 'Épargne Ecobank', 'epargne', 300000, false)],
  txs, occurrences: [], goals: [{ id: 'g1', name: 'Moto', target: 600000, currency: 'XOF', priority: 2, isEmergency: false, deadline: '2027-06-30', accountId: 'ep', archived: false, createdAt: now }], goalMoves: [],
  rules: [rule({ label: 'Salaire', kind: 'income', amount: 180000, startDate: '2026-12-28' }), rule({ label: 'Loyer', amount: 40000, startDate: '2026-12-10', essential: true, categoryId: 'loyer' }), rule({ label: 'Écolage', amount: 25000, startDate: '2026-12-15', categoryId: 'scolarite', essential: true })],
  debts: [{ id: 'd1', direction: 'creance', person: 'Koffi', initialAmount: 30000, currency: 'XOF', createdAt: '2026-11-01', dueDate: '2026-12-20', priority: 2, archived: false }, { id: 'd2', direction: 'dette', person: 'Rodrigue', initialAmount: 50000, currency: 'XOF', createdAt: '2026-11-10', dueDate: '2027-01-15', priority: 1, archived: false }],
  cotisations: [{ id: 'c1', name: 'Tontine du marché', type: 'tontine', amount: 10000, currency: 'XOF', freq: 'monthly', startDate: '2026-09-01', participants: [{ id: 'me', name: 'Moi' }, { id: 'p2', name: 'Awa' }], myParticipantId: 'me', collective: false, archived: false, createdAt: now }],
  cotisPayments: [], cotisExpenses: [], projects: [], categories: DEFAULT_CATEGORIES as any,
  budgets: [{ id: 'b1', categoryId: 'restaurants', amount: 20000, period: 'monthly', rollover: false, active: true, createdAt: now }],
  wishes: [], scenarios: [], settings: { ...DEFAULT_SETTINGS, mainCurrency: 'XOF', safetyThreshold: 20000 } as any, rates: [],
};

// Questions posées comme on parle, sur un compte béninois type (salaire le 28, zém, maquis, SBEE, tontine).
const CASES: [string, string][] = [
  ["Combien j'ai dépensé en zém ce mois ?", 'Déplacements ce mois-ci : **3 600'],
  ["Combien j'ai dépensé au maquis le mois dernier ?", 'Restaurants le mois dernier : **21 000'],
  ['Est-ce que je dépense plus que le mois dernier ?', 'Tes dépenses ce mois-ci : **19 100'],
  ['Je peux dépenser combien par jour ?', '**2 377 F CFA par jour**'],
  ["Combien il me reste jusqu'au salaire ?", 'par jour'],
  ['Quand tombe mon salaire ?', 'le 28 décembre 2026, dans 22 jours'],
  ["C'est quand la paie ?", 'Salaire : **180 000'],
  ['Où part mon argent ?', 'Dépenses de consommation'],
  ["Combien j'ai sur MoMo ?", 'MTN MoMo (mobile money)'],
  ['Il y a combien sur Moov ?', 'Moov Money (mobile money) : **20 000'],
  ["Combien j'ai en espèces ?", 'Espèces (espèces)'],
  ["J'ai payé ma tontine ce mois ?", 'pas encore versée'],
  ["Combien j'ai payé de SBEE cette année ?", 'Électricité cette année : **27 000'],
  ['Combien je dépense en moyenne par mois ?', '**119 300 F CFA par mois**'],
  ['Combien je dépense en moyenne pour le transport ?', 'pour les déplacements'],
  ['Est-ce que je vais finir le mois ?', 'Oui, tu devrais tenir'],
  ["Est-ce que je suis en train de m'en sortir ?", 'tu devrais tenir'],
  ['Donne-moi un conseil pour économiser', '**Restaurants**'],
  ["Qu'est-ce que je peux couper ?", 'de plus par mois'],
  ['Combien je dépense pour manger ?', 'La nourriture ce mois-ci'],
  ['Est-ce que je mange plus que le mois dernier ?', 'La nourriture ce mois-ci'],
  ["Combien j'ai dépensé hier ?", 'Tes dépenses hier : **2 100'],
  ["Combien j'ai dépensé cette semaine ?", 'Tes dépenses cette semaine'],
  ["Combien j'ai claqué la semaine dernière ?", 'la semaine dernière : **20 100'],
  ["Combien j'ai dépensé en novembre ?", 'en novembre : **141 800'],
  ["Combien j'ai dépensé en transport depuis octobre ?", 'depuis octobre : **37 200'],
  ["Combien j'ai dépensé en crédit téléphone depuis octobre ?", 'Téléphone depuis octobre : **6 000'],
  ['Combien Koffi me doit ?', 'Koffi te doit **30 000'],
  ['Je dois combien à Rodrigue ?', 'Tu dois **50 000'],
  ['Mon budget maquis, ça va ?', '**Restaurants** : 4 500'],
  ['Où je peux couper pour économiser ?', 'de plus par mois'],
  ['Est-ce que je peux acheter un téléphone à 90 000 F ?', 'téléphone à 90 000 F CFA'],
  ['Combien dois-je mettre de côté chaque mois pour avoir 300 000 F en juin ?', 'par mois**'],
];
describe('assistant : questions sur ses propres chiffres', () => {
  const L = new Ledger(s, REF);
  it.each(CASES)('%s', (q, expected) => {
    expect(ask(L, q).text.join('\n').replace(/\u202f|\u00a0/g, ' ')).toContain(expected);
  });
});

describe('assistant : questions de suite, langage SMS, propositions', () => {
  const L = new Ledger(s, REF);
  const chain = (...qs: string[]) => { let ctx; let out = ''; for (const q of qs) { const a = ask(L, q, ctx); ctx = a.ctx; out = a.text.join('\n').replace(/ | /g, ' '); } return out; };
  it('« et le mois dernier ? » garde la catégorie', () => expect(chain("Combien j'ai dépensé en zém ce mois ?", 'Et le mois dernier ?')).toContain('Déplacements le mois dernier : **16 800'));
  it('« et au maquis ? » garde la période', () => expect(chain("Combien j'ai dépensé en zém le mois dernier ?", 'et au maquis ?')).toContain('Restaurants le mois dernier : **21 000'));
  it('« et en tout ? » enlève la catégorie', () => expect(chain("Combien j'ai dépensé en zém le mois dernier ?", 'et en tout ?')).toContain('Tes dépenses le mois dernier : **141 800'));
  it('suite après le détail du mois', () => expect(chain("Combien j'ai dépensé ce mois ?", 'et en novembre ?')).toContain('Tes dépenses en novembre : **141 800'));
  it('« et sur Moov ? » après un solde', () => expect(chain("Combien j'ai sur MoMo ?", 'et sur Moov ?')).toContain('Moov Money (mobile money) : **20 000'));
  it('sans question avant, « et » est ignoré', () => expect(chain('et quand tombe mon salaire ?')).toContain('Salaire : **180 000'));
  it('langage SMS', () => {
    expect(chain('cb g dépensé pr le zem ce mois')).toContain('Déplacements ce mois-ci : **3 600');
    expect(chain('kan tombe mon slr')).toContain('Salaire : **180 000');
    expect(chain("jpeux dépenser cb par jour")).toContain('par jour**');
  });
  it('à ce rythme, pour une dépense fréquente', () => expect(chain("Combien j'ai dépensé en zém ce mois ?")).toContain('À ce rythme : environ **19 000'));
  it('propose des questions proches quand il ne comprend pas', () => {
    expect(chain('mon salaire arrive bientôt ou pas')).toContain('Salaire : **180 000');
    expect(chain('je suis fauché, aide moi')).toContain('tu devrais tenir');
    const a = ask(L, 'bidule machin chose');
    expect(a.text[0]).toContain("Je n'ai pas compris");
    expect(a.suggestions).toHaveLength(3);
    expect(ask(L, 'blabla moyenne blabla').suggestions?.[0]).toBe('Combien je dépense en moyenne par mois ?');
  });
});

describe('assistant : connaît ses limites', () => {
  const L = new Ledger(s, REF);
  const say = (q: string, l = L) => ask(l, q).text.join('\n').replace(/\u202f|\u00a0/g, ' ');
  it('ne déplace pas d\'argent', () => {
    expect(say('Envoie 5000 à Koffi')).toContain("Je ne peux pas déplacer d'argent");
    expect(say('Peux-tu payer ma facture SBEE ?')).toContain("Je ne peux pas déplacer d'argent");
    expect(say("Combien j'ai payé pour le loyer ce mois ?")).not.toContain('déplacer');
  });
  it('pas de placements, pas d\'Internet, pas l\'avenir des prix, pas les comptes des autres', () => {
    expect(say('Je dois investir dans le bitcoin ?')).toContain('conseil de placement');
    expect(say('Quel temps il fera demain à Cotonou ? météo')).toContain('Internet');
    expect(say('Le prix du riz va monter le mois prochain ?')).toContain('prévoir les prix');
    expect(say('Combien gagne mon voisin ?')).toContain('ton argent à toi');
    expect(say("Combien j'ai dépensé en médicaments ce mois ?")).not.toContain('agent de santé');
  });
  it('dit ce qu\'il sait et ne sait pas faire', () => {
    expect(say('Quelles sont tes limites ?')).toContain('Je ne sais pas');
    expect(say('Tu es une IA ?')).toContain('tes chiffres notés ici');
  });
  it('cherche dans les libellés, et avoue quand il ne trouve rien', () => {
    expect(say("Combien j'ai dépensé pour le mariage le mois dernier ?")).toContain('Opérations « mariage » le mois dernier : **45 000');
    expect(say("Combien j'ai dépensé pour le garage ce mois ?")).toContain('Je ne trouve ni catégorie ni opération « garage »');
    expect(say("Combien j'ai dépensé pour mon frère ce mois ?")).toContain('Aides familiales ce mois-ci : **0');
  });
  it('prévient quand rien n\'a été noté depuis longtemps', () => {
    const old = new Ledger(s, '2026-12-20');
    expect(say('Je peux dépenser combien par jour ?', old)).toContain('dernière opération notée date du 6 décembre 2026 (il y a 14 jours)');
    expect(say("Combien j'ai sur Moov ?", old)).not.toContain('Dernière opération notée sur ce compte');
    expect(say("Combien j'ai sur MoMo ?", old)).toContain('Dernière opération notée sur ce compte');
  });
  it('dit quand l\'historique ne remonte pas assez loin', () => {
    expect(say("Combien j'ai dépensé en zém cette année ?")).toContain('commencent le 1 octobre 2026');
  });
  it('salaire pas encore noté', () => expect(say("Combien j'ai gagné ce mois ?")).toContain('Si tu as déjà été payé, note-le'));
});
