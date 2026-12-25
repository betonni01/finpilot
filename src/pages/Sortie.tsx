/** Mode Sortie : enregistrer autour de soi, sur le téléphone, et prévenir quelqu'un en un appui. */
import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { Mic, Pause, Play, Share2, Smartphone, Square, Star, Trash2, UserPlus } from 'lucide-react';
import { db } from '../db/db';
import { keepContact, keptContact, KEEP_DAYS, odb, outingBlob, removeOuting, type Outing } from '../db/outings';
import { locate, resumeOuting, setBlack, startOuting, stopOuting, useOuting } from '../voice/outing';
import { dropContact, getTrust, leaveTrust, saveContact, type Contact, type Trust } from '../sync/alerts';
import { newLoginError } from '../sync/identity';
import { AlertButton, AlertPanel } from '../ui/Outing';
import { Badge, Button, Card, download, Field, Input, Modal, PageHeader, useUI } from '../ui/ui';
import { useData } from '../state';

const len = (ms: number) => { const m = Math.floor(ms / 60000); return m < 1 ? `${Math.max(1, Math.round(ms / 1000))} s` : m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}`; };
const day = (s: string) => new Date(s).toLocaleString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

export default function Sortie() {
  const o = useOuting(); const ui = useUI();
  const sync = useLiveQuery(() => db.meta.get('sync'), []) as { access?: string } | undefined;
  const connected = !!sync?.access;
  const [trust, setTrustState] = useState<Trust | null>(null);
  const [failed, setFailed] = useState(false);
  const [edit, setEdit] = useState(false);
  // Gardé sur le téléphone : le numéro du contact reste disponible sans internet.
  const setTrust = useCallback((t: Trust) => { setTrustState(t); setFailed(false); void keepContact(t.contact).catch(() => {}); }, []);
  const load = useCallback(() => getTrust().then(setTrust).catch(async () => {
    setFailed(true);
    const kept = await keptContact<Contact>().catch(() => null);
    if (kept) setTrustState((cur) => cur ?? { contact: kept, mail_ready: false, whatsapp_ready: false, watching: [], position_days: 7 });
  }), [setTrust]);
  useEffect(() => { void resumeOuting(); }, []);
  useEffect(() => {
    if (!connected) return;
    void load();
    const t = () => { if (document.visibilityState === 'visible') void load(); };
    document.addEventListener('visibilitychange', t); return () => document.removeEventListener('visibilitychange', t);
  }, [connected, load]);
  const c = trust?.contact ?? null;
  const ready = !!(c?.app || c?.email_ok);
  const a = o.alert;
  return (
    <div className="mx-auto max-w-xl">
      <PageHeader title="Sortie" subtitle="Enregistre autour de toi et préviens quelqu'un en un appui." />
      {a ? <AlertPanel alert={a} trust={trust} /> : (
        <div className="mb-5 rounded-3xl bg-white px-4 pb-5 pt-8 text-center dark:bg-panel">
          <AlertButton />
          <p className="mx-auto mt-6 max-w-sm text-sm text-slate-600 dark:text-slate-300">
            {!connected ? <>Connecte ton compte pour que l'alerte puisse partir. <Link className="font-semibold text-brand-700 underline dark:text-brand-300" to="/parametres?tab=synchro">Me connecter</Link></>
              : ready ? <>Un appui prévient {c!.name} et le service client MINIYI, avec ta position. Sans bruit.</>
                : trust ? <>Pour l'instant, un appui prévient seulement le service client MINIYI. {c ? `${c.name} n'a pas encore accepté.` : 'Choisis ton contact ci-dessous.'}</>
                  : failed ? 'Pas de connexion pour l\'instant. Une alerte partirait dès le retour d\'internet.' : 'Chargement…'}
          </p>
          <p className="mx-auto mt-2 max-w-sm text-xs text-slate-500">Il faut internet. MINIYI n'est pas la police : en danger immédiat, <a className="font-semibold underline" href="tel:117">appelle le 117</a>.</p>
        </div>
      )}
      <Recorder />
      {connected && trust && <ContactCard c={c} failed={failed} onEdit={() => setEdit(true)} onDrop={async () => {
        if (!(await ui.confirm({ title: `Retirer ${c!.name} ?`, text: 'Cette personne ne recevra plus tes alertes.', danger: true, confirmLabel: 'Retirer' }))) return;
        try { setTrust(await dropContact()); } catch (e) { ui.toast((e as Error).message, 'err'); }
      }} />}
      <Recordings current={o.rec} />
      {trust && trust.watching.length > 0 && (
        <Card title="Ces personnes comptent sur toi" className="mb-4">
          <ul className="space-y-3">{trust.watching.map((w) => (
            <li key={w.id} className="flex items-center justify-between gap-3 text-sm"><span className="min-w-0"><b>{w.name}</b><span className="block text-slate-500">Tu reçois ses alertes</span></span>
              <Button size="sm" onClick={async () => {
                if (!(await ui.confirm({ title: `Ne plus recevoir les alertes de ${w.name} ?`, text: `${w.name} sera prévenu pour choisir quelqu'un d'autre.`, danger: true, confirmLabel: 'Arrêter' }))) return;
                try { setTrust(await leaveTrust(w.id)); } catch (e) { ui.toast((e as Error).message, 'err'); }
              }}>Arrêter</Button></li>))}</ul>
        </Card>
      )}
      {edit && trust && <ContactForm c={c} mail={trust.mail_ready} onClose={() => setEdit(false)} onSaved={(t) => { setTrust(t); setEdit(false); if (t.mail_sent === false) ui.toast('Contact enregistré, mais l\'e-mail n\'est pas parti. Vérifie l\'adresse.', 'err'); else ui.toast(t.mail_sent ? 'Contact enregistré, demande envoyée par e-mail' : 'Contact enregistré'); }} />}
    </div>
  );
}

function Recorder() {
  const o = useOuting(); const [, tick] = useState(0);
  useEffect(() => { if (o.phase !== 'on') return; const t = setInterval(() => tick((n) => n + 1), 1000); return () => clearInterval(t); }, [o.phase]);
  if (o.phase !== 'on') return (
    <Card className="mb-4" title="Enregistrer autour de moi">
      <p className="text-sm text-slate-600 dark:text-slate-300">Le son reste sur ce téléphone, chiffré. Personne d'autre ne le reçoit, même pendant une alerte.</p>
      <Button variant="primary" className="mt-4 h-14 w-full text-base" icon={<Mic size={20} />} disabled={o.phase === 'starting'} onClick={() => void startOuting()}>{o.phase === 'starting' ? 'Un instant…' : 'Démarrer la sortie'}</Button>
      <p className="mt-3 text-xs text-slate-500">N'éteins pas l'écran avec le bouton du téléphone : le micro se coupe. Touche plutôt « Écran noir ». Enregistre pour ta sécurité seulement, pas pour espionner quelqu'un.</p>
    </Card>
  );
  return (
    <Card className="mb-4">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-[15px] font-bold">Sortie en cours</h2>
        <Badge tone={o.problem ? 'red' : 'green'}>{o.problem ? 'Sans enregistrement' : <><Mic size={13} />Enregistre · {len(Date.now() - o.since)}</>}</Badge>
      </div>
      {o.problem && <p className="mt-2 text-sm text-rose-700 dark:text-rose-400">{o.problem} Le bouton d'alerte marche quand même.</p>}
      {o.lost && <p className="mt-2 text-sm text-amber-700 dark:text-amber-400">{o.lost} <button className="font-semibold underline" onClick={() => void locate(true)}>Réessayer</button></p>}
      {o.gaps > 0 && !o.problem && <p className="mt-2 text-sm text-amber-700 dark:text-amber-400">L'écran s'est éteint ou FinPilot était caché {o.gaps} fois : le son manque à ces moments.</p>}
      <Button className="mt-4 h-14 w-full text-base" variant="primary" icon={<Smartphone size={18} />} onClick={() => setBlack(true)}>Écran noir</Button>
      <Button className="mt-2 w-full" icon={<Square size={15} />} onClick={() => void stopOuting()}>Je suis rentré, arrêter</Button>
    </Card>
  );
}

function ContactCard({ c, failed, onEdit, onDrop }: { c: Contact | null; failed: boolean; onEdit: () => void; onDrop: () => void }) {
  const ui = useUI();
  if (!c) return (
    <Card title="Ton contact de confiance" className="mb-4">
      <p className="text-sm text-slate-600 dark:text-slate-300">La personne à prévenir si tu as besoin d'aide. Elle doit accepter avant de recevoir tes alertes.</p>
      <Button variant="primary" className="mt-3 w-full" icon={<UserPlus size={17} />} onClick={onEdit}>Choisir mon contact</Button>
    </Card>
  );
  const link = `${location.origin}${location.pathname}#/confiance/${encodeURIComponent(c.invite)}`;
  const text = `${c.name}, je te choisis comme contact de confiance sur FinPilot. Si j'ai besoin d'aide, tu recevras mon alerte et ma position. Ouvre ce lien pour accepter : ${link}`;
  const line = (label: string, ok: boolean, yes: string, no: string) => <li className="flex items-start justify-between gap-3 py-2 text-sm"><span className="shrink-0 font-semibold">{label}</span><span className={ok ? 'text-right text-emerald-700 dark:text-emerald-400' : 'text-right text-slate-500'}>{ok ? yes : no}</span></li>;
  return (
    <Card title="Ton contact de confiance" className="mb-4" action={<Button size="sm" onClick={onEdit} disabled={failed}>Modifier</Button>}>
      <p className="font-bold">{c.name}</p><p className="num text-sm text-slate-500">{c.phone}</p>
      <ul className="mt-2 divide-y divide-slate-100 dark:divide-slate-800">
        {line('Dans FinPilot', !!c.app, `Accepté (${c.app_name})`, 'Pas encore accepté')}
        {c.email && line('Par e-mail', !!c.email_ok, 'Accepté', 'Demande envoyée, pas encore acceptée')}
        {line('Par WhatsApp', false, '', c.whatsapp_ok ? 'Accepté, envoi automatique pas encore ouvert' : 'Envoi automatique pas encore ouvert')}
      </ul>
      {c.app && !c.app_push && <p className="mt-2 rounded-2xl bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:bg-amber-500/10 dark:text-amber-300">{c.name} n'a pas activé les notifications : l'alerte ne se verra qu'en ouvrant FinPilot. Demande-lui de les activer.</p>}
      {!c.app && <>
        <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">Envoie-lui ce lien. Il s'ouvre dans son compte FinPilot, gratuit.</p>
        <div className="mt-3 flex gap-2">
          <a className="inline-flex h-11 flex-1 items-center justify-center rounded-xl bg-brand-600 px-4 text-sm font-semibold text-white dark:bg-brand-500 dark:text-slate-950" target="_blank" rel="noopener noreferrer" href={`https://wa.me/${c.phone.replace(/\D/g, '')}?text=${encodeURIComponent(text)}`}>Envoyer sur WhatsApp</a>
          <Button onClick={() => navigator.clipboard.writeText(link).then(() => ui.toast('Lien copié')).catch(() => ui.toast('Copie impossible', 'err'))}>Copier</Button>
        </div>
      </>}
      <button className="mt-4 text-sm font-semibold text-rose-700 dark:text-rose-400" onClick={onDrop} disabled={failed}>Retirer ce contact</button>
    </Card>
  );
}

function ContactForm({ c, mail, onClose, onSaved }: { c: Contact | null; mail: boolean; onClose: () => void; onSaved: (t: Trust) => void }) {
  const { s } = useData();
  const [f, setF] = useState({ my_name: c?.my_name ?? s.settings.userName ?? '', name: c?.name ?? '', phone: c?.phone ?? '', email: c?.email ?? '' });
  const [err, setErr] = useState(''); const [busy, setBusy] = useState(false);
  const put = (k: keyof typeof f) => (e: { target: { value: string } }) => { setF({ ...f, [k]: e.target.value }); setErr(''); };
  async function save() {
    if (!f.my_name.trim() || !f.name.trim()) { setErr('Écris ton prénom et celui de ton contact.'); return; }
    const bad = f.phone.includes('@') ? 'Écris un numéro de téléphone.' : newLoginError(f.phone);
    if (bad) { setErr(bad); return; }
    setBusy(true);
    try { onSaved(await saveContact(f)); } catch (e) { setErr((e as Error).message); setBusy(false); }
  }
  return (
    <Modal open onClose={onClose} title="Contact de confiance" footer={<Button variant="primary" className="w-full" disabled={busy} onClick={() => void save()}>{busy ? 'Un instant…' : 'Enregistrer'}</Button>}>
      <div className="space-y-4">
        <Field label="Son prénom"><Input value={f.name} onChange={put('name')} maxLength={40} autoComplete="off" /></Field>
        <Field label="Son numéro de téléphone"><Input value={f.phone} onChange={put('phone')} inputMode="tel" placeholder="01 97 12 34 56" autoComplete="off" /></Field>
        {(mail || f.email) && <Field label="Son e-mail (facultatif)" hint="Reçoit aussi l'alerte par e-mail, après avoir accepté."><Input value={f.email} onChange={put('email')} type="email" autoComplete="off" /></Field>}
        <Field label="Ton prénom, tel que cette personne te connaît"><Input value={f.my_name} onChange={put('my_name')} maxLength={40} autoComplete="off" /></Field>
        {c && f.phone !== c.phone && <p className="text-sm text-slate-600 dark:text-slate-300">Avec un nouveau numéro, il faudra une nouvelle acceptation.</p>}
        {err && <p role="alert" className="text-sm font-medium text-rose-700 dark:text-rose-400">{err}</p>}
      </div>
    </Modal>
  );
}

function Recordings({ current }: { current: string | null }) {
  const rows = useLiveQuery(() => odb.outings.toArray(), []);
  const [open, setOpen] = useState<Outing | null>(null);
  const done = (rows ?? []).filter((r) => r.id !== current && r.size > 0).sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  if (!done.length) return null;
  return (
    <Card title="Enregistrements" subtitle={`Sur ce téléphone seulement. Effacés après ${KEEP_DAYS} jours, sauf ceux que tu gardes.`} pad={false} className="mb-4">
      <ul className="p-2">{done.map((r) => (
        <li key={r.id}><button onClick={() => setOpen(r)} className="flex w-full items-center justify-between gap-3 rounded-2xl px-3 py-3 text-left hover:bg-slate-50 dark:hover:bg-white/5">
          <span className="min-w-0"><span className="block text-sm font-bold">{day(r.startedAt)}</span><span className="block text-sm text-slate-500">{len(r.ms)}{r.gaps.length ? ` · son absent ${r.gaps.length} fois` : ''}</span></span>
          {r.alertAt ? <Badge tone="red">Alerte</Badge> : r.keep ? <Badge>Gardé</Badge> : <Play size={16} className="text-slate-500" />}
        </button></li>))}</ul>
      {open && <Recording r={open} onClose={() => setOpen(null)} />}
    </Card>
  );
}
function Recording({ r, onClose }: { r: Outing; onClose: () => void }) {
  const ui = useUI();
  const [blob, setBlob] = useState<Blob | null>(null); const [url, setUrl] = useState(''); const [err, setErr] = useState('');
  const [keep, setKeep] = useState(r.keep);
  useEffect(() => { let u = ''; let gone = false; outingBlob(r).then((b) => { if (gone) return; u = URL.createObjectURL(b); setBlob(b); setUrl(u); }).catch((e) => setErr((e as Error).message)); return () => { gone = true; if (u) URL.revokeObjectURL(u); }; }, [r]);
  const ext = r.mime.includes('mp4') ? 'm4a' : r.mime.includes('ogg') ? 'ogg' : 'webm';
  const d = new Date(r.startedAt); const p = (n: number) => String(n).padStart(2, '0');
  const name = `sortie-${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}-${p(d.getHours())}h${p(d.getMinutes())}.${ext}`;
  async function share() {
    if (!blob) return;
    const file = new File([blob], name, { type: r.mime });
    if (navigator.canShare?.({ files: [file] })) { try { await navigator.share({ files: [file] }); return; } catch (e) { if ((e as Error).name === 'AbortError') return; } }
    download(blob, name);
  }
  return (
    <Modal open onClose={onClose} title={day(r.startedAt)}>
      {err ? <p className="text-sm text-rose-700 dark:text-rose-400">{err}</p> : url ? <audio controls src={url} className="w-full" /> : <p className="text-sm text-slate-500">Ouverture…</p>}
      {r.gaps.length > 0 && <div className="mt-3 text-sm text-slate-600 dark:text-slate-300"><p className="flex items-center gap-1.5 font-semibold"><Pause size={14} />Son absent, écran éteint ou FinPilot caché</p><ul className="mt-1">{r.gaps.map((g) => <li key={g.from}>{new Date(g.from).toLocaleTimeString('fr-FR')} à {new Date(g.to).toLocaleTimeString('fr-FR')}</li>)}</ul></div>}
      <div className="mt-4 space-y-2">
        <Button variant="primary" className="w-full" icon={<Share2 size={16} />} disabled={!blob} onClick={() => void share()}>Partager ou télécharger</Button>
        <Button className="w-full" icon={<Star size={16} fill={keep ? 'currentColor' : 'none'} />} onClick={() => { setKeep(!keep); void odb.outings.update(r.id, { keep: !keep }); }}>{keep ? 'Gardé. Ne plus garder' : 'Garder sans limite de temps'}</Button>
        <Button className="w-full" icon={<Trash2 size={16} />} onClick={async () => { if (await ui.confirm({ title: 'Effacer cet enregistrement ?', text: 'Il ne pourra pas être retrouvé.', danger: true, confirmLabel: 'Effacer' })) { await removeOuting(r.id); onClose(); } }}>Effacer</Button>
      </div>
      <p className="mt-3 text-xs text-slate-500">Une fois partagé, le fichier n'est plus protégé par FinPilot.</p>
    </Modal>
  );
}
