import { describe, expect, it } from 'vitest';
import { prosodyOf, splitSpoken, toSpoken, voiceScore } from './speech';

describe('lecture à voix haute', () => {
  it('lit toute une réponse de plusieurs phrases, découpée en morceaux courts', () => {
    const long = Array.from({ length: 8 }, (_, i) => `Phrase numéro ${i + 1} avec quelques mots pour faire une réponse assez longue.`).join(' ');
    const parts = splitSpoken(toSpoken([long]));
    expect(parts.length).toBeGreaterThanOrEqual(4);
    expect(parts.every((p) => p.length <= 160)).toBe(true);
    expect(parts.join(' ')).toContain('Phrase numéro 8');
  });
  it('coupe une phrase sans ponctuation sur un espace', () => {
    const parts = splitSpoken('mot '.repeat(100).trim());
    expect(parts.every((p) => p.length <= 160 && !p.startsWith(' '))).toBe(true);
    expect(parts.join(' ').split(' ').length).toBe(100);
  });
  it('signale la suite à l\'écran seulement pour une réponse très longue', () => {
    expect(toSpoken(['Court.'])).not.toMatch(/suite/);
    expect(toSpoken(['Une phrase. '.repeat(120)])).toMatch(/La suite est à l'écran\.$/);
  });
});

describe('choix de la voix la plus naturelle', () => {
  const v = (name: string, lang = 'fr-FR', localService = true, voiceURI = name) => ({ name, lang, localService, voiceURI });
  it('préfère les voix neuronales et Google aux vieilles voix du système', () => {
    const list = [v('Microsoft Hortense - French (France)'), v('Google français', 'fr-FR', false), v('Microsoft Denise Online (Natural) - French (France)', 'fr-FR', false), v('Amélie', 'fr-CA'), v('eSpeak French')];
    const sorted = [...list].sort((a, b) => voiceScore(b) - voiceScore(a)).map((x) => x.name);
    expect(sorted[0]).toMatch(/Denise.*Natural/);
    expect(sorted[1]).toBe('Google français');
    expect(sorted.slice(-2)).toEqual(expect.arrayContaining(['Microsoft Hortense - French (France)', 'eSpeak French']));
  });
  it('reconnaît les voix Google d\'Android et les voix améliorées d\'iPhone', () => {
    expect(voiceScore(v('French France', 'fr-FR', true, 'fr-fr-x-frc-local'))).toBeGreaterThan(voiceScore(v('Microsoft Julie')));
    expect(voiceScore(v('Thomas (Enhanced)'))).toBeGreaterThanOrEqual(40);
  });
});

describe('rythme, pauses et intonation', () => {
  it('garde la ponctuation et dit chaque phrase séparément', () => {
    const said = toSpoken(['Ça va très bien, merci !', 'Et toi ? Ça va ?', 'Dis-moi, voudrais-tu qu\'on fasse le point sur ton budget aujourd\'hui ?']);
    expect(said).toBe("Ça va très bien, merci ! Et toi ? Ça va ? Dis-moi, voudrais-tu qu'on fasse le point sur ton budget aujourd'hui ?");
    expect(splitSpoken(said)).toEqual(['Ça va très bien, merci !', 'Et toi ?', 'Ça va ?', "Dis-moi, voudrais-tu qu'on fasse le point sur ton budget aujourd'hui ?"]);
  });
  it('ajoute un point aux lignes qui n\'en ont pas, sans doubler après ? ou !', () => {
    expect(toSpoken(['Ton solde', 'Une autre question ? 🙂', 'Bravo ! 🎉'])).toBe('Ton solde. Une autre question ? Bravo !');
  });
  it('une question monte, une alerte est plus posée, et on respire entre les phrases', () => {
    const q = prosodyOf('Et toi ?'), st = prosodyOf('Ton solde est de 5 000 francs.'), serious = prosodyOf('Attention, tu vas dépasser.', 'serious');
    expect(q.pitch).toBeGreaterThan(st.pitch);
    expect(q.pause).toBeGreaterThan(200);
    expect(serious.rate).toBeLessThan(st.rate);
    expect(prosodyOf('Euh…').pause).toBeGreaterThan(st.pause);
  });
  it('un « Oui. » isolé reste collé à la phrase suivante', () => {
    expect(splitSpoken('Oui. Ton solde est bon.')).toEqual(['Oui. Ton solde est bon.']);
  });
});

describe('mode Discret', () => {
  it('ne dit jamais un montant', async () => {
    const { hush } = await import('./speech');
    expect(hush('Awa a pris 1500 francs CFA à crédit. Je note ?')).toBe('Le détail est à l\'écran. Je note ?');
    expect(hush('2 clients te doivent 3200 francs CFA. Koffi, 2500 francs CFA. Awa, 700 francs CFA.')).toBe('Le détail est à l\'écran.');
    expect(hush('Tu as 1.500 F. C\'est noté.')).toBe('Le détail est à l\'écran. C\'est noté.');
    expect(hush('Il reste 2,50 euros ! Bravo.')).toBe('Le détail est à l\'écran. Bravo.');
    expect(hush('Course, 50 F. Noté.')).toBe('Le détail est à l\'écran. Noté.');
    expect(hush('Koffi. As-tu payé ta part ?')).toBe('Koffi. As-tu payé ta part ?');
    for (const t of ['Solde : 12 000 F', '85 %', 'moins 300 francs', '2 mille', '1 million']) expect(hush(t)).not.toMatch(/\d/);
  });
});
