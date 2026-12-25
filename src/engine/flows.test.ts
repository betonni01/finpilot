import { describe, expect, it } from 'vitest';
import { REF, s } from './fixture.benin';
import { Ledger } from './ledger';
import { route } from './flows';
import { answer, confirm, pickAnswer, rows, turn, type FlowEnv, type Turn } from './flow';
import { parseVoice } from './voice';

const env = (p: Partial<FlowEnv> = {}): FlowEnv => ({ s, L: new Ledger(s, REF), ref: REF, main: 'XOF', ...p });
/** Joue une conversation entière et renvoie le dernier tour. */
function talk(first: string, ...replies: string[]): Turn {
  const e = env();
  const r = route(first, e);
  if (!r.flow) throw new Error(`pas une action : ${first} → ${JSON.stringify(r)}`);
  let t = turn(r.flow, e, '', true);
  for (const x of replies) t = answer(t.st, x, e);
  return t;
}
const data = (t: Turn) => t.st.data;

describe('dette de bout en bout', () => {
  it('pose les questions une par une, récapitule, puis attend le oui', () => {
    const e = env();
    let t = turn(route('Pito, crée-moi une dette', e).flow!, e, '', true);
    expect(t.stage).toBe('ask');
    expect(t.say).toMatch(/à qui tu dois, combien, et pour quelle date/);
    t = answer(t.st, 'Koffi', e);
    expect(t.say).toBe('Combien dois-tu à Koffi ?');
    t = answer(t.st, 'cinq mille francs', e);
    expect(t.say).toMatch(/Pour quelle date/);
    t = answer(t.st, 'le 15 janvier', e);
    expect(t.stage).toBe('confirm');
    expect(t.say.replace(/\s/g, ' ')).toBe('Je récapitule. Tu dois 5 000 F CFA à Koffi, à rendre le 15 janvier 2027. Puis-je confirmer ?');
    t = answer(t.st, 'oui', e);
    expect(t.stage).toBe('yes');
    expect(t.st.data).toMatchObject({ direction: 'dette', person: 'Koffi', amount: 5000, dueDate: '2027-01-15' });
  });
  it.each([
    'je dois 5000 francs à Koffi pour le 15 janvier',
    'je dois à Koffi cinq mille francs le quinze janvier',
    'crée-moi une dette de 5000 francs à Koffi pour le 15 janvier',
    'crée moi une dette. je dois à Koffi 5000 francs à la date du 15 janvier',
    'Enregistre une dette : Koffi, 5000, 15 janvier',
    'Crée une dette de 5000 F, personne Koffi, échéance 15 janvier',
    'note que je dois 5 000 à mon ami Koffi, à rendre le 15 janvier',
    'je dois à mon oncle Koffi la somme de 5000 francs que je dois rembourser le 15 janvier',
  ])('comprend tout d\'un coup : %s', (p) => {
    const t = talk(p);
    expect(t.stage).toBe('confirm');
    expect(data(t)).toMatchObject({ direction: 'dette', person: 'Koffi', amount: 5000, dueDate: '2027-01-15' });
  });
  it('« Koffi me doit » est de l\'argent à recevoir', () => {
    expect(data(talk('Koffi me doit 20 000 francs pour la fin du mois'))).toMatchObject({ direction: 'creance', person: 'Koffi', amount: 20000, dueDate: '2026-12-31' });
    expect(talk('on me doit de l\'argent', 'Sena', '7000', 'samedi')).toMatchObject({ stage: 'confirm' });
  });
  it('accepte « pas de date », et les corrections pendant le récapitulatif', () => {
    const t = talk('je dois 5 000', 'à ma sœur', 'pas de date');
    expect(t.stage).toBe('confirm');
    expect(t.say).toMatch(/à ma sœur, sans date/);
    expect(data(talk('je dois 5 000', 'Koffi', 'non', 'non', 'le montant est 6 000'))).toMatchObject({ amount: 6000 });
    expect(data(talk('je dois 5 000', 'Koffi', 'non', 'change la date au 20 janvier'))).toMatchObject({ dueDate: '2027-01-20' });
    expect(data(talk('je dois 5 000', 'Koffi', 'non', 'non c\'est Sessi'))).toMatchObject({ person: 'Sessi', amount: 5000 });
  });
  it('rien n\'est validé sans un oui clair', () => {
    for (const x of ['peut-être', 'oui mais change le montant', 'attends', 'non', 'euh']) expect(talk('je dois 5000 à Koffi demain', x).stage).not.toBe('yes');
    for (const x of ['oui', 'oui je veux', 'ok', 'c\'est bon', 'je confirme', 'vas-y']) expect(talk('je dois 5000 à Koffi demain', x).stage).toBe('yes');
    expect(talk('je dois 5000 à Koffi demain', 'annule').stage).toBe('cancel');
  });
  it('rembourser, modifier avec un motif, supprimer', () => {
    expect(data(talk('j\'ai remboursé Rodrigue', 'tout'))).toMatchObject({ debtId: 'd2', amount: 50000 });
    expect(data(talk('Koffi m\'a remboursé', 'la moitié'))).toMatchObject({ debtId: 'd1', amount: 15000 });
    const m = talk('change la date de la dette de Rodrigue au 20 janvier');
    expect(m.say).toMatch(/motif/);
    expect(data(confirm(m.st, 'x', env()))).toMatchObject({ editId: 'd2', dueDate: '2027-01-20' });
    expect(talk('supprime la dette de Koffi')).toMatchObject({ stage: 'confirm', st: { data: { what: 'debt', targetId: 'd1' } } });
    expect(talk('supprime la dette de Koffi', 'non').stage).toBe('cancel');
  });
  it('ne choisit jamais à la place : un nom inconnu est dit', () => {
    expect(talk('supprime la dette de Sena')).toMatchObject({ stage: 'blocked' });
    expect(talk('modifie la dette de Sena')).toMatchObject({ stage: 'blocked' });
    expect(talk('annule la facture internet').say).toMatch(/Je ne trouve pas « Internet »/);
  });
});

describe('déconnexion', () => {
  it.each(['déconnecte-moi', 'Pito, déconnecte-moi s\'il te plaît', 'je veux me déconnecter', 'déconnexion', 'ferme ma session'])('%s : demande avant', (p) => {
    const t = talk(p);
    expect(t.st.id).toBe('logout');
    expect(t.stage).toBe('confirm');
    expect(t.say).toMatch(/^Veux-tu vraiment te déconnecter/);
    expect(answer(t.st, 'oui je veux', env()).stage).toBe('yes');
    expect(answer(t.st, 'non', env()).stage).toBe('cancel');
  });
});

describe('les autres actions vont jusqu\'au récapitulatif', () => {
  const cases: [string, string, string[], Record<string, unknown>][] = [
    ['tx', 'ajoute une dépense', ['2000 francs pour le zém'], { kind: 'expense', amount: 2000, label: 'Zém' }],
    ['tx', 'j\'ai acheté du pain', ['500'], { amount: 500 }],
    ['tx', 'enregistre un revenu', ['100 000', 'vente de pagnes'], { kind: 'income', amount: 100000, label: 'Vente de pagnes' }],
    ['tx', 'corrige la dernière opération', ['1500'], { edit: true, amount: 1500 }],
    ['transfer', 'fais un transfert', ['5000', 'Moov', 'Ecobank'], { amount: 5000, fromId: 'moov', toId: 'bq' }],
    ['transfer', 'crée un transfert de 5000 de Moov vers MTN', [], { fromId: 'moov', toId: 'mtn' }],
    ['rule', 'ajoute une facture', ['internet', '15 000', 'chaque mois', 'le 10'], { label: 'Internet', amount: 15000, freq: 'monthly', startDate: '2026-12-10' }],
    ['rule', 'crée une facture SBEE de 10 000 le 5 de chaque mois', [], { label: 'SBEE', amount: 10000, freq: 'monthly', startDate: '2027-01-05' }],
    ['rule', 'modifie le montant du loyer', ['45 000'], { amount: 45000 }],
    ['rulePay', 'j\'ai payé le loyer', [], {}],
    ['cotis', 'crée une tontine', ['Tontine des amis', '5000', 'chaque semaine', 'lundi', 'on est 10'], { name: 'Tontine des amis', type: 'tontine', amount: 5000, freq: 'weekly', startDate: '2026-12-07' }],
    ['cotis', 'crée une tontine de 10 000 par mois avec Awa, Koffi et Rodrigue', ['Solidarité', 'demain'], { members: ['Awa', 'Koffi', 'Rodrigue'], amount: 10000 }],
    ['cotisMember', 'Awa a versé sa part', [], { cotisId: 'c1', memberId: 'p2' }],
    ['cotisAdd', 'ajoute Koffi à la tontine', ['01 97 12 34 56'], { members: ['Koffi'], phone: '0197123456' }],
    ['cotisExpense', 'enregistre une dépense de la caisse', ['5000', 'achat de chaises'], { amount: 5000, label: 'Achat de chaises' }],
    ['budget', 'crée un budget', ['nourriture', '50 000'], { amount: 50000 }],
    ['budget', 'change le budget restaurants à 30 000', [], { categoryId: 'restaurants', amount: 30000 }],
    ['goal', 'crée un objectif d\'épargne', ['pour un voyage', '300 000', 'en août'], { name: 'Voyage', amount: 300000, deadline: '2027-08-31' }],
    ['goal', 'crée un objectif moto de 300 000 pour août', [], { name: 'Moto', amount: 300000, deadline: '2027-08-31' }],
    ['goalMove', 'mets 10 000 de côté pour la moto', ['depuis MTN'], { goalId: 'g1', amount: 10000, accountId: 'mtn', dir: 1 }],
    ['goalMove', 'retire 5000 de mon épargne moto', ['aucun'], { dir: -1, amount: 5000 }],
    ['account', 'crée un compte', ['Celtiis', '12 000'], { name: 'Celtiis Cash', amount: 12000 }],
    ['account', 'ajoute un compte wave', ['zéro'], { name: 'Wave', amount: 0 }],
    ['balance', 'corrige le solde de MTN', ['40 000'], { accountId: 'mtn', amount: 40000 }],
    ['project', 'crée un projet maison', ['2 millions'], { name: 'Maison', amount: 2000000 }],
    ['wish', 'ajoute une envie d\'un frigo à 150 000', [], { name: 'Frigo', amount: 150000 }],
    ['category', 'crée une catégorie coiffure', ['dépenses'], { name: 'Coiffure', kind: 'expense' }],
    ['remove', 'supprime la dernière opération', [], { what: 'tx' }],
    ['remove', 'suspends le loyer', [], { what: 'pause' }],
    ['userName', 'appelle-moi Awa', [], { name: 'Awa' }],
    ['safety', 'change mon seuil de sécurité à 10 000', [], { amount: 10000 }],
    ['autolock', 'mets le verrouillage à 10 minutes', [], { min: '10' }],
    ['currency', 'change la devise', ['euro'], { cur: 'EUR' }],
    ['famExpense', 'ajoute une dépense de la maison de 5000 pour le gaz', [], { label: 'Gaz', amount: 5000 }],
    ['famInvite', 'invite quelqu\'un dans la famille', ['01 97 12 34 56'], { phone: '0197123456' }],
  ];
  it.each(cases)('%s : %s', (id, first, replies, want) => {
    const t = talk(first, ...replies);
    expect(t.st.id).toBe(id);
    expect(t.stage).toBe('confirm');
    expect(data(t)).toMatchObject(want);
  });
});

describe('ce qui n\'est pas une action reste comme avant', () => {
  it.each(['combien je dois à Rodrigue ?', 'je dois combien à Koffi', 'qui me doit de l\'argent ?', 'est-ce que je suis déconnecté ?', 'je dois aller au marché', 'bonjour', 'est-ce que je peux acheter un téléphone à 80 000 ?'])('question : %s', (p) => {
    expect(route(p, env()).intent?.type).toBe('question');
  });
  it('pages, thème', () => {
    expect(route('ouvre mes dettes', env()).intent).toMatchObject({ type: 'nav', to: '/dettes' });
    expect(route('mets le thème sombre', env()).intent).toMatchObject({ type: 'theme' });
  });
  it('argent réel, code, effacement total : à la main', () => {
    for (const p of ['supprime mon compte', 'efface toutes mes données', 'change mon mot de passe', 'envoie 5000 à Koffi']) expect(route(p, env()).hand).toBeTruthy();
    expect(route('verrouille l\'application', env()).cmd).toBe('lock');
  });
  it('une dépense dictée garde les mêmes informations', () => {
    const p = 'j\'ai dépensé 2000 au maquis';
    const i = parseVoice(p, { accounts: s.accounts, categories: s.categories, debts: s.debts, cotisations: s.cotisations, main: 'XOF', ref: REF });
    expect(route(p, env()).flow!.data).toMatchObject(i.type === 'tx' ? { amount: i.amount, categoryId: i.categoryId, accountId: i.accountId, date: i.date } : { non: 1 });
  });
});

describe('écoute', () => {
  it('garde la proposition du téléphone qui répond à la question', () => {
    const e = env();
    const t = talk('crée-moi une dette', 'Koffi');
    expect(pickAnswer(['saint Émile', 'cinq mille'], t.st, e)).toBe('cinq mille');
    expect(pickAnswer(['ouïe', 'oui'], talk('je dois 5000 à Koffi demain').st, e)).toBe('oui');
  });
  it('le récapitulatif à l\'écran a une ligne par information', () => {
    expect(rows(talk('je dois 5000 à Koffi pour le 15 janvier').st, env()).map((r) => r.k)).toEqual(['Personne', 'Montant', 'À rendre le']);
  });
  it('limites de la formule', () => {
    const e = env({ limit: (k) => (k === 'cotisations' ? 1 : undefined) });
    expect(turn(route('crée une tontine', e).flow!, e)).toMatchObject({ stage: 'blocked' });
  });
});
