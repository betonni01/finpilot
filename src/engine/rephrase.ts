/**
 * Plusieurs façons de dire la même chose, ramenées à une seule avant de chercher l'action ou la réponse.
 * Règle d'argent : « 5 000 sur 10 000 », « 4 000 au lieu de 6 000 », « 3 500, pas 5 300 » : c'est le premier montant qui compte.
 */
import { extractAmount } from './voice';
import { plain } from './spoken';

const SUM = "(?:\\d[\\d .\\u00a0\\u202f]*\\d|\\d+)(?: ?(?:mille|millions?))?(?: ?(?:francs?(?: cfa)?|fcfa|cfa|f)\\b)?";
const big = (x: string, main: string) => { const a = extractAmount(plain(x), main); return !!a && a.value >= 100; };
const PAST = /^\s*(?:pito[ ,]+)?(?:(?:note[rz]? (?:que |qu['’])?)?(?:j['’]ai|je viens d|on a|nous avons)|[\p{L}'’.-]+(?: [\p{L}'’.-]+){0,3} (?:a|ont|m['’]a|nous a|vient de)\b)/iu;

export function rephrase(said: string, main: string): string {
  let s = said;
  // « fait un dépôt de 20 000 » = « déposé 20 000 »
  s = s.replace(/\bfait (?:(?:un|une|le|la|mon|ma) )?(?:petite? |gros(?:se)? )?(d[ée]p[ôo]t|retrait|transfert|envoi|versement|achat|paiement|virement)\b(?: de| d['’])?/gi, (_x, w: string) =>
    ({ dep: 'déposé', ret: 'retiré', tra: 'transféré', env: 'envoyé', ver: 'versé', ach: 'acheté', pai: 'payé', vir: 'viré' } as Record<string, string>)[plain(w).slice(0, 3)] ?? w);
  s = s.replace(/\bje dois encore (?=\d)/gi, 'je dois ').replace(/^(\s*(?:pito[ ,]+)?)(?:note|marque|enregistre)[rz]? que (?:le |la |l['’])(\S+) (?:est|a été) (?:bien )?(?:pay|r[ée]gl)[ée]+e?(?=\s|[.,!]|$)/i, "$1j'ai payé le $2");
  s = s.replace(/^(\s*(?:pito[ ,]+)?j['’]ai) encore (?=\p{L})/iu, '$1 ').replace(/^(\s*(?:pito[ ,]+)?)on passe (?=la |le |les |l['’])/i, '$1passe ');
  const val = (x: string) => extractAmount(plain(x), main)?.value ?? 0;
  // « la moitié de 10 000 », « trois fois 2 000 » : le compte est fait
  s = s.replace(new RegExp(`(?:la )?(moiti[ée]|tiers|quart) (?:de |des |d['’])(${SUM})`, 'gi'), (all, w: string, x: string) => (big(x, main) ? String(Math.round(val(x) / ({ m: 2, t: 3, q: 4 }[w[0].toLowerCase()] ?? 1))) : all)).replace(/\b(?:le|un) (?=\d+(?: |$))/gi, (x, i: number) => (/moiti|tiers|quart/i.test(said) && i > 0 ? '' : x));
  const digits = plain(s);
  const times = new RegExp(`\\b(\\d{1,2}) fois (${SUM})`).exec(digits);
  if (times && big(times[2], main) && Number(times[1]) > 1) s = digits.replace(times[0], String(Number(times[1]) * val(times[2])));
  // « 4 000 par jour pendant 3 jours »
  const span = new RegExp(`(${SUM}) (?:par|chaque) (jour|semaine|mois) pendant (\\d{1,3}) (jour|semaine|mois)s?\\b`).exec(plain(s));
  if (span && span[2] === span[4] && big(span[1], main) && PAST.test(s)) s = plain(s).replace(span[0], String(val(span[1]) * Number(span[3])));
  // « sur les 50 000 j'ai dépensé 18 000 »
  s = s.replace(new RegExp(`^\\s*sur (?:les |mes |un total de )?(${SUM})[ ,]*(?=j['’]ai|on a)`, 'i'), '');
  // « jeudi dernier Koffi m'a remboursé 6 000 » : le jour passe à la fin, il ne fait pas partie du nom
  s = s.replace(/^\s*((?:(?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)(?: (?:dernier|passé|matin|soir))?|avant[- ]hier|hier(?: (?:matin|soir))?|aujourd['’]hui|ce (?:matin|soir)|le \d{1,2} \p{L}+))[ ,]+(?=[\p{L}'’ -]{2,40}? (?:a|ont|m['’]a|nous a) )(?!j['’]|je |on |nous )(.+)$/iu, '$2 $1');
  if (PAST.test(s)) {
    const cut = (re: RegExp) => { s = s.replace(re, (all, a: string, b: string) => (big(a, main) && big(b, main) ? a : all)); };
    cut(new RegExp(`(${SUM}) sur (?:les |un total de |une dette de |ses |mes )?(${SUM})(?! ?(?:mois|jours?|ans?|semaines?|%|pour ?cent))`, 'gi'));
    cut(new RegExp(`(${SUM})[ ,]* au lieu (?:de |d['’]|des )(${SUM})`, 'gi'));
    cut(new RegExp(`(${SUM})[ ,]* (?:et )?(?:non )?pas (${SUM})`, 'gi'));
  }
  return s;
}
/** Seulement pour les questions. */
export function rephraseAsk(said: string): string {
  let s = said.replace(/\bqu['’](?=\p{L})/giu, 'que ');
  const t = plain(s);
  if (/\b(?:total|montant|somme|combien)\b.*\bsorties\b|\bsorties (?:d'argent|du mois|de ce mois|d[eu] |ce mois)|\bentrees?\b.*\bsorties?\b/.test(t) && !/\b(?:budget|loisirs?|amis)\b/.test(t)) s = s.replace(/\bsorties\b/gi, 'dépenses').replace(/\bentr[ée]es\b(?! d['’]argent)/gi, 'revenus');
  s = s.replace(/\bj['’]ai (d[ée]pens[ée]|re[çc]u|gagn[ée]|vendu|pay[ée]) combien\b/i, "combien j'ai $1");
  if (/^(?:qui|quelles? personnes?)\b/.test(t) && (/\bdoi(?:t|vent) (?:encore )?me (?:payer|rembourser|rendre|donner)\b/.test(t) || /\bne? ?m'(?:a|ont) (?:pas |toujours |encore |jamais )+(?:paye|rembourse|rendu)/.test(t))) return 'qui me doit de l\'argent ?';
  if (/^que est ce que j'ai (?:fait|note|achete|paye)\b/.test(t)) return s.replace(/^.*?j['’]ai \S+/i, 'mes dépenses de');
  if (/\bcombien (?:mettre|garder|epargner|economiser|il faut (?:mettre|garder)|je dois (?:mettre|garder))\b.*\bpar (?:mois|semaine|jour)\b/.test(t)) return s.replace(/combien (?:mettre|garder|[ée]pargner|[ée]conomiser|il faut (?:mettre|garder)|je dois (?:mettre|garder))/i, 'combien je dois épargner');
  if (/\ba court (?:d'argent|d'argent|de sous)\b|\b(?:plus|finir) (?:d'|mon )argent\b.*\bquand\b|\bquand\b.*\b(?:plus d'argent|a sec|fini mon argent)\b/.test(t)) return 'quand est-ce que je vais manquer d\'argent ?';
  return s;
}
