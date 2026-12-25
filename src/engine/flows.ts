/** Toutes les actions que Pito sait faire de bout en bout : ce qu'il lui faut, ses questions et son récapitulatif. */
import { discreetWanted, modeWanted, outingWanted } from './modes';
import { addDays, fmtDate } from './date';
import { fmt, toMinor, CURRENCIES } from './money';
import { pendingOccurrences } from './recurrence';
import { standingOf, prettyPhone } from './standing';
import { cannot, unclear } from './unclear';
import { noDebt, priced } from './deals';
import { choose } from './deals';
import { guard } from './guard';
import { askCalc } from './calc';
import { rephrase } from './rephrase';
import { ACTION, detectMore, moreDefs, objectOf, paidOcc, periodSaid, splitOps } from './flowsMore';
import type { Answer } from './assistant';
import { bits, cleanNames, cleanPerson, cleanText, findDate, findFreq, plain } from './spoken';
import { extractAmount, guessAccountStrict, guessCategory, nice, norm, parseVoice, type VoiceIntent } from './voice';
import { findDuplicate } from './insights';
import { applyFix, begin, pickOption, type Data, type FlowDef, type FlowEnv, type FlowState, type Opt, type Slot } from './flow';
import type { Debt, Freq, Tx } from './types';

export const FREQ_SAY: Record<Freq, string> = { once: 'une seule fois', daily: 'chaque jour', weekly: 'chaque semaine', monthly: 'chaque mois', quarterly: 'chaque trimestre', yearly: 'chaque année' };
const money = (d: Data, e: FlowEnv, k = 'amount') => fmt(d[k] ?? 0, d.currency ?? e.main);
/** « Ma sœur » au milieu d'une phrase → « ma sœur ». */
const low = (p: string) => (p ?? '').replace(/^(?:Mon|Ma|Mes|Le|La|Les) /, (x) => x.toLowerCase());
/** « de Awa » → « d'Awa ». */
export const de = (p: string) => (/^[aeiouyhéèêâîôû]/i.test(p) ? `d'${low(p)}` : `de ${low(p)}`);
const day = (x: string) => fmtDate(x, 'long');
const live = (e: FlowEnv) => e.s.accounts.filter((a) => !a.archived);

const accWords: Record<string, string[]> = { especes: ['especes', 'espece', 'cash', 'liquide', 'en main'], banque: ['banque', 'compte bancaire'], epargne: ['livret'] };
export const accOpts = (e: FlowEnv, not?: string): Opt[] => live(e).filter((a) => a.id !== not).map((a) => {
  const n = norm(a.name);
  const only = live(e).filter((b) => b.type === a.type).length === 1;
  return { id: a.id, label: a.name, words: [...(only ? accWords[a.type] ?? [] : []), ...['momo', 'mtn', 'moov', 'celtiis'].filter((w) => a.type === 'mobile' && n.includes(w)), ...(a.type === 'mobile' && n.includes('mtn') ? ['momo'] : []), ...(a.type === 'mobile' && only ? ['mobile money', 'momo'] : [])] };
});
const accName = (e: FlowEnv, id?: string) => e.s.accounts.find((a) => a.id === id)?.name;
const account = (p: Partial<Slot> = {}): Slot => ({ key: 'accountId', label: 'Compte', kind: 'choice', silent: true, options: (_, e) => accOpts(e), parse: (t, _, e) => guessAccountStrict(t, e.s.accounts), words: /\bcompte\b/, ...p });
const category = (kind: (d: Data) => 'expense' | 'income'): Slot => ({ key: 'categoryId', label: 'Catégorie', kind: 'choice', silent: true, words: /\bcategorie\b/, options: (d, e) => e.s.categories.filter((c) => !c.archived && (c.kind === kind(d) || c.kind === 'both')).map((c) => ({ id: c.id, label: c.name })), parse: (t, d, e) => guessCategory(t, e.s.categories, kind(d)) });
const doneOn = (p: Partial<Slot> = {}): Slot => ({ key: 'date', label: 'Date', kind: 'date', silent: true, past: true, ...p });
/** « La semaine dernière », « l'autre jour » : Pito demande quel jour au lieu de noter à aujourd'hui. */
const whichDay = (): Slot => ({ key: 'date', label: 'Date', kind: 'date', past: true, when: (d) => !!d.vague, ask: 'C\'était quel jour ? Par exemple mardi, ou le 12.' });
const VAGUE = /\b(?:(?:la |le |l')?(?:semaine|mois|annee|an) (?:derniere?|passee?)|l'autre (?:jour|fois|semaine)|ces jours ci|il y a (?:quelques|plusieurs) (?:jours|semaines)|recemment|l'annee derniere)\b/;
function askDay(st: FlowState, said: string, e: FlowEnv): FlowState {
  if (!['tx', 'txs', 'transfer', 'debtPay', 'choose'].includes(st.id) || st.data.unknown || !VAGUE.test(plain(said)) || findDate(plain(said).replace(VAGUE, ' '), e.ref, true)) return st;
  if (st.id === 'choose') return { ...st, data: { ...st.data, alts: st.data.alts.map((a: { st: FlowState }) => ({ ...a, st: askDay(a.st, said, e) })) } };
  return { ...st, data: { ...st.data, vague: true, date: undefined } };
}
const zero = (t: string) => (/\b(?:zero|rien|vide|0|aucun|pas d'argent)\b/.test(t) && !/[1-9]/.test(t) ? { v: 0 } : undefined);
const freqOpts = (): Opt[] => [{ id: 'once', label: 'une seule fois' }, { id: 'weekly', label: 'chaque semaine' }, { id: 'monthly', label: 'chaque mois' }, { id: 'yearly', label: 'chaque année' }];
const freq = (ask: string): Slot => ({ key: 'freq', label: 'Rythme', kind: 'choice', ask, options: freqOpts, words: /\b(?:frequence|rythme|repetition)\b/, show: (d) => FREQ_SAY[d.freq as Freq], parse: (t) => findFreq(t)?.freq ?? (/^(?:c'est |le |la |au |a la )*(jour|semaine|mois|an|annee)s?$/.exec(t)?.[1] ? ({ jour: 'daily', semaine: 'weekly', mois: 'monthly', an: 'yearly', annee: 'yearly' } as const)[/^(?:c'est |le |la |au |a la )*(jour|semaine|mois|an|annee)s?$/.exec(t)![1] as 'jour'] : undefined) });

/** « pour le loyer » dans une phrase, une fois la date et le montant retirés. */
const purpose = (said: string, e: FlowEnv, past = false): string | undefined => {
  const m = bits(said, e.ref, e.main, past).rest.match(/\bpour (.+)$/);
  return m ? cleanText(m[1], said) : undefined;
};
/** À qui, de qui : « je dois 5 000 à Koffi », « Koffi me doit », « un prêt à Awa ». */
function debtPerson(said: string, e: FlowEnv): string | undefined {
  const b = bits(said, e.ref, e.main);
  const r = b.rest.replace(/\b(?:il|elle|on|y|qui) a\b/g, ' ').replace(/\bde l'argent\b/g, ' ').replace(/\b(?:personne|echeance|montant|somme|nom|date)\b/g, ' ').replace(/\s+/g, ' ');
  const me = r.match(/^(?:que |qu'|(?:et |alors )?)(.+?) (?:me|m'|nous) (?:doit|doivent|doi)\b/);
  if (me && !/^(?:on|il|elle|quelqu'un|une personne)$/.test(me[1])) return cleanPerson(me[1], said);
  const to = r.match(/(?:^|\s)(?:a|au|aux|envers|aupres de|chez|avec) (.+?)(?=\s+(?:pour|avec|parce|qui|que|et|depuis|c'est|il|elle|je|on|sur|dans|a rembourser|a rendre|a payer)\b|\s+qu'|$)/) ?? r.match(/\b(?:dette|creance|pret) (?:de |d')(.+?)(?=\s+(?:pour|avec|et|je|sur)\b|$)/);
  if (!to) {
    // « Enregistre une dette : Koffi, 5 000 » : le nom suit directement, avec sa majuscule.
    const near = r.match(/\b(?:dette|creance|pret) (\p{L}{3,}(?: \p{L}{3,})?)$/u);
    const p = near && cleanPerson(near[1], said);
    return p && said.includes(p) ? p : undefined;
  }
  if (/^(?:rembourser|rendre|payer|la fin|partir)/.test(to[1])) return undefined;
  return cleanPerson(to[1], said);
}

/** Nom donné juste après le mot : « crée un projet maison », « ajoute une envie d'un frigo ». */
const named = (noun: string) => (_t: string, _d: Data, e: FlowEnv, said: string): string | undefined => {
  const m = bits(said, e.ref, e.main).rest.match(new RegExp(`\\b(?:${noun})s? (?:(?:de|du|pour|appelee?|nommee?|qui s'appelle) |d')*(.+)$`));
  return m && !/^(?:pour|a|et)$/.test(m[1]) ? cleanText(m[1], said) : undefined;
};

const openDebts = (e: FlowEnv, dir?: string) => e.s.debts.filter((d) => !d.archived && (!dir || d.direction === dir) && e.L.debtRemaining(d) > 0);
const debtOpt = (d: Debt, e: FlowEnv, all: Debt[]): Opt => ({ id: d.id, label: all.filter((x) => x.person === d.person).length > 1 ? `${d.person} (${fmt(e.L.debtRemaining(d), d.currency)})` : d.person, words: [norm(d.person)] });
const debtOpts = (list: Debt[], e: FlowEnv) => list.map((d) => debtOpt(d, e, list));
const debtOf = (d: Data, e: FlowEnv, k = 'debtId') => e.s.debts.find((x) => x.id === d[k]);
const cotisLive = (e: FlowEnv) => e.s.cotisations.filter((c) => !c.archived);
const cotisSlot: Slot = { key: 'cotisId', label: 'Tontine', kind: 'choice', ask: 'Pour quelle tontine ?', words: /\b(?:tontine|cotisation)\b/, options: (_, e) => cotisLive(e).map((c) => ({ id: c.id, label: c.name })) };
const cotisOf = (d: Data, e: FlowEnv) => e.s.cotisations.find((c) => c.id === d.cotisId);
const noCotis = (_: Data, e: FlowEnv) => (cotisLive(e).length ? undefined : 'Tu n\'as pas encore de tontine. Dis « crée une tontine » et je la prépare avec toi.');
const goalsLive = (e: FlowEnv) => e.s.goals.filter((g) => !g.archived);
/** Prochaine échéance de chaque paiement prévu, en retard comprise. */
export const dueRules = (e: FlowEnv) => {
  const seen = new Set<string>();
  return pendingOccurrences(e.L.activeRules(), e.s.occurrences, e.ref, addDays(e.ref, 45), 120, e.ref).filter((p) => !seen.has(p.rule.id) && !!seen.add(p.rule.id));
};
const occOf = (d: Data, e: FlowEnv) => dueRules(e).find((p) => p.rule.id === d.ruleId);

export const REMOVABLE: Record<string, { name: string; list: (d: Data, e: FlowEnv) => Opt[]; ask: string; page: string; note?: string; verb?: string }> = {
  debt: { name: 'cette dette', ask: 'Quelle dette veux-tu supprimer ?', page: '/dettes', list: (_, e) => debtOpts(e.s.debts.filter((d) => !d.archived), e), note: 'Les opérations déjà notées restent dans tes comptes.' },
  budget: { name: 'ce budget', ask: 'Quel budget veux-tu supprimer ?', page: '/budgets', list: (_, e) => e.s.budgets.filter((b) => b.active).map((b) => ({ id: b.id, label: b.categoryId ? e.s.categories.find((c) => c.id === b.categoryId)?.name ?? 'Budget' : 'Budget global' })) },
  goal: { name: 'cet objectif', ask: 'Quel objectif veux-tu supprimer ?', page: '/epargne', list: (_, e) => goalsLive(e).map((g) => ({ id: g.id, label: g.name })), note: 'Il est archivé : l\'historique est gardé.' },
  account: { name: 'ce compte', ask: 'Quel compte veux-tu supprimer ?', page: '/comptes', list: (_, e) => accOpts(e), note: 'S\'il a des opérations, il est archivé et son historique est gardé.' },
  cotis: { name: 'cette tontine', ask: 'Quelle tontine veux-tu supprimer ?', page: '/cotisations', list: (_, e) => cotisLive(e).map((c) => ({ id: c.id, label: c.name })), note: 'Elle est archivée : l\'historique est gardé.' },
  rule: { name: 'ce paiement prévu', ask: 'Quel paiement prévu veux-tu supprimer ?', page: '/engagements', list: (_, e) => e.s.rules.map((r) => ({ id: r.id, label: r.label })), note: 'Les paiements déjà faits restent notés.' },
  pause: { name: 'ce paiement prévu', verb: 'suspendre', ask: 'Quel paiement veux-tu suspendre ?', page: '/engagements', list: (_, e) => e.s.rules.filter((r) => r.active).map((r) => ({ id: r.id, label: r.label })) },
  skip: { name: 'la prochaine échéance de ce paiement', verb: 'annuler', ask: 'Quelle échéance veux-tu annuler ?', page: '/engagements', list: (_, e) => dueRules(e).map((p) => ({ id: p.rule.id, label: p.rule.label })), note: 'Les suivantes restent prévues.' },
  project: { name: 'ce projet', ask: 'Quel projet veux-tu supprimer ?', page: '/projets', list: (_, e) => e.s.projects.filter((p) => !p.archived).map((p) => ({ id: p.id, label: p.name })), note: 'Il est archivé : l\'historique est gardé.' },
  wish: { name: 'cette envie', ask: 'Quelle envie veux-tu retirer ?', page: '/simulations', list: (_, e) => e.s.wishes.filter((w) => w.status === 'envie' || w.status === 'planifie').map((w) => ({ id: w.id, label: w.name })) },
  category: { name: 'cette catégorie', ask: 'Quelle catégorie veux-tu supprimer ?', page: '/parametres?tab=categories', list: (_, e) => e.s.categories.filter((c) => !c.archived).map((c) => ({ id: c.id, label: c.name })), note: 'Elle est masquée : les opérations déjà notées gardent leur catégorie.' },
  resume: { name: 'ce paiement prévu', verb: 'reprendre', ask: 'Quel paiement veux-tu reprendre ?', page: '/engagements', list: (_, e) => e.s.rules.filter((r) => !r.active).map((r) => ({ id: r.id, label: r.label })) },
  tx: { name: 'cette opération', ask: 'Laquelle ?', page: '/transactions', list: (d, e) => txFound(d.q ?? '', e).map((t) => ({ id: t.id, label: `${t.label}, ${fmt(t.amount, e.L.accCur(t.accountId))} du ${fmtDate(t.date, 'long').replace(/ \d{4}$/, '')}` })) },
};
const recent = (e: FlowEnv, kind?: string) => e.s.txs.filter((x) => !kind || kind === 'any' || x.kind === kind).sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : a.date < b.date ? 1 : -1));
/** Opérations qui correspondent à ce qui est dit : libellé, montant, date. */
export function txFound(q: string, e: FlowEnv): Tx[] {
  const b = bits(q, e.ref, e.main, true);
  const words = b.rest.split(' ').filter((w) => w.length > 2 && !/^(?:operation|depense|transaction|revenu|achat|les|des|une|pour|sur|mon|mes|que|fait|faite|notee?|mal)$/.test(w));
  const cat = words.length ? guessCategory(words.join(' '), e.s.categories, 'expense') : undefined;
  return recent(e).filter((t) => {
    const n = norm(`${t.label} ${t.payee ?? ''}`);
    return (!b.amount || t.amount === b.amount) && (!b.date || t.date === b.date) && (!words.length || words.some((w) => n.includes(w)) || (!!cat && t.categoryId === cat));
  }).slice(0, 4);
}

const debtChanged = (d: Data, e: FlowEnv) => { const o = debtOf(d, e, 'editId'); return !!o && (o.person !== d.person || o.initialAmount !== d.amount || (o.dueDate ?? null) !== (d.dueDate ?? null)); };
const on = (d: Data, e: FlowEnv) => (d.date && d.date !== e.ref ? `, le ${day(d.date)}` : '');
/** En dessous de 25 francs, le téléphone a sûrement mal entendu (« cinq mille » → « 5 »). */
const tiny = (d: Data, e: FlowEnv) => /^X[OA]F$/.test(d.currency ?? e.main) && d.amount > 0 && d.amount < 25;
const cap = (x: string) => x.charAt(0).toUpperCase() + x.slice(1);

/** « pour deux mois », « 3 tours » : autant de parts. */
const turns = (t: string, c: { amount: number; currency: string }): Data => { const n = Number(/\b(\d{1,2}) (?:mois|tours?|parts?|semaines?|fois|mises?)\b/.exec(t)?.[1] ?? 1); return n > 1 ? { amount: n * c.amount, currency: c.currency } : {}; };
const defs: FlowDef[] = [
  // ------------------------------------------------------------ dettes et prêts
  {
    id: 'debt', feature: 'debts', page: '/dettes',
    title: (d) => (d.edit ? 'Modifier la dette' : d.direction === 'creance' ? 'On me doit' : 'Nouvelle dette'),
    open: (d) => (d.direction === 'creance' ? 'D\'accord. Dis-moi qui te doit de l\'argent, combien, et pour quelle date.' : 'D\'accord. Dis-moi à qui tu dois, combien, et pour quelle date.'),
    slots: [
      { key: 'editId', label: 'Dette', kind: 'choice', ask: 'Quelle dette veux-tu modifier ?', when: (d) => !!d.edit, options: (_, e) => debtOpts(e.s.debts.filter((x) => !x.archived), e) },
      { key: 'person', label: 'Personne', kind: 'person', ask: (d) => (d.direction === 'creance' ? 'Qui te doit cet argent ?' : 'À qui dois-tu cet argent ?'), parse: (_t, d, e, said) => (d.edit ? undefined : debtPerson(said, e)) },
      { key: 'amount', label: 'Montant', kind: 'amount', ask: (d) => (d.direction === 'creance' ? `Combien te doit ${low(d.person ?? 'cette personne')} ?` : `Combien dois-tu à ${low(d.person ?? 'cette personne')} ?`) },
      { key: 'dueDate', label: 'À rendre le', kind: 'date', optional: true, ask: (d) => (d.direction === 'creance' ? 'Pour quelle date doit-on te rembourser ? S\'il n\'y a pas de date, dis « pas de date ».' : 'Pour quelle date dois-tu rembourser ? S\'il n\'y a pas de date, dis « pas de date ».'), show: (d) => (d.dueDate ? day(d.dueDate) : 'pas de date') },
      { key: 'label', label: 'Objet', kind: 'text', silent: true, words: /\b(?:objet|motif)\b/, parse: (_t, _d, e, said) => purpose(said, e) },
      account({ when: (d) => !!d.accountId }),
      { key: 'reason', label: 'Motif', kind: 'text', when: (d, e) => !!d.edit && debtChanged(d, e), ask: 'Quel est le motif du changement ? Par exemple « erreur de saisie ». Il reste dans l\'historique.' },
    ],
    load: (d, e) => { const o = debtOf(d, e, 'editId')!; return { direction: o.direction, person: o.person, amount: o.initialAmount, currency: o.currency, dueDate: o.dueDate ?? undefined, label: o.label }; },
    block: (d, e) => (d.edit && !e.s.debts.some((x) => !x.archived) ? 'Tu n\'as aucune dette enregistrée.' : undefined),
    recap: (d, e) => `${d.direction === 'creance' ? `${cap(low(d.person))} te doit ${money(d, e)}` : `Tu dois ${money(d, e)} à ${low(d.person)}`}${d.dueDate ? `, à rendre le ${day(d.dueDate)}` : ', sans date de remboursement'}${d.label ? `, pour : ${low(d.label)}` : ''}.${d.accountId ? ` ${d.direction === 'creance' ? 'L\'argent sort de' : 'L\'argent est arrivé sur'} ${accName(e, d.accountId)}.` : ''}`,
    done: (d) => (d.edit ? 'C\'est corrigé. Le changement est gardé dans l\'historique.' : d.direction === 'creance' ? 'C\'est enregistré. Je suis ce qu\'on te doit.' : 'C\'est fait, la dette est enregistrée.'),
  },
  {
    id: 'debtPay', feature: 'debts', page: '/dettes', title: (d, e) => (debtOf(d, e)?.direction === 'creance' || d.dir === 'creance' ? 'Remboursement reçu' : 'Remboursement d\'une dette'),
    block: (d, e) => (d.person && !d.debtId ? `Je ne trouve pas de ${d.dir === 'creance' ? 'prêt fait à' : 'dette envers'} ${low(d.person)}. Tu peux dire « ${d.dir === 'creance' ? `${d.person} me doit` : `je dois à ${low(d.person)}`} » pour l'enregistrer d'abord.` : !openDebts(e, d.dir).length ? (d.dir === 'creance' ? 'Personne ne te doit d\'argent pour l\'instant.' : 'Tu n\'as aucune dette à rembourser.') : undefined),
    slots: [
      { key: 'debtId', label: 'Personne', kind: 'choice', ask: (d) => (d.dir === 'creance' ? 'Qui t\'a remboursé ?' : 'Qui as-tu remboursé ?'), options: (d, e) => debtOpts(openDebts(e, d.dir), e), words: /\b(?:personne|nom)\b/ },
      { key: 'amount', label: 'Montant', kind: 'amount', ask: (d, e) => { const o = debtOf(d, e); return `Combien ? ${o ? `Il reste ${fmt(e.L.debtRemaining(o), o.currency)}. Tu peux dire « tout ».` : ''}`.trim(); }, parse: (t, d, e) => { const o = debtOf(d, e); if (!o) return undefined; const r = e.L.debtRemaining(o); return /\b(?:tout|totalite|entier|le reste|solde)\b/.test(t) ? { v: r, cur: o.currency } : /\bmoitie\b/.test(t) ? { v: Math.round(r / 2), cur: o.currency } : undefined; } },
      account(), doneOn({ when: (d) => !d.vague }), whichDay(),
    ],
    warn: (d, e) => { const o = debtOf(d, e); return o && (d.currency ?? e.main) === o.currency && d.amount > e.L.debtRemaining(o) ? `Attention, c'est plus que ce qui reste : ${fmt(e.L.debtRemaining(o), o.currency)}.` : undefined; },
    recap: (d, e) => { const o = debtOf(d, e)!; return o.direction === 'creance' ? `${cap(low(o.person))} t'a remboursé ${money(d, e)}, arrivés sur ${accName(e, d.accountId) ?? 'ton compte'}${on(d, e)}.` : `Tu as remboursé ${money(d, e)} à ${low(o.person)}, depuis ${accName(e, d.accountId) ?? 'ton compte'}${on(d, e)}.`; },
    done: 'C\'est noté, le remboursement est enregistré.',
  },
  // ------------------------------------------------------------ opérations
  {
    id: 'tx', page: '/transactions', title: (d) => (d.edit ? 'Corriger l\'opération' : d.kind === 'income' ? 'Nouveau revenu' : 'Nouvelle dépense'),
    open: (d) => (d.kind === 'income' ? 'D\'accord. Dis-moi combien tu as reçu, et de quoi il s\'agit.' : 'D\'accord. Dis-moi combien tu as dépensé, et pour quoi.'),
    slots: [
      { key: 'each', label: 'Prix', kind: 'choice', when: (d) => !!d.qty && !d.counted, ask: (d, e) => `${fmt(d.price, d.currency ?? e.main)}, c'est pour les ${d.qty} en tout, ou ${fmt(d.price, d.currency ?? e.main)} chacun ?`, options: () => [{ id: 'total', label: 'En tout', words: ['tout', 'total', 'ensemble', 'le tout', 'les'] }, { id: 'each', label: 'Chacun', words: ['chacune', 'piece', 'unite', 'l\'un', 'l\'une', 'par', 'chaque'] }] },

      { key: 'amount', label: 'Montant', kind: 'amount', ask: (d) => (d.kind === 'income' ? 'Combien as-tu reçu ?' : 'Combien as-tu dépensé ?') },
      { key: 'label', label: 'Libellé', kind: 'text', ask: (d) => (d.kind === 'income' ? 'De quoi s\'agit-il ? Par exemple salaire, ou vente.' : 'C\'était pour quoi ?') },
      category((d) => (d.kind === 'income' ? 'income' : 'expense')),
      account({ show: (d, e) => accName(e, d.accountId) ?? (live(e).length ? undefined : 'Espèces (créé pour toi)') }), doneOn({ when: (d) => !d.vague }), whichDay(),
      { key: 'projectId', label: 'Projet', kind: 'choice', silent: true, options: (_, e) => e.s.projects.filter((p) => !p.archived).map((p) => ({ id: p.id, label: p.name })), parse: (t, _, e) => (/\bprojet\b/.test(t) ? pickOption(t, e.s.projects.filter((p) => !p.archived).map((p) => ({ id: p.id, label: p.name })), false) : undefined) },
      { key: 'payee', label: 'Avec', kind: 'person', silent: true, words: /\b(?:beneficiaire|source|vendeur)\b/ },
    ],
    derive: (d) => (d.qty && d.each && !d.counted ? { amount: d.each === 'each' ? d.price * d.qty : d.price, counted: true } : null),
    block: (d) => (d.edit && !d.txId ? 'Je ne trouve aucune opération à corriger.' : undefined),
    warn: (d, e) => { if (d.edit || !d.accountId) return live(e).length ? undefined : 'Tu n\'as pas encore de compte d\'argent, je crée donc « Espèces ».'; const x = findDuplicate(e.s.txs, { id: '', accountId: d.accountId, amount: d.amount, date: d.date ?? e.ref, label: d.label }); return x ? `Attention, une opération identique existe déjà le ${day(x.date)}.` : tiny(d, e) ? `C'est bien ${money(d, e)}, et pas ${fmt(d.amount * 1000, d.currency ?? e.main)} ?` : undefined; },
    recap: (d, e) => `${d.edit ? 'Je corrige. ' : ''}${d.kind === 'income' ? 'Revenu' : d.kind === 'expense' ? 'Dépense' : 'Opération'} de ${money(d, e)}, ${low(d.label)}${accName(e, d.accountId) ? `, ${d.kind === 'income' ? 'sur' : 'depuis'} ${accName(e, d.accountId)}` : ''}${d.projectId ? `, pour le projet ${e.s.projects.find((p) => p.id === d.projectId)?.name}` : ''}${d.date && d.date !== e.ref ? `, le ${day(d.date)}` : ', aujourd\'hui'}.`,
    done: (d) => (d.edit ? 'L\'opération est corrigée.' : 'C\'est enregistré.'),
  },
  {
    id: 'transfer', page: '/transactions', title: (d) => d.label ?? 'Transfert', open: 'D\'accord. Dis-moi combien, de quel compte et vers quel compte.',
    block: (_, e) => (live(e).length < 2 ? 'Il faut au moins deux comptes pour faire un transfert. Dis « crée un compte » pour en ajouter un.' : undefined),
    slots: [
      { key: 'amount', label: 'Montant', kind: 'amount', ask: 'Quel montant ?' },
      { key: 'fromId', label: 'Depuis', kind: 'choice', ask: 'De quel compte sort l\'argent ?', words: /\b(?:depuis|de depart)\b/, options: (d, e) => accOpts(e, d.toId), parse: (t, _, e) => guessAccountStrict(t.match(/\b(?:de|du|depuis|sort de) (?:mon |ma |le |la )?((?:(?!vers|sur|dans).)+)/)?.[1] ?? '', e.s.accounts) },
      { key: 'toId', label: 'Vers', kind: 'choice', ask: 'Vers quel compte ?', words: /\b(?:vers|destination)\b/, options: (d, e) => accOpts(e, d.fromId), parse: (t, _, e) => guessAccountStrict(t.match(/\b(?:vers|sur|dans) (?:mon |ma |le |la )?(.+)$/)?.[1] ?? '', e.s.accounts) },
      doneOn({ when: (d) => !d.vague }), whichDay(),
    ],
    recap: (d, e) => `Transfert de ${money(d, e)}, de ${accName(e, d.fromId)} vers ${accName(e, d.toId)}${d.date && d.date !== e.ref ? `, le ${day(d.date)}` : ''}. Je le note dans FinPilot, je n'envoie pas l'argent.`,
    done: 'Le transfert est noté.',
  },
  // ------------------------------------------------------------ factures et revenus prévus
  {
    id: 'rule', page: '/engagements', title: (d) => (d.edit ? 'Modifier le paiement prévu' : d.kind === 'income' ? 'Nouveau revenu prévu' : 'Nouveau paiement prévu'),
    open: (d) => (d.kind === 'income' ? 'D\'accord. Dis-moi quel revenu, combien, et quand il arrive.' : 'D\'accord. Dis-moi quelle facture, combien, et quand il faut la payer.'),
    slots: [
      { key: 'editId', label: 'Paiement', kind: 'choice', ask: 'Quel paiement prévu veux-tu modifier ?', when: (d) => !!d.edit, options: (_, e) => e.s.rules.filter((r) => r.active).map((r) => ({ id: r.id, label: r.label })) },
      { key: 'label', label: 'Nom', kind: 'text', ask: (d) => (d.kind === 'income' ? 'C\'est quel revenu ? Par exemple salaire.' : 'C\'est quelle facture ? Par exemple loyer, ou SBEE.') },
      { key: 'amount', label: 'Montant', kind: 'amount', ask: 'Quel montant ?' },
      freq('Ça revient à quel rythme ? Une seule fois, chaque semaine, chaque mois ou chaque année ?'),
      { key: 'startDate', label: 'Prochaine date', kind: 'date', ask: (d) => (d.kind === 'income' ? 'Quand arrive le prochain ?' : 'Quelle est la prochaine date de paiement ?') },
      category((d) => (d.kind === 'income' ? 'income' : 'expense')), account(),
    ],
    load: (d, e) => { const r = e.s.rules.find((x) => x.id === d.editId)!; return { kind: r.kind, label: r.label, amount: r.amount, currency: e.L.accCur(r.accountId), freq: r.freq, startDate: r.startDate, categoryId: r.categoryId, accountId: r.accountId }; },
    block: (d, e) => (!live(e).length ? 'Il te faut d\'abord un compte d\'argent. Dis « crée un compte ».' : d.edit && !e.s.rules.some((r) => r.active) ? 'Tu n\'as aucun paiement prévu.' : undefined),
    recap: (d, e) => `${d.label} : ${money(d, e)}, ${FREQ_SAY[d.freq as Freq]}, ${d.freq === 'once' ? 'le' : 'à partir du'} ${day(d.startDate)}, ${d.kind === 'income' ? 'sur' : 'depuis'} ${accName(e, d.accountId)}.`,
    done: (d) => (d.edit ? 'C\'est modifié.' : 'C\'est enregistré, je te le rappellerai.'),
  },
  {
    id: 'rulePay', page: '/engagements', title: (d, e) => (occOf(d, e)?.rule.kind === 'income' ? 'Revenu reçu' : 'Facture payée'),
    block: (_, e) => (dueRules(e).length ? undefined : 'Tu n\'as aucun paiement prévu dans les prochaines semaines.'),
    slots: [
      { key: 'ruleId', label: 'Paiement', kind: 'choice', ask: 'Quel paiement ?', words: /\b(?:paiement|facture)\b/, options: (_, e) => dueRules(e).map((p) => ({ id: p.rule.id, label: p.rule.label })) },
      { key: 'amount', label: 'Montant', kind: 'amount', silent: true, show: (d, e) => { const p = occOf(d, e); return p ? fmt(d.amount ?? p.remaining, d.currency ?? e.L.accCur(p.rule.accountId)) : undefined; } },
      account({ show: (d, e) => accName(e, d.accountId ?? occOf(d, e)?.rule.accountId) }), doneOn({ when: (d) => !d.vague }), whichDay(),
    ],
    recap: (d, e) => { const p = occOf(d, e)!; const inc = p.rule.kind === 'income' || p.rule.kind === 'loan_back'; return `${p.rule.label} du ${day(p.date)} : ${inc ? 'reçu' : 'payé'} ${fmt(d.amount ?? p.remaining, d.currency ?? e.L.accCur(p.rule.accountId))}, ${inc ? 'sur' : 'depuis'} ${accName(e, d.accountId ?? p.rule.accountId)}.`; },
    done: 'C\'est noté.',
  },
  // ------------------------------------------------------------ tontines
  {
    id: 'cotis', page: '/cotisations', title: (d) => (d.type === 'tontine' ? 'Nouvelle tontine' : 'Nouvelle cotisation'), open: 'D\'accord. Quel nom veux-tu lui donner ?',
    block: (_, e) => { const c = e.limit?.('cotisations'); return c !== undefined && cotisLive(e).length >= c ? `Ta formule permet ${c} tontine${c > 1 ? 's' : ''}. Il faut passer à la formule au-dessus pour en ajouter.` : undefined; },
    slots: [
      { key: 'name', label: 'Nom', kind: 'text', ask: 'Quel nom veux-tu lui donner ?', parse: (_t, _d, _e, said) => { const m = said.match(/\b(?:appelée?|nommée?|qui s'appelle|du nom de|avec le nom)\s+(.+?)(?=\s+(?:de|à|avec|chaque|par)\s+\d|\s+(?:chaque|avec|par)\b|[,.]|$)/i); return m ? cap(m[1].trim()) : undefined; } },
      { key: 'amount', label: 'Part de chacun', kind: 'amount', ask: 'Combien chaque membre doit-il verser ?', words: /\b(?:montant|part|somme)\b/ },
      { ...freq('À quel rythme ? Chaque jour, chaque semaine, chaque mois ou chaque année ?'), options: () => [{ id: 'daily', label: 'chaque jour' }, ...freqOpts()] },
      { key: 'startDate', label: 'Début', kind: 'date', ask: 'Quand commence le premier tour ?', words: /\b(?:date|debut)\b/ },
      { key: 'members', label: 'Membres', kind: 'names', ask: 'Qui sont les autres membres ? Dis leurs prénoms, ou seulement combien vous êtes en tout.', parse: (t, _d, _e, said) => { const m = /\b(?:tontine|cotisation|association)\b/.test(t) ? said.match(/\savec\s+(?!le nom|un|une)(.+)$/i) : null; return m ? cleanNames(m[1]) : undefined; }, show: (d) => (d.members ? `Moi, ${d.members.length > 6 ? `et ${d.members.length} autres` : d.members.join(', ')}` : undefined) },
      account(),
    ],
    warn: (d, e) => { const m = e.limit?.('participants'); return m !== undefined && (d.members?.length ?? 0) + 1 > m ? `Attention, ta formule permet ${m} membres : je garde les ${m} premiers.` : undefined; },
    recap: (d, e) => `${d.type === 'tontine' ? 'Tontine' : 'Cotisation'} « ${d.name} », ${money(d, e)} par membre, ${FREQ_SAY[d.freq as Freq]}, à partir du ${day(d.startDate)}, avec ${d.members.length > 4 ? `${d.members.length} autres membres` : d.members.join(', ')} et toi.`,
    done: 'La tontine est créée. Ajoute les numéros des membres quand tu veux, pour leur envoyer l\'invitation.',
  },
  {
    id: 'cotisPay', page: '/cotisations', title: 'Verser ma part de tontine', slots: [cotisSlot, { key: 'amount', label: 'Montant', kind: 'amount', silent: true, show: (d, e) => { const c = cotisOf(d, e); return c ? fmt(d.amount ?? myShare(c.id, e)?.remaining ?? c.amount, c.currency) : undefined; } }, account({ show: (d, e) => accName(e, d.accountId ?? myShare(d.cotisId, e)?.rule.accountId) }), doneOn()],
    block: (d, e) => { const no = noCotis(d, e); const c = cotisOf(d, e); return no ?? (c && !e.s.rules.some((r) => r.cotisationId === c.id && r.active) ? `Ta part n'est pas suivie dans « ${c.name} ». Ouvre la tontine et indique que tu en fais partie.` : c && !myShare(c.id, e) ? `Ta part de « ${c.name} » est déjà à jour.` : undefined); },
    recap: (d, e) => { const c = cotisOf(d, e)!; const sh = myShare(c.id, e)!; return `Tu as versé ${fmt(d.amount ?? sh.remaining, c.currency)} pour « ${c.name} », échéance du ${day(sh.date)}, depuis ${accName(e, d.accountId ?? sh.rule.accountId)}.`; },
    done: 'Ta part est notée.',
  },
  {
    id: 'cotisMember', page: '/cotisations', title: 'Versement d\'un membre', block: noCotis,
    slots: [cotisSlot,
      { key: 'memberId', label: 'Membre', kind: 'choice', ask: 'Quel membre a versé ?', words: /\b(?:membre|personne)\b/, options: (d, e) => (cotisOf(d, e)?.participants ?? []).filter((p) => p.id !== cotisOf(d, e)?.myParticipantId).map((p) => ({ id: p.id, label: p.name })) },
      { key: 'amount', label: 'Montant', kind: 'amount', silent: true, show: (d, e) => { const c = cotisOf(d, e); return c ? fmt(d.amount ?? memberNext(d, e)?.amount ?? c.amount, c.currency) : undefined; } }, doneOn()],
    recap: (d, e) => { const c = cotisOf(d, e)!; const n = memberNext(d, e); return `${c.participants.find((p) => p.id === d.memberId)?.name} a versé ${fmt(d.amount ?? n?.amount ?? c.amount, c.currency)} pour « ${c.name} »${n ? `, tour du ${day(n.period)}` : ''}${on(d, e)}.`; },
    done: 'Le versement est noté.',
  },
  {
    id: 'cotisAdd', page: '/cotisations', title: 'Ajouter un membre', block: noCotis,
    slots: [cotisSlot, { key: 'members', label: 'Nouveau membre', kind: 'names', ask: 'Quel est le nom du nouveau membre ?', parse: (_t, _d, _e, said) => { const m = said.match(/\b(?:ajoute|ajouter|rajoute|mets|inscris)\s+(?!une?\s|des\s)(.+?)\s+(?:à|a|dans|comme)\s/i); return m ? cleanNames(m[1]) : undefined; } }, { key: 'phone', label: 'Numéro', kind: 'phone', optional: true, ask: 'Quel est son numéro ? Sinon, dis « pas de numéro ».', when: (d) => !d.members || d.members.length === 1, show: (d) => (d.phone ? prettyPhone(d.phone) : undefined) }],
    warn: (d, e) => { const m = e.limit?.('participants'); return m !== undefined && (cotisOf(d, e)?.participants.length ?? 0) + (d.members?.length ?? 0) > m ? `Attention, ta formule permet ${m} membres par tontine.` : undefined; },
    recap: (d, e) => `J'ajoute ${d.members.join(', ')} à « ${cotisOf(d, e)?.name} »${d.phone ? `, avec le numéro ${prettyPhone(d.phone)}` : ''}.`, done: 'C\'est ajouté.',
  },
  {
    id: 'cotisExpense', page: '/cotisations', title: 'Dépense de la caisse', block: noCotis,
    slots: [cotisSlot, { key: 'amount', label: 'Montant', kind: 'amount', ask: 'Quel montant sort de la caisse ?' }, { key: 'label', label: 'Objet', kind: 'text', ask: 'C\'était pour quoi ?', parse: (_t, _d, e, said) => purpose(said, e, true) }, doneOn()],
    recap: (d, e) => `${money(d, e)} sortis de la caisse de « ${cotisOf(d, e)?.name} », pour : ${low(d.label)}.`, done: 'La dépense de la caisse est notée.',
  },
  // ------------------------------------------------------------ budget, épargne
  {
    id: 'budget', page: '/budgets', title: (d, e) => (budgetOf(d, e) ? 'Changer le budget' : 'Nouveau budget'), open: 'D\'accord. Un budget pour quelle catégorie, et de combien ? Par exemple « 20 000 pour les restaurants ».',
    slots: [
      { key: 'categoryId', label: 'Catégorie', kind: 'choice', ask: 'Pour quelle catégorie ? Par exemple transport, ou nourriture. Dis « tout » pour l\'ensemble de tes dépenses.', words: /\bcategorie\b/, options: (_, e) => [{ id: 'all', label: 'Toutes les dépenses', words: ['tout', 'toutes', 'global', 'ensemble'] }, ...e.s.categories.filter((c) => !c.archived && c.kind !== 'income').map((c) => ({ id: c.id, label: c.name }))], parse: (t, _, e) => (/\b(?:tout|toutes|global)\b/.test(t) ? 'all' : guessCategory(/\b(?:nourriture|manger|alimentation)\b/.test(t) ? 'marche' : t, e.s.categories, 'expense')) },
      { key: 'amount', label: 'Montant', kind: 'amount', ask: 'Quel montant ?' },
      { key: 'period', label: 'Période', kind: 'choice', silent: true, options: () => [{ id: 'weekly', label: 'chaque semaine', words: ['semaine', 'hebdomadaire'] }, { id: 'monthly', label: 'chaque mois', words: ['mois', 'mensuel'] }], words: /\bperiode\b/, parse: (t) => (/\b(?:par|chaque|la) semaine\b|hebdomadaire/.test(t) ? 'weekly' : /\b(?:par|chaque) mois\b|mensuel/.test(t) ? 'monthly' : undefined) },
    ],
    block: (d, e) => (d.period === 'weekly' && e.has && !e.has('budget_advanced') ? 'Le budget à la semaine est dans la formule Pro. Dis « budget par mois » et je le crée.' : undefined),
    recap: (d, e) => { const b = budgetOf(d, e); return `Budget ${d.categoryId === 'all' ? 'pour toutes tes dépenses' : `« ${e.s.categories.find((c) => c.id === d.categoryId)?.name} »`} : ${money(d, e)} ${d.period === 'weekly' ? 'par semaine' : 'par mois'}${b ? `, au lieu de ${fmt(b.amount, e.main)}` : ''}.`; },
    done: 'Le budget est enregistré.',
  },
  {
    id: 'goal', page: '/epargne', title: (d) => (d.edit ? 'Modifier l\'objectif' : 'Nouvel objectif d\'épargne'), open: 'D\'accord. Tu veux épargner pour quoi, combien, et pour quand ?',
    slots: [
      { key: 'editId', label: 'Objectif', kind: 'choice', ask: 'Quel objectif veux-tu modifier ?', when: (d) => !!d.edit, options: (_, e) => goalsLive(e).map((g) => ({ id: g.id, label: g.name })) },
      { key: 'name', label: 'Objectif', kind: 'text', ask: 'Tu veux épargner pour quoi ?', parse: (t, d, e, said) => (d.edit ? undefined : purpose(said, e) ?? (/objectif(?: d'epargne)?$/.test(bits(said, e.ref, e.main).rest) ? undefined : named("objectif(?: d'epargne)?")(t, d, e, said))) },
      { key: 'amount', label: 'Montant', kind: 'amount', ask: 'Quel montant veux-tu atteindre ?' },
      { key: 'deadline', label: 'Pour le', kind: 'date', optional: true, ask: 'Pour quelle date ? S\'il n\'y a pas de date, dis « pas de date ».', show: (d) => (d.deadline ? day(d.deadline) : 'pas de date') },
    ],
    load: (d, e) => { const g = e.s.goals.find((x) => x.id === d.editId)!; return { name: g.name, amount: g.target, currency: g.currency, deadline: g.deadline ?? undefined }; },
    block: (d, e) => (d.edit && !goalsLive(e).length ? 'Tu n\'as pas encore d\'objectif d\'épargne.' : undefined),
    recap: (d, e) => `Objectif « ${d.name} » : ${money(d, e)}${d.deadline ? `, pour le ${day(d.deadline)}` : ', sans date limite'}.`, done: (d) => (d.edit ? 'L\'objectif est modifié.' : 'L\'objectif est créé.'),
  },
  {
    id: 'goalMove', page: '/epargne', title: (d) => (d.dir === -1 ? 'Retirer de mon épargne' : 'Verser sur mon épargne'),
    block: (_, e) => (goalsLive(e).length ? undefined : 'Tu n\'as pas encore d\'objectif d\'épargne. Dis « crée un objectif » et je le prépare avec toi.'),
    slots: [
      { key: 'goalId', label: 'Objectif', kind: 'choice', ask: 'Pour quel objectif ?', words: /\bobjectif\b/, options: (_, e) => goalsLive(e).map((g) => ({ id: g.id, label: g.name, words: g.isEmergency ? ['urgence'] : [] })) },
      { key: 'amount', label: 'Montant', kind: 'amount', ask: 'Quel montant ?' },
      account({ silent: false, optional: true, when: (d, e) => !!e.s.goals.find((g) => g.id === d.goalId)?.accountId, ask: (d) => (d.dir === -1 ? 'Sur quel compte va l\'argent ? Dis « aucun » s\'il ne bouge pas.' : 'De quel compte sort l\'argent ? Dis « aucun » s\'il est déjà sur ton épargne.'), options: (d, e) => accOpts(e, e.s.goals.find((g) => g.id === d.goalId)?.accountId ?? undefined) }), doneOn({ when: (d) => !d.vague }), whichDay(),
    ],
    warn: (d, e) => { const g = e.s.goals.find((x) => x.id === d.goalId)!; return d.dir === -1 && (d.currency ?? e.main) === g.currency && d.amount > e.L.goalSaved(g) ? `Attention, il n'y a que ${fmt(e.L.goalSaved(g), g.currency)} de côté.` : undefined; },
    recap: (d, e) => { const g = e.s.goals.find((x) => x.id === d.goalId)!; const a = accName(e, d.accountId); return d.dir === -1 ? `Je retire ${money(d, e)} de « ${g.name} »${a ? `, vers ${a}` : ''}.` : `Je mets ${money(d, e)} de côté pour « ${g.name} »${a ? `, depuis ${a}` : ''}.`; },
    done: (d) => (d.dir === -1 ? 'Le retrait est noté.' : 'C\'est mis de côté. Bravo !'),
  },
  // ------------------------------------------------------------ comptes
  {
    id: 'account', page: '/comptes', title: 'Nouveau compte', open: 'D\'accord. Quel compte veux-tu ajouter ? Par exemple MTN MoMo, espèces, ou ta banque.',
    slots: [
      { key: 'name', label: 'Nom', kind: 'text', ask: 'Quel compte veux-tu ajouter ? Par exemple MTN MoMo, espèces, ou ta banque.', parse: (t, _d, _e, said) => { const m = t.match(/\b(mtn momo|momo|mtn|moov money|moov|celtiis cash|celtiis|wave|especes?|cash|ecobank|boa|uba|nsia|orabank|bsic|livret)\b/); return m ? ({ momo: 'MTN MoMo', mtn: 'MTN MoMo', 'mtn momo': 'MTN MoMo', moov: 'Moov Money', 'moov money': 'Moov Money', celtiis: 'Celtiis Cash', 'celtiis cash': 'Celtiis Cash', espece: 'Espèces', especes: 'Espèces', cash: 'Espèces', boa: 'BOA', uba: 'UBA', nsia: 'NSIA', bsic: 'BSIC' } as Record<string, string>)[m[1]] ?? cap(m[1]) : /\bappele|nomme/.test(t) ? cleanText(t.replace(/^.*\b(?:appelee?|nommee?) /, ''), said) : undefined; } },
      { key: 'amount', label: 'Solde actuel', kind: 'amount', ask: 'Combien y a-t-il dessus en ce moment ?', words: /\b(?:solde|montant|somme)\b/, parse: zero },
    ],
    warn: (d, e) => (live(e).some((a) => norm(a.name) === norm(d.name)) ? 'Attention, tu as déjà un compte de ce nom.' : undefined),
    recap: (d, e) => `Nouveau compte « ${d.name} », avec ${money(d, e)} dessus.`, done: 'Le compte est créé.',
  },
  {
    id: 'balance', page: '/comptes', title: 'Corriger un solde', block: (_, e) => (live(e).length ? undefined : 'Tu n\'as pas encore de compte. Dis « crée un compte ».'),
    slots: [{ ...account(), silent: false, ask: 'Quel compte ?' }, { key: 'amount', label: 'Vrai solde', kind: 'amount', ask: (d, e) => `Combien y a-t-il vraiment sur ${accName(e, d.accountId)} ?`, words: /\b(?:solde|montant|somme)\b/, parse: zero }],
    recap: (d, e) => `Le solde de ${accName(e, d.accountId)} passe de ${fmt(e.L.balances.get(d.accountId) ?? 0, e.L.accCur(d.accountId))} à ${fmt(d.amount, d.currency ?? e.L.accCur(d.accountId))}.`, done: 'Le solde est corrigé.',
  },
  // ------------------------------------------------------------ projets, envies, catégories
  { id: 'project', page: '/projets', title: 'Nouveau projet', open: 'D\'accord. Quel est le nom du projet ?', slots: [{ key: 'name', label: 'Nom', kind: 'text', ask: 'Quel est le nom du projet ?', parse: named('projet') }, { key: 'amount', label: 'Budget', kind: 'amount', optional: true, ask: 'Quel est son budget ? Sinon, dis « pas de budget ».', words: /\b(?:budget|montant)\b/ }, { key: 'endDate', label: 'Fin prévue', kind: 'date', silent: true }], recap: (d, e) => `Projet « ${d.name} »${d.amount ? `, avec un budget de ${money(d, e)}` : ', sans budget pour l\'instant'}${d.endDate ? `, à finir le ${day(d.endDate)}` : ''}.`, done: 'Le projet est créé.' },
  { id: 'wish', page: '/simulations', feature: 'simulations', title: 'Ajouter une envie', open: 'D\'accord. Qu\'est-ce que tu aimerais acheter, et à quel prix ?', slots: [{ key: 'name', label: 'Quoi', kind: 'text', ask: 'Qu\'est-ce que tu aimerais acheter ?', parse: named('envie') }, { key: 'amount', label: 'Prix', kind: 'amount', ask: 'Quel est le prix ?' }], recap: (d, e) => `Envie : ${low(d.name)}, à ${money(d, e)}.`, done: 'C\'est ajouté à ta liste d\'envies.' },
  { id: 'category', page: '/parametres?tab=categories', title: 'Nouvelle catégorie', slots: [{ key: 'name', label: 'Nom', kind: 'text', ask: 'Quel nom pour cette catégorie ?', parse: named('categorie') }, { key: 'kind', label: 'Pour', kind: 'choice', ask: 'C\'est pour des dépenses ou pour des revenus ?', options: () => [{ id: 'expense', label: 'dépenses', words: ['depense'] }, { id: 'income', label: 'revenus', words: ['revenu', 'entrees'] }] }], recap: (d) => `Catégorie « ${d.name} », pour les ${d.kind === 'income' ? 'revenus' : 'dépenses'}.`, done: 'La catégorie est créée.' },
  // ------------------------------------------------------------ budget de la maison
  { id: 'famExpense', page: '/famille', feature: 'family', title: 'Dépense de la maison', slots: [{ key: 'amount', label: 'Montant', kind: 'amount', ask: 'Quel montant ?' }, { key: 'label', label: 'Objet', kind: 'text', ask: 'C\'était pour quoi ?', parse: (_t, _d, e, said) => purpose(said.replace(/\bpour la (?:maison|famille)\b/i, ''), e, true) }, doneOn()], recap: (d, e) => `Dépense de la maison : ${money(d, e)}, pour : ${low(d.label)}. Toute la famille la verra.`, done: 'C\'est noté dans le budget de la maison.' },
  { id: 'famInvite', page: '/famille', feature: 'family', title: 'Inviter dans la famille', slots: [{ key: 'phone', label: 'Numéro', kind: 'phone', ask: 'Quel est le numéro de la personne ? Celui de son compte FinPilot.', show: (d) => (d.phone ? prettyPhone(d.phone) : undefined) }], recap: (d) => `J'invite le ${prettyPhone(d.phone)} dans ta famille.`, done: 'L\'invitation est déposée. Envoie-lui aussi le lien depuis la page Famille.' },
  // ------------------------------------------------------------ réglages
  { id: 'userName', page: '/parametres', title: 'Mon prénom', slots: [{ key: 'name', label: 'Prénom', kind: 'person', ask: 'Quel est ton prénom ?', parse: (_t, _d, _e, said) => { const m = said.match(/\b(?:m'appelle|appelle[- ]moi|mon (?:pré)?nom (?:est|c'est)|prénom (?:en|par|à))\s+(.+)$/i); return m ? cleanPerson(plain(m[1]), m[1]) : undefined; } }], recap: (d) => `Je t'appellerai ${d.name}.`, done: (d) => `Enchanté, ${d.name}.` },
  { id: 'safety', page: '/parametres?tab=alertes', title: 'Seuil de sécurité', slots: [{ key: 'amount', label: 'Seuil', kind: 'amount', ask: 'Sous quel montant ne veux-tu jamais descendre ?', parse: zero, words: /\b(?:seuil|montant)\b/ }], recap: (d, e) => `Ton seuil de sécurité passe à ${money(d, e)}.`, done: 'Le seuil est changé.' },
  { id: 'autolock', page: '/parametres?tab=securite', title: 'Verrouillage automatique', slots: [{ key: 'min', label: 'Après', kind: 'choice', ask: 'Après combien de minutes sans rien toucher ? 1, 2, 5, 10, 15 ou 30 ?', options: () => [1, 2, 5, 10, 15, 30].map((m) => ({ id: String(m), label: `${m} minute${m > 1 ? 's' : ''}`, words: [String(m)] })) }], recap: (d) => `FinPilot se verrouille après ${d.min} minute${d.min === '1' ? '' : 's'} sans activité.`, done: 'C\'est réglé.' },
  { id: 'currency', page: '/parametres', title: 'Devise principale', slots: [{ key: 'cur', label: 'Devise', kind: 'choice', ask: 'Quelle devise veux-tu ?', options: () => Object.entries(CURRENCIES).map(([id, c]) => ({ id, label: c.name, words: [id.toLowerCase(), ...({ XOF: ['franc cfa', 'fcfa', 'cfa', 'francs'], EUR: ['euro', 'euros'], USD: ['dollar', 'dollars'], NGN: ['naira', 'nairas'], GHS: ['cedi', 'cedis'] } as Record<string, string[]>)[id] ?? []] })) }], recap: (d) => `Ta devise principale devient : ${CURRENCIES[d.cur]?.name}. Tous les totaux seront convertis.`, done: 'La devise est changée.' },
  // ------------------------------------------------------------ supprimer, suspendre
  {
    id: 'remove', danger: true, page: '/', title: (d) => `${cap(REMOVABLE[d.what].verb ?? 'supprimer')} ${REMOVABLE[d.what].name}`,
    slots: [{ key: 'targetId', label: 'Élément', kind: 'choice', ask: (d) => REMOVABLE[d.what].ask, options: (d, e) => REMOVABLE[d.what].list(d, e) }],
    block: (d, e) => (REMOVABLE[d.what].list(d, e).length ? undefined : d.what === 'resume' ? 'Tu n\'as aucun paiement suspendu.' : 'Je ne trouve rien qui corresponde.'),
    recap: () => '', question: (d, e) => { const r = REMOVABLE[d.what]; return `Veux-tu vraiment ${r.verb ?? 'supprimer'} ${r.name} : ${r.list(d, e).find((o) => o.id === d.targetId)?.label} ? ${r.note ?? ''}`.trim(); },
    done: (d) => (d.what === 'pause' ? 'C\'est suspendu.' : d.what === 'resume' ? 'C\'est repris.' : d.what === 'skip' ? 'L\'échéance est annulée.' : 'C\'est supprimé.'),
  },
  // ------------------------------------------------------------ session
  { id: 'logout', danger: true, page: '/parametres?tab=synchro', title: (d) => (d.local ? 'Verrouiller' : d.all ? 'Déconnecter tous les appareils' : 'Déconnexion'), slots: [], recap: () => '', question: (d) => (d.local ? 'Tu n\'as pas de compte en ligne connecté sur ce téléphone. Veux-tu que je verrouille l\'application ? Il faudra ton code pour la rouvrir.' : d.all ? 'Veux-tu vraiment te déconnecter sur tous tes appareils ? Il faudra te reconnecter partout.' : 'Veux-tu vraiment te déconnecter de ton compte ? Il faudra ton code, puis ton mot de passe, pour revenir en ligne.'), done: (d) => (d.local ? 'Application verrouillée.' : 'Tu es déconnecté. À bientôt !') },
];
defs.push(...moreDefs({ account, doneOn, cotisSlot, accOpts, accName, freqSay: FREQ_SAY, freqOpts }));
export const FLOWS: Record<string, FlowDef> = Object.fromEntries(defs.map((d) => [d.id, d]));

function budgetOf(d: Data, e: FlowEnv) { return e.s.budgets.find((b) => b.active && (b.categoryId ?? 'all') === d.categoryId && !b.projectId); }
export function myShare(cotisId: string, e: FlowEnv) {
  const rule = e.s.rules.find((r) => r.cotisationId === cotisId && r.active);
  return rule ? pendingOccurrences([rule], e.s.occurrences, e.ref, addDays(e.ref, 31), 365, e.ref)[0] : undefined;
}
export function memberNext(d: Data, e: FlowEnv) {
  const c = cotisOf(d, e);
  return c && d.memberId ? standingOf(c, e.s.cotisPayments.filter((p) => p.cotisationId === c.id), d.memberId, e.ref).next : undefined;
}

// ------------------------------------------------------------------ reconnaître la demande
const MAKE = '(?:cree[rzs]?|creer|ajoute[rz]?|rajoute[rz]?|enregistre[rz]?|note[rz]?|nouvelle|nouveau|nouvel|fais|faire|mets|mettre|inscri[st]|inscrire|lance[rz]?|demarre[rz]?|commence[rz]?|ouvre[rz]? une?|ouvrir une?|prepare[rz]?|programme[rz]?|planifie[rz]?|prevois|prevoir|configure[rz]?|definis|definir|fixe[rz]?|une?)';
const DEL = '(?:supprime[rz]?|efface[rz]?|enleve[rz]?|retire[rz]?|annule[rz]?|archive[rz]?|cloture[rz]?|arrete[rz]?|suspend[sre]*|ferme[rz]?)';
const EDIT = '(?:change[rz]?|modifie[rz]?|corrige[rz]?|rectifie[rz]?|repousse[rz]?|reporte[rz]?|augmente[rz]?|baisse[rz]?|diminue[rz]?|renomme[rz]?|mets a jour|mettre a jour)';
const ART = "(?: ?(?:(?:moi|nous|lui|une?|des?|du|les?|la|mon|ma|mes|cette|cet|ce|nouvelle|nouveau|nouvel|autre|petite?|grosse?|gros)(?= |$)|l'|d'))*";
const POLITE = /^(?:(?:(?:pito|s'il te plait|s'il vous plait|stp|svp|ok|alors|bon|bonjour|bonsoir|salut|dis|est ce que|tu peux|peux tu|pourrais tu|tu pourrais|tu dois|je veux(?: que tu)?|je voudrais(?: que tu)?|je souhaite|j'aimerais(?: que tu)?|j'ai envie de|aide moi a|il faut|on va|maintenant|et|me)(?=\s|$)|m')\s*)+/;
const act = (t: string, verb: string, noun: string) => new RegExp(`^${verb}\\b${ART} ?(?:${noun})s?\\b(.*)$`).exec(t);
const ASK = /^(?:a qui|qui|combien|quand|quel(?:le)?s?|comment|pourquoi|qu'est|que |c'est quoi|dis moi|donne moi|montre|affiche|ouvre (?:mes|la page|les)|est il|ai je|puis je|peux je|vais je|dois je|ou en|resume)\b/;

const ASKING = /^(?:pito )?(?:si (?:je|j'|on) .*(?:\bcombien\b|\breste)|est ce (?:que |qu')(?!tu (?:peux|pourrais|veux))|est ce (?:que |qu')(?=tu sais)|qui |a qui |c'est a qui|(?!.*\d{3}).*\bcombien\b|quand |pourquoi |comment |quel(?:le)?s? )/;

/** Trouve l'action demandée et range tout ce que la phrase dit déjà. null = pas une action de cette liste. */
export function detect(said: string, e: FlowEnv): FlowState | null {
  const full = plain(said);
  // « Est-ce qu'Awa a payé ? » demande, « Awa a payé » enregistre : une question ne note jamais rien.
  if (ASKING.test(full)) return null;
  const t = full.replace(POLITE, '').trim();
  /** « supprime la dette de Sena » alors qu'il n'y a que Koffi : on le dit, on ne choisit pas à sa place. */
  const strict = (st: FlowState, key: string, tail: string): FlowState => {
    const x = FLOWS[st.id].slots.find((y) => y.key === key)!;
    const opts = x.options?.(st.data, e) ?? [];
    const r = bits(tail, e.ref, e.main).rest.replace(/\b(?:de|du|des|d'|la|le|les|l'|a|au|avec|envers|pour|mon|ma|mes|une?|qui|que|prevue?|en cours|s'il te plait)\b/g, ' ').replace(/['\s]+/g, ' ').trim();
    if (!r || !opts.length || pickOption(plain(tail), opts, false)) return st;
    return { ...st, data: { ...st.data, [key]: undefined, unknown: `Je ne trouve pas « ${nice(said, r)} ». Tu as : ${opts.slice(0, 6).map((o) => o.label).join(', ')}.` } };
  };
  const go = (id: string, data: Data = {}, text: string | null = said) => begin(id, data, e, text ?? undefined);
  const acc = (x = full) => guessAccountStrict(x, e.s.accounts) ?? e.s.accounts.find((a) => !a.archived && !a.projectId && a.liquid)?.id ?? live(e)[0]?.id;

  // Session
  if (/\b(?:deconnect\w*|deconnexion|des connecte\w*)\b/.test(t) && !ASK.test(t) && !/\b(?:suis|ete|etait|a)\b.*deconnect/.test(t) || /^(?:ferme[rz]?|quitte[rz]?|sors|sortir) (?:de )?(?:ma session|mon compte|la session|du compte)\b/.test(t)) return go('logout', { all: /\bpartout\b|\btous (?:les|mes) (?:appareils|telephones)\b|\btoutes les sessions\b/.test(t) }, null);
  if (ASK.test(t) || /\b(?:combien|quoi)\b/.test(t) || (/\?\s*$/.test(said) && !new RegExp(`^${MAKE}\\b`).test(t))) return null;

  const more = detectMore({ t, full, said, e, go, acc });
  if (more) return more;

  // Modifier
  if (/\bderniere? (?:operation|depense|entree|saisie|transaction|revenu|chose)\b/.test(t)) return null;
  if (act(t, EDIT, "(?:(?:montant|date|echeance|personne|nom) (?:de |du |d'))?" + ART + " ?(?:dette|creance|pret)")) return edit('debt', said, t, e);
  if (act(t, EDIT, "(?:(?:montant|date|echeance|nom|rythme) (?:de |du |d'))?" + ART + " ?(?:facture|loyer|abonnement|paiement prevu|revenu prevu|salaire|charge)")) return edit('rule', said, t, e);
  if (act(t, EDIT, "(?:(?:montant|date|nom) (?:de |du |d'))?" + ART + ' ?(?:objectif|epargne)')) return edit('goal', said, t, e);
  if (act(t, EDIT, 'solde') || /^(?:le |mon )?(?:vrai )?solde (?:de |du |sur )?.+ est (?:de )?\d/.test(t) || act(t, EDIT, 'compte')) return go('balance');
  if (act(t, EDIT, 'budget')) return go('budget', { period: 'monthly' });
  if (act(t, EDIT, '(?:pre)?nom') || /^(?:je )?m'appelle \p{L}|^appelle moi \p{L}|^mon (?:pre)?nom (?:est|c'est)/u.test(full.replace(/^pito /, ''))) return go('userName');
  if (act(t, `(?:${EDIT}|${MAKE}|passe[rz]?)`, '(?:devise|monnaie)')) return go('currency');
  if (act(t, `(?:${EDIT}|${MAKE})`, 'seuil')) return go('safety');
  if (act(t, `(?:${EDIT}|${MAKE}|regle[rz]?)`, 'verrouillage')) return go('autolock');

  // Supprimer, suspendre
  const rm = (noun: string) => act(t, DEL, noun);
  const del = (what: string, tail = '') => strict(go('remove', { what }), 'targetId', tail);
  let m: RegExpExecArray | null;
  if ((m = rm('(?:dette|creance|pret)'))) return del('debt', m[1]);
  if ((m = rm('budget'))) return del('budget', m[1]);
  if ((m = rm("objectif(?: d'epargne)?"))) return del('goal', m[1]);
  if ((m = rm('(?:tontine|cotisation)'))) return del('cotis', m[1]);
  if ((m = rm('projet'))) return del('project', m[1]);
  if ((m = rm('envie'))) return del('wish', m[1]);
  if ((m = rm("(?:prochaine )?echeance"))) return del('skip', m[1]);
  if ((m = rm('(?:facture|abonnement|paiement prevu|paiement regulier|revenu prevu|loyer|charge)'))) return del(/^(?:suspend|arrete)/.test(t) ? 'pause' : 'rule', m[1]);
  if ((m = rm('compte')) && !/compte (?:finpilot|en ligne)|mon compte$/.test(t)) return del('account', m[1]);
  if ((m = rm('(?:operation|depense|transaction|revenu|achat)'))) return go('remove', { what: 'tx', q: m[1] });

  // Dettes et prêts
  const owe = t.match(/^(?:(?:note[rz]?|enregistre[rz]?|ajoute[rz]?|ecris|marque[rz]?|inscris)(?: moi)? (?:que |qu'|sue ))?(?:(?:moi )?(?:je|on|j'ai) (?:lui |leur )?(?:doi[st]|doit|doie)|(.+?) (?:me|m'|nous) (?:doit|doivent|doi))\b\s*(.*)$/);
  if (owe && !owe[1]) {
    const next = owe[2];
    const verb = /^(?:\w+(?:er|ir|re|oir))\b/.exec(next)?.[0];
    if (verb && /^(?:payer|regler)$/.test(verb)) { if (!live(e).length) return null; return go('rule', { kind: 'expense', accountId: acc(), label: ruleLabel(next, said, e), ...(findFreq(full) ? {} : { freq: 'once' }) }); }
    if (!verb || /^(?:rembourser|rendre|remettre)$/.test(verb)) return go('debt', { direction: 'dette' });
    return null;
  }
  if (owe) return go('debt', { direction: 'creance' });
  const lui = t.match(/^(.+?) je lui (?:dois|doit)\b(.*)$/);
  if (lui) return go('debt', { direction: 'dette' }, `je dois ${lui[2]} à ${nice(said, lui[1])}`);
  if (/\b(?:paye|payer|regle|regler|solde|solder|rembourser?)\b.*\b(?:ma|la|une) dette\b/.test(t)) return go('debtPay', { dir: 'dette', accountId: acc() });
  const lend = /^(?:j'ai )?(prete|emprunte)[rz]?\b/.exec(full.replace(/^pito /, ''));
  if (lend && (!/^j'ai/.test(full) || !extractAmount(full, e.main))) return go('debt', { direction: lend[1] === 'prete' ? 'creance' : 'dette', accountId: acc() });
  if (act(t, MAKE, "(?:dette|argent (?:que )?je dois|emprunt)") || /^(?:j'ai (?:encore )?une (?:nouvelle )?dette|dette\b)/.test(full)) return go('debt', { direction: 'dette' });
  if (act(t, MAKE, "(?:creance|pret|argent qu'on me doit)") || /^creance\b/.test(t)) return go('debt', { direction: 'creance' });
  if (/^(?:j'ai )?rembourse[rz]?\b/.test(full.replace(/^pito /, '')) && !/\b(?:secu|mutuelle)\b/.test(t) && !extractAmount(full, e.main)) return go('debtPay', { dir: 'dette', accountId: acc() });
  if (act(t, MAKE, 'remboursement')) return go('debtPay', { ...(/\b(?:recu|de la part)\b/.test(t) ? { dir: 'creance' } : {}), accountId: acc() });
  if (/\bm'a (?:tout )?rembourse/.test(full) && !extractAmount(full, e.main)) return go('debtPay', { dir: 'creance', accountId: acc() });

  // Famille
  if (/\b(?:famille|maison)\b/.test(t)) {
    if (/^(?:invite[rz]?|ajoute[rz]?|fais entrer)\b.*\bfamille\b/.test(t)) return go('famInvite');
    if (act(t, MAKE, "(?:depense|achat)") && /\b(?:de|pour|dans) (?:la |le budget de la )?(?:maison|famille)\b/.test(t)) return go('famExpense', { date: e.ref });
  }

  // Tontines
  const inCotis = /\b(?:tontine|cotisation|association)\b/.test(t) || /\b(?:la|notre) caisse\b/.test(t);
  if (/^(?:ajoute[rz]?|rajoute[rz]?|inscris|mets)\b/.test(t) && (/\bmembres?\b/.test(t) || (inCotis && !act(t, MAKE, '(?:tontine|cotisation)') && !extractAmount(full, e.main)))) return go('cotisAdd');
  if (inCotis && act(t, MAKE, '(?:depense|achat|sortie)') && /\bcaisse\b/.test(t)) return go('cotisExpense');
  if (act(t, MAKE, '(?:tontine|cotisation|association)')) { const type = /\btontine\b/.test(t) ? 'tontine' : 'association'; return go('cotis', { type, accountId: acc() }, said.replace(/pour (?=\w+ (?:chaque|par))/i, '')); }
  const mise = /^(?:la |sa )?(?:mise|part|cotisation) d(?:e |')([\p{L}' -]+?) (?:est|a ete) (?:bien )?(?:arrivee?|tombee?|entree?|payee?|versee?|la|recue?)\b/u.exec(t);
  if (mise || (/\b(?:verse|paye|cotise|donne|regle)\b/.test(t) && !/^(?:j'ai|je)\b/.test(t))) {
    // « Awa a versé sa part »
    const m = t.match(/^(?:note[rz]? que )?(.+?) (?:a|vient de) (?:deja )?(?:verser?|payer?|cotiser?|donner?|regler?)\b/);
    const who = mise?.[1].trim() ?? m?.[1].trim();
    const hit = (who ? cotisLive(e) : []).flatMap((c) => c.participants.filter((p) => p.id !== c.myParticipantId && norm(p.name) === who).map((p) => ({ c, p })));
    if (hit?.length && !/\bm'a\b/.test(t)) { const named = hit.find((h) => t.includes(norm(h.c.name))) ?? (hit.length === 1 ? hit[0] : undefined); return go('cotisMember', named ? { cotisId: named.c.id, memberId: named.p.id, ...turns(t, named.c) } : {}); }
  }
  if (act(t, MAKE, '(?:versement|paiement)') && inCotis) return go('cotisMember');

  // Épargne
  const goalNamed = goalsLive(e).some((g) => t.includes(norm(g.name)));
  if (/^(?:verse[rz]?|mets|mettre|ajoute[rz]?|depose[rz]?|j'ai (?:mis|verse|epargne|economise)|epargne[rz]?|economise[rz]?)\b/.test(t) && /\b(?:de cote|epargne[rz]?|economise[rz]?|objectif)\b/.test(t) && !/\bpour (?:une?|des)\b/.test(t) && (goalNamed || !/\bpour\b/.test(t)) && !act(t, MAKE, '(?:objectif|budget)') && goalsLive(e).length && !/\bcompte\b/.test(t)) return go('goalMove', { dir: 1 });
  if (/^(?:retire[rz]?|prends|prendre|enleve[rz]?|sors|j'ai (?:retire|pris|sorti|preleve))\b/.test(t) && (goalNamed || /\b(?:epargne|objectif)\b/.test(t)) && !/\b(?:vers|compte)\b/.test(t)) return go('goalMove', { dir: -1 });
  if (act(t, MAKE, 'objectif') || (act(t, MAKE, 'epargne') && !extractAmount(full, e.main))) return go('goal');

  // Paiements prévus
  const due = dueRules(e).filter((p) => !p.rule.cotisationId && !p.rule.debtId);
  const paid = /^(?:j'ai|on a|je viens de|c'est bon j'ai) (?:deja )?(?:paye|regle|recu|touche|encaisse)r?e?\b(.*)$/.exec(full.replace(/^pito /, ''));
  if (paid) {
    const x = due.find((p) => ` ${paid[1].replace(/\b[ld]'/g, ' ')} `.replace(/\s+/g, ' ').includes(` ${norm(p.rule.label)} `));
    const inc = /\b(?:recu|touche|encaisse)/.test(full);
    if (x && (x.rule.kind === 'income') === inc) return go('rulePay', { ruleId: x.rule.id });
  }
  const pay = /^(?:paye[rz]?|regle[rz]?)\b(.*)$/.exec(t);
  const toPay = pay && due.find((p) => ` ${pay[1]} `.includes(` ${norm(p.rule.label)} `));
  if (toPay) return go('rulePay', { ruleId: toPay.rule.id });
  // « J'ai cotisé », « j'ai cotisé 10 000 » : ma part de tontine, s'il y en a une
  if (cotisLive(e).length && /^(?:j'ai|je viens de) (?:deja |bien )?cotiser?\b/.test(t) && !/\bpour (?!la tontine|ma tontine|(?:\d+|le) mois|janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre)/.test(t)) return go('cotisPay', { accountId: acc() });
  // « Je vais payer 5 000 au maçon demain » : un paiement prévu, pas une dépense faite
  const will = /^(?:.*? )?(?:je vais|on va|je dois|il faut|je paierai|je payerai) ?(?:payer|regler|acheter|donner|verser)?\b/.test(plain(said)) && !/\b(?:combien|si|quand|est ce|puis je|peux)\b/.test(t) && !/\?/.test(said);
  if (will && extractAmount(full, e.main) && findDate(full, e.ref)?.date && findDate(full, e.ref)!.date > e.ref) { const b = bits(full, e.ref, e.main); const what = b.rest.replace(/^.*?\b(?:payer|regler|acheter|donner|verser|paierai|payerai)\b/, '').replace(/^\s*(?:a|au|aux|le|la|les|du|de|des|un|une|pour|mon|ma|mes)\s+(?:(?:le|la|les|mon|ma|mes)\s+)?/, '').trim(); return begin('rule', { kind: 'expense', label: what ? cleanText(what, said) : undefined, amount: b.amount, currency: b.currency, freq: 'once', startDate: b.date, accountId: acc() }, e); }
  if (/^(?:me )?rappelle[rz]?(?: moi)? (?:de |d'|qu'il faut |que je dois )?(?:payer|regler|acheter)\b/.test(t) && live(e).length) return go('rule', { kind: 'expense', accountId: acc(), label: ruleLabel(t.replace(/^.*?(?=payer|regler|acheter)/, ''), said, e), ...(findFreq(full) ? {} : { freq: 'once' }) });
  if (/^(?:marque[rz]?|coche[rz]?|valide[rz]?)\b.*\b(?:paye|payee|recu|recue|regle|reglee)\b/.test(t)) return go('rulePay');
  const soon = act(t, MAKE, "(?:facture|paiement prevu|paiement regulier|depense (?:prevue|reguliere|mensuelle|fixe)|charge(?: fixe)?|abonnement|loyer|echeance|rappel)");
  if (soon) return go('rule', { kind: 'expense', accountId: acc(), label: ruleLabel(t, said, e) });
  if (act(t, MAKE, '(?:revenu (?:prevu|regulier|mensuel|fixe)|salaire)') && (findFreq(full) || findDate(full, e.ref) || /prevu|regulier|mensuel|fixe/.test(t) || !extractAmount(full, e.main))) return go('rule', { kind: 'income', accountId: acc(), label: /\bsalaire\b/.test(t) ? 'Salaire' : undefined });

  // Comptes, projets, envies, catégories
  if (act(t, MAKE, 'compte') && !/compte (?:finpilot|en ligne)/.test(t)) return go('account');
  if (act(t, MAKE, 'projet')) return go('project');
  if (act(t, MAKE, '(?:envie|liste d\'envies|achat futur)')) return go('wish');
  if (act(t, MAKE, 'categorie')) return go('category');
  if (act(t, MAKE, 'budget') && !extractAmount(full, e.main)) return go('budget', { period: 'monthly' });
  if (act(t, MAKE, '(?:transfert|virement)') && !extractAmount(full, e.main)) return go('transfer');
  if (act(t, MAKE, '(?:depense|achat)') && !extractAmount(full, e.main)) return go('tx', { kind: 'expense', accountId: acc(), date: e.ref });
  if (act(t, MAKE, '(?:revenu|recette|rentree|entree|vente)') && !extractAmount(full, e.main)) return go('tx', { kind: 'income', accountId: acc(), date: e.ref });
  if (/^(?:ajoute[rz]?|note[rz]?|enregistre[rz]?)(?: moi)?(?: une)?(?: operation| transaction)?$/.test(t)) return go('tx', { kind: 'expense', accountId: acc(), date: e.ref });
  return null;
}

/** Nom de la facture dans la phrase : « crée une facture SBEE de 10 000 le 5 » → « SBEE ». */
function ruleLabel(t: string, said: string, e: FlowEnv): string | undefined {
  let r = bits(t, e.ref, e.main).rest.replace(new RegExp(`^${MAKE}\\b${ART}`), ' ').trim();
  r = r.replace(/\b(?:payer|regler)\b/, ' ').replace(/\b(?:facture|paiement(?: prevu| regulier)?|depense(?: prevue| reguliere| mensuelle| fixe)?|charge(?: fixe)?|echeance|rappel|abonnement(?= \w))\b/g, ' ').replace(/\s+/g, ' ').trim();
  return cleanText(r.replace(/^(?:(?:pour|de|d'|du|la|le|l'|qui s'appelle)(?=\s|$)\s*|[ld]')+/, ''), said);
}
/** « change la date de la dette de Koffi au 20 janvier » : l'élément d'abord, puis ce qui change. */
function edit(id: string, said: string, t: string, e: FlowEnv): FlowState {
  let st = begin(id, { edit: true }, e);
  if (!st.data.editId) { const editId = begin(id, { edit: true }, e, said).data.editId; if (editId) st = begin(id, { edit: true, editId }, e); }
  if (!st.data.editId) {
    const x = FLOWS[id].slots[0];
    const opts = x.options?.(st.data, e) ?? [];
    const who = bits(t.replace(/^.*?\b(?:dette|creance|pret|facture|paiement prevu|objectif)\b/, ''), e.ref, e.main).rest.match(/^(?:de |d'|du |avec |envers |a )(\p{L}{3,})/u)?.[1];
    return who && opts.length ? { ...st, data: { ...st.data, unknown: `Je ne trouve pas « ${nice(said, who)} ». Tu as : ${opts.slice(0, 6).map((o) => o.label).join(', ')}.` } } : st;
  }
  // Le nom de l'élément ne doit pas passer pour une correction.
  const name = plain(String(st.data.person ?? st.data.label ?? st.data.name ?? ''));
  const rest = ` ${t} `.replace(/ (?:de |d'|du )?(?:la |le |l'|ma |mon )?(?:dette|creance|pret|facture|objectif|paiement prevu)(?= )/, ' ').replace(new RegExp(` (?:de |d'|du |a |avec |envers |pour )?(?:la |le |l')?${name.replace(/[^\p{L}\p{N} ]/gu, '.')}(?= )`, 'u'), ' ').replace(/^ \S+/, '').trim();
  const n = rest ? applyFix(st, rest, e) : null;
  return n ?? st;
}

/** « … à rendre le 15 janvier » : la date de remboursement d'un prêt déjà noté. */
const backOn = (said: string, e: FlowEnv) => { const m = plain(said).match(/\b(?:rendre|rend|rendra|rembourser|remboursera|remettre|avant|d'ici|echeance|jusqu'au|jusqu'a|pour (?=le \d|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|demain|la fin|fin|la semaine|le mois))(?=\W|$).*$/); return m ? findDate(m[0], e.ref)?.date : undefined; };

/** Ce que Pito doit faire de la phrase : une action à mener jusqu'au bout, ou le reste (question, page, thème…). */
export type Routed = { flow?: FlowState; intent?: VoiceIntent; /** fait tout de suite, sans risque */ cmd?: 'lock' | 'sync' | 'mute' | 'unmute' | 'discreet' | 'aloud' | 'back' | 'close' | 'faster' | 'slower' | 'wakeOn' | 'wakeOff' | 'profile' | 'rates' | 'read'; /** à finir à la main, et pourquoi */ hand?: { page: string; say: string }; /** compris, mais FinPilot ne le fait pas */ cant?: string; /** pas compris, rien n'est fait */ lost?: Answer };

/** Ce qui touche au code, à l'argent réel ou à l'effacement total reste à faire de ses mains : Pito ouvre la bonne page. */
const HAND: [RegExp, string, string][] = [
  [/^(?:supprime[rz]?|efface[rz]?|ferme[rz]? definitivement)(?: moi)? (?:tout\b|toutes? (?:mes |les )?donnees|mes donnees|mon compte$|le compte finpilot|mon compte (?:finpilot|en ligne))/, '/parametres?tab=securite', 'Effacer ton compte ou toutes tes données est définitif. Je t\'ouvre la page, mais c\'est à toi de le faire à la main, avec ton code.'],
  [/^(?:change[rz]?|modifie[rz]?)\b.*\b(?:code|mot de passe|empreinte)\b/, '/parametres?tab=securite', 'Ton code et ton mot de passe ne se disent pas à voix haute. Je t\'ouvre la page pour le changer.'],
  [/^(?:active[rz]?|prends|prendre|achete[rz]?|paye[rz]?|passe[rz]?|change[rz]?|renouvelle|renouveler)\b.*\b(?:formule|abonnement finpilot|mon abonnement|essentiel|premium|pro)\b/, '/abonnement', 'Le paiement d\'une formule se fait à la main. Je t\'ouvre la page.'],
  [/^(?:envoie|envoyer|envoyez)\b.*\b(?:argent|francs?|momo|\d{3,})\b/, '/argent', 'Je ne peux pas envoyer d\'argent à ta place : fais-le avec ton application Mobile Money, puis dis-moi le montant et je le note.'],
  [/^(?:sauvegarde[rz]?|(?:fais|cree) une sauvegarde|importe[rz]?|restaure[rz]?|(?:exporte|telecharge)[rz]? (?:mes donnees|(?:ma |une |la )?sauvegarde|tout))\b/, '/parametres?tab=sauvegarde', 'La sauvegarde contient tout ton argent : c\'est à toi de choisir le fichier et son mot de passe. Je t\'ouvre la page.'],
  [/^(?:scanne[rz]?|photographie[rz]?|prends? (?:en |une )?photo|(?:ajoute|joins|envoie)[rz]? (?:un |une |le |la |mon |ma )?(?:photo|document|recu|justificatif|image))\b/, '/documents', 'Pour une photo ou un document, c\'est à toi de cadrer ou de choisir le fichier. Je t\'ouvre la page.'],
  [/^(?:fais|cree|donne|garde)\b.*\bcopie (?:de |d')(?:toutes? )?(?:mes|la|l')/, '/parametres?tab=sauvegarde', 'Une copie de tes données est une sauvegarde : tu choisis le fichier et son mot de passe. Je t\'ouvre la page.'],
  [/^(?:fais|cree|sors|donne|exporte|imprime|prepare)[rz]?\b.*\b(?:rapport|compte rendu|resume|pv|fiche)\b.*\breunion\b/, '/reunion', 'Le rapport se fait depuis la réunion elle-même : ouvre-la, puis partage-la ou exporte-la. Je t\'ouvre la page.'],
  [/^(?:envoie|envoyer|partage[rz]?|montre)\b.*\b(?:situation|point|etat|liste|compte)\b.*\b(?:aux|avec les) membres\b/, '/cotisations', 'Je ne peux pas écrire aux membres à ta place. Dans la tontine, il y a un lien de suivi à envoyer à chaque membre, aussi par WhatsApp. Je t\'ouvre la page.'],
  [/\bcode promo\b/, '/abonnement', 'Le code promo se tape à la main, pour éviter une erreur. Je t\'ouvre la page.'],
  [/^(?:change[rz]?|choisis|mets)\b.*\b(?:ta |de )voix\b/, '/parametres?tab=voix', 'Choisis la voix que tu préfères en l\'écoutant. Je t\'ouvre la page.'],
  [/^(?:reactive[rz]?|relance[rz]?|reprends|remets)\b.*\bfamille\b/, '/famille', 'Relancer la famille demande ton mot de passe. Je t\'ouvre la page.'],
  [/^(?:quitte[rz]?|sors(?:-moi)? de) (?:la |ma )?famille\b/, '/famille', 'Quitter la famille te retire son budget et son historique. Je t\'ouvre la page, le bouton est en bas.'],
  [/^(?:cree[rzs]?|creer|fais)\b.*\b(?:une|ma|la) famille$/, '/famille', 'La famille se crée une seule fois, avec son nom et ses réglages. Je t\'ouvre la page.'],
  [/\b(?:voix du proprietaire|seulement ma voix|reconnais(?:se)? ma voix)\b/, '/parametres?tab=voix', 'Pour protéger Pito avec ta voix, il faut lire quelques phrases. Je t\'ouvre la page.'],
];
export function route(asked: string, e: FlowEnv): Routed {
  if (askCalc(asked, e.main)) return { intent: { type: 'question', text: asked } };
  const said = rephrase(asked, e.main);
  // « L'autre jour, Koffi m'a rendu 2 000 » : la période en tête ne fait pas partie du nom.
  const r = routeAny(ASKING.test(plain(said)) ? said : said.replace(/^\s*(?:l['’]autre (?:jour|fois|semaine)|(?:la semaine|le mois|l['’]année) (?:derni[èe]re?|passée?)|récemment)[ ,]+(?=\S)/i, ''), e);
  return r.flow ? { ...r, flow: guard(byHow(share(askDay(r.flow, said, e), said, e), said, e), said, e) } : r;
}
/** « Augmente le budget transport de 5 000 » : on ajoute 5 000 à ce qui existe, on ne le remplace pas. */
function byHow(st: FlowState, said: string, e: FlowEnv): FlowState {
  const m = /^(?:pito |(?:le|la|l'|les|mon|ma) [\p{L}' ]+? (?:a )?)?(augmente|rajoute|ajoute|monte|baisse|diminue|reduis|reduit|enleve|retire)[rz]?\b.*?(?:\bde|\b(?:ajoute|rajoute|enleve|retire)[rz]?) (?:encore |plus )?\d|^(ajoute|rajoute|enleve|retire)[rz]? \d/u.exec(plain(said));
  const d = st.data;
  if (!m || !d.amount || /\ba \d[\d ]*(?:mille|francs?|f\b|$)/.test(plain(said))) return st;
  const old = st.id === 'budget' ? budgetOf(d, e)?.amount : st.id === 'rule' ? e.s.rules.find((r) => r.id === d.editId)?.amount : st.id === 'cotisEdit' ? e.s.cotisations.find((c) => c.id === d.editId)?.amount : st.id === 'goal' ? e.s.goals.find((g) => g.id === d.editId)?.target : undefined;
  // Rien à augmenter : ne pas créer un budget de 5 000 à la place.
  if (!old) return st.id === 'budget' && /^(?:augmente|monte|baisse|diminue|redui)/.test(m[1] ?? '') ? begin('txs', { unknown: 'Tu n\'as pas encore ce budget. Dis par exemple « crée un budget de 20 000 pour le transport ». Je n\'ai rien noté.' }, e) : st;
  const now = /^(?:augmente|rajoute|ajoute|monte)/.test(m[1] ?? m[2]) ? old + d.amount : old - d.amount;
  return now > 0 ? { ...st, data: { ...d, amount: now, by: d.amount } } : begin('txs', { unknown: `C'est à ${fmt(old, d.currency ?? e.main)} aujourd'hui : je ne peux pas enlever ${fmt(d.amount, d.currency ?? e.main)}. Je n'ai rien changé.` }, e);
}
/** « J'ai payé la moitié du loyer » : la moitié de ce qui reste, pas tout. */
function share(st: FlowState, said: string, e: FlowEnv): FlowState {
  const n = /\b(?:la )?moitie\b/.test(plain(said)) ? 2 : /\b(?:le|un|1) tiers\b/.test(plain(said)) ? 3 : /\b(?:le|un|1) quart\b/.test(plain(said)) ? 4 : 1;
  if ((st.id === 'cotisMember' || st.id === 'cotisPay') && /\b\d{1,2} (?:tours?|mises?|parts?|mois|semaines?)\b/.test(plain(said)) && !(st.data.amount >= 25)) {
    const c = e.s.cotisations.find((x) => x.id === st.data.cotisId);
    if (c) return { ...st, data: { ...st.data, amount: undefined, ...turns(plain(said), c) } };
  }
  const months = Number(/\b(\d{1,2}) mois\b/.exec(plain(said))?.[1] ?? 1);
  if (st.id === 'rulePay' && months > 1 && !(st.data.amount >= 25)) { const r = e.s.rules.find((x) => x.id === st.data.ruleId); if (r) return { ...st, data: { ...st.data, amount: r.amount * months, currency: e.L.accCur(r.accountId) } }; }
  if (n === 1 || st.data.amount) return st;
  const o = st.id === 'rulePay' ? occOf(st.data, e) : undefined;
  if (o) return { ...st, data: { ...st.data, part: true, amount: Math.round(o.remaining / n), currency: e.L.accCur(o.rule.accountId) } };
  const c = st.id === 'cotisMember' || st.id === 'cotisPay' ? e.s.cotisations.find((x) => x.id === st.data.cotisId) : undefined;
  return c ? { ...st, data: { ...st.data, part: true, amount: Math.round(c.amount / n), currency: c.currency } } : st;
}
function routeAny(said: string, e: FlowEnv): Routed {
  const t = plain(said).replace(POLITE, '').trim();
  if (/^(?:verrouille[rz]?|bloque[rz]?|ferme[rz]?)(?: toi| moi)?(?: (?:l'appli(?:cation)?|finpilot|l'ecran|tout))?$/.test(t) && !/^ferme[rz]?$/.test(t)) return { cmd: 'lock' };
  if (/^(?:synchronise[rz]?|sauvegarde[rz]? en ligne|mets a jour mes donnees|envoie mes donnees)\b/.test(t)) return { cmd: 'sync' };
  if (/^(?:tais toi|arrete de parler|ne parle plus|chut|silence|coupe (?:le son|ta voix))\b/.test(t)) return { cmd: 'mute' };
  if (/^(?:parle(?: moi)?(?: a haute voix| a voix haute)?|remets? (?:le son|ta voix)|lis a voix haute)$/.test(t)) return { cmd: 'unmute' };
  // « Pito, passe en mode commerce » : la page s'ouvre, l'utilisateur démarre l'écoute lui-même.
  const quiet = discreetWanted(t);
  if (quiet !== null) return { cmd: quiet ? 'discreet' : 'aloud' };
  if (outingWanted(t)) return { intent: { type: 'nav', to: '/sortie', label: 'le mode Sortie' } };
  const mode = modeWanted(t);
  if (mode) return { intent: { type: 'nav', to: mode.to, label: mode.name } };
  for (const [re, cmd] of CMD) if (re.test(t)) return { cmd };
  const where = goTo(t, e);
  if (where) return { intent: where };
  if (/^(?:repartis|repartir|partage|separe|divise|organise)[rz]? (?:mon |mes |le )(?:revenus?|salaire|argent)\b/.test(t)) return { intent: { type: 'nav', to: '/budgets', label: 'la répartition de ton revenu' } };
  const by = HAND.find(([re]) => re.test(t));
  if (by) return { hand: { page: by[1], say: by[2] } };
  const cant = cannot(t);
  if (cant) return { cant };
  // Le compte ne correspond à aucune opération sûre : plusieurs montants, une seule phrase.
  const f = detect(said, e);
  if (f) return { flow: f };
  const many = splitOps(said, e);
  if (many) return { flow: many };
  const intent = parseVoice(said, { accounts: e.s.accounts, categories: e.s.categories, debts: e.s.debts, cotisations: e.s.cotisations, main: e.main, ref: e.ref });
  if (ASKING.test(plain(said)) && !['nav', 'simulate', 'question', 'theme'].includes(intent.type)) return { intent: { type: 'question', text: said } };
  const acting = new RegExp(`^(?:${EDIT}|${DEL})\\b`).test(t);
  // « Modifie… », « supprime… » ne devient jamais une dépense ni une réponse à côté : Pito dit qu'il n'a pas compris.
  if (acting && intent.type !== 'lastTx' && intent.type !== 'nav' && intent.type !== 'theme') return { lost: unclear(said, true) };
  const g = fromIntent(intent, said, e);
  if (g) return { flow: g };
  if (intent.type === 'tx') return { lost: unclear(said, true) };
  // « Mets 5 000 de côté pour le voyage » sans objectif de ce nom : on demande lequel.
  if (intent.type === 'question' && /^(?:mets|mettre|ajoute[rz]?|verse[rz]?)\b.*\bde cote\b/.test(t) && goalsLive(e).length) return { flow: begin('goalMove', { dir: 1 }, e, said) };
  if (intent.type === 'question' && ACTION.test(t) && !ASK.test(t) && !/\?/.test(said)) return { lost: unclear(said, true) };
  return { intent };
}

/** Faits tout de suite : aucun argent en jeu. */
const CMD: [RegExp, NonNullable<Routed['cmd']>][] = [
  [/^(?:retour|reviens|revenir|retourne)(?: en arriere| a la page (?:d'avant|precedente))?$|^page precedente$/, 'back'],
  [/^(?:ferme toi|va t'en|laisse moi|c'est tout|au revoir pito|ferme)$/, 'close'],
  [/^parle (?:un peu )?(?:plus vite|plus rapidement)$/, 'faster'], [/^parle (?:un peu )?(?:moins vite|plus lentement|plus doucement|lentement|doucement)$|^ralentis$/, 'slower'],
  [/^(?:active[rz]?|allume)\b.*\b(?:ton nom|appel par (?:le|ton) nom)\b|^ecoute (?:toujours )?ton nom$/, 'wakeOn'], [/^(?:desactive[rz]?|arrete|coupe)\b.*\bton nom$|^n'ecoute plus (?:ton nom|quand je t'appelle)$/, 'wakeOff'],
  [/^(?:change[rz]?|ouvre|passe (?:a|sur|au))\b.*\b(?:profil|utilisateur)\b/, 'profile'],
  [/^(?:actualise|mets a jour|rafraichis|recharge)[rz]?\b.*\btaux\b/, 'rates'],
  [/^(?:marque[rz]?|mets|efface[rz]?|vide)\b.*\bnotifications?\b|^marque[rz]? tout comme lue?s?$/, 'read'],
  [/^(?:arrete (?:de m'|d')ecouter|ne m'ecoute plus)$/, 'close'], [/^(?:ne dis plus|enleve|cache|coupe)\b.*\bmontants\b.*\b(?:voix|haute)\b/, 'discreet'],
];
const MORE_PAGES: [RegExp, string, string][] = [
  [/invitations?/, '/invitations', 'tes invitations'], [/\baide\b|service client|support|assistance/, '/aide', 'la page Aide'], [/documents?|recus?\b|justificatifs?/, '/documents', 'tes documents'],
  [/categories?/, '/parametres?tab=categories', 'tes catégories'], [/taux|devises?/, '/parametres?tab=devises', 'les devises'], [/notifications?|alertes?/, '/parametres?tab=alertes', 'les alertes'],
  [/sauvegardes?/, '/parametres?tab=sauvegarde', 'les sauvegardes'], [/securite/, '/parametres?tab=securite', 'la sécurité'],
];
/** « Montre mes dépenses de la semaine dernière » : les opérations, déjà filtrées. */
function goTo(t: string, e: FlowEnv): VoiceIntent | null {
  const m = /^(?:ouvre|ouvrir|montre(?: moi)?|affiche(?: moi)?|va (?:sur|dans|a)|je veux voir|voir|cherche|retrouve|trouve)\b (.+)$/.exec(t);
  if (!m) return null;
  const find = /^(?:cherche|retrouve|trouve)/.test(t);
  if (/\b(?:operations?|transactions?|depenses?|revenus?|achats?)\b/.test(m[1]) || find) {
    const p = periodSaid(m[1], e.ref);
    const kind = /\b(?:depenses?|achats?)\b/.test(m[1]) ? 'expense' : /\brevenus?\b/.test(m[1]) ? 'income' : '';
    const q = bits(m[1], e.ref, e.main).rest.replace(/\b(?:operations?|transactions?|depenses?|revenus?|achats?|toutes?|tous|mes|les|la|le|une?|des|de|du|d'|sur|pour|cette|ce|cet|semaine|mois|annee|derniere?s?|passee?|hier|aujourd'hui|jours?|janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre|\d+)\b/g, ' ').replace(/['\s]+/g, ' ').trim();
    if (find && !q && !kind) return null;
    if (p || q || kind) { const u = new URLSearchParams({ ...(p ? { du: p.from, au: p.to } : q ? { du: '0000-01-01', au: '9999-12-31' } : {}), ...(kind ? { type: kind } : {}), ...(q ? { q } : {}) }); return { type: 'nav', to: `/transactions?${u}`, label: `${kind === 'expense' ? 'tes dépenses' : kind === 'income' ? 'tes revenus' : 'tes opérations'}${q ? ` « ${q} »` : ''}${p ? ` ${p.label}` : ''}` }; }
  }
  const hit = MORE_PAGES.find(([re]) => re.test(m[1]));
  return hit ? { type: 'nav', to: hit[1], label: hit[2] } : null;
}

/** Une phrase déjà comprise par parseVoice (opération, dette, transfert, budget…) devient la même conversation. */
const IN_V = /\b(?:recu(?:e?s?)|encaisse|vendu(?:e?s?)|gagne|touche|empoche|percu|salaire|recettes?|ventes?)\b|\bm'(?:a|ont)\b/;
const OUT_V = /\b(?:paye(?:e?s?)|achete(?:e?s?)|depense|donne|regle|offert|perdu|vole|egare|envoye|verse|mange|bu|pris|cotise|mis|laisse|sorti|debourse|claque|crame|bouffe|remis|rembourse|recharge|loue|coute|commande|abonne|fait|consomme|mise|avance|repare|cousu|coiffe|soigne|consulte|roule|voyage|telephone|imprime)\b/;
/** « j'ai récupéré… 15 000 » : le verbe ne dit pas si l'argent entre ou sort. Pito demande au lieu de choisir. */
function whichWay(i: Extract<VoiceIntent, { type: 'tx' }>, said: string, e: FlowEnv): FlowState | null {
  const t = plain(said);
  const verb = /^(?:pito )?(?:hier |ce matin |aujourd'hui |ce soir )?(?:j'ai|on a|nous avons|je viens d(?:e |')) ?(?:deja |encore |aussi |bien |juste |enfin )*([a-z]{4,}(?:e|i|u|is|us|it|er|ir))\b/.exec(t)?.[1];
  if (!verb || i.kind === 'income' || IN_V.test(t) || OUT_V.test(t)) return null;
  const st = (kind: 'income' | 'expense') => begin('tx', { kind, amount: i.amount, currency: i.currency, label: (objectOf(said, e) ?? i.label).replace(new RegExp(`^${verb}\\s+(?:(?:ma|mon|mes|la|le|les|une?|du|de)\\s+)?`, 'i'), '').replace(/^./, (x) => x.toUpperCase()), categoryId: kind === 'expense' ? i.categoryId : undefined, accountId: i.accountId, date: i.date }, e);
  return choose(e, `Ces ${fmt(i.amount, i.currency)}, tu les as reçus ou tu les as payés ?`, [{ label: 'Reçus', words: ['recu', 'entree', 'gagne', 'revenu', 'encaisse'], st: st('income') }, { label: 'Payés', words: ['paye', 'sorti', 'depense', 'donne'], st: st('expense') }]);
}
export function fromIntent(i: VoiceIntent, said: string, e: FlowEnv): FlowState | null {
  switch (i.type) {
    case 'tx': {
      const p0 = plain(said);
      // « Le loyer sera de 45 000 », « la SBEE a augmenté à 18 000 » : une nouvelle, pas une dépense faite.
      if (/^(?:(?:le mois prochain|a partir de \S+|maintenant|desormais) )?(?:le |la |l'|les |mon |ma |mes )[\p{L}' ]+? (?:sera|seront|(?:a |ont |est |va )?(?:augmente[rs]?|baisse[rs]?|passer?|passee?|coutera|devient))\b/u.test(p0)) return null;
      const doubt = whichWay(i, said, e);
      if (doubt) return doubt;
      const p = priced(plain(said), e);
      const cat = e.s.categories.find((c) => c.id === i.categoryId)?.name;
      // Le mot de la personne (« Pain ») vaut mieux que le nom de la catégorie (« Courses »).
      const label = p ? cleanText(p.what, said) ?? i.label : i.label === cat || i.label === 'Dépense' || i.label === 'Revenu' ? objectOf(said, e) ?? (/\bvole\b/.test(plain(said)) ? 'Argent volé' : /\bperdu\b/.test(plain(said)) ? 'Argent perdu' : i.label) : i.label;
      return begin('tx', { ...(p ? { qty: p.qty, price: p.price, ...(p.each === undefined ? {} : { each: p.each ? 'each' : 'total' }) } : {}), kind: i.kind, amount: p ? undefined : i.amount, currency: i.currency, label: /^(?:les?|la|des|du)$/i.test(label ?? '') ? (i.kind === 'income' ? 'Revenu' : 'Dépense') : label, categoryId: i.categoryId, accountId: i.accountId, date: i.date, payee: i.payee, method: i.method }, e);
    }
    case 'transfer': return begin('transfer', { amount: i.amount, currency: i.currency, fromId: i.fromId, toId: i.toId, date: i.date, label: i.label }, e, i.fromId && i.toId ? undefined : i.toId ? said.replace(/\s(?:sur|vers|dans|à|au|a)\s.*$/i, '') : said);
    case 'debt': if ((i.action === 'repay' || i.action === 'received') && !i.debtId && i.person && i.person !== '?') return noDebt(i.person, i.action === 'repay' ? 'dette' : 'creance', e, i.amount, i.currency);
      return i.action === 'repay' || i.action === 'received'
      ? begin('debtPay', { dir: i.action === 'repay' ? 'dette' : 'creance', debtId: i.debtId, person: i.person === '?' ? undefined : i.person, amount: i.amount, currency: i.currency, accountId: i.accountId, date: i.date }, e)
      : begin('debt', { direction: i.action === 'lend' ? 'creance' : 'dette', person: i.person === '?' ? undefined : i.person.replace(/\s+(?:jusqu|avant|depuis|dans|qui|et)(?=\W|$).*$/i, ''), amount: i.amount, currency: i.currency, accountId: i.accountId, date: i.date, dueDate: backOn(said, e) }, e);
    case 'cotis': return begin('cotisPay', { cotisId: i.cotisationId, amount: i.amount, currency: i.currency, date: i.date }, e);
    case 'budget': return begin('budget', { categoryId: i.categoryId ?? (i.catLabel === 'Toutes les dépenses' ? 'all' : undefined), amount: i.amount, currency: i.currency, period: i.period }, e, i.categoryId ? undefined : said);
    case 'goal': return begin('goal', { name: i.name === 'Mon objectif' ? undefined : i.name, amount: i.amount, currency: i.currency, deadline: i.deadline }, e);
    case 'lastTx': {
      const x = recent(e, i.which)[0];
      if (i.action === 'delete') return x ? begin('remove', { what: 'tx', q: '', targetId: x.id }, e) : begin('tx', { edit: true }, e);
      if (!x) return begin('tx', { edit: true }, e);
      const cur = i.currency ?? e.L.accCur(x.accountId);
      const st = begin('tx', { edit: true, txId: x.id, kind: x.kind, amount: i.value ? toMinor(i.value, cur) : x.amount, currency: cur, label: x.label, categoryId: x.categoryId, accountId: x.accountId, date: x.date, payee: x.payee }, e);
      return i.value ? st : { ...st, fix: true };
    }
    case 'incomplete': {
      // Il manque le montant : on garde tout le reste de la phrase et on le demande.
      const again = parseVoice(`${said} 987654 francs`, { accounts: e.s.accounts, categories: e.s.categories, debts: e.s.debts, cotisations: e.s.cotisations, main: e.main, ref: e.ref });
      if (again.type === 'incomplete' || again.type === 'question' || again.type === 'nav' || again.type === 'simulate') return null;
      const st = fromIntent(again, said, e);
      return st ? begin(st.id, { ...st.data, amount: undefined, currency: undefined }, e) : null;
    }
    default: return null;
  }
}
