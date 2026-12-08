/** Pièces jointes d'une demande au service client : photo, vidéo, vocal ou PDF.
 *  Les fichiers sont privés : on les charge avec la connexion de la personne, puis on les affiche depuis la mémoire. */
import { useEffect, useState } from 'react';
import { Download, FileText, Mic } from 'lucide-react';
import { fmtDuration } from './voiceNote';

export interface TicketFileInfo { id: number; kind: 'image' | 'video' | 'audio' | 'doc'; mime: string; name: string; size: number; duration_ms?: number | null }

export const fmtSize = (n: number) => (n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} Ko` : `${(n / 1024 / 1024).toFixed(1).replace('.', ',')} Mo`);

/** Types acceptés par le serveur (il vérifie le contenu réel du fichier). */
export const ACCEPT = 'image/png,image/jpeg,image/webp,image/gif,application/pdf,video/mp4,video/webm,video/quicktime,audio/*';
export const MAX_FILES = 5;

export function Attachment({ f, load, mine }: { f: TicketFileInfo; load: (id: number) => Promise<Blob>; mine?: boolean }) {
  const [url, setUrl] = useState('');
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let alive = true;
    let made = '';
    if (f.kind === 'doc') return undefined;
    load(f.id).then((b) => { if (!alive) return; made = URL.createObjectURL(b); setUrl(made); }).catch(() => alive && setFailed(true));
    return () => { alive = false; if (made) URL.revokeObjectURL(made); };
  }, [f.id, f.kind]); // eslint-disable-line react-hooks/exhaustive-deps
  const save = async () => {
    const b = await load(f.id);
    const u = URL.createObjectURL(b);
    const a = document.createElement('a');
    a.href = u; a.download = f.name || 'fichier';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(u), 4000);
  };
  if (failed) return <p className="text-xs text-rose-500">Fichier indisponible.</p>;
  if (f.kind === 'image') {
    return url
      ? <a href={url} target="_blank" rel="noopener noreferrer" className="block overflow-hidden rounded-xl"><img src={url} alt={f.name} className="max-h-60 w-auto max-w-full rounded-xl object-cover" /></a>
      : <div className="h-32 w-44 animate-pulse rounded-xl bg-slate-200/70 dark:bg-white/10" />;
  }
  if (f.kind === 'video') {
    return url ? <video src={url} controls playsInline className="max-h-72 w-full max-w-sm rounded-xl bg-black" /> : <div className="h-40 w-64 animate-pulse rounded-xl bg-slate-200/70 dark:bg-white/10" />;
  }
  if (f.kind === 'audio') {
    return (
      <div className={`flex min-w-[240px] items-center gap-2 rounded-xl px-2 py-1.5 ${mine ? 'bg-white/15' : 'bg-slate-100 dark:bg-white/5'}`}>
        <Mic size={16} className="shrink-0 opacity-70" />
        {url ? <audio src={url} controls preload="metadata" className="h-9 w-full min-w-0" /> : <span className="text-xs opacity-70">Chargement du vocal…</span>}
        {f.duration_ms ? <span className="shrink-0 text-[11px] tabular-nums opacity-70">{fmtDuration(f.duration_ms)}</span> : null}
      </div>
    );
  }
  return (
    <button type="button" onClick={save} className={`flex items-center gap-2 rounded-xl px-3 py-2 text-left text-sm ${mine ? 'bg-white/15' : 'bg-slate-100 dark:bg-white/5'}`}>
      <FileText size={18} className="shrink-0" /><span className="min-w-0"><b className="block truncate">{f.name}</b><small className="opacity-70">PDF · {fmtSize(f.size)}</small></span><Download size={15} className="ml-1 shrink-0 opacity-70" />
    </button>
  );
}
