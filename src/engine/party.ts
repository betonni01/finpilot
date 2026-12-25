/** Mode Événement de Pito (mariage, baptême, funérailles) : les dons reçus, argent ou nature, et les dépenses. */
import { extractAmount } from './voice';
import { cleanPerson, cleanText, countedText, plain } from './spoken';
import { toMinor } from './money';
import type { DStr } from './date';

export type PartyType = 'mariage' | 'bapteme' | 'funerailles' | 'anniversaire' | 'autre';
export interface Party { id: string; name: string; type: PartyType; day: DStr; currency: string; status: 'open' | 'done'; createdAt?: string; updatedAt?: string }
export type MoveKind = 'gift' | 'cost';
export interface PartyMove { id: string; partyId: string; day: DStr; at: string; kind: MoveKind; /** donateur, ou objet de la dépense */ label: string; /** don en nature */ what?: string; /** null pour un don en nature */ amount: number | null; currency: string; pay: 'cash' | 'momo'; pending?: boolean; createdAt?: string; updatedAt?: string }
export interface PartyTalk { kind: MoveKind; label: string; what?: string; amount: number | null; pay: 'cash' | 'momo' }

const MOMO = /\b(?:par |sur |en )?(?:mtn momo|momo|mobile money|moov money|celtiis cash|mtn|moov|celtiis)\b/g;
const GAVE = /\b(?:a|as|ont|vient de|m'a|nous a|ont) (?:encore |aussi )?(?:donner?|donne|offert|offrir|offre|envoye|envoyer|apporte|apporter|amene|remis|cotise|contribue)\b/;
const COST = /\b(?:depenses?|j'ai (?:paye|achete|depense|loue|regle)|on a (?:paye|achete|depense|loue|regle)|payer|paye|achete|achat|location|loue|facture)\b/;
const COST_THING = /\b(?:baches?|chaises?|sono|sonorisation|traiteur|cuisinieres?|boissons?|nourriture|repas|riz|poulets?|cercueil|morgue|corbillard|photographe|camera|video|gateau|salle|decoration|fleurs|transport|essence|fanfare|orchestre|groupe electrogene|pagnes?|faire part|cartes d'invitation|pasteur|eglise|mosquee|tombe|caveau|tente|glace|eau)\b/;
const CUR = '(?:francs?(?: cfa)?|f cfa|fcfa|cfa|f|balles)';
const NUM = new RegExp(`\\d+(?:[.,]\\d+)?(?: ${CUR}\\b)?`, 'g');

export function parseParty(said: string, ctx: { main: string }): PartyTalk | null {
  let t = plain(said).replace(/(\d)[ \u00a0\u202f](\d{3})(?!\d)/g, '$1$2').replace(/,/g, ' ').replace(/\s+/g, ' ').trim();
  const pay: 'cash' | 'momo' = new RegExp(MOMO.source).test(t) ? 'momo' : 'cash';
  t = t.replace(MOMO, ' ').replace(/\s+/g, ' ').trim();
  const a = extractAmount(t, ctx.main);
  // « deux casiers de bière » : un nombre, mais pas de l'argent
  const amount = a && (a.value >= 25 || new RegExp(`\\d ${CUR}\\b`).test(t)) ? toMinor(a.value, ctx.main) : null;
  const g = t.match(GAVE), don = /\b(?:don|dons|enveloppe|cadeau|participation|contribution|cotisation)\b/.test(t);
  if (!g && !don && (COST.test(t) || COST_THING.test(t))) {
    const what = t.replace(NUM, ' ').replace(new RegExp(COST.source, 'g'), ' ').replace(/\b(?:note[rz]?|ajoute[rz]?|une?|pour)\b/g, ' ').replace(/\s+/g, ' ').trim();
    const label = cleanText(what.replace(/^(?:de |du |des |d'|la |le |les |l')+/, ''), said) ?? 'Dépense';
    return { kind: 'cost', label, amount, pay };
  }
  const name = (raw: string | undefined) => { const r = raw?.replace(NUM, ' ').replace(/\b(?:note[rz]?|ajoute[rz]?|don|dons|enveloppe|cadeau|participation|contribution|de la part)\b/g, ' ').replace(/\s+/g, ' ').trim(); return r ? cleanPerson(r, said) : undefined; };
  if (g) {
    const label = name(t.slice(0, g.index)) ?? 'Anonyme';
    const rest = t.slice(g.index! + g[0].length).replace(amount != null ? NUM : /§/g, ' ').replace(/\s+/g, ' ').trim().replace(/^(?:une?|des|du|de la|de|la|le|en) (?=\S{3})/, (x) => (amount != null ? '' : x)).replace(/(?:\s?\b(?:francs?|pour|et|de|en|son|sa|enveloppe|cadeau|don))+$/, '');
    const what = amount == null && rest.length > 2 ? countedText(rest, said) : undefined;
    if (amount == null && !what) return { kind: 'gift', label, amount: null, pay };
    return { kind: 'gift', label, ...(what ? { what } : {}), amount, pay };
  }
  if (!don && amount == null) return null; // bavardage
  if (/\banonyme\b/.test(t)) return { kind: 'gift', label: 'Anonyme', amount, pay };
  const label = name(t.match(/\b(?:de la part de|de|d'|par|pour) ([\p{L}][\p{L}' ]*?)(?= \d|$)/u)?.[1]) ?? name(t);
  return { kind: 'gift', label: label ?? 'Anonyme', amount, pay };
}
export const partyQuestion = (said: string) => /\b(?:combien|bilan|total|resume|ou en est|liste)\b/.test(plain(said));
export interface PartySum { gifts: number; costs: number; left: number; givers: number; kind: number; cash: number; momo: number }
export function sumParty(moves: PartyMove[]): PartySum {
  const s: PartySum = { gifts: 0, costs: 0, left: 0, givers: 0, kind: 0, cash: 0, momo: 0 };
  const who = new Set<string>();
  for (const m of moves) {
    if (m.pending) continue;
    const v = m.amount ?? 0;
    if (m.kind === 'gift') { s.gifts += v; if (m.what) s.kind++; who.add(m.label === 'Anonyme' ? m.id : m.label.toLowerCase()); } else s.costs += v;
    if (m.pay === 'momo') s.momo += m.kind === 'gift' ? v : -v; else s.cash += m.kind === 'gift' ? v : -v;
  }
  s.givers = who.size; s.left = s.gifts - s.costs;
  return s;
}
