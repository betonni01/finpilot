/**
 * Suite des actions de Pito : corriger, reprendre, renommer, partager, exporter, régler.
 * Rien ici ne s'exécute au chargement : flows.ts appelle moreDefs() une fois ses propres outils prêts (imports circulaires).
 */
import { applyFix, begin, pickOption, type Data, type FlowDef, type FlowEnv, type FlowState, type Opt, type Slot } from './flow';
import { bits, cleanPerson, cleanText, findDate, findPhone, plain } from './spoken';
import { choose, detectDeal, priced } from './deals';
import { extractAmount, guessAccountStrict, guessCategory, nice, norm, parseVoice } from './voice';
import { addDays, addMonths, endOfMonth, fmtDate, startOfMonth, weekday, type DStr } from './date';
import { CURRENCIES, fmt } from './money';
import { prettyPhone, standingOf } from './standing';
import { route } from './flows';
import type { Cotisation, Freq, Rule, Tx } from './types';

export interface Kit {
  account: (p?: Partial<Slot>) => Slot; doneOn: (p?: Partial<Slot>) => Slot; cotisSlot: Slot;
  accOpts: (e: FlowEnv, not?: string) => Opt[]; accName: (e: FlowEnv, id?: string) => string | undefined;
  freqSay: Record<Freq, string>; freqOpts: () => Opt[];
}
const money = (d: Data, e: FlowEnv, k = 'amount') => fmt(d[k] ?? 0, d.currency ?? e.main);
const day = (x: string) => fmtDate(x, 'long');
const by = <T extends { id: string }>(l: T[], id?: string) => l.find((x) => x.id === id);
const cotisOf = (d: Data, e: FlowEnv) => by(e.s.cotisations, d.cotisId);
const cotisLive = (e: FlowEnv) => e.s.cotisations.filter((c) => !c.archived);
const projLive = (e: FlowEnv) => e.s.projects.filter((p) => !p.archived);
const wishLive = (e: FlowEnv) => e.s.wishes.filter((w) => w.status === 'envie' || w.status === 'planifie');
const others = (d: Data, e: FlowEnv) => (cotisOf(d, e)?.participants ?? []).filter((p) => p.id !== cotisOf(d, e)?.myParticipantId);
const memberName = (d: Data, e: FlowEnv) => cotisOf(d, e)?.participants.find((p) => p.id === d.memberId)?.name ?? '';
export const PROJECT_STATUS = { idee: 'à l\'état d\'idée', en_cours: 'en cours', suspendu: 'suspendu', termine: 'terminé' } as const;

/** Dernier versement noté d'un membre. */
export const lastPay = (d: Data, e: FlowEnv) => e.s.cotisPayments.filter((p) => p.cotisationId === d.cotisId && p.participantId === d.memberId).sort((a, b) => (a.date < b.date ? 1 : -1))[0];
/** Membres qui n'ont pas fini de verser la part en cours ou en retard. */
export const unpaid = (c: Cotisation, e: FlowEnv) => c.participants.map((p) => ({ p, next: standingOf(c, e.s.cotisPayments.filter((x) => x.cotisationId === c.id), p.id, e.ref).next })).filter((x) => x.next && x.next.period <= e.ref);
/** Paiement prévu déjà noté comme payé, le plus récent d'abord. */
export const paidOcc = (ruleId: string, e: FlowEnv) => e.s.occurrences.filter((o) => o.ruleId === ruleId && o.status !== 'cancelled').sort((a, b) => (a.date < b.date ? 1 : -1))[0];
const paidRules = (e: FlowEnv) => e.s.rules.filter((r) => paidOcc(r.id, e));

export function moreDefs(k: Kit): FlowDef[] {
  const noCotis = (_: Data, e: FlowEnv) => (cotisLive(e).length ? undefined : 'Tu n\'as pas encore de tontine. Dis « crée une tontine » et je la prépare avec toi.');
  const member: Slot = { key: 'memberId', label: 'Membre', kind: 'choice', ask: 'Quel membre ?', words: /\b(?:membre|personne)\b/, options: (d, e) => others(d, e).map((p) => ({ id: p.id, label: p.name })) };
  const newName = (ask: string): Slot => ({ key: 'name', label: 'Nouveau nom', kind: 'text', ask });
  const projSlot = (ask: string): Slot => ({ key: 'projectId', label: 'Projet', kind: 'choice', ask, options: (_, e) => projLive(e).map((p) => ({ id: p.id, label: p.name })) });
  const noProj = (_: Data, e: FlowEnv) => (projLive(e).length ? undefined : 'Tu n\'as pas encore de projet. Dis « crée un projet » et je le prépare avec toi.');
  const noWish = (_: Data, e: FlowEnv) => (wishLive(e).length ? undefined : 'Ta liste d\'envies est vide. Dis « ajoute une envie » pour commencer.');
  const wishSlot: Slot = { key: 'wishId', label: 'Envie', kind: 'choice', ask: 'Laquelle de tes envies ?', options: (_, e) => wishLive(e).map((w) => ({ id: w.id, label: w.name })) };
  return [
    {
      id: 'choose', page: '/', title: 'Une précision', noFix: true,
      slots: [{ key: 'pick', label: 'Réponse', kind: 'choice', ask: (d) => `${d.ask} ${d.alts.map((x: Data) => x.label).join(', ou ')} ?`.replace(/\? .*$/, (x) => (d.ask.includes(' ou ') ? '?' : x)), options: (d) => d.alts.map((x: Data, i: number) => ({ id: String(i), label: x.label, words: x.words })) }],
      recap: () => '', done: '',
    },
    // ---------------------------------------------------------- opérations
    {
      id: 'txs', page: '/transactions', title: 'Plusieurs opérations', noFix: true,
      derive: (d) => (d.vague && d.date ? { vague: undefined, items: d.items.map((x: Data) => ({ ...x, date: d.date })) } : d.each && !d.counted ? { counted: true, items: d.items.map((x: Data) => (x.qty && x.each === undefined ? { ...x, amount: d.each === 'each' ? x.price * x.qty : x.price } : x)) } : null),
      slots: [{ key: 'each', label: 'Prix', kind: 'choice' as const, silent: false, when: (d: Data) => !d.counted && d.items?.some((x: Data) => x.qty && x.each === undefined), ask: 'Ces prix, c\'est pour chaque pièce, ou pour le tout ?', options: () => [{ id: 'each', label: 'Chaque pièce', words: ['chacun', 'chacune', 'piece', 'chaque', 'unite', "l'un", "l'une"] }, { id: 'total', label: 'Pour le tout', words: ['tout', 'total', 'ensemble'] }] } as Slot,
        { key: 'date', label: 'Date', kind: 'date', past: true, when: (d: Data) => !!d.vague, ask: 'C\'était quel jour ? Par exemple mardi, ou le 12.' },
        ...Array.from({ length: 8 }, (_, i): Slot => ({ key: `i${i}`, label: `${i + 1}`, kind: 'text', fixed: true, silent: true, when: (d) => !!d.items?.[i], show: (d, e) => { const x = d.items[i]; return `${x.label}, ${x.kind === 'income' ? '+ ' : ''}${fmt(x.amount, x.currency)}`; } }))],
      recap: (d, e) => `${d.items.length} opérations : ${d.items.map((x: Data) => `${x.kind === 'income' ? 'revenu' : 'dépense'} de ${fmt(x.amount, x.currency)}, ${x.label}`).join(' ; ')}. ${new Set(d.items.map((x: Data) => `${x.kind}${x.currency}`)).size === 1 ? `En tout, ${fmt(d.items.reduce((a: number, x: Data) => a + x.amount, 0), d.items[0].currency)}. ` : ''}${k.accName(e, d.items[0].accountId) ? `Sur ${k.accName(e, d.items[0].accountId)}, ` : ''}${d.items[0].date === e.ref ? 'aujourd\'hui' : `le ${day(d.items[0].date)}`}.`,
      done: (d) => `Les ${d.items.length} opérations sont enregistrées.`,
    },
    {
      id: 'export', page: '/transactions', feature: 'export', title: 'Exporter mes opérations',
      slots: [
        { key: 'fmt', label: 'Fichier', kind: 'choice', ask: 'En Excel, en CSV ou en PDF ?', options: () => [{ id: 'xlsx', label: 'Excel', words: ['xls', 'tableur'] }, { id: 'pdf', label: 'PDF' }, { id: 'csv', label: 'CSV' }] },
        { key: 'range', label: 'Période', kind: 'text', silent: true, fixed: true, show: (d) => d.period?.label },
      ],
      recap: (d) => `J'exporte ${d.kind === 'expense' ? 'tes dépenses' : d.kind === 'income' ? 'tes revenus' : 'tes opérations'} ${d.period.label}, en ${{ xlsx: 'Excel', pdf: 'PDF', csv: 'CSV' }[d.fmt as 'pdf']}.`,
      done: (d) => (d.fmt === 'pdf' ? 'La page est prête : choisis « Enregistrer en PDF ».' : 'Le fichier est téléchargé sur ton téléphone.'),
    },
    // ---------------------------------------------------------- dettes
    {
      id: 'debtAdd', page: '/dettes', feature: 'debts', title: 'Augmenter une dette',
      block: (_, e) => (e.s.debts.some((x) => !x.archived) ? undefined : 'Tu n\'as aucune dette enregistrée.'),
      slots: [
        { key: 'debtId', label: 'Personne', kind: 'choice', ask: 'La dette avec qui ?', options: (_, e) => e.s.debts.filter((x) => !x.archived).map((x) => ({ id: x.id, label: x.person })) },
        { key: 'amount', label: 'À ajouter', kind: 'amount', ask: 'Combien veux-tu ajouter ?' },
      ],
      recap: (d, e) => { const o = by(e.s.debts, d.debtId)!; return `J'ajoute ${money(d, e)} : ${o.direction === 'creance' ? `le prêt fait à ${o.person}` : `ta dette envers ${o.person}`} était de ${fmt(o.initialAmount, o.currency)} au départ.`; },
      done: 'C\'est ajouté à la dette.',
    },
    {
      id: 'debtShare', page: '/dettes', feature: 'debts', title: 'Partager le suivi d\'une dette',
      block: (_, e) => (e.s.debts.some((x) => !x.archived) ? undefined : 'Tu n\'as aucune dette enregistrée.'),
      slots: [
        { key: 'debtId', label: 'Personne', kind: 'choice', ask: 'La dette avec qui ?', options: (_, e) => e.s.debts.filter((x) => !x.archived).map((x) => ({ id: x.id, label: x.person })) },
        { key: 'phone', label: 'Numéro', kind: 'phone', when: (d, e) => !by(e.s.debts, d.debtId)?.phone, ask: (d, e) => `Quel est le numéro de ${by(e.s.debts, d.debtId)?.person ?? 'cette personne'} ?`, show: (d) => (d.phone ? prettyPhone(d.phone) : undefined) },
      ],
      recap: (d, e) => { const o = by(e.s.debts, d.debtId)!; return `Je partage le suivi de cette dette avec ${o.person}, au ${prettyPhone(d.phone ?? o.phone)}. Cette personne verra le montant et les remboursements.`; },
      done: 'L\'invitation est partie. La personne la verra dans FinPilot si elle a un compte avec ce numéro.',
    },
    // ---------------------------------------------------------- factures
    {
      id: 'ruleUndo', page: '/engagements', title: 'Annuler un paiement noté',
      block: (_, e) => (paidRules(e).length ? undefined : 'Aucun paiement prévu n\'a encore été noté comme payé.'),
      slots: [{ key: 'ruleId', label: 'Paiement', kind: 'choice', ask: 'Quel paiement ?', options: (_, e) => paidRules(e).map((r) => ({ id: r.id, label: r.label })) }],
      danger: true, recap: () => '',
      question: (d, e) => { const o = paidOcc(d.ruleId, e)!; return `Veux-tu vraiment annuler le paiement de ${by(e.s.rules, d.ruleId)?.label} du ${day(o.date)} ? L'opération est retirée et l'échéance redevient à payer.`; },
      done: 'C\'est annulé, l\'échéance est de nouveau à payer.',
    },
    // ---------------------------------------------------------- comptes, catégories
    {
      id: 'accountName', page: '/comptes', title: 'Renommer un compte', block: (_, e) => (k.accOpts(e).length ? undefined : 'Tu n\'as pas encore de compte. Dis « crée un compte ».'),
      slots: [{ key: 'accountId', label: 'Compte', kind: 'choice', ask: 'Quel compte ?', options: (_, e) => k.accOpts(e) }, newName('Quel est son nouveau nom ?')],
      recap: (d, e) => `Le compte « ${k.accName(e, d.accountId)} » s'appellera « ${d.name} ».`, done: 'Le compte est renommé.',
    },
    {
      id: 'categoryName', page: '/parametres?tab=categories', title: 'Renommer une catégorie',
      slots: [{ key: 'categoryId', label: 'Catégorie', kind: 'choice', ask: 'Quelle catégorie ?', options: (_, e) => e.s.categories.filter((c) => !c.archived).map((c) => ({ id: c.id, label: c.name })) }, newName('Quel est son nouveau nom ?')],
      recap: (d, e) => `La catégorie « ${by(e.s.categories, d.categoryId)?.name} » s'appellera « ${d.name} ».`, done: 'La catégorie est renommée.',
    },
    // ---------------------------------------------------------- projets, envies
    {
      id: 'projectEdit', page: '/projets', title: 'Modifier le projet', block: noProj,
      slots: [
        { key: 'editId', label: 'Projet', kind: 'choice', ask: 'Quel projet ?', options: (_, e) => projLive(e).map((p) => ({ id: p.id, label: p.name })) },
        { key: 'name', label: 'Nom', kind: 'text', silent: true, words: /\bnom\b/ },
        { key: 'amount', label: 'Budget', kind: 'amount', silent: true, words: /\b(?:budget|montant)\b/ },
        { key: 'endDate', label: 'Fin prévue', kind: 'date', silent: true },
        { key: 'status', label: 'État', kind: 'choice', silent: true, words: /\b(?:etat|statut)\b/, options: () => Object.entries(PROJECT_STATUS).map(([id, label]) => ({ id, label })) },
      ],
      load: (d, e) => { const p = by(e.s.projects, d.editId)!; return { name: p.name, amount: p.budget || undefined, currency: p.currency, endDate: p.endDate ?? undefined, status: p.status }; },
      recap: (d, e) => `Projet « ${d.name} », ${PROJECT_STATUS[d.status as 'idee']}${d.amount ? `, budget de ${money(d, e)}` : ''}${d.endDate ? `, fin prévue le ${day(d.endDate)}` : ''}.`, done: 'Le projet est modifié.',
    },
    {
      id: 'projectPhase', page: '/projets', title: 'Ajouter une étape au projet', block: noProj,
      slots: [projSlot('Pour quel projet ?'), { key: 'name', label: 'Étape', kind: 'text', ask: 'Quel est le nom de l\'étape ?' }, { key: 'amount', label: 'Budget', kind: 'amount', optional: true, ask: 'Quel budget pour cette étape ? Sinon, dis « pas de budget ».' }],
      recap: (d, e) => `Étape « ${d.name} » dans le projet « ${by(e.s.projects, d.projectId)?.name} »${d.amount ? `, budget de ${money(d, e)}` : ''}.`, done: 'L\'étape est ajoutée.',
    },
    {
      id: 'wishEdit', page: '/simulations', feature: 'simulations', title: 'Changer le prix d\'une envie', block: noWish,
      slots: [wishSlot, { key: 'amount', label: 'Prix', kind: 'amount', ask: 'Quel est le nouveau prix ?' }],
      recap: (d, e) => `« ${by(e.s.wishes, d.wishId)?.name} » passe à ${money(d, e)}.`, done: 'Le prix est changé.',
    },
    {
      id: 'wishBought', page: '/simulations', feature: 'simulations', title: 'Envie achetée', block: noWish,
      slots: [wishSlot, { key: 'amount', label: 'Prix payé', kind: 'amount', silent: true, show: (d, e) => { const w = by(e.s.wishes, d.wishId); return w ? fmt(d.amount ?? w.price, d.currency ?? w.currency) : undefined; } }, k.account(), k.doneOn()],
      recap: (d, e) => { const w = by(e.s.wishes, d.wishId)!; return `Tu as acheté « ${w.name} » à ${fmt(d.amount ?? w.price, d.currency ?? w.currency)}, depuis ${k.accName(e, d.accountId) ?? 'ton compte'}. Je note aussi la dépense.`; },
      done: 'Félicitations ! L\'achat est noté.',
    },
    // ---------------------------------------------------------- tontines
    {
      id: 'cotisEdit', page: '/cotisations', title: 'Modifier la tontine', block: noCotis,
      slots: [
        { ...k.cotisSlot, key: 'editId', ask: 'Quelle tontine veux-tu modifier ?' },
        { key: 'name', label: 'Nom', kind: 'text', silent: true, words: /\bnom\b/ },
        { key: 'amount', label: 'Part de chacun', kind: 'amount', silent: true, words: /\b(?:montant|part|somme)\b/ },
        { key: 'freq', label: 'Rythme', kind: 'choice', silent: true, words: /\b(?:frequence|rythme)\b/, options: k.freqOpts, show: (d) => k.freqSay[d.freq as Freq], parse: (t, _d, e, said) => bits(said, e.ref, e.main).freq },
      ],
      load: (d, e) => { const c = by(e.s.cotisations, d.editId)!; return { name: c.name, amount: c.amount, currency: c.currency, freq: c.freq }; },
      recap: (d, e) => `Tontine « ${d.name} », ${money(d, e)} par membre, ${k.freqSay[d.freq as Freq]}.`, done: 'La tontine est modifiée.',
    },
    {
      id: 'cotisKick', danger: true, page: '/cotisations', title: 'Retirer un membre', block: noCotis, slots: [k.cotisSlot, member], recap: () => '',
      question: (d, e) => `Veux-tu vraiment retirer ${memberName(d, e)} de « ${cotisOf(d, e)?.name} » ?${lastPay(d, e) ? ' Ses versements déjà notés ne seront plus comptés dans la tontine.' : ''}`, done: 'Le membre est retiré.',
    },
    {
      id: 'cotisPhone', page: '/cotisations', title: 'Numéro d\'un membre', block: noCotis,
      slots: [k.cotisSlot, member, { key: 'phone', label: 'Numéro', kind: 'phone', ask: (d, e) => `Quel est le numéro de ${memberName(d, e)} ?`, show: (d) => (d.phone ? prettyPhone(d.phone) : undefined) }],
      recap: (d, e) => `Le numéro de ${memberName(d, e)} devient ${prettyPhone(d.phone)}.`, done: 'Le numéro est enregistré.',
    },
    {
      id: 'cotisUnpay', danger: true, page: '/cotisations', title: 'Annuler un versement', slots: [k.cotisSlot, member], recap: () => '',
      block: (d, e) => noCotis(d, e) ?? (d.memberId && !lastPay(d, e) ? `Aucun versement de ${memberName(d, e)} n'est noté.` : undefined),
      question: (d, e) => { const p = lastPay(d, e)!; return `Veux-tu vraiment annuler le versement de ${memberName(d, e)}, ${fmt(p.amount, cotisOf(d, e)!.currency)} du ${day(p.date)} ?`; }, done: 'Le versement est annulé.',
    },
    {
      id: 'cotisAll', page: '/cotisations', title: 'Tout le monde a versé',
      block: (d, e) => noCotis(d, e) ?? (cotisOf(d, e) && !unpaid(cotisOf(d, e)!, e).some((x) => x.p.id !== cotisOf(d, e)!.myParticipantId) ? 'Tous les autres membres sont déjà à jour.' : undefined),
      slots: [k.cotisSlot, k.doneOn()],
      recap: (d, e) => { const c = cotisOf(d, e)!; const l = unpaid(c, e).filter((x) => x.p.id !== c.myParticipantId); return `Je note le versement de ${l.map((x) => x.p.name).join(', ')} pour « ${c.name} ». Ta propre part se note à part : dis « j'ai versé ma part ».`; },
      done: 'Tous les versements sont notés.',
    },
    {
      id: 'cotisInvite', page: '/cotisations', title: 'Inviter les membres', slots: [k.cotisSlot],
      block: (d, e) => noCotis(d, e) ?? (cotisOf(d, e) && !others(d, e).some((p) => p.phone) ? 'Il me faut d\'abord leurs numéros. Dis par exemple « le numéro de Awa est 01 97 12 34 56 ».' : undefined),
      recap: (d, e) => { const l = others(d, e).filter((p) => p.phone); return `J'invite ${l.map((p) => p.name).join(', ')} à suivre « ${cotisOf(d, e)?.name} ». Ils verront la grille des versements.`; },
      done: 'Les invitations sont parties.',
    },
    // ---------------------------------------------------------- famille
    { id: 'famGive', page: '/famille', feature: 'family', title: 'Apport à la maison', slots: [{ key: 'amount', label: 'Montant', kind: 'amount', ask: 'Quel montant as-tu apporté ?' }, k.doneOn()], recap: (d, e) => `Apport de ${money(d, e)} au budget de la maison. Toute la famille le verra.`, done: 'Ton apport est noté.' },
    { id: 'famBudget', page: '/famille', feature: 'family', title: 'Budget de la maison', slots: [{ key: 'amount', label: 'Par mois', kind: 'amount', ask: 'Quel budget par mois pour la maison ?' }], recap: (d, e) => `Le budget de la maison passe à ${money(d, e)} par mois, pour toute la famille.`, done: 'Le budget de la maison est changé.' },
    {
      id: 'famLimit', page: '/famille', feature: 'family', title: 'Plafond d\'un membre',
      slots: [{ key: 'person', label: 'Membre', kind: 'person', ask: 'Pour qui ?' }, { key: 'amount', label: 'Plafond', kind: 'amount', ask: 'Quel montant ?' }, { key: 'per', label: 'Période', kind: 'choice', silent: true, options: () => [{ id: 'day', label: 'par jour', words: ['jour'] }, { id: 'week', label: 'par semaine', words: ['semaine'] }, { id: 'month', label: 'par mois', words: ['mois'] }] }],
      recap: (d, e) => `${d.person} pourra dépenser ${money(d, e)} ${{ day: 'par jour', week: 'par semaine', month: 'par mois' }[d.per as 'day']} au maximum dans le budget de la maison.`, done: 'Le plafond est enregistré.',
    },
    { id: 'famKick', danger: true, page: '/famille', feature: 'family', title: 'Retirer de la famille', slots: [{ key: 'person', label: 'Membre', kind: 'person', ask: 'Qui veux-tu retirer de la famille ?' }], recap: () => '', question: (d) => `Veux-tu vraiment retirer ${d.person} de ta famille ? Cette personne ne verra plus le budget de la maison.`, done: 'C\'est fait, cette personne n\'est plus dans la famille.' },
    { id: 'famPause', danger: true, page: '/famille', feature: 'family', title: 'Suspendre la famille', slots: [], recap: () => '', question: 'Veux-tu vraiment suspendre la famille ? Plus personne ne pourra dépenser. Pour la relancer, il faudra ton mot de passe.', done: 'La famille est suspendue.' },
    // ---------------------------------------------------------- invitations, aide
    { id: 'inbox', page: '/invitations', title: (d) => (d.yes ? 'Accepter l\'invitation' : 'Refuser l\'invitation'), slots: [], recap: () => '', question: (d) => (d.yes ? 'Veux-tu accepter l\'invitation que tu as reçue ?' : 'Veux-tu refuser l\'invitation que tu as reçue ?'), done: (d) => (d.yes ? 'C\'est accepté.' : 'C\'est refusé.') },
    { id: 'support', page: '/aide', title: 'Écrire au service client', slots: [{ key: 'text', label: 'Message', kind: 'text', ask: 'Que veux-tu dire au service client ? Explique ton souci.', parse: (_t, _d, _e, said) => { const m = said.match(/\b(?:service client|support|assistance|équipe)\b[ ,:]*(?:que|qu'|pour (?:dire|signaler) que|:)\s*(.{6,})$/i); return m ? m[1].charAt(0).toUpperCase() + m[1].slice(1) : undefined; } }], recap: (d) => `J'envoie ce message au service client : « ${d.text} ».`, done: 'C\'est envoyé. La réponse arrivera dans la page Aide.' },
    // ---------------------------------------------------------- réglages
    {
      id: 'rate', page: '/parametres?tab=devises', title: 'Taux de change',
      slots: [
        { key: 'cur', label: 'Devise', kind: 'choice', ask: 'Quelle devise ?', parse: (t, _d, e) => ([['EUR', /\beuros?\b/], ['USD', /\bdollars?\b(?! canad)/], ['NGN', /\bnairas?\b/], ['GHS', /\bcedis?\b/], ['GBP', /\blivres?\b/], ['CAD', /\bdollars? canad/], ['MAD', /\bdirhams?\b/], ['CNY', /\byuans?\b/], ['CHF', /\bfrancs? suisses?\b/]] as [string, RegExp][]).find(([id, re]) => id !== e.main && re.test(t))?.[0], options: (_, e) => Object.entries(CURRENCIES).filter(([id]) => id !== e.main).map(([id, c]) => ({ id, label: c.name, words: [id.toLowerCase(), ...({ EUR: ['euro', 'euros'], USD: ['dollar', 'dollars'], NGN: ['naira', 'nairas'], GHS: ['cedi', 'cedis'] } as Record<string, string[]>)[id] ?? []] })) },
        { key: 'value', label: 'Une unité vaut', kind: 'text', ask: (_, e) => `Combien vaut une unité, en ${CURRENCIES[e.main]?.name ?? e.main} ?`, parse: (t) => { const m = t.replace(/(\d) (?:virgule|point) (\d)/, '$1.$2').match(/\d+(?:[.,]\d+)?/); return m && Number(m[0].replace(',', '.')) > 0 ? m[0].replace(',', '.') : undefined; }, show: (d, e) => (d.value ? `${String(d.value).replace('.', ',')} ${CURRENCIES[e.main]?.name ?? e.main}` : undefined) },
      ],
      recap: (d, e) => `1 ${CURRENCIES[d.cur]?.name} = ${String(d.value).replace('.', ',')} ${CURRENCIES[e.main]?.name ?? e.main}.`, done: 'Le taux est enregistré.',
    },
    { id: 'reminder', page: '/parametres?tab=alertes', title: 'Rappel des échéances', slots: [{ key: 'days', label: 'Combien de jours avant', kind: 'choice', ask: 'Combien de jours avant veux-tu être prévenu ? Un nombre entre 0 et 30.', options: () => Array.from({ length: 31 }, (_, i) => ({ id: String(i), label: i ? `${i} jour${i > 1 ? 's' : ''} avant` : 'le jour même', words: [String(i)] })) }], recap: (d) => `Je te préviens ${d.days === '0' ? 'le jour même' : `${d.days} jour${d.days === '1' ? '' : 's'} avant`} chaque échéance.`, done: 'C\'est réglé.' },
    { id: 'notif', page: '/parametres?tab=alertes', title: 'Notifications', slots: [], recap: (d) => (d.on ? 'J\'active les notifications de tes échéances.' : 'Je coupe les notifications de tes échéances.'), done: (d) => (d.on ? 'Les notifications sont activées.' : 'Les notifications sont coupées.') },
    { id: 'budgetAlert', page: '/parametres?tab=alertes', title: 'Alerte de budget', slots: [{ key: 'pct', label: 'Alerte à', kind: 'text', ask: 'À partir de quel pourcentage du budget ? Par exemple 80.', parse: (t) => { const n = Number(t.match(/\d+/)?.[0]); return n > 0 && n <= 200 ? String(n) : undefined; }, show: (d) => (d.pct ? `${d.pct} %` : undefined) }], recap: (d) => `Je t'avertis quand un budget atteint ${d.pct} %.`, done: 'L\'alerte est réglée.' },
  ];
}

// ------------------------------------------------------------------ comprendre
const DONE = /\b(?:j'ai|je viens|on a|m'a|paye|achete|depense|recu|vendu)\b/;
/** Verbes qui demandent d'agir : la phrase ne peut pas être une dépense déjà faite ni une simple question. */
const V = {
  edit: '(?:change[rz]?|modifie[rz]?|corrige[rz]?|rectifie[rz]?|augmente[rz]?|baisse[rz]?|diminue[rz]?|mets a jour)',
  move: '(?:repousse[rz]?|reporte[rz]?|decale[rz]?|avance[rz]?|recule[rz]?)',
  name: '(?:renomme[rz]?|rebaptise[rz]?)',
  del: '(?:supprime[rz]?|efface[rz]?|enleve[rz]?|retire[rz]?|annule[rz]?|archive[rz]?|vire[rz]?|exclu[st]?|exclure)',
  back: '(?:reactive[rz]?|reprends|reprendre|relance[rz]?|redemarre[rz]?|remets|continue[rz]?|desarchive[rz]?)',
};
export const ACTION = new RegExp(`^(?:${Object.values(V).join('|')}|cree[rzs]?|creer|ajoute[rz]?|rajoute[rz]?|mets|mettre|partage[rz]?|invite[rz]?|active[rz]?|desactive[rz]?|accepte[rz]?|refuse[rz]?|marque[rz]?|coche[rz]?|suspends?|suspendre|arrete[rz]?|quitte[rz]?|passe[rz]?|duplique[rz]?|copie[rz]?|refais|exporte[rz]?|imprime[rz]?|telecharge[rz]?|planifie[rz]?|programme[rz]?|configure[rz]?|regle[rz]?|fixe[rz]?|coupe[rz]?|envoie|envoyer|scanne[rz]?|ferme[rz]?|sauvegarde[rz]?|restaure[rz]?|repartis|separe[rz]?)\\b`);
const PER = /\b(?:par|chaque) (jour|semaine|mois)\b/;

/** « de la semaine dernière », « de décembre », « cette année » → la période demandée. */
export function periodSaid(t: string, ref: DStr): { from: DStr; to: DStr; label: string } | null {
  const wk = addDays(ref, -weekday(ref) + 0);
  const monday = weekday(ref) === 0 ? addDays(ref, 0) : wk;
  const m0 = startOfMonth(ref);
  if (/\bsemaine (?:derniere|passee)\b/.test(t)) return { from: addDays(monday, -7), to: addDays(monday, -1), label: 'de la semaine dernière' };
  if (/\bsemaine\b/.test(t)) return { from: monday, to: ref, label: 'de cette semaine' };
  if (/\bmois (?:dernier|passe)\b/.test(t)) { const a = addMonths(m0, -1); return { from: a, to: endOfMonth(a), label: 'du mois dernier' }; }
  if (/\b(?:hier)\b/.test(t)) return { from: addDays(ref, -1), to: addDays(ref, -1), label: 'd\'hier' };
  if (/\b(?:aujourd'hui|du jour)\b/.test(t)) return { from: ref, to: ref, label: 'd\'aujourd\'hui' };
  if (/\bannee (?:derniere|passee)\b/.test(t)) { const y = Number(ref.slice(0, 4)) - 1; return { from: `${y}-01-01`, to: `${y}-12-31`, label: `de ${y}` }; }
  if (/\b(?:annee|an)\b/.test(t)) return { from: `${ref.slice(0, 4)}-01-01`, to: ref, label: 'de cette année' };
  const n = /\b(\d+) derniers (jours|mois)\b/.exec(t);
  if (n) return { from: n[2] === 'jours' ? addDays(ref, 1 - Number(n[1])) : addMonths(ref, -Number(n[1])), to: ref, label: `des ${n[1]} derniers ${n[2]}` };
  if (/\btou(?:t|s|tes)\b|\bdepuis le debut\b/.test(t) && !/\bmois\b/.test(t)) return { from: '0000-01-01', to: '9999-12-31', label: 'depuis le début' };
  const mo = /\b(?:de|d'|en|du mois de|du mois d') ?(janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre)\b/.exec(t);
  if (mo) { const d = findDate(`en ${mo[1]}`, ref, true); if (d) return { from: startOfMonth(d.date), to: endOfMonth(d.date), label: `de ${fmtDate(d.date, 'long').replace(/^\d+(?:er)? /, '')}`.replace(/^de ([ao])/, 'd\'$1') }; }
  if (/\bmois\b/.test(t)) return { from: m0, to: ref, label: 'de ce mois' };
  return null;
}

const recent = (e: FlowEnv, kind?: string) => e.s.txs.filter((x) => !kind || x.kind === kind).sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : a.date < b.date ? 1 : -1));
const editTx = (x: Tx, e: FlowEnv): FlowState => begin('tx', { edit: true, txId: x.id, kind: x.kind, amount: x.amount, currency: e.L.accCur(x.accountId), label: x.label, categoryId: x.categoryId, accountId: x.accountId, date: x.date, payee: x.payee }, e);
/** Ce qui change dans une opération : « en transport », « à 700 », « c'était hier », « avec Moov ». */
function changeTx(st: FlowState, rest: string, said: string, rename: boolean, e: FlowEnv): FlowState {
  const d: Data = { ...st.data };
  let hit = false;
  const b = bits(rest, e.ref, e.main, true);
  const clean = b.rest.replace(/^(?:(?:a|en|au|dans|la|le|par|pour|c'etait|c'est|est|sur|de|du|avec|depuis|categorie|nom|date|montant|compte|libelle)(?= |$) ?)+/, '').replace(/\bpas\b.*$/, '').trim();
  if (rename) { const n = cleanText(clean, said); if (n) { d.label = n; hit = true; } }
  else {
    if (b.date) { d.date = b.date; hit = true; }
    if (b.amount) { const first = extractAmount(rest.replace(/\b(?:pas|au lieu de|et non)\b.*$/, ''), e.main); d.amount = first ? bits(rest.replace(/\b(?:pas|au lieu de|et non)\b.*$/, ''), e.ref, e.main).amount ?? b.amount : b.amount; if (/\b(?:euros?|dollars?|francs?|cfa)\b/.test(rest)) d.currency = b.currency; hit = true; }
    const a = /\b(?:avec|sur|depuis|compte|par|de)\b/.test(rest) ? guessAccountStrict(rest, e.s.accounts) : undefined;
    if (a) { d.accountId = a; hit = true; }
    else if (clean && !b.date && (!b.amount || /\b(?:categorie|dans)\b/.test(rest))) { const c = guessCategory(clean, e.s.categories, d.kind === 'income' ? 'income' : 'expense') ?? pickOption(clean, e.s.categories.filter((x) => !x.archived).map((x) => ({ id: x.id, label: x.name })), false); if (c) { d.categoryId = c; hit = true; } }
  }
  return { ...st, data: d, fix: !hit };
}

/** « … au 10 » (repousse) change le jour ; « … à 40 000 » change le montant. */
function changeRule(st: FlowState, tail: string, onlyDate: boolean, e: FlowEnv): FlowState {
  const d: Data = { ...st.data };
  // « le loyer est de 45 000 maintenant » : le montant change, pas le jour de paiement
  let hit = false, rest = tail.replace(/\b(?:maintenant|desormais|aujourd'hui|(?:a partir du |le )?mois prochain)\b/g, ' ');
  const dt = findDate(onlyDate ? asDate(rest) : rest, e.ref);
  if (dt) { d.startDate = dt.date; rest = rest.replace(dt.text, ' '); hit = true; }
  if (!onlyDate) {
    const b = bits(rest, e.ref, e.main);
    if (b.amount) { d.amount = b.amount; if (/\b(?:euros?|dollars?|francs?|cfa)\b/.test(rest)) d.currency = b.currency; hit = true; }
    if (b.freq) { d.freq = b.freq; hit = true; }
    const a = /\b(?:sur|avec|depuis|compte)\b/.test(rest) ? guessAccountStrict(rest, e.s.accounts) : undefined;
    if (a) { d.accountId = a; hit = true; }
  }
  return hit ? { ...st, data: d, fix: false, redo: undefined } : onlyDate ? { ...st, fix: false, redo: 'startDate' } : st;
}

/** Coupe « 2 000 d'essence et 500 de pain » en deux opérations. */
export function splitOps(said: string, e: FlowEnv): FlowState | null {
  const parts = said.split(/\s*(?:[,;](?=\s)|\b(?:et puis|puis|ensuite|et)\b)\s*/i).filter((x) => x?.trim());
  if (parts.length < 2 || parts.length > 8) return null;
  // « 60 000, il a donné 20 000 », « 45 000, reste 15 000 », « entre 3 000 et 4 000 » : pas une liste d'achats.
  if (/\b(?:entre \d|remise|annulee?|moins)\b/.test(plain(said)) || parts.slice(1).some((p) => /^(?:il|elle|ils|on|le |la |un |une |mais|reste|dont)\b.*\b(?:a|ont|reste|dont|donne|paye)\b|^(?:reste|dont)\b/.test(plain(p)))) return null;
  // « deux savons, 1 200 francs » : une seule opération, pas « 2 francs » puis 1 200.
  const real = (x: string) => { const a = extractAmount(plain(x), e.main); return !!a && (a.value >= 25 || /\b(?:francs?|f|fcfa|cfa|euros?)\b/.test(plain(x))); };
  if (parts.filter(real).length !== parts.length) return null;
  const ctx = { accounts: e.s.accounts, categories: e.s.categories, debts: e.s.debts, cotisations: e.s.cotisations, main: e.main, ref: e.ref };
  const all = parseVoice(said, ctx);
  const items: Data[] = [];
  for (const p of parts) {
    let i = parseVoice(p, ctx);
    if (i.type !== 'tx' || !DONE.test(plain(p))) { const again = parseVoice(`${items[0]?.kind === 'income' ? 'j\'ai reçu' : 'j\'ai payé'} ${p.replace(/^\s*(?:payé|dépensé|acheté|reçu|donné|pris)\s+/i, '')}`, ctx); if (again.type === 'tx') i = { ...again, kind: i.type === 'tx' && i.kind === 'income' ? 'income' : again.kind }; }
    if (i.type !== 'tx') return null;
    const own = findDate(plain(p), e.ref, true);
    const n = priced(plain(p), e);
    if (/^(?:un|une|le|la|des|les) (?:clients?|clientes?|acheteurs?|acheteuses?)\b/.test(plain(said)) && i.kind === 'expense') i = { ...i, kind: 'income', categoryId: 'commerce' };
    if (i.kind === 'expense' && items[0]?.kind === 'income' && !/\b(?:paye|achete|depense|donne)\b/.test(plain(p))) i = { ...i, kind: 'income', categoryId: items[0].categoryId };
    items.push({ ...i, type: undefined, ...(n ? { qty: n.qty, price: n.price, each: n.each, amount: n.each ? n.price * n.qty : n.price } : {}), label: (n && cleanText(n.what, p)) ?? objectOf(p, e) ?? i.label, date: own ? i.date : all.type === 'tx' ? all.date : e.ref, accountId: guessAccountStrict(plain(p), e.s.accounts) ?? (all.type === 'tx' ? all.accountId : i.accountId) });
  }
  return begin('txs', { items }, e);
}
/** Deux montants dans une phrase : les deux sont repris, ou Pito demande de les dire un par un. Jamais un seul en silence. */
function severalOps(said: string, e: FlowEnv): FlowState | null {
  const t = plain(said);
  if (/\bpas \d|\bau lieu\b|\bpar (?:mois|semaine|jour|personne|membre)\b|\b(?:chaque|entre|tontine de|cotisation de|objectif|budget)\b/.test(t) || new RegExp(`^(?:${V.edit}|${V.move}|${V.del}|cree|creer|simule|rappelle)`).test(t)) return null;
  const parts0 = said.split(/\s*(?:[,;](?=\s)|\b(?:et puis|puis|ensuite|et)\b)\s*/i).filter((x) => x?.trim());
  const sure = parts0.filter((x) => { const a = extractAmount(plain(x), e.main); return a && a.value >= 25; });
  // « Koffi m'a rendu 5 000 et Awa 3 000 » : deux personnes, deux dettes. Une à la fois.
  if (sure.length > 1 && /^(?!j'ai |je |on )(?:[\p{L}'.-]+ ){1,3}(?:m'a|nous a|m'ont|a|ont) (?:deja |bien )?(?:rendu|rembourse|donne|verse|cotise|paye|remis|pris|avance)\b/u.test(t)) return begin('txs', { unknown: `Tu parles de plusieurs personnes. Pour ne rien confondre entre elles, dis-les une par une : d'abord « ${sure[0].trim()} ». Je n'ai rien noté.` }, e);
  if (/\b(?:ca fait|en tout|au total|total|cela fait|ce qui fait)\b/.test(plain(sure[sure.length - 1] ?? ''))) return null;
  const many = splitOps(said, e);
  if (many) return many;
  const parts = said.split(/\s*(?:[,;](?=\s)|\b(?:et puis|puis|ensuite|et)\b)\s*/i).filter((x) => x?.trim());
  const sums = parts.filter((x) => { const a = extractAmount(plain(x), e.main); return a && a.value >= 25; });
  if (/\breste|\bentre \d|\bil a\b|\belle a\b/.test(t)) return null;
  if (sums.length < 2 || !/\b(?:j'ai|on a|je|m'a|a|ont|viens)\b/.test(t)) return null;
  // « 3 pagnes à 5 000, ça fait 15 000 » : le deuxième montant est le total du premier.
  const last = plain(sums[sums.length - 1]);
  if (/\b(?:ca fait|en tout|au total|total|cela fait)\b/.test(last)) return null;
  return begin('txs', { unknown: `J'ai entendu ${sums.length} montants différents. Pour ne rien confondre, dis-les un par un : d'abord « ${sums[0].trim()} ». Je n'ai rien noté.` }, e);
}
/** Ce qui a été acheté, avec les mots de la personne : « 300 de pain » → « Pain ». */
export function objectOf(said: string, e: FlowEnv): string | undefined {
  let r = bits(said, e.ref, e.main, true).rest.replace(/\b(?:avec|depuis|par|sur|en)\s+(?:mon |ma |le |la )?(?:compte )?(?:mtn|momo|moov|celtiis|especes?|cash|banque|ecobank|money|mobile)\b.*$/, ' ');
  r = r.replace(/\b(?:et |mais )?(?:le |il )?reste\b.*$/, ' ').replace(/[, ]*\bc'etait\b.*$/, ' ').replace(/^(?:(?:encaisse|recupere|commande|recu|j'ai|je|on|a|viens|de|d'avoir|me|coute|ca|m'a|mets|met|note|ajoute|enregistre|une?|depense|depenses|oublie|noter|frais|paye|payer|achete|acheter|regle|donne|pris|mange|bu|fait|mis|sorti|claque|perdu|pour|du|des|la|le|les|au|aux|en|chez|dans|aussi)(?= |$) ?|(?:l|d)')+/, '').replace(/\s+(?:a|de|pour|et|m'a coute|a coute|coute|m'ont coute|ont coute)$/, '').replace(/ d[eu]? (?:mes|mon|ma|ses|nos|les?|la)$/, '').replace(/\s+(?:a|de)$/, '').trim();
  return r && !/^(?:les?|la|des|\d+|deux|trois|et|a|de)$/.test(r) && r.split(' ').length <= 3 && !/\b(?:je|tu|il|elle|que|qui|m'a|ai|est)\b/.test(r) ? cleanText(r, said) : undefined;
}

type Go = (id: string, data?: Data, text?: string | null) => FlowState;
export interface Heard { t: string; full: string; said: string; e: FlowEnv; go: Go; acc: () => string | undefined }

/** Nom entendu parmi des noms connus (le plus long d'abord). */
const named = <T,>(t: string, l: T[], name: (x: T) => string): T | undefined => l.filter((x) => name(x) && ` ${t} `.includes(` ${plain(name(x))} `)).sort((a, b) => name(b).length - name(a).length)[0];
const after = (t: string, re: RegExp) => { const m = re.exec(t); return m ? t.slice(m.index + m[0].length).trim() : ''; };
/** « … en Caisse », « … par Boutique » : le nouveau nom, avec sa majuscule d'origine. */
const newNameOf = (t: string, said: string) => { const m = /^.*?\b(?:en|par|s'appelle|appelle le|appelle la)\s+(.+)$/.exec(t); return m ? cleanText(m[1], said) : undefined; };
const cotisMember = (t: string, e: FlowEnv): Data => {
  const all = cotisLive(e).flatMap((c) => c.participants.filter((p) => p.id !== c.myParticipantId).map((p) => ({ c, p })));
  const hit = named(t, all, (x) => x.p.name);
  if (!hit) return {};
  const same = all.filter((x) => norm(x.p.name) === norm(hit.p.name));
  const one = same.length === 1 ? same[0] : same.find((x) => t.includes(norm(x.c.name)));
  return one ? { cotisId: one.c.id, memberId: one.p.id } : {};
};
/** « au 10 » sans mois devient une date, pas un montant. */
const asDate = (x: string) => x.replace(/\b(?:a|au|pour le|jusqu'au)\s+(\d{1,2})\b(?!\s*(?:mille|francs?|f\b|fcfa|cfa|euros?|\d))/, 'le $1').replace(/\ba (janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre)\b/, 'en $1');

/** Les demandes que detect() traite avant les siennes. null = pas pour ici. */
export function detectMore({ t, full, said, e, go, acc }: Heard): FlowState | null {
  let m: RegExpExecArray | null;
  const v = (verb: string, rest = '') => new RegExp(`^${verb}\\b${rest}`).test(t);
  const amount = extractAmount(full, e.main);

  // « 3 pagnes à 5 000, ça fait 15 000 » : le total dit lui-même si c'est le prix d'un seul. S'il ne tombe pas juste, on demande.
  const sum = /^(.*?)[,;]? *(?:et )?(?:ça|ca|cela|ce qui) (?:me |nous |lui )?fait (?:un total de |en tout )?(.+)$/i.exec(said);
  const p0 = sum && priced(plain(sum[1]), e), total = sum && extractAmount(plain(sum[2]), e.main)?.value;
  if (sum && p0 && total) {
    const right = total === p0.price * p0.qty ? ' chacun' : total === p0.price ? ' en tout' : null;
    if (right === null) return begin('txs', { unknown: `Le compte ne tombe pas juste : ${p0.qty} fois ${fmt(p0.price, e.main)}, ça fait ${fmt(p0.qty * p0.price, e.main)}, et tu as dit ${fmt(total, e.main)}. Je n'ai rien noté : redis-moi le bon prix.` }, e);
    const st = route(sum[1] + (/chacune?|en tout/i.test(sum[1]) ? '' : right), e).flow;
    if (st) return st;
  }
  const several = severalOps(said, e);
  if (several) return several;
  // « j'ai mis 5 000 pour la moto » : la moto est un objectif d'épargne. Mis de côté, ou dépensé ?
  const forGoal = amount && /^(?:j'ai|on a) mis\b/.test(full) && !/\bde cote\b/.test(full) && /\bpour (?:la |le |l'|ma |mon |mes |les )?\p{L}/u.test(full) && named(full, e.s.goals.filter((g) => !g.archived), (g) => g.name);
  const b0 = amount ? bits(full, e.ref, e.main) : null;
  if (forGoal) return choose(e, `C'est mis de côté pour ${forGoal.name}, ou dépensé ?`, [{ label: 'Mis de côté', words: ['cote', 'epargne', 'objectif', 'oui'], st: begin('goalMove', { dir: 1, goalId: forGoal.id, amount: b0!.amount, currency: b0!.currency }, e) }, { label: 'Dépensé', words: ['depense', 'paye'], st: begin('tx', { kind: 'expense', amount: b0!.amount, currency: b0!.currency, label: objectOf(said, e) ?? forGoal.name, accountId: acc(), date: b0!.date && b0!.date <= e.ref ? b0!.date : e.ref }, e) }]);
  // « prépare 25 000 pour le loyer » : pas encore payé
  if (amount && /^(?:prepare|garde|reserve|prevois|prevoir|preparer|garder|reserver)[rz]?\b/.test(full) && !/\b(?:tontine|budget)\b/.test(full)) {
    const label = objectOf(said.replace(/^\s*\S+/, ''), e);
    return choose(e, `C'est un paiement à prévoir, ou c'est déjà payé ?`, [{ label: 'À prévoir', words: ['prevoir', 'plus tard', 'pas encore'], st: begin('rule', { kind: 'expense', label, amount: b0!.amount, currency: b0!.currency, freq: 'once', startDate: b0!.date }, e) }, { label: 'Déjà payé', words: ['paye', 'deja', 'fait'], st: begin('tx', { kind: 'expense', amount: b0!.amount, currency: b0!.currency, label, accountId: acc(), date: e.ref }, e) }]);
  }
  const deal = detectDeal({ t, full, said, e, go, acc });
  if (deal) return deal;
  // « Mon salaire est tombé »
  const fell = /\b(?:est|a ete|sont) (?:bien |enfin )?(?:tombee?s?|arrivee?s?|entree?s?|versee?s?|vire|virement)\b/.test(full) && named(full, e.s.rules.filter((r) => r.active && r.kind === 'income'), (r) => r.label);
  if (fell) { const x = begin('rulePay', { ruleId: fell.id, ...(amount ? { amount: bits(full, e.ref, e.main).amount, currency: amount.currency } : {}), accountId: guessAccountStrict(full, e.s.accounts) }, e); if (x.data.ruleId) return x; }

  // ---- annuler ce qui vient d'être fait
  if (/^(?:annule[rz]?|efface[rz]?|supprime[rz]?|enleve[rz]?|defais)\b.*\b(?:ce que (?:je|tu) (?:viens?|vient) (?:de |d')|derniere (?:action|chose)|que j'ai (?:fait|note) (?:tout de suite|a l'instant))/.test(t) || /^(?:defais|annule[rz]? ca|efface[rz]? ca|supprime[rz]? ca)$/.test(t)) {
    const made = ([['tx', recent(e)[0]], ['debt', e.s.debts.filter((x) => !x.archived).slice(-1)[0]], ['goal', e.s.goals.filter((x) => !x.archived).slice(-1)[0]], ['rule', e.s.rules.filter((x) => !x.cotisationId).slice(-1)[0]], ['cotis', cotisLive(e).slice(-1)[0]]] as [string, { id: string; createdAt: string } | undefined][])
      .filter((x) => x[1]).sort((a, b) => (a[1]!.createdAt < b[1]!.createdAt ? 1 : -1))[0];
    return go('remove', { what: made?.[0] ?? 'tx', q: '', targetId: made?.[1]?.id }, null);
  }

  // ---- la dernière opération, ou une opération décrite
  if ((m = /^(.*?)\b(?:la |ma |le |mon |cette |ce |l')?(?:meme|derniere?) (operation|depense|achat|entree|saisie|transaction|revenu|vente)s?\b(.*)$/.exec(t)) && !/\b(?:combien|quel|quelle|quand|quoi|montre|affiche)\b/.test(m[1])) {
    const x = recent(e, m[2] === 'depense' || m[2] === 'achat' ? 'expense' : m[2] === 'revenu' || m[2] === 'vente' ? 'income' : undefined)[0];
    const lead = m[1].trim(), rest = m[3].trim();
    if (/^(?:supprime|efface|enleve|annule|retire)/.test(lead)) return go('remove', { what: 'tx', q: '', targetId: x?.id }, null);
    if (/^(?:duplique|copie|refais|remets|repete|reprends)/.test(lead)) return x ? begin('tx', { kind: x.kind, amount: x.amount, currency: e.L.accCur(x.accountId), label: x.label, categoryId: x.categoryId, accountId: x.accountId, date: e.ref, payee: x.payee }, e) : null;
    if (!x) return go('tx', { edit: true }, null);
    if (lead || rest) return changeTx(editTx(x, e), `${lead.replace(new RegExp(`^(?:${V.edit}|${V.name}|${V.move}|mets|passe|remplace)`), '')} ${asDateOp(rest, lead)}`.trim(), said, new RegExp(`^${V.name}`).test(lead) || /\b(?:nom|libelle)\b/.test(lead), e);
  }
  if ((m = new RegExp(`^(?:${V.edit}|${V.name}|mets|passe[rz]?) (?:la |ma |mon |l'|le |une? )?(?:operation|depense|achat|revenu|transaction|vente)s? (?:de |du |d'|des |pour |au |a )?(.+?) (?:a|en|dans|sur|au|pour) (.+)$`).exec(t))) {
    const words = m[1].split(' ').filter((w) => w.length > 2 && !/^(?:les|des|une|pour|hier|francs?|la|le)$/.test(w));
    const cat = guessCategory(m[1], e.s.categories, 'expense');
    const b = bits(m[1], e.ref, e.main, true);
    const x = recent(e).filter((y) => (!b.amount || y.amount === b.amount) && (!b.date || y.date === b.date) && (!words.length || !!b.amount || words.some((w) => norm(`${y.label} ${y.payee ?? ''}`).includes(w)) || (!!cat && y.categoryId === cat)))[0];
    const st = go('tx', { edit: true }, null);
    return x ? changeTx(editTx(x, e), t.slice(t.lastIndexOf(m[2]) - 3), said, new RegExp(`^${V.name}`).test(t), e) : { ...st, data: { ...st.data, unknown: `Je ne trouve pas d'opération « ${nice(said, m[1])} ». Dis-moi son montant ou sa date.` } };
  }

  // ---- paiements prévus, nommés directement (« le loyer passe à 40 000 »)
  const rule = named(t, e.s.rules.filter((r) => !r.cotisationId && !r.debtId), (r) => r.label);
  if (/^(?:suspends|arrete)/.test(t) === false && v(V.back) && (rule || /\b(?:facture|abonnement|paiement|revenu)\b/.test(t))) return rule && rule.active ? { ...go('remove', { what: 'resume' }, null), data: { what: 'resume', unknown: `« ${rule.label} » est déjà actif.` } } : go('remove', { what: 'resume', targetId: rule?.id }, rule ? null : said);
  if (new RegExp(`^${V.del}\\b.*\\b(?:paiement|versement|reglement)\\b`).test(t) && rule) return go('ruleUndo', paidOcc(rule.id, e) ? { ruleId: rule.id } : { ruleId: undefined, unknown: `Aucun paiement de « ${rule.label} » n'est noté pour l'instant.` }, null);
  if (rule && !/^(?:j'ai|on a|je viens|paye|regle)/.test(t)) {
    const l = plain(rule.label);
    const says = new RegExp(`^(?:(?:le mois prochain|a partir du? \\S+(?: \\S+)?|maintenant|desormais) )?(?:le |la |l'|les |mon |ma |mes )?${l}\\b.* (?:passe|est|c'est (?:maintenant|desormais|devenu)|sera|devient|monte|baisse|augmente|coute)\\b`).test(full) && (amount || findDate(asDate(full), e.ref)) && !/\best (?:paye|regle|recu|tombe|arrive|entre|la|verse)/.test(full);
    const cmd = new RegExp(`^(?:${V.edit}|${V.move}|mets|met|fixe[rz]?|passe[rz]?)\\b.*\\b${l}\\b`).test(t) && !/\bcategorie\b/.test(t);
    if (says || cmd) {
      const st = begin('rule', { edit: true, editId: rule.id }, e);
      const onlyDate = new RegExp(`^${V.move}`).test(t) || /\b(?:jour|date|echeance)\b/.test(t);
      const tail = t.replace(new RegExp(`^.*\\b${l}\\b`), '').trim();
      return changeRule(st, tail, onlyDate, e);
    }
  }

  // ---- dettes
  if (/\b(?:dette|creance|pret)\b/.test(t) || named(t, e.s.debts.filter((x) => !x.archived), (x) => x.person)) {
    const who = named(t, e.s.debts.filter((x) => !x.archived), (x) => x.person);
    if (/^(?:ajoute|rajoute|augmente|mets)[rz]?\b.*\b(?:dette|creance|pret)\b/.test(t) && amount && /\b(?:a|sur|dans) (?:la |ma |sa )?(?:dette|creance|pret)\b|\bde \d/.test(t) && !/\b(?:nouvelle|une dette)\b/.test(t)) return go('debtAdd', who ? { debtId: who.id } : {});
    if (/^(?:partage[rz]?|envoie|montre) .*\b(?:dette|creance|pret|suivi)\b/.test(t) && !/^montre/.test(t)) return go('debtShare', who ? { debtId: who.id } : {});
    if (who && /\b(?:dette|creance|pret)\b.*\b(?:est|sont) (?:finie?|terminee?|soldee?|reglee?|payee?|remboursee?)\b/.test(t)) return go('debtPay', { dir: who.direction, debtId: who.id, amount: e.L.debtRemaining(who) || undefined, currency: who.currency, accountId: acc() }, null);
    if (who && (/\b(?:plus de temps|un delai|encore du temps)\b/.test(t) || (v(V.move) && !/\b(?:objectif|tontine)\b/.test(t)))) { const st = begin('debt', { edit: true, editId: who.id }, e); return applyFix(st, asDate(t).replace(new RegExp(`\\b${plain(who.person)}\\b`), ''), e) ?? { ...st, fix: false, redo: 'dueDate' }; }
  }

  // ---- comptes, catégories, devises
  if ((v(V.name) || /^(?:change|modifie)[rz]? le nom\b/.test(t)) && /\bcompte\b/.test(t)) { const i = t.search(/\b(?:en|par)\b/); return go('accountName', { accountId: pickOption(i > 0 ? t.slice(0, i) : t, accList(e), false), name: newNameOf(t, said) }, null); }
  if ((v(V.name) || /^(?:change|modifie)[rz]? le nom\b/.test(t)) && /\bcategorie\b/.test(t)) { const i = t.search(/\b(?:en|par)\b/); const head = after(i > 0 ? t.slice(0, i) : t, /\bcategorie\b/); const c = e.s.categories.filter((x) => !x.archived); return go('categoryName', { categoryId: pickOption(head, c.map((x) => ({ id: x.id, label: x.name })), false) ?? guessCategory(head, e.s.categories, 'expense'), name: newNameOf(t, said) }, null); }
  if (v(V.del) && /\bcategorie\b/.test(t)) { const head = after(t, /\bcategorie\b/); return go('remove', { what: 'category', targetId: pickOption(head, e.s.categories.filter((x) => !x.archived).map((x) => ({ id: x.id, label: x.name })), false) }, null); }
  if (/^il (?:y a|me reste|reste) (?:exactement |encore )?\d.*\b(?:sur|dans|en|a)\b/.test(full) && amount) { const a = /\b(?:poche|main|porte monnaie)\b/.test(full) ? e.s.accounts.find((x) => !x.archived && x.type === 'especes')?.id : guessAccountStrict(full, e.s.accounts); if (a) return go('balance', { accountId: a }); }
  if (/\btaux\b/.test(t) && amount && !/\?/.test(said)) return go('rate');
  if (/^(?:ajoute|rajoute)[rz]? (?:la |une )?(?:devise|monnaie)\b/.test(t)) return go('rate');

  // ---- projets et envies
  const proj = named(t, projLive(e), (p) => p.name);
  if (/\bprojet\b/.test(t)) {
    const st = (status: string) => ({ ...begin('projectEdit', { editId: proj?.id }, e), fix: false });
    const set = (status: string): FlowState => { const s = st(status); return { ...s, data: { ...s.data, status } }; };
    if (/\b(?:phase|etape)\b/.test(t) && v('(?:ajoute[rz]?|cree[rzs]?|creer|mets)')) { const n = /\b(?:phase|etape) (?:de |d'|appelee? |nommee? )?(.+?)(?= (?:au|a|dans|pour|de) |$)/.exec(t)?.[1]; return go('projectPhase', { projectId: proj?.id, name: n ? cleanText(n, said) : undefined }); }
    if (/\b(?:est|c'est) (?:fini|termine|acheve)|^(?:termine|cloture|fini)/.test(t)) return set('termine');
    if (/^(?:suspends|suspendre|arrete|mets en pause)|\bpause\b/.test(t)) return set('suspendu');
    if (v(V.back)) return set('en_cours');
    if (v(V.name)) { const s = st(''); return { ...s, data: { ...s.data, name: newNameOf(t, said) ?? s.data.name }, fix: !newNameOf(t, said) }; }
    if (v(`(?:${V.edit}|${V.move})`)) { const s = begin('projectEdit', { editId: proj?.id }, e); const tail = asDate(t).replace(/^\S+/, '').replace(/\b(?:du |le |la |de |au )?projet\b/, ' ').replace(proj ? plain(proj.name) : /(?!)/, ' ').trim(); return (tail && proj && applyFix(s, tail, e)) || s; }
  }
  if (/\benvies?\b/.test(t) || (named(t, wishLive(e), (w) => w.name) && !/\bobjectif\b/.test(t))) {
    const w = named(t, wishLive(e), (x) => x.name);
    if (/^(?:j'ai|on a|je viens d) ?(?:enfin )?.*achete/.test(full) && (w || /\benvies?\b/.test(full))) return go('wishBought', { wishId: w?.id, accountId: acc() });
    if (v(V.del)) return go('remove', { what: 'wish', targetId: w?.id }, null);
    if (v(V.edit) || /\bprix\b/.test(t)) return go('wishEdit', { wishId: w?.id });
  }

  // ---- tontines et membres
  const mem = cotisMember(t, e);
  const tontine = /\b(?:tontine|cotisation|association|membres?)\b/.test(t);
  if (/^(?:tout le monde|tous|toutes|chacun|tous les membres|les membres)\b.*\b(?:a|ont) (?:deja |tous |bien )*(?:paye|verse|cotise|donne|regle)/.test(t)) return go('cotisAll');
  if (/^(?:invite[rz]?|partage[rz]?)\b/.test(t) && /\b(?:tontine|cotisation|membres)\b/.test(t)) return go('cotisInvite');
  if (new RegExp(`^${V.del}\\b.*\\b(?:versement|paiement|part|cotisation) d`).test(t) && mem.memberId) return go('cotisUnpay', mem, null);
  if (v(V.del) && (mem.memberId ? tontine || !amount : /\bmembre\b/.test(t)) && !/\b(?:dette|famille|compte|objectif)\b/.test(t)) return go('cotisKick', mem, mem.memberId ? null : said);
  if (/\b(?:numero|telephone|contact)\b/.test(t) && mem.memberId && (findPhone(t) || v(`(?:${V.edit}|ajoute[rz]?|mets|note[rz]?)`))) return go('cotisPhone', mem);
  // « mets 5 000 de la vente dans la tontine » : ma part versée, pas la part de tout le monde qui change
  if (amount && !/\b(?:tontine|cotisation|association)\b.*\b(?:a|passe a) \d/.test(t) && v('(?:mets|mettre|depose[rz]?|verse[rz]?|ajoute[rz]?)') && /\b(?:dans|pour|sur) (?:la |ma |l'|notre )?(?:tontine|cotisation|association)\b/.test(t) && !/\b(?:part de chacun|montant|par membre|chacun)\b/.test(t)) { const list = cotisLive(e); const c = named(t, list, (x) => x.name) ?? (list.length === 1 ? list[0] : undefined); return go('cotisPay', { cotisId: c?.id, amount: bits(full, e.ref, e.main).amount, currency: amount.currency, accountId: acc() }, null); }
  // « non, en fait c'était 3 500 » : on corrige la dernière opération, et Pito relit laquelle
  if ((m = /^(?:non|mais|pardon|attends?|ah|oups|je me suis trompee?)?[ ,]*(?:en fait|finalement|plutot|non|pardon|en realite)?[ ,]*c'(?:etait|est) (?:plutot )?(\d[\d ]*(?:mille)?)(?: ?(?:francs?|f|fcfa))?(?:[ ,]*(?:et )?(?:non )?(?:pas|au lieu de) (\d[\d ]*(?:mille)?).*)?$/.exec(t)) && /^(?:non|mais|pardon|attend|ah|oups|je me|en fait|finalement|plutot|en realite)|\bpas \d/.test(t)) {
    const old = m[2] ? extractAmount(m[2], e.main) : null, now = bits(m[1], e.ref, e.main);
    const last = [...e.s.txs].filter((x) => !x.adjustment).sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
    const x = (old && last.slice(0, 20).find((y) => y.amount === bits(m![2], e.ref, e.main).amount)) || last[0];
    if (x && now.amount) { const st = editTx(x, e); return { ...st, data: { ...st.data, amount: now.amount }, fix: false }; }
  }
  if (/\b(?:tontine|cotisation|association)\b/.test(t) && v(`(?:${V.edit}|${V.name}|fixe[rz]?|passe[rz]?|mets)`) && !/\b(?:depense|caisse|versement)\b/.test(t)) {
    const list = cotisLive(e); const c = named(t, list, (x) => x.name) ?? (list.length === 1 ? list[0] : undefined);
    const st = begin('cotisEdit', { editId: c?.id }, e);
    if (!c) return st;
    if (v(V.name) || /\bnom\b/.test(t)) { const n = newNameOf(t, said); return n ? { ...st, data: { ...st.data, name: n }, fix: false } : { ...st, fix: false, redo: 'name' }; }
    const tail = t.replace(/^\S+/, '').replace(/\b(?:de )?(?:la |ma |le |mon )?(?:tontine|cotisation|association)\b/, ' ').replace(plain(c.name), ' ').trim();
    return (tail && applyFix(st, tail, e)) || st;
  }

  // ---- épargne : « repousse l'objectif moto à décembre »
  const goal = named(t, e.s.goals.filter((g) => !g.archived), (g) => g.name);
  if (goal && v(V.move)) { const st = begin('goal', { edit: true, editId: goal.id }, e); return applyFix(st, asDate(t).replace(/^\S+/, '').replace(/\b(?:l')?objectif\b/, ' ').replace(plain(goal.name), ' ').trim(), e) ?? { ...st, fix: false, redo: 'deadline' }; }

  // ---- maison
  if (/\b(?:famille|maison)\b/.test(t) || /\bplafond\b/.test(t)) {
    if (/\bplafond\b/.test(t)) return go('famLimit', { per: ({ jour: 'day', semaine: 'week', mois: 'month' } as Record<string, string>)[PER.exec(t)?.[1] ?? 'jour'], person: who(t, said, /\b(?:pour|a|de) (?!\d)(\p{L}+)/u) });
    if (/\bfamille\b/.test(t) && v(V.del)) return go('famKick', { person: who(t, said, /^\S+ (.+?) (?:de|du) /) }, null);
    if (/^(?:suspends|suspendre|mets en pause|arrete|bloque)\b.*\bfamille\b/.test(t)) return go('famPause', {}, null);
    if (new RegExp(`^(?:${V.edit}|mets|fixe[rz]?|passe[rz]?)\\b.*\\bbudget (?:de |pour )?(?:la |toute la )?(?:maison|famille)\\b`).test(t)) return go('famBudget');
    if (amount && /^(?:j'ai |je )?(?:mis|mets|verse|donne|ajoute|apporte)\b.*\b(?:caisse|budget|cagnotte) (?:de |pour )?(?:la |toute la )?(?:maison|famille)\b/.test(full)) return go('famGive');
    if (amount && /^(?:ajoute|note|mets|enregistre|j'ai (?:paye|depense|achete))[rz]?\b/.test(full) && /\b(?:dans|pour|au nom de|sur) (?:le budget de )?(?:la )?(?:famille|maison)\b/.test(full)) return go('famExpense', { date: e.ref }, said.replace(/\s*\b(?:dans|pour|sur) (?:le budget de )?(?:la )?(?:famille|maison)\b/i, ''));
  }

  // ---- invitations, aide, réglages
  if ((m = /^(accepte|refuse|rejette|valide)[rz]?\b.*\b(?:invitation|demande)/.exec(t))) return go('inbox', { yes: m[1] === 'accepte' || m[1] === 'valide' }, null);
  if (/\b(?:service client|support|assistance)\b/.test(t) && !/^(?:ouvre|montre|va )/.test(t)) return go('support');
  if (/\bnotifications?\b/.test(t) && (m = /^(active|allume|remets|desactive|coupe|arrete|enleve|supprime)[rz]?\b/.exec(t))) return go('notif', { on: /^(?:active|allume|remets)/.test(m[1]) }, null);
  if ((m = /\b(\d{1,2}) jours? (?:avant|a l'avance)\b/.exec(t)) && /\b(?:rappel\w*|previens|prevenir|avertis|avertir|alerte\w*)\b/.test(t)) return go('reminder', { days: m[1] }, null);
  if ((m = /\b(\d{1,3}) ?(?:%|pour ?cents?|pour 100)/.exec(t)) && /\bbudgets?\b/.test(t) && /\b(?:alerte\w*|previens|avertis|signale)\b/.test(t)) return go('budgetAlert', { pct: m[1] }, null);

  // ---- fichiers
  if (/^(?:un |le |mon |une )?(?:rapport|releve|fichier|resume)\b.*\b(?:pour la banque|bancaire|pour le comptable|de mes comptes)\b/.test(t) || /^(?:exporte[rz]?|telecharge[rz]?|envoie|donne|fais|sors|genere[rz]?|imprime[rz]?|prepare[rz]?)\b/.test(t) && /\b(?:operations?|depenses?|transactions?|revenus?|releve|rapport|excel|pdf|csv|historique|liste des ventes|ventes)\b/.test(t) && !/\b(?:sauvegarde|reunion|clients?|tontine|dette|projet|une depense|un revenu)\b/.test(t) && !amount) {
    const f = /\bpdf\b|^imprime|\brapport\b/.test(t) ? 'pdf' : /\bcsv\b/.test(t) ? 'csv' : /\bexcel\b|\btableur\b/.test(t) ? 'xlsx' : undefined;
    return go('export', { fmt: f, kind: /\b(?:depenses?|achats?)\b/.test(t) ? 'expense' : /\b(?:revenus?|ventes?|recettes?)\b/.test(t) ? 'income' : undefined, period: periodSaid(t, e.ref) ?? periodSaid('mois', e.ref) }, null);
  }
  return null;
}
const accList = (e: FlowEnv): Opt[] => e.s.accounts.filter((a) => !a.archived).map((a) => ({ id: a.id, label: a.name, words: a.type === 'especes' ? ['especes', 'cash', 'liquide'] : a.type === 'banque' ? ['banque'] : ['momo', 'mtn', 'moov', 'celtiis'].filter((w) => norm(a.name).includes(w)) }));
const who = (t: string, said: string, re: RegExp) => { const m = re.exec(t); return m ? cleanPerson(m[1], said) : undefined; };
/** « la date de la dernière dépense au 3 » : une date, pas 3 francs. */
const asDateOp = (rest: string, lead: string) => (/\b(?:date|jour)\b/.test(lead) ? asDate(rest) : rest);
export type { Rule };
