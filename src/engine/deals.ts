/**
 * L'argent entre personnes, tel qu'on le dit au marché ou à la réunion : « Koffi a rendu 5 000 », « Awa a pris deux savons à crédit »,
 * « la caisse a payé 7 500 pour les chaises ». Règle d'or : un nom inconnu, un sens ou un prix douteux → une question, jamais un choix à la place de la personne.
 */
import { begin, type Data, type FlowEnv, type FlowState } from './flow';
import { bits, cleanPerson, cleanText, deName, findDate } from './spoken';
import { extractAmount, guessAccountStrict, nice, norm } from './voice';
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
  if (!m || Number(m[1]) < 2 || NOT_THING.test(m[2])) return null;
  const a = extractAmount(m[4], e.main);
  const price = a && bits(m[4], e.ref, e.main).amount;
  if (!price || a.value < 5) return null;
  const tail = m[5];
  const each = /^\s*(?:chacune?s?|l'une?|la piece|piece|l'unite|unite|chaque|(?:par|le|la|les?) (?:kilo|sac|piece|unite|litre|metre|bouteille|sachet|bol|carton|paquet|tas|bassine|barre|paire|casier|bidon|boite))\b/.test(tail) ? true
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
  const amount = b.amount, currency = b.currency;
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
  if (cotis.length && (fund.test(s) || (/^la caisse\b|\bavec la caisse\b/.test(s) && !e.s.shopLines?.length)) && amount && /\b(?:paye|achete|depense|regle|sorti|pris|retire|prends|donne|debourse|finance)\b/.test(s) && !/\b(?:ma part|sa part)\b/.test(s)) {
    const one = cotis.find((c) => s.includes(norm(c.name))) ?? (cotis.length === 1 ? cotis[0] : undefined);
    const why = /\bpour (?:la |le |les |l'|des |du |une? )?(?!\d)([\p{L}' ]{3,40}?)(?= \d| avec| hier| aujourd'hui| de la caisse| de \d|$)/u.exec(s.replace(/\bpour \d[\d ]*(?:mille)?(?: ?francs?)?/, ' '))?.[1]
      ?? /\b(?:achete|paye|regle) (?:la |le |les |l'|des |du |de la |une? )?(?!\d)([\p{L}' ]{3,40}?)(?= (?:a|pour|de) ?\d| \d| avec|$)/u.exec(s)?.[1];
    return go('cotisExpense', { ...money, cotisId: one?.id, date: when, label: why ? cleanText(why, said) : undefined }, null);
  }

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
    const pay = d && go('debtPay', { dir: 'dette', debtId: d.id, ...money, date: when, accountId: known }, null);
    if (pay && /\b(?:dette|credit|du)\b|je (?:lui )?(?:devais|dois)/.test(m[2])) return pay;
    if (pay && !/\bpour\b/.test(m[2])) return choose(e, `C'est pour rembourser ta dette envers ${d!.person}, ou une autre dépense ?`, [{ label: 'Rembourser ma dette', words: ['dette', 'rembourser', 'remboursement', 'oui'], st: pay }, { label: 'Autre dépense', words: ['autre', 'depense', 'non'], st: begin('tx', { kind: 'expense', ...money, label: `Donné à ${d!.person}`, payee: d!.person, accountId: known, date: when }, e) }]);
  }
  if (credit && /^(?:j'ai|on a|je viens de|je) ?(?:deja )?(?:vendu|vendre|donne|laisse|livre|avance|fait|servi)/.test(s)) {
    const p = /\b(?:a|pour) (?!credit\b|\d)([\p{L}'-]+)(?= |$)/u.exec(s.replace(/\ba credit\b/, ' '))?.[1];
    return loan('creance', p ? name(p) : (undefined as unknown as string));
  }
  if (credit && /^(?:j'ai|on a|je viens de|je) ?(?:deja )?(?:achete|acheter|pris|prendre|prends)/.test(s)) {
    const p = /\b(?:chez|a|aupres de) (?!credit\b|\d)((?:(?:la|le|mon|ma) )?[\p{L}'-]+)(?= |$)/u.exec(s.replace(/\ba credit\b/, ' '))?.[1];
    return loan('dette', p ? name(p) : (undefined as unknown as string));
  }
  if (amount && /^(?:retire|prends|sors|enleve)[rz]? .*\b(?:de|dans) la caisse\b/.test(s)) return go('tx', { kind: 'expense', ...money, accountId: e.s.accounts.find((a) => !a.archived && a.type === 'especes')?.id ?? known, date: when }, null);
  if ((m = /^(?:j'ai |je viens d')(?:recupere|recu|encaisse)\b.*\b(?:de|chez|par|aupres de) ([\p{L}'-]+)\b(.*)$/u.exec(s)) && (/\b(?:dette|credit|devait|doit|remboursement|pret)\b/.test(s))) return repaid(name(m[1]));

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
  const inTontine = /\b(?:tontine|cotisation|association|ma part|sa part|sa cotisation|tour|cotise[rz]?)\b/.test(tail) || /\bcaisse\b/.test(tail);
  const onDebt = /\b(?:dette|credit|compte|ardoise|emprunt|pret|ce qu'(?:il|elle) (?:me )?(?:doit|devait)|(?:il|elle) me (?:doit|devait)|reste)\b/.test(tail);
  const did = (v: string) => new RegExp(`^(?:(?:deja|tout|bien|enfin|encore|aussi|fini de|me) )*${v}\\b`).test(tail);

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
  if (inTontine && did(GAVE)) {
    if (!cotis.length) return null;
    if (mem.length) return null; // detect() sait le faire
    if (/^(?:mon|ma|la|le|un|une|les) /.test(rawWho) && !/\bpart\b/.test(tail)) return null;
    const names = cotis.flatMap((c) => c.participants.filter((p) => p.id !== c.myParticipantId).map((p) => p.name));
    return begin('cotisMember', { unknown: `Je ne trouve pas ${person} dans ta tontine. ${names.length ? `Les membres sont : ${[...new Set(names)].slice(0, 8).join(', ')}.` : ''} Je n'ai rien noté : dis « ajoute ${person} dans la tontine » d'abord.` }, e);
  }
  const collective = /\b(?:caisse|tontine|association|banque|etat|mairie|patron|salaire|sbee|soneb|courant)\b/.test(rawWho);
  if (did(GAVE) && amount && !collective) {
    const d = debtOf(person, 'creance');
    const pay = d && repaid(person);
    const member = mem.length ? go('cotisMember', mem.length === 1 ? { cotisId: mem[0].c.id, memberId: mem[0].p.id, ...money, date: when } : {}, null) : undefined;
    const got = client ? income(thing() ?? 'Vente') : begin('tx', { kind: 'income', ...money, label: `Reçu de ${person}`, payee: person, accountId: known, date: when }, e);
    if (/\bpour (?!\d|sa |son |moi\b|ma |mon )/.test(tail) && !me && !client) return choose(e, `C'est ${person} qui t'a donné cet argent, ou c'est toi qui l'as payé ?`, [{ label: 'Argent reçu', words: ['recu', 'donne', 'entree', person.toLowerCase()], st: got }, { label: 'Argent dépensé', words: ['depense', 'moi', 'paye', 'sorti'], st: begin('tx', { kind: 'expense', ...money, label: `Payé pour ${person}`, accountId: known, date: when }, e) }]);
    if (/^cotise/.test(tail)) return member ?? null;
    if (pay && member && !me) return choose(e, `C'est pour la tontine, ou ${d!.person} te rembourse ?`, [{ label: 'Pour la tontine', words: ['tontine', 'cotisation'], st: member }, { label: 'Remboursement', words: ['rembourse', 'dette', 'credit'], st: pay }]);
    if (pay && /^(?:deja )?(?:paye|verse|regle|solde)/.test(tail)) return pay;
    if (pay) return choose(e, `${d!.person} te doit ${fmt(e.L.debtRemaining(d!), d!.currency)}. Cet argent, c'est pour rembourser, ou autre chose ?`, [{ label: 'Pour rembourser', words: ['rembourser', 'rembourse', 'dette', 'oui'], st: pay }, { label: 'Autre chose', words: ['autre', 'non', 'cadeau', 'don'], st: got }]);
    if (member && !me) return /^verse/.test(tail) ? member : choose(e, `C'est la part ${deName(mem[0].p.name)} pour la tontine, ou un paiement pour toi ?`, [{ label: 'Pour la tontine', words: ['tontine', 'part', 'cotisation'], st: member }, { label: 'Paiement pour moi', words: ['moi', 'paiement', 'vente'], st: got }]);
    return me && !client && !/^(?:deja )?(?:remis|regle|depose|solde)/.test(tail) ? null : got;
  }
  if (/^(?:deja |encore )?(?:achete|pris|commande|emporte)\b/.test(tail) && amount && !me) {
    if (/\bdans la caisse\b/.test(tail)) return begin('tx', { kind: 'expense', ...money, label: `Pris par ${person}`, accountId: known, date: when }, e);
    const p = thing();
    const sale = income(p ?? 'Vente', client ? undefined : person);
    if (client) return sale;
    return choose(e, `C'est une vente que tu as faite à ${person}, ou une dépense à toi ?`, [{ label: 'Une vente', words: ['vente', 'vendu', 'recu', 'client'], st: sale }, { label: 'Une dépense', words: ['depense', 'paye', 'moi'], st: begin('tx', { kind: 'expense', ...money, label: p ?? `Achat de ${person}`, accountId: known, date: when, ...qty() }, e) }]);
  }
  return null;
}
