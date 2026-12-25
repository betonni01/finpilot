import { describe, expect, it } from 'vitest';
import { discreetWanted, modeWanted, outingWanted, readControl } from './modes';
import { creditBook, creditCashIn, creditQuestion, hearCredit, parseCredit, type CreditRow } from './credit';
import { parseTrips, sumTrips, type TripRow } from './trips';
import { beneficiary, findMember, meetingLines, parseAnswer, rounds, sumMeeting } from './meeting';
import { sumDay, type ShopLine } from './commerce';
import { budgetCheck, parseErrand } from './errand';
import { alreadyNoted, nothingMore, parseDay } from './evening';
import { hearOrder, openOrder, orderLeft, orderQuestion, parseOrder, sumOrders, type Order } from './orders';
import { parseParty, sumParty, type PartyMove } from './party';
import { DEFAULT_CATEGORIES } from '../db/db';
import type { Tx } from './types';
import type { Cotisation, CotisPayment } from './types';

const ref = '2026-12-25'; // vendredi
const ctx = { main: 'XOF', ref, people: ['Awa', 'Maman Chantal', 'Koffi'] };

describe('choix du mode', () => {
  const cases: [string, string | null][] = [
    ['passe en mode commerce', 'commerce'], ['mets-toi en mode crédit client', 'credit'], ['crédit client', 'credit'], ['mode crédit', 'credit'],
    ['mode réunion de tontine', 'reunion'], ['lance la réunion de tontine', 'reunion'], ['mode tontine', 'reunion'], ['passe en mode trajet', 'trajet'], ['mode taxi', 'trajet'], ['mode zémidjan', 'trajet'],
    ['Awa a pris 1500 à crédit', null], ['course de 500', null], ['crée une tontine', null], ['mode nuit', null], ['crédit de 1500 pour Awa', null],
  ];
  it.each(cases)('%s', (said, id) => expect(modeWanted(said)?.id ?? null).toBe(id));
  it('consignes communes', () => {
    expect(['oui', "c'est bon", 'annule', 'pause', 'mode normal', 'Awa a payé 500'].map(readControl)).toEqual(['yes', 'yes', 'cancel', 'pause', 'pause', null]);
  });
});

describe('Crédit client : ce que dit le commerçant', () => {
  const show = (t: string) => { const c = parseCredit(t, ctx); return [c.kind, c.who ?? '?', c.all ? 'tout' : c.amount ?? '?', c.what, c.dueDate, c.advance && `avance ${c.advance}`, c.pay === 'momo' && 'momo', c.day].filter(Boolean).join(' | '); };
  const cases: [string, string][] = [
    ['Awa a pris 1 500 à crédit', 'take | Awa | 1500'],
    ['Awa a pris mille cinq cents francs à crédit', 'take | Awa | 1500'],
    ['Rodrigue a pris deux savons à 500 francs à crédit', 'take | Rodrigue | 1000 | 2 Savon'],
    ['Maman Chantal a pris du riz 2000 à crédit, elle paie vendredi prochain', 'take | Maman Chantal | 2000 | Riz | 2027-01-01'],
    ['note 1500 pour Awa', 'take | Awa | 1500'],
    ['crédit de 3000 pour Fifamè', 'take | Fifamè | 3000'],
    ['Koffi me doit 2 000 francs', 'take | Koffi | 2000'],
    ['Awa a payé 500', 'pay | Awa | 500'],
    ['Awa a remboursé 1000 francs par MoMo', 'pay | Awa | 1000 | momo'],
    ['Koffi a tout payé', 'pay | Koffi | tout'],
    ['remboursement de Awa 700', 'pay | Awa | 700'],
    ["Awa m'a donné 500 francs", 'pay | Awa | 500'],
    ['Awa a pris un pagne 5000 et elle a payé 2000', 'take | Awa | 5000 | Pagne | avance 2000'],
    ['hier Koffi a pris 800 à crédit', 'take | Koffi | 800 | 2026-12-24'],
    ['Awa a pris 1500 elle va payer demain', 'take | Awa | 1500 | 2026-12-26'], ['Awa a pris 1500 à payer demain', 'take | Awa | 1500 | 2026-12-26'],
    ['mon voisin Serge a pris une bouteille d\'huile 1200 à crédit', 'take | Serge | 1200 | Huile (bouteille)'],
    ['a pris 1500 à crédit', 'take | ? | 1500'],
    ['Awa a pris du savon à crédit', 'take | Awa | ? | Savon'],
    ['la voisine Pélagie a pris trois pains à 125 francs à crédit', 'take | Pélagie | 375 | 3 Pain'],
    ['Maman Chantal vient de payer 1000 francs', 'pay | Maman Chantal | 1000'],
    ['Ulrich prend 2500 à crédit et il paie dans deux semaines', 'take | Ulrich | 2500 | 2027-01-08'],
    ['Awa n\'a pas payé', 'Awa | ?'],
    ['mets 800 sur le compte de Awa', 'take | Awa | 800'],
    ['Koffi a pris atassi 300 et soja 100 à crédit', 'take | Koffi | 400 | Atassi, Soja'],
    ['Awa a rendu les 1 500', 'pay | Awa | 1500'],
    ['Rodrigue doit encore 4000', 'take | Rodrigue | 4000'],
    ['Awa a pris pour 1000 francs de riz', 'take | Awa | 1000 | Riz'],
    ['vendu à crédit à Mireille 3500 francs', 'take | Mireille | 3500'],
  ];
  it.each(cases)('%s', (said, want) => expect(show(said)).toBe(want));
  it('se complète phrase après phrase', () => {
    expect(hearCredit(['a pris 1500 à crédit', 'Awa'], ctx)).toMatchObject({ kind: 'take', who: 'Awa', amount: 1500 });
    expect(hearCredit(['Koffi a pris du savon à crédit', '700 francs', 'il paie demain'], ctx)).toMatchObject({ kind: 'take', who: 'Koffi', amount: 700, what: 'Savon', dueDate: '2026-12-26' });
  });
  it('questions', () => {
    expect(creditQuestion('qui me doit de l\'argent ?', ctx.people)).toEqual({ type: 'all' });
    expect(creditQuestion('combien Awa me doit', ctx.people)).toEqual({ type: 'one', who: 'Awa' });
    expect(creditQuestion('Koffi me doit combien ?', ctx.people)).toEqual({ type: 'one', who: 'Koffi' });
    expect(creditQuestion('Awa a pris 1500 à crédit', ctx.people)).toBeNull();
  });
});

const row = (p: Partial<CreditRow>): CreditRow => ({ id: Math.random().toString(36), day: ref, at: `${p.day ?? ref}T10:00:00Z`, who: 'Awa', kind: 'take', amount: 0, currency: 'XOF', ...p });
const line = (p: Partial<ShopLine>): ShopLine => ({ id: 'l1', day: ref, kind: 'sale', n: 3, at: `${ref}T09:00:00Z`, who: 'Acheteur 3', items: [{ name: 'Atassi', qty: 1, amount: 300 }], currency: 'XOF', said: null, pay: 'credit', given: null, back: null, ...p });
describe('carnet de crédit', () => {
  it('additionne, retire les remboursements, ignore ce qui n\'est pas confirmé', () => {
    const [a] = creditBook([row({ amount: 1500 }), row({ amount: 500, who: 'awa' }), row({ kind: 'pay', amount: 700 }), row({ amount: 9000, pending: true })], [], ref);
    expect([a.who, a.taken, a.paid, a.owed]).toEqual(['Awa', 2000, 700, 1300]);
  });
  it('lit les ventes à crédit de Commerce sans les compter deux fois', () => {
    const b = creditBook([row({ amount: 300, who: 'Koffi' })], [line({}), line({ id: 'l2', who: 'Koffi' }), line({ id: 'l3', pay: 'cash' })], ref);
    expect(b.map((c) => [c.who, c.owed])).toEqual([['Koffi', 600], ['Acheteur 3 du 25/12', 300]]);
    expect(b[0].entries.find((e) => !e.shop)?.twice).toBe(true);
  });
  it('les remboursements couvrent d\'abord le plus ancien ; le retard suit ce qui reste', () => {
    const rows = [row({ amount: 1000, day: '2026-12-01', dueDate: '2026-12-10' }), row({ amount: 500, day: '2026-12-20', dueDate: '2026-12-30' })];
    expect(creditBook(rows, [], ref)[0]).toMatchObject({ due: '2026-12-10', late: true });
    expect(creditBook([...rows, row({ kind: 'pay', amount: 1000 })], [], ref)[0]).toMatchObject({ due: '2026-12-30', late: false, owed: 500 });
  });
  it('un crédit rendu en espèces entre dans la caisse du soir', () => {
    const cash = creditCashIn([row({ kind: 'pay', amount: 700 }), row({ kind: 'pay', amount: 400, pay: 'momo' }), row({ kind: 'pay', amount: 50, pending: true })], ref);
    expect(cash).toBe(700);
    expect(sumDay([line({ pay: 'cash' })], { float: 1000, counted: 2000 }, cash)).toMatchObject({ expected: 2000, gap: 0 });
  });
});

describe('Trajet : ce que dit le conducteur', () => {
  const show = (t: string) => parseTrips(t, { main: 'XOF' }).map((x) => `${x.kind === 'ride' ? '+' : '-'}${x.amount ?? '?'} ${x.label}${x.pay === 'momo' ? ' momo' : ''}`).join(' ; ');
  const cases: [string, string][] = [
    ['course de 500', '+500 Course'], ['course cinq cents francs', '+500 Course'], ['500', '+500 Course'], ['essence 2 000', '-2000 Essence'], ['essence deux mille', '-2000 Essence'],
    ['course 500, essence 2000 et course 300', '+500 Course ; -2000 Essence ; +300 Course'],
    ['course 500 essence 1000', '+500 Course ; -1000 Essence'],
    ['trois courses de 400', '+1200 3 courses'], ['j\'ai fait une course de 700 francs par momo', '+700 Course momo'],
    ['course pour Dantokpa 600', '+600 Course (Dantokpa)'], ['j\'ai payé le mécanicien 3500', '-3500 Réparation'],
    ['j\'ai acheté deux litres d\'essence à 1400', '-1400 Essence'], ['j\'ai mangé 500', '-500 Repas'], ['versement au propriétaire 3000', '-3000 Versement au propriétaire'],
    ['course 500, le client a donné 1000, j\'ai rendu 500', '+500 Course'], ['le client a payé 800', '+800 Course'], ['vidange 4 500', '-4500 Vidange'],
    ['livraison 1000 francs', '+1000 Course'], ['essence', '-? Essence'], ['bonjour il fait chaud', ''], ['attends moi là', ''], ['crevaison 300', '-300 Réparation'],
    ['course Akpakpa Calavi 1500', '+1500 Course (Akpakpa Calavi)'], ['j\'ai pris un client de Godomey à Cadjèhoun pour 800', '+800 Course (Godomey à Cadjèhoun)'], ['j\'ai mis essence 1500 et j\'ai payé le parking 100', '-1500 Essence ; -100 Taxe et tickets'], ['deux clients 300 chacun', '+600 2 courses'], ['le mécanicien m\'a pris 2000', '-2000 Réparation'], ['course mille francs, course sept cents francs', '+1000 Course ; +700 Course'],
    ['course de 5 kilomètres 1000 francs', '+1000 Course'],
  ];
  it.each(cases)('%s', (said, want) => expect(show(said)).toBe(want));
  it('calcule le vrai bénéfice', () => {
    const r = (p: Partial<TripRow>): TripRow => ({ id: 'x', day: ref, at: '', kind: 'ride', label: 'Course', amount: 0, currency: 'XOF', pay: 'cash', ...p });
    expect(sumTrips([r({ amount: 500 }), r({ amount: 1200, qty: 3 }), r({ amount: 700, pay: 'momo' }), r({ kind: 'cost', label: 'Essence', amount: 1000 }), r({ amount: 999, pending: true })]))
      .toMatchObject({ rides: 2400, count: 5, costs: 1000, profit: 1400, cash: 700, momo: 700, by: [{ label: 'Essence', amount: 1000 }] });
  });
});

describe('Réunion de tontine', () => {
  const show = (t: string) => { const a = parseAnswer(t, 5000, 'XOF'); return a?.type === 'mark' ? `${a.here ? 'là' : 'absent'} ${a.amount ?? '?'}` : a?.type ?? null; };
  const cases: [string, string | null][] = [
    ['oui', 'là 5000'], ['oui j\'ai payé', 'là 5000'], ['deux mille', 'là 2000'], ['oui 5 000 francs', 'là 5000'], ['non pas encore', 'là 0'], ['je n\'ai pas payé', 'là 0'],
    ['absente', 'absent 0'], ['il n\'est pas là', 'absent 0'], ['absent mais il a envoyé 5000', 'absent 5000'], ['elle n\'est pas venue mais elle a payé', 'absent 5000'], ['présent', 'là ?'], ['demain', 'là 0'],
    ['passe', 'skip'], ['répète', 'repeat'], ['il fait chaud hein', null], ['voici mes cinq mille', 'là 5000'], ['oui je suis là', 'là ?'], ['elle a voyagé', 'absent 0'], ['c\'est bon', 'là 5000'], ['j\'ai oublié l\'argent', 'là 0'], ['j\'ai donné la moitié, 2500', 'là 2500'], ['je paie 3000 et le reste demain', 'là 3000'],
  ];
  it.each(cases)('%s', (said, want) => expect(show(said)).toBe(want));

  const c: Cotisation = { id: 'c', name: 'Tontine des amis', type: 'tontine', amount: 5000, currency: 'XOF', freq: 'monthly', startDate: '2026-11-03', participants: [{ id: 'm', name: 'Moi', order: 1 }, { id: 'a', name: 'Awa', order: 2 }, { id: 'k', name: 'Koffi', order: 3 }], collective: true, archived: false, createdAt: '' };
  const pay = (participantId: string, period: string, amount = 5000): CotisPayment => ({ id: participantId + period, cotisationId: 'c', participantId, period, amount, date: period });
  it('trouve le membre nommé', () => {
    expect(findMember('Koffi a payé 5000', c.participants)).toMatchObject({ member: { id: 'k' }, rest: 'a paye 5000' });
    expect(findMember('Awa et Rose', [{ id: '1', name: 'Awa' }, { id: '2', name: 'Awa' }])).toBeNull();
  });
  it('propose le bon tour et le bon bénéficiaire', () => {
    expect(rounds(c, [], ref)).toEqual({ list: ['2026-11-03', '2026-12-03', '2027-01-03'], pick: '2026-12-03' });
    expect(rounds(c, ['m', 'a', 'k'].map((p) => pay(p, '2026-12-03')), ref).pick).toBe('2027-01-03');
    expect(beneficiary(c, '2026-12-03')?.name).toBe('Awa');
  });
  it('résume : déjà payé avant, payé aujourd\'hui, manque', () => {
    const m = { period: '2026-12-03', marks: { a: { here: true, amount: 5000 }, k: { here: false, amount: 0 } } };
    const pays = [pay('m', '2026-12-03'), pay('m', '2026-11-03')];
    const s = sumMeeting(m, c, pays);
    expect([s.now, s.before, s.full.length, s.missing.map((x) => `${x.p.name} ${x.left}`), s.toCall.map((p) => p.name)]).toEqual([5000, 5000, 2, ['Koffi 5000'], ['Moi']]);
    expect(meetingLines(m, c, pays).join(' ')).toMatch(/2 membres sur 3.*Il manque Koffi.*Absent : Koffi.*tour d'Awa/);
  });
});

describe('nouveaux modes : choix', () => {
  it.each([['mode artisan', 'artisan'], ['passe en mode marché', 'marche'], ['mode événement', 'evenement'], ['mode mariage', 'evenement'], ['bilan du soir', 'soir'], ['fais le bilan du soir', 'soir'], ['le bilan', null], ['tomate au marché 500', null]] as [string, string | null][])('%s', (said, id) => expect(modeWanted(said)?.id ?? null).toBe(id));
  it('discret', () => expect(['mode discret', 'sois discret', 'arrête le mode discret', 'quitte le mode discret', 'Awa est discrète'].map(discreetWanted)).toEqual([true, true, false, false, null]));
});

describe('Artisan', () => {
  const c = { main: 'XOF', ref, people: ['Awa', 'Maman Chantal'] };
  const show = (t: string) => { const o = parseOrder(t, c); return o && [o.type, o.who ?? '?', o.status, o.what, o.price, o.advance && `avance ${o.advance}`, o.all && 'tout', o.dueDate, o.pay === 'momo' && 'momo'].filter(Boolean).join(' | '); };
  it.each([
    ['commande pour Awa, une robe à 15000, avance 5000, livraison vendredi prochain', 'new | Awa | Robe | 15000 | avance 5000 | 2027-01-01'],
    ['Maman Chantal veut un boubou à 20 000 francs pour mercredi', 'new | Maman Chantal | Boubou | 20000 | 2026-12-30'],
    ['Rodrigue veut deux chemises 8000, il a donné 3000', 'new | Rodrigue | 2 chemises | 8000 | avance 3000'],
    ['nouvelle commande de Serge réparation moteur 12000 à livrer demain', 'new | Serge | Réparation moteur | 12000 | 2026-12-26'],
    ['Awa a donné 3000', 'pay | Awa | avance 3000'], ['Awa a payé 2000 par momo', 'pay | Awa | avance 2000 | momo'], ['Awa a tout payé', 'pay | Awa | tout'],
    ['la commande de Awa est prête', 'status | Awa | ready'], ['Awa a récupéré sa robe', 'status | Awa | done'], ['la robe de Awa est livrée', 'status | Awa | done'],
    ['commande de Mireille tresses 5000 samedi', 'new | Mireille | Tresses | 5000 | 2026-12-26'],
    ['commande pour Ulrich, un pantalon à dix mille francs, il a payé quatre mille, pour le 5 janvier', 'new | Ulrich | Pantalon | 10000 | avance 4000 | 2027-01-05'],
  ])('%s', (said, want) => expect(show(said)).toBe(want));
  it('se complète, trouve la bonne commande et calcule le reste', () => {
    expect(hearOrder(['commande une robe', 'Awa', '15000 francs', 'avance 5000', 'vendredi'], c)).toMatchObject({ who: 'Awa', what: 'Robe', price: 15000, advance: 5000, dueDate: '2027-01-01' });
    const o = (p: Partial<Order>): Order => ({ id: 'o', day: ref, at: '1', who: 'Awa', what: 'Robe', price: 15000, currency: 'XOF', pays: [{ id: 'p', day: ref, amount: 5000, pay: 'cash' }], status: 'todo', ...p });
    const l = [o({ id: 'a', status: 'done', pays: [{ id: 'p', day: ref, amount: 15000, pay: 'cash' }] }), o({ id: 'b', dueDate: '2026-12-20' }), o({ id: 'c', dueDate: '2027-01-05' })];
    expect([openOrder(l, 'awa', true)?.id, openOrder(l, 'Awa', false)?.id, orderLeft(l[1])]).toEqual(['b', 'b', 10000]);
    expect(sumOrders(l, ref)).toEqual({ open: 2, late: 1, left: 20000 });
    expect(orderQuestion('qu\'est-ce que je dois livrer demain', c)).toEqual({ type: 'due', date: '2026-12-26' });
    expect(orderQuestion('combien Awa me doit', c)).toEqual({ type: 'client', who: 'Awa' });
  });
});

describe('Marché', () => {
  const show = (t: string) => { const e = parseErrand(t, { main: 'XOF' }); return !e ? null : e.type === 'budget' ? `budget ${e.amount}` : e.type === 'buy' || e.type === 'can' ? `${e.type} ${e.items.map((i) => `${i.name} x${i.qty}=${i.amount ?? '?'}`).join(' ; ')}` : e.type; };
  it.each([
    ['mon budget est de 10 000 francs', 'budget 10000'], ['budget dix mille', 'budget 10000'], ['j\'ai 5000 pour le marché', 'budget 5000'],
    ['tomate 500', 'buy Tomate x1=500'], ['j\'ai acheté du poisson à 2000 francs', 'buy Poisson x1=2000'], ['tomate 500, oignon 300 et piment 100', 'buy Tomate x1=500 ; Oignon x1=300 ; Piment x1=100'],
    ['je peux prendre un poulet à 3500', 'can Poulet x1=3500'], ['combien il me reste', 'left'], ['c\'est fini', 'done'], ['j\'ai pris deux kilos de riz à 700', 'buy Riz (kilo) x2=1400'], ['il fait chaud', null],
  ] as [string, string | null][])('%s', (said, want) => expect(show(said)).toBe(want));
  it('avertit avant de dépasser', () => expect([budgetCheck(10000, 2000, 1000).level, budgetCheck(10000, 7000, 1500).level, budgetCheck(10000, 9000, 1500), budgetCheck(null, 500).level]).toEqual(['ok', 'near', { left: -500, level: 'over' }, 'none']));
});

describe('Événement', () => {
  const show = (t: string) => { const m = parseParty(t, { main: 'XOF' }); return m && [m.kind === 'gift' ? 'don' : 'dépense', m.label, m.what, m.amount ?? '?', m.pay === 'momo' && 'momo'].filter(Boolean).join(' | '); };
  it.each([
    ['Tonton Codjo a donné 10 000', 'don | Tonton Codjo | 10000'], ['enveloppe de Awa 5000 francs', 'don | Awa | 5000'], ['Rodrigue 2000', 'don | Rodrigue | 2000'],
    ['Maman Chantal a offert deux casiers de bière', 'don | Maman Chantal | 2 casiers de bière | ?'], ['Serge a apporté un mouton', 'don | Serge | Mouton | ?'], ['Koffi a envoyé 5000 par momo', 'don | Koffi | 5000 | momo'],
    ['enveloppe anonyme 1000', 'don | Anonyme | 1000'], ['dépense bâches 25000', 'dépense | Bâches | 25000'], ['j\'ai payé le traiteur 80 000', 'dépense | Traiteur | 80000'], ['location de chaises 15000', 'dépense | Chaises | 15000'],
    ['bonjour tout le monde', null], ['la famille Dossou a donné vingt mille francs', 'don | Famille Dossou | 20000'],
  ] as [string, string | null][])('%s', (said, want) => expect(show(said)).toBe(want));
  it('fait le total', () => {
    const m = (p: Partial<PartyMove>): PartyMove => ({ id: Math.random().toString(), partyId: 'p', day: ref, at: '', kind: 'gift', label: 'Awa', amount: 0, currency: 'XOF', pay: 'cash', ...p });
    expect(sumParty([m({ amount: 5000 }), m({ amount: 1000, label: 'awa' }), m({ label: 'Serge', what: 'Un mouton', amount: null }), m({ kind: 'cost', label: 'Bâches', amount: 2000 }), m({ amount: 99, pending: true })])).toMatchObject({ gifts: 6000, costs: 2000, left: 4000, givers: 2, kind: 1 });
  });
});

describe('Bilan du soir', () => {
  const show = (t: string, k: 'income' | 'expense' = 'expense') => parseDay(t, k, { main: 'XOF', categories: DEFAULT_CATEGORIES }).map((i) => `${i.label} ${i.amount} ${i.categoryId}`).join(' ; ');
  it.each([
    ['taxi 500, manger 1000 et crédit MTN 200', 'Taxi 500 deplacements ; Manger 1000 restaurants ; Crédit MTN 200 telephone'],
    ['j\'ai dépensé 2000 pour le poisson et 500 de zém', 'Poisson 2000 courses ; Zém 500 deplacements'],
    ['essence deux mille francs', 'Essence 2000 carburant'], ['j\'ai payé 1500', 'Dépense du jour 1500 divers'], ['rien', ''],
  ])('%s', (said, want) => expect(show(said)).toBe(want));
  it('revenus, « rien » et doublons', () => {
    expect(show('j\'ai vendu des pagnes pour 15000', 'income')).toBe('Pagnes 15000 commerce');
    expect(show('15 mille', 'income')).toBe('Revenu du jour 15000 divers');
    expect(['non', 'rien', 'c\'est tout', 'taxi 500'].map(nothingMore)).toEqual([true, true, true, false]);
    expect(alreadyNoted({ kind: 'expense', label: 'Taxi', amount: 500, categoryId: 'deplacements' }, [{ date: ref, kind: 'expense', amount: 500, categoryId: 'deplacements', label: 'Zém' } as Tx], ref)).toBe(true);
  });
});

describe('Sortie à la voix', () => {
  it.each(['mode sortie', 'passe en mode sortie', 'Mets-toi en mode sortie', 'active le mode sécurité'])('%s', (t) => expect(outingWanted(t)).toBe(true));
  it.each(['sortie au restaurant 5000', 'mode commerce', 'note une sortie de 2000', 'à la mode sortie'])('pas %s', (t) => expect(outingWanted(t)).toBe(false));
});
