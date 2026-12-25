/** « Exporter la fiche » : PDF à montrer ou à envoyer, Excel pour refaire des calculs. */
import { useState } from 'react';
import { FileDown, FileSpreadsheet, FileText } from 'lucide-react';
import { useData } from '../state';
import { fmtDate, today } from '../engine/date';
import { cellText, cellValue, type SheetDoc } from '../engine/sheet';
import { exportSheets } from './exporters';
import { sheetPdf } from './pdf';
import { Button, download, Modal, useUI } from './ui';

export function sheetXlsx(doc: SheetDoc): Blob {
  return exportSheets([
    { name: 'Résumé', rows: [{ Fiche: doc.title, Valeur: doc.sub }, ...doc.totals.map(([k, v]) => ({ Fiche: k, Valeur: cellValue(v) }))] },
    ...doc.tables.map((t) => ({ name: t.name, rows: t.rows.map((r) => Object.fromEntries(t.cols.map((c, i) => [c, cellValue(r[i])]))) })),
  ]);
}
export function SheetModal({ doc, onClose }: { doc: SheetDoc; onClose: () => void }) {
  const { s } = useData();
  const ui = useUI();
  function out(kind: 'pdf' | 'xlsx') {
    try { download(kind === 'pdf' ? sheetPdf(doc, s.settings.userName ?? '', fmtDate(today(), 'long')) : sheetXlsx(doc), `finpilot-${doc.file}.${kind}`); ui.toast('Fiche enregistrée dans tes téléchargements'); onClose(); }
    catch { ui.toast('La fiche n\'a pas pu être créée. Réessaie.', 'err'); }
  }
  return (
    <Modal open onClose={onClose} title="Exporter la fiche">
      <div className="font-bold">{doc.title}</div><p className="text-sm text-slate-500">{doc.sub}</p>
      <dl className="mt-3 space-y-1 text-sm">{doc.totals.map(([k, v]) => <div key={k} className="flex justify-between gap-3"><dt>{k}</dt><dd className="num font-bold">{cellText(v)}</dd></div>)}</dl>
      <div className="mt-5 grid grid-cols-2 gap-3 pb-2">
        <Button variant="primary" className="h-14" icon={<FileText size={18} />} onClick={() => out('pdf')}>PDF</Button>
        <Button className="h-14" icon={<FileSpreadsheet size={18} />} onClick={() => out('xlsx')}>Excel</Button>
      </div>
    </Modal>
  );
}
export function SheetButton({ doc, className }: { doc: SheetDoc; className?: string }) {
  const [open, setOpen] = useState(false);
  return <><Button className={className} icon={<FileDown size={16} />} onClick={() => setOpen(true)}>Exporter la fiche</Button>{open && <SheetModal doc={doc} onClose={() => setOpen(false)} />}</>;
}
