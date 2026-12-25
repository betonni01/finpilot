// Petit générateur de PDF pour les fiches, sans bibliothèque externe : texte, traits et fonds de couleur sur des pages A4.
// Les polices Helvetica sont dans tous les lecteurs PDF ; le texte est écrit en WinAnsi (accents français compris).
import { cellText, type SheetCell, type SheetDoc, type SheetTable } from '../engine/sheet';

const W = 595, H = 842, M = 40;
// Largeurs Helvetica (pour mille) des caractères 32 à 126, puis celles des lettres accentuées par leur lettre de base.
const REG = [278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584];
const BOLD = [278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 333, 333, 584, 584, 584, 611, 975, 722, 722, 722, 722, 667, 611, 778, 722, 278, 556, 722, 611, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 333, 278, 333, 584, 556, 333, 556, 611, 556, 611, 556, 333, 611, 611, 278, 278, 556, 278, 889, 611, 611, 611, 611, 389, 556, 333, 611, 556, 778, 556, 556, 500, 389, 280, 389, 584];
const WIN: Record<string, number> = { '€': 0x80, '…': 0x85, 'Œ': 0x8c, '‘': 0x91, '’': 0x92, '“': 0x93, '”': 0x94, '•': 0x95, '–': 0x96, '—': 0x97, 'œ': 0x9c };
/** Lettres des langues béninoises absentes de WinAnsi, et espaces insécables. */
const SWAP: Record<string, string> = { 'ɔ': 'o', 'Ɔ': 'O', 'ɛ': 'e', 'Ɛ': 'E', 'ɖ': 'd', 'Ɖ': 'D', 'ŋ': 'n', '−': '-', '\u00a0': ' ', '\u202f': ' ', '\u2009': ' ' };
const tidy = (s: string) => [...s.normalize('NFC')].map((c) => {
  const x = SWAP[c] ?? c, n = x.charCodeAt(0);
  if ((n >= 32 && n < 127) || (n >= 161 && n < 256) || WIN[x]) return x;
  const base = x.normalize('NFD').charAt(0), b = base.charCodeAt(0);
  return SWAP[base] ?? (b >= 32 && b < 127 ? base : '');
}).join('');
const bytes = (s: string) => [...s].map((c) => { const n = WIN[c] ?? c.charCodeAt(0); return c === '(' || c === ')' || c === '\\' ? `\\${c}` : n < 127 ? c : `\\${n.toString(8).padStart(3, '0')}`; }).join('');
export function textWidth(s: string, size: number, bold = false) {
  const t = bold ? BOLD : REG;
  let w = 0;
  for (const c of tidy(s)) { const n = c.normalize('NFD').charCodeAt(0); w += n >= 32 && n < 127 ? t[n - 32] : 700; }
  return (w * size) / 1000;
}
function wrap(s: string, width: number, size: number, bold = false): string[] {
  const out: string[] = []; let line = '';
  for (let word of tidy(s).split(' ')) {
    while (textWidth(word, size, bold) > width) { // un mot plus long que la colonne
      let k = word.length - 1; while (k > 1 && textWidth(word.slice(0, k), size, bold) > width) k--;
      if (line) { out.push(line); line = ''; }
      out.push(word.slice(0, k)); word = word.slice(k);
    }
    const next = line ? `${line} ${word}` : word;
    if (textWidth(next, size, bold) > width && line) { out.push(line); line = word; } else line = next;
  }
  out.push(line);
  return out;
}
const GREEN = '0.02 0.47 0.34', DARK = '0.06 0.09 0.16', GREY = '0.39 0.45 0.55', PALE = '0.93 0.98 0.96', LINE = '0.89 0.91 0.94';
const isNum = (c: SheetCell) => c != null && typeof c !== 'string';

export function sheetPdf(doc: SheetDoc, owner: string, made: string): Blob {
  const pages: string[][] = [];
  let y = 0;
  const add = (op: string) => pages[pages.length - 1].push(op);
  const text = (s: string, x: number, yy: number, size: number, o: { bold?: boolean; color?: string; right?: boolean } = {}) => {
    const t = tidy(s); if (!t) return;
    add(`BT /${o.bold ? 'F2' : 'F1'} ${size} Tf ${o.color ?? DARK} rg ${(o.right ? x - textWidth(t, size, o.bold) : x).toFixed(2)} ${yy.toFixed(2)} Td (${bytes(t)}) Tj ET`);
  };
  const box = (x: number, yy: number, w: number, h: number, color: string) => add(`${color} rg ${x} ${yy.toFixed(2)} ${w} ${h} re f`);
  const page = () => { pages.push([]); y = H - M; };
  page();
  for (const l of wrap(doc.title, W - 2 * M - 90, 20, true)) { text(l, M, y - 16, 20, { bold: true }); y -= 25; }
  text('FinPilot', W - M, H - M - 14, 14, { bold: true, color: GREEN, right: true });
  text([doc.sub, owner].filter(Boolean).join(' · '), M, y - 8, 10, { color: GREY }); y -= 28;
  // Totaux
  const boxH = doc.totals.length * 18 + 14;
  box(M, y - boxH, W - 2 * M, boxH, PALE);
  doc.totals.forEach(([k, v], i) => { const yy = y - 20 - i * 18; text(k, M + 12, yy, 11); text(cellText(v), W - M - 12, yy, 11, { bold: true, right: true }); });
  y -= boxH + 26;

  const table = (t: SheetTable) => {
    const S = 9, PAD = 8, max = W - 2 * M;
    const right = t.cols.map((_, i) => t.rows.some((r) => isNum(r[i])));
    const want = t.cols.map((c, i) => Math.max(textWidth(c, S, true), ...t.rows.map((r) => textWidth(cellText(r[i]), S))) + PAD * 2);
    const total = want.reduce((a, b) => a + b, 0);
    // Les nombres et les dates gardent leur place ; le texte long se partage le reste et passe à la ligne.
    const fixed = want.map((w, i) => right[i] || w <= 70);
    const rigid = want.reduce((a, w, i) => a + (fixed[i] ? w : 0), 0), soft = total - rigid;
    const cols = total <= max || !soft || rigid > max * 0.85 ? want.map((w) => (w * max) / total) : want.map((w, i) => (fixed[i] ? w : (w * (max - rigid)) / soft));
    const head = () => {
      box(M, y - 18, max, 18, GREEN);
      let x = M; t.cols.forEach((c, i) => { text(c, right[i] ? x + cols[i] - PAD : x + PAD, y - 12.5, S, { bold: true, color: '1 1 1', right: right[i] }); x += cols[i]; });
      y -= 18;
    };
    if (y < M + 90) page();
    text(t.name, M, y - 11, 13, { bold: true }); y -= 20; head();
    for (const r of t.rows) {
      const lines = r.map((c, i) => wrap(cellText(c), cols[i] - PAD * 2 + 0.5, S));
      const h = Math.max(...lines.map((l) => l.length)) * 12 + 6;
      if (y - h < M + 14) { page(); head(); }
      let x = M; lines.forEach((l, i) => { l.forEach((s, k) => text(s, right[i] ? x + cols[i] - PAD : x + PAD, y - 13 - k * 12, S, { right: right[i] })); x += cols[i]; });
      y -= h; box(M, y, max, 0.6, LINE);
    }
    y -= 22;
  };
  doc.tables.forEach(table);
  pages.forEach((_, i) => { const p = pages[i]; const save = pages.length; p.push(`BT /F1 8 Tf ${GREY} rg ${M} 24 Td (${bytes(tidy(`Fiche faite avec FinPilot le ${made}`))}) Tj ET`); const n = `${i + 1} / ${save}`; p.push(`BT /F1 8 Tf ${GREY} rg ${(W - M - textWidth(n, 8)).toFixed(2)} 24 Td (${n}) Tj ET`); });

  // ---- fichier : uniquement des octets ASCII, donc longueur du texte = position
  const objs: string[] = ['<< /Type /Catalog /Pages 2 0 R >>', `<< /Type /Pages /Kids [${pages.map((_, i) => `${5 + i * 2} 0 R`).join(' ')}] /Count ${pages.length} >>`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>', '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>'];
  pages.forEach((p, i) => { const s = p.join('\n'); objs.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${6 + i * 2} 0 R >>`, `<< /Length ${s.length} >>\nstream\n${s}\nendstream`); });
  let out = '%PDF-1.4\n'; const at: number[] = [];
  objs.forEach((o, i) => { at.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${at.map((a) => `${String(a).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return new Blob([out], { type: 'application/pdf' });
}
