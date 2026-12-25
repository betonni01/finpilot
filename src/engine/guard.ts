/**
 * Le garde-fou de Pito, juste avant « Puis-je confirmer ? » : ce qui a été dit et n'est pas repris dans l'action devient une question.
 * Un montant oublié, un mot qui change le compte (« reste », « moins », « entre »), une réserve (« mais pas… »), deux mois, un autre prénom :
 * Pito ne récite pas un compte dont il n'est pas sûr.
 */
import { begin, type Data, type FlowEnv, type FlowState } from './flow';
import { findDate, plain } from './spoken';
import { CURRENCIES, fmt } from './money';
import { addDays, fmtDate } from './date';
import { pendingOccurrences } from './recurrence';
import { MONTHS_N, norm } from './voice';

const MONEY = new Set(['tx', 'txs', 'debtPay', 'debt', 'cotisMember', 'cotisPay', 'cotisExpense', 'rulePay', 'transfer', 'goalMove', 'famExpense', 'famGive', 'cotisEdit']);
/** Les montants dits, sans les dates, durées, numéros et pourcentages. */
export function sumsSaid(said: string): number[] {
  const t = plain(said).replace(/(\d)[ \u00a0\u202f.](?=\d{3}\b)/g, '$1');
  return [...t.matchAll(/(?<![\d,.])(\d+(?:[.,]\d+)?)(?: (mille|millions?))?(?![\d])/g)].filter((m) => {
    const after = t.slice(m.index + m[0].length).trim();
    return m[1].length < 8 && !/^(?:%|pour ?cents?|pour 100|fois|jours?|mois|ans?|semaines?|h\b|heures?|er\b|tours?|parts?|mises?|personnes?)/.test(after)
      && !MONTHS_N.some((x) => after.startsWith(x)) && !new RegExp(`(?:${MONTHS_N.join('|')}|annee|en) $`).test(t.slice(0, m.index)) && !/\ble $/.test(t.slice(0, m.index));
  }).map((m) => Number(m[1].replace(',', '.')) * (m[2] === 'mille' ? 1e3 : m[2] ? 1e6 : 1)).filter((v) => v >= 100);
}
/** Tous les nombres que l'action va enregistrer, et les produits quantité × prix. */
function kept(d: Data, dec: number, out = new Set<number>()): Set<number> {
  for (const [k, v] of Object.entries(d)) {
    if (k === 'doubt') continue;
    if (typeof v === 'number') { out.add(v); out.add(v / 10 ** dec); }
    else if (typeof v === 'string') for (const m of v.replace(/(\d)[ \u00a0\u202f](?=\d{3}\b)/g, '$1').matchAll(/\d{3,}/g)) out.add(Number(m[0]));
    else if (v && typeof v === 'object') kept(v as Data, dec, out);
  }
  return out;
}
const list = (x: string[]) => (x.length < 2 ? x.join('') : `${x.slice(0, -1).join(', ')} et ${x[x.length - 1]}`);

/** « j'ai versé 10 000 pour Awa dans la tontine » : un autre membre est nommé, ce n'est pas ma part. */
function whose(st: FlowState, said: string, e: FlowEnv): FlowState {
  if (st.id !== 'cotisPay' || /\b(?:ma part|ma cotisation)\b/.test(plain(said))) return st;
  const c = e.s.cotisations.find((x) => x.id === st.data.cotisId), t = ` ${plain(said).replace(/[,']/g, ' ')} `;
  const p = c?.participants.find((x) => x.id !== c.myParticipantId && t.includes(` ${norm(x.name)} `) && !norm(c.name).includes(norm(x.name)));
  return c && p ? begin('cotisMember', { cotisId: c.id, memberId: p.id, amount: st.data.amount, currency: st.data.currency, date: st.data.date }, e) : st;
}

export function guard(st0: FlowState, said: string, e: FlowEnv): FlowState {
  const st = whose(st0, said, e);
  if (st.id === 'choose' && Array.isArray(st.data.alts)) return { ...st, data: { ...st.data, alts: st.data.alts.map((a: { st: FlowState }) => ({ ...a, st: guard(a.st, said, e) })) } };
  const d = st.data;
  if (!MONEY.has(st.id) || d.unknown || d.edit) return st;
  const t = plain(said);
  const main = d.currency ?? e.main;
  const stop = (why: string): FlowState => begin('txs', { unknown: `${why} Je n'ai rien noté.` }, e);

  // ---- une réserve, une annulation, un autre qui reçoit : l'action entière est douteuse
  const but = /\b(mais pas|pas pour|sauf|a la place de|au nom de)\b/.exec(t) ?? (/\bannulee?r?\b/.test(t) ? ['', 'annulé'] : null);
  if (but) return stop(`J'ai entendu « ${but[1]} » : je ne suis pas sûr de ce qu'il faut noter. Redis-le en une phrase simple, par exemple « j'ai reçu 5 000 de Awa ».`);
  // « je n'ai pas payé », « ça fait trois mois que Koffi ne paye pas », « Awa doit encore 4 000 » : rien n'a bougé
  if (['tx', 'txs', 'rulePay', 'debtPay', 'cotisMember', 'cotisPay', 'transfer'].includes(st.id)) {
    if (/\bn'\S+ (?:toujours |encore )?(?:pas|jamais|rien)(?: encore| toujours)? (?:paye|verse|rembourse|recu|rendu|donne|cotise|regle|achete|vendu|depense)|\bne (?:me |nous |lui )?(?:paye|verse|rembourse|recu|rendu|donne|cotise|regle|achete|vendu|depense|rend|verse|donne)\w* (?:pas|jamais|plus|rien|toujours pas)\b|(?<!mais )\b(?:pas|jamais) (?:encore |toujours )(?:paye|verse|rembourse|recu|rendu|donne|cotise|regle|achete|vendu|depense)\b/u.test(t)) return stop('J\'ai compris que ce n\'est pas payé, alors je ne note aucun mouvement d\'argent. Pour t\'en souvenir, dis « rappelle-moi de payer », ou « Untel me doit », avec le montant.');
    if (/^(?!j'ai |on a )(?:[\p{L}'-]+ ){1,3}(?:me |nous )?(?:doit|doivent) (?:encore |toujours )?\d/u.test(t)) return stop('J\'ai compris que cet argent est encore dû, alors je ne note aucun paiement. Dis « Untel me doit », avec le montant, si tu veux que je le garde en dette.');
  }
  const other = (st.id === 'tx' || st.id === 'txs') && !/\b(?:j'ai|m'(?:a|ont)|nous a|je|on a (?:recu|gagne|encaisse|vendu))\b/.test(t) && /(?:^|[ ,])([\p{L}'-]{3,}) (?:a|ont) (?:recu|ramasse|touche|gagne|encaisse|empoche)\b/u.exec(t)?.[1];
  const other2 = (st.id === 'tx' || st.id === 'txs') && /\btontine\b/.test(t) && /(?:^|[ ,])(?!on |qui )([\p{L}'-]{3,}) (?:a|ont) (?:recu|ramasse|touche|gagne|encaisse|empoche|pris)\b/u.exec(t)?.[1];
  const who = other || other2;
  if (who && !/^(?:boutique|commerce|compte|caisse|entreprise)$/.test(who)) return stop(`C'est ${who.charAt(0).toUpperCase() + who.slice(1)} qui a reçu cet argent, pas toi. Si c'est pour ton compte, dis « j'ai reçu » ou « j'ai payé », avec le montant.`);
  // « ma sœur a envoyé 10 000 pour la tontine », « Awa a mis 10 000 dans la caisse » : ce n'est pas moi qui ai payé
  const giver = (st.id === 'tx' && d.kind === 'expense') || st.id === 'cotisPay' ? /^(?:hier |ce matin |aujourd'hui |ce soir )?(?!j'|je |on |nous |ca |il |elle )((?:(?:ma|mon|mes|la|le|les|un|une) )?[\p{L}'-]{2,}) (?:a|ont) (?:deja |bien )?(?:mis|envoye|depose|donne|verse|ajoute|apporte|remis|cotise)\b/u.exec(t)?.[1] : undefined;
  if (giver && !/\b(?:caisse|tontine|association)$/.test(giver)) return stop(`C'est ${giver.replace(/^ma /, 'ta ').replace(/^mon /, 'ton ').replace(/^mes /, 'tes ').replace(/^\p{L}/u, (x) => (/^(?:ma|mon|mes|la|le|les|une?) /.test(giver) ? x : x.toUpperCase()))} qui a donné cet argent, pas toi. Si tu l'as reçu, dis « j'ai reçu », avec le montant. Pour la tontine, dis « Awa a versé sa part », avec le nom du membre.`);
  // « Awa a cotisé pour Bertin » : le nom après « pour » est celui dont la part est payée
  if (st.id === 'cotisMember' || st.id === 'cotisPay') {
    const c = e.s.cotisations.find((x) => x.id === d.cotisId);
    const x = /\bpour (?!la |le |les |l'|ma |sa |son |notre |\d|tontine|deux|trois)([\p{L}'-]{3,})/u.exec(t)?.[1];
    const month = x && MONTHS_N.includes(x);
    if (c && x && !month && !norm(c.name).includes(x)) {
      const p = c.participants.find((y) => norm(y.name) === x);
      if (!p) return stop(`Tu as dit « pour ${x.charAt(0).toUpperCase() + x.slice(1)} », et je ne trouve pas ce nom dans « ${c.name} ». Les membres sont : ${c.participants.map((y) => y.name).join(', ')}.`);
      return { ...st, id: 'cotisMember', data: { ...d, memberId: p.id } };
    }
  }
  // ---- deux mois dits, un seul paiement possible à la fois
  const months = [...new Set(t.split(/[ ,]+/).filter((w) => MONTHS_N.includes(w)))];
  if (months.length > 1 && ['rulePay', 'cotisPay', 'cotisMember', 'tx'].includes(st.id)) return stop(`Tu parles de ${months.length} mois : ${list(months)}. Dis-les un par un, pour que chaque mois soit bien noté.`);

  // « j'ai payé le loyer de novembre » alors que le prochain à payer est celui de décembre
  if (st.id === 'rulePay' && months.length === 1) {
    const r = e.s.rules.find((x) => x.id === d.ruleId), o = r && pendingOccurrences([r], e.s.occurrences, addDays(e.ref, -120), addDays(e.ref, 60), 120, e.ref);
    const at = MONTHS_N.indexOf(months[0]) + 1;
    if (r && o?.length && Number(o[0].date.slice(5, 7)) !== at) return stop(`Tu parles de ${months[0]}, mais le prochain paiement de « ${r.label} » à noter est celui du ${fmtDate(o[0].date, 'long')}. Si c'est celui-là, dis « j'ai payé ${r.label.toLowerCase()} » sans le mois. Sinon, dis « note une dépense » avec le montant et la date.`);
  }
  // ---- les montants
  const dec = CURRENCIES[main]?.dec ?? 0;
  const said$ = sumsSaid(said), have = kept(d, dec);
  if (d.qty && d.price) have.add((d.qty * d.price) / 10 ** dec);
  const missing = said$.filter((v) => !have.has(v));
  const odd = /\bmille (?:un|deux|trois|quatre|cinq|six|sept|huit|neuf)\b(?! ?(?:cent|mille))/.exec(said.toLowerCase())?.[0];
  const word = d.part ? undefined : /\b(reste|moins|d'avance|remise|reduction|rabais|ristourne|moitie|tiers|quart|benefice|penalites?|amende|retrouve|revendue?s?|seulement|pendant|les (?:deux|trois|quatre|cinq|\d)(?! (?:mois|jours?|semaines?|enfants?|personnes?|membres?|filles?|garcons?)))\b/.exec(t)?.[1] ?? (/\b(?:[2-9]|\d\d) fois\b/.test(t) && !d.qty ? 'fois' : /\bentre \d/.test(t) ? 'entre' : undefined);
  const settled = word === 'reste' && (st.id === 'debtPay' || /\brestes?\b.*\b(?:demain|plus tard|apres|la semaine|le mois)\b/.test(t)) && !missing.length;
  if (st.id === 'txs') {
    if (missing.length || (word && !settled)) return stop(`J'ai entendu ${said$.length > 1 ? list(said$.map((v) => fmt(v * 10 ** dec, main))) : 'plusieurs montants'}${word ? ` et « ${word} »` : ''}. Pour ne rien confondre, dis-les un par un.`);
    return st;
  }
  if ((missing.length || (word && !settled) || odd) && ('amount' in d || st.id === 'rulePay' || st.id.startsWith('cotis') || st.id === 'tx')) {
    const doubt = odd ? `« ${odd} », c'est ${fmt(1000 + small(odd), main)} ou ${fmt(1000 + small(odd) * 100, main)} ? Dis-moi le montant exact.`
      : said$.length > 1 ? `J'ai entendu ${list(said$.map((v) => fmt(v * 10 ** dec, main)))}. Quel montant je note exactement ?`
        : `J'ai entendu « ${word ?? 'plusieurs montants'} », et je ne veux pas me tromper de compte. Quel montant je note exactement ?`;
    return { ...st, redo: 'amount', data: { ...d, amount: undefined, qty: undefined, price: undefined, each: undefined, counted: undefined, doubt } };
  }
  // ---- le jour dit doit être le jour noté
  if (['tx', 'debtPay', 'transfer', 'cotisMember', 'cotisPay', 'cotisExpense', 'rulePay', 'famExpense'].includes(st.id) && !d.vague) {
    const on = findDate(t.replace(/\b(?:depuis|pour|avant|d'ici|jusqu'(?:a|au)) .*$/, ' '), e.ref, true);
    if (on && on.date <= e.ref && d.date !== on.date && !/^(?:en |au mois )/.test(on.text)) return { ...st, data: { ...d, date: on.date } };
  }
  return st;
}
const small = (x: string) => ['', 'un', 'deux', 'trois', 'quatre', 'cinq', 'six', 'sept', 'huit', 'neuf'].indexOf(x.split(' ').pop()!);
