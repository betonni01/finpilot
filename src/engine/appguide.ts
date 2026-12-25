/**
 * Réponses sur tout ce que l'application contient : chaque écran, et les chiffres réels qui s'y trouvent.
 * Rien n'est inventé : sans donnée, on explique le fonctionnement.
 */
import { addDays, endOfMonth, fmtDate, startOfMonth } from './date';
import { fmt } from './money';
import { pendingOccurrences } from './recurrence';
import { computeAlerts } from './insights';
import { norm } from './voice';
import type { Ledger } from './ledger';
import { staleNote } from './limits';
import type { Answer } from './assistant';
import type { Account, Debt } from './types';

const howTo = (q: string) => /(comment|c'est quoi|qu'est ce|a quoi (ca |ça )?sert|explique|ca marche|pour quoi|a quoi tu sers)/.test(q);

/** « MoMo », « Moov », « espèces », « la banque » désignent un compte même si son nom est différent. */
function aliasOf(q: string, a: { name: string; type: string; archived: boolean }, all: { type: string; archived: boolean }[]): boolean {
  const n = norm(a.name);
  if (a.type === 'mobile') {
    const op = q.match(/\b(momo|mtn|moov|flooz|celtiis|wave|orange money)\b/)?.[1];
    if (!op) return false;
    return op === 'momo' ? /mtn|momo/.test(n) || all.filter((x) => x.type === 'mobile' && !x.archived).length === 1 : n.includes(op === 'flooz' ? 'moov' : op);
  }
  if (a.type === 'especes') return /\b(?:especes|cash|liquide|en poche|sur moi)\b/.test(q);
  if (a.type === 'banque') return /\b(?:a la banque|en banque|compte bancaire)\b/.test(q) && all.filter((x) => x.type === 'banque' && !x.archived).length === 1;
  return false;
}
function hasName(q: string, name: string): boolean {
  const n = norm(name);
  if (n.length < 3) return false;
  const i = q.indexOf(n);
  if (i < 0) return false;
  const before = i === 0 || /\s/.test(q[i - 1]);
  const after = i + n.length === q.length || /[\s,.?]/.test(q[i + n.length]);
  return before && after;
}

const FREQ: Record<string, string> = { once: 'une fois', daily: 'par jour', weekly: 'par semaine', monthly: 'par mois', quarterly: 'par trimestre', yearly: 'par an' };
const ACC: Record<string, string> = { banque: 'compte bancaire', epargne: 'épargne', especes: 'espèces', mobile: 'mobile money', portefeuille: 'portefeuille', pro: 'compte professionnel', autre: 'compte' };
const PROJ: Record<string, string> = { idee: 'idée', en_cours: 'en cours', suspendu: 'suspendu', termine: 'terminé' };
const KIND: Record<string, string> = { income: 'revenu', expense: 'dépense', transfer: 'transfert', debt_borrow: 'emprunt', debt_repay: 'remboursement', loan_out: 'prêt', loan_back: 'remboursement reçu' };

function moneyLine(L: Ledger, minor: number, cur: string): string {
  const own = fmt(minor, cur);
  return cur === L.main ? own : `${own} (${fmt(L.conv(minor, cur), L.main)})`;
}

function accountLine(L: Ledger, a: Account): string {
  const bal = L.balances.get(a.id) ?? 0;
  const kind = ACC[a.type] ?? 'compte';
  const extra = !a.liquid && !a.projectId ? ' Cette épargne n\'entre pas dans le disponible.' : a.projectId ? ' Compte rattaché à un projet.' : '';
  const stale = staleNote(L, a.id, 14);
  return `${a.name} (${kind}) : **${moneyLine(L, bal, a.currency)}**.${extra}${stale ? ` ${stale}` : ''}`;
}

function debtLine(L: Ledger, d: Debt): string {
  const rem = L.debtRemaining(d);
  const who = d.direction === 'dette' ? `Tu dois **${moneyLine(L, rem, d.currency)}** à ${d.person}` : `${d.person} te doit **${moneyLine(L, rem, d.currency)}**`;
  return d.dueDate ? `${who}, échéance le ${fmtDate(d.dueDate, 'long')}.` : `${who}.`;
}

export function answerApp(L: Ledger, qRaw: string, scope: 'entity' | 'topic' = 'topic'): Answer | null {
  const q = norm(qRaw).replace(/\bau courant\b/g, ' ');
  const how = howTo(q);
  const noData = !L.s.accounts.length;
  const M = (v: number) => fmt(v, L.main);
  const link = (label: string, to: string) => [{ label, to }];

  const accounts = L.s.accounts.filter((a) => !a.archived && (hasName(q, a.name) || aliasOf(q, a, L.s.accounts))).sort((a, b) => b.name.length - a.name.length);
  if (!noData && accounts.length && /(solde|compte|\bsur\b|du |de mon|dessus|quoi|quel|combien|reste|il y a)/.test(q)) {
    return { text: accounts.slice(0, 3).map((a) => accountLine(L, a)), level: 'info', actions: link('Voir les comptes', '/comptes') };
  }
  const projects = L.s.projects.filter((p) => !p.archived && hasName(q, p.name)).sort((a, b) => b.name.length - a.name.length);
  if (!noData && projects.length) {
    return {
      text: projects.slice(0, 2).map((p) => {
        const st = L.projectStats(p);
        return `**${p.name}** (${PROJ[p.status] ?? p.status}) : trésorerie ${fmt(st.treasury, p.currency)}, dépenses ${fmt(st.expenses, p.currency)}, reste de budget ${fmt(st.budgetLeft, p.currency)}.`;
      }),
      level: 'info', actions: link('Voir les projets', '/projets'),
    };
  }
  const people = L.s.debts.filter((d) => !d.archived && hasName(q, d.person));
  if (!noData && people.length && /(dois|dette|creance|pret|rembours|combien|quoi|quel|situation)/.test(q)) {
    return { text: people.slice(0, 3).map((d) => debtLine(L, d)), level: 'info', actions: link('Gérer les dettes', '/dettes') };
  }
  const goals = L.s.goals.filter((g) => !g.archived && hasName(q, g.name));
  if (!noData && goals.length) {
    return {
      text: goals.slice(0, 3).map((g) => {
        const saved = L.goalSaved(g);
        return `**${g.name}** : ${fmt(saved, g.currency)} mis de côté sur ${fmt(g.target, g.currency)}${g.deadline ? `, pour le ${fmtDate(g.deadline, 'long')}` : ''}.`;
      }),
      level: 'info', actions: link('Voir l\'épargne', '/epargne'),
    };
  }
  const liveCotis = L.s.cotisations.filter((c) => !c.archived);
  const byName = liveCotis.filter((c) => hasName(q, c.name));
  // « ma tontine », « ma cotisation » : s'il n'y en a qu'une ou deux, ce sont elles.
  const cotis = byName.length ? byName : /\b(?:ma|mes|la|les|notre) (?:tontines?|cotisations?|associations?)\b/.test(q) && liveCotis.length <= 2 ? liveCotis : [];
  if (!noData && cotis.length) {
    return { text: cotis.slice(0, 2).map((c) => cotisLine(L, c)), level: 'info', actions: link('Voir les cotisations', '/cotisations') };
  }
  const cats = L.s.categories.filter((c) => !c.archived && c.name.length >= 3 && hasName(q, c.name));
  if (!noData && cats.length && /(depense|budget|categorie|combien|pour|mois)/.test(q)) {
    const from = startOfMonth(L.ref), to = endOfMonth(L.ref);
    const by = L.expenseByCategory(from, to);
    return {
      text: cats.slice(0, 3).map((c) => `**${c.name}** ce mois : ${M(by.get(c.id) ?? 0)}${c.essential ? ' (dépense essentielle)' : ''}.`),
      level: 'info', actions: link('Voir les analyses', '/analyses'),
    };
  }
  if (scope === 'entity') return null;

  const topics: { re: RegExp; to: string; label: string; explain: string; data?: () => string[] }[] = [
    { re: /coffre|phrase secrete|chiffrement|code pin|verrou/, to: '/parametres', label: 'Paramètres', explain: 'Le coffre chiffre toutes tes données sur cet appareil avec ta phrase secrète (AES-256-GCM). Le code PIN ne la remplace pas : il s\'ajoute après.' },
    { re: /synchron|sauvegarde en ligne|serveur|cloud/, to: '/parametres', label: 'Synchronisation', explain: 'La synchronisation est facultative. Tes enregistrements partent chiffrés : le serveur ne voit ni les montants, ni les libellés, ni les documents.' },
    { re: /assistant vocal|reconnaissance|micro|voix/, to: '/parametres', label: 'Voix', explain: 'À la voix, une opération (« j\'ai payé 2 000 francs de transport ») se confirme avant d\'être enregistrée. Une question est répondue avec tes chiffres.' },
    { re: /taux|devises?|parite|conversion/, to: '/parametres', label: 'Devises', explain: `La devise principale est ${L.main}. Un taux manquant compte pour zéro dans les totaux : il se met à jour dans Paramètres.`, data: () => rates(L) },
    { re: /seuil|reserve de securite/, to: '/parametres', label: 'Paramètres', explain: 'La réserve de sécurité est retirée du disponible, pour ne pas tout dépenser.', data: () => [`Réserve de sécurité : **${M(L.s.settings.safetyThreshold)}**. Verrouillage automatique : ${L.s.settings.autoLockMin ? L.s.settings.autoLockMin + ' min' : 'désactivé'}.`] },
    { re: /rappel|notification/, to: '/parametres', label: 'Paramètres', explain: 'Les rappels signalent les échéances à venir.', data: () => [`Rappels ${L.s.settings.notifications ? 'activés' : 'coupés'}, fenêtre de ${L.s.settings.reminderDays} jour(s).`] },
    { re: /\bexport|\bimporte|sauvegarde|\brestaure[rz]?\b|restauration/, to: '/parametres', label: 'Paramètres', explain: 'Dans Paramètres, exporte une sauvegarde JSON (avec ou sans documents) et restaure-la sur un autre appareil. La phrase secrète reste nécessaire pour lire le coffre.' },
    { re: /document|justificatif|piece jointe|facture scan/, to: '/documents', label: 'Documents', explain: 'Les documents sont des justificatifs chiffrés, liés à une opération, une dette, un projet, une cotisation ou un objectif.' },
    { re: /journal|historique des modif|audit/, to: '/journal', label: 'Journal', explain: 'Le journal garde la trace des créations, modifications et suppressions sur cet appareil.' },
    { re: /simulation|simulateur|et si/, to: '/simulations', label: 'Simulations', explain: 'Une simulation teste un achat sans rien enregistrer. Dis « simule un téléphone à 900 euros en 3 fois ».' },
    { re: /planification|projection|prevision|scenario/, to: '/planification', label: 'Planification', explain: 'La planification projette le solde jour par jour, en scénario optimiste, réaliste et pessimiste. Les revenus incertains ne comptent qu\'en optimiste.' },
    { re: /centre de decision|decision|etaler|etalement/, to: '/decision', label: 'Décisions', explain: 'Décisions étale plusieurs opérations dans le temps, pour éviter de passer sous ta réserve.' },
    { re: /analyses?|statistiques|graphiques/, to: '/analyses', label: 'Analyses', explain: 'Les analyses montrent l\'évolution des revenus, des dépenses et des catégories, à partir des opérations enregistrées.' },
    { re: /budget/, to: '/budgets', label: 'Budgets', explain: 'Un budget plafonne une catégorie sur la semaine, le mois ou l\'année. L\'application prévient aux seuils que tu as choisis.', data: () => budgets(L, M) },
    { re: /echeance|engagement|abonnement|facture recurrente|prochaine/, to: '/engagements', label: 'Factures et revenus', explain: 'Un engagement est une opération prévue (loyer, revenu, abonnement). Il alimente le calendrier et le disponible.', data: () => upcoming(L, M) },
    { re: /calendrier|agenda/, to: '/calendrier', label: 'Calendrier', explain: 'Le calendrier affiche les engagements jour par jour, y compris ceux en retard ou payés en partie.', data: () => upcoming(L, M) },
    { re: /cotisation|tontine|association/, to: '/cotisations', label: 'Cotisations', explain: 'Une cotisation suit un groupe (tontine, famille, association). L\'organisateur note les versements et peut donner un lien : les autres comptes voient la grille, sans pouvoir la modifier. Celui qui a versé signe, l\'organisateur aussi, puis il clôture le tour.', data: () => { const list = L.s.cotisations.filter((c) => !c.archived); return list.length ? list.slice(0, 4).map((c) => cotisLine(L, c)) : ['Aucune cotisation en cours.']; } },
    { re: /objectif|fonds d'urgence/, to: '/epargne', label: 'Épargne', explain: 'Un objectif d\'épargne a une cible. L\'argent sur un compte non liquide n\'entre pas dans le disponible.', data: () => goalsList(L) },
    { re: /creance/, to: '/dettes', label: 'Créances', explain: 'Une créance est de l\'argent qu\'on te doit. Elle augmente le patrimoine, pas le disponible, tant qu\'elle n\'est pas encaissée. Tu peux inviter l\'autre personne : à chaque remboursement, elle est prévenue dans son compte et vous signez tous les deux.', data: () => { const list = L.s.debts.filter((d) => !d.archived && d.direction === 'creance' && L.debtRemaining(d) > 0); return list.length ? list.slice(0, 4).map((d) => debtLine(L, d)) : ['Aucune créance en cours.']; } },
    { re: /projet/, to: '/projets', label: 'Projets', explain: 'Un projet a son budget et ses comptes. Un apport personnel sort de tes finances sans compter comme une dépense de vie.', data: () => projectList(L) },
    { re: /souhait|liste d'achat/, to: '/simulations', label: 'Simulations', explain: 'Un souhait est un achat envisagé, avec un prix, sans être encore une opération.', data: () => wishes(L) },
    { re: /revenu|salaire|rentre|entree d'argent/, to: '/transactions', label: 'Transactions', explain: 'Les revenus sont les opérations et les règles d\'entrée d\'argent. Seuls les revenus certains comptent dans le reste à vivre.', data: () => [`Revenus encaissés ce mois : **${M(L.incomeBetween(startOfMonth(L.ref), endOfMonth(L.ref)))}**.`] },
    { re: /derniere|dernier|historique|operations recentes|qu'est ce que j'ai fait/, to: '/transactions', label: 'Transactions', explain: 'Les transactions sont les opérations datées : dépenses, revenus, transferts, dettes.', data: () => recent(L) },
    { re: /alerte|probleme|decouvert|en retard|quoi de neuf|fais le point/, to: '/', label: 'Tableau de bord', explain: 'Le tableau de bord résume le disponible, les alertes et les échéances proches.', data: () => briefing(L, M) },
    { re: /mes comptes|liste des comptes|quels comptes|tous les comptes/, to: '/comptes', label: 'Comptes', explain: 'Chaque compte (banque, espèces, mobile money, épargne) a son solde et sa devise. Seuls les comptes liquides personnels entrent dans le disponible.', data: () => accountList(L) },
    { re: /finpilot|l'application|l application|cette application|que peux tu|qu'est ce que tu (sais|peux)|a quoi tu sers|comment tu fonctionnes/, to: '/assistant', label: 'Assistant', explain: 'Je réponds à partir de tes données : comptes, disponible, dettes, budgets, échéances, épargne, projets, cotisations, prévisions. Je peux aussi expliquer chaque écran, le coffre et la synchronisation.' },
  ];

  for (const topic of topics) {
    if (!topic.re.test(q)) continue;
    const live = !noData && topic.data ? topic.data() : [];
    if (how) return { text: [topic.explain, ...live].slice(0, 4), level: 'info', actions: link(topic.label, topic.to) };
    if (live.length) return { text: live.slice(0, 4), level: 'info', actions: link(topic.label, topic.to) };
    if (!noData || /coffre|synchron|vocal|micro|voix|finpilot|application|document|journal|simulation|explique/.test(q)) {
      return { text: [topic.explain], level: 'info', actions: link(topic.label, topic.to) };
    }
    return null;
  }

  if (how && /depense|operation|transaction/.test(q)) {
    return { text: ['Pour noter une dépense, dis « j\'ai payé 2 000 francs de transport », ou saisis-la dans Transactions. Rien n\'est enregistré sans ta confirmation.'], level: 'info', actions: link('Transactions', '/transactions') };
  }
  if (how && /compte/.test(q)) {
    return { text: ['Un compte se crée dans Comptes : nom, type, devise et solde de départ. Décoche « liquide » pour une épargne qui ne doit pas gonfler le disponible.'], level: 'info', actions: link('Comptes', '/comptes') };
  }
  return null;
}

function rates(L: Ledger): string[] {
  if (!L.s.rates.length) return [`Aucun taux enregistré en plus de ${L.main}.`];
  return L.s.rates.slice(0, 4).map((r) => {
    if (!r.rate) return `${r.currency} : taux manquant, ces montants comptent pour zéro.`;
    const per = 1 / r.rate;
    const shown = per >= 10 ? per.toLocaleString('fr-FR', { maximumFractionDigits: 2 }) : r.rate.toLocaleString('fr-FR', { maximumFractionDigits: 4 });
    return per >= 10 ? `1 ${L.main} = ${shown} ${r.currency}.` : `1 ${r.currency} = ${shown} ${L.main}.`;
  });
}

function budgets(L: Ledger, M: (n: number) => string): string[] {
  const list = L.s.budgets.filter((b) => b.active);
  if (!list.length) return ['Aucun budget actif. Un budget plafonne une catégorie sur la semaine, le mois ou l\'année.'];
  return list.slice(0, 4).map((b) => {
    const u = L.budgetUsage(b);
    const name = b.categoryId ? L.s.categories.find((c) => c.id === b.categoryId)?.name ?? 'Catégorie' : 'Budget global';
    return `Budget **${name}** : ${M(u.spent)} dépensés sur ${M(u.limit)} (${Math.round(u.pct * 100)} %), reste ${M(u.left)}.`;
  });
}

function upcoming(L: Ledger, M: (n: number) => string): string[] {
  const pend = pendingOccurrences(L.activeRules(), L.s.occurrences, L.ref, addDays(L.ref, 31), 60, L.ref)
    .sort((a, b) => a.date.localeCompare(b.date) || a.rule.label.localeCompare(b.rule.label));
  if (!pend.length) return ['Aucune échéance sur les 31 prochains jours.'];
  return pend.slice(0, 4).map((p) => {
    const when = p.overdue ? `en retard depuis le ${fmtDate(p.date, 'long')}` : `le ${fmtDate(p.date, 'long')}`;
    return `${p.rule.label} : ${M(L.conv(p.remaining, L.accCur(p.rule.accountId)))} ${when}.`;
  });
}

function goalsList(L: Ledger): string[] {
  const list = L.s.goals.filter((g) => !g.archived);
  if (!list.length) return [`Épargne sur les comptes : ${fmt(L.totalSavings(), L.main)}. Aucun objectif nommé.`];
  return list.slice(0, 4).map((g) => `**${g.name}** : ${fmt(L.goalSaved(g), g.currency)} sur ${fmt(g.target, g.currency)}.`);
}

function projectList(L: Ledger): string[] {
  const list = L.s.projects.filter((p) => !p.archived);
  if (!list.length) return ['Aucun projet. Un projet isole un budget et des comptes hors de la vie quotidienne.'];
  return list.slice(0, 3).map((p) => {
    const st = L.projectStats(p);
    return `**${p.name}** (${PROJ[p.status]}) : trésorerie ${fmt(st.treasury, p.currency)}, reste de budget ${fmt(st.budgetLeft, p.currency)}.`;
  });
}

function wishes(L: Ledger): string[] {
  const list = L.s.wishes.filter((w) => w.status === 'envie' || w.status === 'planifie');
  if (!list.length) return ['Aucun souhait en cours.'];
  return list.slice(0, 4).map((w) => `${w.name} : ${fmt(w.price, w.currency)} (${w.status === 'envie' ? 'envie' : 'planifié'}).`);
}

function recent(L: Ledger): string[] {
  const txs = [...L.s.txs].sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt)).slice(0, 4);
  if (!txs.length) return ['Aucune opération enregistrée.'];
  return txs.map((t) => `${fmtDate(t.date, 'day')} · ${t.label} · ${KIND[t.kind] ?? t.kind} ${moneyLine(L, t.amount, L.accCur(t.accountId))}.`);
}

function accountList(L: Ledger): string[] {
  const list = L.s.accounts.filter((a) => !a.archived);
  if (!list.length) return ['Aucun compte.'];
  return list.slice(0, 4).map((a) => accountLine(L, a));
}

function briefing(L: Ledger, M: (n: number) => string): string[] {
  const avail = L.available();
  const alerts = computeAlerts(L).filter((a) => a.level === 'danger' || a.level === 'warning').slice(0, 2);
  const next = upcoming(L, M)[0];
  return [
    `Disponible aujourd'hui : **${M(avail.value)}**.`,
    next,
    alerts.length ? `Alerte : ${alerts.map((a) => a.title).join(' · ')}.` : 'Aucune alerte urgente.',
  ];
}

function cotisLine(L: Ledger, c: { id: string; name: string; amount: number; currency: string; freq: string; participants: { id: string; name: string }[]; myParticipantId?: string | null }): string {
  const mine = c.myParticipantId;
  const paid = L.s.cotisPayments.filter((p) => p.cotisationId === c.id && (!mine || p.participantId === mine)).reduce((a, p) => a + p.amount, 0);
  const who = mine ? 'ta part versée' : 'versements';
  const base = `**${c.name}** : ${fmt(c.amount, c.currency)} ${FREQ[c.freq] ?? ''} · ${c.participants.length} participant(s) · ${who} ${fmt(paid, c.currency)}.`;
  if (!mine || c.freq !== 'monthly') return base;
  const m0 = startOfMonth(L.ref), m1 = endOfMonth(L.ref);
  const now = L.s.cotisPayments.filter((p) => p.cotisationId === c.id && p.participantId === mine && ((p.period >= m0 && p.period <= m1) || (p.date >= m0 && p.date <= m1))).reduce((a, p) => a + p.amount, 0);
  const month = fmtDate(L.ref, 'month');
  return `${base} ${now >= c.amount ? `Ta part de ${month} est **versée**.` : now > 0 ? `Ta part de ${month} : ${fmt(now, c.currency)} versés, il reste **${fmt(c.amount - now, c.currency)}**.` : `Ta part de ${month} n'est **pas encore versée** (${fmt(c.amount, c.currency)}).`}`;
}
