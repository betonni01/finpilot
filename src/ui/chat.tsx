/** Fil de conversation façon messagerie instantanée, partagé par le service client MINIYI (vue équipe) et par
 *  « Contact et assistance » dans FinPilot (vue utilisateur).
 *  Ses propres messages à droite, ceux de l'autre partie à gauche ; chaque bulle dit qui l'a envoyée et à quelle heure ;
 *  vocaux avec lecteur intégré ; photos, vidéos et documents bien distincts. */
import { useEffect, useMemo, useRef, useState } from 'react';
import { CheckCheck, Download, FileText, Image as ImageIcon, Mic, Pause, Play, StickyNote, Video, X } from 'lucide-react';
import { fmtDuration } from './voiceNote';
import { fmtSize, type TicketFileInfo } from './attachments';
import './chat.css';

export interface ChatMessage {
  id: number; from: 'user' | 'agent'; kind?: string; body?: string; at: string; author?: string | null; internal?: boolean; files?: TicketFileInfo[];
}

type Side = 'out' | 'in' | 'note';
type Load = (id: number) => Promise<Blob>;

const hhmm = (s: string) => new Date(s).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
function dayLabel(s: string) {
  const d = new Date(s); const t = new Date();
  const start = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((start(t) - start(d)) / 86400000);
  if (diff === 0) return 'Aujourd’hui';
  if (diff === 1) return 'Hier';
  const l = d.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', ...(d.getFullYear() !== t.getFullYear() ? { year: 'numeric' } : {}) });
  return l.charAt(0).toUpperCase() + l.slice(1);
}
const dayKey = (s: string) => new Date(s).toDateString();

/**
 * perspective « team » : l'équipe à droite, le client à gauche (service client).
 * perspective « user » : la personne à droite, le service client à gauche (application).
 */
export function ChatThread({ messages, perspective, load, customer, me, footer }: {
  messages: ChatMessage[]; perspective: 'team' | 'user'; load: Load; customer?: string; me?: string; footer?: React.ReactNode;
}) {
  const rows = useMemo(() => {
    const out: ({ t: 'day'; key: string; label: string } | { t: 'event'; m: ChatMessage } | { t: 'msg'; m: ChatMessage; side: Side; who: string; first: boolean; last: boolean })[] = [];
    let prev: { day: string; who: string; side: Side; at: number } | null = null;
    // Le jour affiché se suit à part : après un événement (« état changé »…), prev repart à zéro mais le jour ne doit pas se répéter.
    let lastDay = '';
    messages.forEach((m, i) => {
      const day = dayKey(m.at);
      if (lastDay !== day) { out.push({ t: 'day', key: day, label: dayLabel(m.at) }); prev = null; lastDay = day; }
      if (m.kind === 'event') { out.push({ t: 'event', m }); prev = null; return; }
      const mine = perspective === 'team' ? m.from === 'agent' : m.from === 'user';
      const side: Side = m.internal ? 'note' : mine ? 'out' : 'in';
      const who = perspective === 'team'
        ? (m.from === 'agent' ? (m.author?.split('@')[0] || 'Équipe') : (customer || 'Client'))
        : (m.from === 'user' ? 'Toi' : 'Service client MINIYI');
      const at = new Date(m.at).getTime();
      const first = !prev || prev.who !== who || prev.side !== side || at - prev.at > 5 * 60000;
      const next = messages[i + 1];
      const nextSame = next && next.kind !== 'event' && dayKey(next.at) === day && (perspective === 'team' ? next.from === 'agent' : next.from === 'user') === mine
        && !!next.internal === !!m.internal && (next.author ?? '') === (m.author ?? '') && new Date(next.at).getTime() - at <= 5 * 60000;
      out.push({ t: 'msg', m, side, who, first, last: !nextSame });
      prev = { day, who, side, at };
    });
    return out;
  }, [messages, perspective, customer]);
  return (
    <div className="chat-list">
      {rows.map((r) => {
        if (r.t === 'day') return <div key={`d${r.key}`} className="chat-day"><span>{r.label}</span></div>;
        if (r.t === 'event') return <div key={r.m.id} className="chat-event"><span>{r.m.body}{r.m.author && perspective === 'team' ? ` · ${r.m.author.split('@')[0]}` : ''} · {hhmm(r.m.at)}</span></div>;
        // Comme WhatsApp : le nom de l'interlocuteur sur chacun de ses messages ; pas le sien sur ses propres messages
        // (sauf un collègue de l'équipe, nommé en tête de sa série).
        const colleague = perspective === 'team' && r.side === 'out' && !!r.m.author && r.m.author !== me;
        const named = r.side === 'in' || r.side === 'note' || (colleague && r.first);
        return <Bubble key={r.m.id} m={r.m} side={r.side} who={r.who} named={named} first={r.first} last={r.last} load={load} perspective={perspective} />;
      })}
      {footer}
    </div>
  );
}

function Bubble({ m, side, who, named, first, last, load, perspective }: { m: ChatMessage; side: Side; who: string; named: boolean; first: boolean; last: boolean; load: Load; perspective: 'team' | 'user' }) {
  const files = m.files ?? [];
  const media = files.filter((f) => f.kind === 'image' || f.kind === 'video');
  const others = files.filter((f) => f.kind !== 'image' && f.kind !== 'video');
  const onlyMedia = !m.body && !others.length && media.length > 0;
  const right = side !== 'in';
  return (
    <div className={`chat-row ${right ? 'right' : 'left'} ${side}${first ? ' first' : ''}${last ? ' last' : ''}`}>
      <div className={`chat-bubble${onlyMedia ? ' media-only' : ''}`}>
        {named && (
          <div className="chat-who">
            {side === 'note' && <><StickyNote size={12} />Note interne · </>}
            <b>{who}</b>
            {perspective === 'team' && side === 'in' && <em>client</em>}
            {perspective === 'team' && side !== 'in' && <em>équipe</em>}
          </div>
        )}
        {media.length > 0 && <div className={`chat-media n${Math.min(media.length, 4)}`}>{media.map((f) => <Media key={f.id} f={f} load={load} />)}</div>}
        {others.map((f) => (f.kind === 'audio' ? <VoicePlayer key={f.id} f={f} load={load} side={side} /> : <DocCard key={f.id} f={f} load={load} />))}
        {m.body && <p className="chat-text">{m.body}</p>}
        <div className="chat-foot">
          <time dateTime={m.at} title={new Date(m.at).toLocaleString('fr-FR')}>{hhmm(m.at)}</time>
          {side === 'out' && <CheckCheck size={14} aria-label="Envoyé" />}
        </div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ fichiers */
function useBlobUrl(f: TicketFileInfo, load: Load, eager = true) {
  const [url, setUrl] = useState('');
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!eager) return undefined;
    let alive = true; let made = '';
    load(f.id).then((b) => { if (!alive) return; made = URL.createObjectURL(b); setUrl(made); }).catch(() => alive && setFailed(true));
    return () => { alive = false; if (made) URL.revokeObjectURL(made); };
  }, [f.id, eager]); // eslint-disable-line react-hooks/exhaustive-deps
  return { url, failed };
}

function Media({ f, load }: { f: TicketFileInfo; load: Load }) {
  const { url, failed } = useBlobUrl(f, load);
  const [zoom, setZoom] = useState(false);
  const isVideo = f.kind === 'video';
  const tag = <span className="chat-tag">{isVideo ? <Video size={12} /> : <ImageIcon size={12} />}{isVideo ? 'Vidéo' : 'Photo'}</span>;
  if (failed) return <div className="chat-media-item missing">{tag}<span>Fichier indisponible</span></div>;
  if (!url) return <div className="chat-media-item loading">{tag}</div>;
  return (
    <div className="chat-media-item">
      {isVideo
        ? <video src={url} controls playsInline preload="metadata" />
        : <button type="button" onClick={() => setZoom(true)} aria-label={`Agrandir la photo ${f.name}`}><img src={url} alt={f.name} /></button>}
      {tag}
      {zoom && (
        <div className="chat-zoom" role="dialog" aria-label={f.name} onClick={() => setZoom(false)}>
          <img src={url} alt={f.name} />
          <button type="button" aria-label="Fermer"><X size={20} /></button>
        </div>
      )}
    </div>
  );
}

function DocCard({ f, load }: { f: TicketFileInfo; load: Load }) {
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try {
      const u = URL.createObjectURL(await load(f.id));
      const a = document.createElement('a'); a.href = u; a.download = f.name || 'document';
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(u), 4000);
    } finally { setBusy(false); }
  };
  const ext = (f.name.split('.').pop() || 'pdf').slice(0, 4).toUpperCase();
  return (
    <button type="button" className="chat-doc" onClick={save} disabled={busy} title="Télécharger">
      <span className="chat-doc-ic"><FileText size={18} /><small>{ext}</small></span>
      <span className="chat-doc-txt"><b>{f.name}</b><small>Document · {fmtSize(f.size)}</small></span>
      <span className="chat-doc-dl"><Download size={16} /></span>
    </button>
  );
}

/* ------------------------------------------------------------------ lecteur vocal */
// Un seul vocal joue à la fois, comme dans une messagerie.
const PLAYING = new EventTarget();
const SPEEDS = [1, 1.5, 2];

/** Barres d'onde fixes pour un vocal donné (le serveur ne garde que le son : on dessine une forme stable). */
function bars(seed: number, n = 34) {
  let x = seed * 9301 + 49297;
  return Array.from({ length: n }, (_, i) => {
    x = (x * 9301 + 49297) % 233280;
    const r = x / 233280;
    const env = Math.sin((i / (n - 1)) * Math.PI) * 0.55 + 0.45;
    return Math.max(0.18, Math.min(1, env * (0.45 + r * 0.75)));
  });
}

export function VoicePlayer({ f, load, side }: { f: TicketFileInfo; load: Load; side: Side }) {
  const audio = useRef<HTMLAudioElement>(null);
  const [src, setSrc] = useState('');
  const [failed, setFailed] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [pos, setPos] = useState(0); // secondes
  const [speed, setSpeed] = useState(1);
  const [loading, setLoading] = useState(false);
  const total = Math.max(0.5, (f.duration_ms ?? 0) / 1000 || 0);
  const [dur, setDur] = useState(total);
  const wave = useMemo(() => bars(f.id), [f.id]);
  useEffect(() => () => { if (src) URL.revokeObjectURL(src); }, [src]);
  useEffect(() => {
    const stop = (e: Event) => { if ((e as CustomEvent).detail !== f.id) audio.current?.pause(); };
    PLAYING.addEventListener('play', stop);
    return () => PLAYING.removeEventListener('play', stop);
  }, [f.id]);
  const ensure = async () => {
    if (src) return src;
    setLoading(true);
    try { const u = URL.createObjectURL(await load(f.id)); setSrc(u); return u; }
    catch { setFailed(true); return ''; }
    finally { setLoading(false); }
  };
  const toggle = async () => {
    const a = audio.current; if (!a) return;
    if (playing) { a.pause(); return; }
    const u = await ensure(); if (!u) return;
    if (a.src !== u) { a.src = u; a.currentTime = pos; }
    a.playbackRate = speed;
    PLAYING.dispatchEvent(new CustomEvent('play', { detail: f.id }));
    a.play().catch(() => setFailed(true));
  };
  const seek = async (ratio: number) => {
    const t = Math.max(0, Math.min(1, ratio)) * dur;
    setPos(t);
    const a = audio.current; if (!a) return;
    const u = await ensure(); if (!u) return;
    if (a.src !== u) a.src = u;
    a.currentTime = t;
  };
  const ratio = dur ? Math.min(1, pos / dur) : 0;
  const onBar = (e: React.PointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    seek((e.clientX - r.left) / r.width);
  };
  return (
    <div className={`chat-voice ${side}${playing ? ' playing' : ''}`}>
      <span className="chat-voice-av"><Mic size={15} /></span>
      <button type="button" className="chat-voice-play" onClick={toggle} aria-label={playing ? 'Mettre en pause' : 'Écouter le vocal'} disabled={failed}>
        {loading ? <span className="chat-spin" /> : playing ? <Pause size={18} fill="currentColor" /> : <Play size={18} fill="currentColor" />}
      </button>
      <div className="chat-voice-mid">
        <div
          className="chat-wave" role="slider" tabIndex={0} aria-label="Position dans le vocal"
          aria-valuemin={0} aria-valuemax={Math.round(dur)} aria-valuenow={Math.round(pos)} aria-valuetext={`${fmtDuration(pos * 1000)} sur ${fmtDuration(dur * 1000)}`}
          onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); onBar(e); }}
          onPointerMove={(e) => { if (e.buttons) onBar(e); }}
          onKeyDown={(e) => { if (e.key === 'ArrowRight') seek((pos + 2) / dur); if (e.key === 'ArrowLeft') seek((pos - 2) / dur); if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); toggle(); } }}
        >
          {wave.map((h, i) => <i key={i} style={{ height: `${h * 100}%` }} className={(i + 0.5) / wave.length <= ratio ? 'on' : ''} />)}
          <span className="chat-wave-dot" style={{ left: `${ratio * 100}%` }} />
        </div>
        <div className="chat-voice-info">
          <span>{failed ? 'Vocal indisponible' : fmtDuration((playing || pos > 0 ? pos : dur) * 1000)}</span>
          <button type="button" className="chat-speed" onClick={() => { const n = SPEEDS[(SPEEDS.indexOf(speed) + 1) % SPEEDS.length]; setSpeed(n); if (audio.current) audio.current.playbackRate = n; }} aria-label="Vitesse de lecture">{speed}×</button>
        </div>
      </div>
      <audio
        ref={audio} preload="none" hidden
        onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)}
        onEnded={() => { setPlaying(false); setPos(0); }}
        onTimeUpdate={(e) => setPos(e.currentTarget.currentTime)}
        onLoadedMetadata={(e) => { const d = e.currentTarget.duration; if (Number.isFinite(d) && d > 0) setDur(d); }}
        onError={() => { if (src) setFailed(true); }}
      />
    </div>
  );
}
