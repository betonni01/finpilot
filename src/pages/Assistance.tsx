/** Contact et assistance : écrire ou parler (français ou fon) au service client MINIYI, joindre des captures, suivre ses demandes. */
import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowLeft, ChevronRight, Headphones, Mic, Paperclip, Plus, Send, Square, Trash2, X } from 'lucide-react';
import { Badge, Button, Card, Textarea, cx, useUI } from '../ui/ui';
import { api, apiBlob } from '../sync/sync';
import { ACCEPT, Attachment, MAX_FILES, fmtSize, type TicketFileInfo } from '../ui/attachments';
import { fmtDuration, useVoiceNote, voiceNoteSupported, type VoiceNote } from '../ui/voiceNote';

const STATUS: Record<string, { label: string; tone: 'blue' | 'amber' | 'violet' | 'green' }> = {
  open: { label: 'Envoyée', tone: 'blue' }, progress: { label: 'En cours', tone: 'amber' }, waiting: { label: 'Réponse reçue', tone: 'violet' }, resolved: { label: 'Résolue', tone: 'green' },
};
const loadFile = (id: number) => apiBlob(`/support/files/${id}/`);
const ago = (s: string) => {
  const d = (Date.now() - new Date(s).getTime()) / 1000;
  if (d < 60) return 'à l’instant';
  if (d < 3600) return `il y a ${Math.floor(d / 60)} min`;
  if (d < 86400) return `il y a ${Math.floor(d / 3600)} h`;
  return new Date(s).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' });
};

/** Texte, vocal et fichiers à envoyer, avec les boutons micro et trombone. */
function useDraft() {
  const ui = useUI();
  const [text, setText] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [voice, setVoice] = useState<VoiceNote | null>(null);
  const rec = useVoiceNote((n) => setVoice(n), (m) => ui.toast(m, 'err'));
  const reset = () => { setText(''); setFiles([]); setVoice(null); };
  const form = () => {
    const f = new FormData();
    f.set('body', text.trim());
    files.forEach((x) => f.append('files', x, x.name));
    if (voice) { f.set('voice', voice.blob, voice.name); f.set('voice_ms', String(Math.round(voice.ms))); }
    return f;
  };
  return { text, setText, files, setFiles, voice, setVoice, rec, reset, form, empty: !text.trim() && !files.length && !voice };
}
type Draft = ReturnType<typeof useDraft>;

function DraftTools({ d, big }: { d: Draft; big?: boolean }) {
  const pick = useRef<HTMLInputElement>(null);
  return (
    <>
      {(d.files.length > 0 || d.voice) && (
        <div className="flex flex-wrap gap-2">
          {d.voice && <div className="flex items-center gap-2 rounded-xl bg-brand-50 px-2 py-1 dark:bg-brand-500/10"><Mic size={15} className="text-brand-600" /><audio src={d.voice.url} controls preload="metadata" className="h-8 w-48" /><span className="text-xs tabular-nums text-slate-500">{fmtDuration(d.voice.ms)}</span><button aria-label="Supprimer le vocal" onClick={() => d.setVoice(null)} className="p-1 text-slate-500"><Trash2 size={15} /></button></div>}
          {d.files.map((f, i) => <div key={i} className="flex max-w-full items-center gap-2 rounded-xl bg-slate-100 px-3 py-1.5 text-xs dark:bg-white/5"><Paperclip size={13} /><span className="max-w-[160px] truncate font-semibold">{f.name}</span><span className="text-slate-500">{fmtSize(f.size)}</span><button aria-label="Retirer" onClick={() => d.setFiles(d.files.filter((_, j) => j !== i))}><X size={13} /></button></div>)}
        </div>
      )}
      <input ref={pick} type="file" multiple accept={ACCEPT} hidden onChange={(e) => { d.setFiles([...d.files, ...Array.from(e.target.files ?? [])].slice(0, MAX_FILES)); e.target.value = ''; }} />
      <div className="flex flex-wrap items-center gap-2">
        {voiceNoteSupported() && (d.rec.recording ? (
          <div className="flex h-11 items-center gap-3 rounded-2xl bg-rose-50 px-3 text-sm font-bold text-rose-600 dark:bg-rose-500/10">
            <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-rose-500" />{fmtDuration(d.rec.ms)}
            <button onClick={d.rec.stop} className="flex items-center gap-1 rounded-xl bg-white px-2.5 py-1 text-xs dark:bg-white/10"><Square size={12} />Terminer</button>
            <button onClick={d.rec.cancel} aria-label="Annuler le vocal"><X size={16} /></button>
          </div>
        ) : (
          <button onClick={() => { d.setVoice(null); d.rec.start(); }} className={cx('flex items-center gap-2 rounded-2xl bg-brand-600 font-bold text-white shadow-sm', big ? 'h-11 px-4 text-sm' : 'h-10 px-3 text-xs')}><Mic size={big ? 18 : 16} />{d.voice ? 'Refaire le vocal' : 'Parler'}</button>
        ))}
        <button onClick={() => pick.current?.click()} disabled={d.files.length >= MAX_FILES} className={cx('flex items-center gap-2 rounded-2xl bg-slate-100 font-semibold dark:bg-white/10', big ? 'h-11 px-4 text-sm' : 'h-10 px-3 text-xs')}><Paperclip size={16} />Photo, capture, PDF ou vidéo</button>
      </div>
    </>
  );
}

function NewRequest({ categories, onSent, onCancel }: { categories: { code: string; label: string }[]; onSent: (t: any) => void; onCancel: () => void }) {
  const ui = useUI();
  const d = useDraft();
  const [cat, setCat] = useState('');
  const [busy, setBusy] = useState(false);
  const send = async () => {
    if (d.empty || busy) return;
    const f = d.form();
    f.set('category', cat || 'autre');
    setBusy(true);
    try { const t = await api('/support/tickets/', { method: 'POST', body: f }); d.reset(); ui.toast('Demande envoyée. On te répond ici.'); onSent(t); }
    catch (e) { ui.toast((e as Error).message, 'err'); }
    finally { setBusy(false); }
  };
  return (
    <div className="space-y-4">
      <div>
        <p className="mb-2 text-sm font-semibold">C’est à propos de…</p>
        <div className="flex flex-wrap gap-2">{categories.map((c) => <button key={c.code} onClick={() => setCat(c.code)} className={cx('rounded-full px-3 py-1.5 text-xs font-semibold', cat === c.code ? 'bg-brand-600 text-white' : 'bg-slate-100 dark:bg-white/10')}>{c.label}</button>)}</div>
      </div>
      <div>
        <p className="mb-2 text-sm font-semibold">Explique ton souci, par écrit ou par vocal</p>
        <Textarea rows={4} maxLength={4000} value={d.text} onChange={(e) => d.setText(e.target.value)} placeholder="Ex. : j’ai payé l’abonnement avec MTN MoMo mais il n’est pas activé." />
        <p className="mt-1 text-xs text-slate-500">Tu peux parler en français ou en fon : l’équipe écoute ton vocal. Jusqu’à 3 minutes.</p>
      </div>
      <DraftTools d={d} big />
      <div className="flex flex-wrap gap-2 pt-1">
        <Button variant="primary" icon={<Send size={16} />} disabled={d.empty || busy || d.rec.recording} onClick={send}>{busy ? 'Envoi…' : 'Envoyer au service client'}</Button>
        <Button variant="ghost" onClick={onCancel}>Annuler</Button>
      </div>
      <p className="text-xs text-slate-500">Ne donne jamais ton mot de passe ni ton code : le service client ne te les demandera jamais.</p>
    </div>
  );
}

function Thread({ id, onBack, onChanged }: { id: number; onBack: () => void; onChanged: () => void }) {
  const ui = useUI();
  const d = useDraft();
  const [t, setT] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const end = useRef<HTMLDivElement>(null);
  const load = useCallback(async () => { try { setT(await api(`/support/tickets/${id}/`)); } catch (e) { ui.toast((e as Error).message, 'err'); } }, [id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { load().then(onChanged); const h = window.setInterval(load, 20000); return () => window.clearInterval(h); }, [load]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { end.current?.scrollIntoView({ block: 'nearest' }); }, [t?.messages?.length]);
  const send = async () => {
    if (d.empty || busy) return;
    setBusy(true);
    try { setT(await api(`/support/tickets/${id}/`, { method: 'POST', body: d.form() })); d.reset(); onChanged(); }
    catch (e) { ui.toast((e as Error).message, 'err'); }
    finally { setBusy(false); }
  };
  if (!t) return <div className="h-40 animate-pulse rounded-2xl bg-slate-100 dark:bg-white/5" />;
  return (
    <div className="space-y-3">
      <div className="flex items-start gap-2">
        <button onClick={onBack} aria-label="Retour à mes demandes" className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-slate-100 dark:bg-white/10"><ArrowLeft size={17} /></button>
        <div className="min-w-0 flex-1"><p className="truncate font-bold">{t.subject}</p><p className="text-xs text-slate-500">Demande n° {t.id} · {ago(t.created_at)}</p></div>
        <Badge tone={STATUS[t.status]?.tone ?? 'blue'}>{STATUS[t.status]?.label ?? t.status}</Badge>
      </div>
      <div className="max-h-[55vh] space-y-3 overflow-y-auto rounded-2xl bg-slate-50 p-3 dark:bg-white/[0.03]">
        {t.messages.map((m: any) => {
          const mine = m.from === 'user';
          return (
            <div key={m.id} className={cx('flex flex-col', mine ? 'items-end' : 'items-start')}>
              <span className="mb-1 px-1 text-[11px] font-semibold text-slate-400">{mine ? 'Toi' : 'Service client MINIYI'} · {ago(m.at)}</span>
              <div className={cx('max-w-[88%] rounded-2xl px-3 py-2 text-sm', mine ? 'rounded-tr-md bg-brand-600 text-white' : 'rounded-tl-md bg-white shadow-sm ring-1 ring-slate-200 dark:bg-white/5 dark:ring-white/10')}>
                {m.body && <p className="whitespace-pre-wrap break-words">{m.body}</p>}
                {m.files?.length > 0 && <div className={cx('flex flex-wrap gap-2', m.body && 'mt-2')}>{m.files.map((f: TicketFileInfo) => <Attachment key={f.id} f={f} load={loadFile} mine={mine} />)}</div>}
              </div>
            </div>
          );
        })}
        {t.status === 'open' && <p className="text-center text-xs text-slate-500">Bien reçu. Un membre de l’équipe va te répondre ici.</p>}
        <div ref={end} />
      </div>
      <div className="space-y-2">
        <Textarea rows={2} maxLength={4000} value={d.text} onChange={(e) => d.setText(e.target.value)} placeholder={t.status === 'resolved' ? 'Toujours un souci ? Écris ici, la demande sera rouverte.' : 'Ta réponse…'} />
        <DraftTools d={d} />
        <Button variant="primary" icon={<Send size={15} />} disabled={d.empty || busy || d.rec.recording} onClick={send}>{busy ? 'Envoi…' : 'Envoyer'}</Button>
      </div>
    </div>
  );
}

export default function Assistance() {
  const [data, setData] = useState<{ tickets: any[]; unread: number; categories: { code: string; label: string }[] } | null>(null);
  const [off, setOff] = useState(false);
  const [view, setView] = useState<'list' | 'new' | number>('list');
  const load = useCallback(async () => { try { setData(await api('/support/tickets/')); setOff(false); } catch { setOff(true); } }, []);
  useEffect(() => { load(); }, [load]);
  return (
    <Card title={<span className="flex items-center gap-2"><Headphones size={18} className="text-brand-600" />Contact et assistance</span>} subtitle="Écris ou parle au service client MINIYI, en français ou en fon. La réponse arrive ici.">
      {off ? (
        <p className="text-sm text-slate-500">Connecte ton compte en ligne (Paramètres, Synchronisation) pour écrire au service client depuis l’application. En attendant, tu peux nous joindre sur WhatsApp ou par e-mail ci-dessous.</p>
      ) : !data ? (
        <div className="h-24 animate-pulse rounded-2xl bg-slate-100 dark:bg-white/5" />
      ) : view === 'new' ? (
        <NewRequest categories={data.categories} onCancel={() => setView('list')} onSent={(t) => { load(); setView(t.id); }} />
      ) : typeof view === 'number' ? (
        <Thread id={view} onBack={() => setView('list')} onChanged={load} />
      ) : (
        <div className="space-y-3">
          <Button variant="primary" icon={<Plus size={16} />} onClick={() => setView('new')}>Nouvelle demande</Button>
          {data.tickets.length > 0 && (
            <div>
              <p className="mb-2 text-sm font-semibold">Mes demandes{data.unread ? <span className="ml-2 rounded-full bg-brand-600 px-2 py-0.5 text-xs text-white">{data.unread} nouvelle{data.unread > 1 ? 's' : ''} réponse{data.unread > 1 ? 's' : ''}</span> : null}</p>
              <ul className="divide-y divide-slate-100 overflow-hidden rounded-2xl ring-1 ring-slate-100 dark:divide-white/5 dark:ring-white/10">
                {data.tickets.map((t) => (
                  <li key={t.id}>
                    <button onClick={() => setView(t.id)} className="flex w-full items-center gap-3 px-3 py-3 text-left hover:bg-slate-50 dark:hover:bg-white/5">
                      <span className={cx('h-2.5 w-2.5 shrink-0 rounded-full', t.unread ? 'bg-brand-500' : 'bg-transparent')} />
                      <span className="min-w-0 flex-1"><b className="block truncate text-sm">{t.subject}</b><span className="block truncate text-xs text-slate-500">{t.preview || '…'}</span></span>
                      <span className="flex shrink-0 flex-col items-end gap-1"><Badge tone={STATUS[t.status]?.tone ?? 'blue'}>{STATUS[t.status]?.label ?? t.status}</Badge><small className="text-[11px] text-slate-400">{ago(t.updated_at)}</small></span>
                      <ChevronRight size={16} className="shrink-0 text-slate-400" />
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {!data.tickets.length && <p className="text-sm text-slate-500">Tu n’as encore rien demandé. Une question sur un paiement, ta formule ou ta famille ? Écris-nous ou envoie un vocal.</p>}
        </div>
      )}
    </Card>
  );
}
