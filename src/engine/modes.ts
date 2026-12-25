/** Les modes d'écoute de Pito : chacun a son écran et sa façon de comprendre ce qui se dit. */
import { norm } from './voice';

export type ModeId = 'commerce' | 'credit' | 'artisan' | 'trajet' | 'marche' | 'reunion' | 'evenement' | 'soir';
export interface Mode { id: ModeId; to: string; label: string; name: string; text: string; group: 'Gagner de l\'argent' | 'Tous les jours' }
export const MODES: Mode[] = [
  { id: 'commerce', to: '/commerce', label: 'Commerce', name: 'le mode Commerce', text: 'Note tes ventes et compare avec ta caisse le soir', group: 'Gagner de l\'argent' },
  { id: 'credit', to: '/credit-client', label: 'Crédit client', name: 'le mode Crédit client', text: 'Garde la liste de qui te doit quoi', group: 'Gagner de l\'argent' },
  { id: 'artisan', to: '/artisan', label: 'Artisan', name: 'le mode Artisan', text: 'Commandes, avances, reste à payer et livraisons', group: 'Gagner de l\'argent' },
  { id: 'trajet', to: '/trajet', label: 'Trajet', name: 'le mode Trajet', text: 'Zém ou taxi : courses, essence et vrai bénéfice', group: 'Gagner de l\'argent' },
  { id: 'marche', to: '/marche', label: 'Marché', name: 'le mode Marché', text: 'T\'avertit avant que tu dépasses ton budget', group: 'Tous les jours' },
  { id: 'reunion', to: '/reunion', label: 'Réunion de tontine', name: 'le mode Réunion de tontine', text: 'Fait l\'appel et note qui a payé', group: 'Tous les jours' },
  { id: 'evenement', to: '/evenement', label: 'Événement', name: 'le mode Événement', text: 'Mariage, baptême, funérailles : dons et dépenses', group: 'Tous les jours' },
  { id: 'soir', to: '/bilan-du-soir', label: 'Bilan du soir', name: 'le Bilan du soir', text: 'Quelques questions et ta journée est notée', group: 'Tous les jours' },
];
const ORDER = "(?:(?:passe[rz]?|mets?|active[rz]?|lance[rz]?|ouvre|demarre|change|faisons|fais|on fait)(?: toi| moi)? (?:de mode |en |le |la |au |sur (?:le |la |l')?)?)?";
const NAMES: [string, ModeId][] = [
  ['(?:mode|option) (?:commerce|vente|boutique)\\b', 'commerce'],
  ['(?:(?:mode|option) (?:credits?|clients?)\\b|credits? clients?$)', 'credit'],
  ['(?:(?:mode|option) (?:reunion|tontine)\\b|(?:reunion|appel) (?:de |de la )?tontine$|reunion$)', 'reunion'],
  ['(?:mode|option) (?:trajets?|courses?|taxi|zem(?:idjan)?|transport|route)\\b', 'trajet'],
  ['(?:mode|option) (?:artisan|atelier|couture|coiffure|mecanique|commandes?)\\b', 'artisan'],
  ['(?:mode|option) (?:marche|achats?)\\b', 'marche'],
  ['(?:mode|option) (?:evenement|mariage|bapteme|funerailles|deuil|fete|ceremonie)\\b', 'evenement'],
  ['(?:(?:mode|option) (?:bilan|soir)\\b|bilan du soir$|bilan de (?:la|ma) journee$)', 'soir'],
];
const RE = NAMES.map(([s, id]) => [new RegExp(`^${ORDER}${s}`), id] as const);
const clean = (s: string) => norm(s).replace(/[.,!?;:-]/g, ' ').replace(/\s+/g, ' ').trim();
/** « passe en mode trajet » → le mode demandé. */
export function modeWanted(said: string): Mode | null {
  const t = clean(said);
  const hit = RE.find(([re]) => re.test(t));
  return hit ? MODES.find((m) => m.id === hit[1])! : null;
}
/** « passe en mode sortie » : ouvre la page Sortie. Rien ne démarre et aucune alerte ne part à la voix. */
const OUTING = new RegExp(`^${ORDER}(?:mode|option) (?:sorties?|securite|urgence)\\b`);
export const outingWanted = (said: string) => OUTING.test(clean(said));
/** « mode discret » → true, « arrête le mode discret » → false. */
export function discreetWanted(said: string): boolean | null {
  const t = clean(said);
  if (/^(?:arrete|enleve|quitte|desactive|coupe|sors du|fin du|plus de|retire)[rz]? (?:toi )?(?:du |le )?(?:mode )?discret(?:ion)?$/.test(t)) return false;
  return new RegExp(`^${ORDER}(?:mode |option )?(?:discret|discretion)$|^(?:sois|reste) discret$|^ne dis (?:pas|plus|jamais) (?:mes|les) montants\\b`).test(t) ? true : null;
}

export type ModeCall = 'yes' | 'cancel' | 'pause';
/** Consignes communes à tous les modes, dites juste après « Pito ». */
export function readControl(after: string): ModeCall | null {
  const t = clean(after);
  if (/^(?:annule[rz]?|efface[rz]?|supprime[rz]?|laisse tomber|oublie|non)\b/.test(t)) return 'cancel';
  if (/^(?:pause|arrete(?: toi| d'ecouter)?|stop|ecoute plus|n'ecoute plus|mode normal)$/.test(t)) return 'pause';
  if (/^(?:oui|ok|d'accord|c'est (?:bon|ca|juste)|confirme|valide|enregistre|note)$/.test(t)) return 'yes';
  return null;
}

/**
 * Phrase de fin : « c'est fini pour cette tâche », « ok, c'est tout bon », « Pito, c'est fini ».
 * - sure : la fin est nommée (tâche, fiche, journée…), comprise même sans dire « Pito » ;
 * - good : « c'est tout bon », comprise sans « Pito » sauf là où des clients parlent ;
 * - short : « c'est fini », seulement après « Pito ».
 */
export type End = 'sure' | 'good' | 'short';
const WHAT = "(?:tache|fiche|liste|reunion|appel|marche|courses?|trajets?|journee|bilan|evenement|ceremonie|carnet|enregistrement|note|mode|travail|vente|ventes)s?";
const START = "(?:(?:ok|okay|bon|bien|voila|oui|allez|alors|merci|d'accord|super|parfait) )*";
const TAIL = "(?: (?:merci|pour (?:aujourd'hui|ce soir|le moment|l'instant)|hein|la|maintenant|pito|a demain|ok|tu peux (?:arreter|enregistrer|fermer)))*";
const DONE = "(?:c'est|c'etait|on a|on en a|j'ai|j'en ai|nous avons|tout est|est ce que c'est)(?: bien| deja| tout)? ?(?:fini|termine|boucle|bon|tout|clos)";
const SURE = [
  new RegExp(`^${START}${DONE} (?:pour|avec|de noter|d'enregistrer)? ?(?:(?:cette|ce|cet|la|le|les|l'|ma|mon|mes|toute la) ?)?${WHAT}(?:-?la)?${TAIL}$`),
  new RegExp(`^${START}${DONE} pour (?:aujourd'hui|ce soir|cette fois|la journee)${TAIL}$`),
  new RegExp(`^${START}(?:fin de|termine[rz]?|cloture[rz]?|ferme[rz]?|boucle[rz]?|enregistre[rz]?|sauvegarde[rz]?|arrete[rz]?|on (?:termine|arrete|ferme)) (?:(?:cette|ce|cet|la|le|les|l'|ma|mon|mes|toute la) ?)?${WHAT}(?: la)?${TAIL}$`),
  new RegExp(`^${START}(?:tu peux|on peut) (?:fermer|terminer|enregistrer|cloturer|arreter)(?: (?:la|cette|ma) ${WHAT})?${TAIL}$`),
];
const GOOD = new RegExp(`^${START}(?:c'est tout bon|tout est bon|c'est bon c'est (?:fini|tout|termine)|c'est tout c'est (?:bon|fini))${TAIL}$`);
const SHORT = new RegExp(`^${START}(?:${DONE.replace('|bon|', '|')}|fini|termine|terminer|la fin|fin|c'est la fin|j'arrete|on arrete)${TAIL}$`);
export function endWanted(said: string): End | null {
  const t = clean(said);
  if (!t || t.length > 70 || t.endsWith("c'est bon marche")) return null;
  return SURE.some((re) => re.test(t)) ? 'sure' : GOOD.test(t) ? 'good' : SHORT.test(t) ? 'short' : null;
}

const GO = /^(?:ouvre|montre(?: moi)?|affiche|va|vas|aller|retourne|reviens|ramene(?: moi)?|emmene(?: moi)?|on (?:va|retourne)) (?:a |au |aux |sur |dans |vers |la |le |les |l'|mes |mon |ma )/;
const ASK = /^(?:combien|quel(?:le|s|les)?|quand|pourquoi|comment|est ce que|qu'est ce|c'est quoi|dis moi|puis je|verrouille|deconnecte|ajoute (?:une? )?(?:depense|revenu|compte|budget|dette|objectif)|cree|transfere)\b/;
/** Ce qui se dit à Pito et pas au mode en cours : changer de page à tout moment, poser une question quand on est ailleurs. */
export function forPito(said: string, away: boolean): boolean {
  const t = clean(said);
  return GO.test(t) || (away && ASK.test(t));
}
