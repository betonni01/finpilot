import { describe, expect, it } from 'vitest';
import { newShareSecret, openView, parseShareRef, sealView, toView } from './tontineShare';
import type { Cotisation } from './types';

const c: Cotisation = {
  id: 'c1', name: 'Amis', type: 'tontine', amount: 5000, currency: 'XOF', freq: 'monthly', startDate: '2026-01-03',
  participants: [{ id: 'a', name: 'Moi', order: 1 }, { id: 'b', name: 'Koffi', order: 2 }],
  collective: true, archived: false, createdAt: '2026-01-01T00:00:00.000Z', shareId: 'secret', shareKey: 'secret',
};

describe('suivi de tontine', () => {
  it('chiffre la grille et n\'y met pas la clé de partage', () => {
    const { key } = newShareSecret();
    const view = toView(c, [{ id: 'p', cotisationId: 'c1', participantId: 'b', period: '2026-01-03', amount: 5000, date: '2026-01-04' }], []);
    const payload = sealView(key, view);
    expect(payload).not.toContain('Koffi');
    expect(payload).not.toContain(key);
    expect(JSON.stringify(view)).not.toContain('shareKey');
    expect(openView(key, payload).payments).toEqual([{ participantId: 'b', period: '2026-01-03', amount: 5000, date: '2026-01-04' }]);
    expect(() => openView(newShareSecret().key, payload)).toThrow();
  });
  it('lit un lien de suivi', () => {
    const s = newShareSecret();
    expect(parseShareRef(`https://finpilot-pilotage.web.app/#/suivi/${s.id}/${s.key}`)).toEqual(s);
    expect(parseShareRef('pas un lien')).toBeNull();
  });
});
