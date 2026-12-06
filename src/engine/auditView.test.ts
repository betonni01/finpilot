import { describe, expect, it } from 'vitest';
import { auditRows, stripSecrets } from './auditView';

const ctx = {
  name: (t: string, id: string) => ({ 'accounts:a1': 'MTN MoMo', 'accounts:a2': 'Espèces', 'categories:c1': 'Courses' } as Record<string, string>)[`${t}:${id}`],
  accCur: (id?: string | null) => (id ? 'XOF' : undefined),
  main: 'XOF',
};

describe('journal lisible', () => {
  it('modification : seulement ce qui a changé, en mots', () => {
    const rows = auditRows({ action: 'update', before: { id: 'x', amount: 5000, accountId: 'a1', label: 'Riz', updatedAt: '1' }, after: { id: 'x', amount: 7500, accountId: 'a2', label: 'Riz', updatedAt: '2' } }, ctx);
    expect(rows[0].label).toBe('Montant');
    expect(rows[0].after).toMatch(/7.500/);
    expect(rows.map((r) => r.label)).toEqual(['Montant', 'Compte']);
    expect(rows[1]).toEqual({ label: 'Compte', before: 'MTN MoMo', after: 'Espèces' });
  });
  it('création : valeurs utiles, sans identifiants ni secrets', () => {
    const rows = auditRows({ action: 'create', after: { id: 'x', kind: 'expense', categoryId: 'c1', shareKey: 'SECRET', pinHash: 'abc', createdAt: 'z', archived: false } }, ctx);
    expect(rows).toEqual([{ label: 'Type', after: 'Dépense' }, { label: 'Catégorie', after: 'Courses' }, { label: 'Archivé', after: 'Non' }]);
    expect(JSON.stringify(rows)).not.toMatch(/SECRET|abc/);
  });
  it('les secrets ne sont pas gardés dans le journal', () => {
    expect(stripSecrets({ id: 'main', theme: 'dark', pinHash: 'h', pinSalt: 's', shareKey: 'k', blob: new Blob(['x']) })).toEqual({ id: 'main', theme: 'dark', blob: '[fichier]' });
  });
});
