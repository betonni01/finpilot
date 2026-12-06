/**
 * Les bonnes manières de Pito : salutations, remerciements, excuses, vœux, compliments, humeur…
 * Formules courantes en français du Bénin (« on dit quoi », « ça va un peu », « on rend grâce », « bonne arrivée »).
 * Tout est local, sans Internet. Une formule de politesse suivie d'une vraie question laisse passer la question :
 * « Bonsoir Pito, combien j'ai dépensé ce mois ? » → « Bonsoir ! » puis la réponse chiffrée.
 */
import { norm } from './voice';
import type { Answer } from './assistant';

export interface CourtesyOpts { name?: string; hour?: number; month?: number; day?: number }
export interface Courtesy {
  /** réponse complète quand le message n'est que de la politesse */
  answer?: Answer;
  /** la vraie demande, sans les formules autour (vide si rien) */
  rest: string;
  /** petite phrase à mettre avant la réponse à la vraie demande */
  lead?: string;
}

const clean = (s: string) => norm(s).replace(/œ/g, 'oe').replace(/æ/g, 'ae').replace(/[?!.,;:…]/g, ' ').replace(/-/g, ' ').replace(/\s+/g, ' ').trim();

// Le nom de l'assistant et ses déformations par la reconnaissance vocale, et les petits mots affectueux.
const NAME = String.raw`(?:pito|pitot|pitaud|piteau|pitou|bito|pitto|petto)`;
const VOCATIVE = String.raw`(?:${NAME}|mon (?:ami|amie|frere|cher|grand|gars|pote|petit)|ma (?:soeur|chere|grande)|chef|boss|patron|tonton|tata|vieux|l'ami|mon assistant|assistant)`;
const PLEASE_SOFT = String.raw`(?:s'il te plait|s'il vous plait|sil te plait|stp|svp|s'il te plais)`;
const PLEASE = String.raw`(?:${PLEASE_SOFT}|je t'en prie|je vous en prie|pardon)`;

// Formules qu'on enlève au début ou à la fin d'une vraie demande. [catégorie, motif]
type Kind = 'hello' | 'howareyou' | 'thanks' | 'please' | 'name' | 'sorry' | 'ok' | 'bye';
const EDGE: [Kind, string][] = [
  ['hello', String.raw`(?:bonjour|bonsoir|bon matin|bon apres midi|salut|coucou|hello|bjr|bsr|slt|cc|yo|hey|he|eh|bonne arrivee|bon retour|bonne matinee|bienvenue|wesh|salam|salamalekoum|salam aleykoum|assalamou alaykoum)`],
  ['howareyou', String.raw`(?:(?:ca|sa) va (?:toi|chez toi|la famille|et toi)|(?:ca|sa) va bien (?:toi|et toi)|comment (?:tu vas|vas tu|ca va|allez vous|ca se passe)|tu vas bien|on dit quoi|ca dit quoi|quoi de neuf|la forme|t'es en forme|tu es en forme|comment tu te portes|la famille va bien|et la famille|et le boulot|et le travail|tu as bien dormi|bien dormi|la sante)`],
  ['thanks', String.raw`(?:merci(?: (?:beaucoup|bien|infiniment|encore|pour tout|du fond du coeur|chef|a toi|pour ton aide|pour l'info|pour la reponse|mille fois|vraiment|hein|oh|o))*|mille mercis|grand merci|un grand merci|je te remercie(?: beaucoup| infiniment)?|je vous remercie|mrc|merci bcp|mci|merci chef|merci du fond du coeur|merci pour tout|mes remerciements|je suis reconnaissant|je suis reconnaissante|thanks|thank you|tu m'as (?:beaucoup |bien )?aide|ca m'aide beaucoup|ca m'a aide|tu es un sauveur|tu es mon sauveur|que dieu te garde|dieu te garde|que dieu te le rende|dieu te le rendra|tu es gentil|tu es gentille|t'es gentil|c'est gentil|c'est tres gentil|que dieu te benisse|dieu te benisse|dieu vous benisse)`],
  ['please', PLEASE],
  ['name', VOCATIVE],
  ['sorry', String.raw`(?:excuse moi|excusez moi|desole|desolee|pardon pardon)`],
  ['ok', String.raw`(?:ok|okay|d'accord|dac|daccord|entendu|compris|j'ai compris|bien recu|ah ok|ok ok|ah d'accord)`],
  ['bye', String.raw`(?:au revoir|a plus(?: tard)?|a toute|a bientot|a demain|a tout a l'heure|bonne nuit|bye(?: bye)?|ciao|tchao|on se voit|on se revoit|bonne journee|bonne soiree|bon apres midi|bon week end|bon weekend|bon dimanche|bonne fin de journee|bonne semaine|bon courage|a la prochaine|on est ensemble|bonne continuation|bon vent|on se dit a demain|on se parle plus tard|on se reparle|je file|je me sauve|bonne chance|bon lundi|bon mardi|bon mercredi|bon jeudi|bon vendredi|bon samedi|bonne fin de semaine|bon debut de semaine|bonne soiree a toi|bonne journee a toi)`],
];
const EDGE_RE = EDGE.map(([k, p]) => [k, new RegExp(`^(?:${p})\\b\\s*`), new RegExp(`\\s*\\b(?:${p})$`)] as const);

// Messages entiers (après avoir enlevé le nom et « s'il te plaît »).
type Whole = 'happyback' | 'help' | 'condolences' | 'sick' | 'glad' | 'hungry' | 'weather' | 'joke' | 'proverb' | 'encourage' | 'age' | 'home' | 'married' | 'pitoeat' | 'language' | 'angry' | 'rest' | 'back' | 'longtime' | 'scared' | 'bored' | 'thanksback' | 'sing' | 'feast2' | 'askhow' | 'fine' | 'identity' | 'creator' | 'human' | 'compliment' | 'insult' | 'happy' | 'sad' | 'broke' | 'tired' | 'laugh' | 'wait' | 'here' | 'love' | 'meal' | 'christmas' | 'newyear' | 'feast' | 'birthday' | 'congrats' | 'amen' | 'sorry' | 'night' | 'leave';
const WHOLE: [Whole, RegExp][] = [
  ['help', /^(?:aide moi|aidez moi|tu peux m'aider|peux tu m'aider|j'ai besoin d'aide|j'ai besoin de toi|au secours|help|je suis perdu|je suis perdue|je ne comprends pas|je comprends pas|je ne sais pas quoi faire|je sais pas quoi faire|comment ca marche|ca marche comment|comment on fait|je fais comment|par ou commencer|je commence par quoi)$/],
  ['condolences', /^(?:j'ai (?:un|eu un) deces|il y a (?:eu )?un deces|on a (?:eu )?un deces|on a perdu (?:quelqu'un|un proche)|j'ai perdu (?:mon|ma|un|une) (?:pere|mere|papa|maman|frere|soeur|enfant|fils|fille|oncle|tante|grand pere|grand mere|mari|femme|epouse|cousin|cousine|ami|amie|proche|parent)|(?:mon|ma) (?:pere|mere|papa|maman|frere|soeur|oncle|tante|grand pere|grand mere|mari|femme|cousin|cousine|ami|amie) (?:est )?(?:decede|decedee|mort|morte|parti|partie)|on enterre (?:mon|ma|notre) \S+|je suis en deuil|nous sommes en deuil|on est en deuil)$/],
  ['sick', /^(?:je suis malade|je suis souffrant|je suis souffrante|j'ai le palu|j'ai le paludisme|j'ai la fievre|j'ai mal a la tete|j'ai mal au ventre|je ne me sens pas bien|(?:mon|ma) (?:enfant|fils|fille|bebe|mari|femme|pere|mere|papa|maman) (?:est )?malade|je suis a l'hopital|je vais a l'hopital)$/],
  ['glad', /^(?:je suis (?:tres |trop |vraiment )?(?:content|contente|heureux|heureuse|joyeux|joyeuse|ravi|ravie|fier|fiere)|c'est une bonne journee|quelle belle journee|je suis de bonne humeur|tout est bon aujourd'hui|aujourd'hui c'est jour de paie|c'est jour de paie|c'est la paie|le salaire est tombe|le salaire est arrive)$/],
  ['hungry', /^(?:j'ai faim|j'ai tres faim|j'ai soif|je n'ai pas encore mange|j'ai pas mange)$/],
  ['weather', /^(?:il fait (?:chaud|froid|beau|tres chaud|trop chaud)|il pleut|il va pleuvoir|quel temps (?:il fait|fait il)|la pluie|c'est la saison des pluies|il fait quel temps|il y a du vent|il fait quel temps demain)$/],
  ['joke', /^(?:(?:raconte|dis|fais)(?: moi)? une (?:blague|histoire drole)|une blague|une autre blague|encore une blague|fais moi rire|tu connais une blague|blague)$/],
  ['proverb', /^(?:(?:dis|donne|raconte)(?: moi)? un proverbe|un proverbe|un autre proverbe|une citation|(?:dis|donne)(?: moi)? une citation|une sagesse|dis moi une sagesse)$/],
  ['encourage', /^(?:(?:encourage|motive)(?: moi)?|donne moi du courage|dis moi quelque chose de gentil|dis moi un mot gentil|remonte moi le moral|j'ai besoin de motivation|je n'y arrive pas|je n'arrive pas a economiser|j'arrive pas a economiser|je n'arrive jamais a economiser)$/],
  ['age', /^(?:tu as quel age|quel age as tu|quel age tu as|t'as quel age|tu es ne quand|c'est quand ton anniversaire|ton anniversaire c'est quand)$/],
  ['home', /^(?:tu (?:habites|vis|es) ou|ou (?:est ce que )?tu (?:habites|vis)|tu es d'ou|ou tu es|tu es ou|tu es a cotonou|tu connais cotonou|tu connais le benin|tu connais porto novo|tu connais parakou)$/],
  ['married', /^(?:tu es (?:marie|mariee|celibataire)|tu as (?:une copine|un copain|une femme|un mari|des enfants)|tu veux te marier|tu veux m'epouser|tu m'aimes|tu es amoureux|tu es amoureuse)$/],
  ['pitoeat', /^(?:tu manges quoi|tu as mange|tu as deja mange|tu bois quoi|tu dors quand|tu ne dors jamais|tu te reposes quand|tu ne te fatigues pas|tu es fatigue)$/],
  ['language', /^(?:tu parles (?:fon|goun|yoruba|yoruba|mina|dendi|bariba|ditammari|adja|anglais|english|haoussa|peul)|tu comprends (?:le )?(?:fon|goun|yoruba|mina|dendi|bariba|anglais)|parle (?:fon|anglais|en fon|en anglais)|tu parles quelle langue|tu parles quelles langues)$/],
  ['angry', /^(?:tu es fache|tu es fachee|tu m'en veux|tu es en colere|tu boudes|ne te fache pas|fache pas)$/],
  ['rest', /^(?:repose toi|va te reposer|va dormir|dors|tu peux dormir|tu peux te reposer|merci tu peux te reposer)$/],
  ['back', /^(?:je reviens|je reviens tout de suite|je reviens vite|je reviens apres|reste la|ne bouge pas|je suis la|je suis revenu|je suis revenue|me revoila|me voici|c'est moi|c'est encore moi)$/],
  ['longtime', /^(?:ca fait longtemps|ca fait un bail|longtemps|depuis longtemps|on ne se voit plus|tu m'as manque|je suis de retour)$/],
  ['scared', /^(?:j'ai peur|j'ai peur pour (?:mon argent|le mois|la fin du mois)|je m'inquiete|je suis inquiet pour (?:mon argent|le mois)|j'ai peur de ne pas finir le mois)$/],
  ['bored', /^(?:je m'ennuie|je m'ennuie un peu|je n'ai rien a faire|je suis la a rien faire|on fait quoi|on fait quoi maintenant)$/],
  ['thanksback', /^(?:felicitations|bravo a toi|toi aussi|a toi aussi|pareillement|de meme|toi de meme|merci a toi aussi|merci toi aussi|bonne chance a toi|bon courage a toi)$/],
  ['sing', /^(?:chante|chante moi (?:une )?(?:chanson|quelque chose)|tu sais chanter|danse|tu sais danser)$/],
  ['feast2', /^(?:bonne fete du travail|bonne fete du 1er mai|bonne fete du premier mai|bonne fete de la femme|bonne journee de la femme|bonne fete des femmes|bonne saint valentin|joyeuse saint valentin|bonne rentree(?: scolaire)?|bonne fete de maouloud|bon maouloud|bonne fete du 1er aout|bonne fete du 1 aout|bonne fete nationale|vive le benin|bonne fete des enfants|bonne toussaint|bonne pentecote|bonne assomption|bonne fete de l'aid|bonne fete du mouton)$/],
  ['askhow', /^(?:est ce que )?(?:ca|sa) va(?: bien)?$/],
  ['happyback', /^(?:(?:oui |moi )?(?:ca|sa) va(?: bien| tres bien| un peu)?(?: merci)?(?: et|,)? (?:toi|vous)|(?:bien|tres bien|oui|oui bien|oui tres bien)(?: merci)? et toi|je vais (?:bien|tres bien)(?: merci)? et toi|on rend grace(?: a dieu)? et toi|(?:bien|tres bien) merci et toi)$/],
  ['fine', /^(?:ok|okay|super|parfait|top|cool|genial|tres bien|c'est bon|cest bon|ca marche|ah bon|oui oui|nickel|impeccable|c'est note|note|bien)$/],
  ['identity', /^(?:comment (?:tu t'appelles|t'appelles tu|tu t appelles|tu t'appelle|on t'appelle)|c'est quoi ton (?:nom|prenom)|quel est ton nom|ton nom c'est quoi|tu t'appelles comment|tu t'appelle comment|t'es qui|c'est qui (?:pito|toi)|qui (?:est|c'est) pito|tu es pito)$/],
  ['creator', /^(?:qui t'a (?:cree|creee|fait|fabrique|invente|concu|programme)|qui est ton (?:createur|patron|pere|papa)|tu viens d'ou|tu es de quel pays|tu es (?:beninois|beninoise|d'ou))$/],
  ['human', /^(?:tu es (?:un |une )?(?:humain|humaine|personne|vrai|vraie|robot|machine|homme|femme|garcon|fille)|t'es (?:un |une )?(?:humain|robot|homme|femme)|tu es vivant|tu es reel|tu existes)$/],
  ['love', /^(?:je t'aime|je t'adore|j'aime (?:bien )?(?:cette (?:app|application)|finpilot|pito|ton travail)|je t'aime bien|tu me plais)$/],
  ['compliment', /^(?:(?:tu es|t'es|vous etes) (?:tres |trop |vraiment |super )?(?:fort|forte|intelligent|intelligente|genial|geniale|super|top|le meilleur|la meilleure|bon|bonne|formidable|incroyable|rapide|efficace|serieux|un champion|une championne|cool|sympa|malin|maline)|bravo|bien joue|bon travail|beau travail|chapeau|excellent|tu geres|c'est (?:tres )?(?:bien|top|super|genial|parfait|formidable|excellent) ca|merci tu es (?:fort|top|genial))$/],
  ['insult', /^(?:(?:tu es|t'es|vous etes) (?:vraiment |trop |tres )?(?:nul|nulle|bete|idiot|idiote|con|conne|stupide|inutile|lent|lente|mauvais|mauvaise|naze|debile|fou|folle|sourd|sourde)|tu (?:ne )?comprends rien|tu comprends pas|tu sers a rien|tu ne sers a rien|tu ne sais rien|tu sais rien|ferme la|tais toi|ta gueule|imbecile|idiot|nul|tu m'enerves|tu me fatigues|tu m'enerve|tu me saoules)$/],
  ['happy', /^(?:(?:moi )?(?:ca|sa) va(?: bien| tres bien| bien merci| merci| un peu| un peu un peu| doucement| tranquille| super)?|(?:je vais|moi je vais) (?:bien|tres bien)(?: merci)?|on rend grace(?: a dieu)?|on rend gloire a dieu|dieu merci|grace a dieu|on est la|on est la seulement|tout va bien|ca roule|tranquille|pas mal|on gere|on se bat|on fait avec|la famille va bien|tout le monde va bien|oui merci|oui ca va|oui bien|oui tres bien|oui bien dormi|j'ai bien dormi|bien dormi|tres bien merci|bien merci)$/],
  ['broke', /^(?:je (?:suis )?(?:fauche|fauchee|sans argent|a sec|ruine|ruinee)|j'ai (?:plus|pas|plus du tout) d'argent|je n'ai (?:plus|pas) d'argent|y a pas d'argent|il n'y a pas d'argent|l'argent ne suffit pas|l'argent ne suffit jamais|la vie est (?:chere|dure)|tout est cher|c'est la galere|je galere|c'est dur|c'est difficile|les temps sont durs|ca ne va pas avec l'argent)$/],
  ['sad', /^(?:(?:ca|sa) (?:ne )?va pas(?: trop| bien| du tout| fort)?|pas (?:trop|bien|fort|terrible)|bof|je suis (?:triste|decourage|decouragee|stresse|stressee|inquiet|inquiete|malade|enerve|enervee)|je ne vais pas bien|je vais mal|j'ai des soucis|j'ai des problemes|je suis dans les problemes)$/],
  ['tired', /^(?:je suis (?:fatigue|fatiguee|creve|crevee|epuise|epuisee)|j'ai sommeil|je vais dormir|je pars dormir|je vais me coucher)$/],
  ['laugh', /^(?:(?:ha ?){2,}h?|(?:hi ?){2,}|lol|mdr|ptdr|hihi|haha|hahaha|tu me fais rire|c'est drole|trop drole)$/],
  ['wait', /^(?:attends|attend|attendez|une minute|un instant|une seconde|deux secondes|patiente|patience|minute|doucement|pas si vite|laisse moi reflechir|je reflechis)$/],
  ['here', /^(?:tu (?:es|est) la|t'es la|tu m'entends|tu m'ecoutes|tu dors|reveille toi|allo|alo|y a quelqu'un|il y a quelqu'un|tu es reveille|tu es reveillee)$/],
  ['meal', /^(?:bon appetit|bonne appetit|je vais manger|je pars manger|on mange|viens manger)$/],
  ['christmas', /^(?:joyeux noel|bon noel|bonne fete de noel|joyeuses fetes|bonnes fetes(?: de fin d'annee)?)$/],
  ['newyear', /^(?:bonne annee|bonne et heureuse annee|bonne annee \d{4}|meilleurs voeux|bonne annee a toi)$/],
  ['feast', /^(?:bonne fete(?: de (?:tabaski|ramadan|pentecote|paques|l'independance|la fete|l'assomption|la toussaint|l'aid))?|bonne tabaski|bon ramadan|ramadan moubarak|aid moubarak|joyeuses paques|bonne fete de l'independance|bonne fete du vodoun|bonne fete des vodoun|bonne fete du 10 janvier|bonne fete des meres|bonne fete des peres)$/],
  ['birthday', /^(?:c'est mon anniversaire(?: aujourd'hui)?|aujourd'hui c'est mon anniversaire|j'ai mon anniversaire|joyeux anniversaire|bon anniversaire)$/],
  ['congrats', /^(?:j'ai (?:eu|reussi|gagne|obtenu)(?: mon| ma| le| la)? ?(?:examen|concours|bac|diplome|permis|travail|boulot|emploi|marche|contrat)|j'ai (?:ete )?(?:embauche|embauchee|promu|promue|augmente|augmentee)|je me (?:marie|suis marie|suis mariee)|j'ai eu un bebe|j'ai eu un enfant|on a eu un bebe|j'ai (?:enfin )?fini (?:de payer|mes dettes|ma dette))$/],
  ['amen', /^(?:amen|amin|ainsi soit il|inch allah|inshallah|incha allah|si dieu le veut|dieu est grand|que dieu nous aide|dieu va faire|dieu fera)$/],
  ['sorry', /^(?:excuse moi|excusez moi|desole|desolee|pardon|je suis desole|je suis desolee|je me suis trompe|je me suis trompee|c'est ma faute|oups|oops|pardon je me suis trompe)$/],
  ['night', /^(?:bonne nuit|dors bien|fais de beaux reves|a demain matin)$/],
  ['leave', /^(?:c'est tout|c'est fini|c'est tout pour aujourd'hui|je m'en vais|je dois y aller|je te laisse|je pars|rien|rien du tout|non merci|non c'est bon|ca ira|ca suffit|laisse tomber|laisse|stop|arrete)$/],
];

const JOKES = [
  'Pourquoi le porte-monnaie est toujours fatigué ? Parce qu\'il travaille du 1er au 5 du mois, et qu\'il se repose le reste du temps ! 😄',
  'Mon salaire et moi, on est comme deux amis : on se voit une fois par mois, et il repart très vite ! 😄',
  'Le zém m\'a dit : « Je t\'emmène où tu veux. » Mon porte-monnaie a répondu : « Pas trop loin, hein ! » 😄',
  'À la fin du mois, mon compte MoMo et moi, on ne se parle plus : il n\'a plus rien à me dire ! 😄',
  'Pourquoi les tontines sont-elles si fortes ? Parce que chacun pousse un peu, et à la fin quelqu\'un gagne tout ! 😄',
];
const PROVERBS = [
  '« Petit à petit, l\'oiseau fait son nid. » Même une petite épargne chaque semaine finit par compter.',
  '« Les petits ruisseaux font les grandes rivières. » Mettre un peu de côté souvent vaut mieux que beaucoup une seule fois.',
  '« Il ne faut pas vendre la peau de l\'ours avant de l\'avoir tué. » Ne dépense pas un argent que tu n\'as pas encore reçu.',
  '« Mieux vaut prévenir que guérir. » L\'épargne d\'aujourd\'hui te protège des coups durs de demain.',
  '« Qui veut aller loin ménage sa monture. » Ne dépense pas tout au début du mois.',
];

let turn = 0;
/** Varie les tournures pour ne pas répéter la même phrase à chaque fois. */
const pick = <T>(xs: readonly T[]): T => xs[turn++ % xs.length];

const IDEAS = ['Je peux dépenser combien par jour ?', "Combien j'ai dépensé ce mois ?", 'Que sais-tu faire ?'];
const HELP_IDEAS = ['Je peux dépenser combien par jour ?', 'Où je peux couper pour économiser ?', 'Est-ce que je vais finir le mois ?'];

function timeOfDay(hour: number) {
  if (hour >= 5 && hour < 12) return { hello: 'Bonjour', bye: 'Bonne journée', when: 'matin' } as const;
  if (hour >= 12 && hour < 18) return { hello: 'Bonjour', bye: 'Bon après-midi', when: 'aprem' } as const;
  if (hour >= 18 && hour < 22) return { hello: 'Bonsoir', bye: 'Bonne soirée', when: 'soir' } as const;
  return { hello: 'Bonsoir', bye: 'Bonne nuit', when: 'nuit' } as const;
}

/**
 * Reconnaît la politesse. Renvoie une réponse complète si le message n'est que de la politesse,
 * sinon la vraie demande nettoyée (et une petite phrase d'accueil à mettre devant la réponse).
 */
export function courtesy(question: string, opts: CourtesyOpts = {}): Courtesy {
  const name = (opts.name ?? '').trim().split(/\s+/)[0] ?? '';
  // « Avec plaisir, Awa ! » : la virgule donne une petite respiration avant le prénom. « Bonjour Awa ! » s'en passe.
  const n = name ? `, ${name}` : '';
  const nh = name ? ` ${name}` : '';
  const hour = opts.hour ?? new Date().getHours();
  const t = timeOfDay(hour);
  let q = clean(question);
  if (!q) return { rest: question };

  const asked = /\?\s*$/.test(question.trim());
  // 0. Un message entier connu, avec seulement le nom ou « s'il te plaît » autour.
  const bare = q.replace(new RegExp(`^(?:${VOCATIVE}|${PLEASE_SOFT})\\b\\s*`), '').replace(new RegExp(`\\s*\\b(?:${VOCATIVE}|${PLEASE_SOFT})$`), '').trim();
  for (const [k, re] of WHOLE) if (re.test(bare)) return { answer: whole(k, n, t, new Set(), asked), rest: '' };

  // 1. Enlever les formules au début et à la fin, en notant lesquelles.
  const seen = new Set<Kind>();
  for (let guard = 0; guard < 12; guard++) {
    let changed = false;
    for (const [k, start, end] of EDGE_RE) {
      const a = q.replace(start, '');
      if (a !== q) { q = a.trim(); seen.add(k); changed = true; }
      const b = q.replace(end, '');
      if (b !== q) { q = b.trim(); seen.add(k); changed = true; }
    }
    // « et toi ? » après « ça va » : c'est encore de la politesse
    const c = q.replace(/^et (?:toi|vous)$/, '');
    if (c !== q) { q = c; seen.add('howareyou'); changed = true; }
    if (!changed) break;
  }

  // 2. Un message entier connu (identité, humeur, vœux…), éventuellement après un « bonjour ».
  if (q) {
    for (const [k, re] of WHOLE) {
      if (re.test(q)) {
        const a = whole(k, n, t, seen, asked);
        const lead = seen.has('hello') ? `${t.hello}${nh} !` : undefined;
        if (lead && !a.text[0].startsWith(t.hello)) a.text.unshift(lead);
        return { answer: a, rest: '' };
      }
    }
  }

  // 3. Rien d'autre que de la politesse.
  if (!q || /^(?:et|alors|donc|bon|bah|ben|euh|hein|hum|o|oh|ah|eh|voila)$/.test(q)) {
    if (!seen.size) return { rest: question };
    return { answer: onlyPolite(seen, n, t), rest: '' };
  }

  // 4. Une vraie demande entourée de politesse : on la garde, avec un mot d'accueil.
  if (!seen.size || seen.size === 1 && (seen.has('please') || seen.has('name') || seen.has('ok'))) return { rest: seen.size ? q : question };
  let lead: string | undefined;
  if (seen.has('hello')) lead = `${t.hello}${nh} !`;
  else if (seen.has('thanks')) lead = 'Avec plaisir !';
  else if (seen.has('sorry')) lead = 'Pas de souci.';
  else if (seen.has('howareyou')) lead = 'Ça va bien, merci !';
  return { rest: q, lead };
}

function onlyPolite(seen: Set<Kind>, n: string, t: ReturnType<typeof timeOfDay>): Answer {
  const nh = n.replace(/^, /, ' ');
  if (seen.has('bye')) return byeAnswer(n, t);
  if (seen.has('thanks')) {
    return { text: [pick([
      `Avec plaisir${n} ! Je suis là quand tu veux.`,
      `Je t'en prie${n}. C'est un plaisir de t'aider.`,
      `De rien${n} ! Tu as une autre question ?`,
      `Merci à toi${n} ! Tu tiens bien tes comptes. Continue comme ça !`,
    ])], level: 'info' };
  }
  if (seen.has('howareyou')) {
    const greet = seen.has('hello') ? `${t.hello}${nh} ! ` : '';
    return { text: [greet + pick([
      'Je vais très bien, merci ! Et toi ? Comment se passe ta journée ?',
      'Ça va très bien, merci ! Et toi ? Ça va ?',
      'Je vais très bien, merci. Et chez toi, comment ça va ?',
    ])], level: 'info', suggestions: HELP_IDEAS };
  }
  if (seen.has('hello')) {
    const how = t.when === 'nuit' ? ' Tu veilles tard, dis donc ! Tout va bien ?' : t.when === 'matin' ? ' Comment vas-tu ce matin ?' : t.when === 'soir' ? ' Comment s\'est passée ta journée ?' : ' Comment vas-tu aujourd\'hui ?';
    return { text: [`${t.hello}${nh} !${how}`], level: 'info', suggestions: IDEAS };
  }
  if (seen.has('sorry')) return { text: ['Ce n\'est rien, pas de souci ! Reprends quand tu veux.'], level: 'info' };
  if (seen.has('name')) return { text: [`Oui${n} ? Je t'écoute.`], level: 'info', suggestions: IDEAS };
  if (seen.has('ok')) return { text: [pick(['Parfait ! Je reste là, si tu as besoin.', 'Très bien ! Tu as une autre question ?', 'D\'accord ! Je suis là, si besoin.'])], level: 'info' };
  return { text: [`Je t'écoute${n}. Qu'est-ce que tu veux savoir ?`], level: 'info', suggestions: IDEAS };
}

function byeAnswer(n: string, t: ReturnType<typeof timeOfDay>): Answer {
  if (t.when === 'nuit') return { text: [`Bonne nuit${n} ! Dors bien. On se retrouve demain.`], level: 'info' };
  return { text: [pick([
    `Au revoir${n} ! ${t.bye}. Et pense à noter tes dépenses du jour.`,
    `À bientôt${n} ! ${t.bye} à toi.`,
    `${t.bye}${n} ! Je reste là, quand tu as besoin.`,
  ])], level: 'info' };
}

function whole(k: Whole, n: string, t: ReturnType<typeof timeOfDay>, seen: Set<Kind>, asked = false): Answer {
  const nh = n.replace(/^, /, ' ');
  const info = (text: string, suggestions?: string[]): Answer => ({ text: [text], level: 'info', ...(suggestions ? { suggestions } : {}) });
  switch (k) {
    case 'help': return { text: [`Je suis là pour t'aider${n} ! Pose-moi une question simple sur ton argent, par exemple « combien j'ai dépensé ce mois » ou « je peux dépenser combien par jour ». Tu peux aussi me dicter une dépense : « j'ai payé 500 F de zém ».`, 'Pour une question sur l\'application, va dans le menu, **Aide et contact** : tu y trouveras les réponses courantes et notre WhatsApp.'], level: 'info', suggestions: IDEAS, actions: [{ label: 'Aide et contact', to: '/aide' }] };
    case 'condolences': return info(`Toutes mes condoléances${n}. Que la terre lui soit légère, et beaucoup de courage à toi et à ta famille. 🙏 Quand tu en auras la force, tu pourras noter les frais des funérailles : je t'aiderai à voir où tu en es.`);
    case 'sick': return info(`Prompt rétablissement${n} ! Prends bien soin de toi et des tiens. 🙏 Si tu as payé des médicaments ou l'hôpital, tu pourras les noter dans Santé quand tu iras mieux.`);
    case 'glad': return info(pick([`Ça me fait plaisir de te savoir content${n} ! 😊 Profite bien.`, 'Super nouvelle ! 🎉 Et si c\'est la paie, pense à mettre un peu de côté dès maintenant.', `Quelle joie${n} ! Garde ce bon moral.`]), ['Où je peux couper pour économiser ?', 'Je peux dépenser combien par jour ?']);
    case 'hungry': return info(pick(['Va vite manger alors ! 🍲 Et si tu prends au maquis, pense à le noter.', 'Il faut bien manger pour avoir des forces ! N\'oublie pas de noter ton repas.']));
    case 'weather': return info('Je ne connais pas la météo : je n\'ai pas accès à Internet, je ne vois que tes comptes. Mais quel que soit le temps, je suis là pour ton argent ! ☀️🌧️');
    case 'joke': return info(pick(JOKES));
    case 'proverb': return info(pick(PROVERBS));
    case 'encourage': return info(pick([`Courage${n} ! Chaque petite somme mise de côté compte. Même 500 F par jour, ça fait 15 000 F à la fin du mois.`, `Tu fais déjà beaucoup en suivant ton argent${n}. Avance petit à petit : l'important, c'est d'être régulier.`, 'Ne te décourage pas ! Commence par une seule catégorie à réduire ce mois, je t\'aide à la trouver.']), ['Où je peux couper pour économiser ?', 'Je peux dépenser combien par jour ?']);
    case 'age': return info('Je suis tout jeune : je suis né avec FinPilot en 2026 ! Mais j\'apprends vite. 😄');
    case 'home': return info('J\'habite dans ton téléphone ! 📱 Je suis fait pour le Bénin : je connais le zém, le maquis, la SBEE, la SONEB, MTN MoMo, Moov Money et Celtiis Cash.');
    case 'married': return info('Haha, mon seul amour, c\'est ton budget ! 😄 Je suis là pour t\'aider à bien gérer ton argent.');
    case 'pitoeat': return info('Je ne mange pas et je ne dors jamais : je suis toujours prêt quand tu ouvres l\'application ! 😄');
    case 'language': return info('Pour l\'instant, je parle seulement français. J\'espère apprendre bientôt les langues du Bénin, comme le fon. 🙂');
    case 'angry': return info('Pas du tout, je ne me fâche jamais ! 😊 Je suis toujours content de t\'aider.');
    case 'rest': return info('Merci, c\'est gentil ! Je ne me fatigue jamais. Je reste là quand tu as besoin.');
    case 'back': return info(pick([`D'accord${n}, je t'attends !`, `Je suis là${n}, je ne bouge pas.`, `Re-bonjour${n} ! Que puis-je faire pour toi ?`]));
    case 'longtime': return info(`Ça fait plaisir de te revoir${n} ! 😊 Tu as des dépenses à noter depuis la dernière fois ?`, IDEAS);
    case 'scared': return info(`Ne t'inquiète pas${n}, on va regarder ça ensemble. Demande-moi « est-ce que je vais finir le mois ? » et je te dis où tu en es.`, ['Est-ce que je vais finir le mois ?', 'Je peux dépenser combien par jour ?', 'Où je peux couper pour économiser ?']);
    case 'bored': return info('On peut faire le point sur ton argent ! Par exemple, regarder où part ton argent ce mois-ci.', ["Combien j'ai dépensé ce mois ?", 'Quelle est ma plus grosse dépense ?', 'Raconte-moi une blague']);
    case 'thanksback': return info(pick(['Merci beaucoup ! 🙂', `Merci${n}, c'est gentil !`]));
    case 'sing': return info('Je ne sais ni chanter ni danser, désolé ! 😄 Mais je compte très bien. Une question sur ton argent ?');
    case 'feast2': return info(`Bonne fête${n} ! 🎉 Profite bien de ce jour, et garde un œil sur les dépenses.`);
    // « Ça va ? » est une question ; « ça va » tout court répond à la nôtre. Après « bonjour », c'est une question.
    case 'askhow': return asked || seen.has('hello') ? onlyPolite(new Set<Kind>(['howareyou']), n, t) : whole('happy', n, t, seen);
    case 'fine': return onlyPolite(new Set<Kind>(['ok']), n, t);
    case 'identity': return info(`Je m'appelle **Pito**, l'assistant de FinPilot. Je t'aide à suivre ton argent avec tes propres chiffres : tes dépenses, ton budget, ta tontine, tes dettes. Appelle-moi par mon nom quand tu veux !`, IDEAS);
    case 'creator': return info('J\'ai été créé par l\'équipe de FinPilot, pour aider les familles et les commerçants à mieux gérer leur argent.', IDEAS);
    case 'human': return info('Je ne suis pas une personne : je suis un assistant qui vit dans ton téléphone. Je ne connais que ce que tu notes dans l\'application, et rien ne part sur Internet.', IDEAS);
    case 'love': return info(pick(['Ça me touche beaucoup, merci ! 🥰 Moi aussi j\'aime t\'aider.', 'Merci, c\'est gentil ! On continue ensemble à bien gérer ton argent.']));
    case 'compliment': return info(pick([`Merci${n}, ça me fait plaisir ! Mais c'est toi qui fais le plus dur : noter tes dépenses.`, `Merci beaucoup${n} ! Je fais de mon mieux pour t'aider.`, 'Merci ! Ça m\'encourage. 🙂']));
    case 'insult': return info('Je suis désolé si je ne t\'ai pas bien compris. Je fais de mon mieux. Essaie avec des mots simples, par exemple « combien j\'ai dépensé au maquis ce mois ».', HELP_IDEAS);
    case 'happy': return info(pick([`Ravi de l'entendre${n} ! Alors, qu'est-ce qu'on fait aujourd'hui ? On regarde ton budget, ou tu as autre chose en tête ?`, 'Tant mieux, ça me fait plaisir ! Dis-moi… on fait le point sur ton argent ?', 'Dieu merci ! Alors, qu\'est-ce que je peux faire pour toi ?']), IDEAS);
    case 'happyback': return info(pick([`Moi aussi, ça va très bien, merci${n} ! Alors, qu'est-ce qu'on fait aujourd'hui ? On regarde ton budget, ou tu as autre chose en tête ?`, 'Je vais très bien, merci de demander ! Dis-moi… je peux t\'aider pour quelque chose ?']), IDEAS);
    case 'sad': return info(`Courage${n}, ça va aller. Si l'argent te tracasse, on peut regarder ensemble où souffler un peu ce mois.`, HELP_IDEAS);
    case 'broke': return info(`Je comprends${n}, ce n'est pas facile. On peut regarder ensemble ce qui part le plus et ce que tu peux encore dépenser par jour.`, HELP_IDEAS);
    case 'tired': return info(t.when === 'nuit' || t.when === 'soir' ? `Repose-toi bien${n} ! Bonne nuit, on se retrouve demain.` : `Prends le temps de te reposer${n}. Je serai là quand tu reviens.`);
    case 'laugh': return info('😄 Content de te faire sourire ! Une question sur ton argent ?');
    case 'wait': return info('Je t\'attends, prends ton temps.');
    case 'here': return info(`Oui${n}, je suis là et je t'écoute. Que veux-tu savoir ?`, IDEAS);
    case 'meal': return info(`Merci${n}, bon appétit à toi aussi ! Si tu as payé le repas, pense à le noter. 😉`);
    case 'christmas': return info(`Joyeux Noël${n}, à toi et à toute ta famille ! 🎄 Attention aux dépenses des fêtes : un petit budget t'évitera les mauvaises surprises en janvier.`, ['Mets un budget de 30 mille pour les fêtes', 'Je peux dépenser combien par jour ?']);
    case 'newyear': return info(`Bonne et heureuse année${n} ! Santé, paix et prospérité à toi et à ta famille. 🎉 C'est le bon moment pour te fixer un objectif d'épargne.`, ['Où je peux couper pour économiser ?', "Combien j'ai économisé le mois dernier ?"]);
    case 'feast': return info(`Bonne fête${n}, à toi et à tes proches ! 🎉 Profite bien, et garde un œil sur les dépenses de la fête.`);
    case 'birthday': return info(`Joyeux anniversaire${n} ! 🎂 Je te souhaite santé, bonheur et prospérité. Profite bien de ta journée !`);
    case 'congrats': return info(`Félicitations${n} ! 🎉 C'est une très bonne nouvelle. Si tes revenus changent, pense à les mettre à jour dans l'app.`);
    case 'amen': return info('Amen 🙏 Que tout se passe bien pour toi et les tiens.');
    case 'sorry': return info('Ce n\'est rien, pas de souci ! Reprends quand tu veux.');
    case 'night': return info(`Bonne nuit${n}, dors bien ! 🌙`);
    case 'leave': return seen.has('bye') ? byeAnswer(n, t) : info(`D'accord${n}. Je reste là si tu as besoin.`);
  }
}
