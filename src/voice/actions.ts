/** Enregistre pour de vrai une action de Pito, une fois confirmée. Les mêmes fonctions que les formulaires de l'app. */
import type { FlowEnv, FlowState } from '../engine/flow';
import { dueRules, memberNext, myShare } from '../engine/flows';
import { debtChanges, withCorrections } from '../engine/debtShare';
import { normPhone } from '../engine/standing';
import { fmt } from '../engine/money';
import { norm } from '../engine/voice';
import { nowIso, uid } from '../db/db';
import { lockVault } from '../db/vault';
import { cancelOccurrence, changeMainCurrency, convertBetween, createDebt, deleteAccount, deleteDebt, deleteTx, executeOccurrence, goalMovement, newTx, recordDebtPayment, remove, save, saveCotisation, updateSettings } from '../db/repo';
import { getConfig, disconnect, pendingCount, syncNow } from '../sync/sync';
import type { Account, Budget, Category, CotisPayment, Cotisation, Debt, Goal, Participant, Project, Rule, Wish } from '../engine/types';

const NOTE = 'Dit à Pito';

/** Compte d'argent choisi ; sans aucun compte, « Espèces » est créé pour ne pas bloquer. */
async function accountFor(id: string | undefined, e: FlowEnv): Promise<Account> {
  const a = e.s.accounts.find((x) => x.id === id) ?? e.s.accounts.find((x) => !x.archived);
  if (a) return a;
  const now = nowIso();
  const cash: Account = { id: uid(), name: 'Espèces', type: 'especes', currency: e.main, initialBalance: 0, openedAt: e.ref, archived: false, projectId: null, liquid: true, createdAt: now, updatedAt: now };
  await save('accounts', cash, 'Compte Espèces créé à la voix');
  return cash;
}
function accountType(name: string): Account['type'] {
  const n = norm(name);
  return /momo|moov|celtiis|mtn|wave|mobile/.test(n) ? 'mobile' : /espece|cash|poche|caisse/.test(n) ? 'especes' : /epargne|livret/.test(n) ? 'epargne' : /banque|bank|boa|uba|nsia|bsic/.test(n) ? 'banque' : 'autre';
}
const publish = async (c: Cotisation) => {
  if (!c.shareId) return;
  const { publishCotisation } = await import('../sync/tontine');
  await publishCotisation(c, { notify: true }).catch(() => {});
};

/** Envoie ce qui attend, puis ferme la session et verrouille l'app : il faut le code pour revenir. */
export async function logout(everywhere = false) {
  if (typeof navigator !== 'undefined' && navigator.onLine && (await getConfig())?.access && (await pendingCount().catch(() => 0))) {
    await Promise.race([syncNow().catch(() => {}), new Promise((r) => setTimeout(r, 6000))]);
  }
  await disconnect(everywhere);
  lockVault();
}

export async function runFlow(st: FlowState, e: FlowEnv): Promise<void> {
  const d = st.data;
  const now = nowIso();
  const cur: string = d.currency ?? e.main;
  const date: string = d.date ?? e.ref;
  switch (st.id) {
    case 'debt': {
      if (d.edit) {
        const old = e.s.debts.find((x) => x.id === d.editId)!;
        const next: Debt = withCorrections(old, { ...old, person: d.person, initialAmount: d.amount, currency: cur, dueDate: d.dueDate ?? null, label: d.label }, d.reason ?? '');
        const ch = debtChanges(old, next);
        await save('debts', next, ch.length ? `Dette corrigée à la voix : ${ch.map((c) => c.what.toLowerCase()).join(', ')} (${d.reason})` : 'Dette modifiée');
        if (next.shareId) { const { publishDebt } = await import('../sync/debts'); await publishDebt(next, { notify: ch.length > 0, title: 'Dette corrigée', body: 'Une correction a été faite. Ouvre le suivi pour voir le détail et le motif.' }).catch(() => {}); }
        return;
      }
      return createDebt({ id: uid(), direction: d.direction, person: d.person, label: d.label, initialAmount: d.amount, currency: cur, createdAt: date, dueDate: d.dueDate ?? null, priority: 2, archived: false }, d.accountId ? { accountId: d.accountId, date } : undefined);
    }
    case 'debtPay': {
      const a = await accountFor(d.accountId, e);
      return recordDebtPayment(e.s.debts.find((x) => x.id === d.debtId)!, await convertBetween(d.amount, cur, a.currency), a.id, date, NOTE);
    }
    case 'tx': {
      const a = await accountFor(d.accountId, e);
      const amount = await convertBetween(d.amount, cur, a.currency);
      if (d.edit) {
        const old = e.s.txs.find((x) => x.id === d.txId)!;
        const to = old.toAccountId ? e.s.accounts.find((x) => x.id === old.toAccountId) : undefined;
        await save('txs', { ...old, amount, accountId: a.id, label: d.label, categoryId: d.categoryId, date, payee: d.payee, origAmount: undefined, origCurrency: undefined, ...(to ? { toAmount: await convertBetween(amount, a.currency, to.currency) } : {}), updatedAt: now }, `Opération corrigée à la voix : ${d.label}`);
        return;
      }
      await save('txs', newTx({ kind: d.kind, amount, accountId: a.id, date, label: d.label, categoryId: d.categoryId, payee: d.payee, method: d.method, ...(cur !== a.currency ? { origAmount: d.amount, origCurrency: cur } : {}) }), `Opération dictée : ${d.label}`);
      return;
    }
    case 'transfer': {
      const from = e.s.accounts.find((x) => x.id === d.fromId)!, to = e.s.accounts.find((x) => x.id === d.toId)!;
      await save('txs', newTx({ kind: 'transfer', amount: await convertBetween(d.amount, cur, from.currency), accountId: from.id, toAccountId: to.id, toAmount: await convertBetween(d.amount, cur, to.currency), date, label: d.label ?? 'Transfert' }), 'Transfert dicté');
      return;
    }
    case 'rule': {
      const old = d.edit ? e.s.rules.find((r) => r.id === d.editId) : undefined;
      const a = await accountFor(d.accountId, e);
      const r: Rule = { ...(old ?? { id: uid(), interval: 1, certainty: 'certaine', essential: false, active: true, createdAt: now, kind: d.kind }), label: d.label, amount: await convertBetween(d.amount, cur, a.currency), accountId: a.id, categoryId: d.categoryId, freq: d.freq, startDate: d.startDate, updatedAt: now } as Rule;
      await save('rules', r, `${old ? 'Modifié' : 'Prévu'} à la voix : ${r.label}`);
      return;
    }
    case 'rulePay': {
      const p = dueRules(e).find((x) => x.rule.id === d.ruleId)!;
      const a = await accountFor(d.accountId ?? p.rule.accountId, e);
      const due = await convertBetween(p.remaining, e.L.accCur(p.rule.accountId), a.currency);
      const amount = d.amount ? await convertBetween(d.amount, cur, a.currency) : due;
      return executeOccurrence(p.rule, p.date, { amount, actualDate: date, accountId: a.id, note: NOTE, full: !d.amount || amount >= due });
    }
    case 'cotis': {
      const max = e.limit?.('participants');
      const me: Participant = { id: uid(), name: 'Moi', order: 1 };
      const names: string[] = max ? d.members.slice(0, max - 1) : d.members;
      const a = await accountFor(d.accountId, e);
      const c: Cotisation = { id: uid(), name: d.name, type: d.type, amount: d.amount, currency: cur, freq: d.freq, startDate: d.startDate, endDate: null, participants: [me, ...names.map((name, i) => ({ id: uid(), name, order: i + 2 }))], myParticipantId: me.id, accountId: a.id, collective: false, archived: false, createdAt: now };
      return saveCotisation(c, true);
    }
    case 'cotisPay': {
      const sh = myShare(d.cotisId, e)!;
      const a = await accountFor(d.accountId ?? sh.rule.accountId, e);
      const due = await convertBetween(sh.remaining, e.L.accCur(sh.rule.accountId), a.currency);
      const amount = d.amount ? await convertBetween(d.amount, cur, a.currency) : due;
      return executeOccurrence(sh.rule, sh.date, { amount, actualDate: date, accountId: a.id, note: NOTE, full: !d.amount || amount >= due });
    }
    case 'cotisMember': {
      const c = e.s.cotisations.find((x) => x.id === d.cotisId)!;
      const n = memberNext(d, e);
      const amount = d.amount ? await convertBetween(d.amount, cur, c.currency) : n?.amount ?? c.amount;
      await save('cotisPayments', { id: uid(), cotisationId: c.id, participantId: d.memberId, period: n?.period ?? c.startDate, amount, date, note: NOTE } as CotisPayment, `Versement de ${c.participants.find((p) => p.id === d.memberId)?.name}`);
      return publish(c);
    }
    case 'cotisAdd': {
      const c = e.s.cotisations.find((x) => x.id === d.cotisId)!;
      const max = e.limit?.('participants');
      const room = max === undefined ? Infinity : max - c.participants.length;
      if (room < d.members.length) throw new Error(`Ta formule permet ${max} membres par tontine. Il faut passer à la formule au-dessus pour en ajouter.`);
      const phone = d.phone ? normPhone(d.phone) ?? undefined : undefined;
      if (d.phone && !phone) throw new Error('Ce numéro n\'a pas l\'air complet. Redis-le avec ses dix chiffres.');
      const next: Cotisation = { ...c, participants: [...c.participants, ...(d.members as string[]).map((name, i) => ({ id: uid(), name, order: c.participants.length + 1 + i, ...(phone ? { phone } : {}) }))] };
      await save('cotisations', next, `Membre ajouté : ${d.members.join(', ')}`);
      return publish(next);
    }
    case 'cotisExpense': {
      const c = e.s.cotisations.find((x) => x.id === d.cotisId)!;
      await save('cotisExpenses', { id: uid(), cotisationId: c.id, label: d.label, amount: await convertBetween(d.amount, cur, c.currency), date }, `Dépense de la caisse : ${d.label}`);
      return publish(c);
    }
    case 'budget': {
      const categoryId = d.categoryId === 'all' ? null : d.categoryId;
      const old = e.s.budgets.find((b) => b.active && (b.categoryId ?? null) === categoryId && !b.projectId);
      const amount = await convertBetween(d.amount, cur, e.main);
      const period = d.period ?? 'monthly';
      const b: Budget = old ? { ...old, amount, period } : { id: uid(), categoryId, amount, period, rollover: false, projectId: null, active: true, createdAt: now };
      await save('budgets', b, `Budget ${old ? 'changé' : 'créé'} à la voix`);
      return;
    }
    case 'goal': {
      const old = d.edit ? e.s.goals.find((g) => g.id === d.editId) : undefined;
      const g: Goal = { ...(old ?? { id: uid(), priority: 2, accountId: null, isEmergency: /urgence/i.test(d.name), archived: false, createdAt: now }), name: d.name, target: d.amount, currency: cur, deadline: d.deadline ?? null } as Goal;
      await save('goals', g, `Objectif ${old ? 'modifié' : 'créé'} à la voix : ${d.name}`);
      return;
    }
    case 'goalMove': {
      const g = e.s.goals.find((x) => x.id === d.goalId)!;
      return goalMovement(g, (d.dir === -1 ? -1 : 1) * await convertBetween(d.amount, cur, g.currency), date, NOTE, d.accountId);
    }
    case 'account': {
      const type = accountType(d.name);
      await save('accounts', { id: uid(), name: d.name, type, currency: cur, initialBalance: d.amount, openedAt: e.ref, archived: false, projectId: null, liquid: type !== 'epargne', createdAt: now, updatedAt: now } as Account, `Compte créé à la voix : ${d.name}`);
      return;
    }
    case 'balance': {
      const a = e.s.accounts.find((x) => x.id === d.accountId)!;
      const real = await convertBetween(d.amount, cur, a.currency);
      const was = e.L.balances.get(a.id) ?? 0;
      if (real === was) return;
      await save('txs', newTx({ kind: real > was ? 'income' : 'expense', amount: Math.abs(real - was), accountId: a.id, date: e.ref, label: 'Ajustement de rapprochement', categoryId: 'divers', adjustment: true, notes: `Solde constaté ${fmt(real, a.currency)} contre ${fmt(was, a.currency)} calculé` }), 'Solde corrigé à la voix');
      return;
    }
    case 'project':
      await save('projects', { id: uid(), name: d.name, startDate: e.ref, endDate: d.endDate ?? null, budget: d.amount ?? 0, currency: cur, status: 'en_cours', phases: [], color: '#8b5cf6', archived: false, createdAt: now } as Project, `Projet créé à la voix : ${d.name}`);
      return;
    case 'wish':
      await save('wishes', { id: uid(), name: d.name, price: await convertBetween(d.amount, cur, e.main), currency: e.main, priority: 2, status: 'envie', createdAt: now } as Wish, 'Achat souhaité ajouté');
      return;
    case 'category':
      await save('categories', { id: uid(), name: d.name, group: 'Divers', kind: d.kind, essential: false, color: '#64748b' } as Category, `Catégorie créée à la voix : ${d.name}`);
      return;
    case 'famExpense': {
      const { addEntry, getFamily, loadFamilyKey } = await import('../sync/family');
      const key = await loadFamilyKey();
      const { family } = await getFamily();
      if (!key || !family) throw new Error('Tu n\'as pas encore de famille ouverte sur ce téléphone. Ouvre la page Famille pour la créer ou la rejoindre.');
      const to = family.currency || e.main;
      await addEntry(key.key, { kind: 'depense', label: d.label, amount: await convertBetween(d.amount, cur, to), currency: to, date });
      return;
    }
    case 'famInvite': {
      const { invite } = await import('../sync/family');
      const phone = normPhone(d.phone);
      if (!phone) throw new Error('Ce numéro n\'a pas l\'air complet. Redis-le avec ses dix chiffres.');
      await invite(phone);
      return;
    }
    case 'userName': return updateSettings({ userName: d.name }, 'Prénom changé à la voix');
    case 'safety': return updateSettings({ safetyThreshold: await convertBetween(d.amount, cur, e.main) }, 'Seuil de sécurité changé à la voix');
    case 'autolock': return updateSettings({ autoLockMin: Number(d.min) }, 'Verrouillage automatique changé à la voix');
    case 'currency': return changeMainCurrency(d.cur);
    case 'logout': if (d.local) { lockVault(); return; } return logout(!!d.all);
    case 'remove': return removeTarget(d.what, d.targetId, e);
    default: throw new Error('Je ne sais pas encore faire ça.');
  }
}

async function removeTarget(what: string, id: string, e: FlowEnv): Promise<void> {
  const by = <T extends { id: string }>(l: T[]) => l.find((x) => x.id === id)!;
  switch (what) {
    case 'debt': await deleteDebt(by(e.s.debts)); return;
    case 'budget': await remove('budgets', id, 'Budget supprimé à la voix'); return;
    case 'goal': { const g = by(e.s.goals); await save('goals', { ...g, archived: true }, `Objectif archivé : ${g.name}`); return; }
    case 'account': await deleteAccount(by(e.s.accounts)); return;
    case 'cotis': {
      const c = by(e.s.cotisations);
      await save('cotisations', { ...c, archived: true }, `Tontine archivée : ${c.name}`);
      for (const r of e.s.rules.filter((x) => x.cotisationId === c.id && x.active)) await save('rules', { ...r, active: false }, 'Engagement de cotisation désactivé');
      return;
    }
    case 'rule': { const r = by(e.s.rules); await remove('rules', id, `Paiement prévu supprimé : ${r.label}`); return; }
    case 'pause': { const r = by(e.s.rules); await save('rules', { ...r, active: false, updatedAt: nowIso() }, `Suspendu : ${r.label}`); return; }
    case 'skip': { const p = dueRules(e).find((x) => x.rule.id === id)!; return cancelOccurrence(p.rule, p.date, NOTE); }
    case 'project': { const p = by(e.s.projects); await save('projects', { ...p, archived: true }, `Projet archivé : ${p.name}`); return; }
    case 'wish': { const w = by(e.s.wishes); await save('wishes', { ...w, status: 'abandonne' }, `Envie retirée : ${w.name}`); return; }
    case 'tx': return deleteTx(by(e.s.txs));
  }
}
