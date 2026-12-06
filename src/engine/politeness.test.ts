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
  ['Merci beaucoup', /plaisir|prie|De rien|remercie/],
  ['Merci beaucoup Pito', /plaisir|prie|De rien|remercie/],
  ['merci infiniment pito', /plaisir|prie|De rien|remercie/],
  ['Je te remercie', /plaisir|prie|De rien|remercie/],
  ['Que Dieu te bénisse', /plaisir|prie|De rien|remercie/],
  ['Merci mon frère', /plaisir|prie|De rien|remercie/],
  ['Ok merci', /plaisir|prie|De rien|remercie/],
  ['Bonjour', /^Bonjour Awa !/],
  ['Bonjour Pito', /^Bonjour Awa !/],
  ['Salut', /^Bonjour Awa/],
  ['Bonne arrivée', /^Bonjour Awa/],
  ['Ça va ?', /très bien|Ça va bien|Tout va bien/],
  ['Bonjour Pito, ça va ?', /^Bonjour Awa ! .*(très bien|Ça va bien|Tout va bien)/],
  ['Bonsoir, comment tu vas ?', /très bien|Ça va bien|Tout va bien/],
  ['On dit quoi ?', /très bien|Ça va bien|Tout va bien/],
  ['Ça va un peu', /Tant mieux|Dieu merci|Content/],
  ['On rend grâce à Dieu', /Tant mieux|Dieu merci|Content/],
  ['Ça va et toi ?', /Tant mieux|Dieu merci|Content/],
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
  ['Joyeux Noël', /Joyeux Noël Awa/],
  ['Bonne et heureuse année', /Santé, paix et prospérité/],
  ['Bonne fête de Tabaski', /Bonne fête/],
  ['C\'est mon anniversaire', /Joyeux anniversaire/],
  ['J\'ai eu mon concours', /Félicitations/],
  ['Amen', /Amen/],
  ['Haha', /sourire/],
  ['Attends', /attends/],
  ['Tu m\'entends ?', /je suis là/],
  ['Pito', /je t'écoute/],
  ['Super', /Parfait|Très bien|D'accord/],
  ['Non merci', /D'accord|Je reste là/],
  ['Je t\'aime', /touche|gentil/],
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
  });
});

describe('dans l\'assistant', () => {
  const L = new Ledger({ ...s, settings: { ...s.settings, userName: 'Awa Houngbo' } }, REF);
  const text = (q: string) => ask(L, q).text.join('\n');
  it('répond poliment, puis répond à la question', () => {
    expect(text('Merci beaucoup Pito')).toMatch(/plaisir|prie|De rien|remercie/);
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
});
