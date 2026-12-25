/**
 * Pito distingue trois cas, et le dit : il ne sait pas faire ça (cannot), il voit le sujet mais pas l'action, ou il n'a rien compris (unclear).
 * Règles locales. Aucune de ces réponses n'enregistre quoi que ce soit.
 */
import { plain } from './spoken';
import type { Answer } from './assistant';

/** Ce que FinPilot ne fait pas du tout : on le dit franchement, avec ce qui est possible à la place. */
const CANNOT: [RegExp, string][] = [
  [/^(?:appelle[rz]?|telephone[rz]?|passe un appel)\b(?! moi\b| toi\b| la | le )/, 'Je ne peux pas passer d\'appel. Utilise le téléphone, et moi je garde tes comptes.'],
  [/^(?:envoie|envoyer|ecris|ecrire|reponds|repondre|lis|lire)\b.*\b(?:sms|whatsapp|e ?mails?|mails?|messages? (?:a|de)|texto)\b/, 'Je ne peux pas envoyer ni lire tes messages. Je peux seulement écrire au service client de FinPilot, ou partager une dette ou une tontine.'],
  [/^(?:mets|joue|lance|chante)\b.*\b(?:musique|chanson|radio|video|film)\b|^chante\b/, 'Je ne peux pas mettre de musique ni de vidéo. Je m\'occupe seulement de ton argent.'],
  [/\b(?:reveille moi|reveil|minuteur|chronometre|alarme)\b/, 'Je ne peux pas mettre de réveil. Je peux te rappeler un paiement : dis « rappelle-moi de payer la SBEE le 5 ».'],
  [/^(?:ouvre|lance|va sur|cherche sur)\b.*\b(?:whatsapp|facebook|youtube|tiktok|instagram|internet|google|camera|appareil photo)\b/, 'Je ne peux pas ouvrir une autre application. Je reste dans FinPilot.'],
  [/^(?:allume|eteins|eteindre)\b/, 'Je ne peux pas commander ton téléphone ni tes appareils. Je m\'occupe seulement de ton argent.'],
  [/^(?:commande|reserve|livre)[rz]?\b(?!.*\b(?:client|note)\b)/, 'Je ne peux pas commander ni réserver. Je peux noter la dépense, ou l\'ajouter à tes envies.'],
  [/\b(?:change|mets|parle|passe|traduis)\b.*\b(?:langue|anglais|fon|yoruba|dendi|goun|adja|bariba)\b/, 'Pour l\'instant, je parle et je comprends seulement le français.'],
  [/\btaille (?:du |de )?(?:texte|police|ecriture)|\b(?:agrandis|grossis)\b/, 'Je ne peux pas changer la taille du texte. Elle se règle dans l\'affichage de ton téléphone.'],
  [/^(?:envoie|envoyer) (?:un |une |le |la |les )?(?:rappel|relance)s?\b|^relance[rz]? (?!le |la |l'|mon |ma |un )\p{L}+/u, 'Je ne peux pas envoyer de rappel à une autre personne à ta place. Dis « partage la dette » avec son nom : elle verra le suivi et l\'échéance dans FinPilot.'],
];
export function cannot(said: string): string | null {
  const t = plain(said).replace(/^(?:(?:pito|s'il te plait|stp|svp|est ce que|tu peux|peux tu|pourrais tu|je veux que tu|je voudrais que tu)(?=\s) ?)+/, '');
  return CANNOT.find(([re]) => re.test(t))?.[1] ?? null;
}

const TOPICS: [RegExp, string, string[]][] = [
  [/\b(?:tontines?|cotisations?|membres?|caisse|association)\b/, 'ta tontine', ['Awa a versé sa part', 'Ajoute un membre à la tontine', 'Qui n\'a pas encore payé la tontine ?', 'Change le montant de la tontine à 5 000']],
  [/\b(?:dettes?|creances?|prets?|emprunts?)\b/, 'tes dettes', ['Crée-moi une dette', 'J\'ai remboursé 2 000 à Koffi', 'Repousse la dette de Koffi au 30 janvier', 'Qui me doit de l\'argent ?']],
  [/\b(?:ventes?|clients?|vendu|vends|marchandises?|boutique|commerce|stock)\b/, 'ton commerce', ['Passe en mode commerce', 'Note une vente de 12 000', 'Ouvre les crédits clients']],
  [/\bbudgets?\b/, 'tes budgets', ['Crée un budget de 20 000 pour le transport', 'Augmente le budget transport à 30 000', 'Supprime le budget transport']],
  [/\b(?:objectifs?|epargne[rz]?|economi\w+|de cote)\b/, 'ton épargne', ['Crée un objectif moto de 300 000 pour juin', 'Mets 5 000 de côté pour la moto', 'Où en est mon épargne ?']],
  [/\b(?:factures?|loyer|abonnements?|echeances?|salaire|paiements?|rappels?)\b/, 'tes paiements prévus', ['Rappelle-moi de payer la SBEE le 5', 'J\'ai payé le loyer', 'Le loyer passe à 40 000', 'Suspends la facture internet']],
  [/\bprojets?\b/, 'tes projets', ['Crée un projet maison', 'Le projet boutique est terminé', 'Augmente le budget du projet boutique à 500 000']],
  [/\b(?:famille|maison|enfants?)\b/, 'le budget de la maison', ['Ajoute une dépense de 5 000 pour la maison', 'Le budget de la maison passe à 100 000', 'Mets un plafond de 2 000 par jour pour Junior']],
  [/\b(?:categories?)\b/, 'tes catégories', ['Crée une catégorie coiffure', 'Renomme la catégorie loisirs en sorties']],
  [/\b(?:comptes?|soldes?|momo|moov|celtiis|especes|banque|transferts?|virements?)\b/, 'tes comptes', ['Transfère 5 000 de MoMo vers espèces', 'Il y a 15 000 sur MoMo', 'Crée un compte', 'Combien j\'ai sur MoMo ?']],
  [/\b(?:operations?|depenses?|revenus?|achats?|transactions?)\b/, 'tes opérations', ['Zém 500', 'La dernière dépense c\'était 700', 'Supprime la dernière dépense', 'Exporte mes dépenses du mois en PDF']],
];
/** Phrase non comprise. acting : elle demande d'agir (« modifie… », « ajoute… »). */
export function unclear(said: string, acting = false): Answer {
  const t = plain(said);
  const heard = said.replace(/\s+/g, ' ').trim().slice(0, 120);
  const hit = TOPICS.find(([re]) => re.test(t));
  if (hit) return { unknown: true, level: 'info', text: [`J'ai entendu « ${heard} ». Je vois que tu parles de ${hit[1].replace(/^(?:le|la) /, (x) => x)}, mais je n'ai pas compris ce que tu veux.`, `${acting ? 'Je n\'ai rien changé. ' : ''}Tu peux dire par exemple :`], suggestions: hit[2] };
  return { unknown: true, level: 'info', text: [`Je n'ai pas compris « ${heard} ».`, `${acting ? 'Je n\'ai rien changé. ' : ''}Redis-le autrement, ou essaie par exemple :`], suggestions: ['Zém 500', 'Crée-moi une dette', 'Je peux dépenser combien par jour ?', 'Que sais-tu faire ?'] };
}
