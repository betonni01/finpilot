import { describe, expect, it } from 'vitest';
import { lineIssues, lineTotal, nextNumber, parseTalk, readCall, splitCalls, sumDay, changeDue, type ShopLine } from './commerce';

const products = [{ name: 'Soja', price: 100, currency: 'XOF' }, { name: 'Viande', price: 200, currency: 'XOF' }];
const talk = (t: string, p: typeof products = []) => parseTalk(t, { currency: 'XOF', products: p });
/** « Atassi x1=200 » ; ? = prix inconnu */
const show = (t: string, p: typeof products = []) => talk(t, p).items.map((i) => `${i.name} x${i.qty}=${i.amount ?? '?'}`).join(' ; ');

describe('mode Commerce : ce que dit l\'acheteur', () => {
  const cases: [string, string][] = [
    // la phrase de Beto
    ['Je veux acheter atassi pour 200 francs avec soja, un soja et une viande', 'Atassi x1=200 ; Soja x1=? ; Viande x1=?'],
    ['bonjour maman donne-moi atassi 200 francs', 'Atassi x1=200'],
    ['donne moi 200 francs d\'atassi et 100 francs de soja', 'Atassi x1=200 ; Soja x1=100'],
    ['je prends deux ablo à 50 francs et trois akassa', 'Ablo x2=100 ; Akassa x3=?'],
    ['je veux trois akassa pour 150 francs', 'Akassa x3=150'],
    ['mets-moi du riz pour cinq cents francs', 'Riz x1=500'],
    ['je veux 2 kilos de tomates à 800 francs', 'Tomate (kilo) x2=1600'],
    ['atassi 200, soja 100, viande 300', 'Atassi x1=200 ; Soja x1=100 ; Viande x1=300'],
    ['je veux atassi 200 soja 100', 'Atassi x1=200 ; Soja x1=100'],
    ['je veux un soja une viande et un œuf', 'Soja x1=? ; Viande x1=? ; Œuf x1=?'],
    ['Bonjour, ça va ? Et les enfants ? Oui merci. Je veux du gari pour 300 francs s\'il te plaît', 'Gari x1=300'],
    ['tu as du soja ? oui. donne-moi deux sojas à 100 francs', 'Soja x2=200'],
    ['l\'atassi c\'est 200 francs. ok donne-moi atassi', 'Atassi x1=200'],
    ['je veux une paire de sandales. 3000 francs. non laisse à 2500', 'Paire de sandales x1=2500'],
    ['donne-moi atassi 200 et une viande 300. non pas de viande', 'Atassi x1=200'],
    ['je veux un savon 250 francs. ajoute encore un savon', 'Savon x2=500'],
    ['je veux deux pagnes 5 000 francs chacun', 'Pagne x2=10000'],
    ['donne-moi trois yovo doko à 25 francs', 'Yovo doko x3=75'],
    ['je veux a ta scie pour 300 francs', 'Atassi x1=300'],
    ['il me faut un sac de charbon 6 500 francs', 'Charbon (sac) x1=6500'],
    ['je veux deux cents francs d\'atassi un soja cent francs', 'Atassi x1=200 ; Soja x1=100'],
    ['bonjour la maman, il fait chaud aujourd\'hui, attends un instant', ''],
    ['c\'est combien le poulet ?', ''],
    ['bonsoir tata je voudrais du riz au gras 300 francs avec un œuf 100 francs', 'Riz au gras x1=300 ; Œuf x1=100'],
    ['donne-moi quatre boules d\'akassa et du poisson 500', 'Akassa (boule) x4=? ; Poisson x1=500'],
    ['je veux un litre d\'huile c\'est combien. 1200 francs. ah c\'est cher laisse à 1000. bon d\'accord prends', 'Huile (litre) x1=1000'],
    ['donne atassi deux cents avec fromage cent francs piment non pas de piment', 'Atassi x1=200 ; Fromage x1=100'],
    ['il veut du tchoukoutou deux bouteilles à 300', 'Tchoukoutou (bouteille) x2=600'],
    ['je veux acheter une robe pour ma fille 4000 francs', 'Robe x1=4000'],
    ['soja combien. 100 francs. ok donne deux', 'Soja x2=200'],
    ['euh je veux euh des beignets pour 100 francs maman', 'Beignet x1=100'],
    ['un kilo de viande 3000 et un demi kilo de poisson 1500', 'Viande (kilo) x1=3000 ; Poisson (demi kilo) x1=1500'],
    ['j\'ai acheté un carton de savon à 4500 et deux sacs de riz à 22000 francs chacun', 'Savon (carton) x1=4500 ; Riz (sac) x2=44000'],
    ['maman bonjour je veux manger, atassi trois cents, deux œufs et un fromage de 200', 'Atassi x1=300 ; Œuf x2=? ; Fromage x1=200'],
    ['je veux six pains à 125 francs. tiens voici 1000 francs', 'Pain x6=750'],
    ['il me faut trois mètres de tissu à 1500 le mètre', 'Tissu (mètre) x3=4500'],
    ['je cherche des chaussures. celles-là c\'est 8000 francs. laisse à 6000. bon ok je prends', 'Chaussures x1=6000'],
    ['mon enfant va à l\'école il est en CM2 maintenant', ''],
  ];
  it.each(cases)('%s', (said, want) => { expect(show(said)).toBe(want); });

  it('complète avec le prix habituel et le signale', () => {
    const r = talk('je veux atassi pour 200 francs avec un soja et une viande', products);
    expect(r.items).toEqual([{ name: 'Atassi', qty: 1, amount: 200 }, { name: 'Soja', qty: 1, amount: 100, usual: true }, { name: 'Viande', qty: 1, amount: 200, usual: true }]);
  });
  it('total, billet donné et monnaie rendue', () => {
    expect(talk('je veux atassi 200 et un soja 100. ça fait 300 francs. voici 1000 francs. ta monnaie 700 francs')).toMatchObject({ said: 300, given: 1000, back: 700, pay: 'cash' });
    expect(talk('donne-moi atassi 300. tiens un billet de 2000. je te rends 1500')).toMatchObject({ given: 2000, back: 1500 });
    expect(talk('je veux du riz 500 francs. tu as la monnaie de 5000 ?')).toMatchObject({ given: 5000, back: null });
  });
  it('plusieurs informations dans la même phrase', () => {
    expect(talk('il a donné 5000 je lui ai rendu 3500')).toMatchObject({ given: 5000, back: 3500 });
    expect(talk('je te donne 2000 tu me rends combien. je te rends 700')).toMatchObject({ given: 2000, back: 700 });
    expect(talk('alors je prends deux pains et un café 450 francs en tout')).toMatchObject({ said: 450, items: [{ name: 'Pain', qty: 2 }, { name: 'Café', qty: 1 }] });
  });
  it('MoMo et crédit', () => {
    expect(talk('je veux atassi 500 francs. je paie par momo')).toMatchObject({ pay: 'momo', items: [{ name: 'Atassi', amount: 500 }] });
    expect(talk('donne-moi du riz 1000 francs à crédit')).toMatchObject({ pay: 'credit', items: [{ name: 'Riz', amount: 1000 }] });
    expect(talk('donne-moi du riz 1000 francs. je te paierai demain').pay).toBe('credit');
  });
});

describe('appels de Pito', () => {
  const N = /\bpito\b/;
  it('sépare la fin de la ligne en cours et le nouvel acheteur', () => {
    expect(splitCalls('merci au revoir Pito, je veux du riz', N)).toEqual({ before: 'merci au revoir', calls: ['je veux du riz'] });
    expect(splitCalls('je veux du riz', N)).toEqual({ before: 'je veux du riz', calls: [] });
  });
  it('consignes', () => {
    expect(readCall('')).toEqual({ type: 'open', kind: 'sale', rest: '' });
    expect(readCall('achat, un sac de riz')).toMatchObject({ type: 'open', kind: 'purchase' });
    expect(readCall('annule').type).toBe('cancel');
    expect(readCall("c'est bon").type).toBe('done');
    expect(readCall('fin de journée').type).toBe('close');
    expect(readCall('pause').type).toBe('pause');
  });
});

describe('fiche du jour', () => {
  const L = (p: Partial<ShopLine>): ShopLine => ({ id: 'x', day: '2026-12-25', kind: 'sale', n: 1, at: '', who: '', items: [{ name: 'Riz', qty: 1, amount: 500 }], currency: 'XOF', said: null, pay: 'cash', given: null, back: null, ...p });
  it('écart de caisse : espèces seulement, fond de caisse compris', () => {
    const lines = [L({}), L({ n: 2, pay: 'momo' }), L({ n: 3, pay: 'credit' }), L({ kind: 'purchase', items: [{ name: 'Tomate', qty: 1, amount: 200 }] })];
    const s = sumDay(lines, { float: 1000, counted: 1200 });
    expect(s).toMatchObject({ sales: 1500, purchases: 200, cashIn: 500, momo: 500, credit: 500, expected: 1300, gap: -100, count: 3 });
    expect(nextNumber(lines, 'sale')).toBe(4); expect(nextNumber(lines, 'purchase')).toBe(2);
  });
  it('signale une mauvaise monnaie et explique l\'écart', () => {
    const l = L({ given: 1000, back: 600 });
    expect(changeDue(l)).toBe(500); expect(lineIssues(l)).toEqual(['change']);
    expect(sumDay([l]).wrongChange).toBe(-100);
  });
  it('prix manquant, total différent', () => {
    expect(lineIssues(L({ items: [{ name: 'Soja', qty: 1, amount: null }] }))).toEqual(['price']);
    expect(lineIssues(L({ said: 600 }))).toEqual(['total']); expect(lineTotal(L({ said: 600 }))).toBe(600);
  });
});
