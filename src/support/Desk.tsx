/** MINIYI Service Client : boîte de réception, conversation, réponses texte, vocales et fichiers. */
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import {
  AlertTriangle, ArrowLeft, Check, ChevronDown, ChevronsLeft, ChevronsRight, CircleDot, Clock, Flame, Inbox, MapPin, Phone, LogOut, Menu, MessageSquareText, Mic, Moon,
  Megaphone, PenSquare, Paperclip, RefreshCw, Search, Send, ShieldCheck, Square, StickyNote, Sun, Trash2, User, UserCheck, Users, Wrench, X, Zap,
} from 'lucide-react';
import { Badge, Button, Modal, Select, Textarea, useUI } from '../ui/ui';
import { adminApi, adminServer, clearAdminSession, teamBlob } from '../admin/session';
import { ChatThread } from '../ui/chat';
import miniyiMark from '../assets/miniyi-mark.webp';
import { Campaigns, NewMessage } from './Outreach';
import { ACCEPT, MAX_FILES, fmtSize } from '../ui/attachments';
import { fmtDuration, useVoiceNote, voiceNoteSupported, type VoiceNote } from '../ui/voiceNote';

const desk = (path: string, init: RequestInit = {}) => adminApi(`/desk${path}`, init);
const loadFile = (id: number) => teamBlob(`/support/files/${id}/`);

type Me = { id: number; email: string; name: string; role_name: string; perms: string[]; statuses: { code: string; label: string }[]; categories: { code: string; label: string }[]; products?: { code: string; name: string; active: boolean }[] };
type Counts = Record<string, number>;

const STATUS: Record<string, { label: string; tone: 'blue' | 'amber' | 'violet' | 'green' }> = {
  open: { label: 'Nouvelle', tone: 'blue' }, progress: { label: 'En cours', tone: 'amber' }, waiting: { label: 'En attente de réponse', tone: 'violet' }, resolved: { label: 'Résolue', tone: 'green' },
};
const FILTERS: { id: string; label: string; icon: typeof Inbox; q: string }[] = [
  { id: 'active', label: 'À traiter', icon: Inbox, q: 'status=active' },
  { id: 'mine', label: 'Mes demandes', icon: UserCheck, q: 'mine=1' },
  { id: 'urgent', label: 'Urgentes', icon: Flame, q: 'urgent=1' },
  { id: 'unassigned', label: 'Sans agent', icon: CircleDot, q: 'unassigned=1' },
  { id: 'open', label: 'Nouvelles', icon: Zap, q: 'status=open' },
  { id: 'waiting', label: 'En attente du client', icon: Clock, q: 'status=waiting' },
  { id: 'escalated', label: 'Chez l’équipe technique', icon: Wrench, q: 'escalated=1' },
  { id: 'resolved', label: 'Résolues', icon: Check, q: 'status=resolved' },
];
const initials = (s?: string) => (s || '?').replace(/@.*/, '').split(/[.\s_-]+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase() || '?';
const ago = (s?: string | null) => {
  if (!s) return '';
  const d = (Date.now() - new Date(s).getTime()) / 1000;
  if (d < 60) return 'à l’instant';
  if (d < 3600) return `il y a ${Math.floor(d / 60)} min`;
  if (d < 86400) return `il y a ${Math.floor(d / 3600)} h`;
  return new Date(s).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' });
};
const when = (s?: string | null) => (s ? new Date(s).toLocaleString('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '-');
const money = (n: number, c: string) => `${n.toLocaleString('fr-FR')} ${c}`;

export function Mark() {
  return <img className="desk-mark" src={miniyiMark} alt="" aria-hidden width={32} height={32} />;
}

/** Une alerte d'urgence pas encore prise en charge sonne, une fois par alerte. */
const rung = new Set<number>();
function ringFor(rows: any[]) {
  const fresh = rows.filter((t) => t.category === 'alerte' && t.status === 'open' && !rung.has(t.id));
  if (!fresh.length) return;
  fresh.forEach((t) => rung.add(t.id));
  try {
    const c = new AudioContext(); const o = c.createOscillator(); const g = c.createGain();
    o.type = 'square'; g.gain.value = 0;
    for (let i = 0; i < 6; i++) { o.frequency.setValueAtTime(i % 2 ? 660 : 990, c.currentTime + i * 0.35); g.gain.setValueAtTime(0.15, c.currentTime + i * 0.35); g.gain.setValueAtTime(0, c.currentTime + i * 0.35 + 0.28); }
    o.connect(g); g.connect(c.destination); o.start(); o.stop(c.currentTime + 2.2); o.onended = () => { c.close().catch(() => {}); };
  } catch { /* le navigateur attend un clic avant de laisser sonner */ }
}

// ------------------------------------------------------------------ boîte de réception
function Inbox_({ me, product, onCounts }: { me: Me; product: string; onCounts: (c: Counts) => void }) {
  const loc = useLocation();
  const nav = useNavigate();
  const params = new URLSearchParams(loc.search);
  const f = params.get('f') || 'active';
  const id = Number(loc.pathname.match(/^\/t\/(\d+)/)?.[1] || 0);
  const [q, setQ] = useState('');
  const [writing, setWriting] = useState(false);
  const [rows, setRows] = useState<any[] | null>(null);
  const [err, setErr] = useState('');
  const filter = FILTERS.find((x) => x.id === f) ?? FILTERS[0];
  const load = useCallback(async () => {
    try {
      const r = await desk(`/tickets/?${filter.q}${product ? `&product=${encodeURIComponent(product)}` : ''}${q.trim() ? `&q=${encodeURIComponent(q.trim())}` : ''}`);
      setRows(r.tickets); onCounts(r.counts); setErr('');
      ringFor(r.tickets);
    } catch (e) { setErr((e as Error).message); }
  }, [filter.q, q, product]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { load(); const t = window.setInterval(load, 20000); return () => window.clearInterval(t); }, [load]);
  const open = (tid: number) => nav(`/t/${tid}?f=${f}`);
  return (
    <div className={`desk-inbox${id ? ' has-open' : ''}`}>
      <section className="desk-list">
        <div className="desk-list-head">
          <div><h1>{filter.label}</h1><p>{rows ? `${rows.length} demande${rows.length > 1 ? 's' : ''}` : 'Chargement…'}</p></div>
          <div className="flex gap-1">
            <button className="admin-icon-btn" title="Écrire à un client" aria-label="Écrire à un client" onClick={() => setWriting(true)}><PenSquare size={16} /></button>
            <button className="admin-icon-btn" title="Actualiser" aria-label="Actualiser" onClick={load}><RefreshCw size={16} /></button>
          </div>
        </div>
        <NewMessage open={writing} onClose={() => setWriting(false)} onCreated={(tid) => { setWriting(false); load(); nav(`/t/${tid}?f=${f}`); }} />
        <form className="desk-search" onSubmit={(e) => { e.preventDefault(); load(); }}>
          <Search size={15} /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="E-mail, téléphone, sujet ou n°" />
          {q && <button type="button" aria-label="Effacer" onClick={() => setQ('')}><X size={14} /></button>}
        </form>
        {err && <p className="desk-err">{err}</p>}
        <div className="desk-rows">
          {rows?.map((t) => (
            <button key={t.id} className={`desk-row${t.id === id ? ' on' : ''}${t.last_from === 'user' && t.status !== 'resolved' ? ' waiting-us' : ''}`} onClick={() => open(t.id)}>
              <span className="admin-avatar-sm">{initials(t.email)}</span>
              <span className="desk-row-main">
                <span className="desk-row-top"><b>{t.email}</b><small>{ago(t.updated_at)}</small></span>
                <span className="desk-row-subject">{t.urgent && <Flame size={14} className="desk-urgent-ic" fill="currentColor" />}{t.subject}</span>
                <span className="desk-row-preview">{t.preview}</span>
                <span className="desk-row-tags">
                  <Badge tone={STATUS[t.status]?.tone ?? 'blue'}>{STATUS[t.status]?.label ?? t.status}</Badge>
                  {(me.products?.length ?? 0) > 1 && <span className="desk-tag product">{me.products?.find((x) => x.code === t.product)?.name ?? t.product}</span>}
                  <span className="desk-tag">{me.categories.find((c) => c.code === t.category)?.label ?? t.category}</span>
                  {t.escalated && <span className="desk-tag warn"><Wrench size={11} />Chez l’équipe technique</span>}
                  {t.channel === 'email' ? <span className="desk-tag">E-mail</span> : t.channel === 'web' ? <span className="desk-tag">Page contact</span> : null}
                  {t.files > 0 && <span className="desk-tag"><Paperclip size={11} />{t.files}</span>}
                  {t.assignee ? <span className="desk-tag"><User size={11} />{t.assignee.id === me.id ? 'Moi' : t.assignee.email.split('@')[0]}</span> : <span className="desk-tag warn">Sans agent</span>}
                </span>
              </span>
            </button>
          ))}
          {rows && !rows.length && <div className="desk-empty"><Inbox /><b>Rien ici</b><span>{f === 'active' ? 'Toutes les demandes sont traitées.' : 'Aucune demande dans ce filtre.'}</span></div>}
          {!rows && !err && [0, 1, 2, 3].map((i) => <div key={i} className="admin-skel" style={{ height: 92, margin: '6px 10px' }} />)}
        </div>
      </section>
      <section className="desk-conv">
        {id ? <Conversation key={id} id={id} me={me} onChanged={load} onBack={() => nav(`/?f=${f}`)} /> : (
          <div className="desk-empty big"><MessageSquareText /><b>Choisis une demande</b><span>La conversation, les vocaux et la fiche du client s’ouvrent ici.</span></div>
        )}
      </section>
    </div>
  );
}

// ------------------------------------------------------------------ conversation
function Conversation({ id, me, onChanged, onBack }: { id: number; me: Me; onChanged: () => void; onBack: () => void }) {
  const ui = useUI();
  const [t, setT] = useState<any>(null);
  const [err, setErr] = useState('');
  const [team, setTeam] = useState<any[]>([]);
  const [quick, setQuick] = useState<any[]>([]);
  const [showCustomer, setShowCustomer] = useState(false);
  const thread = useRef<HTMLDivElement>(null);
  const lastCount = useRef(0);
  const busy = useRef(false);
  const manage = me.perms.includes('desk.manage');
  const load = useCallback(async () => {
    if (busy.current) return;
    try { setT(await desk(`/tickets/${id}/`)); setErr(''); } catch (e) { setErr((e as Error).message); }
  }, [id]);
  useEffect(() => { load(); const h = window.setInterval(load, 15000); return () => window.clearInterval(h); }, [load]);
  useEffect(() => { desk('/team/').then((r) => setTeam(r.agents)).catch(() => {}); desk('/quick/').then((r) => setQuick(r.replies)).catch(() => {}); }, []);
  useEffect(() => {
    const n = t?.messages?.length ?? 0;
    if (n !== lastCount.current) { lastCount.current = n; requestAnimationFrame(() => thread.current?.scrollTo({ top: thread.current.scrollHeight })); }
  }, [t]);
  const [escalating, setEscalating] = useState(false);
  // Hauteur de la conversation choisie à la main (poignée à glisser), gardée sur cet appareil.
  const [threadH, setThreadHRaw] = useState<number | null>(() => { try { const v = Number(localStorage.getItem('miniyi.desk.threadH')); return v > 0 ? v : null; } catch { return null; } });
  const setThreadH = (v: number | null) => { setThreadHRaw(v); try { if (v) localStorage.setItem('miniyi.desk.threadH', String(Math.round(v))); else localStorage.removeItem('miniyi.desk.threadH'); } catch { /* privé */ } };
  const patch = async (body: Record<string, unknown>) => {
    try {
      setT(await desk(`/tickets/${id}/`, { method: 'PATCH', body: JSON.stringify(body) })); onChanged();
      ui.toast('product' in body ? 'Produit changé' : 'status' in body ? 'État changé' : 'assignee' in body ? (body.assignee ? 'Demande attribuée' : 'Demande sans agent') : 'urgent' in body ? (body.urgent ? 'Marquée urgente' : 'Plus urgente') : 'Demande mise à jour');
    }
    catch (e) { ui.toast((e as Error).message, 'err'); }
  };
  if (err) return <div className="desk-empty big"><AlertTriangle /><b>Demande indisponible</b><span>{err}</span></div>;
  if (!t) return <div className="desk-conv-loading"><div className="admin-skel" style={{ height: 64 }} /><div className="admin-skel" style={{ height: 280 }} /></div>;
  const assignOptions = [{ value: '', label: 'Sans agent' }, ...team.map((a) => ({ value: String(a.id), label: `${a.id === me.id ? 'Moi' : a.name || a.email} · ${a.open} en cours` }))];
  return (
    <div className={`desk-conv-wrap${threadH ? ' sized' : ''}`}>
      <header className="desk-conv-head">
        <button className="admin-icon-btn desk-back" aria-label="Retour à la liste" onClick={onBack}><ArrowLeft size={18} /></button>
        <div className="desk-conv-title">
          <h2>{t.urgent && <Flame size={17} className="desk-urgent-ic" fill="currentColor" />}{t.subject}</h2>
          <p>#{t.id} · {t.email} · {me.categories.find((c) => c.code === t.category)?.label ?? t.category} · ouverte {when(t.created_at)}</p>
        </div>
        <button className="admin-icon-btn desk-customer-btn" title="Fiche du client" aria-label="Fiche du client" onClick={() => setShowCustomer(!showCustomer)}><User size={17} /></button>
      </header>
      <div className="desk-controls">
        <label><span>État</span><Select value={t.status} onChange={(e) => patch({ status: e.target.value })} options={me.statuses.map((s) => ({ value: s.code, label: s.label }))} /></label>
        <label><span>Agent</span><Select value={t.assignee ? String(t.assignee.id) : ''} onChange={(e) => patch({ assignee: e.target.value ? Number(e.target.value) : null })} options={manage ? assignOptions : assignOptions.filter((o) => !o.value || o.value === String(me.id) || o.value === String(t.assignee?.id ?? ''))} /></label>
        {(me.products?.length ?? 0) > 1 && <label><span>Produit</span><Select value={t.product} onChange={(e) => patch({ product: e.target.value })} options={(me.products ?? []).map((x) => ({ value: x.code, label: x.name }))} /></label>}
        <button className={`desk-urgent${t.urgent ? ' on' : ''}`} aria-pressed={t.urgent} onClick={() => patch({ urgent: !t.urgent })}><Flame size={14} />{t.urgent ? 'Urgente' : 'Marquer urgente'}</button>
        {!t.escalated && <Button size="sm" variant="soft" icon={<Wrench size={14} />} onClick={() => setEscalating(true)}>Transmettre à l’équipe technique</Button>}
      </div>
      {t.alert && <AlertBox a={t.alert} />}
      <Escalations list={t.escalations ?? []} />
      <EscalateDialog open={escalating} onClose={() => setEscalating(false)} onSend={async (kind, summary) => {
        try { setT(await desk(`/tickets/${id}/escalate/`, { method: 'POST', body: JSON.stringify({ kind, summary }) })); onChanged(); ui.toast('Transmise à l’équipe technique'); return true; }
        catch (e) { ui.toast((e as Error).message, 'err'); return false; }
      }} />
      <div className="desk-conv-body">
        <div className="desk-thread-col">
          <div className="desk-thread chat" ref={thread} style={threadH ? { height: threadH, flex: 'none' } : undefined}>
            <ChatThread messages={t.messages} perspective="team" load={loadFile} customer={t.customer?.name || t.email} me={me.email} />
          </div>
          <ResizeHandle target={thread} height={threadH} onChange={setThreadH} />
          <Composer
            quick={quick}
            guest={t.customer?.guest ? { email: t.customer.email, phone: t.customer.phone } : undefined}
            onSend={async (form) => {
              busy.current = true;
              try { setT(await desk(`/tickets/${id}/`, { method: 'POST', body: form })); onChanged(); return true; }
              catch (e) { ui.toast((e as Error).message, 'err'); return false; }
              finally { busy.current = false; }
            }}
          />
        </div>
        <aside className={`desk-customer${showCustomer ? ' show' : ''}`}><Customer c={t.customer} t={t} onClose={() => setShowCustomer(false)} /></aside>
      </div>
    </div>
  );
}

/** Alerte d'urgence du mode Sortie : qui appeler et où est la personne. La position s'efface toute seule après 7 jours. */
function AlertBox({ a }: { a: any }) {
  const p = a.position;
  const state = a.status === 'active' ? 'Alerte en cours' : a.status === 'mistake' ? 'Le client signale une erreur' : 'Le client dit être en sécurité';
  return (
    <div className={`desk-alert ${a.status}`} role="alert">
      <div className="desk-alert-top"><Flame size={18} fill="currentColor" /><b>{state}</b><small>{when(a.at)}{a.presses > 1 ? ` · ${a.presses} appuis` : ''}</small></div>
      <p>{a.status === 'active' ? 'Appelle le client. S’il ne répond pas, appelle son contact, puis la police (117 au Bénin) avec la position.' : 'Appelle quand même pour vérifier : quelqu’un peut être forcé d’appuyer.'}</p>
      <div className="desk-alert-links">
        {a.phone ? <a href={`tel:${a.phone}`}><Phone size={14} />Client {a.phone}</a> : <span>Pas de numéro pour ce client</span>}
        {a.contact ? <a href={`tel:${a.contact.phone}`}><Phone size={14} />{a.contact.name} {a.contact.phone}</a> : <span>Pas de contact de confiance</span>}
        {p ? <a href={`https://www.google.com/maps/search/?api=1&query=${p.lat},${p.lon}`} target="_blank" rel="noopener noreferrer"><MapPin size={14} />Position de {new Date(p.at).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}{p.accuracy ? `, à ${Math.round(p.accuracy)} m près` : ''}</a> : <span>Position non disponible</span>}
      </div>
      <small>{a.seen_at ? `Son contact a vu l’alerte ${ago(a.seen_at)}.` : a.channels?.app?.state === 'sent' || a.channels?.email?.state === 'sent' || a.channels?.whatsapp?.state === 'sent' ? 'Son contact a reçu l’alerte, pas encore vue.' : 'Son contact n’a rien reçu : tu es le seul prévenu.'}</small>
    </div>
  );
}

const ESC_KINDS = [
  { value: 'compte', label: 'Intervention sur le compte (connexion, formule, blocage…)' },
  { value: 'paiement', label: 'Paiement ou abonnement' },
  { value: 'technique', label: 'Problème technique de l’application (bogue, écran, lenteur)' },
];

/** Suivi des transmissions dans la conversation : ce qui a été envoyé et le compte rendu de l'équipe. */
function Escalations({ list }: { list: any[] }) {
  // Réglées : repliées sur une ligne (la conversation garde la place). En cours : ouvertes.
  const [open, setOpen] = useState<Record<number, boolean>>({});
  if (!list.length) return null;
  return <div className="desk-esc-list">{list.map((e) => {
    const shown = open[e.id] ?? e.status !== 'done';
    return (
      <div key={e.id} className={`desk-esc ${e.status}${shown ? '' : ' folded'}`}>
        <button type="button" className="desk-esc-top" aria-expanded={shown} onClick={() => setOpen({ ...open, [e.id]: !shown })}>
          <Wrench size={14} /><b>{e.kind_label}</b><Badge tone={e.status === 'done' ? 'green' : e.status === 'doing' ? 'amber' : 'blue'}>{e.status_label}</Badge>
          {!shown && e.status === 'done' && <span className="desk-esc-peek">{e.resolution}</span>}
          <small>{when(e.created_at)}</small><ChevronDown size={15} className="desk-esc-chev" />
        </button>
        {shown && (e.status === 'done'
          ? <p><b>Compte rendu{e.resolved_by ? ` (${e.resolved_by.split('@')[0]})` : ''} :</b> {e.resolution}<br /><span className="desk-esc-hint">Préviens le client avec tes mots, puis marque la demande résolue.</span></p>
          : <p className="desk-esc-hint">{e.status === 'doing' ? `${e.assignee ? e.assignee.split('@')[0] : 'L’équipe'} s’en occupe. Le compte rendu arrivera ici.` : 'En attente d’un ingénieur. Le compte rendu arrivera ici et la demande remontera en tête de liste.'}</p>)}
      </div>
    );
  })}</div>;
}

/** Poignée entre la conversation et la réponse : glisser pour agrandir ou réduire la zone de lecture, double-clic pour revenir à la taille auto. */
function ResizeHandle({ target, height, onChange }: { target: React.RefObject<HTMLDivElement>; height: number | null; onChange: (v: number | null) => void }) {
  const start = (e: React.PointerEvent<HTMLDivElement>) => {
    const el = target.current;
    if (!el) return;
    e.preventDefault();
    const y0 = e.clientY;
    const h0 = el.getBoundingClientRect().height;
    const max = Math.max(240, window.innerHeight * 0.9);
    const move = (ev: PointerEvent) => onChange(Math.min(max, Math.max(140, h0 + ev.clientY - y0)));
    const up = () => { removeEventListener('pointermove', move); removeEventListener('pointerup', up); document.body.classList.remove('desk-resizing'); };
    document.body.classList.add('desk-resizing');
    addEventListener('pointermove', move);
    addEventListener('pointerup', up);
  };
  const key = (e: React.KeyboardEvent) => {
    const el = target.current;
    if (!el || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
    e.preventDefault();
    const h = el.getBoundingClientRect().height + (e.key === 'ArrowDown' ? 40 : -40);
    onChange(Math.max(140, h));
  };
  return (
    <div className="desk-resize" role="separator" aria-orientation="horizontal" aria-label="Agrandir ou réduire la conversation" tabIndex={0}
      title="Glisse pour agrandir la conversation · double-clic : taille automatique" onPointerDown={start} onDoubleClick={() => onChange(null)} onKeyDown={key}>
      <span />{height ? <button type="button" onClick={() => onChange(null)} onPointerDown={(e) => e.stopPropagation()}>Taille auto</button> : null}
    </div>
  );
}

function EscalateDialog({ open, onClose, onSend }: { open: boolean; onClose: () => void; onSend: (kind: string, summary: string) => Promise<boolean> }) {
  const [kind, setKind] = useState('compte');
  const [summary, setSummary] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (open) { setKind('compte'); setSummary(''); setBusy(false); } }, [open]);
  const left = Math.max(0, 15 - summary.trim().length);
  const go = async () => { if (left || busy) return; setBusy(true); if (await onSend(kind, summary.trim())) onClose(); else setBusy(false); };
  return (
    <Modal open={open} onClose={onClose} title="Transmettre à l’équipe technique"
      footer={<><Button variant="ghost" onClick={onClose}>Annuler</Button><Button variant="primary" icon={<Send size={14} />} disabled={!!left || busy} onClick={go}>{busy ? 'Envoi…' : 'Transmettre'}</Button></>}>
      <div className="space-y-3 text-sm">
        <p className="text-slate-600 dark:text-slate-300">L’équipe technique ne voit pas la conversation : écris ce qu’il faut faire, avec les détails utiles (téléphone utilisé, heure, message d’erreur). Son compte rendu reviendra ici.</p>
        <label className="block"><span className="mb-1 block font-semibold">Type de problème</span><Select value={kind} onChange={(e) => setKind(e.target.value)} options={ESC_KINDS} /></label>
        <label className="block"><span className="mb-1 block font-semibold">Ce qu’il faut faire</span>
          <Textarea rows={5} value={summary} maxLength={2000} onChange={(e) => setSummary(e.target.value)} autoFocus placeholder="Ex. : Le client ne peut plus se connecter depuis hier soir (« Trop de tentatives »). Il a changé de téléphone. Merci de débloquer sa connexion." />
        </label>
        {left > 0 && <p className="text-xs text-amber-600">Encore {left} caractère{left > 1 ? 's' : ''}.</p>}
      </div>
    </Modal>
  );
}

function Composer({ quick, onSend, guest }: { quick: any[]; onSend: (form: FormData) => Promise<boolean>; guest?: { email: string; phone: string } }) {
  const ui = useUI();
  const [internal, setInternal] = useState(false);
  const [text, setText] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [voice, setVoice] = useState<VoiceNote | null>(null);
  const [sending, setSending] = useState(false);
  const pick = useRef<HTMLInputElement>(null);
  const rec = useVoiceNote((n) => setVoice(n), (msg) => ui.toast(msg, 'err'));
  useEffect(() => () => { if (voice) URL.revokeObjectURL(voice.url); }, [voice]);
  const empty = !text.trim() && !files.length && !voice;
  const send = async (status?: string) => {
    if (empty || sending) return;
    const form = new FormData();
    form.set('body', text.trim());
    if (internal) form.set('internal', '1');
    if (status) form.set('status', status);
    files.forEach((f) => form.append('files', f, f.name));
    if (voice) { form.set('voice', voice.blob, voice.name); form.set('voice_ms', String(Math.round(voice.ms))); }
    setSending(true);
    const ok = await onSend(form);
    setSending(false);
    if (ok) { setText(''); setFiles([]); setVoice(null); }
  };
  return (
    <div className={`desk-composer${internal ? ' note' : ''}`}>
      <div className="desk-composer-tabs">
        <button className={!internal ? 'on' : ''} onClick={() => setInternal(false)}><Send size={13} />Répondre au client</button>
        <button className={internal ? 'on' : ''} onClick={() => setInternal(true)}><StickyNote size={13} />Note interne</button>
        {quick.length > 0 && <select className="desk-quick" value="" onChange={(e) => { const r = quick.find((x) => String(x.id) === e.target.value); if (r) setText((v) => (v ? `${v}\n${r.body}` : r.body)); }}><option value="">Réponse rapide…</option>{quick.map((r) => <option key={r.id} value={r.id}>{r.title}</option>)}</select>}
      </div>
      <Textarea rows={3} value={text} maxLength={4000} onChange={(e) => setText(e.target.value)} placeholder={internal ? 'Visible seulement par l’équipe.' : 'Ta réponse au client…'} onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) send(); }} />
      {(files.length > 0 || voice) && (
        <div className="desk-pending">
          {voice && <span className="desk-chip voice"><Mic size={13} /><audio src={voice.url} controls preload="metadata" /><small>{fmtDuration(voice.ms)}</small><button aria-label="Retirer le vocal" onClick={() => setVoice(null)}><Trash2 size={13} /></button></span>}
          {files.map((f, i) => <span key={i} className="desk-chip"><Paperclip size={13} /><b>{f.name}</b><small>{fmtSize(f.size)}</small><button aria-label="Retirer" onClick={() => setFiles(files.filter((_, j) => j !== i))}><X size={13} /></button></span>)}
        </div>
      )}
      <div className="desk-composer-bar">
        <input ref={pick} type="file" multiple accept={ACCEPT} hidden onChange={(e) => { const list = [...files, ...Array.from(e.target.files ?? [])].slice(0, MAX_FILES); setFiles(list); e.target.value = ''; }} />
        <button className="admin-icon-btn" title={guest && !internal ? 'Pas de fichier par e-mail : passe par WhatsApp' : 'Joindre une photo, une vidéo ou un PDF'} aria-label="Joindre un fichier" onClick={() => pick.current?.click()} disabled={files.length >= MAX_FILES || (!!guest && !internal)}><Paperclip size={17} /></button>
        {voiceNoteSupported() && !(guest && !internal) && (rec.recording
          ? <span className="desk-rec"><i />{fmtDuration(rec.ms)}<button onClick={rec.stop} title="Terminer"><Square size={12} />Terminer</button><button onClick={rec.cancel} title="Annuler"><X size={13} /></button></span>
          : <button className="admin-icon-btn" title="Répondre par vocal" aria-label="Enregistrer un vocal" onClick={() => { if (voice) setVoice(null); rec.start(); }}><Mic size={17} /></button>)}
        <span className="desk-hint">{guest && !internal ? (guest.email ? `Part par e-mail à ${guest.email}` : 'Pas d’e-mail : réponds sur WhatsApp') : 'Ctrl + Entrée pour envoyer'}</span>
        {!internal && <Button size="sm" variant="soft" disabled={empty || sending || rec.recording} onClick={() => send('resolved')}>Envoyer et résoudre</Button>}
        <Button size="sm" variant="primary" icon={<Send size={14} />} disabled={empty || sending || rec.recording} onClick={() => send()}>{sending ? 'Envoi…' : internal ? 'Ajouter la note' : 'Envoyer'}</Button>
      </div>
    </div>
  );
}

function Customer({ c, t, onClose }: { c: any; t: any; onClose: () => void }) {
  const nav = useNavigate();
  return (
    <div className="desk-card">
      <div className="desk-card-head"><span className="admin-avatar">{initials(c.email)}</span><div className="min-w-0"><b>{c.email}</b><small>{c.phone || 'Pas de téléphone'}{c.country ? ` · ${c.country}` : ''}</small></div><button className="admin-icon-btn desk-card-close" aria-label="Fermer" onClick={onClose}><X size={16} /></button></div>
      {c.id ? <>
        <dl className="desk-facts">
          <div><dt>Formule</dt><dd>{c.plan}{c.plan_status ? ` · ${c.plan_status === 'active' ? 'active' : c.plan_status}` : ''}</dd></div>
          <div><dt>Jusqu’au</dt><dd>{c.until ? new Date(c.until).toLocaleDateString('fr-FR') : '-'}</dd></div>
          <div><dt>Client depuis</dt><dd>{new Date(c.since).toLocaleDateString('fr-FR')}</dd></div>
          <div><dt>Dernière connexion</dt><dd>{c.last_login ? ago(c.last_login) : '-'}</dd></div>
          <div><dt>Première réponse</dt><dd>{t.first_response_at ? when(t.first_response_at) : 'Pas encore'}</dd></div>
          <div><dt>Compte</dt><dd>{c.status === 'active' ? 'Actif' : c.status}</dd></div>
        </dl>
        <h4>Derniers paiements</h4>
        {c.payments.length ? <ul className="desk-mini-list">{c.payments.map((p: any) => <li key={p.reference}><span><b>{money(p.amount, p.currency)}</b><small>{p.reference} · {when(p.at)}</small></span><Badge tone={p.status === 'succeeded' ? 'green' : p.status === 'failed' ? 'red' : 'amber'}>{p.status === 'succeeded' ? 'Confirmé' : p.status === 'failed' ? 'Échoué' : p.status === 'declared' ? 'Déclaré' : 'En attente'}</Badge></li>)}</ul> : <p className="desk-muted">Aucun paiement.</p>}
        <h4>Autres demandes</h4>
        {c.tickets.length ? <ul className="desk-mini-list">{c.tickets.map((o: any) => <li key={o.id}><button onClick={() => nav(`/t/${o.id}`)}><b>{o.subject}</b><small>#{o.id} · {ago(o.updated_at)}</small></button><Badge tone={STATUS[o.status]?.tone ?? 'blue'}>{STATUS[o.status]?.label ?? o.status}</Badge></li>)}</ul> : <p className="desk-muted">Première demande de ce client.</p>}
        <p className="desk-lock"><ShieldCheck size={13} />Le coffre du client reste chiffré : aucune opération n’est visible ici.</p>
      </> : <>
        <p className="desk-muted">{c.channel === 'email' ? 'A écrit par e-mail' : 'A écrit depuis la page contact'}, sans compte FinPilot. Tes réponses partent {c.email ? 'par e-mail' : 'seulement par WhatsApp ou téléphone'}.</p>
        <dl className="desk-facts">
          <div><dt>E-mail</dt><dd>{c.email || '-'}</dd></div>
          <div><dt>Téléphone</dt><dd>{c.phone || '-'}</dd></div>
        </dl>
        {c.phone && <a className="desk-wa" href={`https://wa.me/${c.phone.replace(/\D/g, '')}?text=${encodeURIComponent(`Bonjour ${c.name || ''}, ici le service client MINIYI au sujet de votre demande n° ${t.id}.`)}`} target="_blank" rel="noopener noreferrer">Écrire sur WhatsApp</a>}
        {c.tickets?.length > 0 && <><h4>Autres demandes</h4><ul className="desk-mini-list">{c.tickets.map((o: any) => <li key={o.id}><button onClick={() => nav(`/t/${o.id}`)}><b>{o.subject}</b><small>#{o.id} · {ago(o.updated_at)}</small></button><Badge tone={STATUS[o.status]?.tone ?? 'blue'}>{STATUS[o.status]?.label ?? o.status}</Badge></li>)}</ul></>}
      </>}
    </div>
  );
}

// ------------------------------------------------------------------ réponses rapides et équipe
function QuickReplies({ me }: { me: Me }) {
  const ui = useUI();
  const [rows, setRows] = useState<any[]>([]);
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const manage = me.perms.includes('desk.manage');
  const load = () => desk('/quick/').then((r) => setRows(r.replies)).catch((e) => ui.toast((e as Error).message, 'err'));
  useEffect(() => { load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="desk-page">
      <div className="admin-head"><p className="admin-crumb">Outils</p><h1>Réponses rapides</h1><p className="admin-sub">Des textes prêts pour les questions fréquentes. Ils s’insèrent dans la réponse, à adapter avant d’envoyer.</p></div>
      {manage && <div className="desk-card desk-form">
        <input value={title} maxLength={80} onChange={(e) => setTitle(e.target.value)} placeholder="Titre, ex. : Paiement en attente" />
        <Textarea rows={4} value={body} onChange={(e) => setBody(e.target.value)} placeholder="Le texte de la réponse." />
        <div><Button variant="primary" size="sm" disabled={!title.trim() || !body.trim()} onClick={async () => { try { const r = await desk('/quick/', { method: 'POST', body: JSON.stringify({ title, body }) }); setRows(r.replies); setTitle(''); setBody(''); ui.toast('Réponse rapide ajoutée'); } catch (e) { ui.toast((e as Error).message, 'err'); } }}>Ajouter</Button></div>
      </div>}
      <div className="desk-quick-list">
        {rows.map((r) => <div key={r.id} className="desk-card"><div className="desk-quick-top"><b>{r.title}</b>{manage && <button className="admin-icon-btn" aria-label="Supprimer" onClick={async () => { if (await ui.confirm({ title: 'Supprimer cette réponse rapide ?', text: r.title, danger: true })) { try { await desk(`/quick/${r.id}/`, { method: 'DELETE' }); ui.toast('Réponse rapide supprimée'); load(); } catch (e) { ui.toast((e as Error).message, 'err'); } } }}><Trash2 size={15} /></button>}</div><p>{r.body}</p></div>)}
        {!rows.length && <p className="desk-muted">Aucune réponse rapide pour l’instant.{manage ? '' : ' Le responsable du service client peut en ajouter.'}</p>}
      </div>
    </div>
  );
}

function Team() {
  const [rows, setRows] = useState<any[]>([]);
  useEffect(() => { desk('/team/').then((r) => setRows(r.agents)).catch(() => {}); }, []);
  return (
    <div className="desk-page">
      <div className="admin-head"><p className="admin-crumb">Outils</p><h1>Équipe</h1><p className="admin-sub">Les agents du service client et leurs demandes en cours. Les comptes se créent dans l’administration, page Rôles.</p></div>
      <div className="desk-team">{rows.map((a) => <div key={a.id} className="desk-card desk-agent"><span className="admin-avatar">{initials(a.email)}</span><div className="min-w-0"><b>{a.name || a.email}</b><small>{a.email} · {a.role_name}</small></div><span className="desk-agent-n"><b>{a.open}</b><small>en cours</small></span></div>)}</div>
    </div>
  );
}

// ------------------------------------------------------------------ cadre
export default function Desk({ initialMe }: { initialMe: Me }) {
  const loc = useLocation();
  const me = initialMe;
  const [counts, setCounts] = useState<Counts>({});
  // Produit suivi (FinPilot, Miniyi Transport…) : vide = tous. Gardé sur l'appareil.
  const products = me.products ?? [];
  const [product, setProductRaw] = useState(() => { try { return localStorage.getItem('miniyi.desk.product') ?? ''; } catch { return ''; } });
  const setProduct = (v: string) => { setProductRaw(v); try { localStorage.setItem('miniyi.desk.product', v); } catch { /* privé */ } };
  const [open, setOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(() => { try { return localStorage.getItem('miniyi.desk.collapsed') === '1'; } catch { return false; } });
  const [dark, setDark] = useState(() => { try { return localStorage.getItem('miniyi.desk.theme') === 'dark'; } catch { return false; } });
  useEffect(() => { document.documentElement.classList.toggle('dark', dark); try { localStorage.setItem('miniyi.desk.theme', dark ? 'dark' : 'light'); } catch { /* privé */ } }, [dark]);
  useEffect(() => { try { localStorage.setItem('miniyi.desk.collapsed', collapsed ? '1' : '0'); } catch { /* privé */ } }, [collapsed]);
  useEffect(() => { const n = (counts.active ?? 0); document.title = n ? `(${n}) MINIYI Service Client` : 'MINIYI Service Client'; }, [counts]);
  const out = () => clearAdminSession();
  const page = loc.pathname.startsWith('/rapides') ? 'quick' : loc.pathname.startsWith('/equipe') ? 'team' : loc.pathname.startsWith('/campagnes') ? 'campaigns' : 'inbox';
  const canCampaign = me.perms.includes('desk.campaign');
  const f = new URLSearchParams(loc.search).get('f') || 'active';
  const live = /onrender\.com/i.test(adminServer());
  const link = (to: string, active: boolean, icon: ReactNode, label: string, n?: number) => (
    <NavLink key={to} to={to} title={label} className={() => `admin-link${active ? ' active' : ''}`}>{icon}<span>{label}</span>{n ? <em className="desk-count">{n}</em> : null}</NavLink>
  );
  return (
    <div className={`admin-app desk-app${collapsed ? ' collapsed' : ''}`}>
      {open && <button className="admin-backdrop" aria-label="Fermer le menu" onClick={() => setOpen(false)} />}
      <aside className={`admin-side no-print${open ? ' open' : ''}`}>
        <div className="admin-brand">
          <Mark />
          <div className="admin-hide"><strong>MINIYI</strong><span>Service client</span></div>
          <button className="admin-collapse" aria-label={collapsed ? 'Déplier le menu' : 'Replier le menu'} onClick={() => setCollapsed(!collapsed)}>{collapsed ? <ChevronsRight size={16} /> : <ChevronsLeft size={16} />}</button>
        </div>
        <nav className="admin-nav" onClick={() => setOpen(false)}>
          <div className="admin-group"><p>Demandes</p>{FILTERS.map((x) => { const I = x.icon; return link(`/?f=${x.id}`, page === 'inbox' && f === x.id, <I />, x.label, x.id === 'resolved' ? undefined : counts[x.id]); })}</div>
          {canCampaign && <div className="admin-group"><p>Contacter</p>{link('/campagnes', page === 'campaigns', <Megaphone />, 'Campagnes')}</div>}
          <div className="admin-group"><p>Outils</p>{link('/rapides', page === 'quick', <MessageSquareText />, 'Réponses rapides')}{link('/equipe', page === 'team', <Users />, 'Équipe')}</div>
        </nav>
        <div className="admin-user"><span className="admin-avatar">{initials(me.email)}</span><div className="admin-hide"><strong>{me.name || me.email}</strong><span>{me.role_name}</span></div><button aria-label="Se déconnecter" title="Se déconnecter" onClick={out}><LogOut size={16} /></button></div>
      </aside>
      <div className="admin-column">
        <header className="admin-top no-print">
          <button className="admin-menu" aria-label="Ouvrir le menu" onClick={() => setOpen(true)}><Menu size={18} /></button>
          <div className="desk-top-title"><b>MINIYI</b>{products.length > 1
            ? <label className="desk-product"><span className="sr-only">Produit</span><select value={product} onChange={(e) => setProduct(e.target.value)} aria-label="Produit"><option value="">Tous les produits</option>{products.map((x) => <option key={x.code} value={x.code}>{x.name}{x.active ? '' : ' (arrêté)'}</option>)}</select></label>
            : <span>Demandes des clients</span>}</div>
          <div className="admin-top-right">
            <span className={`admin-env${live ? ' live' : ''}`} title={adminServer()}><i />{live ? 'Production' : 'Local'}</span>
            {counts.urgent ? <span className="admin-env desk-env-urgent"><Flame size={14} />{counts.urgent} urgente{counts.urgent > 1 ? 's' : ''}</span> : null}
            <button className="admin-icon-btn" aria-label={dark ? 'Mode clair' : 'Mode sombre'} title={dark ? 'Mode clair' : 'Mode sombre'} onClick={() => setDark(!dark)}>{dark ? <Sun size={17} /> : <Moon size={17} />}</button>
          </div>
        </header>
        <main className={page === 'inbox' ? 'desk-main' : 'admin-main'}>
          {page === 'inbox' ? <Inbox_ me={me} product={product} onCounts={setCounts} /> : <div className="admin-main-inner">{page === 'quick' ? <QuickReplies me={me} /> : page === 'campaigns' && canCampaign ? <Campaigns /> : <Team />}</div>}
        </main>
      </div>
    </div>
  );
}
