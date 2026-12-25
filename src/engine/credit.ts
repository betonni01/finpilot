/**
 * Mode Crédit client de Pito : « Awa a pris 1 500 à crédit », « Awa a payé 500 ». Le carnet dit qui doit combien.
 * Les ventes à crédit du mode Commerce y sont lues directement, jamais recopiées : rien n'est compté deux fois.
 */
import { extractAmount, norm } from './voice';
import { bits, cleanPerson, findDate, plain } from './spoken';
import { toMinor } from './money';
import { itemsSum, lineTotal, parseTalk, type ShopLine } from './commerce';
import type { DStr } from './date';

export type CreditKind = 'take' | 'pay';
export interface CreditRow {
  id: string; day: DStr; at: string; who: string; kind: CreditKind; amount: number; currency: string;
  what?: string; dueDate?: DStr | null; /** remboursement : espèces ou Mobile Money */ pay?: 'cash' | 'momo';
  /** entendu mais pas encore confirmé : ne compte pas */ pending?: boolean; createdAt?: string; updatedAt?: string;
}
export interface CreditTalk { kind: CreditKind | null; who?: string; amount?: number; what?: string; dueDate?: DStr; day?: DStr; pay: 'cash' | 'momo'; /** « elle a tout payé » */ all?: boolean; /** « … et a payé 500 tout de suite » */ advance?: number }

const PAID = /\b(?:(?:a|as|ont|vient de|viens de) (?:deja |tout |bien |encore |me |m')*(?:payer?|rembourser?|regler?|solder?|rendu|rendre|verser?|remis|donner?|envoyer?)|m'a (?:tout |deja )?(?:paye|rembourse|rendu|donne|verse|remis|envoye)|solde son compte|(?:paiement|remboursement|versement|reglement)(?: de| par)?)(?=\s|$)/;
const TOOK = /\b(?:a (?:encore |aussi )?(?:pris|prend|achete|emporte|emprunte)|prend|achete|emporte|emprunte|me doit|doit|vendu|a credit|credit)\b|\b(?:sur|dans) (?:le|son) compte\b/;
const NOT_PAID = /\b(?:n'a (?:pas|rien|toujours pas)|a pas|pas encore) (?:encore )?(?:paye|rembourse|regle|solde|rendu)\b/;
const LATER = /\b(?:et |il |elle |on |va |je )*(?:(?:me |le |la )?(?:paiera|payera|paie|paye|remboursera|rembourse|reglera|payer|rembourser|regler|rendra)|promet|a promis)\b/;
const ALL = /\b(?:tout (?:paye|rembourse|regle|solde|rendu|donne)|(?:paye|rembourse|regle|rendu|donne) (?:tout|la totalite|le reste)|solde (?:son compte|tout)|a solde|totalite)\b/;
const MOMO = /\b(?:par |sur |en )?(?:mtn momo|momo|mobile money|moov money|celtiis cash|mtn|moov|celtiis)\b/g;
const CREDIT = /\b(?:(?:a|en|sur|de|au|un|le|du) )?credit(?: client)?\b/g;

export const personKey = (s: string) => norm(s).replace(/[-.]/g, ' ').replace(/\s+/g, ' ').trim();
export function findClient(name: string, people: string[]): string | undefined { const k = personKey(name); return people.find((p) => personKey(p) === k); }

/** Nom dit dans la phrase : d'abord un client déjà connu, sinon ce qui précède le verbe ou suit « pour », « à », « de ». */
function findWho(t: string, said: string, people: string[]): { who: string; text: string } | undefined {
  const known = [...people].sort((a, b) => b.length - a.length).find((p) => new RegExp(`(?:^|[^\\p{L}])${personKey(p).replace(/[^\p{L}\p{N} ]/gu, '.')}(?=$|[^\\p{L}])`, 'u').test(t));
  if (known) return { who: known, text: personKey(known) };
  const pick = (raw: string | undefined) => {
    const r = raw?.replace(/^(?:note[rz]?|ajoute[rz]?|marque[rz]?|mets?|ecris|j'ai vendu|vendu|vente|bonjour|alors|donc|voila|que|aujourd'hui|hier|ce matin|ce soir)(?=\s|$)/g, '').trim().replace(/^(?:le|la|ma|mon) (?:voisine?|cliente?) (?=\p{L}{2})/u, '').trim();
    if (!r || /\d/.test(r) || /^(?:il|elle|on|je|tu|ca|c'est|qui|client|cliente|le client|la cliente|quelqu'un)$/.test(r)) return undefined;
    const who = cleanPerson(r, said);
    return who && who.split(' ').length <= 3 ? { who, text: r } : undefined;
  };
  return pick(t.match(/^((?:(?!\d|\b(?:a|as|prend|achete|emporte|emprunte|me|m'a|doit|vient|paie|paye|n'a)\b).)+?) (?:a|as|prend|achete|emporte|emprunte|me doit|doit|m'a|vient de|vient|paie|paye|n'a)\b/)?.[1])
    ?? pick(t.match(/\b(?:pour|chez|a|de|par|au nom de) (?!credit\b|\d|mtn|moov|celtiis|momo|(?:encore |tout |deja )?(?:pris|prend|paye|rembourse|regle|solde|rendu|donne|verse|remis|achete|emporte|emprunte)\b)([\p{L}'][\p{L}' ]{1,30}?)(?= (?:de|du|des|pour|a|\d|par|il|elle|un|une|en|sur|avant|et|vendredi|samedi|dimanche|lundi|mardi|mercredi|jeudi)\b| \d|$)/u)?.[1]);
}

/** Comprend une phrase du commerçant. people : clients déjà dans le carnet. */
export function parseCredit(said: string, ctx: { main: string; ref: DStr; people: string[] }): CreditTalk {
  let t = plain(said).replace(NOT_PAID, ' ').replace(/\s+/g, ' ').trim();
  const pay: 'cash' | 'momo' = new RegExp(MOMO.source).test(t) ? 'momo' : 'cash';
  const found = findWho(t, said, ctx.people);
  const out: CreditTalk = { kind: null, who: found?.who, pay };
  // Le jour (« hier ») et la promesse de paiement (« elle paie vendredi »)
  const past = findDate(t, ctx.ref, true);
  if (past && /\bhier\b|il y a/.test(past.text)) { out.day = past.date; t = t.replace(past.text, ' '); }
  const date = findDate(t, ctx.ref);
  if (date) { if (date.date > ctx.ref) out.dueDate = date.date; t = t.replace(date.text, ' '); }
  // « à payer vendredi » est une promesse, pas « a payé »
  if (out.dueDate) t = t.replace(/\ba (?:payer|rembourser|regler|rendre)\b/, ' ');
  t = t.replace(MOMO, ' ').replace(/\s+/g, ' ').trim();

  const paidAt = t.search(PAID), tookAt = t.search(TOOK);
  const value = (x: string) => { const a = extractAmount(x, ctx.main); return a ? toMinor(a.value, ctx.main) : undefined; };
  if (paidAt >= 0 && (tookAt < 0 || paidAt <= tookAt)) {
    out.kind = 'pay'; out.dueDate = undefined; out.amount = value(t);
    if (out.amount == null && ALL.test(t)) out.all = true;
    return out;
  }
  if (tookAt < 0 && !/\b(?:note[rz]?|ajoute[rz]?|marque[rz]?)\b/.test(t)) { out.amount = value(t); return out; }
  out.kind = 'take';
  let body = t;
  if (paidAt > tookAt) { out.advance = value(t.slice(paidAt)); body = t.slice(0, paidAt).replace(/(?:\s(?:et|il|elle|puis|mais))+\s*$/, ' '); }
  // Ce qui a été pris : mêmes règles que le mode Commerce (nombre, article, prix)
  let what = body.replace(CREDIT, ' ').replace(LATER, ' ');
  if (found) what = what.replace(new RegExp(`(?:\\b(?:pour|chez|a|de|par) )?(?:(?:le|la|ma|mon) (?:voisine?|cliente?) )?${found.text.replace(/[^\p{L}\p{N} ']/gu, '.')}(?=\\s|$)`, 'u'), ' ');
  what = what.replace(/\b(?:note[rz]?|ajoute[rz]?|marque[rz]?|a (?:encore |aussi )?(?:pris|achete|emporte|emprunte)|prend|achete|emporte|emprunte|me doit|doit|il|elle|que|mets?|j'ai vendu|vendu|(?:sur|dans) (?:le|son) compte(?: de)?)\b/g, ' ').replace(/\s+/g, ' ').trim();
  const talk = parseTalk(`je prends ${what.replace(/^(?:et|de|pour|a) /, '')}`, { currency: ctx.main });
  const total = talk.said ?? (talk.items.length && talk.items.every((i) => i.amount != null) ? itemsSum(talk) : undefined);
  out.amount = total || value(body);
  if (talk.items.length) out.what = talk.items.map((i) => `${i.qty !== 1 ? `${String(i.qty).replace('.', ',')} ` : ''}${i.name}`).join(', ');
  return out;
}

/** Plusieurs phrases pour une même note : chaque réponse complète ce qui manque. */
export function hearCredit(words: string[], ctx: { main: string; ref: DStr; people: string[] }): CreditTalk {
  const all = parseCredit(words.join(' '), ctx);
  if (words.length < 2) return all;
  const out: CreditTalk = { ...parseCredit(words[0], ctx) };
  for (const w of words.slice(1)) {
    const p = parseCredit(w, ctx);
    out.kind ??= p.kind; out.amount ??= p.amount; out.dueDate ??= p.dueDate; out.day ??= p.day; out.all ??= p.all; out.advance ??= p.advance;
    if (p.pay === 'momo') out.pay = 'momo';
    if (!out.what) out.what = p.what;
    if (!out.who) { const b = bits(w, ctx.ref, ctx.main); out.who = p.who ?? (b.amount == null && b.rest && b.rest.split(' ').length <= 4 && !/^(?:oui|non|ok|c'est|attends?|merci)\b/.test(b.rest) ? cleanPerson(b.rest, w) : undefined); }
  }
  if (out.kind === 'pay') out.dueDate = undefined;
  if (out.who) out.who = findClient(out.who, ctx.people) ?? out.who;
  return out;
}

export type CreditAsk = { type: 'all' } | { type: 'one'; who: string };
/** « Qui me doit ? », « Combien Awa me doit ? » */
export function creditQuestion(said: string, people: string[]): CreditAsk | null {
  const t = plain(said);
  if (/^(?:qui|liste|la liste|les clients|tous les clients)\b/.test(t) || /\bcombien (?:on|les clients|les gens|ils) (?:me |m')?(?:doi(?:t|vent))/.test(t)) return { type: 'all' };
  if (!/\b(?:combien|le compte|le solde|la dette|ou en est|il reste|elle reste|reste a payer)\b/.test(t)) return null;
  const who = findWho(t.replace(/\b(?:combien|est ce que|le compte|le solde|la dette|ou en est|me doit|doit|me|il reste|reste a payer|encore)\b/g, ' ').replace(/\s+/g, ' ').trim(), said, people)?.who
    ?? cleanPerson(t.replace(/\b(?:combien|est ce que|le compte|le solde|la dette|ou en est|me doit|doit|me|il reste|reste a payer|encore)\b/g, ' ').replace(/\s+/g, ' ').trim(), said);
  return who ? { type: 'one', who } : { type: 'all' };
}

// ------------------------------------------------------------------ carnet
export interface BookEntry { id: string; day: DStr; at: string; kind: CreditKind; amount: number; what?: string; dueDate?: DStr | null; pay?: 'cash' | 'momo'; /** vient d'une vente du mode Commerce */ shop?: boolean; /** même montant, même jour, déjà dans Commerce */ twice?: boolean }
export interface BookClient { key: string; who: string; currency: string; taken: number; paid: number; owed: number; /** prochaine promesse non tenue ou à venir */ due: DStr | null; late: boolean; last: string; entries: BookEntry[] }

/** Nom affiché d'une vente à crédit : « Acheteur 3 » n'est unique que dans sa journée. */
export function shopClient(l: Pick<ShopLine, 'who' | 'day'>): string { return /^Acheteur \d+$/.test(l.who.trim()) ? `${l.who.trim()} du ${l.day.slice(8)}/${l.day.slice(5, 7)}` : l.who.trim(); }

export function creditBook(rows: CreditRow[], lines: ShopLine[], ref: DStr): BookClient[] {
  const map = new Map<string, BookClient>();
  const of = (who: string, currency: string) => {
    const key = `${personKey(who)}|${currency}`;
    let c = map.get(key);
    if (!c) { c = { key, who, currency, taken: 0, paid: 0, owed: 0, due: null, late: false, last: '', entries: [] }; map.set(key, c); }
    return c;
  };
  for (const l of lines) {
    if (l.kind !== 'sale' || l.pay !== 'credit' || lineTotal(l) <= 0) continue;
    of(shopClient(l), l.currency).entries.push({ id: l.id, day: l.day, at: l.at, kind: 'take', amount: lineTotal(l), what: l.items.map((i) => i.name).join(', ') || undefined, shop: true });
  }
  for (const r of rows) if (!r.pending) of(r.who, r.currency).entries.push({ id: r.id, day: r.day, at: r.at, kind: r.kind, amount: r.amount, what: r.what, dueDate: r.dueDate, pay: r.pay });
  for (const c of map.values()) {
    c.entries.sort((a, b) => a.day.localeCompare(b.day) || a.at.localeCompare(b.at));
    for (const e of c.entries) {
      if (e.kind === 'take') c.taken += e.amount; else c.paid += e.amount;
      if (e.at > c.last) c.last = e.at;
      if (e.kind === 'take' && !e.shop) e.twice = c.entries.some((x) => x.shop && x.day === e.day && x.amount === e.amount);
    }
    c.owed = c.taken - c.paid;
    // Les remboursements couvrent d'abord le crédit le plus ancien.
    let left = c.paid;
    for (const e of c.entries) {
      if (e.kind !== 'take') continue;
      const rest = Math.max(0, e.amount - left); left = Math.max(0, left - e.amount);
      if (rest > 0 && e.dueDate && (!c.due || e.dueDate < c.due)) c.due = e.dueDate;
    }
    c.late = !!c.due && c.due < ref;
  }
  return [...map.values()].sort((a, b) => Number(b.owed > 0) - Number(a.owed > 0) || Number(b.late) - Number(a.late) || b.owed - a.owed);
}
/** Crédits rendus en espèces ce jour : cet argent est dans la caisse du soir. */
export const creditCashIn = (rows: CreditRow[], day: DStr) => rows.reduce((a, r) => a + (r.kind === 'pay' && r.pay !== 'momo' && r.day === day && !r.pending ? r.amount : 0), 0);
