/**
 * Encore plus de questions sur ses chiffres : plus grosse dépense, combien de fois, dernière fois, jour le plus cher,
 * ce que j'ai économisé, part du salaire, dépenses fixes, objectifs, dettes, budgets, paiements à venir, comptes,
 * « et si je réduisais… », « en combien de temps… », et la politesse. Tout est calculé sur le téléphone.
 */
import { addDays, addMonths, diffDays, endOfMonth, fmtDate, parts, startOfMonth, type DStr } from './date';
import { fmt } from './money';
import { norm } from './voice';
import { findDate, plain } from './spoken';
import { pendingOccurrences } from './recurrence';
import { cap, categoriesIn, earned, monthlyAverage, nice, periodOf, spent, targetWords, type Period } from './askMore';
import type { Ledger } from './ledger';
import type { Answer } from './assistant';
import type { Tx } from './types';

const clean = (s: string) => norm(s).replace(/[?!.,;:-]/g, ' ').replace(/\s+/g, ' ').trim();
const plural = (n: number, w: string) => `${n} ${w}${n > 1 && !/[sx]$/.test(w) ? 's' : ''}`;
const longDay = (d: DStr) => new Date(`${d}T12:00:00Z`).toLocaleDateString('fr-FR', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });

// ------------------------------------------------------------------ politesse, date, définitions (sans données)
const DEFS: [RegExp, string][] = [
  [/reste a vivre/, 'Le **reste à vivre**, c\'est ce qui reste chaque mois de tes revenus sûrs une fois payées les charges obligatoires (loyer, factures, écolage, dettes). C\'est ce qui sert à vivre : manger, se déplacer, sortir.'],
  [/disponible|ce que je peux depenser/, 'Le **disponible**, c\'est l\'argent que tu peux vraiment dépenser aujourd\'hui : ce que tu as sur tes comptes, moins les paiements prévus avant ton prochain revenu, moins ta réserve de sécurité.'],
  [/tontine/, 'Une **tontine**, c\'est un groupe où chacun verse la même somme à intervalle régulier ; à chaque tour, une personne reçoit tout le pot. FinPilot suit ce que tu as versé et ce qui reste à verser.'],
  [/fonds d'urgence|epargne de precaution|epargne de securite/, 'Le **fonds d\'urgence**, c\'est une épargne mise à part pour les coups durs (maladie, panne, perte de revenu). On conseille souvent l\'équivalent de 3 mois de dépenses.'],
  [/reserve de securite|seuil de securite/, 'La **réserve de sécurité**, c\'est un montant que FinPilot garde toujours de côté dans ses calculs, pour que tu ne finisses jamais à zéro.'],
  [/budget/, 'Un **budget**, c\'est un plafond que tu te fixes pour une catégorie (par exemple 20 000 F par mois pour le maquis). FinPilot te prévient quand tu t\'en approches.'],
  [/creance/, 'Une **créance**, c\'est de l\'argent qu\'on te doit. Une **dette**, c\'est de l\'argent que tu dois.'],
  [/dette/, 'Une **dette**, c\'est de l\'argent que tu dois à quelqu\'un. FinPilot suit ce qui reste à rembourser et les échéances.'],
  [/taux d'epargne/, 'Le **taux d\'épargne**, c\'est la part de tes revenus que tu gardes : (revenus − dépenses) ÷ revenus. 10 % c\'est bien, 20 % c\'est très bien.'],
  [/depenses? (?:fixes?|variables?)|charges? fixes?/, 'Les **dépenses fixes** reviennent chaque mois au même montant (loyer, écolage, abonnements). Les **dépenses variables** changent (zém, maquis, courses) : c\'est là qu\'on peut économiser le plus vite.'],
  [/50 ?30 ?20/, 'La règle **50/30/20** : 50 % des revenus pour les besoins, 30 % pour les envies, 20 % pour l\'épargne et les dettes.'],
  [/mobile money|momo/, 'Le **Mobile Money** (MTN MoMo, Moov Money, Celtiis Cash), c\'est un porte-monnaie sur ton numéro de téléphone. Dans FinPilot, c\'est un compte comme un autre : note-y ce que tu envoies et reçois.'],
  [/inflation/, 'L\'**inflation**, c\'est la hausse générale des prix : avec la même somme, on achète un peu moins chaque année.'],
  [/interet|interets/, 'Les **intérêts**, c\'est ce que coûte un emprunt en plus de la somme empruntée (ou ce que rapporte une épargne).'],
];

export function smallTalk(question: string, ref: DStr): Answer | null {
  const q = clean(question);
  // Salutations, remerciements et autres bonnes manières : voir politeness.ts (appelé avant, dans ask()).
  if (/quel jour (?:on est|sommes nous|est on|nous sommes)|on est (?:le )?quel jour|quelle (?:est la )?date|la date (?:d'aujourd'hui|du jour)|aujourd'hui on est/.test(q)) return { text: [`Nous sommes le **${longDay(ref)}**.`], level: 'info' };
  if (/^(?:c'est quoi|c est quoi|qu'est ce que c'est|qu'est ce qu|que veut dire|ca veut dire quoi|definition|explique(?: moi)?|c'est quoi la difference)\b/.test(q) || /\bveut dire quoi\b/.test(q)) {
    for (const [re, txt] of DEFS) if (re.test(q)) return { text: [txt], level: 'info' };
  }
  return null;
}

// ------------------------------------------------------------------ questions sur les chiffres
function expensesIn(L: Ledger, from: DStr, to: DStr, ids?: string[]): Tx[] {
  return L.s.txs.filter((t) => t.date >= from && t.date <= to && L.classify(t) === 'depense' && (!ids || ids.includes(t.categoryId ?? '')));
}
const catName = (L: Ledger, id?: string) => L.s.categories.find((c) => c.id === id)?.name ?? 'Sans catégorie';
const txLine = (L: Ledger, t: Tx) => `${t.label} : ${fmt(L.txMain(t), L.main)} le ${fmtDate(t.date, 'day')}`;
/** Moyenne mensuelle des revenus sur les 3 derniers mois complets, sinon les revenus prévus. */
function monthlyIncome(L: Ledger): { value: number; how: string } {
  const vals: number[] = [];
  for (let k = 1; k <= 3; k++) { const from = startOfMonth(addMonths(L.ref, -k)); const v = earned(L, from, endOfMonth(from)); if (v) vals.push(v); }
  if (vals.length) return { value: Math.round(vals.reduce((a, b) => a + b, 0) / vals.length), how: `moyenne de ${plural(vals.length, 'mois')} notés` };
  const r = L.resteAVivre();
  return { value: r.totalIncome, how: 'revenus prévus' };
}
/** Ce qu'une catégorie coûte par mois : moyenne des dépenses notées, ou paiement prévu chaque mois (loyer). */
function categoryMonthly(L: Ledger, ids: string[]): number {
  const avg = monthlyAverage(L, ids).avg;
  const ruled = L.activeRules().filter((r) => r.kind === 'expense' && r.categoryId && ids.includes(r.categoryId)).reduce((a, r) => a + L.ruleMonthly(r), 0);
  return Math.max(avg, ruled);
}
function findGoal(L: Ledger, q: string) {
  const live = L.s.goals.filter((g) => !g.archived);
  return live.find((g) => q.includes(norm(g.name))) ?? live.find((g) => norm(g.name).split(' ').some((w) => w.length > 3 && q.includes(w))) ?? (live.length === 1 ? live[0] : undefined);
}
function fraction(q: string): { f: number; label: string } | null {
  if (/arret|supprim|plus du tout|ne plus|\bne \S+ plus\b|zero|stopp/.test(q)) return { f: 1, label: 'en arrêtant complètement' };
  if (/moitie|de 50 ?%|par deux|divise par 2/.test(q)) return { f: 0.5, label: 'de moitié' };
  if (/quart|de 25 ?%/.test(q)) return { f: 0.25, label: 'd\'un quart' };
  if (/tiers/.test(q)) return { f: 1 / 3, label: 'd\'un tiers' };
  const p = q.match(/de (\d{1,2}) ?(?:%|pour ?cent)/);
  if (p) return { f: Number(p[1]) / 100, label: `de ${p[1]} %` };
  const amt = q.match(/de (\d[\d ]*) ?(?:f|francs?|fcfa)?\b/);
  if (amt) return { f: -Number(amt[1].replace(/\s/g, '')), label: `de ${amt[1].trim()} F par mois` };
  if (/reduis|reduisais|diminu|baiss|coup|evit|moins/.test(q)) return { f: 0.25, label: 'd\'un quart' };
  return null;
}
function moneyIn(q: string): number | null {
  const s = q.replace(/(\d)\s(\d{3})\b/g, '$1$2').replace(/(\d)\s(\d{3})\b/g, '$1$2');
  const m = s.match(/(\d+(?:[.,]\d+)?)\s*(mille|k|million|millions)?\b/);
  if (!m) return null;
  const v = Number(m[1].replace(',', '.')) * (m[2] === 'mille' || m[2] === 'k' ? 1000 : m[2]?.startsWith('million') ? 1_000_000 : 1);
  return v >= 100 ? v : null;
}

export function askRich(L: Ledger, question: string): Answer | null {
  const q = clean(question);
  const M = (v: number) => fmt(v, L.main);
  const per: Period = periodOf(q, L.ref);
  const cats = categoriesIn(L, q);
  const analyses = [{ label: 'Voir les analyses', to: '/analyses' }];

  // Combien de jours avant le salaire
  if (/combien de jours? (?:avant|jusqu'(?:au|a)|reste avant|il reste avant)|dans combien de jours?/.test(q) && /salaire|paie|paye|revenu|fin du mois/.test(q)) {
    if (/fin du mois/.test(q)) { const d = diffDays(endOfMonth(L.ref), L.ref); return { text: [`Encore **${plural(d, 'jour')}** avant la fin du mois (${fmtDate(endOfMonth(L.ref), 'long')}).`], level: 'info' }; }
    const nx = L.nextCertainIncome();
    if (!nx) return { text: ['Aucun revenu prévu : ajoute ton salaire comme revenu qui revient chaque mois, et je compterai les jours.'], level: 'info', actions: [{ label: 'Ajouter un revenu prévu', to: '/engagements' }] };
    const d = diffDays(nx.date, L.ref);
    return { text: [`Encore **${plural(d, 'jour')}** avant ${nx.label.toLowerCase()} (${M(nx.amount)}, le ${fmtDate(nx.date, 'long')}).`], level: 'info' };
  }

  // Ce que j'ai économisé / taux d'épargne
  if (/combien (?:j'ai|ai je) (?:economise|epargne|garde|mis de cote)|taux d'epargne|il m'est reste combien|combien il m'est reste|ce que j'ai (?:economise|garde)|j'ai economise combien/.test(q)) {
    const usePer = per.explicit ? per : (earned(L, startOfMonth(L.ref), L.ref) ? per : periodOf('le mois dernier', L.ref));
    const inc = earned(L, usePer.from, usePer.to), out = spent(L, usePer.from, usePer.to).total;
    if (!inc) {
      const lm = periodOf('le mois dernier', L.ref), li = earned(L, lm.from, lm.to), lo = spent(L, lm.from, lm.to).total;
      return { text: [`Aucun revenu noté ${usePer.label} : je ne peux pas dire ce que tu as gardé (dépenses : ${M(out)}).`, ...(li && usePer.label !== lm.label ? [`Le mois dernier : revenus ${M(li)} − dépenses ${M(lo)} = **${M(li - lo)}** ${li - lo >= 0 ? 'gardés' : 'de trop dépensés'}.`] : [])], level: 'info', actions: analyses };
    }
    const rest = inc - out;
    const text = [`${cap(usePer.label)} : revenus ${M(inc)} − dépenses ${M(out)} = **${M(rest)}** ${rest >= 0 ? 'gardés' : 'de trop dépensés'}.`];
    if (inc > 0) { const pct = Math.round((rest / inc) * 100); text.push(`Ton taux d'épargne : **${pct} %**${pct >= 20 ? ' : excellent ! 👏' : pct >= 10 ? ' : bien.' : pct > 0 ? ' : un peu faible, vise 10 %.' : '.'}`); }
    if (!per.explicit && usePer !== per) text.push('(Je prends le mois dernier : ce mois-ci, aucun revenu n\'est encore noté.)');
    return { text, level: rest >= 0 ? 'ok' : 'risque', actions: analyses };
  }

  // Je dépense plus que je gagne ?
  if (/depense plus que (?:je ne |ce que je |je |j'en )?gagne|je gagne (?:plus|moins) que (?:ce que )?je depense|au dessus de mes moyens|vis au dessus|depenses? (?:et|vs|contre|par rapport aux?) revenus|revenus? (?:et|vs|contre) depenses|bilan (?:du mois|mensuel|des derniers mois)|je m'enrichis|je m'appauvris/.test(q)) {
    const rows: string[] = []; let plus = 0, n = 0;
    for (let k = 3; k >= 1; k--) {
      const from = startOfMonth(addMonths(L.ref, -k)), to = endOfMonth(from);
      if (!L.s.txs.some((t) => t.date >= from && t.date <= to)) continue;
      const i = earned(L, from, to), o = spent(L, from, to).total; n++; if (i >= o) plus++;
      rows.push(`• ${fmtDate(from, 'month')} : gagné ${M(i)}, dépensé ${M(o)} → ${i - o >= 0 ? '+' : ''}${M(i - o)}`);
    }
    if (!n) return { text: ['Je n\'ai pas encore un mois complet noté pour comparer ce que tu gagnes et ce que tu dépenses.'], level: 'info' };
    const verdict = plus === n ? '**Non** : chaque mois, tu as gagné plus que tu n\'as dépensé. 👍' : plus === 0 ? '**Oui** : chaque mois, tu as dépensé plus que tu n\'as gagné. ⚠️' : `**Parfois** : ${plus} mois sur ${n}, tu as gardé de l'argent.`;
    const text = [verdict, ...rows];
    if (rows.some((r) => /gagné 0/.test(r))) text.push('Attention : un mois sans revenu noté fausse la comparaison. Note ton salaire chaque mois.');
    return { text, level: plus === n ? 'ok' : plus === 0 ? 'risque' : 'tendu', actions: analyses };
  }

  // Part du salaire / des revenus
  if (/(?:quelle part|quel pourcentage|combien de pour ?cent|quel %|combien de %|part de mon|pourcentage de mon).*(?:salaire|revenus?|paie|argent)|(?:salaire|revenus?) .*(?:part|passe|va) dans/.test(q) && cats) {
    const inc = monthlyIncome(L);
    const c = categoryMonthly(L, cats.ids);
    if (!inc.value) return { text: ['Je ne connais pas encore tes revenus : note ton salaire, et je te donnerai la part.'], level: 'info' };
    const pct = Math.round((c / inc.value) * 100);
    return { text: [`${cap(cats.label)} : environ ${M(nice(c))} par mois, soit **${pct} %** de tes revenus (${M(inc.value)}, ${inc.how}).`, /loyer/.test(cats.ids.join()) ? (pct > 35 ? 'C\'est lourd : on conseille de ne pas dépasser un tiers des revenus pour le logement.' : 'C\'est raisonnable : en dessous d\'un tiers des revenus.') : ''].filter(Boolean), level: 'info', actions: analyses };
  }

  // Dépenses fixes, abonnements, paiements réguliers
  if (/depenses fixes|charges fixes|ce que je (?:paie|paye) chaque mois|mes (?:abonnements|engagements|obligations|charges)|paiements? reguliers?|depenses (?:obligatoires|recurrentes)|qu'est ce qui revient chaque mois/.test(q) && !/^c'est quoi/.test(q)) {
    const rules = L.activeRules().filter((r) => r.kind === 'expense').map((r) => ({ r, m: L.ruleMonthly(r) })).sort((a, b) => b.m - a.m);
    if (!rules.length) return { text: ['Aucune dépense régulière enregistrée. Ajoute ton loyer, l\'écolage ou tes abonnements comme paiements prévus : je les compterai d\'avance.'], level: 'info', actions: [{ label: 'Ajouter un paiement prévu', to: '/engagements' }] };
    const tot = rules.reduce((a, x) => a + x.m, 0);
    const inc = monthlyIncome(L).value;
    return { text: [`Tes dépenses fixes : **${M(tot)} par mois**${inc ? `, soit ${Math.round((tot / inc) * 100)} % de tes revenus` : ''}.`, ...rules.slice(0, 6).map((x) => `• ${x.r.label} : ${M(x.m)}`)], level: 'info', actions: [{ label: 'Voir les engagements', to: '/engagements' }] };
  }

  // D'où vient mon argent
  if (/d'ou vient (?:mon |l')argent|d'ou viennent mes (?:revenus|rentrees)|mes sources de revenus?|sources? de revenus?|qui me (?:paie|donne de l'argent)|mes rentrees d'argent/.test(q)) {
    const from = per.explicit ? per.from : startOfMonth(addMonths(L.ref, -3)), to = per.explicit ? per.to : L.ref;
    const by = new Map<string, number>();
    for (const t of L.s.txs) if (t.date >= from && t.date <= to && L.classify(t) === 'revenu') by.set(t.categoryId ?? '', (by.get(t.categoryId ?? '') ?? 0) + L.txMain(t));
    const tot = [...by.values()].reduce((a, b) => a + b, 0);
    if (!tot) return { text: ['Aucun revenu noté sur cette période. Note ton salaire et tes autres entrées d\'argent, je te dirai d\'où il vient.'], level: 'info' };
    const label = per.explicit ? per.label : 'ces 3 derniers mois';
    return { text: [`Tes revenus ${label} : **${M(tot)}**.`, ...[...by].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([id, v]) => `• ${catName(L, id)} : ${M(v)} (${Math.round((v / tot) * 100)} %)`)], level: 'info', actions: analyses };
  }

  // Salaire reçu sur une période
  if (/salaire/.test(q) && /combien (?:j'ai|ai je) (?:recu|touche|eu)|j'ai (?:recu|touche) combien|mon salaire (?:du|de|en)/.test(q)) {
    const tot = L.s.txs.filter((t) => t.date >= per.from && t.date <= per.to && L.classify(t) === 'revenu' && (t.categoryId === 'salaire' || /salaire|paie/.test(norm(t.label)))).reduce((a, t) => a + L.txMain(t), 0);
    return { text: [`Salaire reçu ${per.label} : **${M(tot)}**.`, ...(tot ? [] : ['Aucun salaire noté sur cette période. S\'il est arrivé, note-le.'])], level: 'info' };
  }

  // Objectifs : quand, combien il manque
  // « Combien mettre par mois pour avoir ma moto en juin ? » : la date dite, sinon celle de l'objectif
  const rate = /\bcombien\b.*\b(?:mettre|epargner|garder|economiser|verser|cotiser)\b.*\bpar (jour|semaine|mois)\b/.exec(q)?.[1];
  const aim = rate && findGoal(L, q);
  if (rate && aim) {
    const missing = Math.max(0, aim.target - L.goalSaved(aim));
    const by = findDate(plain(question), L.ref)?.date ?? aim.deadline;
    if (!missing) return { text: [`**${aim.name}** : c'est déjà atteint, tu as mis ${fmt(L.goalSaved(aim), aim.currency)} de côté.`], level: 'ok' };
    if (by && by > L.ref) {
      const n = Math.max(1, Math.floor(diffDays(by, L.ref) / { jour: 1, semaine: 7, mois: 30.4 }[rate as 'jour']));
      return { text: [`Pour **${aim.name}**, il manque ${fmt(missing, aim.currency)}. D'ici le ${fmtDate(by, 'long')}, mets **${fmt(Math.ceil(missing / n), aim.currency)} par ${rate}**.`], level: 'info', actions: [{ label: 'Voir l\'épargne', to: '/epargne' }] };
    }
    return { text: [`Pour **${aim.name}**, il manque ${fmt(missing, aim.currency)}. Dis-moi pour quelle date, par exemple « combien mettre par mois pour ${aim.name} en juin ».`], level: 'info' };
  }
  if (/objectifs?|il me manque|me manque combien|quand (?:est ce que )?j'aurai (?:ma|mon|mes|l'|la|le)|quand (?:je pourrai|pourrai je) (?:acheter|avoir|m'offrir)|a quel rythme|ou en est mon epargne|mes economies/.test(q) && !/\d/.test(q) && L.s.goals.some((g) => !g.archived)) {
    const g = findGoal(L, q);
    if (!g) {
      return { text: L.s.goals.filter((x) => !x.archived).slice(0, 4).map((x) => `**${x.name}** : ${fmt(L.goalSaved(x), x.currency)} sur ${fmt(x.target, x.currency)}.`), level: 'info', actions: [{ label: 'Voir l\'épargne', to: '/epargne' }] };
    }
    const saved = L.goalSaved(g), missing = Math.max(0, g.target - saved);
    const moves = L.s.goalMoves.filter((m) => m.goalId === g.id && m.date >= startOfMonth(addMonths(L.ref, -3)));
    const pace = Math.round(moves.reduce((a, m) => a + m.amount, 0) / 3);
    const text = [`**${g.name}** : ${fmt(saved, g.currency)} mis de côté sur ${fmt(g.target, g.currency)}. Il manque **${fmt(missing, g.currency)}**.`];
    if (!missing) text.push('Objectif atteint ! 🎉');
    else if (pace > 0) {
      const months = Math.ceil(missing / pace);
      const eta = addMonths(L.ref, months);
      text.push(`Au rythme de ces 3 derniers mois (${fmt(pace, g.currency)} par mois), tu y arriveras vers **${fmtDate(eta, 'month')}** (estimation).`);
      if (g.deadline) {
        const left = Math.max(1, Math.round(diffDays(g.deadline, L.ref) / 30.4));
        const need = Math.ceil(missing / left);
        text.push(eta <= g.deadline ? `C'est avant ta date du ${fmtDate(g.deadline, 'long')}. 👍` : `C'est après ta date du ${fmtDate(g.deadline, 'long')} : il faudrait mettre ${fmt(need, g.currency)} par mois.`);
      }
    } else {
      text.push(g.deadline ? `Rien versé ces 3 derniers mois. Pour le ${fmtDate(g.deadline, 'long')}, il faudrait ${fmt(Math.ceil(missing / Math.max(1, Math.round(diffDays(g.deadline, L.ref) / 30.4))), g.currency)} par mois.` : 'Rien versé ces 3 derniers mois : je ne peux pas estimer quand tu y arriveras.');
    }
    return { text, level: 'info', actions: [{ label: 'Voir l\'épargne', to: '/epargne' }] };
  }

  // Qui me doit / à qui je dois
  const owedToMe = /qui me doit|on me doit|mes creances|qui doit me rembourser|qui ne m'a pas rembourse|ceux qui me doivent/.test(q);
  const iOwe = /a qui je dois|qui je dois rembourser|mes dettes|je dois a qui|liste (?:de )?mes dettes|dettes en retard/.test(q);
  if (owedToMe || iOwe) {
    const list = L.s.debts.filter((d) => !d.archived && d.direction === (owedToMe ? 'creance' : 'dette') && L.debtRemaining(d) > 0);
    if (!list.length) return { text: [owedToMe ? 'Personne ne te doit d\'argent pour l\'instant.' : 'Tu ne dois rien à personne. 🎉'], level: 'ok' };
    const tot = list.reduce((a, d) => a + L.conv(L.debtRemaining(d), d.currency), 0);
    const lines = list.sort((a, b) => (a.dueDate ?? '9').localeCompare(b.dueDate ?? '9')).slice(0, 6).map((d) => {
      const late = d.dueDate && d.dueDate < L.ref;
      return `• ${d.person} : ${fmt(L.debtRemaining(d), d.currency)}${d.dueDate ? (late ? ` — **en retard** depuis le ${fmtDate(d.dueDate, 'long')}` : `, pour le ${fmtDate(d.dueDate, 'long')}`) : ''}`;
    });
    return { text: [owedToMe ? `On te doit **${M(tot)}** en tout :` : `Tu dois **${M(tot)}** en tout :`, ...lines], level: 'info', actions: [{ label: 'Gérer les dettes', to: '/dettes' }] };
  }

  // Budgets : dépassés, en danger
  if (/budgets?/.test(q) && /depasse|explose|en danger|risque|quels? budgets?|mes budgets|tous (?:mes|les) budgets|etat des budgets|ou en sont/.test(q) && !/^c'est quoi/.test(q)) {
    const list = L.s.budgets.filter((b) => b.active);
    if (!list.length) return { text: ['Aucun budget actif. Un budget, c\'est un plafond par catégorie : je te préviens quand tu t\'en approches.'], level: 'info', actions: [{ label: 'Créer un budget', to: '/budgets' }] };
    const day = parts(L.ref).d, len = parts(endOfMonth(L.ref)).d, elapsed = day / len;
    const rows = list.map((b) => ({ b, u: L.budgetUsage(b), name: b.categoryId ? catName(L, b.categoryId) : 'Budget global' }));
    const over = rows.filter((x) => x.u.pct >= 1), risk = rows.filter((x) => x.u.pct < 1 && x.b.period === 'monthly' && x.u.pct > elapsed + 0.15);
    const text = [over.length ? `**${plural(over.length, 'budget')} dépassé${over.length > 1 ? 's' : ''}** : ${over.map((x) => x.name).join(', ')}.` : 'Aucun budget dépassé. 👍'];
    if (risk.length) text.push(`À surveiller (tu vas plus vite que le mois) : ${risk.map((x) => `${x.name} ${Math.round(x.u.pct * 100)} %`).join(', ')}.`);
    text.push(...rows.slice(0, 5).map((x) => `• ${x.name} : ${M(x.u.spent)} sur ${M(x.u.limit)}, reste ${M(x.u.left)}`));
    return { text, level: over.length ? 'risque' : risk.length ? 'tendu' : 'ok', actions: [{ label: 'Voir les budgets', to: '/budgets' }] };
  }

  // Paiements à venir, en retard
  if (/(?:dois|faut|vais|reste a|ai a) payer|a payer|prochains? paiements?|prochaines? (?:factures?|echeances?|depenses prevues)|echeances?|factures? en retard|en retard|impayes?|qu'est ce qui (?:tombe|arrive)/.test(q) && !/combien (?:j'ai|ai je) paye|^c'est quoi/.test(q)) {
    const to = /cette semaine/.test(q) ? addDays(L.ref, 6 - ((new Date(`${L.ref}T12:00:00Z`).getUTCDay() + 6) % 7)) : /demain/.test(q) ? addDays(L.ref, 1) : /fin du mois|ce mois/.test(q) ? endOfMonth(L.ref) : /mois prochain/.test(q) ? endOfMonth(addMonths(L.ref, 1)) : addDays(L.ref, 30);
    const label = /cette semaine/.test(q) ? 'd\'ici dimanche' : /demain/.test(q) ? 'd\'ici demain' : /fin du mois|ce mois/.test(q) ? 'd\'ici la fin du mois' : /mois prochain/.test(q) ? 'd\'ici la fin du mois prochain' : 'dans les 30 prochains jours';
    const pend = pendingOccurrences(L.activeRules().filter((r) => r.kind === 'expense'), L.s.occurrences, L.ref, to, 90, L.ref).sort((a, b) => a.date.localeCompare(b.date));
    const late = pend.filter((p) => p.overdue);
    const onlyLate = /retard|impaye/.test(q);
    const shown = onlyLate ? late : pend;
    if (!shown.length) return { text: [onlyLate ? 'Rien en retard. 👍' : `Rien à payer ${label} parmi tes paiements prévus.`, 'Je ne connais que les paiements que tu as enregistrés comme prévus.'], level: 'ok', actions: [{ label: 'Voir les engagements', to: '/engagements' }] };
    const tot = shown.reduce((a, p) => a + L.conv(p.remaining, L.accCur(p.rule.accountId)), 0);
    return {
      text: [`${onlyLate ? 'En retard' : `À payer ${label}`} : **${M(tot)}** (${plural(shown.length, 'paiement')}).`, ...shown.slice(0, 6).map((p) => `• ${p.rule.label} : ${M(L.conv(p.remaining, L.accCur(p.rule.accountId)))} ${p.overdue ? `— **en retard** depuis le ${fmtDate(p.date, 'long')}` : `le ${fmtDate(p.date, 'day')}`}`)],
      level: late.length ? 'tendu' : 'info', actions: [{ label: 'Voir les engagements', to: '/engagements' }],
    };
  }

  // Comptes : lequel a le plus, totaux par type
  if (/quel compte|mes comptes|tous mes comptes|repartition de mon argent|ou est mon argent|ou se trouve mon argent/.test(q) || /(?:en |sur (?:le |mon |mes )?)(?:mobile money|momo|banque|especes|cash)s? (?:au total|en tout)|total (?:mobile money|momo|banque|especes)/.test(q)) {
    const live = L.personalAccounts;
    const type = /mobile money|momo/.test(q) && /total|en tout/.test(q) ? 'mobile' : /banque/.test(q) && /total|en tout/.test(q) ? 'banque' : /especes|cash/.test(q) && /total|en tout/.test(q) ? 'especes' : null;
    const sel = type ? live.filter((a) => a.type === type) : live;
    const rows = sel.map((a) => ({ a, v: L.balanceMain(a.id) })).sort((x, y) => y.v - x.v);
    const tot = rows.reduce((s, r) => s + r.v, 0);
    const head = type ? `En ${type === 'mobile' ? 'Mobile Money' : type === 'banque' ? 'banque' : 'espèces'}, tu as **${M(tot)}** en tout.` : `Ton argent (${M(tot)}) est surtout sur **${rows[0]?.a.name ?? '?'}**.`;
    return { text: [head, ...rows.slice(0, 6).map((r) => `• ${r.a.name} : ${M(r.v)}${!r.a.liquid ? ' (épargne)' : ''}`), 'Ce sont les soldes calculés avec ce que tu as noté, pas ceux de ton opérateur ou de ta banque.'], level: 'info', actions: [{ label: 'Voir les comptes', to: '/comptes' }] };
  }

  // Et si je réduisais / arrêtais…
  if (/^(?:et )?si (?:je |j')(?:reduis|reduisais|diminue|diminuais|coupe|coupais|arrete|arretais|supprime|supprimais|evite|evitais|divise|divisais|baisse|baissais|depense moins|depensais moins|ne (?:prends|prenais|vais|allais) plus)/.test(q) || /combien (?:j'economise|je gagne|je garde|j'economiserais|je garderais) (?:si|en)/.test(q)) {
    if (!cats) return { text: ['Dis-moi quelle dépense : par exemple « si je réduis le maquis de moitié » ou « si j\'arrête le zém ».'], level: 'info' };
    const base = Math.max(categoryMonthly(L, cats.ids), 1);
    const fr = fraction(q) ?? { f: 0.25, label: 'd\'un quart' };
    const save = fr.f < 0 ? Math.min(base, -fr.f) : base * fr.f;
    const text = [`${cap(cats.label)} te coûte environ ${M(nice(base))} par mois. ${fr.f === 1 ? 'En arrêtant complètement' : `En réduisant ${fr.label}`}, tu gardes **${M(nice(save))} par mois**, soit **${M(nice(save * 12))} par an**.`];
    const g = L.s.goals.find((x) => !x.archived && L.goalSaved(x) < x.target);
    if (g && save > 0) { const m = Math.ceil((g.target - L.goalSaved(g)) / save); text.push(`Mis de côté pour « ${g.name} », cela suffirait à l'atteindre en ${plural(m, 'mois')}.`); }
    text.push('Calculé sur tes dépenses des derniers mois : c\'est une estimation.');
    return { text, level: 'info', actions: [{ label: 'Créer un budget', to: '/budgets' }] };
  }

  // En combien de temps pour avoir X
  if (/en combien de (?:temps|mois)|combien de (?:temps|mois) (?:pour|avant de|il me faut pour|faut il pour)|quand (?:est ce que )?(?:j'aurai|je vais avoir|j'arriverai a avoir)/.test(q) && moneyIn(q)) {
    const target = moneyIn(q)!;
    const inc = monthlyIncome(L).value;
    const out = monthlyAverage(L).avg + L.activeRules().filter((r) => r.kind === 'expense').reduce((a, r) => a + L.ruleMonthly(r), 0) * (monthlyAverage(L).months ? 0 : 1);
    const surplus = inc - Math.max(out, monthlyAverage(L).avg);
    if (surplus <= 0) return { text: [`Au rythme actuel, tu ne gardes rien à la fin du mois (revenus ${M(inc)}, dépenses ${M(Math.max(out, monthlyAverage(L).avg))}) : je ne peux pas te dire quand tu auras ${M(target)}.`, 'Il faut d\'abord dépenser moins ou gagner plus.'], level: 'risque', suggestions: ['Où je peux couper pour économiser ?'] };
    const months = Math.ceil(target / surplus);
    return { text: [`En gardant ce qui te reste chaque mois (environ ${M(nice(surplus))}), tu auras ${M(target)} en **${plural(months, 'mois')}**, vers ${fmtDate(addMonths(L.ref, months), 'month')}.`, 'C\'est une estimation, calculée sur tes revenus et dépenses des derniers mois. Les imprévus peuvent la décaler.'], level: 'info', actions: [{ label: 'Créer un objectif', to: '/epargne' }] };
  }

  // Tontine : total versé depuis le début
  if (/tontine|cotisation/.test(q) && /depuis le debut|en tout|au total|combien j'ai (?:verse|cotise|donne|mis)|j'ai (?:verse|cotise) combien/.test(q)) {
    const list = L.s.cotisations.filter((c) => !c.archived);
    if (!list.length) return null;
    return {
      text: list.slice(0, 3).map((c) => {
        const mine = c.myParticipantId;
        const paid = L.s.cotisPayments.filter((p) => p.cotisationId === c.id && (!mine || p.participantId === mine)).reduce((a, p) => a + p.amount, 0);
        const periods = c.freq === 'monthly' ? Math.max(1, (parts(L.ref).y - parts(c.startDate).y) * 12 + parts(L.ref).m - parts(c.startDate).m + 1) : 0;
        const due = periods * c.amount;
        return `**${c.name}** : tu as versé **${fmt(paid, c.currency)}** depuis le ${fmtDate(c.startDate, 'long')}${due ? `. Attendu : ${fmt(due, c.currency)} (${plural(periods, 'mois')})${due > paid ? `, il reste ${fmt(due - paid, c.currency)} à rattraper` : ', tu es à jour 👍'}` : ''}.`;
      }),
      level: 'info', actions: [{ label: 'Voir les cotisations', to: '/argent?v=tontines' }],
    };
  }

  // Quelle catégorie a le plus augmenté / baissé
  if (/(?:quelle|quelles) categories?|qu'est ce qui a (?:le plus )?(?:augmente|baisse|change)|ou j'ai (?:le plus )?(?:augmente|depense plus)|ce qui a (?:augmente|baisse|change)|ce qui change/.test(q)) {
    const a = startOfMonth(addMonths(L.ref, -1)), b = startOfMonth(addMonths(L.ref, -2));
    const now = L.expenseByCategory(a, endOfMonth(a)), before = L.expenseByCategory(b, endOfMonth(b));
    const ids = new Set([...now.keys(), ...before.keys()]);
    const diffs = [...ids].map((id) => ({ id, d: (now.get(id) ?? 0) - (before.get(id) ?? 0) })).filter((x) => x.d !== 0).sort((x, y) => y.d - x.d);
    if (!diffs.length) return { text: ['Pas assez de mois complets notés pour comparer.'], level: 'info' };
    const up = diffs.filter((x) => x.d > 0).slice(0, 2), down = diffs.filter((x) => x.d < 0).slice(-2).reverse();
    return { text: [`Entre ${fmtDate(b, 'month')} et ${fmtDate(a, 'month')} :`, ...up.map((x) => `• ${catName(L, x.id)} : **+${M(x.d)}** ⚠️`), ...down.map((x) => `• ${catName(L, x.id)} : ${M(x.d)} 👍`)], level: 'info', actions: analyses };
  }

  // Coût par an d'une catégorie
  if (cats && /par an|sur un an|chaque annee|a l'annee|sur l'annee|par annee/.test(q) && /coute|depense|paye|combien/.test(q)) {
    const m = categoryMonthly(L, cats.ids);
    return { text: [`${cap(cats.label)} : environ ${M(nice(m))} par mois, soit **${M(nice(m * 12))} par an** (estimation sur tes derniers mois).`], level: 'info', actions: analyses };
  }

  // Plus grosse / plus petite dépense
  if (/(?:plus|moins) (?:grosse|grande|grosses|importante|chere|petite|petites) depenses?|depenses? la plus (?:grosse|chere|importante|petite)|plus gros achat|plus petit achat/.test(q)) {
    const small = /petite|petit|moins chere|moins grosse/.test(q);
    const sort = (xs: Tx[]) => xs.sort((a, b) => (small ? L.txMain(a) - L.txMain(b) : L.txMain(b) - L.txMain(a)));
    let list = sort(expensesIn(L, per.from, per.to, cats?.ids));
    let label = per.label;
    // Rien ce mois-ci et aucune période demandée : on regarde les 3 derniers mois.
    if (!list.length && !per.explicit) { list = sort(expensesIn(L, startOfMonth(addMonths(L.ref, -3)), L.ref, cats?.ids)); label = 'ces 3 derniers mois'; }
    if (!list.length) return { text: [`Aucune dépense notée ${label}${cats ? ` pour ${cats.label}` : ''}.`], level: 'info' };
    const top = list[0];
    return { text: [`Ta ${small ? 'plus petite' : 'plus grosse'} dépense ${label}${cats ? ` (${cats.label})` : ''} : **${top.label}, ${M(L.txMain(top))}** le ${fmtDate(top.date, 'long')} (${catName(L, top.categoryId)}).`, ...(small ? [] : list.slice(1, 3).map((t) => `Ensuite : ${txLine(L, t)}`))], level: 'info', actions: [{ label: 'Voir les opérations', to: '/transactions' }] };
  }

  // Combien de fois
  const countAsked = /combien de fois|nombre de (?:fois|depenses|operations)|combien d'operations|combien de depenses/.test(q) || (!!cats && /^combien de (?!temps|jours?|mois|francs?|f\b|fcfa|argent)/.test(q) && !/depens|argent/.test(q));
  if (countAsked) {
    const target = !cats ? targetWords(q) : null;
    const list = expensesIn(L, per.from, per.to, cats?.ids).filter((t) => !target || norm(`${t.label} ${t.payee ?? ''}`).includes(target));
    const tot = list.reduce((a, t) => a + L.txMain(t), 0);
    const what = cats ? cats.label : target ? `« ${target} »` : 'dépenses';
    return { text: [`${cap(what)} ${per.label} : **${plural(list.length, 'fois')}**, pour ${M(tot)}${list.length ? ` (en moyenne ${M(Math.round(tot / list.length))} à chaque fois)` : ''}.`], level: 'info', actions: [{ label: 'Voir les opérations', to: '/transactions' }] };
  }

  // Dernière fois / dernières dépenses
  if (/derniere fois|quand (?:ai je|est ce que j'ai|j'ai) (?:paye|achete|depense|pris|mis|recu|touche|fait)|ma derniere depense|mes dernieres depenses|derniere operation|dernier achat|derniers achats/.test(q)) {
    const target = !cats ? targetWords(q) ?? q.match(/(?:paye|achete|pris|recu|touche) (?:la |le |les |l'|du |de la |des |mon |ma )?([\p{L}'-]{3,})/u)?.[1] ?? null : null;
    const pool = L.s.txs.filter((t) => t.date <= L.ref && (L.classify(t) === 'depense' || /recu|touche/.test(q)))
      .filter((t) => (cats ? cats.ids.includes(t.categoryId ?? '') : target ? norm(`${t.label} ${t.payee ?? ''} ${catName(L, t.categoryId)}`).includes(target) : true))
      .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt));
    if (!pool.length) {
      // Un paiement prévu (loyer, écolage) n'est pas forcément noté comme opération.
      const rule = L.activeRules().find((r) => r.kind === 'expense' && ((cats && r.categoryId && cats.ids.includes(r.categoryId)) || (target && norm(r.label).includes(target))));
      const next = rule ? pendingOccurrences([rule], L.s.occurrences, L.ref, addDays(L.ref, 62), 62, L.ref)[0] : undefined;
      const txt = [target || cats ? `Je ne trouve aucune opération ${cats ? cats.label : `« ${target} »`} notée.` : 'Aucune dépense notée pour l\'instant.'];
      if (rule) txt.push(`${rule.label} est prévu chaque mois (${M(L.ruleMonthly(rule))})${next ? `, prochain paiement ${next.overdue ? `**en retard** depuis le ${fmtDate(next.date, 'long')}` : `le ${fmtDate(next.date, 'long')}`}` : ''}. Quand tu le payes, marque-le comme payé pour que je le sache.`);
      return { text: txt, level: 'info' };
    }
    if (!cats && !target) return { text: ['Tes dernières dépenses :', ...pool.slice(0, 4).map((t) => `• ${txLine(L, t)}`)], level: 'info', actions: [{ label: 'Voir les opérations', to: '/transactions' }] };
    const t = pool[0], d = diffDays(L.ref, t.date);
    return { text: [`Dernière fois : **${t.label}, ${M(L.txMain(t))}** le ${fmtDate(t.date, 'long')} (${d === 0 ? "aujourd'hui" : d === 1 ? 'hier' : `il y a ${d} jours`}).`], level: 'info', actions: [{ label: 'Voir les opérations', to: '/transactions' }] };
  }

  // Jour le plus cher
  if (/quel jour .*(?:plus|moins) depense|jour (?:le plus|ou j'ai le plus) (?:cher|depense)|journee la plus chere/.test(q)) {
    const by = new Map<string, number>();
    for (const t of expensesIn(L, per.from, per.to, cats?.ids)) by.set(t.date, (by.get(t.date) ?? 0) + L.txMain(t));
    if (!by.size) return { text: [`Aucune dépense notée ${per.label}.`], level: 'info' };
    const least = /moins/.test(q);
    const [d, v] = [...by].sort((a, b) => (least ? a[1] - b[1] : b[1] - a[1]))[0];
    const big = expensesIn(L, d, d, cats?.ids).sort((a, b) => L.txMain(b) - L.txMain(a))[0];
    return { text: [`Le jour où tu as ${least ? 'le moins' : 'le plus'} dépensé ${per.label} : **${longDay(d)}**, ${M(v)}.`, big ? `Surtout : ${big.label} (${M(L.txMain(big))}).` : ''].filter(Boolean), level: 'info' };
  }

  // Moyenne par jour / par semaine (ce que je dépense, pas ce que je peux dépenser)
  if (/(?:par|chaque|tous les) (?:jour|jours|semaine|semaines)/.test(q) && /je depense|j'ai depense|depenses? (?:moyennes?|en moyenne)|en moyenne|ca me coute|me coute/.test(q) && !/peux|puis|reste|jusqu|droit|devrais/.test(q)) {
    const week = /semaine/.test(q);
    const from = addDays(L.ref, -29);
    const s = spent(L, from, L.ref, cats?.ids).total;
    const daily = s / 30;
    return { text: [`Sur les 30 derniers jours, tu dépenses en moyenne **${M(nice(week ? daily * 7 : daily))} par ${week ? 'semaine' : 'jour'}**${cats ? ` pour ${cats.label}` : ''}.`, `(${M(s)} en 30 jours${week ? '' : `, soit ${M(nice(daily * 7))} par semaine`}.)`], level: 'info', fresh: true, actions: analyses };
  }

  return null;
}
