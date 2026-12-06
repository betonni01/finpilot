import { describe, expect, it } from 'vitest';
import { courtesy } from './politeness';
import { cleanTranscript, parseVoice, type VoiceContext } from './voice';
import { DEFAULT_CATEGORIES } from '../db/db';
import { Ledger } from './ledger';
import { ask } from './assistant';
import { REF, s } from './fixture.benin';

const say = (q: string, hour = 10, name = 'Awa') => courtesy(q, { name, hour });
const reply = (q: string, hour = 10) => (say(q, hour).answer?.text.join(' ') ?? '').replace(/ | /g, ' ');

// [phrase dite, morceau attendu dans la réponse]
const POLITE: [string, RegExp][] = [
  ['Merci beaucoup', /plaisir|prie|De rien|Merci à toi/],
  ['Merci beaucoup Pito', /plaisir|prie|De rien|Merci à toi/],
  ['merci infiniment pito', /plaisir|prie|De rien|Merci à toi/],
  ['Je te remercie', /plaisir|prie|De rien|Merci à toi/],
  ['Que Dieu te bénisse', /plaisir|prie|De rien|Merci à toi/],
  ['Merci mon frère', /plaisir|prie|De rien|Merci à toi/],
  ['Ok merci', /plaisir|prie|De rien|Merci à toi/],
  ['Bonjour', /^Bonjour Awa !/],
  ['Bonjour Pito', /^Bonjour Awa !/],
  ['Salut', /^Bonjour Awa/],
  ['Bonne arrivée', /^Bonjour Awa/],
  ['Ça va ?', /très bien|Ça va bien|Tout va bien/],
  ['Bonjour Pito, ça va ?', /^Bonjour Awa ! .*(très bien|Ça va bien|Tout va bien)/],
  ['Bonsoir, comment tu vas ?', /très bien|Ça va bien|Tout va bien/],
  ['On dit quoi ?', /très bien|Ça va bien|Tout va bien/],
  ['Ça va un peu', /Ravi|Tant mieux|Dieu merci/],
  ['On rend grâce à Dieu', /Ravi|Tant mieux|Dieu merci/],
  ['Ça va et toi ?', /Moi aussi|très bien, merci de demander/],
  ['Au revoir', /Au revoir|À bientôt|Bonne journée/],
  ['Au revoir Pito, à demain', /Au revoir|À bientôt|Bonne journée/],
  ['Bonne nuit', /Bonne nuit/],
  ['Comment tu t\'appelles ?', /Pito/],
  ['Qui t\'a créé ?', /équipe de FinPilot/],
  ['Tu es un humain ?', /pas une personne/],
  ['Tu es fort', /Merci/],
  ['Bravo Pito', /Merci/],
  ['Tu es nul', /désolé/],
  ['Tu ne comprends rien', /désolé/],
  ['Pardon', /pas de souci|Pas de souci/],
  ['Excuse-moi', /pas de souci|Pas de souci/],
  ['Je n\'ai plus d\'argent', /pas facile/],
  ['Je suis fatigué', /repos|Repose/],
  ['Ça ne va pas', /Courage/],
  ['Bon appétit', /bon appétit à toi/],
  ['Joyeux Noël', /Joyeux Noël, Awa/],
  ['Bonne et heureuse année', /Santé, paix et prospérité/],
  ['Bonne fête de Tabaski', /Bonne fête/],
  ['C\'est mon anniversaire', /Joyeux anniversaire/],
  ['J\'ai eu mon concours', /Félicitations/],
  ['Amen', /Amen/],
  ['Haha', /sourire/],
  ['Attends', /attends/],
  ['Tu m\'entends ?', /je suis là/],
  ['Pito', /Je t'écoute/],
  ['Super', /Parfait|Très bien|D'accord/],
  ['Non merci', /D'accord|Je reste là/],
  ['Je t\'aime', /touche|gentil/],
  ['Merci pour tout Pito', /plaisir|prie|De rien|Merci à toi/],
  ['Tu m\'as beaucoup aidé', /plaisir|prie|De rien|Merci à toi/],
  ['Merci du fond du cœur', /plaisir|prie|De rien|Merci à toi/],
  ['Que Dieu te garde', /plaisir|prie|De rien|Merci à toi/],
  ['Bon retour', /^Bonjour Awa/],
  ['Bonne matinée Pito', /Bonne journée|Au revoir|À bientôt|Bonjour/],
  ['On est ensemble', /Au revoir|À bientôt|Bonne journée/],
  ['Bonne continuation', /Au revoir|À bientôt|Bonne journée/],
  ['Bon vendredi', /Au revoir|À bientôt|Bonne journée/],
  ['À la prochaine', /Au revoir|À bientôt|Bonne journée/],
  ['Aide-moi', /Je suis là pour t'aider/],
  ['Je suis perdu', /Je suis là pour t'aider/],
  ['Comment ça marche ?', /Je suis là pour t'aider/],
  ['J\'ai perdu mon père', /condoléances/],
  ['Ma mère est décédée', /condoléances/],
  ['On est en deuil', /condoléances/],
  ['Je suis malade', /Prompt rétablissement/],
  ['J\'ai le palu', /Prompt rétablissement/],
  ['Mon enfant est malade', /Prompt rétablissement/],
  ['Je suis très content', /plaisir|nouvelle|joie/],
  ['C\'est jour de paie', /plaisir|nouvelle|joie/],
  ['J\'ai faim', /manger/],
  ['Il fait chaud', /météo/],
  ['Il pleut', /météo/],
  ['Raconte-moi une blague', /😄/],
  ['Encore une blague', /😄/],
  ['Dis-moi un proverbe', /«/],
  ['Encourage-moi', /Courage|décourage|beaucoup/],
  ['Je n\'arrive pas à économiser', /Courage|décourage|beaucoup/],
  ['Tu as quel âge ?', /2026/],
  ['Tu habites où ?', /téléphone/],
  ['Tu es marié ?', /budget/],
  ['Tu manges quoi ?', /ne mange pas/],
  ['Tu parles fon ?', /seulement français/],
  ['Tu es fâché ?', /Pas du tout/],
  ['Repose-toi', /Je ne me fatigue jamais/],
  ['Je reviens', /attends|Je suis là|Re-bonjour/],
  ['Ça fait longtemps', /revoir/],
  ['J\'ai peur de ne pas finir le mois', /inquiète/],
  ['Je m\'ennuie', /point sur ton argent/],
  ['Toi aussi', /Merci/],
  ['Félicitations', /Merci/],
  ['Chante', /chanter/],
  ['Bonne fête du travail', /Bonne fête/],
  ['Bonne rentrée', /Bonne fête/],
  ['Vive le Bénin', /Bonne fête/],
  ['Tu dors ?', /je suis là/],
];

describe('Pito a de bonnes manières', () => {
  it.each(POLITE)('%s', (q, re) => { expect(reply(q)).toMatch(re); });

  it('dit bonsoir le soir et bonne nuit tard', () => {
    expect(reply('Bonjour', 20)).toMatch(/^Bonsoir Awa/);
    expect(reply('Au revoir', 23)).toMatch(/Bonne nuit/);
    expect(courtesy('Bonjour', { hour: 9 }).answer?.text[0]).toMatch(/^Bonjour !/);
  });

  it('laisse passer une vraie demande entourée de politesse', () => {
    expect(say('Bonsoir Pito, combien j\'ai dépensé ce mois ?', 20)).toMatchObject({ rest: "combien j'ai depense ce mois", lead: 'Bonsoir Awa !' });
    expect(say("Pito s'il te plaît, je peux dépenser combien par jour ?").rest).toBe('je peux depenser combien par jour');
    expect(say('Est-ce que ça va aller jusqu\'au salaire ?').answer).toBeUndefined();
    expect(say('Ça va suffire pour le mois ?').answer).toBeUndefined();
    expect(say('Top 3 de mes dépenses').answer).toBeUndefined();
    expect(say('Combien au maquis ?').rest).toBe('Combien au maquis ?');
    expect(say('Aide-moi à économiser').answer).toBeUndefined();
    expect(say('Comment ça marche la tontine ?').answer).toBeUndefined();
  });
});

describe('dans l\'assistant', () => {
  const L = new Ledger({ ...s, settings: { ...s.settings, userName: 'Awa Houngbo' } }, REF);
  const text = (q: string) => ask(L, q).text.join('\n');
  it('répond poliment, puis répond à la question', () => {
    expect(text('Merci beaucoup Pito')).toMatch(/plaisir|prie|De rien|Merci à toi/);
    const t = text('Bonjour Pito, combien j\'ai dépensé au maquis ce mois ?');
    expect(t).toMatch(/^(Bonjour|Bonsoir) Awa !\n/);
    expect(t.split('\n').slice(1).join('\n')).toBe(text("combien j'ai dépensé au maquis ce mois ?"));
  });
});

describe('au micro, la politesse arrive bien à Pito', () => {
  const ctx: VoiceContext = { main: 'XOF', ref: '2026-12-06', accounts: [{ id: 'mtn', name: 'MTN MoMo', type: 'mobile', currency: 'XOF', archived: false, liquid: true, projectId: null }], categories: DEFAULT_CATEGORIES.map((c) => ({ id: c.id, name: c.name, kind: c.kind })), debts: [], cotisations: [] };
  it.each(POLITE.map(([q]) => q))('%s', (q) => {
    const heard = cleanTranscript(q);
    expect(heard).not.toBe('');
    expect(parseVoice(heard, ctx).type).toBe('question');
  });
  it('une vraie opération reste une opération', () => {
    expect(parseVoice("j'ai payé 50 mille pour les funérailles de mon oncle", ctx).type).toBe('tx');
    expect(parseVoice('il fait chaud, eau 200 francs', ctx).type).not.toBe('question');
    expect(parseVoice('merci, j\'ai payé 500 de zém', ctx).type).toBe('tx');
  });
});

describe('Pito entretient la conversation', () => {
  it('« Bonjour, comment vas-tu ? » puis « Ça va, merci. »', () => {
    const first = reply('Bonjour, comment vas-tu ?');
    expect(first).toMatch(/^Bonjour Awa ! /);
    expect(first).toMatch(/Et (toi|chez toi)/);
    expect(first).toMatch(/\?$/);
    const second = reply('Ça va, merci.');
    expect(second).toMatch(/\?$/);
  });
  it('un simple bonjour appelle une réponse', () => {
    expect(reply('Bonjour', 9)).toMatch(/\?$/);
    expect(reply('Bonsoir', 23)).toMatch(/Tout va bien \?$/);
  });
});
