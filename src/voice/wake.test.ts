import { describe, expect, it } from 'vitest';
import { fixLocalWords } from '../engine/voice';
import { wakeAfter } from './speech';

describe('réveil par « Pito »', () => {
  it('reconnaît le nom, même mal écrit par la dictée', () => {
    for (const t of ['Pito', 'pito', 'Pitot', 'Pitaud', 'Piteau', 'pitou', 'Hé Pito', 'dis Pito', 'Python', 'Vito', 'piton']) expect(wakeAfter(t)).toBe('');
  });
  it('garde la demande dite dans la même phrase', () => {
    expect(wakeAfter('Pito, ouvre mon argent')).toBe('ouvre mon argent');
    expect(wakeAfter('Pito combien j\'ai dépensé ce mois ?')).toBe('combien j\'ai dépensé ce mois ?');
    expect(wakeAfter('hé Pitaud mode nuit')).toBe('mode nuit');
    expect(wakeAfter('Python, crée-moi une dette')).toBe('crée-moi une dette');
  });
  it('« Python » écrit par la dictée est corrigé dans la demande', () => {
    expect(fixLocalWords('Python crée-moi une dette')).toBe('Pito crée-moi une dette');
    expect(fixLocalWords('Bonjour, Python.')).toBe('Bonjour, Pito.');
    expect(fixLocalWords("Merci Python")).toBe('Merci Pito');
    expect(fixLocalWords('formation Python 20000 francs')).toBe('formation Python 20000 francs');
    expect(fixLocalWords("j'ai payé un cours de Python")).toBe("j'ai payé un cours de Python");
  });
  it('ignore les phrases sans le nom', () => {
    for (const t of ['petit oiseau', 'il pleut', 'pita', 'capitole', 'Pitoyable']) expect(wakeAfter(t)).toBeNull();
  });
});
