/** Petits calculs demandés à voix haute : un pourcentage, un partage, une multiplication, ce qu'on aura en mettant de côté. Rien n'est noté. */
import type { Answer } from './assistant';
import { fmt, toMinor } from './money';
import { plain } from './spoken';

const num = (x: string) => { const m = /^(\d[\d ]*(?:[.,]\d+)?)(?: (mille|millions?))?/.exec(x.trim()); return m ? Number(m[1].replace(/ /g, '').replace(',', '.')) * (m[2] === 'mille' ? 1e3 : m[2] ? 1e6 : 1) : NaN; };
const N = '(\\d[\\d ]*(?:[.,]\\d+)?(?: (?:mille|millions?))?)(?: ?(?:francs?(?: cfa)?|fcfa|cfa|f))?';
const DAYS: Record<string, number> = { jour: 1, semaine: 7, mois: 30, an: 365, annee: 365 };

export function askCalc(said: string, main: string): Answer | null {
  const t = plain(said).replace(/^(?:(?:pito|s'il te plait|dis moi|calcule[rz]?|fais le calcul|ca fait combien|combien (?:font|fait|ca fait)|c'est combien|partage[rz]? moi) )+/, '');
  const M = (v: number) => fmt(toMinor(v, main), main);
  const say = (x: string): Answer => ({ text: [x], level: 'info' });
  let m: RegExpExecArray | null;
  if ((m = new RegExp(`^(\\d+(?:[.,]\\d+)?) ?(?:%|pour ?cents?|pour 100) (?:de|sur|du) (?:les )?${N}(?: ca fait combien| c'est combien)?$`).exec(t))) return say(`${m[1]} % de ${M(num(m[2]))}, ça fait **${M(num(m[2]) * num(m[1]) / 100)}**.`);
  if ((m = new RegExp(`^(?:partage[rz]?|divise[rz]?|repartis|repartir)?(?: ?(?:les?|la somme de) )? ?${N} (?:entre|par|divise par|en|pour) (\\d{1,4})(?: (?:personnes?|membres?|parts?|femmes|hommes|enfants?))?(?: (?:ca fait |c'est )?combien.*)?$`).exec(t)) && num(m[2]) > 0 && /partage|divis|repart|entre/.test(plain(said))) {
    const each = Math.floor(num(m[1]) / num(m[2])), left = Math.round(num(m[1]) - each * num(m[2]));
    return say(`${M(num(m[1]))} entre ${num(m[2])}, ça fait **${M(each)}** chacun${left ? `, et il reste ${M(left)}` : ''}.`);
  }
  if ((m = new RegExp(`^(\\d[\\d ]*) (?:fois|x|multiplie par) ${N}(?: ca fait combien)?$`).exec(t))) return say(`${num(m[1])} fois ${M(num(m[2]))}, ça fait **${M(num(m[1]) * num(m[2]))}**.`);
  if ((m = new RegExp(`^${N} (plus|moins) ${N}(?: ca fait combien)?$`).exec(t))) return say(`Ça fait **${M(m[2] === 'plus' ? num(m[1]) + num(m[3]) : num(m[1]) - num(m[3]))}**.`);
  // « si je mets 1 000 par jour, j'aurai combien dans un an ? »
  if ((m = new RegExp(`\\bsi (?:je|on) (?:mets|met|garde|epargne|economise|depose|verse|cotise)s? ${N}(?: de cote)? (?:par|chaque|tous les|toutes les) (jour|semaine|mois)s?\\b(.*)$`).exec(t)) && /\b(?:combien|aurai|aura|donne|fait)\b/.test(t)) {
    const d = /\b(?:en|dans|pendant|apres|au bout (?:de|d')) ?(\d+|une?) (jour|semaine|mois|an|annee)s?\b/.exec(m[3]);
    const n = d ? (/^un/.test(d[1]) ? 1 : Number(d[1])) : 1, unit = d?.[2] ?? 'an';
    const times = unit === m[2] ? n : m[2] === 'mois' ? (/^an/.test(unit) ? n * 12 : Math.floor((n * DAYS[unit]) / 30)) : m[2] === 'semaine' && /^an/.test(unit) ? n * 52 : Math.floor((n * DAYS[unit]) / DAYS[m[2]]);
    return say(`En mettant ${M(num(m[1]))} par ${m[2]}, tu auras **${M(num(m[1]) * times)}** en ${n} ${unit === 'annee' ? 'an' : unit}${n > 1 && unit !== 'mois' ? 's' : ''}. Dis « crée un objectif » si tu veux que je suive ça.`);
  }
  return null;
}
