/** Sortie, partout dans l'app : écran noir, pastille pour y revenir, bouton et suivi de l'alerte d'urgence. */
import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Check, ChevronRight, CircleAlert, Clock, MapPin, MessageCircle, MessageSquare, Phone, ShieldAlert } from 'lucide-react';
import { clearAlert, endAlert, resumeOuting, sendAlert, setBlack, useOuting, type AlertInfo } from '../voice/outing';
import { mapLink, type Channels, type Contact, type Trust } from '../sync/alerts';
import { BlackScreen } from './BlackScreen';
import { Button, Card, cx, useUI } from './ui';

export const POLICE = '117';
const hour = (t: string | number) => new Date(t).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });

/** Ce qu'on peut dire de l'alerte en une ligne, sans jamais annoncer un envoi qui n'a pas eu lieu. */
export function alertLine(a: AlertInfo): { text: string; tone: 'ok' | 'wait' | 'bad' } {
  switch (a.step) {
    case 'sending': return { text: 'Envoi de l\'alerte…', tone: 'wait' };
    case 'waiting': return { text: 'Pas encore envoyée. On réessaie…', tone: 'bad' };
    case 'refused': return { text: 'L\'alerte n\'est pas partie', tone: 'bad' };
    case 'late': return { text: 'Cette alerte n\'est jamais partie', tone: 'bad' };
    case 'undoing': return { text: 'Annulation en cours…', tone: 'wait' };
    case 'undone': return { text: 'Alerte annulée, rien n\'est parti', tone: 'ok' };
    default: {
      const s = a.server!;
      if (s.status === 'mistake') return { text: 'Erreur signalée', tone: 'ok' };
      if (s.status === 'safe') return { text: 'Tu as dit que tu es en sécurité', tone: 'ok' };
      if (s.seen_at) return { text: `Ton contact a vu l'alerte à ${hour(s.seen_at)}`, tone: 'ok' };
      return reached(s.channels) ? { text: 'Alerte envoyée', tone: 'ok' } : { text: 'Alerte reçue par FinPilot, pas encore par ton contact', tone: 'wait' };
    }
  }
}
const reached = (c?: Channels) => c?.app?.state === 'sent' || c?.email?.state === 'sent' || c?.whatsapp?.state === 'sent';

export function OutingHost() {
  const o = useOuting(); const loc = useLocation(); const nav = useNavigate();
  useEffect(() => { void resumeOuting(); }, []);
  const line = o.alert && o.alert.step !== 'undone' ? alertLine(o.alert) : null;
  const live = o.phase === 'on' || !!line;
  return (
    <>
      {live && loc.pathname !== '/sortie' && !o.black && (
        <div className="no-print pointer-events-none fixed inset-x-0 bottom-[calc(5.25rem+max(0.75rem,env(safe-area-inset-bottom)))] z-30 px-4 lg:bottom-6 lg:left-60">
          <button onClick={() => nav('/sortie')} className={cx('pointer-events-auto mx-auto flex w-full max-w-md items-center gap-2 rounded-full px-4 py-3 text-left text-sm font-semibold text-white shadow-xl', line?.tone === 'bad' ? 'bg-rose-700' : 'bg-brand-700')}>
            <ShieldAlert size={17} className="shrink-0" /><span className="min-w-0 flex-1 truncate">{line?.text ?? (o.problem ? 'Sortie en cours, sans enregistrement' : 'Sortie en cours')}</span><ChevronRight size={16} className="shrink-0" />
          </button>
        </div>
      )}
      {o.black && o.phase === 'on' && (
        <BlackScreen label={o.problem ? 'Sans enregistrement' : 'Sortie'} onClose={() => setBlack(false)}>
          <HoldAlert alert={o.alert} />
        </BlackScreen>
      )}
    </>
  );
}

const HOLD_MS = 800;
/** Écran noir : le doigt reste posé un instant, sinon une poche déclencherait l'alerte. */
function HoldAlert({ alert }: { alert: AlertInfo | null }) {
  const t = useRef<number>(); const [held, setHeld] = useState(false);
  const stop = () => { clearTimeout(t.current); setHeld(false); };
  useEffect(() => stop, []);
  const line = alert ? alertLine(alert) : null;
  return (
    <>
      <button type="button" aria-label="Envoyer l'alerte" className={cx('relative h-36 w-36 overflow-hidden rounded-full border text-sm font-semibold', held ? 'border-rose-700 text-rose-300' : 'border-slate-800 text-slate-500')}
        onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); setHeld(true); clearTimeout(t.current); t.current = window.setTimeout(() => { setHeld(false); sendAlert(); }, HOLD_MS); }}
        onPointerUp={stop} onPointerCancel={stop} onClick={(e) => { if (e.detail === 0) sendAlert(); }}>
        <span className="absolute inset-x-0 bottom-0 bg-rose-950" style={{ height: held ? '100%' : 0, transition: held ? `height ${HOLD_MS}ms linear` : 'none' }} />
        <span className="relative">Alerte</span>
      </button>
      <p role="status" className={cx('text-sm', line?.tone === 'bad' ? 'text-rose-400' : line ? 'text-slate-400' : 'text-slate-600')}>{line?.text ?? 'Garde le doigt posé une seconde'}</p>
    </>
  );
}

/** Le bouton de la page Sortie : un appui, et tout part. */
export function AlertButton() {
  return (
    <button type="button" onClick={sendAlert} className="mx-auto flex h-48 w-48 flex-col items-center justify-center gap-2 rounded-full bg-rose-600 text-white shadow-xl shadow-rose-900/25 ring-8 ring-rose-100 transition active:scale-95 dark:ring-rose-500/15">
      <ShieldAlert size={44} /><span className="text-xl font-extrabold">Alerte</span>
    </button>
  );
}

type Row = { label: string; text: string; tone: 'ok' | 'wait' | 'bad' | 'off' };
export function channelRows(c: Channels, contact: Contact | null, ended: boolean): Row[] {
  const who = contact?.name ?? 'Ton contact';
  const rows: Row[] = [];
  const app = c.app;
  if (app?.state === 'sent') rows.push({ label: `${who}, dans FinPilot`, tone: 'ok', text: app.push === 'sent' ? 'Envoyé, avec une notification' : app.push === 'sending' ? 'Envoyé, notification en cours' : app.push === 'failed' ? 'Envoyé, mais la notification n\'est pas partie' : 'Envoyé, sans notification : visible en ouvrant FinPilot' });
  else if (app?.state === 'failed') rows.push({ label: `${who}, dans FinPilot`, tone: 'bad', text: 'Pas parti' });
  else rows.push({ label: contact ? `${who}, dans FinPilot` : 'Contact de confiance', tone: 'off', text: contact ? 'Rien envoyé : pas encore accepté' : 'Aucun contact choisi' });
  if (c.desk && !ended) rows.push({ label: 'Service client MINIYI', tone: c.desk.state === 'sent' ? 'ok' : 'bad', text: c.desk.state === 'sent' ? 'Demande urgente ouverte' : 'Pas parti' });
  const word = (s: string, ok: string): Pick<Row, 'text' | 'tone'> => (s === 'sent' ? { text: ok, tone: 'ok' } : s === 'sending' ? { text: 'Envoi en cours…', tone: 'wait' } : { text: 'Pas parti, on réessaie', tone: 'bad' });
  if (c.whatsapp && c.whatsapp.state !== 'off') rows.push({ label: `${who}, par WhatsApp`, ...word(c.whatsapp.state, 'Remis à WhatsApp') });
  if (c.email && c.email.state !== 'off') rows.push({ label: `${who}, par e-mail`, ...word(c.email.state, 'E-mail envoyé') });
  else if (c.email?.why === 'not_accepted') rows.push({ label: `${who}, par e-mail`, tone: 'off', text: 'Rien envoyé : pas encore accepté' });
  return rows;
}
const DOT = { ok: <Check size={16} className="text-emerald-600 dark:text-emerald-400" />, wait: <Clock size={16} className="text-amber-600 dark:text-amber-400" />, bad: <CircleAlert size={16} className="text-rose-600 dark:text-rose-400" />, off: <CircleAlert size={16} className="text-slate-500" /> };

export function AlertPanel({ alert: a, trust }: { alert: AlertInfo; trust: Trust | null }) {
  const ui = useUI(); const { place, lost } = useOuting();
  const contact = trust?.contact ?? null;
  const line = alertLine(a); const s = a.server;
  const active = s ? s.status === 'active' : ['sending', 'waiting', 'refused'].includes(a.step);
  const over = !active && a.step !== 'undoing';
  const text = `J'ai besoin d'aide. Appelle-moi.${place ? ` Ma position : ${mapLink(place)}` : ''}`;
  const end = (how: 'mistake' | 'safe') => endAlert(how).catch(() => ui.toast('Pas de connexion : réessaie dans un instant.', 'err'));
  return (
    <Card className={cx('mb-4 ring-2', line.tone === 'bad' ? 'ring-rose-500' : line.tone === 'wait' ? 'ring-amber-400' : 'ring-emerald-500')}>
      <h2 role="status" className="text-lg font-extrabold leading-snug">{line.text}</h2>
      {a.step === 'waiting' && <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">Pas d'internet, ou le serveur ne répond pas. L'envoi repart tout seul, garde FinPilot ouvert. Un SMS ou un appel marche sans internet.</p>}
      {a.step === 'refused' && <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">{a.why} Appelle ou écris toi-même, avec les boutons ci-dessous.</p>}
      {a.step === 'late' && <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">Tu avais appuyé à {hour(a.at)}, sans connexion.</p>}
      {s?.channels && <ul className="mt-3 space-y-2">{channelRows(s.channels, contact, !active).map((r) => (
        <li key={r.label} className="flex items-start gap-2 text-sm"><span className="mt-0.5 shrink-0">{DOT[r.tone]}</span><span className="min-w-0"><b className="font-semibold">{r.label}</b><span className="block text-slate-600 dark:text-slate-300">{r.text}</span></span></li>))}</ul>}
      {active && s && <p className="mt-3 flex items-start gap-2 text-sm text-slate-600 dark:text-slate-300"><MapPin size={16} className="mt-0.5 shrink-0" />{s.position ? `Position envoyée à ${hour(s.position.at)}${s.position.accuracy ? `, à ${Math.round(s.position.accuracy)} m près` : ''}. Elle suit tes déplacements tant que FinPilot reste ouvert.` : lost ? `Partie sans position. ${lost}` : 'Recherche de ta position…'}</p>}
      {(active || a.step === 'late') && (
        <div className="mt-4 grid grid-cols-2 gap-2">
          <a href={`tel:${POLICE}`} className={LINK}><Phone size={16} />Police {POLICE}</a>
          {contact && <a href={`tel:${contact.phone}`} className={LINK}><Phone size={16} /><span className="truncate">{contact.name}</span></a>}
          {contact && <a href={`sms:${contact.phone}?body=${encodeURIComponent(text)}`} className={LINK}><MessageSquare size={16} />SMS</a>}
          {contact && s?.channels?.whatsapp?.state !== 'sent' && <a href={`https://wa.me/${contact.phone.replace(/\D/g, '')}?text=${encodeURIComponent(text)}`} target="_blank" rel="noopener noreferrer" className={LINK}><MessageCircle size={16} />WhatsApp</a>}
        </div>
      )}
      {active && (
        <div className="mt-4 space-y-2 border-t border-slate-100 pt-4 dark:border-slate-800">
          <Button className="w-full" disabled={a.closing} onClick={() => end('safe')}>Je suis en sécurité</Button>
          <Button className="w-full" disabled={a.closing} onClick={() => end('mistake')}>C'était une erreur</Button>
          {(s || a.step === 'refused') && <Button variant="danger" className="w-full" onClick={sendAlert}>{s ? 'Relancer l\'alerte' : 'Réessayer'}</Button>}
        </div>
      )}
      {over && (
        <div className="mt-4 flex gap-2">
          {a.step === 'late' && <Button variant="danger" onClick={() => { clearAlert(); sendAlert(); }}>Envoyer maintenant</Button>}
          <Button onClick={clearAlert}>Fermer</Button>
        </div>
      )}
    </Card>
  );
}
const LINK = 'flex h-11 min-w-0 items-center justify-center gap-1.5 rounded-xl bg-white px-3 text-sm font-semibold ring-1 ring-slate-900/10 dark:bg-slate-900 dark:ring-slate-700';
