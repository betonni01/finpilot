/** Mode Bilan du soir : quelques questions, et la journée est notée. */
import { guessCategory, norm } from './voice';
import { cleanText, plain } from './spoken';
import { toMinor } from './money';
import type { Category, Tx } from './types';

export interface DayItem { kind: 'income' | 'expense'; label: string; amount: number; categoryId: string; pay?: 'momo' }
const CUR = '(?:francs?(?: cfa)?|f cfa|fcfa|cfa|f|balles)';
const FILL = /\b(?:j'ai|je|on|nous|a|m'a|m'ont|ont|il|elle|depense|paye|payee?|achete|donne|mis|fait|pris|recu|gagne|vendu|touche|encaisse|mange|aujourd'hui|ce matin|a midi|ce soir|cet apres midi|encore|aussi|seulement|environ|a peu pres|note[rz]?|ajoute[rz]?|oui|alors|voila)\b/g;

/** « taxi 500, manger 1 000 et crédit MTN 200 » → trois lignes. */
export function parseDay(said: string, kind: DayItem['kind'], ctx: { main: string; categories: Pick<Category, 'id' | 'name' | 'kind'>[] }): DayItem[] {
  const t = plain(said.replace(/[,;.!?](?!\d)/g, ' § ')).replace(/(\d)[ \u00a0\u202f](\d{3})(?!\d)/g, '$1$2').replace(/(\d)\.(\d{3})(?!\d)/g, '$1$2');
  const out: DayItem[] = [];
  const parts = t.split(new RegExp(`§|\\b(?:et|puis|ensuite|plus|avec)\\b|(?<=\\d{2}(?: ${CUR})?) (?=(?!${CUR}\\b|de |d'|du |des |pour |en |au |a la |par |sur |chez )[a-z])`)).map((x) => x.replace(/\s+/g, ' ').trim()).filter(Boolean);
  let carry = '';
  for (const p of parts) {
    const n = p.match(new RegExp(`(\\d+(?:[.,]\\d+)?)(?: ${CUR}\\b)?(?!.*\\d)`));
    if (!n || Number(n[1].replace(',', '.')) < 5) { carry = p; continue; } // « le taxi » puis « 500 »
    const whole = /[a-z]{3}/.test(p.replace(n[0], '')) ? p : `${carry} ${p}`; carry = '';
    const rest = whole.replace(n[0], ' ').replace(FILL, ' ').replace(/\s+/g, ' ').trim().replace(/^(?:(?:de|du|des|pour|en|dans|a|au|la|le|les|une?|mon|ma|mes|par|chez) |l'|d')+(?=\S)/, '').replace(/(?:\s(?:de|du|pour|a|au|la|le|et|en))+$/, '').trim();
    const cat = guessCategory(whole, ctx.categories, kind);
    const label = (rest.length > 1 ? cleanText(rest, said) : undefined) ?? (cat ? ctx.categories.find((c) => c.id === cat)!.name : kind === 'income' ? 'Revenu du jour' : 'Dépense du jour');
    out.push({ kind, label, amount: toMinor(Number(n[1].replace(',', '.')), ctx.main), categoryId: cat ?? 'divers', ...(/\b(?:momo|mobile money|mtn momo|moov money|celtiis cash)\b/.test(whole) ? { pay: 'momo' as const } : {}) });
  }
  return out;
}
/** « rien », « non », « c'est tout » : question suivante. */
export const nothingMore = (said: string) => /^(?:non|nan|rien|zero|0|aucune?|pas|c'est (?:tout|bon|fini)|suivante?|passe|ok|voila|merci|je n'ai rien|je n'ai pas)\b/.test(plain(said));
/** Une opération du même montant et de la même sorte est déjà notée ce jour. */
export const alreadyNoted = (i: DayItem, txs: Tx[], day: string) => txs.some((t) => t.date === day && t.kind === i.kind && t.amount === i.amount && (t.categoryId === i.categoryId || norm(t.label) === norm(i.label)));
