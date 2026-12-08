/** MINIYI : contacter les clients. Campagnes (promotions, annonces) vers ceux qui acceptent les offres, et premier
 *  message à un client précis (une conversation s'ouvre dans son « Contact et assistance »). */
import { useEffect, useMemo, useRef, useState } from 'react';
import { Bell, Mail, Megaphone, MessageSquare, Search, Send, Smartphone, UserRound } from 'lucide-react';
import { Badge, Button, Modal, Select, Textarea, useUI } from '../ui/ui';
import { adminApi } from '../admin/session';

const desk = (path: string, init: RequestInit = {}) => adminApi(`/desk${path}`, init);
type Opt = { code: string; label: string };
type Info = { segments: Opt[]; plans: Opt[]; countries: Opt[]; links: Opt[]; limits: { title: number; body: number; sms: number; cap_hours: number; per_day: number }; history: any[] };
type Reach = { count: number; reach: { app: number; email: number; sms: number }; skipped: number; total: number };

const CHANNELS = [
  { code: 'app', label: 'Dans l’application', hint: 'notification + téléphone', icon: Bell },
  { code: 'email', label: 'E-mail', hint: 'ceux qui l’ont accepté', icon: Mail },
  { code: 'sms', label: 'SMS', hint: 'ceux qui l’ont accepté', icon: Smartphone },
] as const;
const when = (s?: string | null) => (s ? new Date(s).toLocaleString('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '');

export function Campaigns() {
  const ui = useUI();
  const [info, setInfo] = useState<Info | null>(null);
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [link, setLink] = useState('/abonnement');
  const [segment, setSegment] = useState('all');
  const [plan, setPlan] = useState('');
  const [country, setCountry] = useState('');
  const [channels, setChannels] = useState<string[]>(['app']);
  const [reach, setReach] = useState<Reach | null>(null);
  const [busy, setBusy] = useState(false);
  const load = () => desk('/campaigns/').then(setInfo).catch((e) => ui.toast((e as Error).message, 'err'));
  useEffect(() => { load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // Combien de personnes on touche vraiment, à chaque changement de cible ou de canal.
  useEffect(() => {
    let alive = true;
    const h = window.setTimeout(() => {
      desk('/campaigns/', { method: 'POST', body: JSON.stringify({ dry_run: true, segment, plan, country, channels }) }).then((r) => alive && setReach(r)).catch(() => {});
    }, 250);
    return () => { alive = false; window.clearTimeout(h); };
  }, [segment, plan, country, channels.join()]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!info?.history.some((c) => c.status === 'sending')) return undefined;
    const h = window.setInterval(load, 4000);
    return () => window.clearInterval(h);
  }, [info]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!info) return <div className="desk-page"><div className="admin-skel" style={{ height: 300 }} /></div>;
  const lim = info.limits;
  const smsTooLong = channels.includes('sms') && body.length > lim.sms;
  const ready = title.trim() && body.trim() && channels.length && reach && reach.count > 0 && !smsTooLong;
  const toggle = (c: string) => setChannels((v) => (v.includes(c) ? v.filter((x) => x !== c) : [...v, c]));
  const payload = () => ({ title: title.trim(), body: body.trim(), link, segment, plan, country, channels });
  const test = async () => {
    try { const r = await desk('/campaigns/', { method: 'POST', body: JSON.stringify({ ...payload(), test: true }) }); ui.toast(r.email ? `Essai envoyé à ${r.email} et dans ton application` : 'Essai envoyé dans ton application'); }
    catch (e) { ui.toast((e as Error).message, 'err'); }
  };
  const send = async () => {
    if (!reach) return;
    const ok = await ui.confirm({ title: `Envoyer à ${reach.count.toLocaleString('fr-FR')} client${reach.count > 1 ? 's' : ''} ?`, text: `« ${title.trim()} » par ${channels.map((c) => CHANNELS.find((x) => x.code === c)?.label.toLowerCase()).join(', ')}. Un envoi ne peut pas être annulé.` });
    if (!ok) return;
    setBusy(true);
    try { await desk('/campaigns/', { method: 'POST', body: JSON.stringify(payload()) }); ui.toast('Campagne en cours d’envoi'); setTitle(''); setBody(''); load(); }
    catch (e) { ui.toast((e as Error).message, 'err'); }
    finally { setBusy(false); }
  };
  return (
    <div className="desk-page desk-wide">
      <div className="admin-head"><p className="admin-crumb">Contacter</p><h1>Campagnes</h1><p className="admin-sub">Promotions, nouveautés, annonces. Elles partent seulement vers les clients qui acceptent les offres, et au plus une par personne toutes les {lim.cap_hours} h.</p></div>
      <div className="desk-camp">
        <div className="desk-card desk-camp-form">
          <h4>Message</h4>
          <input value={title} maxLength={lim.title} onChange={(e) => setTitle(e.target.value)} placeholder="Titre, ex. : -30 % sur la formule Famille" />
          <Textarea rows={5} value={body} maxLength={lim.body} onChange={(e) => setBody(e.target.value)} placeholder="Le message. Court et clair : ce que la personne gagne, jusqu’à quand, quoi faire." />
          <div className="desk-camp-meta"><span className={smsTooLong ? 'bad' : ''}>{body.length}/{channels.includes('sms') ? lim.sms : lim.body}{channels.includes('sms') ? ' (SMS)' : ''}</span>
            <label>Ouvre <Select value={link} onChange={(e) => setLink(e.target.value)} options={info.links.map((l) => ({ value: l.code, label: l.label }))} /></label></div>
          <h4>Pour qui</h4>
          <div className="desk-camp-row">
            <Select value={segment} onChange={(e) => setSegment(e.target.value)} options={info.segments.map((s) => ({ value: s.code, label: s.label }))} />
            <Select value={plan} onChange={(e) => setPlan(e.target.value)} options={[{ value: '', label: 'Toutes les formules' }, ...info.plans.map((s) => ({ value: s.code, label: s.label }))]} />
            <Select value={country} onChange={(e) => setCountry(e.target.value)} options={[{ value: '', label: 'Tous les pays' }, ...info.countries.map((s) => ({ value: s.code, label: s.label }))]} />
          </div>
          <h4>Par où</h4>
          <div className="desk-camp-ch">
            {CHANNELS.map((c) => { const I = c.icon; const on = channels.includes(c.code); const n = reach?.reach[c.code as 'app']; return (
              <button key={c.code} type="button" className={on ? 'on' : ''} aria-pressed={on} onClick={() => toggle(c.code)}>
                <I size={16} /><span><b>{c.label}</b><small>{n == null ? c.hint : `${n.toLocaleString('fr-FR')} joignable${n > 1 ? 's' : ''}`}</small></span>
              </button>
            ); })}
          </div>
          <div className="desk-camp-sum">
            {reach ? <p><b>{reach.count.toLocaleString('fr-FR')}</b> client{reach.count > 1 ? 's' : ''} recevront ce message{reach.skipped ? ` · ${reach.skipped} écarté${reach.skipped > 1 ? 's' : ''} (déjà une offre aujourd’hui ou compte suspendu)` : ''}.</p> : <p>Calcul…</p>}
            <div className="flex gap-2"><Button size="sm" disabled={!title.trim() || !body.trim()} onClick={test}>M’envoyer un essai</Button><Button variant="primary" size="sm" icon={<Send size={14} />} disabled={!ready || busy} onClick={send}>{busy ? 'Envoi…' : 'Envoyer'}</Button></div>
          </div>
        </div>
        <div className="desk-camp-side">
          <h4>Aperçu sur le téléphone</h4>
          <div className="desk-phone">
            <div className="desk-phone-notif"><span className="desk-phone-ic">F</span><div><b>{title.trim() || 'Titre de l’offre'}</b><p>{body.trim() || 'Le message s’affiche ici, tel que le client le lira.'}</p><small>FinPilot · maintenant</small></div></div>
          </div>
          <p className="desk-muted">Les clients choisissent dans FinPilot › Compte › Offres et nouveautés. Chaque e-mail porte un lien pour ne plus recevoir d’offres.</p>
        </div>
      </div>
      <h3 className="desk-h3">Envoyées</h3>
      <div className="desk-camp-list">
        {info.history.map((c) => (
          <div key={c.id} className="desk-card desk-camp-item">
            <div className="desk-quick-top"><b>{c.title}</b><Badge tone={c.status === 'sent' ? 'green' : c.status === 'failed' ? 'red' : 'amber'}>{c.status === 'sent' ? 'Envoyée' : c.status === 'failed' ? 'Interrompue' : 'En cours'}</Badge></div>
            <p>{c.body}</p>
            <small>{when(c.at)} · {c.by.split('@')[0]} · {c.counts?.targeted ?? 0} visé{(c.counts?.targeted ?? 0) > 1 ? 's' : ''}{c.counts?.sent ? ` · reçu : appli ${c.counts.sent.app}, e-mail ${c.counts.sent.email}, SMS ${c.counts.sent.sms}` : ''}{c.counts?.queued ? ` · ${c.counts.queued} en attente (SMS non branché)` : ''}</small>
          </div>
        ))}
        {!info.history.length && <p className="desk-muted">Aucune campagne pour l’instant.</p>}
      </div>
    </div>
  );
}

/** Écrire le premier à un client : on le trouve par e-mail ou numéro, on écrit, la conversation s'ouvre chez lui. */
export function NewMessage({ open, onClose, onCreated }: { open: boolean; onClose: () => void; onCreated: (id: number) => void }) {
  const ui = useUI();
  const [q, setQ] = useState('');
  const [found, setFound] = useState<any[]>([]);
  const [who, setWho] = useState<any | null>(null);
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { if (open) { setQ(''); setFound([]); setWho(null); setSubject(''); setBody(''); setTimeout(() => input.current?.focus(), 50); } }, [open]);
  // Recherche d'un client précis : e-mail complet, ou 8 chiffres au moins du numéro (pas de liste par morceaux).
  const complete = /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(q.trim()) || q.replace(/\D/g, '').length >= 8;
  useEffect(() => {
    if (who || !complete) { setFound([]); return undefined; }
    const h = window.setTimeout(() => desk(`/customers/?q=${encodeURIComponent(q.trim())}`).then((r) => setFound(r.customers)).catch((e) => ui.toast((e as Error).message, 'err')), 400);
    return () => window.clearTimeout(h);
  }, [q, who, complete]);
  const send = async () => {
    setBusy(true);
    try {
      const form = new FormData();
      form.set('customer', String(who.id)); form.set('subject', subject.trim()); form.set('body', body.trim());
      const t = await desk('/tickets/new/', { method: 'POST', body: form });
      ui.toast('Message envoyé'); onCreated(t.id);
    } catch (e) { ui.toast((e as Error).message, 'err'); }
    finally { setBusy(false); }
  };
  const can = useMemo(() => !!who && subject.trim() && body.trim(), [who, subject, body]);
  return (
    <Modal open={open} onClose={onClose} title="Nouveau message à un client"
      footer={<><Button onClick={onClose}>Annuler</Button><Button variant="primary" icon={<Send size={14} />} disabled={!can || busy} onClick={send}>{busy ? 'Envoi…' : 'Envoyer'}</Button></>}>
      <div className="desk-new">
        {who ? (
          <div className="desk-new-who"><span className="admin-avatar"><UserRound size={16} /></span><div><b>{who.email}</b><small>{who.phone || 'Pas de numéro'}</small></div><button type="button" className="admin-link-btn" onClick={() => setWho(null)}>Changer</button></div>
        ) : (
          <>
            <label className="desk-search"><Search size={15} /><input ref={input} value={q} onChange={(e) => setQ(e.target.value)} placeholder="E-mail complet ou numéro du client" /></label>
            <div className="desk-new-list">
              {found.map((c) => <button key={c.id} type="button" onClick={() => setWho(c)}><UserRound size={15} /><span><b>{c.email}</b><small>{c.phone || ''}</small></span></button>)}
              {complete && !found.length && <p className="desk-muted">Aucun client trouvé.</p>}
              {!complete && <p className="desk-muted">Saisis l’e-mail complet du client, ou son numéro.</p>}
            </div>
          </>
        )}
        <input className="desk-new-input" value={subject} maxLength={160} onChange={(e) => setSubject(e.target.value)} placeholder="Objet, ex. : Ton paiement du 8 décembre" />
        <Textarea rows={5} value={body} maxLength={4000} onChange={(e) => setBody(e.target.value)} placeholder="Ton message. Le client le lira dans Contact et assistance et pourra répondre par écrit ou par vocal." />
        <p className="desk-muted"><MessageSquare size={13} className="inline" /> Le client est prévenu dans l’application et par e-mail. Pour une offre à plusieurs clients, passe par Campagnes <Megaphone size={13} className="inline" />.</p>
      </div>
    </Modal>
  );
}
