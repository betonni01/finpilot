/** Une fiche de mode prête à sortir en PDF ou en Excel : mêmes chiffres qu'à l'écran. */
import { lineTotal, type DaySum, type ShopLine } from './commerce';
import type { BookClient } from './credit';
import { fmtDate, type DStr } from './date';
import { errandSum, type Errand } from './errand';
import { sumMeeting, type Meeting } from './meeting';
import { fmt, toMajor } from './money';
import { orderLeft, orderPaid, type Order } from './orders';
import { sumParty, type Party, type PartyMove } from './party';
import { sumTrips, type TripRow } from './trips';
import type { Cotisation, CotisPayment } from './types';

export type SheetCell = string | { v: number; cur: string } | { n: number } | null;
export interface SheetTable { name: string; cols: string[]; rows: SheetCell[][] }
export interface SheetDoc { title: string; sub: string; /** nom de fichier, sans extension */ file: string; totals: [string, SheetCell][]; tables: SheetTable[] }

const m = (v: number, cur: string): SheetCell => ({ v, cur });
export const cellText = (c: SheetCell): string => (c == null ? '' : typeof c === 'string' ? c : 'n' in c ? String(c.n).replace('.', ',') : fmt(c.v, c.cur));
/** Dans Excel, un montant reste un nombre : on peut faire des calculs dessus. */
export const cellValue = (c: SheetCell): string | number | null => (c == null || typeof c === 'string' ? c : 'n' in c ? c.n : toMajor(c.v, c.cur));
const slug = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '').toLowerCase();
const hour = (iso: string) => new Date(iso).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
const PAY = { cash: 'Espèces', momo: 'Mobile Money', credit: 'À crédit' } as const;
const d = (x: DStr | null | undefined) => (x ? `${x.slice(8, 10)}/${x.slice(5, 7)}/${x.slice(0, 4)}` : '');

export function commerceSheet(day: DStr, lines: ShopLine[], sum: DaySum, cur: string, counted: number | null | undefined, float: number): SheetDoc | null {
  if (!lines.length) return null;
  const table = (kind: ShopLine['kind'], name: string, who: string): SheetTable => ({
    name, cols: ['N°', 'Heure', who, 'Articles', 'Payé par', 'Total'],
    rows: lines.filter((l) => l.kind === kind).sort((a, b) => a.at.localeCompare(b.at)).map((l) => [{ n: l.n }, hour(l.at), l.who, l.items.map((i) => `${i.qty !== 1 ? `${String(i.qty).replace('.', ',')} ` : ''}${i.name}${i.amount != null ? ` (${fmt(i.amount, l.currency)})` : ''}`).join(', '), PAY[l.pay], m(lineTotal(l), l.currency)]),
  });
  return {
    title: 'Fiche de vente', sub: fmtDate(day, 'long'), file: `ventes-${day}`,
    totals: [['Ventes', m(sum.sales, cur)], ['Achats', m(sum.purchases, cur)], ['Argent de départ', m(float, cur)], ['Tu devrais avoir en caisse', m(sum.expected, cur)],
      ...(counted != null ? [['Caisse comptée', m(counted, cur)], ['Écart', m(sum.gap ?? 0, cur)]] as [string, SheetCell][] : []),
      ...(sum.momo ? [['Reçu par Mobile Money', m(sum.momo, cur)]] as [string, SheetCell][] : []), ...(sum.credit ? [['Vendu à crédit', m(sum.credit, cur)]] as [string, SheetCell][] : [])],
    tables: [table('sale', 'Ventes', 'Acheteur'), table('purchase', 'Achats', 'Fournisseur')].filter((t) => t.rows.length),
  };
}
export function creditSheet(book: BookClient[], ref: DStr, cur: string): SheetDoc | null {
  if (!book.length) return null;
  const open = book.filter((c) => c.owed > 0), one = book.length === 1 ? book[0] : null;
  return {
    title: one ? `Crédit : ${one.who}` : 'Crédits des clients', sub: `Au ${fmtDate(ref, 'long')}`, file: `credits-${one ? `${slug(one.who)}-` : ''}${ref}`,
    totals: one ? [['Pris à crédit', m(one.taken, one.currency)], ['Remboursé', m(one.paid, one.currency)], ['Reste à payer', m(Math.max(0, one.owed), one.currency)]]
      : [['On te doit', m(open.reduce((s, c) => s + (c.currency === cur ? c.owed : 0), 0), cur)], ['Clients qui doivent', { n: open.length }]],
    tables: [
      ...(one ? [] : [{ name: 'Clients', cols: ['Client', 'À payer avant', 'Pris', 'Remboursé', 'Reste'], rows: book.map((c) => [c.who, c.owed > 0 ? d(c.due) : '', m(c.taken, c.currency), m(c.paid, c.currency), m(Math.max(0, c.owed), c.currency)] as SheetCell[]) }]),
      { name: 'Détail', cols: ['Date', 'Client', 'Quoi', 'Pris', 'Remboursé'], rows: book.flatMap((c) => c.entries.map((e) => [d(e.day), c.who, e.kind === 'take' ? e.what || 'Crédit' : `Remboursement${e.pay === 'momo' ? ' (Mobile Money)' : ''}`, e.kind === 'take' ? m(e.amount, c.currency) : null, e.kind === 'pay' ? m(e.amount, c.currency) : null] as SheetCell[])) },
    ],
  };
}
export function ordersSheet(list: Order[], ref: DStr, cur: string): SheetDoc | null {
  const l = list.filter((o) => !o.pending); if (!l.length) return null;
  const S = { todo: 'À faire', ready: 'Prête', done: 'Livrée' };
  const same = l.filter((o) => o.currency === cur);
  return {
    title: 'Carnet de commandes', sub: `Au ${fmtDate(ref, 'long')}`, file: `commandes-${ref}`,
    totals: [['Commandes', { n: l.length }], ['Total des prix', m(same.reduce((s, o) => s + (o.price ?? 0), 0), cur)], ['Déjà reçu', m(same.reduce((s, o) => s + orderPaid(o), 0), cur)], ['Reste à recevoir', m(same.reduce((s, o) => s + orderLeft(o), 0), cur)]],
    tables: [{ name: 'Commandes', cols: ['Client', 'Commande', 'Livraison', 'État', 'Prix', 'Reçu', 'Reste'], rows: l.map((o) => [o.who, o.what, d(o.dueDate), S[o.status], o.price == null ? null : m(o.price, o.currency), m(orderPaid(o), o.currency), m(orderLeft(o), o.currency)]) }],
  };
}
export function tripsSheet(day: DStr, rows: TripRow[], cur: string): SheetDoc | null {
  const l = rows.filter((r) => !r.pending).sort((a, b) => a.at.localeCompare(b.at)); if (!l.length) return null;
  const s = sumTrips(l);
  return {
    title: 'Fiche de trajet', sub: fmtDate(day, 'long'), file: `trajet-${day}`,
    totals: [['Courses', { n: s.count }], ['Reçu', m(s.rides, cur)], ['Dépenses', m(s.costs, cur)], ['Vrai bénéfice', m(s.profit, cur)]],
    tables: [{ name: 'Courses et dépenses', cols: ['Heure', 'Quoi', 'Payé par', 'Reçu', 'Dépensé'], rows: l.map((r) => [hour(r.at), r.label, PAY[r.pay ?? 'cash'], r.kind === 'ride' ? m(r.amount, r.currency) : null, r.kind === 'cost' ? m(r.amount, r.currency) : null]) }],
  };
}
export function errandSheet(e: Errand | undefined): SheetDoc | null {
  if (!e?.items.length) return null;
  const t = errandSum(e);
  return {
    title: 'Fiche de marché', sub: fmtDate(e.day, 'long'), file: `marche-${e.day}`,
    totals: [['Total dépensé', m(t, e.currency)], ...(e.budget ? [['Budget', m(e.budget, e.currency)], [t > e.budget ? 'Dépassement' : 'Reste', m(Math.abs(e.budget - t), e.currency)]] as [string, SheetCell][] : [])],
    tables: [{ name: 'Achats', cols: ['Achat', 'Nombre', 'Prix'], rows: e.items.map((i) => [i.name, { n: i.qty }, m(i.amount, e.currency)]) }],
  };
}
/** Pour une réunion déjà enregistrée, passer les versements sans ceux de cette réunion. */
export function meetingSheet(meet: Pick<Meeting, 'marks' | 'period' | 'day'> | undefined, c: Cotisation, pays: CotisPayment[]): SheetDoc | null {
  if (!meet || !Object.keys(meet.marks).length) return null;
  const s = sumMeeting(meet, c, pays);
  return {
    title: `Réunion : ${c.name}`, sub: `${fmtDate(meet.day, 'long')}, tour du ${fmtDate(meet.period, 'long')}`, file: `reunion-${slug(c.name)}-${meet.day}`,
    totals: [['Présents', { n: s.here.length }], ['Reçu à cette réunion', m(s.now, c.currency)], ['Total pour ce tour', m(s.now + s.before, c.currency)], ['Reste à recevoir', m(s.missing.reduce((t, x) => t + x.left, 0), c.currency)]],
    tables: [{ name: 'Membres', cols: ['Membre', 'Présence', 'Versé', 'Reste'], rows: [...c.participants].sort((a, b) => (a.order ?? 99) - (b.order ?? 99)).map((p) => {
      const k = meet.marks[p.id];
      return [p.name, k?.here === true ? 'Présent' : k?.here === false ? 'Absent' : '', m(k?.amount ?? 0, c.currency), m(s.missing.find((x) => x.p.id === p.id)?.left ?? 0, c.currency)];
    }) }],
  };
}
export function partySheet(p: Party, moves: PartyMove[]): SheetDoc | null {
  const l = moves.filter((x) => !x.pending).sort((a, b) => a.at.localeCompare(b.at)); if (!l.length) return null;
  const s = sumParty(l);
  const table = (kind: PartyMove['kind'], name: string, cols: string[]): SheetTable => ({ name, cols, rows: l.filter((x) => x.kind === kind).map((x) => [d(x.day), x.label, ...(kind === 'gift' ? [x.what ?? ''] : []), PAY[x.pay], x.amount == null ? null : m(x.amount, x.currency)]) });
  return {
    title: p.name, sub: fmtDate(p.day, 'long'), file: `evenement-${slug(p.name)}`,
    totals: [['Dons en argent', m(s.gifts, p.currency)], ['Donateurs', { n: s.givers }], ['Dépenses', m(s.costs, p.currency)], [s.left >= 0 ? 'Il reste' : 'Il manque', m(Math.abs(s.left), p.currency)]],
    tables: [table('gift', 'Dons', ['Date', 'De la part de', 'En nature', 'Payé par', 'Montant']), table('cost', 'Dépenses', ['Date', 'Pour quoi', 'Payé par', 'Montant'])].filter((t) => t.rows.length),
  };
}
export function daySheet(day: DStr, rows: { kind: 'income' | 'expense'; label: string; category?: string; account?: string; amount: number; currency: string; /** dans la monnaie principale */ main: number }[], cur: string): SheetDoc | null {
  if (!rows.length) return null;
  const t = (k: 'income' | 'expense') => rows.reduce((s, r) => s + (r.kind === k ? r.main : 0), 0);
  return {
    title: 'Bilan de la journée', sub: fmtDate(day, 'long'), file: `bilan-${day}`,
    totals: [['Reçu', m(t('income'), cur)], ['Dépensé', m(t('expense'), cur)], ['Différence', m(t('income') - t('expense'), cur)]],
    tables: [{ name: 'Opérations', cols: ['Quoi', 'Catégorie', 'Compte', 'Reçu', 'Dépensé'], rows: rows.map((r) => [r.label, r.category ?? '', r.account ?? '', r.kind === 'income' ? m(r.amount, r.currency) : null, r.kind === 'expense' ? m(r.amount, r.currency) : null]) }],
  };
}
