/** Les modes d'écoute de Pito : chacun a son écran et sa façon de comprendre ce qui se dit. */
import { norm } from './voice';

export type ModeId = 'commerce' | 'credit' | 'reunion' | 'trajet';
export const MODES: { id: ModeId; to: string; label: string; name: string }[] = [
  { id: 'commerce', to: '/commerce', label: 'Commerce', name: 'le mode Commerce' },
  { id: 'credit', to: '/credit-client', label: 'Crédit', name: 'le mode Crédit client' },
  { id: 'reunion', to: '/reunion', label: 'Tontine', name: 'le mode Réunion de tontine' },
  { id: 'trajet', to: '/trajet', label: 'Trajet', name: 'le mode Trajet' },
];
const ORDER = "(?:(?:passe[rz]?|mets?|active[rz]?|lance[rz]?|ouvre|demarre|change)(?: toi| moi)? (?:de mode |en |le |la |au |sur (?:le |la |l')?)?)?";
const NAMES: [RegExp, ModeId][] = [
  [new RegExp(`^${ORDER}(?:mode|option) (?:commerce|vente|marche)\\b`), 'commerce'],
  [new RegExp(`^${ORDER}(?:(?:mode|option) (?:credits?|clients?)\\b|credits? clients?$)`), 'credit'],
  [new RegExp(`^${ORDER}(?:(?:mode|option) (?:reunion|tontine)\\b|(?:reunion|appel) (?:de |de la )?tontine$|reunion$)`), 'reunion'],
  [new RegExp(`^${ORDER}(?:mode|option) (?:trajets?|courses?|taxi|zem(?:idjan)?|transport|route)\\b`), 'trajet'],
];
/** « passe en mode trajet » → le mode demandé. */
export function modeWanted(said: string): (typeof MODES)[number] | null {
  const t = norm(said).replace(/[.,!?;:-]/g, ' ').replace(/\s+/g, ' ').trim();
  const hit = NAMES.find(([re]) => re.test(t));
  return hit ? MODES.find((m) => m.id === hit[1])! : null;
}

export type ModeCall = 'yes' | 'cancel' | 'pause';
/** Consignes communes à tous les modes, dites juste après « Pito ». */
export function readControl(after: string): ModeCall | null {
  const t = norm(after).replace(/[.,!?;:]/g, ' ').replace(/\s+/g, ' ').trim();
  if (/^(?:annule[rz]?|efface[rz]?|supprime[rz]?|laisse tomber|oublie|non)\b/.test(t)) return 'cancel';
  if (/^(?:pause|arrete(?: toi| d'ecouter)?|stop|ecoute plus|n'ecoute plus|mode normal)$/.test(t)) return 'pause';
  if (/^(?:oui|ok|d'accord|c'est (?:bon|ca|juste)|confirme|valide|enregistre|note)$/.test(t)) return 'yes';
  return null;
}
