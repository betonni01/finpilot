/**
 * Ce que l'assistant ne sait pas, et le dit. Il ne connaît que ce qui est noté dans FinPilot, sur ce téléphone :
 * pas Internet, pas le vrai solde MoMo ou bancaire, pas l'avenir, pas l'argent des autres.
 */
import { diffDays, fmtDate, type DStr } from './date';
import { norm } from './voice';
import type { Ledger } from './ledger';
import type { Answer } from './assistant';

const clean = (s: string) => norm(s).replace(/[?!.,-]/g, ' ').replace(/\s+/g, ' ').trim();

const OUT: { re: RegExp; text: string[]; suggestions?: string[]; unlessMoney?: boolean }[] = [
  {
    // une demande d'agir (« envoie 5 000 à Koffi », « peux-tu payer ma facture »), pas une opération déjà faite
    re: /^(?:(?:est ce que )?(?:tu peux|peux tu|pourrais tu|tu pourrais|stp|svp) )?(?:envoie|envoyer|transfere|transferer|vire|virer|paye|payer|depose|deposer|retire|retirer|rembourse|rembourser|recharge|recharger|fais (?:un |le |moi un )?(?:virement|transfert|depot|paiement|retrait))\b/,
    text: ["Je ne peux pas déplacer d'argent : je ne suis relié ni à ton MoMo, ni à ta banque. Je note et je calcule, c'est tout.", 'Fais l\'opération dans ton application MoMo ou à ta banque, puis note-la ici avec le bouton + : je la compterai.'],
    suggestions: ['Je peux dépenser combien par jour ?', "Combien j'ai sur MoMo ?", 'Quelles sont mes prochaines factures ?'],
  },
  {
    re: /\b(?:la bourse|brvm|acheter des actions|crypto|bitcoin|forex|trading|placement|placer mon argent|ou investir|loterie|lotto|pmu|paris? sportifs?|parier|betting|1xbet|faire fructifier|doubler mon argent)\b/,
    text: ['Je ne donne pas de conseil de placement ni de pari : je ne connais pas les marchés, et je ne veux pas te faire perdre de l\'argent.', 'Je peux en revanche te dire combien tu peux mettre de côté sans te mettre en difficulté.'],
    suggestions: ['Combien dois-je mettre de côté chaque mois pour avoir 300 000 F en juin ?', 'Où en est mon épargne ?', 'Où je peux couper pour économiser ?'],
  },
  {
    re: /\b(?:meteo|temps qu'il fait|pleuvoir|pluie|blague|histoire drole|actualite|actu|infos? du jour|match|foot|football|politique|election|president|recette de cuisine|chanson|traduis|traduire|qui a gagne)\b/,
    unlessMoney: true,
    text: ['Ça, je ne sais pas : je ne vais pas sur Internet. Je ne connais que tes chiffres notés dans FinPilot.'],
  },
  {
    re: /\b(?:prix|cours|taux) (?:du|de la|des|de l')? ?(?:riz|essence|carburant|ciment|dollar|euro|naira|or|marche)\b.*\b(?:demain|bientot|semaine prochaine|mois prochain|va (?:monter|baisser|augmenter))\b/,
    text: ['Je ne peux pas prévoir les prix ni les taux de change : je ne suis pas relié aux marchés.', 'Je prévois seulement ton solde, à partir de tes revenus et paiements prévus.'],
    suggestions: ['Est-ce que je vais finir le mois ?', 'Combien me restera-t-il à la fin du mois ?'],
  },
  {
    re: /\b(?:la banque|ecobank|bank|banque) (?:va|peut|voudra)\b.*\b(?:preter|accorder|donner)\b|\b(?:pret|credit) (?:accorde|accepte)\b|\bmon dossier de credit\b/,
    text: ['Je ne peux pas savoir si une banque ou un organisme t\'accordera un prêt : je n\'ai pas accès à leurs règles.', 'Je peux simuler ce que coûterait une mensualité sur ton budget.'],
    suggestions: ['Est-ce que je peux acheter un téléphone à 90 000 F ?', 'Je peux dépenser combien par jour ?'],
  },
  {
    re: /\b(?:combien (?:gagne|a|possede)|le solde de|l'argent de|les comptes de|ce que depense) (?:mon |ma |mes |son |sa )?(?:mari|femme|epouse|voisin|collegue|patron|ami|amie|frere|soeur|pere|mere|papa|maman)\b/,
    text: ['Je ne connais que ton argent à toi, celui que tu notes ici. Je ne vois pas les comptes des autres.', 'Avec la formule Famille, chacun garde ses comptes ; seul le budget commun est partagé.'],
  },
  {
    re: /\b(?:impots? (?:que je dois|a payer|sur le revenu)|declaration (?:d'impots|fiscale)|loi|juridique|avocat|tribunal|contrat de travail)\b/,
    text: ['Je ne peux pas te conseiller sur les impôts ou le droit : je n\'en connais pas les règles et je pourrais me tromper.', 'Je peux te dire ce que tu as déjà noté en « Impôts et taxes ».'],
  },
  {
    re: /\b(?:maladie|malade|symptomes?|medicament (?:pour|contre)|docteur dit)\b/,
    unlessMoney: true,
    text: ['Je ne peux pas t\'aider pour la santé. Va voir un agent de santé. Je peux seulement te dire combien tu as dépensé en santé.'],
  },
];

/** Une question hors de ce que l'assistant sait faire : il le dit franchement. */
export function outOfScope(question: string): Answer | null {
  const q = clean(question);
  const money = /\b(?:combien|depens|paye|achete|coute|budget)\b/.test(q);
  for (const o of OUT) if (o.re.test(q) && !(o.unlessMoney && money)) return { text: o.text, level: 'info', suggestions: o.suggestions ?? ['Je peux dépenser combien par jour ?', "Combien j'ai dépensé ce mois ?", 'Que sais-tu faire ?'] };
  return null;
}

/** « Que sais-tu faire ? », « quelles sont tes limites ? » */
export function capabilities(question: string): Answer | null {
  const q = clean(question);
  if (!/(?:tes|vos) limites|ce que tu (?:ne )?(?:sais|peux) (?:pas )?faire|que sais tu faire|que peux tu faire|tu sais (?:tout|faire quoi)|qu'est ce que tu sais|tu peux m'aider (?:a|pour) quoi|a quoi tu sers|tu es (?:qui|quoi)|qui es tu|tu es une ia|t'es une ia/.test(q)) return null;
  return {
    text: [
      'Je suis l\'assistant de FinPilot. Je réponds avec **tes chiffres notés ici**, et tout se calcule sur ton téléphone : rien ne part sur Internet.',
      'Je sais : tes soldes, tes dépenses par catégorie et par période, la comparaison avec avant, combien tu peux dépenser par jour, tes dettes, ta tontine, ton épargne, si un achat est raisonnable, et où tu peux économiser.',
      'Je fais aussi les actions, du début à la fin : dis « crée-moi une dette », « ajoute une dépense », « crée une tontine » ou « déconnecte-moi ». Je demande ce qui manque, je récapitule, et j\'enregistre seulement quand tu dis oui.',
      'Je ne sais pas : ce que tu n\'as pas noté, ton vrai solde MoMo ou bancaire (je ne suis relié à aucun des deux), l\'avenir des prix, les placements, ni rien qui se trouve sur Internet. Je ne peux pas envoyer d\'argent.',
      'Mes prévisions sont des estimations faites à partir de tes habitudes et de tes paiements prévus. Plus tu notes, plus je suis juste.',
    ],
    level: 'info',
    suggestions: ['Je peux dépenser combien par jour ?', 'Est-ce que je dépense plus que le mois dernier ?', 'Où je peux couper pour économiser ?'],
  };
}

/** Date de la dernière opération notée, sur un compte ou partout. */
export function lastNoted(L: Ledger, accountId?: string): DStr | null {
  let last: DStr | null = null;
  for (const t of L.s.txs) {
    if (accountId && t.accountId !== accountId && t.toAccountId !== accountId) continue;
    if (t.date <= L.ref && (!last || t.date > last)) last = t.date;
  }
  return last;
}

/** Avertissement quand les dernières opérations notées sont anciennes : les dépenses récentes ne sont pas comptées. */
export function staleNote(L: Ledger, accountId?: string, days = 7): string | null {
  const last = lastNoted(L, accountId);
  if (!last) return accountId ? null : 'Aucune opération notée pour l\'instant : je ne calcule qu\'avec les soldes de départ et les paiements prévus.';
  const gap = diffDays(L.ref, last);
  if (gap < days) return null;
  return accountId
    ? `⚠️ Dernière opération notée sur ce compte le ${fmtDate(last, 'long')} (il y a ${gap} jours). Si ton vrai solde est différent, mets-le à jour.`
    : `⚠️ Ta dernière opération notée date du ${fmtDate(last, 'long')} (il y a ${gap} jours) : ce que tu as dépensé depuis n'est pas compté.`;
}

/** Les opérations notées commencent après le début de la période demandée. */
export function historyNote(L: Ledger, from: DStr): string | null {
  let first: DStr | null = null;
  for (const t of L.s.txs) if (!first || t.date < first) first = t.date;
  if (!first || first <= from) return null;
  return `Tes opérations notées commencent le ${fmtDate(first, 'long')} : avant, je n'ai rien.`;
}
