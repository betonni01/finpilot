/**
 * Petits morceaux d'une phrase dite : une date (« vendredi », « dans deux semaines », « fin janvier »), une fréquence,
 * un montant, un numéro, et ce qui reste une fois tout ça retiré (un nom, un objet).
 */
import { addDays, addMonths, daysInMonth, endOfMonth, parts, startOfMonth, weekday, type DStr } from './date';
import { digitize, extractAmount, fixLocalWords, MONTHS_N, nice } from './voice';
import { toMinor } from './money';
import type { Freq } from './types';

const M = MONTHS_N.join('|');
const DAYS = ['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi', 'dimanche'];
const BEFORE = "(?:(?:pour|avant|d'ici(?: a)?|au plus tard|a partir|a compter|vers|jusqu'au|jusqu'a|des|depuis|on est|c'est)\\s+)?";
const pad = (n: number) => String(n).padStart(2, '0');

/** Phrase sans accents ni ponctuation, nombres en chiffres : « Crée-moi une dette ! » → « cree moi une dette ». */
export function plain(said: string): string {
  return digitize(fixLocalWords(said).replace(/(\p{L})-(?=\p{L})/gu, '$1 ')).replace(/[«»"!?;:]/g, ' ').replace(/[.,](?!\d)/g, ' ').replace(/\s+/g, ' ').trim();
}

const mk = (y: number, m: number, d: number): DStr => `${y}-${pad(m)}-${pad(Math.max(1, Math.min(d, daysInMonth(y, m))))}`;

/** Première date dite dans la phrase. past : on parle d'une chose déjà faite (« lundi » = lundi dernier). */
export function findDate(t: string, ref: DStr, past = false): { date: DStr; text: string } | null {
  const p = parts(ref);
  const hit = (re: string, f: (m: RegExpMatchArray) => DStr | null) => {
    const m = t.match(new RegExp(`${BEFORE}${re}`));
    const date = m ? f(m) : null;
    return m && date ? { date, text: m[0] } : null;
  };
  const num = (x: string) => (/^une?$/.test(x) ? 1 : Number(x));
  /** Jour et mois sans année : le prochain, ou le dernier pour une chose passée. */
  const near = (m: number, d: number): DStr => {
    const same = mk(p.y, m, d);
    return past ? (same > ref ? mk(p.y - 1, m, d) : same) : same < ref ? mk(p.y + 1, m, d) : same;
  };
  const idx = (name: string) => MONTHS_N.indexOf(name) + 1;
  return hit('\\bapres demain\\b', () => addDays(ref, 2))
    ?? hit('\\bdemain\\b', () => addDays(ref, 1))
    ?? hit('\\bavant hier\\b', () => addDays(ref, -2))
    ?? hit('\\bhier\\b', () => addDays(ref, -1))
    ?? hit("\\b(?:aujourd'hui|maintenant|tout de suite|ce jour|ce matin|ce soir)\\b", () => ref)
    ?? hit('\\bil y a (\\d+|une?) (jour|semaine|mois)s?\\b', (m) => (m[2] === 'mois' ? addMonths(ref, -num(m[1])) : addDays(ref, -num(m[1]) * (m[2] === 'semaine' ? 7 : 1))))
    ?? hit("\\b(?:dans|d'ici|sous) (\\d+|une?) (jour|semaine|mois|an|annee)s?\\b", (m) => (m[2] === 'jour' ? addDays(ref, num(m[1])) : m[2] === 'semaine' ? addDays(ref, 7 * num(m[1])) : addMonths(ref, num(m[1]) * (m[2] === 'mois' ? 1 : 12))))
    ?? hit(`(?:le )?\\b(\\d{1,2})(?:er)? (${M})(?: (20\\d\\d))?\\b`, (m) => (m[3] ? mk(Number(m[3]), idx(m[2]), Number(m[1])) : near(idx(m[2]), Number(m[1]))))
    ?? hit('(?:le )?\\b(\\d{1,2})/(\\d{1,2})(?:/(20\\d\\d))?\\b', (m) => (Number(m[2]) > 12 || !Number(m[2]) ? null : m[3] ? mk(Number(m[3]), Number(m[2]), Number(m[1])) : near(Number(m[2]), Number(m[1]))))
    ?? hit(`(?:(?:a |de )?la )?\\bfin (?:du |de )?mois prochain\\b`, () => endOfMonth(addMonths(startOfMonth(ref), 1)))
    ?? hit(`(?:(?:a |de )?la )?\\bfin (?:du |de ce |de )?mois\\b`, () => endOfMonth(ref))
    ?? hit(`(?:(?:a |de )?la )?\\b(fin|debut|mi) (?:du mois (?:de |d')|de |d')?(${M})(?: (20\\d\\d))?\\b`, (m) => { const d = m[1] === 'fin' ? 31 : m[1] === 'mi' ? 15 : 1; return m[3] ? mk(Number(m[3]), idx(m[2]), d) : near(idx(m[2]), d); })
    ?? hit('(?:(?:a |de )?la )?\\bfin (?:de )?(?:la |cette )?semaine\\b', () => addDays(ref, 6 - weekday(ref)))
    ?? hit('(?:le )?\\b(\\d{1,2})(?:er)? du mois prochain\\b', (m) => { const n = parts(addMonths(startOfMonth(ref), 1)); return mk(n.y, n.m, Number(m[1])); })
    ?? hit(`(?:le |ce )?\\b(${DAYS.join('|')})(?: (prochain|dernier|passe))?\\b`, (m) => {
      const gap = DAYS.indexOf(m[1]) - weekday(ref);
      return past || (m[2] && m[2] !== 'prochain') ? addDays(ref, gap > 0 || (gap === 0 && !!m[2]) ? gap - 7 : gap) : addDays(ref, gap <= 0 ? gap + 7 : gap);
    })
    ?? hit('(?:la )?\\bsemaine prochaine\\b', () => addDays(ref, 7))
    ?? hit('(?:le )?\\bmois prochain\\b', () => addMonths(ref, 1))
    ?? hit("(?:l'|l )?\\bannee prochaine\\b", () => addMonths(ref, 12))
    ?? hit('\\ble (\\d{1,2})(?:er)?\\b(?!\\s*(?:mille|f\\b|francs?|fcfa|cfa|euros?|€|%))(?: (?:de ce mois|du mois|courant|de chaque mois|chaque mois))?', (m) => {
      const d = Number(m[1]);
      if (d < 1 || d > 31) return null;
      const here = mk(p.y, p.m, d);
      if (past) return here > ref ? (() => { const b = parts(addMonths(startOfMonth(ref), -1)); return mk(b.y, b.m, d); })() : here;
      if (here >= ref) return here;
      const n = parts(addMonths(startOfMonth(ref), 1));
      return mk(n.y, n.m, d);
    })
    ?? (() => {
      const m = t.match(new RegExp(`\\b(?:pour|avant|d'ici|en|jusqu'en|au mois d(?:e |'))\\s*(${M})(?: (20\\d\\d))?\\b`)) ?? t.match(new RegExp(`^(?:le mois d(?:e |'))?(${M})(?: (20\\d\\d))?$`));
      if (!m) return null;
      const y = m[2] ? Number(m[2]) : past ? (idx(m[1]) > p.m ? p.y - 1 : p.y) : idx(m[1]) < p.m ? p.y + 1 : p.y;
      return { date: mk(y, idx(m[1]), past ? 1 : 31), text: m[0] };
    })();
}

const FREQS: [RegExp, Freq][] = [
  [/\b(?:une seule fois|une fois|1 fois|1 seule fois|ponctuel(?:le)?|pas de repetition)\b/, 'once'],
  [/\b(?:chaque|par|tous les) jours?\b|\bjournalier(?:e)?\b|\bquotidien(?:ne)?\b/, 'daily'],
  [/\b(?:chaque|par|toutes les|a la|la) semaines?\b|\bhebdomadaire\b|\btous les (?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)s?\b/, 'weekly'],
  [/\b(?:chaque|par|tous les) mois\b|\bmensuel(?:le)?\b|\bau mois\b|\bde chaque mois\b/, 'monthly'],
  [/\b(?:chaque|par|tous les) trimestres?\b|\btrimestriel(?:le)?\b|\btous les (?:3|trois) mois\b/, 'quarterly'],
  [/\b(?:chaque|par) an(?:nee)?\b|\btous les ans\b|\bannuel(?:le)?\b/, 'yearly'],
];
export function findFreq(t: string): { freq: Freq; text: string } | null {
  for (const [re, freq] of [FREQS[4], ...FREQS]) { const m = t.match(re); if (m) return { freq, text: m[0] }; }
  return null;
}

/** Numéro de téléphone dicté : 8 chiffres ou plus à la suite. */
export function findPhone(t: string): string | null {
  const m = t.match(/(?:\+|\b)\d(?:[ .]?\d){7,14}\b/);
  return m ? m[0].replace(/[ .]/g, '') : null;
}

export interface Bits { t: string; amount?: number; currency?: string; date?: DStr; freq?: Freq; rest: string }
const TAIL = /\s*\b(?:s'il te plait|s'il vous plait|stp|svp|merci|voila|c'est tout|c'est bon)\b\s*/g;

/** Démonte une phrase. rest = les mots qui restent (sans accents). */
export function bits(said: string, ref: DStr, main: string, past = false): Bits {
  const t = plain(said);
  let r = t;
  const freq = findFreq(r);
  // « le 5 de chaque mois » : la date et la fréquence.
  const date = findDate(r, ref, past);
  if (date) r = r.replace(date.text, ' ');
  if (freq) r = r.replace(freq.text, ' ');
  // Un numéro béninois (01 97 …) n'est pas un montant.
  r = r.replace(/\b0\d(?: ?\d\d){4}\b/g, ' ');
  const a = extractAmount(r, main);
  if (a) r = r.replace(/\d[\d.,]*(?: \d{3})*\s*(?:francs?(?: cfa)?|f cfa|fcfa|cfa|f\b|euros?|€|balles|dollars?|\$)?(?: et \d{1,2}\b)?/g, ' ');
  r = r.replace(/\b(?:a la date|la date|la somme|une somme|le montant|un montant|d'un montant|au prix)(?: (?:de|du)(?= |$)| d')?/g, ' ').replace(/\b(?:que|et) (?:je|il|elle) (?:dois?t? |vais |va )?(?:le |la |lui |me )?(?:rembourser?a?|rendr[ea]i?|payera?i?)\b/g, ' ');
  return { t, amount: a ? toMinor(a.value, a.currency) : undefined, currency: a?.currency, date: date?.date, freq: freq?.freq, rest: r.replace(TAIL, ' ').replace(/\s+/g, ' ').trim() };
}

const FILL = /^(?:euh|heu|bon|ben|alors|donc|oui|ouais|et|c'est|c'etait|ce sera|ca sera|ca s'appelle|il s'appelle|elle s'appelle|je l'appelle|on l'appelle|appelle le|appelle la|s'appelle|appelee?|nommee?|intitulee?|(?:le |son )?nom(?: est| c'est)?|pour|a|au|aux|avec|chez|envers|de|du|des|d'|le|la|les|un|une|je dois(?: de l'argent)?|je lui dois|l'argent)(?=\s|$)\s*/;
const POSS = /^(?:mon|ma|mes)\s+/;
/** Garde le nom ou l'objet d'une réponse : « c'est pour le loyer » → « Loyer ». */
export function cleanText(rest: string, said: string): string | undefined {
  let r = rest.replace(/^(?:l|d)'/, '');
  for (let i = 0; i < 6; i++) { const n = r.replace(FILL, '').replace(POSS, '').replace(/^(?:l|d)'(?=\w)/, ''); if (n === r) break; r = n; }
  r = r.replace(/\s+(?:a|de|du|pour|et|avec|avant|le|la|en|par|sur)$/, '').trim();
  return r.length > 1 ? nice(fixLocalWords(said).replace(/-/g, ' '), r) : undefined;
}
/** Une personne : « à mon ami Koffi » → « Koffi », « à ma sœur » → « Ma sœur ». */
export function cleanPerson(rest: string, said: string): string | undefined {
  let r = rest;
  for (let i = 0; i < 6; i++) { const n = r.replace(FILL, ''); if (n === r) break; r = n; }
  r = r.replace(/^(?:mon|ma|mes) (?:grande? |petite? )?(?:amie?|copain|copine|frere|soeur|cousine?|voisine?|collegue|tonton|tata|oncle|tante|patron|patronne) (?=\p{L}{2,})(?!qui|que|de |du |a )/u, '')
    .replace(/\s+(?:a|de|du|pour|et|avec|avant|le|la|en|par|sur|me|qui|que)$/, '').trim();
  if (r.length < 2 || !/\p{L}{2}/u.test(r)) return undefined;
  const o = nice(said.replace(/-/g, ' '), r);
  return o.split(' ').length <= 3 && !/^(?:Mon|Ma|Mes) /.test(o) ? o.replace(/(^|\s)(\p{L})/gu, (_, a, b) => a + b.toUpperCase()) : o;
}
/** Des noms à la suite : « Awa, Koffi et Rodrigue » ; « on est 10 » → Membre 2 … Membre 10. */
export function cleanNames(said: string): string[] | undefined {
  const t = plain(said);
  const n = t.match(/^(?:nous |on |il y a |y a )*(?:sommes |est |sera |serons )?(?:a )?(\d{1,3})(?: (?:personnes?|membres?|participants?|gens))?(?: (?:avec|en comptant|y compris) moi)?$/);
  if (n && Number(n[1]) >= 2) return Array.from({ length: Math.min(200, Number(n[1])) - 1 }, (_, i) => `Membre ${i + 2}`);
  const s = said.replace(/^\s*(?:il y a|y a|avec|ce sont|c'est|les membres(?: sont)?)\s+/i, '').replace(/[.!?]+$/g, '');
  let list = s.split(/\s*(?:,|;|\n|\bet\b|\bpuis\b|\bensuite\b|\bavec\b)\s*/i).filter(Boolean);
  if (list.length === 1 && /^(?:\p{Lu}[\p{L}'-]+\s+){1,}\p{Lu}[\p{L}'-]+$/u.test(list[0])) list = list[0].split(/\s+/);
  const out = list.map((x) => cleanPerson(plain(x), x)).filter((x): x is string => !!x && !/^moi$/i.test(x));
  return out.length ? [...new Set(out)] : undefined;
}
/** « de » devant un nom : « d'Awa », « de Koffi ». */
export const deName = (s: string) => (/^[aeiouyhéèêâîôû]/i.test(s) ? `d'${s}` : `de ${s}`);
/** Objet avec son nombre : « deux casiers de bière » → « 2 casiers de bière ». rest : mots sans accents, chiffres compris. */
export function countedText(rest: string, said: string): string | undefined {
  const n = rest.match(/^(\d+) (.+)$/);
  const o = cleanText(n ? n[2] : rest, said);
  return n && o ? `${n[1]} ${o.charAt(0).toLowerCase()}${o.slice(1)}` : o;
}
