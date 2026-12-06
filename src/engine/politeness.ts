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

const clean = (s: string) => norm(s).replace(/[?!.,;:…]/g, ' ').replace(/-/g, ' ').replace(/\s+/g, ' ').trim();

// Le nom de l'assistant et ses déformations par la reconnaissance vocale, et les petits mots affectueux.
const NAME = String.raw`(?:pito|pitot|pitaud|piteau|pitou|bito|pitto|petto)`;
const VOCATIVE = String.raw`(?:${NAME}|mon (?:ami|amie|frere|cher|grand|gars|pote|petit)|ma (?:soeur|chere|grande)|chef|boss|patron|tonton|tata|vieux|l'ami|mon assistant|assistant)`;
const PLEASE_SOFT = String.raw`(?:s'il te plait|s'il vous plait|sil te plait|stp|svp|s'il te plais)`;
const PLEASE = String.raw`(?:${PLEASE_SOFT}|je t'en prie|je vous en prie|pardon)`;

// Formules qu'on enlève au début ou à la fin d'une vraie demande. [catégorie, motif]
type Kind = 'hello' | 'howareyou' | 'thanks' | 'please' | 'name' | 'sorry' | 'ok' | 'bye';
const EDGE: [Kind, string][] = [
  ['hello', String.raw`(?:bonjour|bonsoir|bon matin|bon apres midi|salut|coucou|hello|bjr|bsr|slt|cc|yo|hey|he|eh|bonne arrivee|bienvenue|salam|salamalekoum|salam aleykoum|assalamou alaykoum)`],
  ['howareyou', String.raw`(?:(?:ca|sa) va (?:toi|chez toi|la famille|et toi)|(?:ca|sa) va bien (?:toi|et toi)|comment (?:tu vas|vas tu|ca va|allez vous|ca se passe)|tu vas bien|on dit quoi|ca dit quoi|quoi de neuf|la forme|t'es en forme|tu es en forme|comment tu te portes|la famille va bien|et la famille|et le boulot|et le travail|tu as bien dormi|bien dormi|la sante)`],
  ['thanks', String.raw`(?:merci(?: (?:beaucoup|bien|infiniment|encore|pour tout|pour ton aide|pour l'info|pour la reponse|mille fois|vraiment|hein|oh|o))*|mille mercis|grand merci|un grand merci|je te remercie(?: beaucoup| infiniment)?|je vous remercie|mrc|merci bcp|mci|thanks|thank you|tu es gentil|tu es gentille|t'es gentil|c'est gentil|c'est tres gentil|que dieu te benisse|dieu te benisse|dieu vous benisse)`],
  ['please', PLEASE],
  ['name', VOCATIVE],
  ['sorry', String.raw`(?:excuse moi|excusez moi|desole|desolee|pardon pardon)`],
  ['ok', String.raw`(?:ok|okay|d'accord|dac|daccord|entendu|compris|j'ai compris|bien recu|ah ok|ok ok|ah d'accord)`],
  ['bye', String.raw`(?:au revoir|a plus(?: tard)?|a toute|a bientot|a demain|a tout a l'heure|bonne nuit|bye(?: bye)?|ciao|tchao|on se voit|on se revoit|bonne journee|bonne soiree|bon apres midi|bon week end|bon weekend|bon dimanche|bonne fin de journee|bonne semaine|bon courage)`],
];
const EDGE_RE = EDGE.map(([k, p]) => [k, new RegExp(`^(?:${p})\\b\\s*`), new RegExp(`\\s*\\b(?:${p})$`)] as const);

// Messages entiers (après avoir enlevé le nom et « s'il te plaît »).
type Whole = 'askhow' | 'fine' | 'identity' | 'creator' | 'human' | 'compliment' | 'insult' | 'happy' | 'sad' | 'broke' | 'tired' | 'laugh' | 'wait' | 'here' | 'love' | 'meal' | 'christmas' | 'newyear' | 'feast' | 'birthday' | 'congrats' | 'amen' | 'sorry' | 'night' | 'leave';
const WHOLE: [Whole, RegExp][] = [
  ['askhow', /^(?:est ce que )?(?:ca|sa) va(?: bien)?$/],
  ['fine', /^(?:ok|okay|super|parfait|top|cool|genial|tres bien|c'est bon|cest bon|ca marche|ah bon|oui oui|nickel|impeccable|c'est note|note|bien)$/],
  ['identity', /^(?:comment (?:tu t'appelles|t'appelles tu|tu t appelles|tu t'appelle|on t'appelle)|c'est quoi ton (?:nom|prenom)|quel est ton nom|ton nom c'est quoi|tu t'appelles comment|tu t'appelle comment|t'es qui|c'est qui (?:pito|toi)|qui (?:est|c'est) pito|tu es pito)$/],
  ['creator', /^(?:qui t'a (?:cree|creee|fait|fabrique|invente|concu|programme)|qui est ton (?:createur|patron|pere|papa)|tu viens d'ou|tu es de quel pays|tu es (?:beninois|beninoise|d'ou))$/],
  ['human', /^(?:tu es (?:un |une )?(?:humain|humaine|personne|vrai|vraie|robot|machine|homme|femme|garcon|fille)|t'es (?:un |une )?(?:humain|robot|homme|femme)|tu es vivant|tu es reel|tu existes)$/],
  ['love', /^(?:je t'aime|je t'adore|j'aime (?:bien )?(?:cette (?:app|application)|finpilot|pito|ton travail)|je t'aime bien|tu me plais|on est ensemble)$/],
  ['compliment', /^(?:(?:tu es|t'es|vous etes) (?:tres |trop |vraiment |super )?(?:fort|forte|intelligent|intelligente|genial|geniale|super|top|le meilleur|la meilleure|bon|bonne|formidable|incroyable|rapide|efficace|serieux|un champion|une championne|cool|sympa|malin|maline)|bravo|bien joue|bon travail|beau travail|chapeau|excellent|tu geres|c'est (?:tres )?(?:bien|top|super|genial|parfait|formidable|excellent) ca|merci tu es (?:fort|top|genial))$/],
  ['insult', /^(?:(?:tu es|t'es|vous etes) (?:vraiment |trop |tres )?(?:nul|nulle|bete|idiot|idiote|con|conne|stupide|inutile|lent|lente|mauvais|mauvaise|naze|debile|fou|folle|sourd|sourde)|tu (?:ne )?comprends rien|tu comprends pas|tu sers a rien|tu ne sers a rien|tu ne sais rien|tu sais rien|ferme la|tais toi|ta gueule|imbecile|idiot|nul|tu m'enerves|tu me fatigues|tu m'enerve|tu me saoules)$/],
  ['happy', /^(?:(?:moi )?(?:ca|sa) va(?: bien| tres bien| bien merci| merci| un peu| un peu un peu| doucement| tranquille| super)?|(?:je vais|moi je vais) (?:bien|tres bien)(?: merci)?|on rend grace(?: a dieu)?|on rend gloire a dieu|dieu merci|grace a dieu|on est la|on est la seulement|tout va bien|ca roule|tranquille|pas mal|on gere|on se bat|on fait avec|la famille va bien|tout le monde va bien|bien et toi|ca va et toi|tres bien et toi|bien merci et toi|ca va merci et toi)$/],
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
  const n = name ? ` ${name}` : '';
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
        const lead = seen.has('hello') ? `${t.hello}${n} !` : undefined;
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
  if (seen.has('hello')) lead = `${t.hello}${n} !`;
  else if (seen.has('thanks')) lead = 'Avec plaisir !';
  else if (seen.has('sorry')) lead = 'Pas de souci.';
  else if (seen.has('howareyou')) lead = 'Ça va bien, merci !';
  return { rest: q, lead };
}

function onlyPolite(seen: Set<Kind>, n: string, t: ReturnType<typeof timeOfDay>): Answer {
  if (seen.has('bye')) return byeAnswer(n, t);
  if (seen.has('thanks')) {
    return { text: [pick([
      `Avec plaisir${n} ! Je suis là quand tu veux.`,
      `Je t'en prie${n}, c'est un plaisir de t'aider.`,
      `De rien${n} ! N'hésite pas si tu as une autre question.`,
      `C'est moi qui te remercie de bien tenir tes comptes${n} 🙂`,
    ])], level: 'info' };
  }
  if (seen.has('howareyou')) {
    const greet = seen.has('hello') ? `${t.hello}${n} ! ` : '';
    return { text: [greet + pick([
      'Je vais très bien, merci de demander ! Et toi, la famille va bien ?',
      'Ça va bien, merci ! Et toi, ça va ? On fait le point sur ton argent ?',
      'Tout va bien de mon côté, merci ! Et chez toi, ça va ?',
    ])], level: 'info', suggestions: HELP_IDEAS };
  }
  if (seen.has('hello')) {
    const extra = t.when === 'nuit' ? ' Tu veilles tard ! Que puis-je faire pour toi ?' : t.when === 'matin' ? ' J\'espère que tu as bien dormi. Que puis-je faire pour toi ?' : ' J\'espère que tu vas bien. Que puis-je faire pour toi ?';
    return { text: [`${t.hello}${n} !${extra}`], level: 'info', suggestions: IDEAS };
  }
  if (seen.has('sorry')) return { text: ['Pas de souci, ce n\'est rien. Reprends quand tu veux.'], level: 'info' };
  if (seen.has('name')) return { text: [`Oui${n}, je t'écoute. Que veux-tu savoir ?`], level: 'info', suggestions: IDEAS };
  if (seen.has('ok')) return { text: [pick(['Parfait ! Je reste là si tu as besoin.', 'Très bien ! Une autre question ?', 'D\'accord ! Je suis là si besoin.'])], level: 'info' };
  return { text: [`Je t'écoute${n}. Que veux-tu savoir ?`], level: 'info', suggestions: IDEAS };
}

function byeAnswer(n: string, t: ReturnType<typeof timeOfDay>): Answer {
  if (t.when === 'nuit') return { text: [`Bonne nuit${n}, dors bien ! On se retrouve demain.`], level: 'info' };
  return { text: [pick([
    `Au revoir${n}, ${t.bye.toLowerCase()} ! Pense à noter tes dépenses du jour. 👋`,
    `À bientôt${n} ! ${t.bye} à toi.`,
    `${t.bye}${n} ! Je reste là quand tu as besoin.`,
  ])], level: 'info' };
}

function whole(k: Whole, n: string, t: ReturnType<typeof timeOfDay>, seen: Set<Kind>, asked = false): Answer {
  const info = (text: string, suggestions?: string[]): Answer => ({ text: [text], level: 'info', ...(suggestions ? { suggestions } : {}) });
  switch (k) {
    // « Ça va ? » est une question ; « ça va » tout court répond à la nôtre. Après « bonjour », c'est une question.
    case 'askhow': return asked || seen.has('hello') ? onlyPolite(new Set<Kind>(['howareyou']), n, t) : whole('happy', n, t, seen);
    case 'fine': return onlyPolite(new Set<Kind>(['ok']), n, t);
    case 'identity': return info(`Je m'appelle **Pito**, l'assistant de FinPilot. Je t'aide à suivre ton argent avec tes propres chiffres : tes dépenses, ton budget, ta tontine, tes dettes. Appelle-moi par mon nom quand tu veux !`, IDEAS);
    case 'creator': return info('J\'ai été créé par l\'équipe de FinPilot, pour aider les familles et les commerçants à mieux gérer leur argent.', IDEAS);
    case 'human': return info('Je ne suis pas une personne : je suis un assistant qui vit dans ton téléphone. Je ne connais que ce que tu notes dans l\'application, et rien ne part sur Internet.', IDEAS);
    case 'love': return info(pick(['Ça me touche beaucoup, merci ! 🥰 Moi aussi j\'aime t\'aider.', 'Merci, c\'est gentil ! On continue ensemble à bien gérer ton argent.']));
    case 'compliment': return info(pick([`Merci${n}, ça me fait plaisir ! Mais c'est toi qui fais le plus dur : noter tes dépenses.`, `Merci beaucoup${n} ! Je fais de mon mieux pour t'aider.`, 'Merci ! Ça m\'encourage. 🙂']));
    case 'insult': return info('Je suis désolé si je ne t\'ai pas bien compris. Je fais de mon mieux. Essaie avec des mots simples, par exemple « combien j\'ai dépensé au maquis ce mois ».', HELP_IDEAS);
    case 'happy': return info(pick([`Tant mieux${n}, ça me fait plaisir ! Que puis-je faire pour toi ?`, 'Dieu merci ! Moi aussi je vais bien. On regarde tes comptes ?', 'Content de l\'entendre ! Je suis là si tu as une question.']), IDEAS);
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
