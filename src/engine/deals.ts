/**
 * L'argent entre personnes, tel qu'on le dit au marché ou à la réunion : « Koffi a rendu 5 000 », « Awa a pris deux savons à crédit »,
 * « la caisse a payé 7 500 pour les chaises ». Règle d'or : un nom inconnu, un sens ou un prix douteux → une question, jamais un choix à la place de la personne.
 */
import { begin, type Data, type FlowEnv, type FlowState } from './flow';
import { bits, cleanPerson, cleanText, deName, findDate } from './spoken';
import { extractAmount, guessAccountStrict, nice, norm, otherShare } from './voice';
import { fmt } from './money';
import type { Heard } from './flowsMore';
import type { Debt } from './types';

const live = (e: FlowEnv) => e.s.debts.filter((d) => !d.archived);
const UNIT = '(?:kilos?|kg|litres?|sacs?|sachets?|bouteilles?|cartons?|paquets?|bols?|boites?|bidons?|pieces?|metres?|tas|bassines?|barres?|paires?|douzaines?|plats?|morceaux?|casiers?|tonnes?|voyages?)';
const NOT_THING = /^(?:mille|cent|cents|million|millions|francs?|fcfa|cfa|f|euros?|jours?|semaines?|mois|ans?|heures?|h|fois|pour|personnes?|membres?|janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre)\b/;
export interface Priced { qty: number; price: number; each?: boolean; what: string }
/** « 3 sacs de riz à 20 000 chacun » : combien, quoi, quel prix, et si le prix est par pièce (undefined : pas sûr). */
export function priced(t: string, e: FlowEnv): Priced | null {
  const m = new RegExp(`(?:^|[^\\d.,])(\\d{1,3}) ((?:${UNIT} (?:de |d')?)?[\\p{L}][\\p{L}' -]{1,30}?)(?: (a|de|pour|au prix de|c'est|ca fait))? (\\d[\\d ]*(?:mille|million)?(?: ?(?:francs?(?: cfa)?|fcfa|cfa|f)\\b)?)(.*)$`, 'u').exec(t);
  // « un sac de riz de 25 kilos » : le poids du sac, pas 25 articles
  if (m && /\b(?:sacs?|bidons?|bouteilles?|cartons?|boites?|paquets?|sachets?|bouteille) .*\bde $/.test(t.slice(0, m.index + m[0].indexOf(m[1])))) return null;
  if (!m || Number(m[1]) < 2 || NOT_THING.test(m[2])) return null;
  const a = extractAmount(m[4], e.main);
  const price = a && bits(m[4], e.ref, e.main).amount;
  if (!price || a.value < 5) return null;
  const tail = m[5];
  const each = /^\s*(?:chacune?s?|l'une?|la piece|piece|l'unite|unite|chaque|(?:par|le|la|les?) (?:kilo|caisse|cageot|panier|sac|piece|unite|litre|metre|bouteille|sachet|bol|carton|paquet|tas|bassine|barre|paire|casier|bidon|boite))\b/.test(tail) ? true
    : /^\s*(?:en tout|au total|le tout|les \d+|total|tout)\b/.test(tail) || m[3] === 'pour' || m[3] === 'ca fait' || !m[3] ? false
      : m[3] === 'de' ? true : undefined;
  return { qty: Number(m[1]), price, each, what: `${m[1]} ${m[2].replace(/ (?:a|en|dans|sur)$/, '').trim()}` };
}

/** Deux sens possibles : Pito demande lequel, avec les deux propositions. */
export const choose = (e: FlowEnv, ask: string, alts: { label: string; words?: string[]; st: FlowState }[]): FlowState => begin('choose', { ask, alts }, e);

/** La personne n'est pas (ou pas dans ce sens) dans les dettes : on le dit, on ne prend personne d'autre. */
export function noDebt(name: string, dir: 'dette' | 'creance', e: FlowEnv, amount?: number, currency?: string): FlowState {
  const all = live(e);
  const other = all.find((d) => norm(d.person) === norm(name) && d.direction !== dir);
  const same = all.filter((d) => d.direction === dir && e.L.debtRemaining(d) > 0);
  const sum = amount ? `${fmt(amount, currency ?? e.main)} ` : '';
  const rest = other
    ? ` C'est l'inverse : ${dir === 'dette' ? `${other.person} te doit ${fmt(e.L.debtRemaining(other), other.currency)}` : `tu lui dois ${fmt(e.L.debtRemaining(other), other.currency)}`}.`
    : same.length ? ` Il y a : ${same.slice(0, 6).map((d) => d.person).join(', ')}.` : '';
  const how = dir === 'dette' ? `dis « j'ai payé ${sum}à ${name} » si c'est une simple dépense` : `dis « j'ai reçu ${sum}de ${name} » si c'est de l'argent reçu`;
  return begin('debtPay', { dir, unknown: `Je ne trouve pas ${name} parmi ${dir === 'dette' ? 'les personnes à qui tu dois' : 'les personnes qui te doivent'}.${rest} Je n'ai rien noté : ${how}.` }, e);
}
const PEOPLE = /^(?:je|j'|on|nous|tu|il|elle|ils|elles|ca|c'est|cela|qui|quel|quelle|combien|le total|mon salaire|mon loyer|ma part|tout le monde|tous|chacun|l'argent|le prix|la facture|le courant|la derniere|le dernier)\b/;
const GAVE = '(?:payer?|verser?|donner?|regler?|remis|remettre|envoyer?|avancer?|cotiser?|solder?|deposer?|transferer?)';
const BACK = '(?:rembourser?|rendu|rendre|rends?|restituer?)';

/** « Untel a … » et « j'ai … à Untel » : null si la phrase ne parle pas d'une personne. */
export function detectDeal({ t, full, said, e, go, acc }: Heard): FlowState | null {
  const s = full.replace(/^(?:pito |note[rz]? (?:que |qu')?|enregistre[rz]? (?:que |qu')?|marque[rz]? (?:que |qu')?|ecris (?:que |qu')?)+/, '');
  const b = bits(s, e.ref, e.main, true);
  // « 3 tours », « 2 mises » : un nombre de parts, pas 3 francs
  const count = /\b\d{1,2} (?:tours?|mises?|parts?|mois|semaines?)\b/.test(s) && !/\d{3}|\bmille\b/.test(s);
  const amount = count ? undefined : b.amount, currency = b.currency;
  const money: Data = amount ? { amount, currency } : {};
  const when = b.date && b.date <= e.ref ? b.date : e.ref;
  const debts = live(e);
  const cotis = e.s.cotisations.filter((c) => !c.archived);
  const debtOf = (n: string, dir?: Debt['direction']) => debts.find((d) => norm(d.person) === norm(n) && (!dir || d.direction === dir)) ?? debts.find((d) => (!dir || d.direction === dir) && norm(n).length > 2 && ` ${norm(d.person)} `.includes(` ${norm(n)} `));
  const strictAcc = guessAccountStrict(s, e.s.accounts);
  const known = strictAcc ?? acc();
  const name = (raw: string) => cleanPerson(raw.replace(/^(?:que|aussi|encore|alors|donc) /, ''), said) ?? nice(said, raw);
  const repaid = (person: string, extra: Data = {}) => { const d = debtOf(person, 'creance'); return d ? go('debtPay', { dir: 'creance', debtId: d.id, ...money, ...(b.date ? { date: when } : {}), accountId: known, ...extra }, null) : noDebt(person, 'creance', e, amount, currency); };
  const income = (label: string, payee?: string): FlowState => begin('tx', { kind: 'income', ...money, label, payee, categoryId: 'commerce', accountId: known, date: when, ...qty() }, e);
  const qty = (): Data => { const p = priced(s, e); return p ? { qty: p.qty, price: p.price, currency: p.price ? currency : undefined, amount: undefined, ...(p.each === undefined ? {} : { each: p.each ? 'each' : 'total' }) } : {}; };
  const thing = () => { const p = priced(s, e); return p ? cleanText(p.what, said) : undefined; };
  let m: RegExpExecArray | null;

  // ---- la caisse commune
  const fund = /\b(?:caisse|fonds?|argent) (?:de |du |d')(?:la |l')?(?:tontine|association|cotisation|groupe|groupement|reunion|cooperative)\b|^(?:la |l')(?:tontine|association|cooperative)\b/;
  if (cotis.length && (fund.test(s) || (/^la caisse\b|\bavec la caisse\b/.test(s) && !e.s.shopLines?.length) || (/^(?:on a|nous avons)\b/.test(s) && /\b(?:la|notre) caisse\b/.test(s))) && amount && !/\b(?:ma part|sa part|notre part)\b|\bm'a\b/.test(s)
    // N'importe quel verbe : seul l'argent qu'on met dans la caisse n'est pas une dépense de la caisse.
    && !(/\b(?:mis|mets|mettre|verse[rz]?|depose[rz]?|ajoute[rz]?|remis|recu|entre|cotise[rz]?|rembourse[rz]?|rendu)\b/.test(s) && !/\b(?:avec|de) (?:la caisse|l'argent)\b/.test(s)) && !/\b(?:combien|reste|contient|il y a|manque|juste|ecart|trou|en trop|surplus)\b/.test(s)) {
    const one = cotis.find((c) => s.includes(norm(c.name))) ?? (cotis.length === 1 ? cotis[0] : undefined);
    const why = /\bpour (?:la |le |les |l'|des |du |une? )?(?!\d)([\p{L}' ]{3,40}?)(?= \d| avec| hier| aujourd'hui| de la caisse| de \d|$)/u.exec(s.replace(/\bpour \d[\d ]*(?:mille)?(?: ?francs?)?/, ' '))?.[1]
      ?? /\b(?:achete|paye|regle) (?:la |le |les |l'|des |du |de la |une? )?(?!\d)([\p{L}' ]{3,40}?)(?= (?:a|pour|de) ?\d| \d| avec|$)/u.exec(s)?.[1];
    return go('cotisExpense', { ...money, cotisId: one?.id, date: when, label: why ? cleanText(why, said) : undefined }, null);
  }

  // « on a remis 4 000 dans la caisse de la tontine » : la part de qui ?
  const into = /\b(?:mis|remis|verser?|deposer?|ajouter?)\b/.test(s) && /\bdans\b.*\b(?:caisse|tontine|association)\b/.test(s);
  if (cotis.length && amount && into && /^(?:on a|nous avons)\b/.test(s)) return choose(e, 'Cet argent, c\'est ta part, ou celle d\'un autre membre ?', [{ label: 'Ma part', words: ['ma part', 'moi', 'mienne'], st: go('cotisPay', { ...money, cotisId: cotis.length === 1 ? cotis[0].id : undefined, date: when }, null) }, { label: 'Un autre membre', words: ['autre', 'membre', 'lui', 'elle'], st: go('cotisMember', { ...money, cotisId: cotis.length === 1 ? cotis[0].id : undefined, date: when }, null) }]);
  // « j'ai mis 30 000 dans ma caisse » : la caisse du commerce ou celle de la tontine ? Le mot « caisse » seul ne le dit pas.
  if (amount && into && /^(?:j'ai|je viens de|je)\b/.test(s) && !/\b(?:tontine|association|cotisation|groupe|famille|maison)\b/.test(s)) {
    const till = begin('transfer', { ...money, fromId: strictAcc, toId: e.s.accounts.find((a) => !a.archived && a.type === 'especes')?.id, date: when, label: 'Mis dans la caisse' }, e);
    if (!cotis.length || /\bcaisse (?:du |de la |de mon |de ma )(?:commerce|boutique|magasin|restaurant|atelier)\b/.test(s)) return till;
    return choose(e, 'De quelle caisse parles-tu : celle de ton commerce, ou celle de la tontine ?', [{ label: 'Mon commerce', words: ['commerce', 'boutique', 'ma caisse', 'mienne', 'especes'], st: till }, { label: 'La tontine', words: ['tontine', 'association', 'part'], st: go('cotisPay', { ...money, cotisId: cotis.length === 1 ? cotis[0].id : undefined, date: when }, null) }]);
  }

  // « j'ai soldé Rodrigue », « j'ai fini de payer Rodrigue »
  const done = !amount && /^(?:j'ai|on a) (?:deja |bien )?(?:solde|fini (?:de )?(?:payer|rembourser|regler)|tout (?:paye|rembourse|rendu|regle)(?: a)?) (?:a )?([\p{L}'-]+)$/u.exec(s);
  const all$ = done && debtOf(name(done[1]), 'dette');
  if (all$) return go('debtPay', { dir: 'dette', debtId: all$.id, amount: e.L.debtRemaining(all$), currency: all$.currency, date: when, accountId: known }, null);

  // ---- « efface ce que Koffi me doit, il a tout payé », « j'ai réglé la moitié de ce que je dois à Rodrigue »
  const owe = /\bce que (.+?) me (?:doit|devait)\b/.exec(s) ?? /\b(?:la )?dette d(?:e |')([\p{L}'-]+)/u.exec(s);
  if (owe && /^(?:efface|supprime|annule|enleve|solde|ferme)[rz]?\b/.test(s) && /\b(?:paye|rembourse|rendu|solde|fini)\b/.test(s.slice(owe.index)) && debtOf(name(owe[1]), 'creance')) { const d = debtOf(name(owe[1]), 'creance')!; return go('debtPay', { dir: 'creance', debtId: d.id, amount: e.L.debtRemaining(d), currency: d.currency, date: when, accountId: known }, null); }
  const part = /\b(la moitie|le tiers|le quart|tout|la totalite)\b.*\bce que (?:je (?:lui )?(?:dois|devais)(?: (?:a|au) (.+?))?|(.+?) me (?:doit|devait))(?= |$)/.exec(s);
  if (part && !amount) {
    const dir = part[3] ? 'creance' : 'dette', who = part[3] ?? part[2];
    const d = who ? debtOf(name(who), dir) : undefined;
    if (who && !d) return noDebt(name(who), dir, e);
    if (d) return go('debtPay', { dir, part: true, debtId: d.id, amount: Math.round(e.L.debtRemaining(d) / ({ 'la moitie': 2, 'le tiers': 3, 'le quart': 4 }[part[1]] ?? 1)), currency: d.currency, date: when, accountId: known }, null);
  }

  // Donner, remettre, envoyer à quelqu'un à qui je dois, avec « rembourser », « dette » ou « ce que je dois » n'importe où : la dette baisse.
  const given = amount && /\b(?:j'ai|on a|je viens d[e'])/.test(s) && new RegExp(`\\b(?:${GAVE}|${BACK}|rendu|fait|vire|glisse|depanne|compte)\\b`).test(s) && /\brembours|\bdettes?\b|\bce que je (?:lui )?(?:dois|devais)\b|\bje (?:lui |le )?(?:dois|devais)\b|\bemprunt/.test(s) && !/\bm'a\b/.test(s);
  const lender = given && debts.find((d) => d.direction === 'dette' && new RegExp(`\\ba (?:mon |ma )?${norm(d.person).replace(/[^\p{L}\d ]/gu, '.')}\\b|\\benvers ${norm(d.person).replace(/[^\p{L}\d ]/gu, '.')}\\b|\\bde ${norm(d.person).replace(/[^\p{L}\d ]/gu, '.')}\\b`, 'u').test(s));
  if (lender) return go('debtPay', { dir: 'dette', debtId: lender.id, ...money, date: when, accountId: known }, null);
  const back = given && /\ba ((?:(?:mon|ma) )?[\p{L}'-]+) pour (?:le |la |les |l')?rembours/u.exec(s);
  if (back) return noDebt(name(back[1]), 'dette', e, amount, currency);
  // « j'ai coiffé trois clientes, 9 000 en tout » : un travail fait pour des clients rapporte
  if (amount && /^(?:j'ai|on a|je viens de) (?:deja )?(?:coiffer?|tresser?|coudre|cousu|habiller?|reparer?|livrer?|transporter?|servir?|laver?|masser?|maquiller?|photographier?|conduire|conduit|depanner?)\b.*\b(?:clients?|clientes?)\b/.test(s)) return begin('tx', { kind: 'income', ...money, label: 'Travail pour des clients', categoryId: 'commerce', accountId: known, date: when }, e);
  // « j'ai fait réparer ma moto, 6 000 » : un service que j'ai payé
  const had = amount && /^(?:j'ai|on a|je viens de) (?:deja )?(?:fait|faire) ([\p{L}'-]+(?:er|re|ir)) ([\p{L}' -]+?)(?= (?:pour|a|de|en)? ?\d|,| chez| hier| aujourd|$)/u.exec(s);
  if (had && !/\bcredit\b/.test(s)) return go('tx', { kind: 'expense', ...money, label: cleanText(`${had[1]} ${had[2]}`, said), accountId: known, date: when }, null);
  // « j'ai lavé des habits pour 2 500 », « j'ai cousu trois robes, 27 000 en tout » : mon travail, ou un service payé ?
  const work = amount && /^(?:j'ai|on a|je viens de) (?:deja )?(?:lave|laver|cousu|coudre|repare|reparer|repasse|repasser|tresse|tresser|coiffe|coiffer|livre|livrer|soude|souder|peint|peindre|brode|broder) (?:(?:des|les|un|une|deux|trois|quatre|cinq|six|sept|huit|neuf|dix|\d{1,2}) )([\p{L}' -]+?)(?= (?:pour|a|de|en)? ?\d|,|$)/u.exec(s);
  const mine = amount && !work && /^(?:j'ai|on a|je viens de) (?:deja )?(?:repare|reparer) ((?:ma|mon|mes|notre|le|la|l') ?[\p{L}' -]+?)(?= (?:pour|a|de|en)? ?\d|,|$)/u.exec(s);
  if (mine) return go('tx', { kind: 'expense', ...money, label: cleanText(`réparation ${mine[1].replace(/^(?:ma|mon|mes|notre|le|la|l') ?/, '')}`, said), accountId: known, date: when }, null);
  if (work && !/\b(?:ma|mon|mes|chez)\b/.test(s)) {
    const label = cleanText(work[1], said);
    return choose(e, `Ces ${fmt(amount!, currency ?? e.main)}, tu les as gagnés ou tu les as payés ?`, [{ label: 'Gagnés', words: ['gagne', 'recu', 'encaisse', 'entree'], st: begin('tx', { kind: 'income', ...money, label, categoryId: 'commerce', accountId: known, date: when }, e) }, { label: 'Payés', words: ['paye', 'depense', 'sorti'], st: begin('tx', { kind: 'expense', ...money, label, accountId: known, date: when }, e) }]);
  }
  // « j'ai rendu les 10 000 de Rodrigue »
  const his = amount && /^(?:j'ai|on a|je viens de) (?:deja )?(?:rendu|rendre|rembourser?) (?:les|ses) \d[\d ]*(?:mille)?(?: ?(?:francs?|fcfa|f))? d(?:e |')([\p{L}'-]+)/u.exec(s);
  if (his) { const d = debtOf(name(his[1]), 'dette'); return d ? go('debtPay', { dir: 'dette', debtId: d.id, ...money, date: when, accountId: known }, null) : noDebt(name(his[1]), 'dette', e, amount, currency); }
  // « j'ai donné 3 000 que je devais à Rodrigue »
  const was = amount && /^(?:j'ai|on a|je viens de?) .*\bque je (?:lui )?(?:dois|devais) (?:a|au) ([\p{L}'-]+)/u.exec(s);
  if (was) { const d = debtOf(name(was[1]), 'dette'); return d ? go('debtPay', { dir: 'dette', debtId: d.id, ...money, date: when, accountId: known }, null) : noDebt(name(was[1]), 'dette', e, amount, currency); }

  // ---- « j'ai … à Untel »
  const to = "(?: (?:\\d[\\d .,]*(?:mille|million)?(?: ?(?:francs?(?: cfa)?|fcfa|cfa|f))?|tout|la totalite|le reste|l'argent|son argent|mon argent|sa part|encore|deja))*";
  if ((m = new RegExp(`^(?:j'ai|je viens de|on a|nous avons|je)? ?(?:deja |tout |enfin |bien |encore )*${BACK}${to} (?:a|au|aux|chez) ((?:(?!\\d|hier|aujourd|par|avec|sur|depuis|en|le \\d|ce )[\\p{L}'-]+ ?){1,4})`, 'u').exec(s)) && !/\bm'a\b/.test(s)) {
    const person = name(m[1].trim());
    const d = debtOf(person, 'dette');
    if (!d) return noDebt(person, 'dette', e, amount, currency);
    const all = /\b(?:tout|totalite|le reste)\b/.test(s) && !amount;
    return go('debtPay', { dir: 'dette', debtId: d.id, ...(all ? { amount: e.L.debtRemaining(d), currency: d.currency } : money), ...(b.date ? { date: when } : {}), accountId: known }, null);
  }
  // Vendre à crédit, acheter à crédit, avancer
  const credit = /\b(?:a|en|sur) credit\b|\b(?:dans|sur) (?:son|le) (?:compte|carnet|ardoise)\b|\b(?:il|elle|qui) (?:va |me |le )*(?:payer|paiera|payera|paye|paie)a? (?:demain|apres|plus tard|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|la semaine|le mois|a la fin|le \d)/.test(s);
  const due = () => findDate(s.replace(/\bhier\b|\baujourd'hui\b/g, ' '), e.ref)?.date;
  const loan = (direction: 'dette' | 'creance', person: string): FlowState => {
    const p = priced(s, e);
    const base: Data = { direction, person, ...money, date: when, label: p ? cleanText(p.what, said) : undefined, dueDate: due() && due()! > e.ref ? due() : undefined, accountId: undefined, noCash: true };
    if (!p || p.each === false || p.qty < 2) return begin('debt', { ...base, ...(p ? { amount: p.price } : {}) }, e);
    if (p.each) return begin('debt', { ...base, amount: p.price * p.qty }, e);
    return choose(e, `${fmt(p.price, currency ?? e.main)}, c'est pour les ${p.qty} en tout, ou chacun ?`, [{ label: 'En tout', words: ['tout', 'total', 'ensemble'], st: begin('debt', { ...base, amount: p.price }, e) }, { label: 'Chacun', words: ['chacune', 'piece', 'unite', "l'un", "l'une", 'chaque'], st: begin('debt', { ...base, amount: p.price * p.qty }, e) }]);
  };
  // « j'ai payé 5 000 à Rodrigue », à qui je dois de l'argent : remboursement, ou autre chose ?
  if (amount && (m = new RegExp(`^(?:j'ai|je viens de|on a) (?:deja )?(?:avancer?|depanner?)${to} (?:a |au )?((?:(?:mon|ma|le|la) )?[\\p{L}'-]+)`, 'u').exec(s)) && !/\b(?:tontine|caisse|salaire|loyer|facture)\b/.test(s)) return loan('creance', name(m[1]));
  if (amount && (m = new RegExp(`^(?:j'ai|je viens de|on a) (?:deja )?${GAVE}${to} (?:a )?([\\p{L}'-]+)(.*)$`, 'u').exec(s))) {
    const d = debtOf(m[1], 'dette');
    if (!d && /\b(?:ma dette|son credit|mon credit|ce que je (?:lui )?(?:devais|dois))\b/.test(m[2]) && !/^(?:la|le|les|l'|un|une|mon|ma|mes|tout|sur)$/.test(m[1])) return noDebt(name(m[1]), 'dette', e, amount, currency);
    const pay = d && go('debtPay', { dir: 'dette', debtId: d.id, ...money, date: when, accountId: known }, null);
    if (pay && /\b(?:dette|credit|du$)|je (?:lui )?(?:devais|dois)/.test(m[2])) return pay;
    if (pay && !/\bpour\b/.test(m[2])) return choose(e, `C'est pour rembourser ta dette envers ${d!.person}, ou une autre dépense ?`, [{ label: 'Rembourser ma dette', words: ['dette', 'rembourser', 'remboursement', 'oui'], st: pay }, { label: 'Autre dépense', words: ['autre', 'depense', 'non'], st: begin('tx', { kind: 'expense', ...money, label: `Donné à ${d!.person}`, payee: d!.person, accountId: known, date: when }, e) }]);
  }
  if (credit && /^(?:j'ai|on a|je viens de|je) ?(?:deja )?(?:vendu|vendre|donne|laisse|livre|avance|fait|servi)/.test(s)) {
    const p = /\b(?:a|pour) (?!credit\b|\d)([\p{L}'-]+)(?= |$)/u.exec(s.replace(/\ba credit\b/, ' '))?.[1];
    return loan('creance', p ? name(p) : (undefined as unknown as string));
  }
  // « mets 3 000 sur le compte de Clarisse, elle paiera demain »
  const slate = amount && /^(?:mets|mettre|note[rz]?|inscris|ajoute[rz]?|marque[rz]?|ecris) .*\b(?:sur|dans) (?:le |la |son )?(?:compte|carnet|ardoise|credit) (?:de |d')([\p{L}'-]+)/u.exec(s);
  if (slate && !guessAccountStrict(slate[1], e.s.accounts)) return loan('creance', name(slate[1]));
  // « je lui ai remis ses 5 000 », « j'ai remboursé le client » : l'argent sort
  if (amount && /\bje (?:lui|leur) ai (?:donc )?(?:remis|rendu|rembourse|redonne|donne)\b|^j'ai (?:rembourse|rendu l'argent)(?: a| au)? (?:un |une |le |la |l')?client/.test(s)) return begin('tx', { kind: 'expense', ...money, label: 'Remboursement à un client', accountId: known, date: when }, e);
  if (credit && /^(?:j'ai|on a|je viens de|je) ?(?:deja )?(?:achete|acheter|pris|prendre|prends)/.test(s)) {
    const p = /\b(?:chez|a|aupres de) (?!credit\b|\d)((?:(?:la|le|mon|ma) )?[\p{L}'-]+)(?= |$)/u.exec(s.replace(/\ba credit\b/, ' '))?.[1];
    return loan('dette', p ? name(p) : (undefined as unknown as string));
  }
  // « le gérant de MoMo m'a donné 50 000 en cash » : un retrait, ou de l'argent reçu ?
  if (amount && /\b(?:gerant|agent|cabine|point|marchand|vendeur) (?:de |du |d')?(?:momo|mtn|moov|celtiis|mobile money)\b.*\bm'a (?:donne|remis|sorti)\b/.test(s)) {
    const cash = e.s.accounts.find((a) => !a.archived && a.type === 'especes')?.id, mob = guessAccountStrict(s.replace(/\b(?:cash|especes|liquide)\b/g, ' '), e.s.accounts);
    return choose(e, 'C\'est un retrait de ton compte, ou de l\'argent qu\'on t\'a donné ?', [{ label: 'Un retrait', words: ['retrait', 'retire', 'mon compte'], st: begin('transfer', { ...money, fromId: mob, toId: cash, date: when, label: 'Retrait d\'espèces' }, e) }, { label: 'Argent reçu', words: ['recu', 'donne'], st: begin('tx', { kind: 'income', ...money, accountId: cash, date: when }, e) }]);
  }
  // « j'ai retiré 10 000 de la caisse du commerce pour ma famille » : l'argent sort pour de bon
  if (amount && /^(?:j'ai |je viens de )?(?:retirer?|pris|prendre|sorti|sortir)\b.*\bcaisse (?:du |de la |de mon |de ma )(?:commerce|boutique|magasin|restaurant|atelier)\b.*\bpour (?!\d)([\p{L}' ]+)$/u.test(s)) return begin('tx', { kind: 'expense', ...money, label: cleanText(/\bpour (?!\d)([\p{L}' ]+)$/u.exec(s)![1].replace(/^(?:ma|mon|mes|la|le|les) /, ''), said), accountId: e.s.accounts.find((a) => !a.archived && a.type === 'especes')?.id, date: when }, e);
  if (amount && /^(?:(?:retire|prends|sors|enleve)[rz]?|j'ai (?:retire|pris|sorti|enleve)) .*\b(?:de|dans) la caisse\b/.test(s)) return go('tx', { kind: 'expense', ...money, accountId: e.s.accounts.find((a) => !a.archived && a.type === 'especes')?.id ?? known, date: when, label: (() => { const w = /\bpour (?:la |le |les |l'|des |du |une? )?(?!\d)([\p{L}' ]{2,40}?)(?= \d| hier| aujourd'hui|$)/u.exec(s)?.[1]; return w ? cleanText(w, said) : undefined; })() }, null);
  if ((m = /^(?:j'ai |je viens d')(?:recupere|recu|encaisse)\b.*\b(?:de|chez|par|aupres de) ([\p{L}'-]+)\b(.*)$/u.exec(s)) && (/\b(?:dette|credit|devait|doit|remboursement|pret)\b/.test(s))) return repaid(name(m[1]));

  // ---- « Koffi va payer le 10 janvier finalement » : la date promise change, rien n'est payé
  const promise = /^([\p{L}'-]+(?: [\p{L}'-]+)?) (?:va|doit|promet de|veut|paiera|payera|rendra|remboursera|donnera)\b(.*)$/u.exec(s);
  if (promise && !amount) { const d = debtOf(name(promise[1]), 'creance'), on = findDate(promise[2], e.ref)?.date; if (d && on) return begin('debt', { edit: true, editId: d.id, person: d.person, direction: d.direction, amount: d.initialAmount, currency: d.currency, dueDate: on }, e); }

  // ---- « Untel … »
  if (PEOPLE.test(s)) return null;
  // « Awa n'a pas payé » : une question sur où elle en est, pas un versement
  if (/\b(?:n'a|n'ont|a|ont) (?:pas|toujours pas|jamais|rien)\b/.test(s)) return null;
  m = new RegExp(`^((?:un |une |le |la |les |mon |ma |mes |l'|des )?(?:[\\p{L}'.-]+)(?: (?!a |ont |m'|nous |vient |va |doit |me )[\\p{L}'.-]+){0,2}) (m'a|nous a|m'ont|nous ont|a|ont|vient de me|vient de|me|nous|doit me|va me|doit) (.*)$`, 'u').exec(s);
  if (!m) return null;
  const [, rawWho, link, tail] = m;
  const me = /^(?:m'|nous |vient de me)/.test(link);
  const client = /\b(?:clients?|clientes?|acheteurs?|acheteuses?)\b/.test(rawWho);
  const person = name(rawWho);
  const mem = cotis.flatMap((c) => c.participants.filter((p) => p.id !== c.myParticipantId && norm(p.name) === norm(rawWho)).map((p) => ({ c, p })));
  const inTontine = !otherShare(s, cotis) && /\b(?:tontine|cotisation|association|ma part|sa part|sa cotisation|tour|cotise[rz]?)\b/.test(tail);
  const onDebt = /\b(?:dette|credit|compte|ardoise|emprunt|pret|ce qu'(?:il|elle) (?:me )?(?:doit|devait)|(?:il|elle) me (?:doit|devait)|reste)\b/.test(tail);
  const did = (v: string) => new RegExp(`^(?:(?:deja|tout|bien|enfin|encore|aussi|fini de|me) )*${v}\\b`).test(tail);

  // « un client a laissé un acompte de 5 000 »
  if (amount && /^(?:laisse|donne|verse|paye|depose) .*\b(?:acompte|avance|arrhes)\b/.test(tail) && (client || me)) return begin('tx', { kind: 'income', ...money, label: `Acompte ${client ? 'd\'un client' : deName(person)}`, categoryId: 'commerce', accountId: known, date: when }, e);
  // « le client a payé 5 000, il reste 2 000 » : deux montants, l'un payé et l'autre dû
  if (client && amount && /\b(?:reste|doit encore|manque)\b.*\d{3}/.test(tail)) return begin('txs', { unknown: 'Il y a deux montants : ce qui est payé et ce qui reste. Dis-les un par un, par exemple « un client a payé 5 000 », puis « Awa me doit 2 000 ». Je n\'ai rien noté.' }, e);
  const half = !amount && did(GAVE) && /\b(moitie|tiers|quart)\b/.exec(tail)?.[1];
  if (half && !inTontine) { const d = debtOf(person, 'creance'); if (d) return repaid(person, { part: true, amount: Math.round(e.L.debtRemaining(d) / ({ moitie: 2, tiers: 3 }[half] ?? 4)), currency: d.currency }); }
  // « Awa a payé 3 tours »
  if (mem.length && did(GAVE) && !amount && /\b\d{1,2} (?:tours?|mises?|parts?)\b/.test(tail)) return null;
  if (did(BACK) || (/^(?:deja |bien )?(?:tout |fini de )(?:me )?(?:payer?|regler?|donner?)|^solde/.test(tail) && !inTontine) || (did(GAVE) && onDebt && !/\ba credit\b/.test(tail))) {
    if (inTontine && mem.length && !onDebt) return null;
    const d = debtOf(person, 'creance');
    const all = !amount && /\b(?:tout|solde|totalite|fini)\b/.test(tail);
    // Le carnet du mode Crédit client garde ses propres paiements : on y envoie, au lieu de noter ailleurs.
    if (!d && e.s.shopCredits?.some((r) => norm(r.who) === norm(person))) return begin('debtPay', { dir: 'creance', unknown: `${person} est dans ton carnet Crédit client. Je n'ai rien noté ici : passe en mode Crédit client et redis-le, pour que son compte reste juste.`, goPage: '/credit-client' }, e);
    return repaid(person, all && d ? { amount: e.L.debtRemaining(d), currency: d.currency } : {});
  }
  if (/^(?:deja )?avance/.test(tail) && me && amount) return loan('dette', person);
  if (credit || /^(?:emprunte|m'emprunter)/.test(tail)) return loan('creance', person);
  if (/^(?:doit|va|me)/.test(link) && /\b(?:doit|payer|rembourser|rendre|donner)\b/.test(`${link} ${tail}`) && amount && /\b(?:me|m')\b/.test(`${link} ${tail}`)) return loan('creance', person);
  if (inTontine && (did(GAVE) || did('mis'))) {
    if (!cotis.length) return null;
    // « Awa a mis 10 000 dans la caisse de la tontine », « Awa m'a donné 10 000 pour la tontine » : la part d'Awa, jamais la mienne
    if (mem.length && (me || did('mis') || did('remis') || did('envoyer?') || did('deposer?'))) { const x = mem.find((y) => s.includes(norm(y.c.name))) ?? (mem.length === 1 ? mem[0] : undefined); return go('cotisMember', x ? { cotisId: x.c.id, memberId: x.p.id, ...money, date: when } : { ...money, date: when }, null); }
    if (mem.length) return null; // detect() sait le faire
    if (/^(?:mon|ma|la|le|un|une|les) /.test(rawWho) && !/\bpart\b/.test(tail)) return null;
    const names = cotis.flatMap((c) => c.participants.filter((p) => p.id !== c.myParticipantId).map((p) => p.name));
    return begin('cotisMember', { unknown: `Je ne trouve pas ${person} dans ta tontine. ${names.length ? `Les membres sont : ${[...new Set(names)].slice(0, 8).join(', ')}.` : ''} Je n'ai rien noté : dis « ajoute ${person} dans la tontine » d'abord.` }, e);
  }
  // « le fournisseur me fait crédit de 60 000 »
  if (amount && /^(?:me|m'a|nous)$/.test(link) && /^(?:fait|vendu|donne|laisse|accorde)\b.*\bcredit\b/.test(tail)) return loan('dette', person);
  const collective = /\b(?:caisse|tontine|association|banque|etat|mairie|patron|salaire|sbee|soneb|courant)\b/.test(rawWho);
  if (did(GAVE) && amount && !collective) {
    const d = debtOf(person, 'creance');
    const pay = d && repaid(person);
    const member = mem.length ? go('cotisMember', mem.length === 1 ? { cotisId: mem[0].c.id, memberId: mem[0].p.id, ...money, date: when } : {}, null) : undefined;
    const got = client ? income(thing() ?? 'Vente') : begin('tx', { kind: 'income', ...money, label: `Reçu de ${person}`, payee: person, accountId: known, date: when }, e);
    if (/\bpour (?!\d|sa |son |moi\b|ma |mon )/.test(tail) && !me && !client) return choose(e, `C'est ${person.replace(/^Mon /, 'ton ').replace(/^Ma /, 'ta ').replace(/^Mes /, 'tes ')} qui t'a donné cet argent, ou c'est toi qui l'as payé ?`, [{ label: 'Argent reçu', words: ['recu', 'donne', 'entree', person.toLowerCase()], st: got }, { label: 'Argent dépensé', words: ['depense', 'moi', 'paye', 'sorti'], st: begin('tx', { kind: 'expense', ...money, label: `Payé pour ${person}`, accountId: known, date: when }, e) }]);
    if (/^cotise/.test(tail)) return member ?? null;
    if (pay && member && !me) return choose(e, `C'est pour la tontine, ou ${d!.person} te rembourse ?`, [{ label: 'Pour la tontine', words: ['tontine', 'cotisation'], st: member }, { label: 'Remboursement', words: ['rembourse', 'dette', 'credit'], st: pay }]);
    if (pay && /^(?:deja )?(?:paye|verse|regle|solde)/.test(tail)) return pay;
    if (pay) return choose(e, `${d!.person} te doit ${fmt(e.L.debtRemaining(d!), d!.currency)}. Cet argent, c'est pour rembourser, ou autre chose ?`, [{ label: 'Pour rembourser', words: ['rembourser', 'rembourse', 'dette', 'oui'], st: pay }, { label: 'Autre chose', words: ['autre', 'non', 'cadeau', 'don'], st: got }]);
    if (member && !me) return /^verse/.test(tail) ? member : choose(e, `C'est la part ${deName(mem[0].p.name)} pour la tontine, ou un paiement pour toi ?`, [{ label: 'Pour la tontine', words: ['tontine', 'part', 'cotisation'], st: member }, { label: 'Paiement pour moi', words: ['moi', 'paiement', 'vente'], st: got }]);
    return me && !client && !/^(?:deja )?(?:remis|regle|depose|solde)/.test(tail) ? null : got;
  }
  if (/^(?:deja |encore )?(?:achete|pris|commande|emporte)\b/.test(tail) && amount && !me && !/\b(?:enfants?|fils|filles?|femme|mari|epouse)\b/.test(rawWho)) {
    if (/\bdans la caisse\b/.test(tail)) return begin('tx', { kind: 'expense', ...money, label: `Pris par ${person}`, accountId: known, date: when }, e);
    const p = thing();
    const sale = income(p ?? 'Vente', client ? undefined : person);
    if (client) return sale;
    return choose(e, `C'est une vente que tu as faite à ${person}, ou une dépense à toi ?`, [{ label: 'Une vente', words: ['vente', 'vendu', 'recu', 'client'], st: sale }, { label: 'Une dépense', words: ['depense', 'paye', 'moi'], st: begin('tx', { kind: 'expense', ...money, label: p ?? `Achat de ${person}`, accountId: known, date: when, ...qty() }, e) }]);
  }
  return null;
}
