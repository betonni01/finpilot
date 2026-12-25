/** Mode Marché de Pito : un budget, chaque achat dit à voix haute, et un avertissement avant de le dépasser. */
import { extractAmount } from './voice';
import { plain } from './spoken';
import { toMinor } from './money';
import { lineTotal, parseTalk, type ShopItem } from './commerce';
import type { DStr } from './date';

export interface ErrandItem extends ShopItem { id: string; amount: number }
export interface Errand { id: string; day: DStr; at: string; budget: number | null; currency: string; items: ErrandItem[]; status: 'open' | 'done'; /** dépense créée dans les comptes */ txId?: string; createdAt?: string; updatedAt?: string }
export type ErrandTalk = { type: 'budget'; amount: number } | { type: 'left' } | { type: 'done' } | { type: 'can'; items: ShopItem[]; amount: number } | { type: 'buy'; items: ShopItem[] };

export function parseErrand(said: string, ctx: { main: string }): ErrandTalk | null {
  const t = plain(said);
  const a = extractAmount(t, ctx.main);
  if (/\bbudget\b|\bj'ai (?:seulement |juste )?\d+[\d ]*(?: francs?(?: cfa)?)?(?: (?:en main|sur moi|pour le marche|a depenser|seulement))?$/.test(t) && a) return { type: 'budget', amount: toMinor(a.value, ctx.main) };
  if (/^(?:c'est (?:fini|tout|termine)|j'ai fini|fini|termine|fin du marche|on rentre)\b/.test(t)) return { type: 'done' };
  if (!a && /\b(?:combien|il me reste|le reste|total|bilan|ou j'en suis)\b/.test(t)) return { type: 'left' };
  const can = /\b(?:je peux|est ce que je peux|puis je|peux je|si je (?:prends|paie|paye|achete)|ca passe|j'ai de quoi)\b/.test(t);
  const body = said.replace(/^.*?\b(?:est-ce que je peux|je peux|puis-je|peux-je|si je)\s+(?:prendre|acheter|payer|prends|achète|paie|paye)?/i, ' ').replace(/^\s*(?:j'ai|je viens de)\s+(?:pris|acheté|payé|acheter|payer|prendre)\s+/i, ' ');
  const talk = parseTalk(`je prends ${body.trim()}`, { currency: ctx.main });
  let items = talk.items;
  if (!items.length && a) items = [{ name: 'Achat', qty: 1, amount: toMinor(a.value, ctx.main) }];
  if (!items.length) return null;
  if (talk.said != null && items.some((i) => i.amount == null)) { const known = items.reduce((s, i) => s + (i.amount ?? 0), 0); let first = true; items = items.map((i) => (i.amount != null ? i : first ? ((first = false), { ...i, amount: Math.max(0, talk.said! - known) }) : { ...i, amount: 0 })); }
  if (can) return { type: 'can', items, amount: lineTotal({ items, said: talk.said }) };
  return { type: 'buy', items };
}
export const errandSum = (e: Pick<Errand, 'items'>) => e.items.reduce((a, i) => a + i.amount, 0);
/** add : ce qu'on s'apprête à acheter. near = plus de 80 % du budget. */
export function budgetCheck(budget: number | null, spent: number, add = 0): { left: number | null; level: 'none' | 'ok' | 'near' | 'over' } {
  if (!budget) return { left: null, level: 'none' };
  const left = budget - spent - add;
  return { left, level: left < 0 ? 'over' : left <= budget * 0.2 ? 'near' : 'ok' };
}
