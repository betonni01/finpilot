import { describe, expect, it } from 'vitest';
import { wakeAfter } from './speech';

describe('réveil par « Pito »', () => {
  it('reconnaît le nom, même mal écrit par la dictée', () => {
    for (const t of ['Pito', 'pito', 'Pitot', 'Pitaud', 'Piteau', 'pitou', 'Hé Pito', 'dis Pito']) expect(wakeAfter(t)).toBe('');
  });
  it('garde la demande dite dans la même phrase', () => {
    expect(wakeAfter('Pito, ouvre mon argent')).toBe('ouvre mon argent');
    expect(wakeAfter('Pito combien j\'ai dépensé ce mois ?')).toBe('combien j\'ai dépensé ce mois ?');
    expect(wakeAfter('hé Pitaud mode nuit')).toBe('mode nuit');
  });
  it('ignore les phrases sans le nom', () => {
    for (const t of ['petit oiseau', 'il pleut', 'pita', 'capitole', 'Pitoyable']) expect(wakeAfter(t)).toBeNull();
  });
});
