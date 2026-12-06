import { describe, expect, it } from 'vitest';
import { buildXlsx } from './xlsx';

describe('buildXlsx', () => {
  it('produit une archive ZIP lisible avec une feuille par onglet', () => {
    const z = buildXlsx([{ name: 'Opérations', rows: [{ Date: '2026-12-06', Libellé: 'Café <b>&', Montant: -1500, Pointé: true }] }, { name: 'Opérations', rows: [] }]);
    expect(z[0]).toBe(0x50); expect(z[1]).toBe(0x4b);
    const text = new TextDecoder().decode(z);
    expect(text).toContain('xl/worksheets/sheet2.xml');
    expect(text).toContain('Café &lt;b&gt;&amp;');
    expect(text).toContain('<v>-1500</v>');
    expect(text).toContain('name="Opérations 2"');
  });
});
