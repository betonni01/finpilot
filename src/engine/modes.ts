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
