import { useCallback, useEffect, useState } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import { Bell, CreditCard, Database, FileBarChart, Globe, Landmark, LayoutDashboard, LifeBuoy, Menu, ScrollText, Settings, Shield, SlidersHorizontal, Ticket, TriangleAlert, Users, Wallet } from 'lucide-react';
import { Badge, Button, Card, Empty, Field, Input, Select, Stat, Table, Textarea, td, useUI } from '../../ui/ui';
import { adminApi, clearAdminSession, downloadReport, pilot, rememberMfa } from '../../admin/session';
import { AuthenticatorQr } from '../../admin/Authenticator';

const NAV = [
  ['tableau', 'Tableau de bord'], ['utilisateurs', 'Utilisateurs'], ['abonnements', 'Abonnements'], ['paiements', 'Paiements'],
  ['prestataires', 'Prestataires'], ['pays', 'Pays et devises'], ['fonctions', 'Fonctions'], ['notifications', 'Notifications'],
  ['support', 'Support'], ['roles', 'Rôles'], ['journal', 'Journal'], ['incidents', 'Incidents'],
  ['parametres', 'Paramètres'], ['rapports', 'Rapports'], ['sauvegardes', 'Sauvegardes'], ['invitations', 'Invitations'],
] as const;
const GROUPS: { label: string; ids: string[] }[] = [
  { label: 'Opérations', ids: ['tableau', 'utilisateurs', 'abonnements', 'paiements', 'invitations'] },
  { label: 'Offre', ids: ['prestataires', 'pays', 'fonctions'] },
  { label: 'Communication', ids: ['notifications', 'support'] },
  { label: 'Contrôle', ids: ['roles', 'journal', 'incidents', 'rapports', 'sauvegardes', 'parametres'] },
];
const LABEL = Object.fromEntries(NAV) as Record<string, string>;
const ICONS: Record<string, typeof Shield> = {
  tableau: LayoutDashboard, utilisateurs: Users, abonnements: CreditCard, paiements: Wallet, invitations: Ticket,
  prestataires: Landmark, pays: Globe, fonctions: SlidersHorizontal, notifications: Bell, support: LifeBuoy,
  roles: Shield, journal: ScrollText, incidents: TriangleAlert, rapports: FileBarChart, sauvegardes: Database, parametres: Settings,
};
const when = (s?: string | null) => (s ? new Date(s).toLocaleString('fr-FR') : '-');

function usePilot(path: string) {
  const [data, setData] = useState<any>(null);
  const [err, setErr] = useState('');
  const load = useCallback(async () => {
    try { setData(await pilot(path)); setErr(''); }
    catch (e) { setErr((e as Error).message); setData(null); }
  }, [path]);
  useEffect(() => { load(); }, [load]);
  return { data, err, load };
}

function MfaBox({ onReady }: { onReady: () => void }) {
  const ui = useUI();
  const [secret, setSecret] = useState('');
  const [otpauth, setOtpauth] = useState('');
  const [code, setCode] = useState('');
  return (
    <Card title="Double authentification">
      <p className="mb-3 text-sm text-slate-500">Saisis le code à 6 chiffres de ton application d'authentification. Pour remplacer l'appareil, génère un nouveau code à scanner.</p>
      <div className="flex gap-2"><Input value={code} onChange={(e) => setCode(e.target.value)} placeholder="123 456" inputMode="numeric" /><Button onClick={async () => { try { const r = await adminApi('/pilotage/mfa/verify/', { method: 'POST', body: JSON.stringify({ code }) }); rememberMfa(r.token); onReady(); } catch (e) { ui.toast((e as Error).message, 'err'); } }}>Confirmer la session</Button></div>
      {!secret ? <Button className="mt-3" onClick={async () => { try { const r = await adminApi('/pilotage/mfa/setup/', { method: 'POST', body: '{}' }); setSecret(r.secret); setOtpauth(r.otpauth); } catch (e) { ui.toast((e as Error).message, 'err'); } }}>Nouvel appareil</Button> : <div className="mt-3 space-y-2"><AuthenticatorQr otpauth={otpauth} /><p className="break-all text-center font-mono text-xs text-slate-500">{secret}</p><Button variant="primary" onClick={async () => { try { const r = await adminApi('/pilotage/mfa/confirm/', { method: 'POST', body: JSON.stringify({ code }) }); rememberMfa(r.token); onReady(); } catch (e) { ui.toast((e as Error).message, 'err'); } }}>Activer ce code</Button></div>}
    </Card>
  );
}

function Tableau() {
  const { data, err, load } = usePilot('/dashboard/');
  if (err) return <Err text={err} />;
  if (!data) return null;
  const money = (rows: { currency: string; amount?: number; gross?: number; net?: number }[], key: 'amount' | 'gross' | 'net') => rows.map((r) => `${(r[key] ?? 0).toLocaleString('fr-FR')} ${r.currency}`).join(' · ') || '-';
  return (
    <div className="space-y-4">
      <div className="flex justify-end"><Button onClick={load}>Actualiser</Button></div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Utilisateurs" value={String(data.users.total)} hint={`${data.users.active} actifs · ${data.users.new} nouveaux`} />
        <Stat label="Inactifs" value={String(data.users.inactive)} />
        <Stat label="Abonnés payants" value={String(data.subscribers)} />
        <Stat label="Résiliation" value={data.churn_rate == null ? '-' : `${Math.round(data.churn_rate * 100)} %`} hint={data.renewal_rate == null ? 'Pas encore de renouvellement mesurable' : `Renouvellement ${Math.round(data.renewal_rate * 100)} %`} />
        <Stat label="Chiffre d'affaires" value={money(data.revenue, 'gross')} hint="Abonnements confirmés, hors fonds de tontine" />
        <Stat label="Revenu net" value={money(data.revenue, 'net')} />
        <Stat label="MRR" value={money(data.mrr, 'amount')} hint={`ARR ${money(data.arr, 'amount')}`} />
        <Stat label="Paiements" value={`${data.payments.succeeded} ok`} hint={`${data.payments.failed} échoués · ${data.payments.pending} en attente`} />
      </div>
      <div className="grid gap-3 lg:grid-cols-2">
        <Card title="Par pays">{data.by_country.map((r: any) => <div key={r.country} className="flex justify-between text-sm"><span>{r.country}</span><span>{r.n}</span></div>)}</Card>
        <Card title="Par formule">{data.by_plan.map((r: any) => <div key={r.plan__code} className="flex justify-between text-sm"><span>{r.plan__code}</span><span>{r.n}</span></div>)}</Card>
        <Card title="Abonnements">{Object.entries(data.subscriptions).map(([k, n]) => <div key={k} className="flex justify-between text-sm"><span>{k}</span><span>{String(n)}</span></div>)}</Card>
        <Card title="Fonds de groupe" subtitle="En transit pour les tontines. Ce n'est pas le chiffre d'affaires.">{data.group_funds.map((r: any) => <div key={r.currency} className="text-sm">{r.gross.toLocaleString('fr-FR')} {r.currency}</div>)}{!data.group_funds.length && <p className="text-sm text-slate-500">Aucun.</p>}</Card>
      </div>
      <Card title="Alertes">{data.alerts.length ? data.alerts.map((a: any, i: number) => <p key={i} className="text-sm">{a.title}</p>) : <p className="text-sm text-slate-500">Aucune alerte ouverte.</p>}</Card>
      <Card title="Usage des fonctions" subtitle="Nombre d'enregistrements synchronisés par table. Le contenu reste chiffré.">{data.usage.map((u: any) => <div key={u.table} className="flex justify-between text-sm"><span>{u.table}</span><span>{u.n}</span></div>)}</Card>
    </div>
  );
}

function Err({ text }: { text: string }) {
  return <Card><Empty icon={<Shield size={32} />} title="Back-office indisponible" text={text} /></Card>;
}

function Utilisateurs() {
  const ui = useUI();
  const [q, setQ] = useState('');
  const [rows, setRows] = useState<any[]>([]);
  const [one, setOne] = useState<any>(null);
  const [reason, setReason] = useState('');
  const [note, setNote] = useState('');
  const load = async () => { const r = await pilot(`/users/?q=${encodeURIComponent(q)}`); setRows(r.users); };
  useEffect(() => { load().catch((e) => ui.toast((e as Error).message, 'err')); }, []); // eslint-disable-line
  const open = async (id: number) => setOne(await pilot(`/users/${id}/`));
  const act = async (action: string) => {
    if (!one) return;
    try { setOne(await pilot(`/users/${one.id}/`, { method: 'PATCH', body: JSON.stringify({ action, reason }) })); setReason(''); load(); ui.toast('Compte mis à jour'); }
    catch (e) { ui.toast((e as Error).message, 'err'); }
  };
  return (
    <div className="space-y-4">
      <div className="flex gap-2"><Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Nom, e-mail, téléphone, identifiant" /><Button onClick={load}>Chercher</Button></div>
      <Card pad={false}><div className="px-4 pb-3 sm:px-5"><Table head={['E-mail', 'Pays', 'Formule', 'Vérifié', 'État', '']} className="mt-3">{rows.map((u) => <tr key={u.id}><td className={td}>{u.email}</td><td className={td}>{u.country || '-'}</td><td className={td}>{u.plan || '-'}</td><td className={td}>{u.email_verified ? 'e-mail ' : ''}{u.phone_verified ? 'tél.' : ''}</td><td className={td}>{u.is_active ? <Badge tone="green">{u.status}</Badge> : <Badge tone="red">{u.status}</Badge>}</td><td className={td}><Button size="sm" onClick={() => open(u.id)}>Ouvrir</Button></td></tr>)}</Table></div></Card>
      {one && <Card title={one.email} subtitle={`Inscrit ${when(one.date_joined)} · dernière connexion ${when(one.last_login)} · téléphone ${one.phone || '-'}`}>
        <p className="mb-2 text-xs text-slate-500">Les mots de passe, codes PIN et opérations du coffre ne sont pas accessibles.</p>
        <Field label="Motif"><Input value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
        <div className="mt-2 flex flex-wrap gap-2">
          <Button onClick={() => act('suspend')}>Suspendre</Button>
          <Button onClick={() => act('reactivate')}>Réactiver</Button>
          <Button variant="danger" onClick={() => act('block')}>Bloquer</Button>
          <Button variant="danger" onClick={async () => { if (await ui.confirm({ title: 'Anonymiser ce compte ?', text: 'Le coffre synchronisé est effacé. Les paiements restent, sans l\'identité.', danger: true, typed: 'ANONYMISER' })) act('anonymize'); }}>Anonymiser</Button>
        </div>
        <div className="mt-3 flex gap-2"><Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Note interne" /><Button onClick={async () => { await pilot(`/users/${one.id}/notes/`, { method: 'POST', body: JSON.stringify({ body: note }) }); setNote(''); open(one.id); }}>Noter</Button></div>
        <div className="mt-3 space-y-1 text-sm">{one.notes?.map((n: any) => <p key={n.id}>{when(n.at)} · {n.body}</p>)}{one.requests?.map((r: any) => <p key={r.id}><Badge>{r.kind}</Badge> {r.status}. {r.note} <Button size="sm" onClick={async () => { await pilot(`/requests/${r.id}/`, { method: 'PATCH', body: JSON.stringify({ status: 'resolved' }) }); open(one.id); }}>Clore</Button></p>)}</div>
        <Table head={['Paiement', 'Fonds', 'Montant', 'Statut']} className="mt-3">{(one.payments ?? []).map((p: any) => <tr key={p.reference}><td className={td + ' font-mono text-xs'}>{p.reference}</td><td className={td}>{p.fund}</td><td className={td}>{p.amount} {p.currency}</td><td className={td}>{p.status}</td></tr>)}</Table>
      </Card>}
    </div>
  );
}

function Abonnements() {
  const ui = useUI();
  const { data, load } = usePilot('/plans/');
  const subs = usePilot('/subscriptions/?expiring=1');
  const [userId, setUserId] = useState('');
  const [plan, setPlan] = useState('essentiel');
  const [days, setDays] = useState('30');
  const [reason, setReason] = useState('');
  if (!data) return null;
  return (
    <div className="space-y-4">
      {data.plans.map((p: any) => <Card key={p.id} title={`${p.name} · ${p.code}`} subtitle={p.description} action={<Badge tone={p.active ? 'green' : 'slate'}>{p.active ? 'Active' : 'Inactive'}</Badge>}>
        <p className="text-xs text-slate-500">Essai {p.trial_days} j · grâce {p.grace_days} j · {p.prices.map((x: any) => `${x.amount} ${x.currency}/${x.cycle}${x.country ? ' ' + x.country : ''}`).join(' · ')}</p>
        <div className="mt-2"><Button size="sm" onClick={async () => { await pilot(`/plans/${p.id}/`, { method: 'PATCH', body: JSON.stringify({ active: !p.active, reason: 'activation' }) }); load(); }}>{p.active ? 'Désactiver' : 'Activer'}</Button></div>
      </Card>)}
      <Card title="Attribution exceptionnelle">
        <div className="grid gap-2 sm:grid-cols-4">
          <Field label="Identifiant utilisateur"><Input value={userId} onChange={(e) => setUserId(e.target.value)} /></Field>
          <Field label="Formule"><Select value={plan} onChange={(e) => setPlan(e.target.value)} options={(data.plans as any[]).map((p) => ({ value: p.code, label: p.name }))} /></Field>
          <Field label="Jours"><Input value={days} onChange={(e) => setDays(e.target.value)} /></Field>
          <Field label="Motif"><Input value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
        </div>
        <Button className="mt-2" variant="primary" onClick={async () => { try { await pilot('/subscriptions/', { method: 'POST', body: JSON.stringify({ user_id: Number(userId), plan, days: Number(days), reason, cycle: 'monthly' }) }); ui.toast('Abonnement accordé'); subs.load(); } catch (e) { ui.toast((e as Error).message, 'err'); } }}>Accorder</Button>
      </Card>
      <Card title="Échéances proches">{(subs.data?.subscriptions ?? []).map((s: any) => <div key={s.id} className="flex flex-wrap items-center justify-between gap-2 text-sm"><span>{s.email} · {s.plan_name} · {s.status} · {when(s.expires_at)}</span><span className="flex gap-1"><Button size="sm" onClick={() => pilot(`/subscriptions/${s.id}/`, { method: 'POST', body: JSON.stringify({ action: 'extend', days: 30, reason: 'prolongation' }) }).then(subs.load)}>30 jours</Button><Button size="sm" onClick={() => pilot(`/subscriptions/${s.id}/`, { method: 'POST', body: JSON.stringify({ action: 'suspend', reason: 'suspension' }) }).then(subs.load)}>Suspendre</Button></span></div>)}</Card>
    </div>
  );
}

function Paiements() {
  const ui = useUI();
  const [status, setStatus] = useState('');
  const [fund, setFund] = useState('');
  const [rows, setRows] = useState<any[]>([]);
  const load = async () => setRows((await pilot(`/payments/?status=${status}&fund=${fund}`)).payments);
  useEffect(() => { load().catch((e) => ui.toast((e as Error).message, 'err')); }, [status, fund]); // eslint-disable-line
  const act = async (ref: string, action: string, extra = {}) => { try { await pilot(`/payments/${ref}/`, { method: 'POST', body: JSON.stringify({ action, reason: 'traitement back-office', ...extra }) }); load(); } catch (e) { ui.toast((e as Error).message, 'err'); } };
  return (
    <div className="space-y-3">
      <p className="text-sm text-slate-500">Les lignes « group » appartiennent aux tontines. Elles sont séparées du chiffre d'affaires FINPILOT.</p>
      <div className="flex gap-2"><Select value={status} onChange={(e) => setStatus(e.target.value)} options={['', 'pending', 'succeeded', 'failed', 'declared', 'refunded'].map((v) => ({ value: v, label: v || 'Tous les statuts' }))} /><Select value={fund} onChange={(e) => setFund(e.target.value)} options={[{ value: '', label: 'Tous les fonds' }, { value: 'platform', label: 'Revenus FINPILOT' }, { value: 'group', label: 'Fonds de groupe' }]} /></div>
      <Table head={['Réf.', 'Fonds', 'Montant', 'Frais', 'Net', 'Statut', '']} className="mt-2">{rows.map((p) => <tr key={p.reference}><td className={td + ' font-mono text-xs'}>{p.reference}<div className="text-slate-400">{p.email}</div></td><td className={td}>{p.fund}</td><td className={td}>{p.amount} {p.currency}</td><td className={td}>{p.fee}</td><td className={td}>{p.net || '-'}</td><td className={td}>{p.status}{p.disputed ? ' · litige' : ''}</td><td className={td + ' whitespace-nowrap'}>{p.status === 'declared' && <Button size="sm" onClick={() => act(p.reference, 'verify', { accept: true })}>Valider</Button>}{p.status === 'succeeded' && <Button size="sm" onClick={() => act(p.reference, 'refund')}>Rembourser</Button>}<Button size="sm" variant="ghost" onClick={() => act(p.reference, 'dispute', { disputed: true })}>Litige</Button></td></tr>)}</Table>
    </div>
  );
}

function Prestataires() {
  const { data, load } = usePilot('/providers/');
  const ui = useUI();
  const [secret, setSecret] = useState('');
  const [hook, setHook] = useState('');
  if (!data) return null;
  return <div className="space-y-3">{data.providers.map((p: any) => <Card key={p.id} title={p.name} subtitle={`Frais ${p.fee_percent} % + ${p.fee_fixed} · confirmation moyenne ${p.avg_confirm_seconds}s`}>
    <div className="flex flex-wrap items-center gap-2 text-sm"><Badge tone={p.active ? 'green' : 'slate'}>{p.active ? 'Actif' : 'Inactif'}</Badge><Badge>{p.mode}</Badge>{p.secret_set && <span>Clé {p.secret_hint}</span>}{p.webhook_set && <span>Notification {p.webhook_hint}</span>}</div>
    <div className="mt-2 grid gap-2 sm:grid-cols-2"><Input type="password" value={secret} onChange={(e) => setSecret(e.target.value)} placeholder="Nouvelle clé API, jamais réaffichée" /><Input type="password" value={hook} onChange={(e) => setHook(e.target.value)} placeholder="Secret de notification" /></div>
    <div className="mt-2 flex flex-wrap gap-2">
      <Button size="sm" onClick={async () => { await pilot(`/providers/${p.id}/`, { method: 'PATCH', body: JSON.stringify({ active: !p.active, secret, webhook_secret: hook }) }); setSecret(''); setHook(''); load(); }}>Enregistrer</Button>
      {p.code !== 'sandbox' && <Button size="sm" onClick={async () => { try { await pilot(`/providers/${p.id}/`, { method: 'PATCH', body: JSON.stringify({ mode: p.mode === 'live' ? 'test' : 'live', active: p.mode !== 'live' }) }); load(); } catch (e) { ui.toast((e as Error).message, 'err'); } }}>{p.mode === 'live' ? 'Repasser en test' : 'Mode production'}</Button>}
    </div>
  </Card>)}</div>;
}

function Pays() {
  const { data, load } = usePilot('/countries/');
  const [code, setCode] = useState(''); const [name, setName] = useState(''); const [currency, setCurrency] = useState('XOF'); const [dial, setDial] = useState('+');
  if (!data) return null;
  return <div className="space-y-3"><Card title="Nouveau pays"><div className="grid gap-2 sm:grid-cols-4"><Input value={code} onChange={(e) => setCode(e.target.value)} placeholder="Code" /><Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Nom" /><Input value={currency} onChange={(e) => setCurrency(e.target.value)} placeholder="Devise" /><Input value={dial} onChange={(e) => setDial(e.target.value)} placeholder="Indicatif" /></div><Button className="mt-2" onClick={async () => { await pilot('/countries/', { method: 'POST', body: JSON.stringify({ code, name, currency, dial, languages: ['fr'] }) }); load(); }}>Ajouter</Button></Card>
    {data.countries.map((c: any) => <Card key={c.code} title={`${c.name} (${c.code})`} subtitle={`${c.currency} · ${c.dial} · ${c.languages.join(', ')} · ${c.date_format}`} action={<Button size="sm" onClick={async () => { await pilot(`/countries/${c.code}/`, { method: 'PATCH', body: JSON.stringify({ active: !c.active }) }); load(); }}>{c.active ? 'Désactiver' : 'Activer'}</Button>}>
      <p className="text-xs text-slate-500">{data.methods.filter((m: any) => m.country === c.code).map((m: any) => m.label).join(' · ') || 'Aucun moyen'}</p>
    </Card>)}</div>;
}

function Fonctions() {
  const { data, load } = usePilot('/features/');
  if (!data) return null;
  return <div className="space-y-2">{data.features.map((f: any) => <Card key={f.code} title={f.name} subtitle={f.code} action={<Button size="sm" onClick={async () => { await pilot('/features/', { method: 'PATCH', body: JSON.stringify({ code: f.code, enabled: !f.enabled }) }); load(); }}>{f.enabled ? 'Désactiver' : 'Activer'}</Button>}><div className="flex gap-2"><Select value={f.rollout} onChange={async (e) => { await pilot('/features/', { method: 'PATCH', body: JSON.stringify({ code: f.code, rollout: e.target.value }) }); load(); }} options={['on', 'off', 'test', 'country'].map((v) => ({ value: v, label: v === 'on' ? 'Tout le monde' : v === 'off' ? 'Coupée' : v === 'test' ? 'Essai interne' : 'Pays choisis' }))} /></div></Card>)}</div>;
}

function Notifications() {
  const tpl = usePilot('/templates/');
  const msg = usePilot('/messages/');
  const [userId, setUserId] = useState('');
  const [body, setBody] = useState('');
  return <div className="space-y-4">
    <Card title="Message technique ciblé"><div className="flex gap-2"><Input value={userId} onChange={(e) => setUserId(e.target.value)} placeholder="Identifiant" /><Input value={body} onChange={(e) => setBody(e.target.value)} placeholder="Message" /><Button onClick={() => pilot('/notify/', { method: 'POST', body: JSON.stringify({ user_id: Number(userId), body }) })}>Envoyer</Button></div></Card>
    <Card title="Modèles">{(tpl.data?.templates ?? []).map((t: any) => <p key={t.id} className="text-sm"><b>{t.kind}</b> · {t.channel} · {t.active ? 'actif' : 'inactif'}. {t.subject}</p>)}</Card>
    <Card title="Envois">{(msg.data?.messages ?? []).slice(0, 30).map((m: any) => <div key={m.id} className="flex justify-between gap-2 text-xs"><span>{m.channel} · {m.kind} · {m.destination} · {m.status} {m.error}</span>{m.status === 'failed' && <Button size="sm" onClick={() => pilot(`/messages/${m.id}/retry/`, { method: 'POST', body: '{}' }).then(msg.load)}>Renvoyer</Button>}</div>)}</Card>
  </div>;
}

function Support() {
  const { data, load } = usePilot('/tickets/');
  const [open, setOpen] = useState<any>(null);
  const [text, setText] = useState('');
  if (!data) return null;
  return <div className="space-y-3">{data.tickets.map((t: any) => <button key={t.id} className="block w-full rounded-xl bg-white p-3 text-left text-sm ring-1 ring-slate-200 dark:bg-slate-900 dark:ring-slate-800" onClick={async () => setOpen(await pilot(`/tickets/${t.id}/`))}><b>{t.subject}</b> · {t.email} · {t.status} · {t.priority}</button>)}
    {open && <Card title={open.subject}><div className="space-y-2 text-sm">{open.messages.map((m: any, i: number) => <p key={i} className={m.internal ? 'text-slate-400' : ''}>{m.internal ? 'Note interne · ' : ''}{m.body}</p>)}<Textarea value={text} onChange={(e) => setText(e.target.value)} /><div className="flex gap-2"><Button onClick={async () => { await pilot(`/tickets/${open.id}/`, { method: 'POST', body: JSON.stringify({ body: text, status: 'progress' }) }); setText(''); setOpen(await pilot(`/tickets/${open.id}/`)); load(); }}>Répondre</Button><Button onClick={async () => { await pilot(`/tickets/${open.id}/`, { method: 'PATCH', body: JSON.stringify({ status: 'resolved' }) }); load(); }}>Résolu</Button></div></div></Card>}</div>;
}

function Roles() {
  const { data, err, load } = usePilot('/roles/');
  const [email, setEmail] = useState(''); const [password, setPassword] = useState(''); const [role, setRole] = useState('support');
  const ui = useUI();
  if (err?.includes('MFA')) return <MfaBox onReady={load} />;
  if (!data) return err ? <Err text={err} /> : null;
  return <div className="space-y-3"><Card title="Comptes d'administration">{data.staff.map((s: any) => <div key={s.id} className="flex justify-between text-sm"><span>{s.email} · {s.role_name} {s.mfa ? '· MFA' : ''}</span><Button size="sm" onClick={() => pilot(`/staff/${s.id}/`, { method: 'PATCH', body: JSON.stringify({ active: false }) }).then(load)}>Désactiver</Button></div>)}</Card>
    <Card title="Nouveau compte"><div className="grid gap-2 sm:grid-cols-3"><Input value={email} onChange={(e) => setEmail(e.target.value)} placeholder="E-mail" /><Input type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Mot de passe" /><Select value={role} onChange={(e) => setRole(e.target.value)} options={data.roles.map((r: any) => ({ value: r.code, label: r.name }))} /></div><Button className="mt-2" onClick={async () => { try { await pilot('/staff/', { method: 'POST', body: JSON.stringify({ email, password, role }) }); load(); } catch (e) { ui.toast((e as Error).message, 'err'); } }}>Créer</Button></Card>
    <MfaBox onReady={load} /></div>;
}

function Journal() {
  const { data } = usePilot('/audit/');
  if (!data) return null;
  return <Table head={['Quand', 'Qui', 'Action', 'Cible', 'Motif']}>{data.entries.map((a: any) => <tr key={a.id}><td className={td + ' text-xs'}>{when(a.at)}</td><td className={td + ' text-xs'}>{a.actor}</td><td className={td}>{a.action}</td><td className={td + ' text-xs'}>{a.target_type} {a.target_id}</td><td className={td + ' text-xs'}>{a.reason}</td></tr>)}</Table>;
}

function Incidents() {
  const { data, load } = usePilot('/incidents/');
  const checks = usePilot('/checks/');
  const [title, setTitle] = useState('');
  if (!data) return null;
  return <div className="space-y-3"><div className="flex gap-2"><Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Nouvel incident" /><Button onClick={async () => { await pilot('/incidents/', { method: 'POST', body: JSON.stringify({ title, service: 'api', severity: 'warn' }) }); setTitle(''); load(); }}>Ouvrir</Button><Button onClick={() => { pilot('/checks/', { method: 'POST', body: '{}' }).then(checks.load); }}>Contrôler</Button></div>
    {data.incidents.map((i: any) => <Card key={i.id} title={i.title} subtitle={`${i.service} · ${i.severity} · ${i.status}`} action={i.status !== 'resolved' ? <Button size="sm" onClick={() => pilot(`/incidents/${i.id}/`, { method: 'PATCH', body: JSON.stringify({ status: 'resolved' }) }).then(load)}>Résoudre</Button> : undefined}><p className="text-sm">{i.detail}</p></Card>)}
    <Card title="Contrôles">{(checks.data?.checks ?? []).map((c: any, n: number) => <p key={n} className="text-sm">{c.ok ? 'OK' : 'Échec'} · {c.service} · {c.detail}</p>)}</Card></div>;
}

function Parametres() {
  const { data, load } = usePilot('/settings/');
  const [msg, setMsg] = useState('');
  if (!data) return null;
  return <Card title="Plateforme" subtitle={data.version_label}>
    <div className="space-y-2 text-sm"><p>{data.name} {data.legal_name}</p><p>Conservation {data.retention_days} jours · anonymisation après {data.anonymize_after_days} jours · {data.max_login_attempts} essais / {data.lockout_minutes} min</p>
      <Button onClick={async () => { await pilot('/settings/', { method: 'PUT', body: JSON.stringify({ maintenance: !data.maintenance, maintenance_message: msg || data.maintenance_message }) }); load(); }}>{data.maintenance ? 'Sortir de maintenance' : 'Activer la maintenance'}</Button>
      <Input value={msg} onChange={(e) => setMsg(e.target.value)} placeholder="Message d'indisponibilité" />
      {data.legal.map((d: any) => <p key={d.id}><b>{d.kind}</b> v{d.version} {d.active ? '(en vigueur)' : ''}</p>)}
    </div>
  </Card>;
}

function Rapports() {
  const kinds = ['activity', 'signups', 'subscriptions', 'revenue', 'payments', 'refunds', 'fees', 'countries', 'features', 'cancellations'];
  const ui = useUI();
  return <div className="flex flex-wrap gap-2">{kinds.map((k) => <span key={k} className="flex gap-1"><Button onClick={async () => { try { await downloadReport(k); } catch (e) { ui.toast((e as Error).message, 'err'); } }}>{k} CSV</Button><Button variant="ghost" onClick={() => downloadReport(k, true).catch((e) => ui.toast((e as Error).message, 'err'))}>Excel</Button></span>)}</div>;
}

function Sauvegardes() {
  const { data, load } = usePilot('/backups/');
  if (!data) return null;
  return <Card title="Sauvegardes" subtitle={data.last ? `Dernière : ${when(data.last.at)} · ${data.last.ok ? 'réussie' : 'échec'}${data.last.verified ? ' · restauration vérifiée' : ''}` : 'Aucune sauvegarde enregistrée'}>
    <p className="mb-2 text-xs text-slate-500">Le serveur note le résultat. La copie elle-même se fait par l'hébergeur. Une alerte s'ouvre si rien n'a réussi depuis deux jours.</p>
    <div className="flex gap-2"><Button onClick={async () => { await pilot('/backups/', { method: 'POST', body: JSON.stringify({ ok: true, note: 'Sauvegarde constatée', verified: false }) }); load(); }}>Noter une sauvegarde</Button><Button onClick={async () => { await pilot('/backups/', { method: 'POST', body: JSON.stringify({ ok: true, note: 'Restauration d\'essai', verified: true }) }); load(); }}>Noter une restauration vérifiée</Button></div>
  </Card>;
}

function Invitations() {
  const ui = useUI();
  const [rows, setRows] = useState<any[]>([]);
  const [note, setNote] = useState('');
  const load = async () => setRows((await adminApi('/admin/invites/')).invites);
  useEffect(() => { load().catch((e) => ui.toast((e as Error).message, 'err')); }, []);
  return <Card title="Invitations"><div className="flex gap-2"><Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Pour qui" /><Button onClick={async () => { const r = await adminApi('/admin/invites/', { method: 'POST', body: JSON.stringify({ note, max_uses: 1, days: 14 }) }); ui.toast(r.code); setNote(''); load(); }}>Créer</Button></div>{rows.map((i) => <p key={i.id} className="mt-2 font-mono text-sm">{i.code} · {i.note || '-'} · {i.uses}/{i.max_uses} {i.valid ? '' : '· inactive'}</p>)}</Card>;
}

const PAGES: Record<string, () => JSX.Element | null> = { tableau: Tableau, utilisateurs: Utilisateurs, abonnements: Abonnements, paiements: Paiements, prestataires: Prestataires, pays: Pays, fonctions: Fonctions, notifications: Notifications, support: Support, roles: Roles, journal: Journal, incidents: Incidents, parametres: Parametres, rapports: Rapports, sauvegardes: Sauvegardes, invitations: Invitations };

export default function Pilotage() {
  const loc = useLocation();
  const [open, setOpen] = useState(false);
  const key = loc.pathname.split('/').filter(Boolean)[0] || 'tableau';
  const Page = PAGES[key] ?? Tableau;
  return (
    <div className="admin-app">
      {open && <button className="admin-backdrop" aria-label="Fermer le menu" onClick={() => setOpen(false)} />}
      <aside className={`admin-side no-print${open ? ' open' : ''}`}>
        <div className="admin-brand"><span className="admin-mark">F</span><div><strong>FINPILOT</strong><span>Administration</span></div></div>
        <nav className="admin-nav" onClick={() => setOpen(false)}>
          {GROUPS.map((g) => (
            <div key={g.label} className="admin-group">
              <p>{g.label}</p>
              {g.ids.map((id) => {
                const Icon = ICONS[id] ?? Shield;
                return <NavLink key={id} to={id === 'tableau' ? '/' : `/${id}`} end className={({ isActive }) => `admin-link${isActive ? ' active' : ''}`}><Icon />{LABEL[id]}</NavLink>;
              })}
            </div>
          ))}
        </nav>
      </aside>
      <div className="admin-column">
        <header className="admin-header">
          <button className="admin-menu" aria-label="Ouvrir le menu" onClick={() => setOpen(true)}><Menu size={18} /></button>
          <div><h1>{LABEL[key] ?? 'Tableau de bord'}</h1><p>Les coffres personnels restent illisibles.</p></div>
          <button className="admin-out" onClick={() => { clearAdminSession(); location.reload(); }}>Déconnexion</button>
        </header>
        <main className="admin-main"><div className="admin-main-inner"><Page /></div></main>
      </div>
    </div>
  );
}
