/** Journal : traduit une modification en lignes lisibles (champ, avant, après), sans code ni donnée secrète. */
import { fmt } from './money';
import { fmtDate } from './date';

export interface AuditRow { label: string; before?: string; after?: string }
export interface AuditCtx {
  /** nom d'un élément lié (compte, catégorie…) ; undefined s'il n'existe plus */
  name: (table: string, id: string) => string | undefined;
  /** devise d'un compte */
  accCur: (id: string | undefined | null) => string | undefined;
  main: string;
}

/** Données à ne jamais afficher ni garder dans le journal. */
export const SECRET = /hash|salt|key|secret|token|sealed|password|pin$/i;

/** Seuls ces champs sont montrés, dans cet ordre. Le reste (identifiants, dates techniques) est caché. */
const LABELS: Record<string, string> = {
  who: 'Client ou fournisseur', what: 'Articles', pending: 'À confirmer', day: 'Jour', said: 'Total annoncé', given: 'Billet donné', back: 'Monnaie rendue', pay: 'Payé par', float: 'Fond de caisse', counted: 'Argent compté', price: 'Prix habituel',
  name: 'Nom', label: 'Libellé', person: 'Personne', kind: 'Type', direction: 'Sens', type: 'Type de compte',
  amount: 'Montant', origAmount: 'Montant payé', toAmount: 'Montant reçu', initialBalance: 'Solde de départ', initialAmount: 'Montant de départ',
  target: 'Montant visé', paidAmount: 'Montant payé', budget: 'Budget', currency: 'Devise',
  accountId: 'Compte', toAccountId: 'Vers le compte', categoryId: 'Catégorie', projectId: 'Projet', debtId: 'Dette',
  cotisationId: 'Cotisation', goalId: 'Objectif', ruleId: 'Opération planifiée',
  date: 'Date', period: 'Période', startDate: 'Début', endDate: 'Fin', dueDate: 'Échéance', deadline: 'Date limite',
  openedAt: 'Ouvert le', occurrenceDate: 'Échéance', actualDate: 'Payé le',
  freq: 'Fréquence', interval: 'Tous les', status: 'Statut', priority: 'Priorité', certainty: 'Certitude',
  payee: 'Bénéficiaire', method: 'Moyen de paiement', institution: 'Établissement', organizer: 'Organisateur',
  participants: 'Participants', collect: 'Numéro qui encaisse', rate: 'Taux (%)', reminderDays: 'Rappel (jours avant)',
  essential: 'Essentiel', active: 'Actif', archived: 'Archivé', liquid: 'Utilisable au quotidien', isEmergency: 'Fonds d\'urgence',
  taxable: 'Imposable', rollover: 'Report du reste',
  mainCurrency: 'Devise principale', safetyThreshold: 'Seuil de sécurité', theme: 'Thème', autoLockMin: 'Verrouillage automatique (min)',
  userName: 'Prénom', notifications: 'Notifications', notes: 'Commentaire', note: 'Note',
};
const REFS: Record<string, string> = {
  accountId: 'accounts', toAccountId: 'accounts', categoryId: 'categories', projectId: 'projects', debtId: 'debts',
  cotisationId: 'cotisations', goalId: 'goals', ruleId: 'rules',
};
const DATES = new Set(['day', 'date', 'period', 'startDate', 'endDate', 'dueDate', 'deadline', 'openedAt', 'occurrenceDate', 'actualDate']);
const MONEY = new Set(['said', 'given', 'back', 'float', 'counted', 'price', 'amount', 'origAmount', 'toAmount', 'initialBalance', 'initialAmount', 'target', 'paidAmount', 'budget', 'safetyThreshold']);
const WORDS: Record<string, string> = {
  sale: 'Vente', take: 'Pris à crédit', pay: 'Remboursement', gift: 'Don', todo: 'À faire', ready: 'Prête', done: 'Terminé', ride: 'Course', cost: 'Dépense', open: 'En cours', saved: 'Enregistrée', purchase: 'Achat', cash: 'Espèces', momo: 'Mobile Money', credit: 'À crédit',
  income: 'Revenu', expense: 'Dépense', transfer: 'Transfert', saving: 'Épargne', debt_borrow: 'Emprunt', debt_repay: 'Remboursement',
  loan_out: 'Prêt accordé', loan_back: 'Prêt remboursé', once: 'Une fois', daily: 'Chaque jour', weekly: 'Chaque semaine',
  monthly: 'Chaque mois', quarterly: 'Chaque trimestre', yearly: 'Chaque année', paid: 'Payé', partial: 'Payé en partie', cancelled: 'Annulé',
  dette: 'Je dois', creance: 'On me doit', banque: 'Banque', epargne: 'Épargne', especes: 'Espèces', mobile: 'Mobile Money',
  portefeuille: 'Portefeuille', pro: 'Professionnel', autre: 'Autre', certaine: 'Certaine', probable: 'Probable', incertaine: 'Incertaine',
  light: 'Clair', dark: 'Sombre', system: 'Automatique', essentielle: 'Essentielle', utile: 'Utile', confort: 'Confort',
};

type Obj = Record<string, unknown>;

function money(key: string, v: number, o: Obj, ctx: AuditCtx): string {
  const cur = key === 'origAmount' ? (o.origCurrency as string)
    : key === 'toAmount' ? ctx.accCur(o.toAccountId as string)
    : (o.currency as string) ?? ctx.accCur(o.accountId as string);
  return fmt(v, cur || ctx.main);
}

export function showValue(key: string, v: unknown, o: Obj, ctx: AuditCtx): string | undefined {
  if (v == null || v === '') return undefined;
  if (REFS[key]) return ctx.name(REFS[key], String(v)) ?? '(élément supprimé)';
  if (typeof v === 'boolean') return v ? 'Oui' : 'Non';
  if (typeof v === 'number') return MONEY.has(key) ? money(key, v, o, ctx) : String(v).replace('.', ',');
  if (typeof v === 'string') return DATES.has(key) ? fmtDate(v) : WORDS[v] ?? v;
  if (key === 'participants' && Array.isArray(v)) return v.map((p) => (p as Obj)?.name).filter(Boolean).join(', ') || undefined;
  if (key === 'collect' && typeof v === 'object') { const c = v as Obj; return [c.name, c.phone].filter(Boolean).join(' · ') || undefined; }
  return undefined; // listes et objets techniques : non affichés
}

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

export function auditRows(e: { action: 'create' | 'update' | 'delete'; before?: unknown; after?: unknown }, ctx: AuditCtx): AuditRow[] {
  const b = (e.before && typeof e.before === 'object' ? e.before : {}) as Obj;
  const a = (e.after && typeof e.after === 'object' ? e.after : {}) as Obj;
  const rows: AuditRow[] = [];
  for (const k of Object.keys(LABELS)) {
    if (!(k in a) && !(k in b)) continue;
    if (e.action === 'update' && same(a[k], b[k])) continue;
    const before = e.action === 'create' ? undefined : showValue(k, b[k], b, ctx);
    const after = e.action === 'delete' ? undefined : showValue(k, a[k], a, ctx);
    if (before == null && after == null) continue;
    if (e.action === 'update' && before === after) continue;
    rows.push({ label: LABELS[k], before, after });
  }
  return rows;
}

/** Copie sans les données secrètes (empreinte du code, clés de partage…), pour l'enregistrer dans le journal. */
export function stripSecrets(o: unknown): unknown {
  if (!o || typeof o !== 'object' || Array.isArray(o)) return o;
  const out: Obj = {};
  for (const [k, v] of Object.entries(o as Obj)) {
    if (SECRET.test(k)) continue;
    out[k] = k === 'blob' && v ? '[fichier]' : v;
  }
  return out;
}
