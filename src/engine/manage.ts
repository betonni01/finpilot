/**
 * Questions de gestion : ventes, bénéfice, caisse, clients qui doivent, qui n'a pas cotisé, à qui le tour.
 * Tout vient de ce qui est noté (opérations, mode Commerce, carnet Crédit client, tontines). Rien n'est inventé : sans donnée, Pito le dit.
 */
import type { Answer } from './assistant';
import { periodOf, earned, spent } from './askMore';
import { creditBook } from './credit';
import { addDays, fmtDate, startOfMonth, type DStr } from './date';
import type { Ledger } from './ledger';
import { beneficiary, rounds } from './meeting';
import { fmt, toMinor } from './money';
import { findProduct, itemsSum, lineTotal } from './commerce';
import { plain } from './spoken';
import { extractAmount, norm } from './voice';
import { pendingOccurrences } from './recurrence';
import { project } from './projection';
import { standingOf } from './standing';
import type { Cotisation } from './types';

const low = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);
/** Ventes du mode Commerce et recettes notées à la main, sur une période. */
export function sales(L: Ledger, from: DStr, to: DStr) {
  const lines = (L.s.shopLines ?? []).filter((l) => l.day >= from && l.day <= to);
  const sold = lines.filter((l) => l.kind === 'sale'), bought = lines.filter((l) => l.kind === 'purchase');
  const noted = L.s.txs.filter((t) => t.kind === 'income' && t.categoryId === 'commerce' && !t.adjustment && t.date >= from && t.date <= to);
  const sum = (l: typeof lines) => l.reduce((a, x) => a + L.conv(lineTotal(x), x.currency), 0);
  const top = new Map<string, { name: string; qty: number; amount: number }>();
  for (const l of sold) for (const i of l.items) { const k = norm(i.name); const x = top.get(k) ?? { name: i.name, qty: 0, amount: 0 }; x.qty += i.qty; x.amount += L.conv(i.amount ?? 0, l.currency); top.set(k, x); }
  return { shop: sum(sold), bought: sum(bought), noted: noted.reduce((a, t) => a + L.txMain(t), 0), count: sold.length + noted.length, credit: sum(sold.filter((l) => l.pay === 'credit')), top: [...top.values()].sort((a, b) => b.amount - a.amount || b.qty - a.qty), days: new Set([...sold.map((l) => l.day), ...noted.map((t) => t.date)]), lines: sold };
}
const NO_SALES = 'Pour le suivre, dis « j\'ai vendu 3 pagnes à 5 000 », ou passe en mode Commerce.';

export function askManage(L: Ledger, question: string): Answer | null {
  const q = plain(question).replace(/\bqu'(?=[a-z])/g, 'que ');
  const M = (v: number) => fmt(v, L.main);
  const per = periodOf(norm(question), L.ref);
  // « Combien m'a rapporté le riz ? » : ce que ce produit a fait entrer, jamais une dépense
  const brought = /\b(?:combien|qu'est ce que|ce que)\b.*\b(?:rapporte|gagne avec|gagne sur|vendu de|fait entrer)\b(?: (?:avec|sur|de|par))? ?(?:le |la |les |l'|des |du |mes |mon |ma )?([\p{L}' -]{3,30}?)(?= (?:aujourd'hui|hier|ce |cette |depuis|en |la semaine|le mois)|$)/u.exec(q)?.[1]?.trim();
  if (brought && !/^(?:commerce|boutique|vente|ventes|tontine|argent|semaine|mois)$/.test(brought)) {
    const from = per?.from ?? startOfMonth(L.ref), to = per?.to ?? L.ref, w = norm(brought).replace(/s$/, '');
    const hit = sales(L, from, to).top.filter((x) => norm(x.name).includes(w));
    const noted = L.s.txs.filter((t) => t.kind === 'income' && !t.adjustment && t.date >= from && t.date <= to && norm(`${t.label} ${t.payee ?? ''}`).includes(w));
    const sum = hit.reduce((a, x) => a + x.amount, 0) + noted.reduce((a, t) => a + L.txMain(t), 0);
    return { text: [sum ? `**${brought.charAt(0).toUpperCase() + brought.slice(1)}** t'a rapporté **${M(sum)}** ${per?.label ?? 'ce mois-ci'}. C'est l'argent entré, sans enlever ce que tu as payé pour l'acheter.` : `Je ne vois aucune vente de ${brought} ${per?.label ?? 'ce mois-ci'}. ${NO_SALES}`], level: 'info' };
  }
  const cotis = L.s.cotisations.filter((c) => !c.archived);
  const pays = (c: Cotisation) => L.s.cotisPayments.filter((p) => p.cotisationId === c.id);
  const pick = () => { const n = cotis.filter((c) => q.includes(norm(c.name))); return n.length ? n : cotis; };

  // ---- argent entré moins argent sorti
  if (/\b(?:revenus?|entrees?|recettes?)\b.*\b(?:moins|et|contre)\b.*\b(?:depenses?|sorties?)\b|\bdifference entre\b.*\b(?:revenus?|entrees?)\b/.test(q) && /\b(?:combien|total|difference|fait|donne|calcule)\b/.test(q)) {
    const r = per.explicit ? per : { from: startOfMonth(L.ref), to: L.ref, label: 'ce mois-ci' };
    const inc = earned(L, r.from, r.to), out = spent(L, r.from, r.to).total;
    return { text: [`${r.label.charAt(0).toUpperCase() + r.label.slice(1)} : ${M(inc)} entrés, ${M(out)} sortis. Il ${inc >= out ? 'reste' : 'manque'} **${M(Math.abs(inc - out))}**.`], level: inc < out ? 'tendu' : 'ok', actions: [{ label: 'Voir les analyses', to: '/analyses' }] };
  }
  // ---- « si je paye 20 000, il me reste combien ? »
  const spend = /^si (?:je|on) (?:paye|depense|achete|donne|sors|retire|envoie|prends|mets)\b.*\b(?:combien|reste)/.test(q) ? extractAmount(q, L.main) : null;
  if (spend && spend.currency === L.main && !/\bpar (?:jour|semaine|mois)\b/.test(q)) {
    const a = L.available(), left = a.value - toMinor(spend.value, L.main);
    return { text: [`Tu peux dépenser ${M(a.value)}. Si tu paies ${M(toMinor(spend.value, L.main))}, il te restera **${M(left)}** jusqu'au ${fmtDate(a.until, 'long')}.`, left < 0 ? 'Ce serait trop : tes paiements prévus et ta réserve seraient touchés.' : 'Tes paiements prévus et ta réserve sont déjà mis de côté dans ce calcul.'], level: left < 0 ? 'risque' : 'ok', fresh: true };
  }
  // ---- « combien il me restera après le loyer et l'écolage »
  const after = /\b(?:restera|reste|resterait|restera t il)\b.*\bapres (?:avoir (?:paye|regle) )?(.+)$/.exec(q)?.[1];
  if (after) {
    const hit = pendingOccurrences(L.activeRules(), L.s.occurrences, L.ref, addDays(L.ref, 45), 120, L.ref).filter((p, i, all) => p.rule.kind !== 'income' && all.findIndex((x) => x.rule.id === p.rule.id) === i && after.includes(norm(p.rule.label).replace(/^(?:le|la|les|l') ?/, '')));
    if (hit.length) {
      const has = L.s.accounts.filter((a) => !a.archived && a.type !== 'epargne').reduce((a, x) => a + L.conv(L.balances.get(x.id) ?? 0, x.currency), 0);
      const pay = hit.reduce((a, p) => a + L.conv(p.remaining, L.accCur(p.rule.accountId)), 0);
      return { text: [`Tu as ${M(has)}. Après ${hit.map((p) => `${low(p.rule.label)} (${M(L.conv(p.remaining, L.accCur(p.rule.accountId)))})`).join(' et ')}, il te restera **${M(has - pay)}**.`, 'Je ne compte pas tes autres paiements prévus.'], level: has < pay ? 'risque' : 'ok', fresh: true, actions: [{ label: 'Voir la planification', to: '/planification' }] };
    }
  }
  // ---- « quand est-ce que je vais manquer d'argent ? »
  if (/\bquand\b.*\b(?:manquer|court d'argent|a sec)\b/.test(q)) {
    const pr = project(L, { days: 90 });
    const bad = pr.days.find((d) => d.balance < 0);
    return { text: [bad ? `Si rien ne change, l'argent te manquera vers le **${fmtDate(bad.date, 'long')}**.` : 'Dans les 3 prochains mois, tu ne devrais pas manquer d\'argent, d\'après ce qui est noté.', 'Je compte tes soldes, tes paiements prévus et tes dépenses habituelles.'], level: bad ? 'risque' : 'ok', fresh: true, actions: [{ label: 'Voir la planification', to: '/planification' }] };
  }
  // ---- une personne et sa dette : « il me reste combien à payer à Rodrigue », « est-ce que Koffi a fini de payer »
  const owed = L.s.debts.filter((d) => !d.archived && ` ${q} `.includes(` ${norm(d.person)} `));
  if (owed.length && !/\b(?:tontine|cotisation|quand)\b/.test(q) && /\b(?:reste|fini|encore|paye|rembourse|solde|a jour)\b/.test(q)) return {
    text: owed.map((d) => { const r = L.debtRemaining(d), him = d.direction === 'creance'; return r <= 0 ? `**${d.person}** : c'est fini, tout est payé.` : `${him ? `**${d.person}** te doit encore` : `Il te reste à payer à **${d.person}**`} **${fmt(r, d.currency)}** sur ${fmt(d.initialAmount, d.currency)}${d.dueDate ? `, pour le ${fmtDate(d.dueDate, 'long')}` : ''}.`; }),
    level: 'info', actions: [{ label: 'Voir les dettes', to: '/dettes' }] };

  // ---- tontine : qui a versé, qui est en retard, à qui le tour, combien en caisse
  const member = cotis.flatMap((c) => c.participants.filter((p) => p.id !== c.myParticipantId && ` ${q} `.includes(` ${norm(p.name)} `)).map((p) => ({ c, p })))[0];
  const about = /\b(?:tontines?|cotisations?|cotise[rz]?|association|ramasse[rz]?|bouffe[rz]?)\b/.test(q);
  if (cotis.length) {
    if (/\b(?:liste|noms?|quels|qui sont|combien)\b.*\bmembres?\b|\bmembres?\b.*\b(?:liste|noms?)\b/.test(q) && !/\b(?:pas|retard|jour|paye|verse|cotise)\b/.test(q)) return { text: pick().map((c) => `**${c.name}**, ${c.participants.length} membres : ${c.participants.map((p) => (p.id === c.myParticipantId ? 'toi' : p.name)).join(', ')}.`), level: 'info', actions: [{ label: 'Voir la tontine', to: '/cotisations' }] };
    if (/\bchacun\b.*\bcombien\b|\bcombien\b.*\bchacun\b|\bcombien\b.*\b(?:la |une )?part\b.*\b(?:tontine|cotisation)\b/.test(q) && !/\d{3}/.test(q)) return { text: pick().map((c) => `**${c.name}** : chacun donne **${fmt(c.amount, c.currency)}** ${({ daily: 'par jour', weekly: 'par semaine', monthly: 'par mois', quarterly: 'par trimestre', yearly: 'par an' } as Record<string, string>)[c.freq] ?? ''}.`), level: 'info', actions: [{ label: 'Voir la tontine', to: '/cotisations' }] };
    if (/\btour\b/.test(q) || /\b(?:qui|a qui)\b.*\b(?:ramasse[rz]?|prendre|prend|recoit|recevoir|bouffe[rz]?|gagne)\b/.test(q) || /\bquand (?:est ce que )?(?:je|j'|c'est a moi)\b.*\b(?:ramasse|prends|recois|bouffe|moi)\b/.test(q)) {
      const text = pick().map((c) => {
        const { pick: now } = rounds(c, pays(c), L.ref);
        const who = beneficiary(c, now);
        if (!who) return `**${c.name}** : pas de tour, ce n'est pas une tontine tournante ou les tours sont finis.`;
        return `**${c.name}**, tour du ${fmtDate(now, 'long')} : c'est ${who.id === c.myParticipantId ? '**ton tour**' : `le tour de **${who.name}**`}. Il y a ${M(L.conv(c.amount * c.participants.length, c.currency))} à ramasser si tout le monde verse.`;
      });
      return { text, level: 'info', actions: [{ label: 'Voir la tontine', to: '/cotisations' }] };
    }
    if (/\bcaisse\b/.test(q) && about && /\b(?:combien|solde|reste|y a|contient|quel|etat)\b/.test(q)) {
      return { text: pick().map((c) => {
        const got = pays(c).reduce((a, p) => a + p.amount, 0), out = L.s.cotisExpenses.filter((x) => x.cotisationId === c.id).reduce((a, x) => a + x.amount, 0);
        return `**${c.name}** : ${fmt(got, c.currency)} versés, ${fmt(out, c.currency)} dépensés. Il reste **${fmt(got - out, c.currency)}** dans la caisse${c.type === 'tontine' ? ', avant ce que les membres ont déjà ramassé' : ''}.`;
      }), level: 'info', actions: [{ label: 'Voir la tontine', to: '/cotisations' }] };
    }
    const lateQ = /\bqui\b.*\b(?:pas|retard|manque|reste|doit encore|encore|toujours)\b.*\b(?:cotise|verse|paye|part|tontine|cotisation|retard|donne)\b|\bqui est (?:en )?retard\b|\bqui\b.*\b(?:retard)\b/.test(q) && !/\bme (?:doit|doivent)\b|\bm'a\b/.test(q);
    const doneQ = /^(?:dis moi )?(?:qui|qui est ce qui|quels membres|combien de (?:membres|personnes)) (?:a|ont|est|sont) (?:deja )?(?:cotise|verse|paye|donne|a jour)\b/.test(q) && (about || /\b(?:part|cotise|verse|a jour)\b/.test(q));
    if (lateQ || doneQ || (/\b(?:membres?|liste)\b/.test(q) && /\b(?:pas|retard|jour)\b/.test(q))) {
      return { text: pick().map((c) => {
        const rows = c.participants.map((p) => ({ n: p.id === c.myParticipantId ? 'toi' : p.name, st: standingOf(c, pays(c), p.id, L.ref) }));
        const bad = rows.filter((r) => r.st.owed > 0), good = rows.filter((r) => r.st.owed <= 0);
        return `**${c.name}** : ${bad.length ? `pas à jour : ${bad.map((r) => `**${r.n}** (doit ${fmt(r.st.owed, c.currency)})`).join(', ')}.` : 'tout le monde est à jour.'}${good.length && bad.length ? ` À jour : ${good.map((r) => r.n).join(', ')}.` : ''}`;
      }), level: 'info', actions: [{ label: 'Voir la tontine', to: '/cotisations' }] };
    }
    // « Awa n'a pas payé », « est-ce qu'Awa a versé ? », « combien Awa a cotisé »
    if (member && /\b(?:paye|verse|cotise|donne|part|a jour|retard)\b/.test(q) && !/\bme (?:doit|doivent)\b|\bcredit\b|\bdette\b/.test(q)) {
      const { c, p } = member;
      const st = standingOf(c, pays(c), p.id, L.ref);
      const sum = pays(c).filter((x) => x.participantId === p.id).reduce((a, x) => a + x.amount, 0);
      return { text: [sum ? `**${p.name}** a versé ${fmt(sum, c.currency)} en tout dans « ${c.name} ».` : `**${p.name}** n'a encore rien versé dans « ${c.name} ».`, st.owed > 0 ? `Il manque encore **${fmt(st.owed, c.currency)}**${st.latePeriods.length > 1 ? `, pour ${st.latePeriods.length} tours` : ''}.` : 'Tout est à jour.'], level: 'info', actions: [{ label: 'Voir la tontine', to: '/cotisations' }] };
    }
  }

  // ---- la caisse du commerce : argent liquide
  if (/\bcaisse\b/.test(q) && !about) {
    if (/\b(?:manque|trou|ecart|juste|bonne?|surplus|en trop|trop|correspond)\b/.test(q)) return {
      text: ['Pour trouver l\'écart de caisse : recompte les billets, puis cherche une vente à crédit, une monnaie mal rendue ou un achat pas noté.', 'Dans le mode Commerce, « Compter la caisse » compare ce qui devrait y être avec ce que tu as compté.', 'Si le manque est réel, dis-moi « il y a 12 000 en espèces » avec la somme comptée, et je corrige le solde.'],
      level: 'info', actions: [{ label: 'Ouvrir le mode Commerce', to: '/commerce' }],
    };
    if (/\b(?:combien|solde|reste|y a|quel|etat|contient)\b/.test(q)) {
      const cash = L.s.accounts.filter((a) => !a.archived && a.type === 'especes');
      const today = (L.s.shopLines ?? []).filter((l) => l.day === L.ref && l.pay === 'cash');
      const till = today.reduce((a, l) => a + (l.kind === 'sale' ? 1 : -1) * L.conv(lineTotal(l), l.currency), 0);
      return { text: [cash.length ? cash.map((a) => `${a.name} : **${fmt(L.balances.get(a.id) ?? 0, a.currency)}** d'après tes opérations.`).join(' ') : 'Tu n\'as pas encore de compte Espèces.', ...(today.length ? [`Mode Commerce, aujourd'hui : **${M(till)}** de ventes en espèces, achats déduits.`] : [])], level: 'info', fresh: true, actions: [{ label: 'Voir les comptes', to: '/comptes' }] };
    }
  }

  // ---- qui me doit : créances et carnet des clients ensemble
  const book = creditBook(L.s.shopCredits ?? [], L.s.shopLines ?? [], L.ref).filter((b) => b.owed > 0);
  if (/\b(?:clients?|qui|gens|personnes?)\b.*\b(?:me doi(?:t|vent)|m'ont pas (?:paye|rembourse)|n'ont pas paye|n'a pas paye)\b|\b(?:credits?|dettes?) (?:de mes |des |de )?clients?\b|\bcombien (?:on|les clients|les gens|mes clients|ils) me doi/.test(q) && (book.length || /\bclients?\b/.test(q))) {
    const mine = L.s.debts.filter((d) => d.direction === 'creance' && !d.archived && L.debtRemaining(d) > 0);
    if (!book.length && !mine.length) return { text: ['Personne ne te doit d\'argent, d\'après ce qui est noté.'], level: 'ok' };
    const total = book.reduce((a, b) => a + L.conv(b.owed, b.currency), 0) + mine.reduce((a, d) => a + L.conv(L.debtRemaining(d), d.currency), 0);
    return { text: [`On te doit **${M(total)}** en tout :`, ...book.slice(0, 8).map((b) => `• ${b.who} : ${fmt(b.owed, b.currency)}${b.late ? ', en retard' : b.due ? `, promis pour le ${fmtDate(b.due, 'long')}` : ''}`), ...mine.slice(0, 8).map((d) => `• ${d.person} : ${fmt(L.debtRemaining(d), d.currency)}${d.dueDate ? `, pour le ${fmtDate(d.dueDate, 'long')}` : ''}`)], level: 'info', actions: [{ label: book.length ? 'Carnet Crédit client' : 'Voir les dettes', to: book.length ? '/credit-client' : '/dettes' }] };
  }
  const client = book.find((b) => ` ${q} `.includes(` ${norm(b.who)} `));
  if (client && /\b(?:doit|combien|reste|dette|credit|compte|devait)\b/.test(q)) return { text: [`**${client.who}** te doit **${fmt(client.owed, client.currency)}** dans ton carnet Crédit client${client.late ? ', et la date promise est passée' : client.due ? `, promis pour le ${fmtDate(client.due, 'long')}` : ''}.`], level: 'info', actions: [{ label: 'Carnet Crédit client', to: '/credit-client' }] };

  // ---- ventes
  const asks = /\b(?:combien|quel(?:le)?s?|qu'est|total|montre|dis|donne|comment|fais|ou en|est ce que|est ce|meilleure?|plus|liste|resume|bilan|point)\b|\?/.test(q) || /^(?:mes|les|mon|ma) /.test(q);
  if (!asks) return null;
  const range = per.explicit ? per : { from: startOfMonth(L.ref), to: L.ref, label: 'ce mois-ci' };
  const label = low(range.label);
  if (/\b(?:produits?|articles?|marchandises?)\b.*\b(?:vend|vendu|marche|rapporte|gagne|mieux|plus)\b|\b(?:se vend|vends) (?:le |la )?(?:plus|mieux)\b|\bmeilleure?s? (?:ventes?|produits?|articles?)\b/.test(q)) {
    let x = sales(L, range.from, range.to), lab = label;
    if (!x.top.length && !per.explicit) { x = sales(L, '0000-01-01', L.ref); lab = 'depuis le début'; }
    return x.top.length ? { text: [`Ce qui se vend le mieux, ${lab} : **${x.top[0].name}**, ${M(x.top[0].amount)} (${x.top[0].qty} vendus).`, ...x.top.slice(1, 4).map((t, i) => `${i + 2}. ${t.name} : ${M(t.amount)} (${t.qty})`)], level: 'info', actions: [{ label: 'Voir le mode Commerce', to: '/commerce' }] }
      : { text: ['Je ne sais pas encore quel produit se vend le mieux : aucune vente n\'est notée article par article.', 'En mode Commerce, chaque vente garde ses articles et je pourrai te répondre.'], level: 'info', actions: [{ label: 'Ouvrir le mode Commerce', to: '/commerce' }] };
  }
  const profit = /\b(?:commerce|boutique|affaires?|activite|business)\b.*\b(?:gagne|marche|rapporte|rentable|perd)\b/.test(q) || /\b(?:benefices?|marges?|profits?|gain net|rentables?|perte)\b/.test(q) && !/\bmarge de\b/.test(q);
  const sell = /\b(?:vendue?s?|vends|ventes?|chiffre d'affaires?|recettes?|encaisse)\b/.test(q) && !/\b(?:pays|voiture|maison)\b/.test(q);
  if (profit) {
    const x = sales(L, range.from, range.to);
    const inc = earned(L, range.from, range.to), out = spent(L, range.from, range.to).total;
    const text: string[] = [];
    if (x.shop || x.bought) text.push(`Mode Commerce, ${label} : ventes ${M(x.shop)}, achats de marchandises ${M(x.bought)}. Bénéfice avant les autres frais : **${M(x.shop - x.bought)}**.`);
    text.push(`Toutes tes opérations, ${label} : ${M(inc)} de revenus, ${M(out)} de dépenses. Il ${inc - out >= 0 ? 'reste' : 'manque'} **${M(Math.abs(inc - out))}**.`);
    text.push('Ce bénéfice compte seulement ce qui est noté : pense à noter aussi tes achats de marchandises.');
    return { text, level: inc - out < 0 ? 'tendu' : 'info', actions: [{ label: 'Voir les analyses', to: '/analyses' }] };
  }
  if (sell) {
    // « Combien de pagnes j'ai vendus ? », « combien m'a rapporté le riz ? »
    const all = sales(L, range.from, range.to);
    const word = all.top.find((t) => findProduct(t.name, q.split(' ').filter((w) => w.length > 2).map((name) => ({ name }))));
    if (word) return { text: [`**${word.name}**, ${label} : ${word.qty} vendus, pour **${M(word.amount)}**.`], level: 'info', actions: [{ label: 'Voir le mode Commerce', to: '/commerce' }] };
    const total = all.shop + all.noted;
    if (!total) return { text: [`${/affaires/.test(q) ? 'Ton chiffre d\'affaires est à zéro : a' : 'A'}ucune vente notée ${label}.`, NO_SALES], level: 'info', actions: [{ label: 'Ouvrir le mode Commerce', to: '/commerce' }] };
    const text = [`Ventes, ${label} : **${M(total)}** (${all.count} vente${all.count > 1 ? 's' : ''} notée${all.count > 1 ? 's' : ''}).`];
    if (all.shop && all.noted) text.push(`Mode Commerce : ${M(all.shop)} · notées à la main : ${M(all.noted)}.`);
    if (all.credit) text.push(`Dont ${M(all.credit)} vendus à crédit, pas encore encaissés.`);
    if (all.days.size > 1) text.push(`En moyenne ${M(Math.round(total / all.days.size))} par jour de vente.`);
    const big = /\b(?:grosse|plus grande|meilleure)\b/.test(q) && [...all.lines].sort((a, b) => lineTotal(b) - lineTotal(a))[0];
    if (big) text.push(`Ta plus grosse vente : ${fmt(lineTotal(big), big.currency)}, ${big.who}, le ${fmtDate(big.day, 'long')}${itemsSum(big) ? ` (${big.items.map((i) => i.name).join(', ')})` : ''}.`);
    return { text, level: 'info', actions: [{ label: 'Voir le mode Commerce', to: '/commerce' }] };
  }
  return null;
}
