/** Mode Trajet de Pito (zémidjan, taxi) : « course de 500 », « essence 2 000 ». Le soir, le vrai bénéfice. */
import { norm } from './voice';
import { cleanText, plain } from './spoken';
import { toMinor } from './money';
import type { DStr } from './date';

export type TripKind = 'ride' | 'cost';
export interface TripRow {
  id: string; day: DStr; at: string; kind: TripKind; label: string; /** nombre de courses dites ensemble */ qty?: number; amount: number; currency: string; pay: 'cash' | 'momo';
  /** entendu mais pas encore confirmé : ne compte pas */ pending?: boolean; createdAt?: string; updatedAt?: string;
}
export interface TripTalk { kind: TripKind; label: string; qty: number; amount: number | null; pay: 'cash' | 'momo' }

const COSTS: [RegExp, string][] = [
  [/\b(?:essence|carburant|gasoil|gazole|kpayo|plein|station)\b/, 'Essence'],
  [/\b(?:vidange|huile)\b/, 'Vidange'],
  [/\b(?:reparations?|repare|mecanicien|mecano|pneus?|crevaison|creve|chambre a air|bougies?|freins?|garage|pieces?|vulcanisateur|gonflage)\b/, 'Réparation'],
  [/\b(?:lavage|laver|lave)\b/, 'Lavage'],
  [/\b(?:proprietaire|patron|location|versement|recette du jour)\b/, 'Versement au propriétaire'],
  [/\b(?:amende|police|taxe|ticket|peage|parking|parc|syndicat|assurance)\b/, 'Taxe et tickets'],
  [/\b(?:mange|manger|repas|nourriture|dejeuner|petit dejeuner|eau|boisson|atassi|pain)\b/, 'Repas'],
  [/\b(?:recharge|forfait|credit telephone|credit d'appel|unites?)\b/, 'Téléphone'],
];
const RIDE = /\b(?:courses?|clients?|trajets?|passagers?|deplacements?|voyages?|livraisons?|colis|transporte|depose|gagne|encaisse|recu)\b/;
const SPENT = /\b(?:depenses?|j'ai (?:paye|achete|depense|donne|mis)|paye|achete|achat)\b/;
const CUR = '(?:francs?(?: cfa)?|f cfa|fcfa|cfa|f|balles)';
const MOMO = /\b(?:par |sur |en )?(?:mtn momo|momo|mobile money|moov money|celtiis cash|mtn|moov|celtiis)\b/g;

/** Une phrase peut contenir plusieurs choses : « course 500, essence 2 000 et course 300 ». */
export function parseTrips(said: string, ctx: { main: string }): TripTalk[] {
  let t = plain(said.replace(/[,;.!?](?!\d)/g, ' ; ').replace(/;/g, ' § ')).replace(/(\d)[ \u00a0\u202f](\d{3})(?!\d)/g, '$1$2').replace(/(\d)\.(\d{3})(?!\d)/g, '$1$2');
  // Le billet du client et la monnaie rendue ne sont pas le prix de la course.
  t = t.replace(new RegExp(`\\b(?:et )?(?:(?:il|elle|le client|la cliente) (?:m'a |a )(?:donne|remis)|sur un billet de|billet de|j'ai rendu|je (?:lui )?(?:ai )?rend[su]?|(?:la )?monnaie(?: de)?|reliquat(?: de)?)(?: un billet de)? ?\\d+(?: ${CUR}\\b)?`, 'g'), ' ');
  const words = [...COSTS.map(([re]) => re.source), RIDE.source, SPENT.source].join('|');
  const parts = t.split(new RegExp(`§|\\b(?:et|puis|ensuite|plus)\\b(?= (?:(?:une?|des|de l'|du|la|le|l'|\\d+) ?)?(?:${words}))|(?<=\\d{3}(?: ${CUR})?) (?=(?:une? |\\d+ )?(?:${words}))`)).map((x) => x.replace(/\s+/g, ' ').trim()).filter(Boolean);
  const out: TripTalk[] = [];
  for (const raw of parts) {
    const pay: 'cash' | 'momo' = new RegExp(MOMO.source).test(raw) ? 'momo' : 'cash';
    let s = raw.replace(MOMO, ' ').replace(/\s+/g, ' ').trim();
    const cost = COSTS.find(([re]) => re.test(s));
    const ride = !cost && (RIDE.test(s) || !SPENT.test(s));
    const n = ride ? s.match(/\b(\d{1,2}|une?) (?:courses?|clients?|trajets?|passagers?|voyages?|livraisons?|colis)\b/) : null;
    const qty = n && /^\d/.test(n[1]) ? Math.max(1, Number(n[1])) : 1;
    if (n) s = s.replace(n[0], ' course ');
    const nums = [...s.matchAll(/\d+(?:[.,]\d+)?/g)].map((m) => Number(m[0].replace(',', '.')));
    const v = nums.find((x) => x >= 25) ?? null;
    if (v == null && !cost && !RIDE.test(s) && !SPENT.test(s)) continue; // bavardage
    if (v == null && !nums.length && out.length === 0 && !cost && !/^(?:une? )?(?:courses?|depenses?)\b/.test(s.trim())) continue;
    const total = ride && qty > 1 && /\b(?:en tout|au total|pour|total)\b/.test(s);
    // Montant dit seul après un poste sans prix : « essence. 2 000 »
    if (v != null && !cost && !RIDE.test(s) && !SPENT.test(s)) { const w = out.find((x) => x.amount == null); if (w) { w.amount = toMinor(v * (w.kind === 'ride' ? w.qty : 1), ctx.main); continue; } }
    let label = cost?.[1] ?? '';
    if (!label) {
      const rest = s.replace(/^(?:j'ai |je viens de )(?:fait |faire |eu |pris |prendre )?/, '').replace(new RegExp(`\\d+(?:[.,]\\d+)?(?: ${CUR}\\b| km\\b| kilometres?\\b)?`, 'g'), ' ').replace(new RegExp(RIDE.source, 'g'), ' ').replace(new RegExp(SPENT.source, 'g'), ' ')
        .replace(/\b(?:j'ai|je|une?|fait|faite|chacune?|en tout|au total|total|francs?|note[rz]?|ajoute[rz]?|encore|autre|le|la|les|pour|jusqu'a|jusqu'au|vers|prix|de|du|a|au)\b(?=\s*(?:$|\b(?:de|a|du|au|vers|pour|le|la|une?|en|jusqu)\b))/g, ' ').replace(/\s+/g, ' ').trim();
      const place = cleanText(rest.replace(/^(?:vers|jusqu'a|jusqu'au|pour|de|a|au|du|le|la) /, ''), said);
      label = ride ? (qty > 1 ? `${qty} courses` : 'Course') + (place ? ` (${place})` : '') : place ?? 'Dépense';
    }
    out.push({ kind: ride ? 'ride' : 'cost', label, qty, amount: v == null ? null : toMinor(ride && !total ? v * qty : v, ctx.main), pay });
  }
  return out;
}
/** « Combien j'ai gagné ? », « le bilan » */
export const tripQuestion = (said: string) => /\b(?:combien|bilan|benefice|fin de (?:la )?journee|resume|total du jour|ou j'en suis)\b/.test(norm(said));

export interface TripSum { rides: number; count: number; costs: number; profit: number; /** espèces en poche : courses moins dépenses */ cash: number; momo: number; by: { label: string; amount: number }[] }
export function sumTrips(rows: TripRow[]): TripSum {
  const s: TripSum = { rides: 0, count: 0, costs: 0, profit: 0, cash: 0, momo: 0, by: [] };
  const by = new Map<string, number>();
  for (const r of rows) {
    if (r.pending) continue;
    const v = r.kind === 'ride' ? r.amount : -r.amount;
    if (r.kind === 'ride') { s.rides += r.amount; s.count += r.qty ?? 1; } else { s.costs += r.amount; by.set(r.label, (by.get(r.label) ?? 0) + r.amount); }
    if (r.pay === 'momo') s.momo += v; else s.cash += v;
  }
  s.profit = s.rides - s.costs;
  s.by = [...by].map(([label, amount]) => ({ label, amount })).sort((a, b) => b.amount - a.amount);
  return s;
}
