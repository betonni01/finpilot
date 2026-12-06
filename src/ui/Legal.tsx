import { useEffect, useState } from 'react';
import { Modal, Skeleton } from './ui';
import { defaultServer, getConfig, legalText, type LegalText } from '../sync/sync';
import { fmtDate } from '../engine/date';

export const LEGAL_TITLE = { terms: "Conditions d'utilisation", privacy: 'Politique de confidentialité' } as const;

/** Texte servi par le serveur (modifiable depuis l'administration), affiché en titres et paragraphes simples. */
export function LegalSheet({ kind, onClose, server }: { kind: LegalText['kind'] | null; onClose: () => void; server?: string }) {
  const [doc, setDoc] = useState<LegalText | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    if (!kind) return;
    let off = false;
    setDoc(null); setErr('');
    (async () => {
      const srv = server || (await getConfig())?.server || defaultServer();
      if (!srv) throw new Error('Serveur inconnu.');
      return legalText(srv, kind);
    })().then((d) => { if (!off) setDoc(d); }).catch(() => { if (!off) setErr('Texte indisponible pour le moment. Vérifie ta connexion internet, puis réessaie.'); });
    return () => { off = true; };
  }, [kind, server]);
  return (
    <Modal open={!!kind} onClose={onClose} title={kind ? LEGAL_TITLE[kind] : ''}>
      {err ? <p className="text-sm text-rose-600">{err}</p> : !doc ? <Skeleton rows={5} /> : (
        <article className="space-y-2 text-sm leading-relaxed text-slate-700 dark:text-slate-200">
          <p className="text-xs text-slate-500">Version {doc.version} · {fmtDate(String(doc.published_at).slice(0, 10), 'long')}</p>
          {doc.body.split(/\n+/).map((line, i) => line.startsWith('## ')
            ? <h3 key={i} className="pt-2 text-base font-bold text-slate-900 dark:text-white">{line.slice(3)}</h3>
            : line.startsWith('- ') ? <p key={i} className="pl-3">• {line.slice(2)}</p> : <p key={i}>{line}</p>)}
        </article>
      )}
    </Modal>
  );
}
