import { db, nowIso, uid, DEFAULT_SETTINGS } from './db';
import { activeProfile } from './profiles';
import { addDays, addMonths, parts, startOfMonth, today } from '../engine/date';
import { occurrenceDates, occId } from '../engine/recurrence';
import type { Account, Cotisation, CotisPayment, Debt, Goal, GoalMove, Occurrence, Project, Rule, Tx, Budget, Wish } from '../engine/types';

/** Données d'exemple réalistes (montants illustratifs), datées par rapport à aujourd'hui. */
export async function loadDemo() {
  const T = today();
  const start = startOfMonth(addMonths(T, -4));
  const at = nowIso();
  let seed = 42;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
  const pick = <X,>(a: X[]) => a[Math.floor(rnd() * a.length)];
  const day = (d: number) => { const p = parts(T); return `${p.y}-${String(p.m).padStart(2, '0')}-${String(d).padStart(2, '0')}`; };
  void day;
  // Exemple béninois en francs CFA : salarié à Cotonou, MTN MoMo, tontine entre amis, petite boutique.
  const acc = (p: Partial<Account>): Account => ({ id: uid(), name: '', type: 'banque', currency: 'XOF', initialBalance: 0, openedAt: start, archived: false, liquid: true, projectId: null, createdAt: at, updatedAt: at, ...p });
  const courant = acc({ name: 'Compte Ecobank', institution: 'Ecobank Bénin', initialBalance: 350000, color: '#0ea5e9' });
  const livret = acc({ name: 'Épargne', institution: 'Ecobank Bénin', type: 'epargne', liquid: false, initialBalance: 150000, color: '#10b981' });
  const cash = acc({ name: 'Espèces', type: 'especes', initialBalance: 25000, color: '#f59e0b' });
  const momo = acc({ name: 'MTN MoMo', institution: 'MTN Bénin', type: 'mobile', initialBalance: 60000, color: '#eab308' });
  const moov = acc({ name: 'Moov Money', institution: 'Moov Africa Bénin', type: 'mobile', initialBalance: 15000, color: '#2563eb' });
  const projects: Project[] = [
    { id: uid(), name: 'Boutique de pagnes', description: 'Vente de pagnes et tissus wax', domain: 'Commerce', startDate: start, endDate: addMonths(T, 10), owner: 'Moi', budget: 1500000, currency: 'XOF', status: 'en_cours', phases: [{ id: uid(), name: 'Premier stock', budget: 600000 }, { id: uid(), name: 'Étal au marché', budget: 900000 }], color: '#8b5cf6', archived: false, createdAt: at },
    { id: uid(), name: 'Atelier de couture', description: 'Machine et tissus pour coudre sur commande', domain: 'Artisanat', startDate: addMonths(start, 1), budget: 800000, currency: 'XOF', status: 'en_cours', phases: [], color: '#f97316', archived: false, createdAt: at },
    { id: uid(), name: 'Livraison à moto', domain: 'Transport', startDate: addMonths(T, 2), budget: 2000000, currency: 'XOF', status: 'idee', phases: [], color: '#06b6d4', archived: false, createdAt: at },
  ];
  const projAcc = acc({ name: 'Caisse boutique', type: 'pro', projectId: projects[0].id, initialBalance: 0, color: '#8b5cf6' });
  const accounts = [courant, livret, cash, momo, moov, projAcc];

  const debts: Debt[] = [
    { id: uid(), direction: 'dette', person: 'Tonton Codjo', initialAmount: 150000, currency: 'XOF', createdAt: addMonths(T, -2), dueDate: addDays(T, 40), priority: 2, archived: false },
    { id: uid(), direction: 'dette', person: 'Ami Romaric', initialAmount: 100000, currency: 'XOF', createdAt: addMonths(T, -3), dueDate: addMonths(T, 4), priority: 1, archived: false },
    { id: uid(), direction: 'dette', person: 'Téléphone payé en plusieurs fois', initialAmount: 180000, currency: 'XOF', createdAt: start, priority: 1, archived: false },
    { id: uid(), direction: 'creance', person: 'Cousine Prisca', initialAmount: 50000, currency: 'XOF', createdAt: addMonths(T, -1), dueDate: addDays(T, 20), priority: 2, archived: false },
  ];
  const goals: Goal[] = [
    { id: uid(), name: "Fonds d'urgence", target: 750000, currency: 'XOF', priority: 1, isEmergency: true, accountId: livret.id, archived: false, createdAt: at, color: '#10b981' },
    { id: uid(), name: 'Moto', target: 600000, currency: 'XOF', priority: 2, isEmergency: false, deadline: addMonths(T, 8), archived: false, createdAt: at, color: '#6366f1' },
    { id: uid(), name: 'Rentrée scolaire', target: 200000, currency: 'XOF', priority: 2, isEmergency: false, deadline: addMonths(T, 9), archived: false, createdAt: at, color: '#f59e0b' },
  ];
  const goalMoves: GoalMove[] = [
    { id: uid(), goalId: goals[0].id, date: start, amount: 150000, note: "Épargne de départ pour les imprévus", createdAt: at },
    { id: uid(), goalId: goals[1].id, date: addMonths(start, 1), amount: 50000, note: 'Versement', createdAt: at },
    { id: uid(), goalId: goals[2].id, date: addMonths(start, 2), amount: 30000, note: 'Versement', createdAt: at },
  ];
  const meId = uid();
  const names = ['Moi', 'Koffi', 'Aïcha', 'Rodrigue', 'Fifamè', 'Serge', 'Nadège', 'Ulrich', 'Mireille', 'Gildas'];
  const cotis: Cotisation = { id: uid(), name: 'Tontine des amis', type: 'tontine', organizer: 'Moi', amount: 10000, currency: 'XOF', freq: 'monthly', startDate: addMonths(start, 1).slice(0, 8) + '03', participants: names.map((n, i) => ({ id: i === 0 ? meId : uid(), name: n, order: i + 1 })), myParticipantId: meId, accountId: momo.id, collective: true, notes: 'Chacun reçoit la caisse à son tour', archived: false, createdAt: at };

  const R = (p: Partial<Rule>): Rule => ({ id: uid(), label: '', kind: 'expense', amount: 0, accountId: courant.id, freq: 'monthly', interval: 1, startDate: start, certainty: 'certaine', essential: false, active: true, createdAt: start + 'T00:00:00.000Z', updatedAt: at, ...p });
  const sd = (d: number) => start.slice(0, 8) + String(d).padStart(2, '0');
  const rules: Rule[] = [
    R({ label: 'Salaire', kind: 'income', amount: 350000, startDate: sd(28), categoryId: 'salaire', payee: 'Employeur' }),
    R({ label: 'Loyer', amount: 60000, startDate: sd(5), categoryId: 'loyer', essential: true, payee: 'Propriétaire' }),
    R({ label: 'Électricité SBEE', amount: 12000, startDate: sd(10), categoryId: 'electricite', essential: true, payee: 'SBEE' }),
    R({ label: 'Eau SONEB', amount: 5000, startDate: sd(12), categoryId: 'eau', essential: true, payee: 'SONEB' }),
    R({ label: 'Forfait internet', amount: 10000, accountId: momo.id, startDate: sd(1), categoryId: 'internet', essential: true, payee: 'MTN' }),
    R({ label: 'Écolage des enfants', amount: 25000, startDate: sd(3), categoryId: 'scolarite', essential: true, payee: 'École' }),
    R({ label: 'Remboursement Ami Romaric', kind: 'debt_repay', amount: 20000, accountId: momo.id, startDate: addMonths(sd(30), 2), debtId: debts[1].id, essential: true, payee: 'Ami Romaric' }),
    R({ label: 'Mensualité téléphone', kind: 'debt_repay', amount: 30000, startDate: sd(8), debtId: debts[2].id, essential: true }),
    R({ label: "Épargne : fonds d'urgence", kind: 'saving', amount: 25000, startDate: sd(29), goalId: goals[0].id }),
    R({ label: 'Cotisation : Tontine des amis', amount: 10000, accountId: momo.id, startDate: cotis.startDate, categoryId: 'cotisations', cotisationId: cotis.id }),
    R({ label: 'Retrait au guichet', kind: 'transfer', amount: 60000, startDate: sd(1), toAccountId: cash.id }),
    R({ label: 'Rechargement MTN MoMo', kind: 'transfer', amount: 80000, startDate: sd(1), toAccountId: momo.id }),
    R({ label: 'Apport mensuel boutique', kind: 'transfer', amount: 30000, startDate: sd(2), toAccountId: projAcc.id, projectId: projects[0].id }),
    R({ label: 'Location de l\'étal', amount: 5000, accountId: projAcc.id, startDate: sd(20), categoryId: 'proj-admin', projectId: projects[0].id }),
    R({ label: 'Couture sur commande', kind: 'income', freq: 'once', amount: 75000, startDate: addDays(T, 18), certainty: 'probable', categoryId: 'prestations' }),
    R({ label: 'Remboursement de Prisca', kind: 'loan_back', freq: 'once', amount: 50000, startDate: addDays(T, 20), certainty: 'incertaine', debtId: debts[3].id }),
  ];

  const txs: Tx[] = [];
  const occs: Occurrence[] = [];
  const pays: CotisPayment[] = [];
  const tx = (p: Partial<Tx>): Tx => { const t: Tx = { id: uid(), kind: 'expense', date: T, amount: 0, accountId: courant.id, label: '', createdAt: at, updatedAt: at, ...p }; txs.push(t); return t; };
  // Exécution de l'historique des règles
  for (const r of rules) {
    for (const d of occurrenceDates(r, start, addDays(T, -1))) {
      if (r.freq === 'once') continue;
      if (r.kind === 'saving') {
        const t = tx({ kind: 'transfer', date: d, amount: r.amount, accountId: courant.id, toAccountId: livret.id, toAmount: r.amount, label: r.label, ruleId: r.id, occurrenceDate: d });
        goalMoves.push({ id: uid(), goalId: r.goalId!, date: d, amount: r.amount, note: r.label, txId: t.id, createdAt: at });
        occs.push({ id: occId(r.id, d), ruleId: r.id, date: d, status: 'paid', paidAmount: r.amount, txIds: [t.id], actualDate: d });
        continue;
      }
      const t = tx({ kind: r.kind === 'income' ? 'income' : r.kind === 'debt_repay' ? 'debt_repay' : r.kind === 'transfer' ? 'transfer' : 'expense', date: d, amount: r.amount, accountId: r.accountId, toAccountId: r.toAccountId, toAmount: r.toAccountId ? r.amount : undefined, label: r.label, categoryId: r.categoryId, payee: r.payee, ruleId: r.id, occurrenceDate: d, debtId: r.debtId, projectId: r.projectId, cotisationId: r.cotisationId, method: r.accountId === momo.id ? 'Mobile Money' : r.kind === 'income' ? 'Virement' : 'Prélèvement' });
      occs.push({ id: occId(r.id, d), ruleId: r.id, date: d, status: 'paid', paidAmount: r.amount, txIds: [t.id], actualDate: d });
      if (r.cotisationId) pays.push({ id: uid(), cotisationId: cotis.id, participantId: meId, period: d, amount: r.amount, date: d, txId: t.id });
    }
  }
  // Prêt initial au cousin et emprunts
  tx({ kind: 'loan_out', date: debts[3].createdAt, amount: 50000, accountId: momo.id, label: 'Prêt à Prisca', debtId: debts[3].id, payee: 'Cousine Prisca' });
  tx({ kind: 'debt_borrow', date: debts[0].createdAt, amount: 150000, label: 'Emprunt : Tonton Codjo', debtId: debts[0].id, payee: 'Tonton Codjo' });
  tx({ kind: 'debt_repay', date: addDays(debts[1].createdAt, 20), amount: 20000, accountId: momo.id, label: 'Remboursement à Ami Romaric', debtId: debts[1].id, categoryId: 'remboursements' });
  // Dépenses variables
  const shops = ['Marché Dantokpa', 'Supermarché Erevan', 'Boutique du quartier', 'Marché Saint-Michel'];
  for (let d = start; d < T; d = addDays(d, 1)) {
    const w = (new Date(d + 'T00:00:00Z').getUTCDay() + 6) % 7;
    if (w === 5 || (w === 2 && rnd() < 0.3)) tx({ date: d, amount: Math.round((3000 + rnd() * 9000) / 50) * 50, label: 'Courses', payee: pick(shops), accountId: pick([cash.id, momo.id]), categoryId: 'courses', method: 'Espèces', priority: 'essentielle' });
    if (rnd() < 0.55) tx({ date: d, amount: pick([300, 500, 500, 700, 1000]), label: 'Zém', accountId: cash.id, categoryId: 'deplacements', method: 'Espèces', priority: 'essentielle' });
    if (rnd() < 0.08) tx({ date: d, amount: Math.round((1500 + rnd() * 3500) / 100) * 100, label: 'Maquis', payee: pick(['Maquis du coin', 'Chez Tantie', 'Maquis Le Bénin']), accountId: cash.id, categoryId: 'restaurants', method: 'Espèces', priority: 'confort' });
    if (rnd() < 0.1) tx({ date: d, amount: pick([500, 1000, 1000, 2000]), label: 'Crédit téléphone', accountId: momo.id, categoryId: 'telephone', method: 'Mobile Money', priority: 'utile' });
    if (rnd() < 0.03) tx({ date: d, amount: Math.round((2000 + rnd() * 6000) / 100) * 100, label: pick(['Sortie', 'Match au stade', 'Cinéma Canal Olympia']), accountId: cash.id, categoryId: 'loisirs', method: 'Espèces', priority: 'confort' });
    if (rnd() < 0.02) tx({ date: d, amount: Math.round((8000 + rnd() * 12000) / 500) * 500, label: pick(['Pagne', 'Chaussures']), accountId: momo.id, categoryId: 'habillement', method: 'Mobile Money', priority: 'utile' });
    if (rnd() < 0.03) tx({ date: d, amount: Math.round((1500 + rnd() * 4500) / 100) * 100, label: 'Pharmacie', accountId: cash.id, categoryId: 'sante', method: 'Espèces', priority: 'essentielle' });
    if (rnd() < 0.02) tx({ date: d, amount: Math.round(1 + rnd() * 2) * 10000, label: 'Envoi à la famille', accountId: momo.id, categoryId: 'aide-familiale', method: 'Mobile Money' });
  }
  // Dépenses projets
  tx({ date: addDays(start, 15), amount: 120000, label: 'Achat de pagnes au marché', accountId: projAcc.id, projectId: projects[0].id, phaseId: projects[0].phases[0].id, categoryId: 'proj-materiel' });
  tx({ date: addDays(start, 50), amount: 95000, label: 'Machine à coudre', projectId: projects[1].id, categoryId: 'proj-materiel', payee: 'Quincaillerie' });
  tx({ kind: 'income', date: addDays(start, 70), amount: 180000, label: 'Ventes de pagnes', accountId: projAcc.id, projectId: projects[0].id, categoryId: 'proj-ventes', payee: 'Clients' });
  // Paiements collectifs de la tontine
  for (const d of occurrenceDates({ freq: 'monthly', interval: 1, startDate: cotis.startDate }, cotis.startDate, addDays(T, -1))) {
    for (const p of cotis.participants.slice(1)) {
      const r = rnd();
      if (r < 0.85) pays.push({ id: uid(), cotisationId: cotis.id, participantId: p.id, period: d, amount: 10000, date: addDays(d, Math.floor(rnd() * 5)) });
      else if (r < 0.93) pays.push({ id: uid(), cotisationId: cotis.id, participantId: p.id, period: d, amount: 5000, date: addDays(d, 3) });
    }
  }
  const budgets: Budget[] = [
    ['courses', 60000], ['deplacements', 20000], ['restaurants', 15000], ['telephone', 10000], ['loisirs', 10000], ['habillement', 20000], ['aide-familiale', 40000],
  ].map(([c, a]) => ({ id: uid(), categoryId: c as string, amount: a as number, period: 'monthly' as const, rollover: false, active: true, createdAt: at }));
  const wishes: Wish[] = [
    { id: uid(), name: 'Téléphone neuf', price: 150000, currency: 'XOF', priority: 2, status: 'envie', createdAt: at },
    { id: uid(), name: 'Ventilateur', price: 25000, currency: 'XOF', priority: 3, status: 'envie', createdAt: at },
  ];
  await db.transaction('rw', [db.accounts, db.txs, db.rules, db.occurrences, db.debts, db.goals, db.goalMoves, db.cotisations, db.cotisPayments, db.projects, db.budgets, db.wishes, db.settings, db.audit], async () => {
    await db.accounts.bulkPut(accounts); await db.projects.bulkPut(projects); await db.debts.bulkPut(debts); await db.goals.bulkPut(goals);
    await db.goalMoves.bulkPut(goalMoves); await db.cotisations.put(cotis); await db.rules.bulkPut(rules); await db.txs.bulkPut(txs);
    await db.occurrences.bulkPut(occs); await db.cotisPayments.bulkPut(pays); await db.budgets.bulkPut(budgets); await db.wishes.bulkPut(wishes);
    const s = (await db.settings.get('main')) ?? DEFAULT_SETTINGS;
    await db.settings.put({ ...s, onboarded: true, userName: s.userName || (activeProfile().name !== 'Mon profil' ? activeProfile().name : 'Alex'), safetyThreshold: 25000, lastBackupAt: at });
    await db.audit.add({ at, entity: 'system', entityId: 'demo', action: 'create', summary: "Chargement des données d'exemple" });
  });
}
