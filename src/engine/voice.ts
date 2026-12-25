/**
 * Compréhension des commandes vocales en français (moteur de règles, sans service externe).
 * Le texte vient de la reconnaissance vocale ; le résultat est une intention que l'interface fait confirmer.
 */
import { addDays, daysInMonth, MONTHS_FR, parts, type DStr } from './date';
import { courtesy } from './politeness';
import { PITO_HEARD } from './pitoName';
import { toMinor } from './money';
import type { Cotisation, Account, Category, Debt } from './types';

export type VoiceIntent =
  | { type: 'tx'; kind: 'expense' | 'income'; amount: number; currency: string; categoryId?: string; accountId?: string; date: DStr; label: string; payee?: string; method?: string }
  | { type: 'debt'; action: 'repay' | 'received' | 'lend' | 'borrow'; amount: number; currency: string; debtId?: string; person: string; date: DStr; accountId?: string }
  | { type: 'transfer'; amount: number; currency: string; fromId?: string; toId?: string; date: DStr; label: string }
  | { type: 'nav'; to: string; label: string }
  | { type: 'simulate'; label: string; amount: number; currency: string; installments?: number }
  | { type: 'question'; text: string }
  | { type: 'theme'; mode: 'dark' | 'light' | 'system' }
  | { type: 'cotis'; cotisationId?: string; name: string; amount?: number; currency?: string; date: DStr }
  | { type: 'budget'; categoryId?: string; catLabel: string; amount: number; currency: string; period: 'monthly' | 'weekly' }
  | { type: 'goal'; name: string; amount: number; currency: string; deadline?: DStr }
  /** value en unités normales (3000 = 3 000 F ou 3 000 €) ; sans devise dite, c'est celle du compte de l'opération */
  | { type: 'lastTx'; action: 'delete' | 'edit'; which: 'any' | 'expense' | 'income'; value?: number; currency?: string }
  | { type: 'incomplete'; text: string; missing: string };

export interface VoiceContext { accounts: Pick<Account, 'id' | 'name' | 'type' | 'currency' | 'archived' | 'projectId' | 'liquid'>[]; categories: Pick<Category, 'id' | 'name' | 'kind'>[]; debts: Pick<Debt, 'id' | 'person' | 'direction' | 'archived'>[]; main: string; ref: DStr;
  /** tontines et cotisations, pour « j'ai versé ma part » */
  cotisations?: Pick<Cotisation, 'id' | 'name' | 'type' | 'archived' | 'amount' | 'currency'>[] }

export const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[’']/g, "'").replace(/\s+/g, ' ').trim();

// ------------------------------------------------------------------ nombres dits en toutes lettres
const UNITS: Record<string, number> = {
  zero: 0, un: 1, une: 1, deux: 2, trois: 3, quatre: 4, cinq: 5, six: 6, sept: 7, huit: 8, neuf: 9, dix: 10, onze: 11, douze: 12,
  treize: 13, quatorze: 14, quinze: 15, seize: 16, vingt: 20, vingts: 20, trente: 30, quarante: 40, cinquante: 50, soixante: 60, septante: 70, octante: 80, huitante: 80, nonante: 90,
};
const SCALE: Record<string, number> = { cent: 100, cents: 100, mille: 1000, mil: 1000, million: 1e6, millions: 1e6 };
const CURRENCY_WORDS = /^(euros?|eur|€|balles|francs?|fcfa|cfa|dollars?|\$|k)$/;
const isNumWord = (w: string) => w in UNITS || w in SCALE;

function wordsValue(words: string[]): number {
  let total = 0, cur = 0, prev = '';
  for (const w of words) {
    if (w === 'et') continue;
    if (w in UNITS) {
      const v = UNITS[w];
      // « quatre-vingt(s) » = 80 ; « soixante-dix » = 60 + 10 se fait par simple addition
      if ((w === 'vingt' || w === 'vingts') && prev === 'quatre') cur = cur - 4 + 80;
      else cur += v;
    } else if (w === 'cent' || w === 'cents') cur = (cur || 1) * 100;
    else if (w in SCALE) { total += (cur || 1) * SCALE[w]; cur = 0; }
    prev = w;
  }
  return total + cur;
}

/** Remplace les nombres écrits en lettres par des chiffres ("douze euros cinquante" → "12 euros 50"). */
export function digitize(text: string): string {
  const toks = norm(text).replace(/-/g, ' ').split(' ');
  const out: string[] = [];
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i];
    // « 150 mille », « 2 millions » : chiffres déjà écrits suivis d'un multiplicateur
    if ((t === 'mille' || t === 'mil' || t === 'million' || t === 'millions') && /^\d+(?:[.,]\d+)?$/.test(out[out.length - 1] ?? '')) {
      out[out.length - 1] = String(Math.round(Number(out[out.length - 1].replace(',', '.')) * SCALE[t]));
      continue;
    }
    if (isNumWord(t)) {
      // « un / une » est un article sauf s'il est suivi d'un nombre, d'une devise ou de « mille »
      if ((t === 'un' || t === 'une') && !(isNumWord(toks[i + 1] ?? '') || CURRENCY_WORDS.test(toks[i + 1] ?? ''))) { out.push(t); continue; }
      const seq: string[] = [];
      let j = i;
      while (j < toks.length && (isNumWord(toks[j]) || (toks[j] === 'et' && isNumWord(toks[j + 1] ?? '')))) { seq.push(toks[j]); j++; }
      out.push(String(wordsValue(seq)));
      i = j - 1;
    } else out.push(t);
  }
  return out.join(' ')
    .replace(/(\d+) virgule (\d+)/g, '$1.$2')
    .replace(/(\d+) mille/g, (_, a) => String(Number(a) * 1000))
    .replace(/(\d+)\s?k\b/g, (_, a) => String(Number(a) * 1000))
    // « 1 million 200 mille » / « 1 million 500 000 » : on additionne les deux parties.
    .replace(/\b(\d*000000) (\d{1,3} \d{3}|\d{4,6})\b(?!\s*(?:fois|jours?|mois|ans?|%))/g, (_, a, b) => String(Number(a) + Number(b.replace(' ', ''))));
}

/** Montant et devise dans une phrase déjà normalisée/numérisée. */
export function extractAmount(t: string, main: string): { value: number; currency: string } | null {
  // « 5 000 », « 5\u202f000 » (espace fine des transcriptions) et « 15.000 » : séparateurs de milliers.
  const s = t.replace(/[\u00a0\u202f]/g, ' ').replace(/(\d)\s(\d{3})\b/g, '$1$2').replace(/(\d)\s(\d{3})\b/g, '$1$2')
    .replace(/\b(\d{1,3})((?:\.\d{3})+)\b(?![.,]\d)/g, (_, a, b) => a + b.replace(/\./g, ''));
  let m = s.match(/(\d+(?:[.,]\d+)?)\s*(euros?|eur|€|balles)\s*(?:et\s*)?(\d{1,2})\b(?!\s*(?:euros?|€|%|fois|jours?|mois))/);
  if (m) return { value: Number(m[1].replace(',', '.')) + Number(m[3].padEnd(2, '0')) / 100, currency: 'EUR' };
  m = s.match(/(\d+(?:[.,]\d+)?)\s*(euros?|eur|€|balles|francs?(?: cfa)?|fcfa|cfa|f cfa|dollars?|\$)/);
  if (m) {
    const cur = /franc|cfa/.test(m[2]) ? 'XOF' : /dollar|\$/.test(m[2]) ? 'USD' : 'EUR';
    return { value: Number(m[1].replace(',', '.')), currency: cur };
  }
  // nombre seul : le plus grand nombre qui n'est ni une date ni une durée
  const all = [...s.matchAll(/(\d+(?:[.,]\d+)?)(?!\s*(?:fois|jours?|mois|ans?|semaines?|h\b|heures?|%|er\b))/g)]
    .filter((x) => { const after = s.slice((x.index ?? 0) + x[0].length, (x.index ?? 0) + x[0].length + 12).trim(); return !MONTHS_N.some((mm) => after.startsWith(mm)) && !/^(fois|jours?|mois)/.test(after); })
    .filter((x) => !/\ble\s*$/.test(s.slice(Math.max(0, (x.index ?? 0) - 4), x.index)));
  if (!all.length) return null;
  const v = Math.max(...all.map((x) => Number(x[1].replace(',', '.'))));
  return { value: v, currency: main };
}

export const MONTHS_N = MONTHS_FR.map(norm);
/** Date passée dite à l'oral (pour une opération déjà faite). */
export function extractPastDate(t: string, ref: DStr): DStr {
  if (/avant[ -]hier/.test(t)) return addDays(ref, -2);
  if (/\bhier\b/.test(t)) return addDays(ref, -1);
  const ago = t.match(/il y a (\d+) jours?/);
  if (ago) return addDays(ref, -Number(ago[1]));
  const m = t.match(new RegExp(`\\ble (\\d{1,2})(?:er)?(?: (${MONTHS_N.join('|')}))?\\b`));
  if (m) {
    const p = parts(ref);
    let y = p.y, mo = m[2] ? MONTHS_N.indexOf(m[2]) + 1 : p.m;
    const d = Number(m[1]);
    if (!m[2] && d > p.d) mo -= 1;
    if (m[2] && (mo > p.m || (mo === p.m && d > p.d))) y -= 1;
    if (mo < 1) { mo = 12; y -= 1; }
    if (d >= 1 && d <= 31) return `${y}-${String(mo).padStart(2, '0')}-${String(Math.min(d, daysInMonth(y, mo))).padStart(2, '0')}`;
  }
  return ref;
}

// ------------------------------------------------------------------ catégories, comptes, personnes
const CAT_WORDS: [RegExp, string][] = [
  // Bénin et Afrique de l'Ouest d'abord (zém, SBEE, SONEB, maquis, écolage…), puis les mots courants.
  [/\bfrais (?:de |du |d')?(?:retrait|transfert|envoi|tenue|compte|carte|momo|mobile money)|\bfrais bancaires\b|\bagios?\b/, 'banque'],
  [/\b(?:zem|zems|zemidjan|zemidjans|gbaka|taxi moto|moto taxi|kekeno|tokpa tokpa|tricycle)\b/, 'deplacements'],
  [/\b(?:sbee|cash power|courant|lumiere|compteur)\b/, 'electricite'], [/\bsoneb\b|\bfacture d'eau\b/, 'eau'],
  [/\b(?:credit|unites?|airtime)\b|recharge (?:de )?(?:credit|telephone|unites?|mtn|moov|celtiis)\b/, 'telephone'],
  [/\b(?:forfait|data|megas?|connexion|pass) internet\b|\binternet\b|\bforfait data\b|\bmegas?\b/, 'internet'],
  [/\bmaquis\b|\bbuvette\b|\bbeignets?\b|\bakassa\b|\baloko\b|\bmange\b|\bmanger\b|\bbu\b|\bboisson\b|\bsucrerie\b/, 'restaurants'],
  [/\b(?:location|louer|loue|bail)\b.*\b(?:boutique|maison|chambre|magasin|local|atelier|bureau|place|hangar|terrain)\b/, 'loyer'],
  [/\b(?:riz|pain|gari|mais|huile|tomates?|poissons?|viande|legumes?|vivres|provisions?|dantokpa|boutique|igname|haricot|sucre|lait|oeufs?|piment|oignons?)\b/, 'courses'],
  [/\b(?:pagnes?|tailleur|couturier|couturiere|couture|tissus?|basin|wax)\b/, 'habillement'],
  [/\b(?:coiffure|coiffeur|coiffeuse|tresses?|savon|lessive|gaz|bouteille de gaz|menage|detergent)\b/, 'hygiene'],
  [/\b(?:ecolage|ecole|scolarite|frais scolaires|fournitures|cahiers?|inscription scolaire|universite|fac)\b/, 'scolarite'],
  [/\b(?:hopital|clinique|ordonnance|medicaments?|soins|consultation|analyses medicales)\b/, 'sante'],
  [/\b(?:eglise|quete|offrande|dime|mosquee|zakat|ceremonie|mariage|bapteme|funerailles|enterrement|deces)\b/, 'cadeaux'],
  [/\b(?:cotise|cotiser|cotisation|tontine|association|ajo)\b/, 'cotisations'],
  [/courses|supermarche|lidl|carrefour|intermarche|auchan|leclerc|aldi|franprix|monoprix|epicerie|marche\b/, 'courses'],
  [/restaurant|resto|kebab|mcdo|mc do|burger|pizza|cafe|dejeuner|diner|boulangerie|sandwich/, 'restaurants'],
  [/livraison|uber eats|deliveroo/, 'livraison'],
  [/essence|carburant|gasoil|gazole|diesel|plein/, 'carburant'],
  [/loyer/, 'loyer'], [/electricite|edf|engie/, 'electricite'], [/\beau\b/, 'eau'], [/internet|\bbox\b|fibre/, 'internet'],
  [/telephone|forfait|recharge (?:telephonique|credit)/, 'telephone'],
  [/uber\b|taxi|bus|train|sncf|ticket|navigo|metro|transport|trajet|zem|moto taxi/, 'deplacements'],
  [/pharmacie|medecin|docteur|sante|medicament|dentiste/, 'sante'],
  [/vetement|habits|chaussures|t-shirt|pantalon/, 'habillement'],
  [/cinema|sortie|concert|jeu video|jeux|loisir|bar\b|boite/, 'loisirs'],
  [/netflix|spotify|abonnement|deezer|canal/, 'abonnements'], [/\blivres?\b|librairie/, 'livres'],
  [/cadeau/, 'cadeaux'], [/famille|maman|papa|parents|mere|pere|frere|soeur/, 'aide-familiale'],
  [/cotisation|tontine/, 'cotisations'], [/assurance/, 'assurance'], [/impot|taxe/, 'impots'],
  [/ordinateur|pc\b|portable|clavier|souris|ecran/, 'materiel-info'],
  [/salaire|\b(?:ma|la|sa|de) (?:paie|paye)\b|^(?:paie|paye)\b|\b(?:patron|employeur|boss)\b/, 'salaire'], [/alternance/, 'alternance'], [/\bcaf\b|apl|aide au logement/, 'caf'], [/bourse/, 'bourse'],
  [/freelance|mission|prestation/, 'freelance'], [/vente|vendu|marchandises?|clients?|recette|boutique|commerce|business|benefice/, 'commerce'],
  [/\b(?:maman|papa|mere|pere|frere|soeur|tonton|tata|oncle|tante|cousin|cousine|famille)\b/, 'dons-recus'], [/rembourse(?:ment)? (?:de|par) (?:la )?(?:secu|mutuelle)/, 'remb-recu'],
];
export function guessCategory(t: string, cats: VoiceContext['categories'], kind: 'expense' | 'income'): string | undefined {
  for (const [re, id] of CAT_WORDS) if (re.test(t)) { const c = cats.find((x) => x.id === id); if (c && (c.kind === kind || c.kind === 'both')) return id; }
  for (const c of cats) { const n = norm(c.name); if (n.length > 3 && t.includes(n) && (c.kind === kind || c.kind === 'both')) return c.id; }
  return undefined;
}

function methodOf(t: string): string | undefined {
  if (/espece|cash|liquide/.test(t)) return 'Espèces';
  if (/\b(mtn|moov|celtiis|momo|flooz|orange money|wave|mobile money)\b/.test(t)) return 'Mobile money';
  if (/\bcarte\b|\bcb\b/.test(t)) return 'Carte bancaire';
  if (/virement/.test(t)) return 'Virement';
  if (/cheque/.test(t)) return 'Chèque';
  return undefined;
}
function guessAccount(t: string, accs: VoiceContext['accounts'], prefer?: RegExp): { id?: string; method?: string } {
  const live = accs.filter((a) => !a.archived && !a.projectId);
  const byName = live.filter((a) => norm(a.name).length > 2 && t.includes(norm(a.name))).sort((a, b) => b.name.length - a.name.length)[0];
  if (byName) return { id: byName.id, method: methodOf(t) };
  const byType = (type: string) => live.find((a) => a.type === type)?.id;
  if (/espece|cash|liquide|en main/.test(t)) return { id: byType('especes'), method: 'Espèces' };
  const mm = t.match(/\b(mtn|moov|celtiis|momo|flooz|orange money|wave|mobile money)\b/);
  if (mm) { const key = mm[1] === 'momo' ? 'mtn' : mm[1]; return { id: live.find((a) => a.type === 'mobile' && norm(a.name).includes(key))?.id ?? byType('mobile'), method: 'Mobile money' }; }
  if (/\bcarte\b|\bcb\b/.test(t)) return { id: byType('banque'), method: 'Carte bancaire' };
  if (/virement/.test(t)) return { id: byType('banque'), method: 'Virement' };
  if (/livret|epargne/.test(t)) return { id: byType('epargne') };
  if (/\bbanque\b|compte bancaire/.test(t)) return { id: byType('banque') };
  if (prefer) { const p = live.find((a) => prefer.test(a.type)); if (p) return { id: p.id }; }
  // Pas de compte personnel : un compte de projet plutôt que rien (sinon Pito disait « aucun compte »).
  return { id: live.find((a) => a.liquid)?.id ?? live[0]?.id ?? accs.find((a) => !a.archived)?.id };
}

/** Comme guessAccount, mais seulement si la phrase nomme vraiment un compte (nom ou mot-clé), sans repli. */
export function guessAccountStrict(t: string, accs: VoiceContext['accounts']): string | undefined {
  const named = accs.some((a) => norm(a.name).length > 2 && t.includes(norm(a.name)));
  if (!named && !/espece|cash|liquide|\b(?:mtn|moov|celtiis|momo|flooz|orange money|wave|mobile money)\b|\bbanque\b|compte bancaire|livret|epargne/.test(t)) return undefined;
  return guessAccount(t, accs).id;
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
/** Retrouve dans la phrase d'origine (avec accents) le passage correspondant à des mots normalisés. */
function fromOriginal(original: string, phrase: string): string {
  // « l'écolage » → « écolage » : l'article élidé n'empêche pas de retrouver le mot tel qu'il a été dit.
  const words = original.split(/\s+/).map((w) => w.replace(/^(?:l|d|qu|j|m|t|s|n)['’](?=\p{L})/iu, ''));
  const target = norm(phrase).split(' ');
  for (let i = 0; i + target.length <= words.length; i++) {
    const seg = words.slice(i, i + target.length);
    if (seg.every((w, k) => norm(w).replace(/[.,!?;:]+$/, '') === target[k])) return seg.join(' ').replace(/[.,!?;:]+$/, '');
  }
  return phrase;
}
export const nice = (original: string, phrase: string) => { const o = fromOriginal(original, phrase); return o === phrase ? cap(phrase) : cap(o); };
const STOP = '(?:pour|en|avec|par|hier|aujourd\'hui|avant|le|la|les|a|au|de|du|sur|ce|cette|il|qui|que|et|avec|euros?|€)';
function after(t: string, word: string): string | undefined {
  const m = t.match(new RegExp(`\\b${word} ((?:(?!${STOP}\\b)[\\p{L}'-]+ ?){1,3})`, 'u'));
  return m ? m[1].trim() : undefined;
}
function findPerson(t: string, debts: VoiceContext['debts'], dir?: 'dette' | 'creance'): { id?: string; person?: string } {
  const pool = debts.filter((d) => !d.archived && (!dir || d.direction === dir));
  const hit = pool.find((d) => t.includes(norm(d.person)));
  if (hit) return { id: hit.id, person: hit.person };
  return {};
}

// ------------------------------------------------------------------ pages
const PAGES: [RegExp, string, string][] = [
  [/commerce|\bcaisse\b|mes ventes|fiche (?:du jour|de vente)/, '/commerce', 'le mode Commerce'], [/credits? clients?|carnet (?:de )?credits?/, '/credit-client', 'le mode Crédit client'],
  [/reunion/, '/reunion', 'le mode Réunion de tontine'], [/mode trajet|mes courses|mes trajets/, '/trajet', 'le mode Trajet'], [/bilan du soir/, '/bilan-du-soir', 'le Bilan du soir'], [/mes commandes|mode artisan/, '/artisan', 'le mode Artisan'],
  [/liste du marche|mode marche/, '/marche', 'le mode Marché'], [/evenements?/, '/evenement', 'le mode Événement'], [/modes\b/, '/modes', 'les modes'],
  [/mon argent|mes comptes et|argent/, '/argent', 'Mon argent'], [/outils?|fonctions?/, '/outils', 'les outils'],
  [/famille/, '/famille', 'Famille'], [/abonnement|formule|forfait/, '/abonnement', 'ta formule'],
  [/puis je|me le permettre|permettre/, '/outils?afford=1', 'Puis-je me le permettre'],
  [/tableau de bord|synthese|tableau/, '/tableau', 'le tableau de bord'], [/accueil|maison|debut/, '/', 'l\'accueil'], [/transactions?|operations?|depenses|historique/, '/transactions', 'Transactions'],
  [/comptes?|portefeuilles?|soldes?/, '/comptes', 'Comptes'], [/engagements?|factures|echeances|abonnements/, '/engagements', 'Factures et revenus'],
  [/calendrier|agenda/, '/calendrier', 'Calendrier'], [/simulat/, '/simulations', 'Simulations'], [/decision/, '/decision', 'Décisions'],
  [/planification|prevision|projection/, '/planification', 'Planification'], [/budgets?/, '/budgets', 'Budgets'], [/dettes?|creances?|prets?/, '/dettes', 'Dettes et créances'],
  [/epargne|objectifs?|fonds d'urgence/, '/epargne', 'Épargne'], [/cotisations?|tontines?/, '/cotisations', 'Cotisations'], [/projets?/, '/projets', 'Projets'],
  [/analyses?|rapports?|statistiques/, '/analyses', 'Analyses'], [/documents?|justificatifs?|factures scannees/, '/documents', 'Documents'],
  [/parametres|reglages/, '/parametres', 'Paramètres'], [/assistant/, '/assistant', 'Assistant'], [/journal/, '/journal', 'Journal'],
];

export const YES = /^(oui|ouais|ouai|yes|ok|okay|d'accord|daccord|confirme|je confirme|valide|vas y|vas-y|c'est bon|enregistre|parfait|exactement|exact|c'est ca|bien sur|tout a fait)\b/;
export const NO = /^(non|nan|annule|annuler|stop|laisse tomber|pas maintenant|surtout pas|corrige|modifier|modifie)\b/;
export function parseConfirm(text: string): boolean | null {
  const t = norm(text).replace(/[.!?,]/g, '');
  if (YES.test(t)) return true;
  if (NO.test(t)) return false;
  return null;
}

/** Whisper invente souvent une phrase sur un silence ou un bruit. On la jette. */
const JUNK = /sous[- ]titr|amara\.org|merci d'avoir regard|thanks for watching|thank you for watching|\[musique\]|\(musique\)|♪|transcription automatique|sous-titrage/i;
/**
 * Mots béninois que la dictée du téléphone écrit mal : « zème » → zém, « S B E E » → SBEE, « mauve money » → Moov Money.
 * Appliqué à ce qui est entendu et à ce qui est tapé.
 */
const HEARD: [RegExp, string][] = [
  [/\bz[eéè]mi ?dj?ans?\b|\bz[eéè]mi ?jans?\b/gi, 'zémidjan'],
  [/\bz[eéèê]mm?e?s?\b|\bz[eéè]me?'s\b|\bzaime\b/gi, 'zém'],
  [/\bs\.? ?b\.? ?e\.? ?e\.?(?=\s|$|[,.?!])|\bs\.? ?b\.? ?2\b|\besb[eé]e?(?=\s|$|[,.?!])|\bsbe\b/gi, 'SBEE'],
  [/\bso ?n[eéè]bb?e?\b|\bsonn?[eéè]b\b/gi, 'SONEB'],
  [/\bdan[s]? ?tok?pa\b|\bdanto?pa\b/gi, 'Dantokpa'],
  [/\bsel ?tis+\b|\bcel ?tis\b|\bceltics?\b|\bceltiz\b|\bseltis+\b/gi, 'Celtiis'],
  // les noms exacts des services : « Moov Money », « MTN MoMo », « Celtiis Cash »
  [/\b(?:mauve|move|mouv|moove|mov|moov) ?money\b/gi, 'Moov Money'],
  [/\bceltiis cash\b|\bcelti?s ?cash\b|\bseltis+ ?cash\b/gi, 'Celtiis Cash'],
  [/\bmtn mo[ -]?mo\b|\bmtn momo\b/gi, 'MTN MoMo'],
  [/\bmo[ -]?mo\b|\bmômo(?=\s|$|[,.?!])|\bmomô(?=\s|$|[,.?!])/gi, 'MoMo'],
  [/\bm\.? ?t\.? ?n\.?(?=\s|$|[,.?!])|\bemt[eé]+ ?[eè]nn?e\b/gi, 'MTN'],
  [/\bk[eé]k[eé]non?\b/gi, 'kékéno'], [/\bmaquie\b|\bmakis?\b/gi, 'maquis'],
  [/\bmilles\b/gi, 'mille'], [/\bf\.? ?c\.? ?f\.? ?a\b/gi, 'FCFA'],
];
const NAME_FIRST = new RegExp(`^((?:(?:hé|hey|eh|ok|dis|bonjour|bonsoir|salut|merci|allô|allo)[ ,]+)?)(?:${PITO_HEARD})(?![\\p{L}\\p{N}'-])`, 'iu');
const NAME_LAST = new RegExp(`((?:merci|bonjour|bonsoir|salut|plaît|plait|oui|non|ok|d'accord|revoir)[ ,]+)(?:${PITO_HEARD})(?=[ .!?]*$)`, 'iu');
const fixName = (t: string) => t.replace(NAME_FIRST, '$1Pito').replace(NAME_LAST, '$1Pito');

export function fixLocalWords(text: string): string {
  text = fixName(text);
  let t = text;
  for (const [re, to] of HEARD) t = t.replace(re, to);
  return t;
}

export function cleanTranscript(raw: string): string {
  const t = raw.replace(/\s+/g, ' ').replace(/^[\s.…,;:!?-]+|[\s.…,;:!?-]+$/g, '').trim();
  if (!t) return '';
  if (/^(you|thank you|thanks|bye|music|applause|sous-titres?)\.?$/i.test(t)) return '';
  if (JUNK.test(t) && t.length < 90) return '';
  return fixLocalWords(t.replace(/\s*(sous[- ]titres?|merci d'avoir regard[ée]?)[^.]*\.?/gi, '').trim());
}

const ECHO_STOP = new Set('et ou de des du la le les un une au aux en je tu il me te se mon ma mes que qui ne pas plus sur pour dans ce sa son ses est avec par on nous vous donc alors aussi tout tous toute'.split(' '));

/** Le micro reprend souvent la voix de l'assistant. null = rien de nouveau à traiter. */
export function stripEcho(heard: string, spoken: string): string | null {
  const clean = (s: string) => norm(s).replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim();
  const h = clean(heard);
  const s = clean(spoken);
  if (!h) return null;
  if (s.length < 12) return heard.trim();
  const spokenWords = new Set(s.split(' ').filter((w) => w.length > 2));
  const tokens = h.split(' ');
  const content = (w: string) => w.length > 2 && !/^\d+$/.test(w) && !ECHO_STOP.has(w);
  const echoed = (w: string) => content(w) && spokenWords.has(w);
  const meaningful = tokens.filter(content);
  if (!meaningful.length) return heard.trim();
  const novel = meaningful.filter((w) => !echoed(w));
  const overlap = meaningful.filter(echoed).length / meaningful.length;
  if (overlap < 0.72) return heard.trim();
  if (!novel.length) return null;
  const start = tokens.findIndex((w) => content(w) && !echoed(w));
  const rest = tokens.slice(start).filter((w) => !echoed(w)).join(' ').trim();
  return rest.length >= 3 ? rest : null;
}

/** « ma part du repas », « la cotisation du mariage » : une part ou une cotisation qui n'est pas celle d'une tontine suivie. */
export function otherShare(t: string, list: { name: string }[]): boolean {
  if (/\b(?:tontine|association|groupe|groupement|cooperative)\b/.test(t) || list.some((c) => t.includes(norm(c.name)))) return false;
  const x = /\b(?:part|cotisation)s? (?:de |du |des |d'|pour )(?:la |le |les |l'|mon |ma |mes |notre )?([\p{L}'-]+)/u.exec(t)?.[1];
  if (!x || MONTHS_N.includes(x) || /^(?:mois|semaine|tour|mise|cotisation|caisse|reunion|ce|cette|hier|aujourd'hui|demain|mille|cent|francs?)$/.test(x)) return false;
  return !list.some((c) => ((c as { participants?: { name: string }[] }).participants ?? []).some((p) => norm(p.name) === x) || norm(c.name).split(' ').includes(x));
}

// ------------------------------------------------------------------ analyse principale
export function parseVoice(raw: string, ctx: VoiceContext): VoiceIntent {
  const original = fixLocalWords(raw.trim());
  const t = digitize(original).replace(/[?!]/g, ' ').replace(/\s+/g, ' ').trim();
  const amt = extractAmount(t, ctx.main);
  const money = (cur: string, v: number) => toMinor(v, cur);

  // Apparence
  if (/\b(?:mode|theme|ecran|affichage)\s+(?:nuit|sombre|noir)\b|^(?:pito )?(?:passe|mets|met|active)\b[^\d]*\b(?:nuit|sombre)\b/.test(t)) return { type: 'theme', mode: 'dark' };
  if (/\b(?:mode|theme|ecran|affichage)\s+(?:jour|clair|blanc)\b|^(?:pito )?(?:passe|mets|met|active)\b(?!.*\b(?:a|par|du|mise) jour\b)[^\d]*\b(?:jour|clair)\b/.test(t)) return { type: 'theme', mode: 'light' };
  if (/\b(?:mode|theme) (?:auto|automatique)\b/.test(t)) return { type: 'theme', mode: 'system' };

  // La dernière opération : supprimer ou corriger
  const last = t.match(/\b(?:supprime|supprimer|efface|effacer|enleve|enlever|retire|annule|annuler|corrige|corriger|modifie|modifier|change|changer)\b(?:\s+\S+){0,3}?\s+(?:la |ma )?derniere (operation|depense|entree|saisie|transaction|revenu|chose)/);
  if (last) {
    const which = last[1] === 'depense' ? 'expense' : last[1] === 'revenu' || last[1] === 'entree' ? 'income' : 'any';
    if (/\b(?:supprime|supprimer|efface|effacer|enleve|enlever|retire|annule|annuler)\b/.test(t)) return { type: 'lastTx', action: 'delete', which };
    const rest = t.slice((last.index ?? 0) + last[0].length);
    const fix = extractAmount(rest, ctx.main);
    const said = /\b(?:euros?|eur|€|francs?|cfa|fcfa|dollars?)\b|€|\$/.test(rest);
    return { type: 'lastTx', action: 'edit', which, value: fix?.value, currency: fix && said ? fix.currency : undefined };
  }

  // Navigation
  const nav = t.match(/^(?:ouvre|ouvrir|affiche|afficher|montre|montre moi|va|vas|aller|aller a|aller sur|emmene moi|je veux voir|fais moi voir|retourne|retour|reviens)\b(.*)$/);
  if (nav) { for (const [re, to, label] of PAGES) if (re.test(nav[1])) return { type: 'nav', to, label }; }

  // Politesse et petits mots (« merci Pito », « j'ai perdu mon père », « bonne fête ») : pour l'assistant, sauf s'il y a un montant.
  if (!amt && courtesy(original).answer) return { type: 'question', text: original };

  // Question : laissée à l'assistant. Une opération déjà faite (« j'ai payé… ») reste une opération.
  const recorded = /\b(?:j'ai |je )?(?:paye|payee|achete|achetee|recu|recus|touche|gagne|encaisse|depense|depenses|rembourse|prete|emprunte|retire|retrait|transfere|transfert|pris|mis|envoye|cotise|donne|mange|vendu|depose|achat|facture|perdu|frais)\b/.test(t);
  const asks = /^(?:est ce qu|est-ce qu|combien|quand|quel|quelle|quels|quelles|puis je|puis-je|peux je|comment|pourquoi|qu'est ce|c'est quoi|c est quoi|dis moi|donne moi|je veux savoir|ai je|vais je|dois je|est il|y a t il|ou en|resume)/.test(t)
    || /\?\s*$/.test(original)
    || (!recorded && /\b(?:combien|c'est quoi|dis moi|il me reste|me restera|puis je|peux je|ou j'en suis)\b/.test(t));
  if (asks && !/^(?:ajoute|note|enregistre|simule)/.test(t)) return { type: 'question', text: original };

  // Budget : « mets un budget de 20 mille pour le maquis »
  if (/\bbudget\b/.test(t) && /\b(?:mets|met|mettre|cree|creer|fixe|fixer|ajoute|ajouter|definis|definir|prevois|limite)\b|^budget\b/.test(t)) {
    if (!amt) return { type: 'incomplete', text: original, missing: 'le montant du budget' };
    const what = t.replace(/\d[\d.,]*\s*(?:mille|francs?(?: cfa)?|fcfa|cfa|f|euros?)?/g, ' ').match(/\b(?:pour|sur|en|du|de la|des|au|aux|le|la)\s+([\p{L}' -]{3,40})$/u)?.[1]?.replace(/\b(?:par|chaque|tous les)\s+(?:mois|semaine)\b.*$/, '').replace(/^(?:le|la|les|l'|mon|ma|mes)\s*/, '').trim() ?? '';
    const categoryId = what ? guessCategory(what, ctx.categories, 'expense') ?? ctx.categories.find((c) => norm(c.name).includes(what) || what.includes(norm(c.name)))?.id : undefined;
    return { type: 'budget', categoryId, catLabel: what ? nice(original, what) : 'Toutes les dépenses', amount: money(amt.currency, amt.value), currency: amt.currency, period: /semaine/.test(t) ? 'weekly' : 'monthly' };
  }

  // Objectif d'épargne : « crée un objectif de 500 mille pour une moto »
  if (/\b(?:objectif|(?:epargner|economiser|mettre de cote)\b.*\bpour)\b/.test(t) && !/^(?:j'ai|j ai)\b/.test(t) && /\b(?:cree|creer|ajoute|ajouter|nouvel?|fixe|fixer|je veux|mets|met|epargner|economiser|mettre de cote)\b|^(?:un |mon |nouvel )?objectif\b/.test(t)) {
    if (!amt) return { type: 'incomplete', text: original, missing: 'le montant de l\'objectif' };
    const obj = t.replace(/\d[\d.,]*\s*(?:mille|francs?(?: cfa)?|fcfa|cfa|f|euros?)?/g, ' ').replace(/\s+/g, ' ').match(/\bpour\s+(?:un |une |des |le |la |l'|mon |ma |mes )?([\p{L}' -]{2,40}?)(?:\s+(?:avant|d'ici|dans|en|pour|par)\b.*)?$/u)?.[1]?.trim();
    const mi = MONTHS_N.findIndex((m) => new RegExp(`\\b(?:avant|d'ici|en|pour) ${m}\\b`).test(t));
    let deadline: DStr | undefined;
    if (mi >= 0) { const y = Number(ctx.ref.slice(0, 4)); const m = mi + 1; const yy = m <= Number(ctx.ref.slice(5, 7)) ? y + 1 : y; deadline = `${yy}-${String(m).padStart(2, '0')}-${String(new Date(yy, m, 0).getDate()).padStart(2, '0')}`; }
    const yr = t.match(/\b(?:dans|d'ici) (\d+) (mois|ans?)\b/);
    if (yr) { const d = new Date(ctx.ref + 'T12:00:00'); d.setMonth(d.getMonth() + Number(yr[1]) * (yr[2].startsWith('an') ? 12 : 1)); deadline = d.toISOString().slice(0, 10); }
    return { type: 'goal', name: obj ? nice(original, obj) : 'Mon objectif', amount: money(amt.currency, amt.value), currency: amt.currency, deadline };
  }

  // Tontine : « j'ai versé ma part de la tontine »
  const cotisList = (ctx.cotisations ?? []).filter((c) => !c.archived);
  if (cotisList.length && !otherShare(t, cotisList) && /\b(?:verse|versee|paye|payee|cotise|donne|mis|envoye|regle|reglee)\b/.test(t) && /\b(?:ma part|ma cotisation|tontine|cotisation|association)\b/.test(t) && !/\b(?:cnss|retraite|mutuelle|syndicat|syndicale|assurance|parti)\b/.test(t) && !/\bm'(?:a|ont)\b/.test(t) && (/\b(?:j'ai|je|ma part|ma cotisation)\b/.test(t) || !/\b[\p{L}'-]{3,} (?:a|ont) (?:deja |bien )?(?:verse|paye|cotise|donne|mis|envoye|regle)\b/u.test(t))) {
    const named = cotisList.find((c) => t.includes(norm(c.name))) ?? cotisList.find((c) => norm(c.name).split(' ').some((w) => w.length > 3 && t.includes(w)));
    const c = named ?? (cotisList.length === 1 ? cotisList[0] : cotisList.find((x) => x.type === 'tontine' && /tontine/.test(t) && cotisList.filter((y) => y.type === 'tontine').length === 1));
    return { type: 'cotis', cotisationId: c?.id, name: c?.name ?? 'ta tontine', amount: amt ? money(amt.currency, amt.value) : undefined, currency: amt?.currency, date: extractPastDate(t, ctx.ref) };
  }


  // Simulation
  if (/^(?:simule|simuler|fais une simulation|et si j'achete|et si j'achetais|si j'achete|si j'achetais)/.test(t)) {
    if (!amt) return { type: 'incomplete', text: original, missing: 'le prix' };
    const obj = t.match(/\b(?:un|une|des|le|la|l')\s+([\p{L}' -]{2,40}?)\s+(?:a|de|pour|qui coute)\b/u)?.[1];
    const n = t.match(/(?:en|sur|pendant) (\d+) (?:fois|mois)/);
    return { type: 'simulate', label: obj ? nice(original, obj.trim()) : 'Achat', amount: money(amt.currency, amt.value), currency: amt.currency, installments: n ? Number(n[1]) : undefined };
  }

  const date = extractPastDate(t, ctx.ref);

  // Dettes et prêts
  const repayTo = t.match(/(?:j'ai |je )?rembourse(?:r)? (?:\d[\d.,]* ?\S* )?(?:a|au) ([\p{L}' -]+)/u) || t.match(/^rembourse/);
  const repaidBy = t.match(/^([\p{L}' -]+?) m'a rembourse/u) || t.match(/(?:remboursement|j'ai recupere) (?:de )?(?:\d[\d.,]* ?\S* )?(?:de|par|aupres de) ([\p{L}' -]+)/u);
  const lendTo = t.match(/j'ai prete (?:\d[\d.,]* ?\S* )?(?:a|au) ([\p{L}' -]+)/u);
  const borrowFrom = t.match(/(?:j'ai emprunte (?:\d[\d.,]* ?\S* )?(?:a|au|aupres de) ([\p{L}' -]+))|(?:^([\p{L}' -]+?) m'a prete)/u);
  const debtCase = (action: 'repay' | 'received' | 'lend' | 'borrow', who: string | undefined, dir?: 'dette' | 'creance'): VoiceIntent => {
    if (!amt) return { type: 'incomplete', text: original, missing: 'le montant' };
    const known = findPerson(t, ctx.debts, dir);
    const raw = (who ?? '').replace(new RegExp(`\\b${STOP}\\b.*$`), '').replace(/\b(?:mon|ma|mes)\b/g, '').trim();
    const person = known.person ?? (raw ? nice(original, raw) : '?');
    const acc = guessAccount(t, ctx.accounts);
    return { type: 'debt', action, amount: money(amt.currency, amt.value), currency: amt.currency, debtId: action === 'repay' || action === 'received' ? known.id : undefined, person, date, accountId: acc.id };
  };
  if (repaidBy) return debtCase('received', repaidBy[1], 'creance');
  if (lendTo) return debtCase('lend', lendTo[1]);
  if (borrowFrom) return debtCase('borrow', borrowFrom[1] ?? borrowFrom[2]);
  if (repayTo && !/rembourse(?:ment)? (?:de|par) (?:la )?(?:secu|mutuelle)/.test(t)) return debtCase('repay', repayTo[1], 'dette');

  // Transferts
  // « Recharge MTN 500 » = du crédit de communication ; « recharge mon MoMo / mon compte Moov » = un transfert.
  const phoneCredit = /\b(?:credit|unites?|forfait|airtime|megas?)\b/.test(t)
    || (/recharge/.test(t) && /\b(?:mtn|moov|celtiis)\b/.test(t) && !/\b(?:momo|money|compte|depuis|de mon|de ma|du compte|banque)\b/.test(t) && !/\bmon (?:mtn|moov|celtiis)\b/.test(t));
  // « Frais de retrait 300 » : une dépense (frais bancaires), pas un transfert.
  const fees = /\bfrais\b/.test(t);
  // « Envoie 5 000 de MTN vers Moov » : un transfert entre deux comptes à moi.
  const sendBetween = /\b(?:envoie|envoyer|envoye|bascule|basculer|passe|passer|mets|mettre)\b/.test(t) && /\b(?:de|du|depuis) (?:mon |ma |le |la )?\S+.* (?:vers|sur|dans) /.test(t)
    && (() => { const live = ctx.accounts.filter((a) => !a.archived); const f = t.match(/\b(?:de|du|depuis) (?:mon |ma |le |la )?((?:(?!vers|sur|dans).)+)/)?.[1]; const to = t.match(/\b(?:vers|sur|dans) (?:mon |ma |le |la )?(.+)$/)?.[1]; return !!f && !!to && !!guessAccountStrict(f, live) && !!guessAccountStrict(to, live); })();
  // « J'ai reçu un virement », « mon patron m'a viré 75 000 » : de l'argent qui arrive, pas un déplacement entre mes comptes.
  const arrives = /\bm'(?:a|ont) \w+/.test(t) || (/\brecu\b/.test(t) && !/\b(?:depuis|de) (?:mon|ma) /.test(t));
  // « J'ai mis 10 000 sur mon compte épargne » : l'argent change de compte, il n'est pas dépensé.
  const placed = /\b(?:mis|mets|met|place|verse)\b (?:de cote )?\d[\d ]*(?:mille|millions?)?(?: ?(?:francs?(?: cfa)?|fcfa|cfa|f))? (?:sur|dans|a) (.+)$/.exec(t);
  const putOn = placed && !/\b(?:tontine|cotisation|caisse|objectif)\b/.test(placed[1]) ? guessAccountStrict(placed[1], ctx.accounts) : undefined;
  if (!fees && !arrives && (sendBetween || putOn || /(?:transf[eè]re|transfert|vire|virement (?:de|du|vers)|\bretire|\bretrait(?!e)|recharge|alimente|depose)/.test(t) && !/virement de (?:mon )?salaire/.test(t) && !(phoneCredit && /recharge/.test(t)))) {
    if (!amt) return { type: 'incomplete', text: original, missing: 'le montant' };
    const live = ctx.accounts.filter((a) => !a.archived);
    const find = (seg: string | undefined) => (seg ? guessAccount(seg, live).id : undefined);
    const fromSeg = t.match(/(?:\b(?:du|de|depuis) (?:mon |le |la )?|\bd')((?!\d)(?:(?!vers|sur|au|a\b|en\b).)+)/)?.[1];
    const toSeg = t.match(/(?:vers|sur|au|a|dans) (?:mon |le |la )?(.+)$/)?.[1];
    let fromId = fromSeg && !/^\d/.test(fromSeg) ? find(fromSeg) : undefined;
    fromId ??= find(t.match(/\bdepuis (?:mon |ma |le |la )?(.+)$/)?.[1]);
    let toId = toSeg ? find(toSeg) : undefined;
    if (putOn) toId = putOn;
    if (/\bretir|\bretrait(?!e)/.test(t)) {
      // « j'ai retiré 20 000 sur mon MoMo » : l'argent sort du compte nommé (Mobile Money ou banque) vers les espèces.
      const named = (toSeg && !/espece|cash|liquide/.test(toSeg) ? find(toSeg) : undefined) ?? fromId;
      fromId = named ?? live.find((a) => a.type === 'banque')?.id ?? live.find((a) => a.type === 'mobile')?.id;
      toId = live.find((a) => a.type === 'especes')?.id;
    }
    if (/recharge/.test(t)) {
      const op = t.match(/\b(mtn|moov|celtiis|momo)\b/)?.[1];
      const namedMobile = op ? live.find((a) => a.type === 'mobile' && norm(a.name).includes(op === 'momo' ? 'mtn' : op))?.id : undefined;
      if (fromId && live.find((a) => a.id === fromId)?.type === 'mobile' && namedMobile === fromId) fromId = undefined;
      toId = namedMobile ?? (toId && live.find((a) => a.id === toId)?.type === 'mobile' ? toId : live.find((a) => a.type === 'mobile')?.id);
    }
    if (fromId === toId) toId = undefined;
    return { type: 'transfer', amount: money(amt.currency, amt.value), currency: amt.currency, fromId, toId, date, label: /\bretir|\bretrait(?!e)/.test(t) ? 'Retrait d\'espèces' : /recharge/.test(t) ? 'Rechargement mobile money' : 'Transfert' };
  }

  // Opérations : revenu ou dépense
  // « Maman m'a envoyé… », « un client m'a payé… » : de l'argent reçu, même si le verbe est « payer » ou « envoyer ».
  const givenToMe = /\bm'a (?:envoye|donne|paye|vire|verse|transfere|depose|remis|rendu|fait un depot)\b|\bon m'a (?:donne|paye|vire|envoye)\b/.test(t);
  const income = givenToMe || (/\b(?:recu|recus|recue|touche|gagne|encaisse|vendu(?:e?s?)|empoche|percu|recupere (?:(?:ma|mon|la|le) )?(?:caution|argent|avance|remboursement|paie|sous)|ventes?|recettes?|benefice)\b|salaire|rentree d'argent|\bbourse\b|\bcaf\b|\bapl\b/.test(t) && !/\b(?:paye|achete|depense)\b/.test(t));
  const expense = /\b(?:depense|depenses|paye|payee|achete|achetee|commande|regle|claque|pris|mis|envoye|cotise|donne|mange|bu|achat|facture|frais|perdu|vole|egare)\b|^(?:ajoute|ajouter|note|noter|enregistre|enregistrer)\b/.test(t);
  // Sans verbe (« zém 300 », « facture SONEB 4 000 ») : une dépense si le mot dit clairement ce que c'est.
  const bare = !income && !expense && amt ? guessCategory(t, ctx.categories, 'expense') : undefined;
  if (amt && (income || expense || bare)) {
    const kind: 'income' | 'expense' = income ? 'income' : 'expense';
    const categoryId = guessCategory(t, ctx.categories, kind);
    const acc = guessAccount(t, ctx.accounts);
    const payee = after(t, 'chez') ?? (kind === 'income' ? after(t, 'de la part de') : undefined);
    const forWhat = t.match(/\bpour (?:le |la |les |l'|un |une |des |mon |ma |mes )?((?:(?!hier|aujourd'hui|en|avec|par|chez|sur)[\p{L}'-]+ ?){1,4})/u)?.[1]?.trim();
    const catName = ctx.categories.find((c) => c.id === categoryId)?.name;
    const payeeNice = payee ? nice(original, payee) : undefined;
    const label = forWhat && !/^\d/.test(forWhat) ? nice(original, forWhat) : catName ?? (payeeNice ? `${kind === 'income' ? 'Revenu' : 'Achat'} ${payeeNice}` : kind === 'income' ? 'Revenu' : 'Dépense');
    return { type: 'tx', kind, amount: money(amt.currency, amt.value), currency: amt.currency, categoryId, accountId: acc.id, date, label, payee: payeeNice, method: acc.method ?? methodOf(t) };
  }
  if (!amt && /^(?:ajoute|ajouter|note|noter|enregistre|enregistrer|j'ai (?:depense|paye|achete|recu))/.test(t)) return { type: 'incomplete', text: original, missing: 'le montant' };

  return { type: 'question', text: original };
}

/**
 * Le téléphone propose parfois plusieurs façons d'avoir entendu la phrase. On garde la première,
 * sauf si elle n'a pas de sens (montant manquant, ou rien de reconnu) et qu'une autre en a un.
 */
export function pickHeard(cands: string[], ctx: VoiceContext): string {
  const list = cands.map((c) => c.trim()).filter(Boolean);
  if (list.length < 2) return list[0] ?? '';
  const asks = /^(?:est ce|est-ce|combien|quand|quel|quelle|puis|peux|comment|pourquoi|qu'est|c'est quoi|dis|donne|ou |où )/i;
  const score = (c: string) => {
    const i = parseVoice(c, ctx);
    if (i.type === 'tx' || i.type === 'transfer' || i.type === 'debt') return i.type === 'tx' && !i.categoryId ? 2 : 3;
    if (i.type === 'nav' || i.type === 'simulate') return 2;
    if (i.type === 'question') return asks.test(norm(c)) ? 2.5 : 0.5;
    return 0;
  };
  const first = score(list[0]);
  if (first >= 2) return list[0];
  let best = list[0], bestScore = first;
  for (const c of list.slice(1)) { const sc = score(c); if (sc > bestScore + 0.5) { best = c; bestScore = sc; } }
  return best;
}
