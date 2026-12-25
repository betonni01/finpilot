/** Enregistre pour de vrai une action de Pito, une fois confirmée. Les mêmes fonctions que les formulaires de l'app. */
import type { FlowEnv, FlowState } from '../engine/flow';
import { dueRules, memberNext, myShare } from '../engine/flows';
import { lastPay, paidOcc, unpaid } from '../engine/flowsMore';
import { debtChanges, withCorrections } from '../engine/debtShare';
import { normPhone } from '../engine/standing';
import { fmt } from '../engine/money';
import { norm } from '../engine/voice';
import { nowIso, uid } from '../db/db';
import { lockVault } from '../db/vault';
import { cancelOccurrence, changeMainCurrency, convertBetween, createDebt, deleteAccount, deleteDebt, deleteTx, executeOccurrence, goalMovement, newTx, recordDebtPayment, remove, resetOccurrence, save, saveCotisation, updateSettings } from '../db/repo';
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

/** La famille ouverte sur ce téléphone, ou une phrase claire si elle manque. */
async function home() {
  const f = await import('../sync/family');
  const key = await f.loadFamilyKey();
  const { family } = await f.getFamily();
  if (!key || !family) throw new Error('Tu n\'as pas encore de famille ouverte sur ce téléphone. Ouvre la page Famille pour la créer ou la rejoindre.');
  f.readNames(key.key, family);
  return { ...f, key: key.key, family, cur: family.currency, settings: f.readSettings(key.key, family.payload) };
}
/** Le membre de la famille qui porte ce prénom ; dans le doute, on ne touche à personne. */
function kin(h: Awaited<ReturnType<typeof home>>, name: string): string {
  const all = h.family.members.filter((m) => !m.owner);
  const hits = all.filter((m) => norm(h.who(m.email)) === norm(name));
  const near = hits.length ? hits : all.filter((m) => norm(h.who(m.email)).split(' ').includes(norm(name)));
  if (near.length === 1) return near[0].email;
  throw new Error(near.length ? `Il y a plusieurs « ${name} » dans ta famille. Fais-le depuis la page Famille.` : `Je ne trouve pas « ${name} » dans ta famille.${all.length ? ` Il y a : ${all.map((m) => h.who(m.email)).join(', ')}.` : ''}`);
}
const enablePhoneNotifications = async () => {
  if (typeof Notification === 'undefined') throw new Error('Ce téléphone ne permet pas les notifications ici.');
  if (Notification.permission !== 'granted' && (await Notification.requestPermission()) !== 'granted') throw new Error('Le téléphone refuse les notifications. Autorise-les pour FinPilot dans les réglages du navigateur.');
};

/** Rend la page à ouvrir ensuite, quand l'action se termine ailleurs (fichier, suivi accepté). */
export async function runFlow(st: FlowState, e: FlowEnv): Promise<string | void> {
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
        await save('txs', { ...old, amount, accountId: a.id, label: d.label, categoryId: d.categoryId, date, payee: d.payee, projectId: d.projectId ?? old.projectId, origAmount: undefined, origCurrency: undefined, ...(to ? { toAmount: await convertBetween(amount, a.currency, to.currency) } : {}), updatedAt: now }, `Opération corrigée à la voix : ${d.label}`);
        return;
      }
      await save('txs', newTx({ kind: d.kind, amount, accountId: a.id, date, label: d.label, categoryId: d.categoryId, payee: d.payee, method: d.method, ...(d.projectId ? { projectId: d.projectId } : {}), ...(cur !== a.currency ? { origAmount: d.amount, origCurrency: cur } : {}) }), `Opération dictée : ${d.label}`);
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
    case 'txs':
      for (const x of d.items) await runFlow({ ...st, id: 'tx', data: x }, e);
      return;
    case 'export': return `/transactions?${new URLSearchParams({ du: d.period.from, au: d.period.to, ...(d.kind ? { type: d.kind } : {}), fichier: d.fmt })}`;
    case 'debtAdd': {
      const old = e.s.debts.find((x) => x.id === d.debtId)!;
      const add = await convertBetween(d.amount, cur, old.currency);
      return runFlow({ ...st, id: 'debt', data: { edit: true, editId: old.id, person: old.person, amount: old.initialAmount + add, currency: old.currency, dueDate: old.dueDate, label: old.label, reason: 'Montant ajouté' } }, e);
    }
    case 'debtShare': {
      const { enableDebtShare, inviteDebtor } = await import('../sync/debts');
      const old = e.s.debts.find((x) => x.id === d.debtId)!;
      const phone = d.phone ? normPhone(d.phone) ?? undefined : old.phone;
      if (!phone) throw new Error('Ce numéro n\'a pas l\'air complet. Redis-le avec ses dix chiffres.');
      await enableDebtShare({ ...old, phone });
      await inviteDebtor(old.id);
      return;
    }
    case 'ruleUndo': {
      const r = e.s.rules.find((x) => x.id === d.ruleId)!;
      const o = paidOcc(r.id, e)!;
      const paid = e.s.txs.filter((x) => x.ruleId === r.id && x.occurrenceDate === o.date);
      if (paid.length) for (const x of paid) await deleteTx(x);
      else await resetOccurrence(r, o.date);
      return;
    }
    case 'accountName': { const a = e.s.accounts.find((x) => x.id === d.accountId)!; await save('accounts', { ...a, name: d.name, updatedAt: now }, `Compte renommé : ${d.name}`); return; }
    case 'categoryName': { const c = e.s.categories.find((x) => x.id === d.categoryId)!; await save('categories', { ...c, name: d.name }, `Catégorie renommée : ${d.name}`); return; }
    case 'projectEdit': {
      const p = e.s.projects.find((x) => x.id === d.editId)!;
      await save('projects', { ...p, name: d.name, budget: d.amount ? await convertBetween(d.amount, cur, p.currency) : p.budget, endDate: d.endDate ?? null, status: d.status }, `Projet modifié à la voix : ${d.name}`);
      return;
    }
    case 'projectPhase': {
      const p = e.s.projects.find((x) => x.id === d.projectId)!;
      await save('projects', { ...p, phases: [...p.phases, { id: uid(), name: d.name, budget: d.amount ? await convertBetween(d.amount, cur, p.currency) : 0, done: false }] }, `Étape ajoutée : ${d.name}`);
      return;
    }
    case 'wishEdit': { const w = e.s.wishes.find((x) => x.id === d.wishId)!; await save('wishes', { ...w, price: await convertBetween(d.amount, cur, w.currency) }, 'Prix modifié à la voix'); return; }
    case 'wishBought': {
      const w = e.s.wishes.find((x) => x.id === d.wishId)!;
      const a = await accountFor(d.accountId, e);
      await save('txs', newTx({ kind: 'expense', amount: await convertBetween(d.amount ?? w.price, d.amount ? cur : w.currency, a.currency), accountId: a.id, date, label: w.name, categoryId: 'divers' }), `Achat : ${w.name}`);
      await save('wishes', { ...w, status: 'achete' }, `Envie achetée : ${w.name}`);
      return;
    }
    case 'cotisEdit': {
      const c = e.s.cotisations.find((x) => x.id === d.editId)!;
      const next: Cotisation = { ...c, name: d.name, amount: await convertBetween(d.amount, cur, c.currency), freq: d.freq };
      await saveCotisation(next, e.s.rules.some((r) => r.cotisationId === c.id && r.active));
      return publish(next);
    }
    case 'cotisKick': {
      const c = e.s.cotisations.find((x) => x.id === d.cotisId)!;
      const next: Cotisation = { ...c, participants: c.participants.filter((p) => p.id !== d.memberId) };
      await save('cotisations', next, `Membre retiré : ${c.participants.find((p) => p.id === d.memberId)?.name}`);
      return publish(next);
    }
    case 'cotisPhone': {
      const c = e.s.cotisations.find((x) => x.id === d.cotisId)!;
      const phone = normPhone(d.phone);
      if (!phone) throw new Error('Ce numéro n\'a pas l\'air complet. Redis-le avec ses dix chiffres.');
      const next: Cotisation = { ...c, participants: c.participants.map((p) => (p.id === d.memberId ? { ...p, phone } : p)) };
      await save('cotisations', next, 'Numéro d\'un membre enregistré');
      return publish(next);
    }
    case 'cotisUnpay': { await remove('cotisPayments', lastPay(d, e)!.id, 'Versement annulé à la voix'); return publish(e.s.cotisations.find((x) => x.id === d.cotisId)!); }
    case 'cotisAll': {
      const c = e.s.cotisations.find((x) => x.id === d.cotisId)!;
      for (const x of unpaid(c, e)) if (x.p.id !== c.myParticipantId) await save('cotisPayments', { id: uid(), cotisationId: c.id, participantId: x.p.id, period: x.next!.period, amount: x.next!.amount, date, note: NOTE } as CotisPayment, `Versement de ${x.p.name}`);
      return publish(c);
    }
    case 'cotisInvite': {
      const { enableShare, inviteMembers } = await import('../sync/tontine');
      const c = e.s.cotisations.find((x) => x.id === d.cotisId)!;
      await enableShare(c);
      if (!(await inviteMembers(c.id))) throw new Error('Le suivi est ouvert, mais aucune nouvelle invitation n\'est partie : ces membres sont déjà invités, ou la connexion a coupé.');
      return;
    }
    case 'famGive': {
      const h = await home();
      const to = h.cur || e.main;
      const holder = h.settings?.collect?.holder;
      await h.addEntry(h.key, { kind: 'apport', label: 'Apport', amount: await convertBetween(d.amount, cur, to), currency: to, date, period: date.slice(0, 7), ...(holder && holder !== h.family.me ? { status: 'declared' as const } : {}) });
      return;
    }
    case 'famBudget': {
      const h = await home();
      const to = h.cur || e.main;
      await h.saveSettings(h.key, { ...(h.settings ?? { currency: to }), currency: to, budget: await convertBetween(d.amount, cur, to) });
      return;
    }
    case 'famLimit': {
      const h = await home();
      const login = kin(h, d.person);
      await h.saveLimits({ ...(h.family.limits ?? {}), [login]: Math.round(await convertBetween(d.amount, cur, h.cur || e.main)) }, { ...(h.family.limit_periods ?? {}), [login]: d.per ?? 'day' });
      return;
    }
    case 'famKick': { const h = await home(); await h.uninvite(kin(h, d.person)); return; }
    case 'famPause': { const h = await home(); await h.suspendFamily(true); return; }
    case 'inbox': {
      const { loadInbox, dropInvite } = await import('../sync/mailbox');
      const all = await loadInbox();
      if (!all.length) throw new Error('Tu n\'as aucune invitation en attente.');
      if (all.length > 1) return '/invitations';
      const r = all[0];
      if (!d.yes) { await dropInvite(r.inboxId); return; }
      const { fetchShare } = await import('../sync/tontine');
      const board = await fetchShare(r.id, r.key);
      if (!board.owner && board.mySeat !== r.seat) { const { claimSeat } = await import('../sync/board'); await claimSeat(r.id, r.seat); }
      await dropInvite(r.inboxId);
      return `/suivi/${r.id}/${r.key}`;
    }
    case 'support': {
      const { api } = await import('../sync/sync');
      const f = new FormData();
      f.set('body', d.text); f.set('category', 'autre');
      await api('/support/tickets/', { method: 'POST', body: f });
      return;
    }
    case 'rate': {
      const old = e.s.rates.find((r) => r.currency === d.cur);
      const rate = Number(d.value);
      await save('rates', { id: d.cur, currency: d.cur, rate, updatedAt: now, history: [...(old?.history ?? []), { at: now, rate }].slice(-60) }, `Taux ${d.cur} changé à la voix`);
      return;
    }
    case 'reminder': return updateSettings({ reminderDays: Number(d.days) }, 'Rappel des échéances changé à la voix');
    case 'notif': if (d.on) await enablePhoneNotifications(); return updateSettings({ notifications: !!d.on }, 'Notifications changées à la voix');
    case 'budgetAlert': return updateSettings({ budgetAlerts: [Number(d.pct), ...(Number(d.pct) < 100 ? [100] : [])] }, 'Alerte de budget changée à la voix');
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
    case 'category': { const c = by(e.s.categories); await save('categories', { ...c, archived: true }, `Catégorie archivée : ${c.name}`); return; }
    case 'resume': { const r = by(e.s.rules); await save('rules', { ...r, active: true, updatedAt: nowIso() }, `Repris : ${r.label}`); return; }
    case 'tx': return deleteTx(by(e.s.txs));
  }
}
