/**
 * Questions sur ses propres chiffres, posées comme on parle : « combien j'ai dépensé en zém ce mois ? »,
 * « je peux dépenser combien par jour ? », « quand tombe mon salaire ? », « qu'est-ce que je peux couper ? ».
 * Tout est calculé sur le téléphone, à partir des données du compte. Rien ne part ailleurs.
 */
import { addDays, addMonths, diffDays, endOfMonth, fmtDate, MONTHS_FR, parts, startOfMonth, type DStr } from './date';
import { fmt } from './money';
import { guessCategory, norm } from './voice';
import type { Ledger } from './ledger';
import type { Answer } from './assistant';
import { historyNote } from './limits';

const MONTHS_N = MONTHS_FR.map((m) => norm(m));
const pad = (n: number) => String(n).padStart(2, '0');
const iso = (y: number, m: number, d: number) => `${y}-${pad(m)}-${pad(d)}`;

export interface Period { from: DStr; to: DStr; label: string; prev?: { from: DStr; to: DStr; label: string }; explicit: boolean }

/** La période dont parle la phrase. Par défaut : ce mois-ci. */
export function periodOf(q: string, ref: DStr): Period {
  const p = parts(ref);
  const monthStart = startOfMonth(ref);
  if (/\bhier\b/.test(q)) { const d = addDays(ref, -1); return { from: d, to: d, label: 'hier', prev: { from: addDays(d, -7), to: addDays(d, -7), label: 'le même jour la semaine d\'avant' }, explicit: true }; }
  if (/\baujourd'hui\b|\bce jour\b|\bce matin\b/.test(q)) return { from: ref, to: ref, label: "aujourd'hui", explicit: true };
  const dow = (new Date(`${ref}T12:00:00Z`).getUTCDay() + 6) % 7; // lundi = 0
  const monday = addDays(ref, -dow);
  if (/week[ -]?end (?:dernier|passe)/.test(q)) { const sat = addDays(monday, -2); return { from: sat, to: addDays(sat, 1), label: 'le week-end dernier', explicit: true }; }
  if (/ce week[ -]?end/.test(q)) { const sat = addDays(monday, 5); return { from: sat <= ref ? sat : addDays(sat, -7), to: sat <= ref ? ref : addDays(sat, -6), label: 'ce week-end', explicit: true }; }
  if (/semaine (?:derniere|passee)/.test(q)) return { from: addDays(monday, -7), to: addDays(monday, -1), label: 'la semaine dernière', prev: { from: addDays(monday, -14), to: addDays(monday, -8), label: 'la semaine d\'avant' }, explicit: true };
  if (/cette semaine|\bla semaine\b|depuis lundi/.test(q)) return { from: monday, to: ref, label: 'cette semaine', prev: { from: addDays(monday, -7), to: addDays(ref, -7), label: 'la semaine dernière au même jour' }, explicit: true };
  const n = q.match(/(\d+|deux|trois|six|douze) derniers mois/);
  if (n) {
    const k = { deux: 2, trois: 3, six: 6, douze: 12 }[n[1]] ?? Number(n[1]);
    return { from: startOfMonth(addMonths(ref, -k)), to: addDays(monthStart, -1), label: `les ${k} derniers mois`, explicit: true };
  }
  if (/mois (?:dernier|passe|precedent)/.test(q)) {
    const from = startOfMonth(addMonths(ref, -1));
    return { from, to: endOfMonth(from), label: 'le mois dernier', prev: { from: startOfMonth(addMonths(ref, -2)), to: endOfMonth(addMonths(ref, -2)), label: 'le mois d\'avant' }, explicit: true };
  }
  if (/annee (?:derniere|passee)/.test(q)) return { from: iso(p.y - 1, 1, 1), to: iso(p.y - 1, 12, 31), label: `en ${p.y - 1}`, explicit: true };
  if (/cette annee|\bl'annee\b|depuis janvier|depuis le debut de l'annee/.test(q)) return { from: iso(p.y, 1, 1), to: ref, label: 'cette année', explicit: true };
  const since = q.match(new RegExp(`depuis (?:le (?:debut|mois) (?:de |d')?)?(${MONTHS_N.join('|')})`));
  if (since) {
    const mi = MONTHS_N.indexOf(since[1]) + 1;
    const y = mi > p.m ? p.y - 1 : p.y;
    return { from: iso(y, mi, 1), to: ref, label: `depuis ${MONTHS_FR[mi - 1]}`, explicit: true };
  }
  const inMonth = q.match(new RegExp(`\\b(?:en|au mois de|pour|de|d') ?(${MONTHS_N.join('|')})\\b`));
  if (inMonth) {
    const mi = MONTHS_N.indexOf(inMonth[1]) + 1;
    const y = mi > p.m ? p.y - 1 : p.y;
    const from = iso(y, mi, 1);
    return { from, to: mi === p.m && y === p.y ? ref : endOfMonth(from), label: `en ${MONTHS_FR[mi - 1]}`, explicit: true };
  }
  const prevFrom = startOfMonth(addMonths(ref, -1));
  const sameDay = addDays(prevFrom, Math.min(p.d, parts(endOfMonth(prevFrom)).d) - 1);
  return { from: monthStart, to: ref, label: 'ce mois-ci', prev: { from: prevFrom, to: sameDay, label: `le mois dernier au ${p.d}` }, explicit: /ce mois|du mois|mois-ci/.test(q) };
}

/** Familles de catégories quand la phrase parle d'un thème plutôt que d'une catégorie. */
const THEMES: [RegExp, string[], string][] = [
  [/\b(?:mange|manger|nourriture|bouffe|alimentation|nourrir|repas)\b/, ['courses', 'restaurants', 'livraison'], 'la nourriture'],
  [/\b(?:transports?|deplacements?|bouger|me deplacer)\b/, ['deplacements', 'carburant', 'abonnement-transport', 'entretien'], 'les déplacements'],
  [/\b(?:factures?|charges fixes)\b/, ['electricite', 'eau', 'internet', 'telephone', 'charges'], 'les factures'],
  [/\b(?:logement|maison)\b/, ['loyer', 'charges', 'electricite', 'eau'], 'le logement'],
  [/\b(?:enfants?|ecole)\b/, ['scolarite'], 'l\'école'],
];

export function categoriesIn(L: Ledger, q: string): { ids: string[]; label: string } | null {
  for (const [re, ids, label] of THEMES) if (re.test(q)) return { ids: ids.filter((id) => L.s.categories.some((c) => c.id === id)), label };
  const cats = L.s.categories.map((c) => ({ id: c.id, name: c.name, kind: c.kind }));
  const id = guessCategory(q, cats, 'expense');
  if (!id) return null;
  const name = L.s.categories.find((c) => c.id === id)?.name ?? id;
  return { ids: [id], label: name.toLowerCase() };
}

export function spent(L: Ledger, from: DStr, to: DStr, ids?: string[]): { total: number; count: number } {
  let total = 0, count = 0;
  for (const t of L.s.txs) {
    if (t.date < from || t.date > to || L.classify(t) !== 'depense') continue;
    if (ids && !ids.includes(t.categoryId ?? '')) continue;
    total += L.txMain(t); count++;
  }
  return { total, count };
}
export function earned(L: Ledger, from: DStr, to: DStr): number {
  return L.s.txs.filter((t) => t.date >= from && t.date <= to && L.classify(t) === 'revenu').reduce((a, t) => a + L.txMain(t), 0);
}
/** Moyenne mensuelle sur les 3 derniers mois complets (mois sans aucune opération ignorés). */
export function monthlyAverage(L: Ledger, ids?: string[]): { avg: number; months: number } {
  const vals: number[] = [];
  for (let k = 1; k <= 3; k++) {
    const from = startOfMonth(addMonths(L.ref, -k));
    if (!L.s.txs.some((t) => t.date >= from && t.date <= endOfMonth(from))) continue;
    vals.push(spent(L, from, endOfMonth(from), ids).total);
  }
  return { avg: vals.length ? Math.round(vals.reduce((a, b) => a + b, 0) / vals.length) : 0, months: vals.length };
}
const pct = (a: number, b: number) => (b ? Math.round(((a - b) / b) * 100) : 0);
function compare(M: (n: number) => string, now: number, before: number, label: string): string {
  if (!before && !now) return '';
  if (!before) return `Rien ${label}.`;
  const d = pct(now, before);
  if (Math.abs(d) < 5) return `C'est à peu près comme ${label} (${M(before)}).`;
  return d > 0 ? `C'est **${d} % de plus** que ${label} (${M(before)}).` : `C'est ${-d} % de moins que ${label} (${M(before)}). 👍`;
}

export function askMore(L: Ledger, question: string): Answer | null {
  const q = norm(question).replace(/[?!.]/g, ' ').replace(/\s+/g, ' ').trim();
  const M = (v: number) => fmt(v, L.main);
  // « plus que le mois dernier » : on compare CE mois (ou cette semaine) au précédent.
  const vsLast = q.match(/(?:plus|moins|autant) (?:que|qu') ?(?:le |la )?(mois|semaine) (?:dernier|derniere|passe|passee)|par rapport (?:au|a la) (mois|semaine) (?:dernier|derniere|passe|passee)/);
  const per = vsLast ? periodOf((vsLast[1] ?? vsLast[2]) === 'semaine' ? 'cette semaine' : 'ce mois', L.ref) : periodOf(q, L.ref);
  // Une tontine ou une cotisation a sa propre réponse (part versée ou non).
  if (/\b(?:tontines?|cotisations?)\b/.test(q) && L.s.cotisations.some((c) => !c.archived) && !/depuis|cette annee|mois dernier|en moyenne/.test(q)) return null;

  // Quand arrive l'argent
  // « combien je peux dépenser jusqu'à mon prochain salaire » parle de ce qu'on peut dépenser, pas de la date du salaire.
  const canSpend = /(?:peux|puis|pourrai|pourrais|peut) (?:encore )?depenser|depenser combien|budget (?:par|du) jour|reste a depenser/.test(q);
  if (!canSpend && /quand (?:est ce que )?(?:tombe|arrive|vient|rentre|aurai je|j'aurai|je touche|je recois)|prochain (?:salaire|revenu|virement)|(?:salaire|paie|paye) (?:arrive|tombe|vient|rentre)|c'est quand (?:la paie|le salaire|mon salaire)/.test(q)) {
    const nx = L.nextCertainIncome();
    if (!nx) return { text: ['Aucun revenu prévu. Ajoute ton salaire comme opération qui revient chaque mois, et je saurai te le dire.'], level: 'info', actions: [{ label: 'Ajouter un revenu prévu', to: '/engagements' }] };
    const days = diffDays(nx.date, L.ref);
    return { text: [`${nx.label} : **${M(nx.amount)}** le ${fmtDate(nx.date, 'long')}, ${days <= 0 ? "aujourd'hui" : days === 1 ? 'demain' : `dans ${days} jours`}.`], level: 'info' };
  }

  // Combien par jour jusqu'à la paie
  if ((canSpend || /par jour|chaque jour|jusqu'(?:au|a la|a ma|a mon) (?:prochain )?(?:salaire|paie|paye|fin du mois)|jusqu'a la fin du mois|combien (?:je peux|puis je|peux je) (?:encore )?depenser|je peux depenser combien/.test(q)) && /combien|peux|reste|depenser|budget/.test(q)) {
    const a = L.available();
    const days = Math.max(1, diffDays(a.until, L.ref) + 1);
    const nx = L.nextCertainIncome();
    const until = nx ? `jusqu'au ${fmtDate(nx.date, 'long')} (${nx.label.toLowerCase()})` : `jusqu'au ${fmtDate(a.until, 'long')}`;
    if (a.value <= 0) {
      return { text: [`Pour l'instant, **rien à dépenser** ${until} : les paiements prévus (${M(a.commitments)}) et ta réserve (${M(a.reserve)}) dépassent ce que tu as (${M(a.liquid)}).`, `Il manque ${M(-a.value)}. Regarde ce qui peut attendre dans tes échéances.`], fresh: true, level: 'risque', actions: [{ label: 'Voir les échéances', to: '/engagements' }] };
    }
    return { text: [`Tu peux dépenser environ **${M(Math.floor(a.value / days))} par jour** ${until}, soit ${M(a.value)} en tout sur ${days} jour${days > 1 ? 's' : ''}.`, `Le loyer, les factures prévues et ta réserve de ${M(a.reserve)} sont déjà mis de côté.`], fresh: true, level: 'ok' };
  }

  // Vais-je tenir / m'en sortir
  if (/finir le mois|terminer le mois|boucler|tenir jusqu|m'en sortir|je m'en sors|ca va (?:mes|pour mes) finances|je suis dans le rouge|je vais manquer|fauche|galere|a sec|plus d'argent|sans argent|je suis serre/.test(q)) {
    const a = L.available();
    const avg = monthlyAverage(L);
    const now = spent(L, startOfMonth(L.ref), L.ref).total;
    const text: string[] = [];
    if (a.value > 0) text.push(`**Oui, tu devrais tenir.** Après tes paiements prévus et ta réserve, il te reste ${M(a.value)} jusqu'au ${fmtDate(a.until, 'long')}.`);
    else text.push(`**C'est serré.** Tes paiements prévus et ta réserve dépassent ce que tu as de ${M(-a.value)} d'ici le ${fmtDate(a.until, 'long')}.`);
    if (avg.months) text.push(`Ce mois-ci tu as dépensé ${M(now)} ; d'habitude c'est ${M(avg.avg)} sur un mois entier.`);
    return { text, fresh: true, level: a.value > 0 ? 'ok' : 'risque', actions: [{ label: 'Voir la planification', to: '/planification' }] };
  }

  // Conseils : où couper
  if (/conseil|couper|reduire|diminuer|faire des economies|economiser|depense trop|depenser moins|ou je peux gagner/.test(q) && !/\d/.test(q)) {
    const from = startOfMonth(L.ref);
    const elapsed = (parts(L.ref).d) / parts(endOfMonth(L.ref)).d;
    const ess = new Set(L.s.categories.filter((c) => c.essential).map((c) => c.id));
    const cats = L.s.categories.filter((c) => c.kind !== 'income' && !ess.has(c.id));
    const rows = cats.map((c) => {
      const avg = monthlyAverage(L, [c.id]).avg;
      const cur = spent(L, from, L.ref, [c.id]).total;
      return { c, avg, cur, pace: elapsed > 0.15 ? Math.round(cur / elapsed) : avg };
    }).filter((r) => r.avg > 0 || r.cur > 0).sort((a, b) => Math.max(b.avg, b.pace) - Math.max(a.avg, a.pace));
    if (!rows.length) return { text: ['Je n\'ai pas encore assez d\'opérations pour te conseiller. Note tes dépenses quelques semaines, puis repose la question.'], level: 'info' };
    const text: string[] = ['Voici où tu peux gagner le plus, d\'après tes habitudes :'];
    for (const r of rows.slice(0, 3)) {
      const base = Math.max(r.avg, r.pace);
      const save = nice(base * 0.25);
      text.push(`• **${r.c.name}** : environ ${M(nice(base))} par mois. En réduisant d'un quart, tu gardes ${M(save)} par mois.`);
    }
    const over = L.s.budgets.filter((b) => b.active).map((b) => ({ b, u: L.budgetUsage(b) })).filter((x) => x.u.pct >= 0.9);
    if (over.length) text.push(`Budget presque épuisé : ${over.map((x) => L.s.categories.find((c) => c.id === x.b.categoryId)?.name ?? 'global').join(', ')}.`);
    const total = rows.slice(0, 3).reduce((a, r) => a + nice(Math.max(r.avg, r.pace) * 0.25), 0);
    text.push(`En tout, cela ferait environ **${M(total)} de plus par mois**, ${M(total * 12)} sur un an.`);
    return { text, level: 'info', actions: [{ label: 'Créer un budget', to: '/budgets' }] };
  }

  // Revenus
  if (/combien (?:j'ai|ai je) (?:gagne|recu|touche|encaisse)|mes revenus|combien (?:je gagne|il est rentre|est rentre)|ce que j'ai gagne/.test(q)) {
    return figures(L, { mode: 'income', period: per, cats: null, compare: false });
  }

  // Dépenses : par catégorie, par période, moyenne, comparaison
  const aboutSpending = /depens|claque|consomm|paye|coute|parti dans|mis dans|sorti|grill/.test(q) || (/combien|plus que|moins que|par rapport/.test(q) && !!categoriesIn(L, q));
  if (!aboutSpending || /\b(?:puis je|peux je|je peux|acheter|m'offrir)\b/.test(q) && !/combien je peux/.test(q)) return null;
  const cats = categoriesIn(L, q);
  const compareAsked = COMPARE.test(q);
  // « chez Erevan », « pour mon frère » : pas une catégorie, alors on cherche dans les libellés des opérations.
  // Aussi quand le mot fait penser à une catégorie vide (« mariage » → Cadeaux) alors que l'opération est ailleurs (« Pagnes mariage »).
  const emptyCat = !!cats && !spent(L, per.from, per.to, cats.ids).total;
  if (!cats || emptyCat) {
    const target = targetWords(q);
    if (target) {
      const hits = L.s.txs.filter((t) => t.date >= per.from && t.date <= per.to && L.classify(t) === 'depense' && norm(`${t.label} ${t.payee ?? ''} ${t.notes ?? ''}`).includes(target));
      const everHit = hits.length || L.s.txs.some((t) => norm(`${t.label} ${t.payee ?? ''} ${t.notes ?? ''}`).includes(target));
      if (hits.length) {
        const tot = hits.reduce((a, t) => a + L.txMain(t), 0);
        return { text: [`Opérations « ${target} » ${per.label} : **${M(tot)}** (${hits.length} opération${hits.length > 1 ? 's' : ''}).`, 'Je ne compte que les opérations dont le libellé contient ce mot.'], level: 'info', actions: [{ label: 'Voir les opérations', to: '/transactions' }] };
      }
      if (emptyCat) return figures(L, { mode: AVERAGE.test(q) ? 'avg' : 'spend', period: per, cats, compare: compareAsked });
      return { text: [everHit ? `Aucune dépense « ${target} » notée ${per.label}.` : `Je ne trouve ni catégorie ni opération « ${target} ». Je ne peux pas deviner ce que tu n'as pas noté.`, 'Essaie avec le nom d\'une catégorie (zém, maquis, courses, SBEE…) ou le libellé exact d\'une opération.'], level: 'info', suggestions: ["Combien j'ai dépensé ce mois ?", 'Où part mon argent ?', "Combien j'ai dépensé au maquis ce mois ?"] };
    }
  }
  if (AVERAGE.test(q)) return figures(L, { mode: 'avg', period: per, cats, compare: false });
  if (cats || (per.explicit && !(per.label === 'ce mois-ci' && !compareAsked)) || compareAsked) return figures(L, { mode: 'spend', period: per, cats, compare: compareAsked });
  return null;
}

const PERIOD_WORDS = new Set("ce cette ces mois semaine annee jour jours hier aujourd'hui dernier derniere passe passee precedent depuis debut tout total moyenne general momo mtn moov celtiis especes cash banque carte compte".split(' ').concat(MONTHS_N));
/** Le mot qui suit « chez / pour / en / au / dans » quand ce n'est ni une période ni un mot vide. */
export function targetWords(q: string): string | null {
  const m = q.match(/\b(?:chez|pour|en|au|aux|dans|avec) (?:le |la |les |l'|mon |ma |mes |un |une |des |du )?([\p{L}'-]{3,})(?: ([\p{L}'-]{3,}))?/u);
  if (!m) return null;
  const w = [m[1], m[2]].filter((x): x is string => !!x && !PERIOD_WORDS.has(x));
  if (!w.length || PERIOD_WORDS.has(m[1])) return null;
  return /^(?:tout|general|total|moyenne|ce|cette)$/.test(w[0]) ? null : w[0];
}

const COMPARE = /plus que|moins que|compar|augment|baiss|par rapport/;
const AVERAGE = /en moyenne|moyenne|d'habitude|habituellement|normalement|par mois en general/;

/** Ce dont parlait la dernière question, pour comprendre « et le mois dernier ? » ou « et au maquis ? ». */
export interface AskCtx { mode: 'spend' | 'income' | 'avg'; period: Period; cats: { ids: string[]; label: string } | null; compare: boolean }

/** Contexte d'une question générale sur les dépenses (« combien j'ai dépensé ce mois ? »). */
export function spendCtx(L: Ledger, question: string): AskCtx {
  return { mode: 'spend', period: periodOf(norm(question), L.ref), cats: null, compare: false };
}

/** « Et le mois dernier ? », « et au maquis ? », « pareil pour le transport », « et en tout ? » */
export function followUp(L: Ledger, fragment: string, prev: AskCtx): Answer | null {
  const f = norm(fragment).replace(/[?!.]/g, ' ').replace(/^(?:et|pareil|meme chose|aussi|sinon)\b(?: (?:pour|avec))?/, '').replace(/\s+/g, ' ').trim();
  if (!f) return null;
  const per = periodOf(f, L.ref);
  const all = /\b(?:en tout|au total|tout confondu|toutes? (?:les )?(?:depenses|categories))\b/.test(f);
  const cats = all ? null : categoriesIn(L, f);
  const moved = per.explicit || /\bce mois\b/.test(f);
  if (!moved && !cats && !all && !/moyenne/.test(f)) return null;
  const mode = /moyenne|d'habitude/.test(f) ? 'avg' : prev.mode;
  return figures(L, { mode, period: moved ? per : prev.period, cats: all ? null : cats ?? prev.cats, compare: prev.compare || COMPARE.test(f) });
}

/** Les chiffres demandés, pour un contexte donné. La réponse garde ce contexte pour la question suivante. */
function figures(L: Ledger, c: AskCtx): Answer {
  const M = (v: number) => fmt(v, L.main);
  const { period: per, cats } = c;
  const actions = [{ label: 'Voir les analyses', to: '/analyses' }];
  const recent = per.to >= L.ref;
  const hist = per.explicit ? historyNote(L, per.from) : null;
  if (c.mode === 'income') {
    const tot = earned(L, per.from, per.to);
    const text = [`Revenus ${per.label} : **${M(tot)}**.`];
    if (per.prev) { const x = compare(M, tot, earned(L, per.prev.from, per.prev.to), per.prev.label); if (x) text.push(x); }
    if (!tot) {
      const nx = L.nextCertainIncome();
      text.push(nx && nx.date > L.ref ? `Aucun revenu noté sur cette période. Ton prochain revenu prévu : ${nx.label.toLowerCase()} le ${fmtDate(nx.date, 'long')}. Si tu as déjà été payé, note-le pour que je le compte.` : 'Aucun revenu noté sur cette période. Si tu as été payé, note-le pour que je le compte.');
    }
    if (hist) text.push(hist);
    return { text, level: 'info', fresh: recent, actions: [{ label: 'Voir les opérations', to: '/transactions' }], ctx: c };
  }
  if (c.mode === 'avg') {
    const avg = monthlyAverage(L, cats?.ids);
    if (!avg.months) return { text: ['Je n\'ai pas encore un mois complet d\'opérations pour calculer une moyenne.'], level: 'info', ctx: c };
    const text = [`En moyenne, tu dépenses **${M(avg.avg)} par mois**${cats ? ` pour ${cats.label}` : ''} (sur ${avg.months} mois complet${avg.months > 1 ? 's' : ''}).`, `Ce mois-ci, pour l'instant : ${M(spent(L, startOfMonth(L.ref), L.ref, cats?.ids).total)}.`];
    if (avg.months < 2) text.push('Un seul mois complet : cette moyenne est encore peu fiable.');
    return { text, level: 'info', actions, ctx: c };
  }
  const s = spent(L, per.from, per.to, cats?.ids);
  const text = cats
    ? [`${cap(cats.label)} ${per.label} : **${M(s.total)}**${s.count ? ` (${s.count} opération${s.count > 1 ? 's' : ''})` : ''}.`]
    : [`Tes dépenses ${per.label} : **${M(s.total)}**.`];
  if (per.prev) { const x = compare(M, s.total, spent(L, per.prev.from, per.prev.to, cats?.ids).total, per.prev.label); if (x) text.push(x); }
  // À ce rythme : seulement pour une dépense qui revient souvent (zém, maquis…), pas pour une facture payée une fois.
  const thisMonth = per.from === startOfMonth(L.ref) && per.to === L.ref;
  const day = parts(L.ref).d, len = parts(endOfMonth(L.ref)).d;
  if (cats && thisMonth && day >= 5 && day < len && s.count >= 3) {
    const pace = nice((s.total / day) * len);
    const avg = monthlyAverage(L, cats.ids);
    const vs = avg.months && avg.avg ? (pace > avg.avg * 1.15 ? `, plus que d'habitude (${M(nice(avg.avg))}) ⚠️` : pace < avg.avg * 0.85 ? `, moins que d'habitude (${M(nice(avg.avg))}) 👍` : `, comme d'habitude`) : '';
    text.push(`À ce rythme : environ **${M(pace)}** sur tout le mois${vs} (estimation).`);
  }
  if (cats) {
    const loose = L.s.txs.filter((t) => t.date >= per.from && t.date <= per.to && !t.categoryId && L.classify(t) === 'depense');
    if (loose.length) text.push(`${loose.length} dépense${loose.length > 1 ? 's' : ''} sans catégorie (${M(loose.reduce((a, t) => a + L.txMain(t), 0))}) ne ${loose.length > 1 ? 'sont' : 'est'} pas comptée${loose.length > 1 ? 's' : ''} ici.`);
    const b = L.s.budgets.find((x) => x.active && x.categoryId && cats.ids.includes(x.categoryId));
    if (b && per.to >= L.ref && per.from >= startOfMonth(L.ref)) { const u = L.budgetUsage(b); text.push(`Budget du mois : ${M(u.spent)} sur ${M(u.limit)}, il reste ${M(u.left)}.`); }
  } else {
    const by = [...L.expenseByCategory(per.from, per.to)].sort((a, b) => b[1] - a[1]).slice(0, 3);
    if (by.length && s.total) text.push(`Surtout : ${by.map(([id, v]) => `${L.s.categories.find((x) => x.id === id)?.name ?? 'Sans catégorie'} ${M(v)}`).join(', ')}.`);
  }
  if (hist) text.push(hist);
  return { text, level: 'info', fresh: recent, actions, ctx: c };
}

export const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
/** Arrondi lisible à deux chiffres significatifs : 5 813 → 5 800, 23 250 → 23 000. */
export function nice(v: number): number {
  if (v < 100) return Math.round(v);
  const step = 10 ** (Math.floor(Math.log10(v)) - 1);
  return Math.round(v / step) * step;
}
