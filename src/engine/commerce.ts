/**
 * Mode Commerce de Pito : comprend une conversation de vente ou d'achat et tient la fiche du jour.
 * Règles locales, sans service externe. Tout ce qui est compris reste modifiable à l'écran.
 */
import { digitize, norm } from './voice';
import { toMinor } from './money';
import type { DStr } from './date';

export type ShopKind = 'sale' | 'purchase';
export type ShopPay = 'cash' | 'momo' | 'credit';
/** amount : montant de la ligne (quantité comprise), en unités mineures ; null = prix pas encore connu */
export interface ShopItem { name: string; qty: number; amount: number | null;
  /** prix habituel du produit, pas dit pendant la vente */ usual?: boolean }
export interface ShopLine {
  id: string; day: DStr; kind: ShopKind; n: number; at: string; who: string; items: ShopItem[]; currency: string;
  /** total annoncé (« ça fait 500 »), sinon c'est la somme des articles */ said: number | null;
  pay: ShopPay; /** billet donné par l'acheteur */ given: number | null; /** monnaie rendue */ back: number | null;
  createdAt?: string; updatedAt?: string;
}
/** Une journée de caisse : ce qu'il y avait au départ et ce qui a été compté le soir. */
export interface ShopDay { id: DStr; currency: string; float: number; counted: number | null; countedAt?: string; createdAt?: string; updatedAt?: string }
export interface ShopProduct { id: string; name: string; price: number | null; currency: string; createdAt?: string; updatedAt?: string }

export interface Talk { items: ShopItem[]; said: number | null; pay: ShopPay; given: number | null; back: number | null }

// ------------------------------------------------------------------ produits
const DISHES = ['Atassi', 'Amiwo', 'Akassa', 'Ablo', 'Gari', 'Wagassi', 'Soja', 'Piron', 'Agbéli', 'Lio', 'Télibo', 'Dakouin', 'Watché', 'Abobo', 'Aloko', 'Igname', 'Igname pilée', 'Yovo doko', 'Klui-klui', 'Bissap', 'Adoyo', 'Tchoukoutou', 'Gboma', 'Monyo',
  'Viande', 'Poisson', 'Poulet', 'Œuf', 'Fromage', 'Riz', 'Haricot', 'Spaghetti', 'Pâte', 'Sauce', 'Piment', 'Pain', 'Beignet', 'Tomate', 'Oignon', 'Huile', 'Sucre', 'Lait', 'Savon', 'Maïs', 'Farine', 'Banane', 'Orange', 'Ananas', 'Mangue', 'Eau', 'Jus', 'Pagne', 'Charbon'];
/** Façons probables dont la dictée écrit les plats (à compléter avec de vrais essais au marché). */
const HEARD: [RegExp, string][] = [
  [/\b(?:h?at+as+[iy]e?s?|h?at+a[cs]h?[iy]e?s?|a ta (?:scie|si|ci)|at+a (?:scie|si|ci))\b/g, 'atassi'],
  [/\b(?:ami wo|amy wo|amiwoo?|ami ho)\b/g, 'amiwo'], [/\b(?:a cassa|akasa|acassa|a kassa)\b/g, 'akassa'],
  [/\b(?:hablo|ablot|a blo|ablo)s?\b/g, 'ablo'], [/\b(?:garry|garri|gary)\b/g, 'gari'],
  [/\b(?:wagashi|wagasi|ouagassi|wagachi|ouagachi)\b/g, 'wagassi'], [/\b(?:sojas?|soya|sauja)\b/g, 'soja'],
  [/\b(?:yovo doco|yovodoko|yo vo doko)\b/g, 'yovo doko'], [/\b(?:klouiklui|kluiklui|klui klui|cui cui)\b/g, 'klui-klui'],
];
const key = (s: string) => norm(s).replace(/œ/g, 'oe').replace(/-/g, ' ').split(' ').map((w) => (w.length > 3 ? w.replace(/[sx]$/, '') : w)).join(' ');
function near(a: string, b: string): boolean {
  if (a === b) return true;
  const max = Math.min(a.length, b.length) >= 7 ? 2 : Math.min(a.length, b.length) >= 5 ? 1 : 0;
  if (!max || Math.abs(a.length - b.length) > max || a[0] !== b[0]) return false;
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(next[j - 1] + 1, row[j] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length] <= max;
}
export function findProduct<T extends { name: string }>(name: string, list: T[]): T | undefined {
  const k = key(name);
  return list.find((p) => key(p.name) === k) ?? list.find((p) => near(key(p.name), k));
}

// ------------------------------------------------------------------ phrases
const CUR = '(?:francs?(?: cfa)?|fcfa|cfa|f|euros?|€|balles)';
const UNIT = '(?:kilos?|kg|grammes?|litres?|sacs?|sachets?|bouteilles?|cartons?|paquets?|bols?|boules?|demi kilos?|assiettes?|plats?|morceaux?|tas|bassines?|mesures?|tongolos?|boites?|bidons?|pieces?|yards?|metres?|douzaines?)';
const BUY = /\b(?:je veux|je voudrais|j'aimerais|je prends|je vais prendre|je prendrai|on prend|donne[sz]?(?:[ -]moi)?|mets?(?:[ -]moi)?|mettez(?:[ -]moi)?|sers(?:[ -]moi)?|servez(?:[ -]moi)?|vends(?:[ -]moi)?|il me faut|il me faudrait|j'ai besoin|j'achete|je t'achete|acheter|j'ai achete|j'ai vendu|vendu|achete|commande|je cherche|ajoute[rz]?|rajoute[rz]?|note[rz]?|il (?:veut|prend|achete)|elle (?:veut|prend|achete)|vente|achat)\b/;
const LEAD = /^(?:(?:oui|non|ok|okay|d'accord|bon|bien|alors|donc|voila|bonjour|bonsoir|salut|maman|papa|tata|tantie|tonton|madame|monsieur|la vendeuse|s'il (?:te|vous) plait|svp|stp|et|avec|plus|puis|ensuite|aussi|encore|en plus|que|qu'|moi|pour moi|pour|de|du|des|la|le|les|l'|d'|a manger|cela|tu peux|vous pouvez|peux tu|c'est)(?:\s+|(?<=')))+/;
const TAIL = /(?:\s+(?:s'il (?:te|vous) plait|svp|stp|maman|papa|tata|tantie|tonton|madame|monsieur|merci|hein|aussi|encore|seulement|dedans|dessus|la|deja|ok|d'accord|en plus|de plus|pour moi|a emporter|a|de|pour|du|des|et|avec))+$/;
const NOT_NAME = /\b(?:manger|tiens|tenez|voici|voila|je|j'|tu|il|elle|on|nous|vous|ils|ca|c'est|est|sont|suis|ne|pas|que|qui|quoi|ou|quand|comment|combien|bonjour|bonsoir|merci|maman|papa|tata|tantie|tonton|madame|monsieur|instant|prends|prend|donne|donnez|mets|vends|laisse|cher|chere|minutes?|secondes?|heures?|jours?|fois|peu|prix|probleme|clients?|acheteurs?|vendeuse|billet|monnaie|reliquat|argent|autres?|chose|question|enfants?|personnes?|moment|demain|hier|aujourd'hui|matin|soir|marche|tout|rien|francs?|total|pito|ca va|attends?|attendez|viens|venez|regarde|vite|chaud|bien|bon|bonne|non|oui|toi|moi)\b/;
const ASK = /\b(?:combien|tu as|t'as|vous avez|il y a|y a t il|est ce que|a quel prix|quel prix|c'est quoi|il reste|avez vous|as tu)\b/;
const EACH = /\b(?:chacune?|l'une?|la piece|piece|l'unite|unite|chaque|(?:par|le|la) (?:kilo|sac|piece|unite|litre|metre|bouteille|sachet|bol|boule|carton|paquet|tas|bassine))\b/;
const TOTAL = /\b(?:ca (?:te |vous )?(?:fait|fera)|cela fait|total|en tout|le tout|tout fait|tout c'est|tout ca)\b/;
const GIVEN = /\b(?:je (?:te|vous) (?:donne|paie|paye|remets)|tu m'as donne|vous m'avez donne|(?:il|elle) (?:a|m'a) (?:donne|remis|paye)|voici|voila|tiens|tenez|j'ai seulement|billet de|billet|monnaie (?:de|sur)|recu)\b/;
const BACK = /\b(?:reliquat|(?:ta|votre|la|sa|de|ma) monnaie|monnaie|je (?:te|vous) rends|je rends|rendu)\b/;
const OFF = /\b(?:pas de|pas d'|plus de|enleve[rz]?|retire[rz]?|annule[rz]?|laisse[rz]? (?:le|la|les|tomber)|sans)\b/;
const MORE = /\b(?:encore|ajoute[rz]?|rajoute[rz]?|en plus|de plus)\b/;

/** « l' », « d' » détachés, chiffres regroupés, ponctuation isolée. */
function prepare(text: string): string {
  let t = norm(text).replace(/œ/g, 'oe').replace(/[\u00a0\u202f]/g, ' ').replace(/(\d)[ .](\d{3})(?!\d)/g, '$1$2').replace(/(\d)[ .](\d{3})(?!\d)/g, '$1$2');
  t = t.replace(/[-–]/g, ' ').replace(/(\d)([a-z])/g, '$1 $2').replace(/([,;.!?:])(?!\d)/g, ' $1 ').replace(/\s+/g, ' ').trim();
  for (const [re, to] of HEARD) t = t.replace(re, to.replace('-', ' '));
  // Hésitations, questions de prix et négations : isolées pour ne pas gâcher le reste de la phrase
  t = t.replace(/\b(?:euh+|heu+|hum+|ben|bah)\b/g, ' ').replace(/\b(?:c'est|ca (?:fait|fera|coute)|a)? ?combien\b/g, ' , combien , ')
    .replace(/ (?=(?:non|pas de|pas d'|enleve[rz]?|retire[rz]?|ca (?:te |vous )?(?:fait|fera)|je (?:lui|te|vous) (?:ai|donne|rends|remets|paie)|(?:ta|sa|ton|son|votre|la) (?:monnaie|reliquat)|tu (?:me|m')|laisse[rz]? a|laisse[rz]? pour|voici|voila|tiens|tenez)\b)/g, ' , ').replace(/\s+/g, ' ').trim();
  // « deux cents un soja » : le « un » appartient au soja, pas au nombre
  t = t.replace(/\b(cents?|mille) (une?) (?=[a-z]{3,})(?!cent|mille|franc|million)/g, '$1 , $2 ');
  t = digitize(t).replace(/(\d) (\d{3})(?!\d)/g, '$1$2');
  // « deux pains et un café 450 francs en tout » : le montant est celui de l'ensemble
  return t.replace(new RegExp(` (?=\\d+(?: ${CUR})? (?:en tout|au total|pour tout))`, 'g'), ' , ')
    // « du tchoukoutou deux bouteilles » → « 2 bouteilles de tchoukoutou »
    .replace(new RegExp(`\\b((?!(?:et|avec|de|a|pour|moi)\\b)[a-z]{4,}) (\\d+) (${UNIT})(?= |$)(?! (?:de |d'))`, 'g'), (m, w, n, u) => (findProduct(w, DISHES.map((name) => ({ name }))) ? `${n} ${u} de ${w}` : m));
}

/** Découpe en morceaux d'un article ou d'une information chacun. */
function clauses(t: string): string[] {
  const out: string[] = [];
  for (const c of t.split(/\s*[,;.!?:]+(?!\d)\s*|\s+(?:et|puis|ensuite|avec|ainsi que)\s+(?!demi)/)) {
    let s = c.trim();
    if (!s) continue;
    // « atassi 200 soja 100 » : un prix suivi d'un nom commence un autre article
    s = s.replace(new RegExp(`(\\d+(?: ${CUR})?) (?=(?!(?:${CUR}|${UNIT}|chacune?|l'une?|la piece|piece|l'unite|unite|chaque|par|de|d'|en|a|pour|au|s'il|svp|stp|seulement|maman|merci)(?:\\b|\\s|$))[a-z]{3,}[a-z ']* \\d)`, 'g'), (m, a, i: number) => (new RegExp(CUR + '$').test(a) || (Number(a) >= 25 && /[a-z]{3,} (?:a |pour |de )?$/.test(s.slice(0, i))) ? `${a} | ` : m));
    s = s.replace(new RegExp(`(\\d+ ${CUR}) (?!(?:${CUR}|chacune?|l'une?|le|la|piece|l'unite|unite|chaque|par|de|d'|du|en|a|pour|au|s'il|svp|stp|seulement|maman|tata|tantie|papa|merci|ok|d'accord|non|oui|deja|plutot)(?:\\b|\\s|$))(?=[a-z]{3,})`, 'g'), '$1 | ');
    // « un soja une viande » : un article indéfini ou une quantité après un nom commence un autre article
    s = s.replace(/([a-z]{3,}) (?=(?:une?|des) [a-z]{3,})/g, (m, w) => (/^(?:prends?|veux|voudrais|donne[sz]?|mets?|moi|ajoute[rz]?|rajoute[rz]?|avec|pour|faut|achete|vendu|achat|vente|sers|servez|vends|encore|voici|voila|tiens|note[rz]?|dans|commande|aussi|maman|veut|prend|acheter|prendre|plait|besoin|cherche|bonjour|bonsoir|chez|donc|alors)$/.test(w) ? m : `${w} | `));
    out.push(...s.split('|').map((x) => x.trim()).filter(Boolean));
  }
  return out;
}

interface Work { name: string; qty: number; unit: number | null; amount: number | null }
const lineAmount = (w: Work) => w.amount ?? (w.unit != null ? w.unit * w.qty : null);

/** Comprend toute la conversation d'un acheteur (ou d'un fournisseur). Rappelée à chaque phrase, avec tout le texte. */
export function parseTalk(text: string, ctx: { currency: string; products?: Pick<ShopProduct, 'name' | 'price' | 'currency'>[] }): Talk {
  const t = prepare(text);
  const products = ctx.products ?? [];
  const known = [...products.map((p) => ({ name: p.name })), ...DISHES.map((name) => ({ name }))];
  const orig = new Map<string, string>();
  for (const w of text.replace(/[’]/g, "'").split(/[\s,;.!?:-]+/)) orig.set(norm(w).replace(/^[ld]'/, ''), w.toLowerCase().replace(/^[ld]'/i, ''));
  const pretty = (n: string) => { const p = findProduct(n, known); if (p) return p.name; const s = n.split(' ').map((w) => orig.get(w) ?? w).join(' '); return s.charAt(0).toUpperCase() + s.slice(1); };
  const money = (v: string | number) => toMinor(Number(String(v).replace(',', '.')), ctx.currency);

  const items: Work[] = [];
  const quotes = new Map<string, number>();
  let said: number | null = null, pay: ShopPay = 'cash', given: number | null = null, back: number | null = null;
  let want = false; let last: Work | null = null;
  let asked: string | null = null; // « soja, combien ? » : le produit dont on parle
  const find = (n: string) => findProduct(n, items);

  for (let c of clauses(t)) {
    // « Soja combien ? 100 francs. Donne deux. »
    if (c === 'combien') continue;
    if (asked) {
      const p = c.match(new RegExp(`^(?:c'est |a )?(\\d+)(?: ${CUR})?$`));
      if (p && !last) { quotes.set(key(asked), money(p[1])); continue; }
      const n = c.replace(LEAD, '').match(/^(?:donne[sz]?|mets?|prends|vends|je (?:prends|veux))(?: moi)?(?: en| m'en)?(?: (\d+|une?))?$/);
      if (n) { last = { name: asked, qty: /^\d/.test(n[1] ?? '') ? Number(n[1]) : 1, unit: quotes.get(key(asked)) ?? null, amount: null }; if (!find(asked)) items.push(last); want = true; asked = null; continue; }
    }
    const about = c.replace(LEAD, '');
    if (!BUY.test(c) && !want) { const p = findProduct(about, known); if (p && !/\d/.test(about)) asked = p.name; }
    const buying = BUY.test(c);
    if (buying) want = true;
    // Moyen de paiement
    if (/\b(?:momo|mobile money|moov money|celtiis cash)\b|\b(?:par|sur|en) (?:mtn|moov|celtiis)\b/.test(c)) { pay = 'momo'; c = c.replace(/\b(?:je (?:te |vous )?(?:paie|paye|envoie)|par|sur|en)?\s*(?:mtn momo|momo|mobile money|moov money|celtiis cash|mtn|moov|celtiis)\b/g, ' ').replace(/\s+/g, ' ').trim(); }
    else if (/\b(?:en especes?|cash|en liquide)\b/.test(c)) { pay = 'cash'; c = c.replace(/\b(?:en especes?|cash|en liquide)\b/g, ' ').replace(/\s+/g, ' ').trim(); }
    if (/\b(?:a|en|sur) credit\b|\bpaierai\b|\b(?:paie|paye|payer|paiera) (?:demain|apres|plus tard|ce soir)\b/.test(c)) { pay = 'credit'; c = c.replace(/\b(?:a|en|sur) credit\b/g, ' ').replace(/\s+/g, ' ').trim(); if (/paier|paie|paye/.test(c)) continue; }
    if (!c) continue;

    const amt = c.match(new RegExp(`(\\d+(?:[.,]\\d+)?)(?: ${CUR}(?![a-z]))?(?! ?(?:${UNIT})\\b)(?=$| (?:chacune?|l'une?|le|la piece|piece|l'unite|unite|chaque|par|seulement|svp|stp|s'il|maman|merci|en tout|au total|de reliquat|de monnaie|a rendre|la|deja|plutot|ok|d'accord|non)\\b)`));
    const value = amt ? money(amt[1]) : null;
    const loose = value == null ? c.match(new RegExp(`(\\d+(?:[.,]\\d+)?)(?: ${CUR})?`)) : null;

    if (TOTAL.test(c)) { const v = value ?? (loose ? money(loose[1]) : null); if (v != null) said = v; continue; }
    if (OFF.test(c) && value == null) {
      const n = c.replace(new RegExp(`^.*?${OFF.source}`), '').replace(LEAD, '').replace(TAIL, '').trim();
      const hit = n ? find(n) : undefined;
      if (hit) { items.splice(items.indexOf(hit), 1); if (last === hit) last = items[items.length - 1] ?? null; }
      continue;
    }
    const isGiven = GIVEN.test(c) && !/\bdonne[sz]? moi\b/.test(c);
    if (BACK.test(c) && !/\bmonnaie (?:de|sur) \d/.test(c)) { const v = value ?? (loose ? money(loose[1]) : null); if (v != null) back = v; continue; }
    if (isGiven && value != null) {
      const rest = c.replace(GIVEN, ' ').replace(amt![0], ' ').replace(LEAD, '').replace(/\b(?:un|une|les?|la|de|mes|ton|votre|l'argent|argent|maman|billet)\b/g, ' ').trim();
      if (!rest || /monnaie|billet/.test(c)) { given = value; continue; }
    }
    // « L'atassi, c'est 200 » / « le soja est à 100 » : le prix annoncé, retenu si l'acheteur en prend
    const q = value != null ? c.match(/^(?:non |oui |bon |alors )?(?:(?:le|la|les|l') ?)?([a-z][a-z ']*?) (?:c'est|est a|est|sont a|coutent?|fait|vaut|c'est a)(?: a)? \d/) : null;
    if (q && !NOT_NAME.test(q[1])) { const hit = find(q[1]); if (hit) { hit.unit = value; hit.amount = null; } else quotes.set(key(pretty(q[1])), value!); continue; }
    if (ASK.test(c) && !(buying && !/combien/.test(c))) continue;

    // Un article
    let s = c.replace(new RegExp(`^.*${BUY.source}`), '').trim().replace(LEAD, '').trim();
    let qty = 1, price: number | null = null, each = false, saidQty = false;
    let m = s.match(new RegExp(`^(\\d+(?:[.,]\\d+)?)(?: (${CUR}))? (?:de |d')(?!${UNIT}\\b)(.+)$`));
    if (m && (m[2] || Number(m[1]) >= 25)) { price = money(m[1]); s = m[3]; } // « 200 francs d'atassi »
    else {
      const p = s.match(new RegExp(`(?:^|\\s)(a |pour |de |au prix de |c'est )?(\\d+(?:[.,]\\d+)?)( ${CUR}(?![a-z]))?((?: ${EACH.source})?)(?: (?:seulement|svp|stp|s'il .*|maman|merci|la|plutot|ok|d'accord))*$`));
      if (p && (p[1] || p[3] || Number(p[2]) >= 25)) {
        price = money(p[2].replace(',', '.')); each = !!p[4] || /^(?:a|de) $/.test(p[1] ?? '');
        s = s.slice(0, p.index).trim();
      } else if (p && !p[1] && s.slice(0, p.index).trim()) { qty = Number(p[2]); saidQty = true; s = s.slice(0, p.index).trim(); } // « soja deux »
    }
    m = s.match(/^(\d+(?:[.,]\d+)?|une?|des|du|de la|quelques)\s+(.+)$/);
    let article = /^(?:des|du|de la|de l')\s?[a-z]/.test(c);
    if (m) { if (/^\d/.test(m[1])) { qty = Number(m[1].replace(',', '.')); saidQty = true; } else article = true; if (/^une?$/.test(m[1])) saidQty = true; s = m[2]; }
    s = s.replace(/^(?:petite?s?|grande?s?|gros(?:se)?s?|bon(?:ne)?s?)\s+(?=[a-z]{3,})/, '').replace(/ pour (?:ma|mon|mes|ta|ton|sa|son|notre|les?|la|elle|lui|nous)\b.*$/, '').replace(TAIL, '').replace(/^(?:de |du |des |d'|la |le |les |l')/, '').trim();

    if (price != null && (!s || /^(?:non|laisse[rz]?|fais|dernier(?: prix)?|disons|va|plutot|c'est|ca|les \d+|\d+|prix|accord|ok|vends|bon)(?: .*)?$/.test(s))) {
      // Un montant seul : le prix qui manquait, ou le prix discuté.
      if (!last) continue;
      if (MORE.test(c) && lineAmount(last) != null) { last.amount = lineAmount(last)! + price; last.unit = null; continue; }
      const waiting = items.filter((x) => lineAmount(x) == null);
      const target = lineAmount(last) == null ? last : waiting.length === 1 && !/laisse|dernier|non|disons|plutot/.test(c) ? waiting[0] : last;
      if (each) { target.unit = price; target.amount = null; } else if (target.qty === 1) { target.unit = price; target.amount = null; } else { target.amount = price; target.unit = null; }
      continue;
    }
    if (!s || s.length < 2 || /\d/.test(s)) continue;
    const isKnown = !!findProduct(s.replace(new RegExp(`^${UNIT} (?:de |d')`), ''), known);
    if (!isKnown && (NOT_NAME.test(s) || s.split(' ').length > 5)) continue;
    if (!(price != null || buying || (isKnown && (want || saidQty || article || items.length > 0)) || (want && (saidQty || article || items.length > 0) && s.split(' ').length <= 3))) continue;

    const u = s.match(new RegExp(`^(${UNIT}) (?:de |d')(.+)$`));
    const name = u ? `${pretty(u[2])} (${u[1].replace(/^(kilo|sachet|bouteille|bol|boule|demi kilo|plat|assiette|carton|paquet|litre|sac|tas|piece|boite|bidon|mesure|bassine|metre)s$/, '$1').replace('metre', 'mètre')})` : pretty(s);
    const hit = find(name);
    if (hit) {
      if (MORE.test(c)) { const before = lineAmount(hit); const add = price == null ? (hit.unit != null ? hit.unit * qty : null) : each ? price * qty : price; hit.qty += qty; if (before != null && add != null) { hit.amount = before + add; hit.unit = null; } }
      else { if (saidQty) hit.qty = qty; if (price != null) { if (each || hit.qty === 1) { hit.unit = price; hit.amount = null; } else { hit.amount = price; hit.unit = null; } } }
      last = hit;
    } else {
      last = { name, qty, unit: price != null && (each || qty === 1) ? price : null, amount: price != null && !each && qty !== 1 ? price : null };
      items.push(last);
    }
  }
  return {
    items: items.map((w) => {
      const a = lineAmount(w) ?? (quotes.has(key(w.name)) ? quotes.get(key(w.name))! * w.qty : null);
      if (a != null) return { name: w.name, qty: w.qty, amount: Math.round(a) };
      const p = findProduct(w.name, products.filter((x) => x.currency === ctx.currency && x.price != null));
      return p ? { name: w.name, qty: w.qty, amount: Math.round(p.price! * w.qty), usual: true } : { name: w.name, qty: w.qty, amount: null };
    }),
    said, pay, given, back,
  };
}

// ------------------------------------------------------------------ appels « Pito »
export type ShopCall = { type: 'open'; kind: ShopKind; rest: string } | { type: 'done' | 'cancel' | 'pause' | 'close' };
/** Ce que le commerçant demande juste après « Pito ». Sans consigne : un nouvel acheteur. */
export function readCall(after: string): ShopCall {
  const t = norm(after).replace(/[.,!?;:]/g, ' ').replace(/\s+/g, ' ').trim();
  if (/^(?:annule|efface|supprime|laisse tomber|oublie)\b/.test(t)) return { type: 'cancel' };
  if (/^(?:c'est (?:bon|fini|tout|regle)|termine|fini|merci|enregistre|valide|ok)\b/.test(t)) return { type: 'done' };
  if (/^(?:pause|arrete|stop|ecoute plus|n'ecoute plus)\b/.test(t)) return { type: 'pause' };
  if (/\b(?:fin de (?:la )?journee|ferme (?:la )?caisse|compte (?:la )?caisse|on ferme|bilan)\b/.test(t)) return { type: 'close' };
  const buy = /^(?:achat|un achat|j'achete|note (?:un )?achat|fournisseur|je fais un achat|j'ai achete)\b/.test(t);
  return { type: 'open', kind: buy ? 'purchase' : 'sale', rest: after.trim() };
}
/** Sépare une phrase entendue sur le nom de l'assistant : ce qui précède va à la ligne en cours, puis chaque appel. */
export function splitCalls(heard: string, name: RegExp): { before: string; calls: string[] } {
  const words = heard.split(/\s+/).filter(Boolean);
  const parts: string[][] = [[]];
  for (const w of words) { if (name.test(norm(w).replace(/[^a-z' ]/g, ' '))) parts.push([]); else parts[parts.length - 1].push(w); }
  const clean = (p: string[]) => p.join(' ').replace(/^[\s,.!?;:]+/, '').trim();
  return { before: clean(parts[0]), calls: parts.slice(1).map(clean) };
}

// ------------------------------------------------------------------ fiche du jour
export const itemsSum = (l: Pick<ShopLine, 'items'>) => l.items.reduce((a, i) => a + (i.amount ?? 0), 0);
export const lineTotal = (l: Pick<ShopLine, 'items' | 'said'>) => l.said ?? itemsSum(l);
/** Ce qui mérite un coup d'œil sur une ligne. */
export function lineIssues(l: Pick<ShopLine, 'items' | 'said' | 'given' | 'back' | 'pay'>): ('price' | 'total' | 'change' | 'short')[] {
  const out: ('price' | 'total' | 'change' | 'short')[] = [];
  const missing = l.items.some((i) => i.amount == null);
  if (missing && l.said == null) out.push('price');
  if (!missing && l.said != null && l.items.length > 0 && l.said !== itemsSum(l)) out.push('total');
  const total = lineTotal(l);
  if (l.given != null && l.pay === 'cash' && total > 0) {
    if (l.given < total) out.push('short');
    else if (l.back != null && l.back !== l.given - total) out.push('change');
  }
  return out;
}
/** Monnaie à rendre (null si on ne sait pas). */
export const changeDue = (l: Pick<ShopLine, 'items' | 'said' | 'given'>) => { const t = lineTotal(l); return l.given != null && t > 0 && l.given >= t ? l.given - t : null; };
export const nextNumber = (lines: Pick<ShopLine, 'kind' | 'n'>[], kind: ShopKind) => lines.reduce((m, l) => (l.kind === kind ? Math.max(m, l.n) : m), 0) + 1;
export const defaultWho = (kind: ShopKind, n: number) => `${kind === 'sale' ? 'Acheteur' : 'Fournisseur'} ${n}`;

export interface DaySum { sales: number; purchases: number; count: number; cashIn: number; cashOut: number; momo: number; credit: number; expected: number; gap: number | null; toCheck: number; wrongChange: number;
  /** crédits rendus en espèces : ils sont aussi dans la caisse */ creditCash: number;
  top: { name: string; qty: number; amount: number }[] }
/** Bilan : ce qui doit être dans la caisse (espèces seulement) et l'écart avec ce qui a été compté. */
export function sumDay(lines: ShopLine[], day?: Pick<ShopDay, 'float' | 'counted'>, creditCash = 0): DaySum {
  const s: DaySum = { sales: 0, purchases: 0, count: 0, cashIn: 0, cashOut: 0, momo: 0, credit: 0, expected: 0, gap: null, toCheck: 0, wrongChange: 0, creditCash, top: [] };
  const top = new Map<string, { name: string; qty: number; amount: number }>();
  for (const l of lines) {
    const t = lineTotal(l), issues = lineIssues(l);
    if (issues.length) s.toCheck++;
    if (l.kind === 'purchase') { s.purchases += t; if (l.pay === 'cash') s.cashOut += t; continue; }
    s.sales += t; s.count++;
    if (l.pay === 'cash') s.cashIn += t; else if (l.pay === 'momo') s.momo += t; else s.credit += t;
    // Trop rendu = manque en caisse ; pas assez rendu = surplus.
    if (issues.includes('change')) s.wrongChange += l.given! - t - l.back!;
    for (const i of l.items) { const k = key(i.name); const x = top.get(k) ?? { name: i.name, qty: 0, amount: 0 }; x.qty += i.qty; x.amount += i.amount ?? 0; top.set(k, x); }
  }
  s.expected = (day?.float ?? 0) + s.cashIn - s.cashOut + creditCash;
  if (day?.counted != null) s.gap = day.counted - s.expected;
  s.top = [...top.values()].sort((a, b) => b.amount - a.amount || b.qty - a.qty);
  return s;
}
