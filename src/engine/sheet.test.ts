import { describe, expect, it } from 'vitest';
import { endWanted, forPito } from './modes';
import { cellText, cellValue, commerceSheet, creditSheet, daySheet, errandSheet, meetingSheet, ordersSheet, partySheet, tripsSheet, type SheetDoc } from './sheet';
import { sumDay, type ShopLine } from './commerce';
import { creditBook } from './credit';
import { sheetPdf, textWidth } from '../ui/pdf';
import type { Cotisation, CotisPayment } from './types';

describe('phrase de fin', () => {
  it.each([
    ['C\'est fini pour cette tâche', 'sure'], ['Ok, c\'est fini pour cette tâche-là', 'sure'], ['j\'ai terminé cette fiche', 'sure'], ['c\'est fini pour aujourd\'hui', 'sure'], ['fin de la journée', 'sure'], ['fin de journée', 'sure'],
    ['termine la fiche', 'sure'], ['tu peux enregistrer', 'sure'], ['c\'est bon pour cette fiche', 'sure'], ['on a fini la réunion', 'sure'], ['j\'ai fini mon marché', 'sure'], ['voilà, c\'est terminé pour ce soir, merci', 'sure'],
    ['Ok, c\'est tout bon', 'good'], ['c\'est tout bon', 'good'], ['ok c\'est tout bon merci', 'good'],
    ['c\'est fini', 'short'], ['terminé', 'short'], ['j\'ai fini', 'short'], ['c\'est tout', 'short'],
    ['c\'est bon', null], ['Awa a fini de payer', null], ['tomate 500', null], ['c\'est bon marché', null], ['il a fini le riz', null], ['course de 500', null], ['le bilan', null], ['termine la robe de Awa', null], ['Koffi a tout payé', null], ['', null],
  ] as [string, string | null][])('%s', (said, want) => expect(endWanted(said)).toBe(want));
});
describe('pour Pito ou pour le mode', () => {
  it.each([['va à l\'accueil', false, true], ['ouvre mes tontines', false, true], ['combien j\'ai sur MoMo', true, true], ['combien j\'ai gagné', false, false], ['Awa a pris 500', true, false], ['montre 3 robes', false, false]] as [string, boolean, boolean][])('%s', (s, away, want) => expect(forPito(s, away)).toBe(want));
});

const x = 'XOF', day = '2026-12-25', at = '2026-12-25T10:00:00Z';
const total = (d: SheetDoc | null, k: string) => { const c = d?.totals.find((t) => t[0] === k)?.[1]; return c === undefined ? undefined : cellValue(c); };
describe('fiches', () => {
  it('ventes', () => {
    const l = (p: Partial<ShopLine>): ShopLine => ({ id: String(p.n), day, kind: 'sale', n: 1, at, who: 'Acheteur 1', items: [{ name: 'Atassi', qty: 2, amount: 1000 }], currency: x, said: null, pay: 'cash', given: null, back: null, ...p });
    const lines = [l({}), l({ n: 2, pay: 'credit' }), l({ n: 1, kind: 'purchase', who: 'Fournisseur 1', items: [{ name: 'Riz', qty: 1, amount: 400 }] })];
    const d = commerceSheet(day, lines, sumDay(lines, { float: 500, counted: 1000 }), x, 1000, 500)!;
    expect(total(d, 'Ventes')).toBe(2000); expect(total(d, 'Tu devrais avoir en caisse')).toBe(1100); expect(total(d, 'Écart')).toBe(-100);
    expect(d.tables.map((t) => [t.name, t.rows.length])).toEqual([['Ventes', 2], ['Achats', 1]]);
    expect(commerceSheet(day, [], sumDay([]), x, null, 0)).toBeNull();
  });
  it('crédits, tous les clients ou un seul', () => {
    const row = (id: string, who: string, kind: 'take' | 'pay', amount: number) => ({ id, day, at, who, kind, amount, currency: x });
    const book = creditBook([row('1', 'Awa', 'take', 1500), row('2', 'Awa', 'pay', 500), row('3', 'Koffi', 'take', 700)], [], day);
    expect(total(creditSheet(book, day, x), 'On te doit')).toBe(1700);
    const one = creditSheet(book.filter((c) => c.who === 'Awa'), day, x)!;
    expect([one.title, total(one, 'Reste à payer'), one.tables.length]).toEqual(['Crédit : Awa', 1000, 1]);
  });
  it('commandes, trajet, marché, bilan', () => {
    expect(total(ordersSheet([{ id: '1', day, at, who: 'Awa', what: 'Robe', price: 15000, currency: x, dueDate: null, pays: [{ id: 'p', day, amount: 5000, pay: 'cash' }], status: 'todo' }], day, x), 'Reste à recevoir')).toBe(10000);
    expect(total(tripsSheet(day, [{ id: '1', day, at, kind: 'ride', label: 'Course', qty: 1, amount: 500, currency: x, pay: 'cash' }, { id: '2', day, at, kind: 'cost', label: 'Essence', qty: 1, amount: 200, currency: x, pay: 'cash' }], x), 'Vrai bénéfice')).toBe(300);
    expect(total(errandSheet({ id: '1', day, at, budget: 1000, currency: x, items: [{ id: 'i', name: 'Tomate', qty: 1, amount: 1200 }], status: 'done' }), 'Dépassement')).toBe(200);
    expect(total(daySheet(day, [{ kind: 'income', label: 'Ventes', amount: 900, currency: x, main: 900 }, { kind: 'expense', label: 'Taxi', amount: 400, currency: x, main: 400 }], x), 'Différence')).toBe(500);
  });
  it('réunion et événement', () => {
    const c = { id: 'c', name: 'Amis', type: 'tontine', amount: 1000, currency: x, participants: [{ id: 'a', name: 'Awa', order: 1 }, { id: 'b', name: 'Koffi', order: 2 }], frequency: 'monthly', startDate: day } as unknown as Cotisation;
    const d = meetingSheet({ day, period: day, marks: { a: { here: true, amount: 600 }, b: { here: false, amount: 0 } } }, c, [{ id: 'z', cotisationId: 'c', participantId: 'a', period: day, amount: 400, date: day } as CotisPayment])!;
    expect(d.tables[0].rows.map((r) => r.map(cellText).map((t) => t.replace(/\s/g, '')))).toEqual([['Awa', 'Présent', '600FCFA', '0FCFA'], ['Koffi', 'Absent', '0FCFA', '1000FCFA']]);
    expect(partySheet({ id: 'p', name: 'Mariage de Rose', type: 'mariage', day, currency: x, status: 'open' }, [{ id: '1', partyId: 'p', day, at, kind: 'gift', label: 'Awa', what: '2 casiers', amount: null, currency: x, pay: 'cash' }])!.file).toBe('evenement-mariage-de-rose');
  });
});
describe('PDF', () => {
  it('écrit un fichier cohérent, avec accents et plusieurs pages', async () => {
    const d: SheetDoc = { title: 'Fête d\'Élodie (œuvre) ɔ', sub: 's', file: 'f', totals: [['Reçu', { v: 1500, cur: x }]], tables: [{ name: 'T', cols: ['Quoi', 'Prix'], rows: Array.from({ length: 90 }, (_, i) => [`Ligne ${i} ${'très longue '.repeat(i % 12)}`, { v: i, cur: x }]) }] };
    const s = await sheetPdf(d, 'Beto', 'aujourd\'hui').text();
    expect(s.startsWith('%PDF-1.4')).toBe(true);
    expect(/^[\x00-\x7f]*$/.test(s)).toBe(true);
    const at0 = Number(s.match(/startxref\n(\d+)/)![1]);
    expect(s.slice(at0, at0 + 4)).toBe('xref');
    [...s.slice(at0).matchAll(/^(\d{10}) 00000 n/gm)].forEach((m, i) => expect(s.slice(Number(m[1])).startsWith(`${i + 1} 0 obj`)).toBe(true));
    expect(Number(s.match(/\/Count (\d+)/)![1])).toBeGreaterThan(2);
    expect(textWidth('0000', 10)).toBeCloseTo(22.24);
  });
});
