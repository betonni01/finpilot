/** Mode Artisan de Pito (couture, coiffure, mécanique) : commande, avance, reste à payer, date de livraison. */
import { extractAmount, norm } from './voice';
import { cleanPerson, countedText, findDate, plain } from './spoken';
import { toMinor } from './money';
import { findClient, personKey } from './credit';
import type { DStr } from './date';

export type OrderStatus = 'todo' | 'ready' | 'done';
export interface OrderPay { id: string; day: DStr; amount: number; pay: 'cash' | 'momo' }
export interface Order {
  id: string; day: DStr; at: string; who: string; what: string; price: number | null; currency: string; dueDate?: DStr | null;
  pays: OrderPay[]; status: OrderStatus; phone?: string; note?: string; /** entendu mais pas encore confirmé */ pending?: boolean; createdAt?: string; updatedAt?: string;
}
export type OrderTalk = { type: 'new' | 'pay' | 'status'; who?: string; what?: string; price?: number; advance?: number; dueDate?: DStr; pay: 'cash' | 'momo'; status?: OrderStatus; all?: boolean };

const MOMO = /\b(?:par |sur |en )?(?:mtn momo|momo|mobile money|moov money|celtiis cash|mtn|moov|celtiis)\b/g;
const READY = /\b(?:prete?s?|finie?s?|terminee?s?)\b/;
const DONE = /\b(?:livree?s?|recuperee?s?|(?:a|est) (?:venue? )?(?:pris|prendre|recupere|chercher|retire)|remise?s?)\b/;
const CUR = '(?:francs?(?: cfa)?|f cfa|fcfa|cfa|f|balles)';
const ADV = new RegExp(`\\b(?:(?:avec )?(?:une? )?(?:avance|acompte)(?: de)?|(?:il |elle |et |on )*(?:a|m'a) (?:deja )?(?:donne|paye|verse|avance|remis|laisse)(?: une avance de)?) ?(\\d+(?:[.,]\\d+)?)(?: ${CUR}\\b)?(?: d'avance| en avance)?|(\\d+(?:[.,]\\d+)?)(?: ${CUR})? (?:d'avance|en avance|d'acompte)`);
const LEAD = /^(?:(?:note[rz]?|ajoute[rz]?|nouvelle|nouveau|une?|la|le|j'ai|il y a) )*(?:commandes?|travail|client|cliente)?\b ?/;
const WORK = /\b(?:commandes?|robes?|chemises?|pantalons?|boubous?|tailles?|ensembles?|tenues?|coudre|couture|jupes?|costumes?|tresses?|coiffure|meches|tissage|perruque|reparation|reparer|moteur|vidange|freins?|soudure|portes?|fenetres?|lits?|tables?|chaises?|veut|voudrait|demande|livraison|avance de)\b/;

function who(t: string, said: string, people: string[]): { who: string; raw: string } | undefined {
  const known = [...people].sort((a, b) => b.length - a.length).find((p) => (` ${t} `).includes(` ${personKey(p)} `));
  if (known) return { who: known, raw: personKey(known) };
  const ok = (raw?: string) => {
    const r = raw?.trim(); if (!r || /\d/.test(r) || /^(?:il|elle|on|je|tu|ca|le|la|une?|demain|livraison|avance)$/.test(r)) return undefined;
    const p = cleanPerson(r, said); return p && p.split(' ').length <= 3 ? { who: p, raw: r } : undefined;
  };
  return ok(t.match(/^(?:note |alors |donc |nouvelle |nouveau )*(?!nouvelle|nouveau)((?:(?!\d|\b(?:commandes?|a|veut)\b).)+?) (?:veut|voudrait|demande|commande|a commande|a (?:deja )?(?:donne|paye|verse|avance|solde|tout)|m'a|a pris|est venue?|a recupere)\b/)?.[1])
    ?? ok(t.match(/\b(?:commande|travail|client|cliente|pour|chez|de|a) (?:pour |de |d'|a )?((?!une?\b|la\b|le\b|les\b|des?\b|du\b|\d|vendredi|samedi|dimanche|lundi|mardi|mercredi|jeudi|demain)[\p{L}][\p{L}']+(?: (?!une?\b|robe|chemise|pantalon|boubou|tresse|reparation|jupe|costume|ensemble|tenue|commande|est\b|a\b|de\b|pour\b|pret|fini|termin|livr|avance)[\p{L}']+)?)(?= |$)/u)?.[1]);
}

export function parseOrder(said: string, ctx: { main: string; ref: DStr; people: string[] }): OrderTalk | null {
  let t = plain(said).replace(/(\d)[ \u00a0\u202f](\d{3})(?!\d)/g, '$1$2').replace(/[,;]/g, ' ').replace(/\s+/g, ' ');
  const pay: 'cash' | 'momo' = new RegExp(MOMO.source).test(t) ? 'momo' : 'cash';
  t = t.replace(MOMO, ' ').replace(/\s+/g, ' ').trim();
  const w = who(t, said, ctx.people);
  const money = (v: string) => toMinor(Number(v.replace(',', '.')), ctx.main);
  const amt = extractAmount(t, ctx.main);
  if (!amt && !/\ba livrer\b/.test(t) && (DONE.test(t) || READY.test(t)) && !/\b(?:pas|pour)\b.*\b(?:pret|fini|livr)/.test(t)) return { type: 'status', who: w?.who, status: DONE.test(t) ? 'done' : 'ready', pay };
  const isNew = WORK.test(t.replace(w?.raw ?? '§', ' '));
  if (!isNew && /\b(?:a|m'a) (?:deja |tout )*(?:donne|paye|verse|avance|remis|solde|regle)\b|\b(?:paiement|versement|solde)\b/.test(t)) {
    const all = !amt && /\b(?:tout|solde|le reste)\b/.test(t);
    return { type: 'pay', who: w?.who, advance: amt ? toMinor(amt.value, amt.currency) : undefined, pay, ...(all ? { all } : {}) };
  }
  const out: OrderTalk = { type: 'new', who: w?.who, pay };
  const d = findDate(t, ctx.ref);
  if (d) { if (d.date >= ctx.ref) out.dueDate = d.date; t = t.replace(d.text, ' '); }
  const adv = t.match(ADV);
  if (adv) { out.advance = money(adv[1] ?? adv[2]); t = t.replace(adv[0], ' '); }
  const price = [...t.matchAll(new RegExp(`(\\d+(?:[.,]\\d+)?)(?: ${CUR}\\b)?`, 'g'))].map((m) => m).filter((m) => Number(m[1].replace(',', '.')) >= 50).pop();
  if (price) { out.price = money(price[1]); t = `${t.slice(0, price.index)} ${t.slice(price.index! + price[0].length)}`; }
  let r = t.replace(/\b(?:livraison|a livrer|livrer|rendez vous|c'est pour|pour le|avance|prix|total|au prix de|coute|reste)\b/g, ' ');
  if (w) r = r.replace(new RegExp(`(?:\\b(?:pour|de|chez|a|client|cliente) )?${w.raw.replace(/[^\p{L}\p{N} ']/gu, '.')}(?=\\s|$)`, 'u'), ' ');
  r = r.replace(/\b(?:il|elle|on) (?=veut|voudrait|demande)/g, ' ').replace(/\b(?:veut|voudrait|demande|a commande|commandes?)\b/g, ' ').replace(/\s+/g, ' ').trim().replace(LEAD, '').replace(/^(?:(?:une?|des|la|le|les|de|du|pour|et|a) |d')+(?=\S)/, '').replace(/(?:\s(?:a|de|pour|et|le|la|avec|francs?|en))+$/, '').trim();
  if (r.length > 2) out.what = countedText(r, said);
  return out;
}
/** Réponses courtes à une question de Pito : elles remplissent ce qui manque. */
export function hearOrder(words: string[], ctx: { main: string; ref: DStr; people: string[] }): OrderTalk | null {
  const first = parseOrder(words[0] ?? '', ctx);
  if (!first) return null;
  const out = { ...first };
  for (const w of words.slice(1)) {
    const p = parseOrder(w, ctx); if (!p) continue;
    const t = plain(w), short = t.split(' ').length <= 4 && !/\d/.test(t) && !p.dueDate;
    if (out.type === 'new') {
      if (p.type === 'pay' && p.advance != null) { out.advance ??= p.advance; continue; }
      if (!out.who) { out.who = p.who ?? (short ? cleanPerson(t, w) : undefined); if (short) continue; }
      out.what ??= p.what; out.price ??= p.price; out.advance ??= p.advance; out.dueDate ??= p.dueDate;
    } else { out.who ??= p.who ?? (short ? cleanPerson(t, w) : undefined); out.advance ??= p.advance ?? p.price; }
    if (p.pay === 'momo') out.pay = 'momo';
  }
  if (out.who) out.who = findClient(out.who, ctx.people) ?? out.who;
  return out;
}
export type OrderAsk = { type: 'due'; date: DStr | null } | { type: 'client'; who: string };
export function orderQuestion(said: string, ctx: { ref: DStr; people: string[] }): OrderAsk | null {
  const t = plain(said);
  if (!/^(?:qu'est ce que|que|quelles?|quoi|combien|liste|la liste|mes commandes|les commandes|qui|ou en est|bilan|le bilan)\b/.test(t)) return null;
  const known = ctx.people.find((p) => ` ${t} `.includes(` ${personKey(p)} `));
  if (known) return { type: 'client', who: known };
  return { type: 'due', date: findDate(t, ctx.ref)?.date ?? null };
}
export const orderPaid = (o: Pick<Order, 'pays'>) => o.pays.reduce((a, p) => a + p.amount, 0);
export const orderLeft = (o: Pick<Order, 'pays' | 'price'>) => Math.max(0, (o.price ?? 0) - orderPaid(o));
export const orderLate = (o: Order, ref: DStr) => o.status === 'todo' && !!o.dueDate && o.dueDate < ref;
/** Commande dont on parle : la plus proche à livrer de ce client (à payer d'abord s'il s'agit d'argent). */
export function openOrder(list: Order[], name: string | undefined, forMoney: boolean): Order | undefined {
  if (!name) return undefined;
  const mine = sortOrders(list.filter((o) => !o.pending && personKey(o.who) === personKey(name)));
  return forMoney ? mine.find((o) => orderLeft(o) > 0) ?? mine.find((o) => o.status !== 'done') : mine.find((o) => o.status === 'todo') ?? mine.find((o) => o.status === 'ready');
}
export const sortOrders = (l: Order[]) => [...l].sort((a, b) => (a.dueDate ?? '9999').localeCompare(b.dueDate ?? '9999') || a.at.localeCompare(b.at));
export function sumOrders(l: Order[], ref: DStr) {
  const live = l.filter((o) => !o.pending);
  return { open: live.filter((o) => o.status !== 'done').length, late: live.filter((o) => orderLate(o, ref)).length, left: live.reduce((a, o) => a + orderLeft(o), 0) };
}
