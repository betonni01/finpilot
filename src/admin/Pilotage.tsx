import { useCallback, useEffect, useState } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import { Bar, BarChart, CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Bell, CreditCard, House, Database, FileBarChart, Globe, Landmark, LayoutDashboard, LifeBuoy, Menu, ScrollText, Settings, Shield, SlidersHorizontal, Ticket, TriangleAlert, Users, Wallet } from 'lucide-react';
import { Badge, Button, Card, Empty, Field, Input, Select, Stat, Table, Textarea, td, useUI } from '../ui/ui';
import { adminApi, clearAdminSession, downloadReport, pilot, rememberMfa } from './session';
import { AuthenticatorQr } from './Authenticator';
import logoMark from '../assets/logo-mark.webp';

const NAV = [
  ['tableau', 'Tableau de bord'], ['utilisateurs', 'Utilisateurs'], ['abonnements', 'Abonnements'], ['paiements', 'Paiements'],
  ['prestataires', 'Prestataires'], ['pays', 'Pays et devises'], ['fonctions', 'Fonctions'], ['notifications', 'Notifications'],
  ['support', 'Support'], ['roles', 'Rôles'], ['journal', 'Journal'], ['incidents', 'Incidents'],
  ['parametres', 'Paramètres'], ['rapports', 'Rapports'], ['sauvegardes', 'Sauvegardes'], ['invitations', 'Invitations'], ['familles', 'Familles'],
] as const;
const GROUPS: { label: string; ids: string[] }[] = [
  { label: 'Opérations', ids: ['tableau', 'utilisateurs', 'abonnements', 'familles', 'paiements', 'invitations'] },
  { label: 'Offre', ids: ['prestataires', 'pays', 'fonctions'] },
  { label: 'Communication', ids: ['notifications', 'support'] },
  { label: 'Contrôle', ids: ['roles', 'journal', 'incidents', 'rapports', 'sauvegardes', 'parametres'] },
];
const LABEL = Object.fromEntries(NAV) as Record<string, string>;
/** Permission qu'il faut pour ouvrir chaque page (la même que celle vérifiée par le serveur). */
const NEEDS: Record<string, string> = {
  tableau: 'dashboard.view', utilisateurs: 'users.view', familles: 'users.view', abonnements: 'subscriptions.view', paiements: 'payments.view',
  invitations: 'settings.view', prestataires: 'providers.view', pays: 'countries.view', fonctions: 'features.view', notifications: 'notifications.view',
  support: 'support.view', roles: 'roles.view', journal: 'audit.view', incidents: 'incidents.view', rapports: 'reports.view',
  sauvegardes: 'backups.view', parametres: 'settings.view',
};
const FR: Record<string, string> = {
  active: 'Actif', trialing: 'Essai', grace: 'Grâce', expired: 'Expiré', suspended: 'Suspendu', cancelled: 'Résilié', blocked: 'Bloqué',
  pending: 'En attente', succeeded: 'Confirmé', failed: 'Échoué', declared: 'Déclaré', refunded: 'Remboursé', sent: 'Envoyé', queued: 'En file',
  platform: 'Plateforme', group: 'Tontine', open: 'Ouvert', resolved: 'Résolu', closed: 'Clos', answered: 'Répondu', investigating: 'En cours',
};
const fr = (v?: string | null) => (v ? FR[v] ?? v : '-');
const ICONS: Record<string, typeof Shield> = {
  tableau: LayoutDashboard, utilisateurs: Users, familles: House, abonnements: CreditCard, paiements: Wallet, invitations: Ticket,
  prestataires: Landmark, pays: Globe, fonctions: SlidersHorizontal, notifications: Bell, support: LifeBuoy,
  roles: Shield, journal: ScrollText, incidents: TriangleAlert, rapports: FileBarChart, sauvegardes: Database, parametres: Settings,
};
const when = (s?: string | null) => (s ? new Date(s).toLocaleString('fr-FR') : '-');
const dayLabel = (value: unknown) => {
  const parts = String(value).slice(0, 10).split('-');
  return parts.length === 3 ? `${parts[2]}/${parts[1]}` : String(value);
};

function Trend({ data, xKey, yKey, color, kind }: { data: Record<string, unknown>[]; xKey: string; yKey: string; color: string; kind: 'line' | 'bar' }) {
  if (!data.length) return <p className="text-sm text-slate-500">Pas encore de données sur cette période.</p>;
  const axis = { fontSize: 11, fill: '#64748b' };
  return (
    <div className="h-64 w-full">
      <ResponsiveContainer width="100%" height="100%">
        {kind === 'line' ? (
          <LineChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
            <CartesianGrid stroke="#94a3b8" strokeOpacity={0.18} vertical={false} />
            <XAxis dataKey={xKey} tick={axis} tickLine={false} axisLine={false} minTickGap={24} tickFormatter={dayLabel} />
            <YAxis tick={axis} tickLine={false} axisLine={false} width={56} allowDecimals={false} />
            <Tooltip labelFormatter={(v) => dayLabel(v)} />
            <Line type="monotone" dataKey={yKey} stroke={color} strokeWidth={2} dot={false} isAnimationActive={false} />
          </LineChart>
        ) : (
          <BarChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
            <CartesianGrid stroke="#94a3b8" strokeOpacity={0.18} vertical={false} />
            <XAxis dataKey={xKey} tick={axis} tickLine={false} axisLine={false} minTickGap={16} tickFormatter={dayLabel} />
            <YAxis tick={axis} tickLine={false} axisLine={false} width={40} allowDecimals={false} />
            <Tooltip labelFormatter={(v) => dayLabel(v)} />
            <Bar dataKey={yKey} fill={color} radius={[4, 4, 0, 0]} maxBarSize={36} isAnimationActive={false} />
          </BarChart>
        )}
      </ResponsiveContainer>
    </div>
  );
}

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
        {!data.money_hidden && <>
        <Stat label="Chiffre d'affaires" value={money(data.revenue, 'gross')} hint="Abonnements confirmés, hors fonds de tontine" />
        <Stat label="Revenu net" value={money(data.revenue, 'net')} />
        <Stat label="MRR" value={money(data.mrr, 'amount')} hint={`ARR ${money(data.arr, 'amount')}`} />
        <Stat label="Paiements" value={`${data.payments.succeeded} ok`} hint={`${data.payments.failed} échoués · ${data.payments.pending} en attente`} />
        </>}
      </div>
      <div className="grid gap-3 lg:grid-cols-2">
        <Card title="Inscriptions" subtitle="30 derniers jours"><Trend data={data.curves?.days ?? []} xKey="date" yKey="inscriptions" color="#0f9d58" kind="line" /></Card>
        {!data.money_hidden && <Card title="Chiffre d'affaires confirmé" subtitle={`30 derniers jours, ${data.curves?.currency || 'XOF'}. Hors fonds de tontine.`}><Trend data={data.curves?.days ?? []} xKey="date" yKey="montant" color="#16243d" kind="line" /></Card>}
        <Card title="Utilisateurs par pays"><Trend data={data.by_country} xKey="country" yKey="n" color="#24406b" kind="bar" /></Card>
        <Card title="Abonnements par formule"><Trend data={(data.by_plan as any[]).map((r) => ({ formule: r.plan__code, n: r.n }))} xKey="formule" yKey="n" color="#0f9d58" kind="bar" /></Card>
        <Card title="Abonnements">{Object.entries(data.subscriptions).map(([k, n]) => <div key={k} className="flex justify-between text-sm"><span>{k}</span><span>{String(n)}</span></div>)}</Card>
        {!data.money_hidden && <Card title="Fonds de groupe" subtitle="En transit pour les tontines. Ce n'est pas le chiffre d'affaires.">{data.group_funds.map((r: any) => <div key={r.currency} className="text-sm">{r.gross.toLocaleString('fr-FR')} {r.currency}</div>)}{!data.group_funds.length && <p className="text-sm text-slate-500">Aucun.</p>}</Card>}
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
    try { setOne(await pilot(`/users/${one.id}/`, { method: 'PATCH', body: JSON.stringify({ action, reason }) })); setReason(''); load(); if (action === 'end_hold') await open(one.id); ui.toast('Compte mis à jour'); }
    catch (e) { ui.toast((e as Error).message, 'err'); }
  };
  return (
    <div className="space-y-4">
      <div className="flex gap-2"><Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Nom, e-mail, téléphone, identifiant" /><Button onClick={load}>Chercher</Button></div>
      <Card pad={false}><div className="px-4 pb-3 sm:px-5"><Table head={['E-mail', 'Pays', 'Formule', 'Vérifié', 'État', '']} className="mt-3">{rows.map((u) => <tr key={u.id}><td className={td}>{u.email}</td><td className={td}>{u.country || '-'}</td><td className={td}>{u.family_plan ? <>{u.family_plan} <span className="text-xs text-slate-500">(famille)</span></> : u.plan_name || u.plan || '-'}</td><td className={td}>{u.email_verified ? 'e-mail ' : ''}{u.phone_verified ? 'tél.' : ''}</td><td className={td}>{u.is_active ? <Badge tone="green">{fr(u.status)}</Badge> : <Badge tone="red">{fr(u.status)}</Badge>}</td><td className={td}><Button size="sm" onClick={() => open(u.id)}>Ouvrir</Button></td></tr>)}</Table></div></Card>
      {one && <Card title={one.email} subtitle={`Inscrit ${when(one.date_joined)} · dernière connexion ${when(one.last_login)} · téléphone ${one.phone || '-'}`}>
        <p className="mb-2 text-xs text-slate-500">Les mots de passe, codes PIN et opérations du coffre ne sont pas accessibles.</p>
        <Field label="Motif"><Input value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
        <div className="mt-2 flex flex-wrap gap-2">
          <Button onClick={() => act('suspend')}>Suspendre</Button>
          <Button onClick={() => act('reactivate')}>Réactiver</Button>
          {one.pot_hold_until && <Button onClick={() => act('end_hold')}>Lever la pause cagnotte (jusqu'au {new Date(one.pot_hold_until).toLocaleString('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })})</Button>}
          <Button variant="danger" onClick={() => act('block')}>Bloquer</Button>
          <Button variant="danger" onClick={async () => { if (await ui.confirm({ title: 'Anonymiser ce compte ?', text: 'Le coffre synchronisé est effacé. Les paiements restent, sans l\'identité.', danger: true, typed: 'ANONYMISER' })) act('anonymize'); }}>Anonymiser</Button>
        </div>
        <div className="mt-3 flex gap-2"><Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Note interne" /><Button onClick={async () => { await pilot(`/users/${one.id}/notes/`, { method: 'POST', body: JSON.stringify({ body: note }) }); setNote(''); open(one.id); }}>Noter</Button></div>
        <div className="mt-3 space-y-1 text-sm">{one.notes?.map((n: any) => <p key={n.id}>{when(n.at)} · {n.body}</p>)}{one.requests?.map((r: any) => <p key={r.id}><Badge>{r.kind}</Badge> {fr(r.status)}. {r.note} <Button size="sm" onClick={async () => { await pilot(`/requests/${r.id}/`, { method: 'PATCH', body: JSON.stringify({ status: 'resolved' }) }); open(one.id); }}>Clore</Button></p>)}</div>
        <Table head={['Paiement', 'Fonds', 'Montant', 'Statut']} className="mt-3">{(one.payments ?? []).map((p: any) => <tr key={p.reference}><td className={td + ' font-mono text-xs'}>{p.reference}</td><td className={td}>{fr(p.fund)}</td><td className={td}>{p.amount} {p.currency}</td><td className={td}>{fr(p.status)}</td></tr>)}</Table>
      </Card>}
    </div>
  );
}

function PlanCard({ p, onSaved }: { p: any; onSaved: () => void }) {
  const ui = useUI();
  const [name, setName] = useState(p.name);
  const [description, setDescription] = useState(p.description || '');
  const [trial, setTrial] = useState(String(p.trial_days ?? 0));
  const [grace, setGrace] = useState(String(p.grace_days ?? 0));
  const [prices, setPrices] = useState<any[]>(p.prices || []);
  async function save() {
    try {
      await pilot(`/plans/${p.id}/`, { method: 'PATCH', body: JSON.stringify({ name, description, trial_days: Number(trial) || 0, grace_days: Number(grace) || 0, prices: prices.map((x) => ({ country: x.country || '', cycle: x.cycle, amount: Number(x.amount) || 0, currency: x.currency, active: x.active !== false })), reason: 'mise à jour de la formule' }) });
      ui.toast('Formule mise à jour.');
      onSaved();
    } catch (e) { ui.toast((e as Error).message, 'err'); }
  }
  return (
    <Card title={name || p.code} subtitle={p.code} action={<Badge tone={p.active ? 'green' : 'slate'}>{p.active ? 'Active' : 'Inactive'}</Badge>}>
      <div className="grid gap-2 sm:grid-cols-2">
        <Field label="Nom"><Input value={name} onChange={(e) => setName(e.target.value)} /></Field>
        <Field label="Description"><Input value={description} onChange={(e) => setDescription(e.target.value)} /></Field>
        <Field label="Jours d'essai"><Input value={trial} onChange={(e) => setTrial(e.target.value)} /></Field>
        <Field label="Jours de grâce"><Input value={grace} onChange={(e) => setGrace(e.target.value)} /></Field>
      </div>
      <div className="mt-3 space-y-2">
        {prices.map((x, i) => <div key={`${x.cycle}-${x.currency}-${x.country}-${i}`} className="grid items-center gap-2 sm:grid-cols-4"><span className="text-sm">{x.cycle === 'yearly' ? 'Annuel' : 'Mensuel'} · {x.currency}{x.country ? ` · ${x.country}` : ''}</span><Input className="sm:col-span-2" value={String(x.amount)} onChange={(e) => setPrices(prices.map((row, j) => j === i ? { ...row, amount: e.target.value } : row))} /></div>)}
      </div>
      <div className="mt-3 flex gap-2">
        <Button variant="primary" onClick={save}>Enregistrer</Button>
        <Button onClick={async () => { try { await pilot(`/plans/${p.id}/`, { method: 'PATCH', body: JSON.stringify({ active: !p.active, reason: 'activation' }) }); onSaved(); } catch (e) { ui.toast((e as Error).message, 'err'); } }}>{p.active ? 'Désactiver' : 'Activer'}</Button>
      </div>
    </Card>
  );
}

function Abonnements() {
  const ui = useUI();
  const { data, load } = usePilot('/plans/');
  const promos = usePilot('/promos/');
  const [userEmail, setUserEmail] = useState('');
  const [plan, setPlan] = useState('essentiel');
  const [days, setDays] = useState('30');
  const [reason, setReason] = useState('');
  const [status, setStatus] = useState('');
  const [subs, setSubs] = useState<any[]>([]);
  const [code, setCode] = useState('');
  const [percent, setPercent] = useState('10');
  const loadSubs = useCallback(async () => { setSubs((await pilot(`/subscriptions/?status=${status}`)).subscriptions); }, [status]);
  useEffect(() => { loadSubs().catch((e) => ui.toast((e as Error).message, 'err')); }, [loadSubs]); // eslint-disable-line
  const touch = async (id: number, body: Record<string, unknown>) => {
    try { await pilot(`/subscriptions/${id}/`, { method: 'POST', body: JSON.stringify(body) }); ui.toast('Abonnement mis à jour.'); loadSubs(); }
    catch (e) { ui.toast((e as Error).message, 'err'); }
  };
  if (!data) return null;
  const planOptions = (data.plans as any[]).map((p) => ({ value: p.code, label: p.name }));
  return (
    <div className="space-y-4">
      {data.plans.map((p: any) => <PlanCard key={p.id} p={p} onSaved={load} />)}
      <Card title="Attribution exceptionnelle">
        <div className="grid gap-2 sm:grid-cols-4">
          <Field label="E-mail ou numéro du client"><Input value={userEmail} onChange={(e) => setUserEmail(e.target.value)} placeholder="client@exemple.com ou 01 97 00 00 00" /></Field>
          <Field label="Formule"><Select value={plan} onChange={(e) => setPlan(e.target.value)} options={planOptions} /></Field>
          <Field label="Jours"><Input value={days} onChange={(e) => setDays(e.target.value)} /></Field>
          <Field label="Motif"><Input value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
        </div>
        <Button className="mt-2" variant="primary" onClick={async () => { try { await pilot('/subscriptions/', { method: 'POST', body: JSON.stringify({ email: userEmail.trim(), plan, days: Number(days), reason, cycle: 'monthly' }) }); ui.toast('Abonnement accordé.'); loadSubs(); } catch (e) { ui.toast((e as Error).message, 'err'); } }}>Accorder</Button>
      </Card>
      <Card title="Abonnements en cours">
        <Select className="mb-3 max-w-xs" value={status} onChange={(e) => setStatus(e.target.value)} options={[{ value: '', label: 'Tous les états' }, { value: 'active', label: 'Actif' }, { value: 'trialing', label: 'Essai' }, { value: 'grace', label: 'Grâce' }, { value: 'suspended', label: 'Suspendu' }, { value: 'cancelled', label: 'Résilié' }]} />
        <div className="space-y-3">{subs.map((s) => <div key={s.id} className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2 text-sm"><span>{s.email} · {s.plan_name} · {fr(s.status)} · {when(s.expires_at)}</span><span className="flex flex-wrap gap-1"><Button size="sm" onClick={() => touch(s.id, { action: 'extend', days: 30, reason: 'prolongation' })}>+ 30 jours</Button><Button size="sm" onClick={() => touch(s.id, { action: 'suspend', reason: 'suspension' })}>Suspendre</Button><Button size="sm" onClick={() => touch(s.id, { action: 'reactivate', reason: 'réactivation' })}>Réactiver</Button><Button size="sm" variant="ghost" onClick={() => touch(s.id, { action: 'cancel', reason: 'résiliation' })}>Résilier</Button></span></div>)}{!subs.length && <p className="text-sm text-slate-500">Aucun abonnement pour ce filtre.</p>}</div>
      </Card>
      <Card title="Codes de réduction">
        <div className="grid gap-2 sm:grid-cols-4">
          <Field label="Code"><Input value={code} onChange={(e) => setCode(e.target.value)} /></Field>
          <Field label="Réduction (%)"><Input value={percent} onChange={(e) => setPercent(e.target.value)} /></Field>
          <Field label="Formule"><Select value={plan} onChange={(e) => setPlan(e.target.value)} options={[{ value: '', label: 'Toutes' }, ...planOptions]} /></Field>
          <div className="flex items-end"><Button onClick={async () => { try { await pilot('/promos/', { method: 'POST', body: JSON.stringify({ code, percent: Number(percent) || 0, plan }) }); setCode(''); ui.toast('Code créé.'); promos.load(); } catch (e) { ui.toast((e as Error).message, 'err'); } }}>Créer</Button></div>
        </div>
        <div className="mt-3 space-y-2">{(promos.data?.promos ?? []).map((p: any) => <div key={p.id} className="flex flex-wrap items-center justify-between gap-2 text-sm"><span>{p.code} · {p.percent ? `${p.percent} %` : `${p.amount_off} ${p.currency}`} · {p.uses}/{p.max_uses || '∞'} · {p.plan || 'toutes'}</span><Button size="sm" onClick={async () => { try { await pilot(`/promos/${p.id}/`, { method: 'PATCH', body: JSON.stringify({ active: !p.active }) }); promos.load(); } catch (e) { ui.toast((e as Error).message, 'err'); } }}>{p.active ? 'Désactiver' : 'Activer'}</Button></div>)}</div>
      </Card>
    </div>
  );
}

function Familles() {
  const ui = useUI();
  const [q, setQ] = useState('');
  const [rows, setRows] = useState<any[]>([]);
  const load = async () => { const r = await pilot(`/families/?q=${encodeURIComponent(q)}`); setRows(r.families); };
  useEffect(() => { load().catch((e) => ui.toast((e as Error).message, 'err')); }, []); // eslint-disable-line
  return (
    <div className="space-y-4">
      <p className="text-sm text-slate-500">Formule Famille : 5 personnes au plus. Le budget commun est chiffré, seuls les membres le lisent.</p>
      <div className="flex gap-2"><Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Nom de famille ou e-mail d'un membre" /><Button onClick={load}>Chercher</Button></div>
      {!rows.length && <Card><Empty icon={<House size={32} />} title="Aucune famille" text="Les familles apparaissent ici quand un client Famille crée la sienne." /></Card>}
      {rows.map((f) => (
        <Card key={f.id} title={f.name} subtitle={`Créée le ${when(f.created_at)} par ${f.owner_email} · ${f.entries} ligne(s) de budget commun`} action={<Badge tone={f.active ? 'green' : 'amber'}>{f.active ? 'Formule active' : 'Formule inactive'}</Badge>}>
          <Table head={['Membre', 'État', 'Rejoint le']}>{f.members.map((m: any) => <tr key={m.email}><td className={td}>{m.email}{m.owner ? ' (créateur)' : ''}</td><td className={td}>{m.status === 'active' ? 'Membre' : 'Invité'}</td><td className={td}>{when(m.joined_at)}</td></tr>)}</Table>
        </Card>
      ))}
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
      <div className="flex gap-2"><Select value={status} onChange={(e) => setStatus(e.target.value)} options={['', 'pending', 'succeeded', 'failed', 'declared', 'refunded'].map((v) => ({ value: v, label: v ? fr(v) : 'Tous les statuts' }))} /><Select value={fund} onChange={(e) => setFund(e.target.value)} options={[{ value: '', label: 'Tous les fonds' }, { value: 'platform', label: 'Revenus FINPILOT' }, { value: 'group', label: 'Fonds de groupe' }]} /></div>
      <Table head={['Réf.', 'Fonds', 'Montant', 'Frais', 'Net', 'Statut', '']} className="mt-2">{rows.map((p) => <tr key={p.reference}><td className={td + ' font-mono text-xs'}>{p.reference}<div className="text-slate-400">{p.email}</div></td><td className={td}>{fr(p.fund)}</td><td className={td}>{p.amount} {p.currency}</td><td className={td}>{p.fee}</td><td className={td}>{p.net || '-'}</td><td className={td}>{fr(p.status)}{p.disputed ? ' · litige' : ''}</td><td className={td + ' whitespace-nowrap'}>{p.status === 'declared' && <Button size="sm" onClick={() => act(p.reference, 'verify', { accept: true })}>Valider</Button>}{p.status === 'succeeded' && <Button size="sm" onClick={() => act(p.reference, 'refund')}>Rembourser</Button>}<Button size="sm" variant="ghost" onClick={() => act(p.reference, 'dispute', { disputed: true })}>Litige</Button></td></tr>)}</Table>
    </div>
  );
}

function ProviderCard({ p, onSaved }: { p: any; onSaved: () => void }) {
  const ui = useUI();
  const [name, setName] = useState(p.name);
  const [fee, setFee] = useState(String(p.fee_percent ?? 0));
  const [fixed, setFixed] = useState(String(p.fee_fixed ?? 0));
  const [secret, setSecret] = useState('');
  const [hook, setHook] = useState('');
  async function save(extra: Record<string, unknown> = {}) {
    try {
      await pilot(`/providers/${p.id}/`, { method: 'PATCH', body: JSON.stringify({ name, fee_percent: fee, fee_fixed: Number(fixed) || 0, secret, webhook_secret: hook, ...extra }) });
      setSecret(''); setHook(''); ui.toast('Prestataire mis à jour.'); onSaved();
    } catch (e) { ui.toast((e as Error).message, 'err'); }
  }
  return (
    <Card title={name || p.code} subtitle={p.code}>
      <div className="mb-2 flex flex-wrap items-center gap-2 text-sm"><Badge tone={p.active ? 'green' : 'slate'}>{p.active ? 'Actif' : 'Inactif'}</Badge><Badge>{p.mode}</Badge>{p.secret_set && <span>Clé {p.secret_hint}</span>}{p.webhook_set && <span>Notification {p.webhook_hint}</span>}</div>
      <div className="grid gap-2 sm:grid-cols-2">
        <Field label="Nom"><Input value={name} onChange={(e) => setName(e.target.value)} /></Field>
        <Field label="Frais (%)"><Input value={fee} onChange={(e) => setFee(e.target.value)} /></Field>
        <Field label="Frais fixes"><Input value={fixed} onChange={(e) => setFixed(e.target.value)} /></Field>
        <Input type="password" value={secret} onChange={(e) => setSecret(e.target.value)} placeholder="Nouvelle clé API, jamais réaffichée" />
        <Input type="password" value={hook} onChange={(e) => setHook(e.target.value)} placeholder="Secret de notification" />
      </div>
      <div className="mt-2 flex flex-wrap gap-2">
        <Button size="sm" variant="primary" onClick={() => save()}>Enregistrer</Button>
        <Button size="sm" onClick={() => save({ active: !p.active })}>{p.active ? 'Désactiver' : 'Activer'}</Button>
        {p.code !== 'sandbox' && <Button size="sm" onClick={() => save({ mode: p.mode === 'live' ? 'test' : 'live', active: p.mode !== 'live' })}>{p.mode === 'live' ? 'Repasser en test' : 'Mode production'}</Button>}
      </div>
    </Card>
  );
}

function Prestataires() {
  const { data, load } = usePilot('/providers/');
  const ui = useUI();
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  if (!data) return null;
  return <div className="space-y-3">
    <Card title="Nouveau prestataire"><div className="flex flex-wrap gap-2"><Input value={code} onChange={(e) => setCode(e.target.value)} placeholder="Code" /><Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Nom" /><Button onClick={async () => { try { await pilot('/providers/', { method: 'POST', body: JSON.stringify({ code, name }) }); setCode(''); setName(''); ui.toast('Prestataire créé.'); load(); } catch (e) { ui.toast((e as Error).message, 'err'); } }}>Ajouter</Button></div></Card>
    {data.providers.map((p: any) => <ProviderCard key={p.id} p={p} onSaved={load} />)}
  </div>;
}

function CountryCard({ c, methods, providers, onSaved }: { c: any; methods: any[]; providers: any[]; onSaved: () => void }) {
  const ui = useUI();
  const [name, setName] = useState(c.name);
  const [currency, setCurrency] = useState(c.currency);
  const [dial, setDial] = useState(c.dial || '');
  const [note, setNote] = useState(c.billing_note || '');
  const [method, setMethod] = useState('mtn');
  const [label, setLabel] = useState('');
  const [provider, setProvider] = useState(providers[0]?.code || 'mtn');
  const mine = methods.filter((m) => m.country === c.code);
  async function save(extra: Record<string, unknown> = {}) {
    try { await pilot(`/countries/${c.code}/`, { method: 'PATCH', body: JSON.stringify({ name, currency, dial, billing_note: note, ...extra }) }); ui.toast('Pays mis à jour.'); onSaved(); }
    catch (e) { ui.toast((e as Error).message, 'err'); }
  }
  return (
    <Card title={`${name} (${c.code})`} action={<Button size="sm" onClick={() => save({ active: !c.active })}>{c.active ? 'Désactiver' : 'Activer'}</Button>}>
      <div className="grid gap-2 sm:grid-cols-2">
        <Field label="Nom"><Input value={name} onChange={(e) => setName(e.target.value)} /></Field>
        <Field label="Devise"><Input value={currency} onChange={(e) => setCurrency(e.target.value)} /></Field>
        <Field label="Indicatif"><Input value={dial} onChange={(e) => setDial(e.target.value)} /></Field>
        <Field label="Note de facturation"><Input value={note} onChange={(e) => setNote(e.target.value)} /></Field>
      </div>
      <Button className="mt-2" variant="primary" size="sm" onClick={() => save()}>Enregistrer</Button>
      <div className="mt-3 space-y-1 text-sm">{mine.map((m) => <div key={m.id} className="flex items-center justify-between"><span>{m.label} · {m.provider}</span><Button size="sm" variant="ghost" onClick={async () => { try { await pilot('/methods/', { method: 'POST', body: JSON.stringify({ country: c.code, code: m.code, label: m.label, provider: m.provider, active: !m.active }) }); onSaved(); } catch (e) { ui.toast((e as Error).message, 'err'); } }}>{m.active ? 'Couper' : 'Activer'}</Button></div>)}{!mine.length && <p className="text-slate-500">Aucun moyen de paiement.</p>}</div>
      <div className="mt-3 grid gap-2 sm:grid-cols-4">
        <Input value={method} onChange={(e) => setMethod(e.target.value)} placeholder="Code" />
        <Input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Libellé" />
        <Select value={provider} onChange={(e) => setProvider(e.target.value)} options={providers.map((p) => ({ value: p.code, label: p.name }))} />
        <Button onClick={async () => { try { await pilot('/methods/', { method: 'POST', body: JSON.stringify({ country: c.code, code: method, label: label || method, provider, active: true }) }); setLabel(''); ui.toast('Moyen ajouté.'); onSaved(); } catch (e) { ui.toast((e as Error).message, 'err'); } }}>Ajouter</Button>
      </div>
    </Card>
  );
}

function Pays() {
  const { data, load } = usePilot('/countries/');
  const providers = usePilot('/providers/');
  const ui = useUI();
  const [code, setCode] = useState(''); const [name, setName] = useState(''); const [currency, setCurrency] = useState('XOF'); const [dial, setDial] = useState('+229');
  if (!data) return null;
  return <div className="space-y-3"><Card title="Nouveau pays"><div className="grid gap-2 sm:grid-cols-4"><Input value={code} onChange={(e) => setCode(e.target.value)} placeholder="Code" /><Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Nom" /><Input value={currency} onChange={(e) => setCurrency(e.target.value)} placeholder="Devise" /><Input value={dial} onChange={(e) => setDial(e.target.value)} placeholder="Indicatif" /></div><Button className="mt-2" onClick={async () => { try { await pilot('/countries/', { method: 'POST', body: JSON.stringify({ code, name, currency, dial, languages: ['fr'] }) }); ui.toast('Pays ajouté.'); load(); } catch (e) { ui.toast((e as Error).message, 'err'); } }}>Ajouter</Button></Card>
    {data.countries.map((c: any) => <CountryCard key={c.code} c={c} methods={data.methods} providers={providers.data?.providers ?? []} onSaved={load} />)}</div>;
}

function FeatureCard({ f, onSaved }: { f: any; onSaved: () => void }) {
  const ui = useUI();
  const [name, setName] = useState(f.name);
  const [message, setMessage] = useState(f.unavailable_message || '');
  async function save(extra: Record<string, unknown> = {}) {
    try { await pilot('/features/', { method: 'PATCH', body: JSON.stringify({ code: f.code, name, unavailable_message: message, ...extra }) }); ui.toast('Fonction mise à jour.'); onSaved(); }
    catch (e) { ui.toast((e as Error).message, 'err'); }
  }
  return (
    <Card title={name || f.code} subtitle={f.code} action={<Button size="sm" onClick={() => save({ enabled: !f.enabled })}>{f.enabled ? 'Désactiver' : 'Activer'}</Button>}>
      <div className="grid gap-2 sm:grid-cols-2">
        <Field label="Nom affiché"><Input value={name} onChange={(e) => setName(e.target.value)} /></Field>
        <Field label="Message si indisponible"><Input value={message} onChange={(e) => setMessage(e.target.value)} /></Field>
      </div>
      <div className="mt-2 flex flex-wrap items-end gap-2">
        <Field label="Diffusion"><Select value={f.rollout} onChange={(e) => save({ rollout: e.target.value })} options={[{ value: 'on', label: 'Tout le monde' }, { value: 'off', label: 'Coupée' }, { value: 'test', label: 'Essai interne' }, { value: 'country', label: 'Pays choisis' }]} /></Field>
        <Button variant="primary" onClick={() => save()}>Enregistrer</Button>
      </div>
    </Card>
  );
}

function Fonctions() {
  const { data, load } = usePilot('/features/');
  if (!data) return null;
  return <div className="space-y-2">{data.features.map((f: any) => <FeatureCard key={f.code} f={f} onSaved={load} />)}</div>;
}

function TemplateCard({ t, onSaved }: { t: any; onSaved: () => void }) {
  const ui = useUI();
  const [subject, setSubject] = useState(t.subject || '');
  const [body, setBody] = useState(t.body || '');
  return (
    <div className="space-y-2 border-b border-slate-100 py-3">
      <p className="text-xs text-slate-500">{t.kind} · {t.channel}</p>
      <Field label="Objet"><Input value={subject} onChange={(e) => setSubject(e.target.value)} /></Field>
      <Field label="Texte"><Textarea rows={3} value={body} onChange={(e) => setBody(e.target.value)} /></Field>
      <div className="flex gap-2">
        <Button size="sm" variant="primary" onClick={async () => { try { await pilot(`/templates/${t.id}/`, { method: 'PUT', body: JSON.stringify({ subject, body, active: t.active }) }); ui.toast('Modèle enregistré.'); onSaved(); } catch (e) { ui.toast((e as Error).message, 'err'); } }}>Enregistrer</Button>
        <Button size="sm" onClick={async () => { try { await pilot(`/templates/${t.id}/`, { method: 'PUT', body: JSON.stringify({ subject, body, active: !t.active }) }); onSaved(); } catch (e) { ui.toast((e as Error).message, 'err'); } }}>{t.active ? 'Désactiver' : 'Activer'}</Button>
      </div>
    </div>
  );
}

function Notifications() {
  const ui = useUI();
  const tpl = usePilot('/templates/');
  const msg = usePilot('/messages/');
  const [userId, setUserId] = useState('');
  const [body, setBody] = useState('');
  return <div className="space-y-4">
    <Card title="Message à un utilisateur"><div className="flex gap-2"><Input value={userId} onChange={(e) => setUserId(e.target.value)} placeholder="Identifiant" /><Input value={body} onChange={(e) => setBody(e.target.value)} placeholder="Message" /><Button onClick={async () => { try { await pilot('/notify/', { method: 'POST', body: JSON.stringify({ user_id: Number(userId), body }) }); ui.toast('Message envoyé.'); setBody(''); } catch (e) { ui.toast((e as Error).message, 'err'); } }}>Envoyer</Button></div></Card>
    <Card title="Modèles de messages">{(tpl.data?.templates ?? []).map((t: any) => <TemplateCard key={t.id} t={t} onSaved={tpl.load} />)}</Card>
    <Card title="Envois">{(msg.data?.messages ?? []).slice(0, 30).map((m: any) => <div key={m.id} className="flex justify-between gap-2 text-xs"><span>{m.channel} · {m.kind} · {m.destination} · {fr(m.status)} {m.error}</span>{m.status === 'failed' && <Button size="sm" onClick={() => pilot(`/messages/${m.id}/retry/`, { method: 'POST', body: '{}' }).then(msg.load)}>Renvoyer</Button>}</div>)}</Card>
  </div>;
}

function Support() {
  const { data, load } = usePilot('/tickets/');
  const [open, setOpen] = useState<any>(null);
  const [text, setText] = useState('');
  if (!data) return null;
  return <div className="space-y-3">{data.tickets.map((t: any) => <button key={t.id} className="block w-full rounded-xl bg-white p-3 text-left text-sm ring-1 ring-slate-200 dark:bg-slate-900 dark:ring-slate-800" onClick={async () => setOpen(await pilot(`/tickets/${t.id}/`))}><b>{t.subject}</b> · {t.email} · {fr(t.status)} · {t.priority}</button>)}
    {open && <Card title={open.subject}><div className="space-y-2 text-sm">{open.messages.map((m: any, i: number) => <p key={i} className={m.internal ? 'text-slate-400' : ''}>{m.internal ? 'Note interne · ' : ''}{m.body}</p>)}<Textarea value={text} onChange={(e) => setText(e.target.value)} /><div className="flex gap-2"><Button onClick={async () => { await pilot(`/tickets/${open.id}/`, { method: 'POST', body: JSON.stringify({ body: text, status: 'progress' }) }); setText(''); setOpen(await pilot(`/tickets/${open.id}/`)); load(); }}>Répondre</Button><Button onClick={async () => { await pilot(`/tickets/${open.id}/`, { method: 'PATCH', body: JSON.stringify({ status: 'resolved' }) }); load(); }}>Résolu</Button></div></div></Card>}</div>;
}

function Roles() {
  const { data, err, load } = usePilot('/roles/');
  const [email, setEmail] = useState(''); const [password, setPassword] = useState(''); const [role, setRole] = useState('support');
  const ui = useUI();
  if (err?.includes('MFA')) return <MfaBox onReady={load} />;
  if (!data) return err ? <Err text={err} /> : null;
  return <div className="space-y-3"><Card title="Comptes d'administration">{data.staff.map((s: any) => <div key={s.id} className="flex justify-between text-sm"><span>{s.email} · {s.role_name} {s.mfa ? '· MFA' : ''}</span><Button size="sm" onClick={() => pilot(`/staff/${s.id}/`, { method: 'PATCH', body: JSON.stringify({ active: false }) }).then(load)}>Désactiver</Button></div>)}</Card>
    <Card title="Nouveau compte"><div className="grid gap-2 sm:grid-cols-3"><Input value={email} onChange={(e) => setEmail(e.target.value)} placeholder="E-mail ou téléphone" /><Input type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Mot de passe" /><Select value={role} onChange={(e) => setRole(e.target.value)} options={data.roles.map((r: any) => ({ value: r.code, label: r.name }))} /></div><Button className="mt-2" onClick={async () => { try { await pilot('/staff/', { method: 'POST', body: JSON.stringify({ email, password, role }) }); load(); } catch (e) { ui.toast((e as Error).message, 'err'); } }}>Créer</Button></Card>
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
    {data.incidents.map((i: any) => <Card key={i.id} title={i.title} subtitle={`${i.service} · ${i.severity} · ${fr(i.status)}`} action={i.status !== 'resolved' ? <Button size="sm" onClick={() => pilot(`/incidents/${i.id}/`, { method: 'PATCH', body: JSON.stringify({ status: 'resolved' }) }).then(load)}>Résoudre</Button> : undefined}><p className="text-sm">{i.detail}</p></Card>)}
    <Card title="Contrôles">{(checks.data?.checks ?? []).map((c: any, n: number) => <p key={n} className="text-sm">{c.ok ? 'OK' : 'Échec'} · {c.service} · {c.detail}</p>)}</Card></div>;
}

function Parametres() {
  const ui = useUI();
  const { data, load } = usePilot('/settings/');
  const [form, setForm] = useState<any>(null);
  const [legalKind, setLegalKind] = useState('terms');
  const [legalVersion, setLegalVersion] = useState('');
  const [legalBody, setLegalBody] = useState('');
  useEffect(() => {
    if (data) setForm({ name: data.name || '', legal_name: data.legal_name || '', support_email: data.support_email || '', support_whatsapp: data.support_whatsapp || '', announcement: data.announcement || '', maintenance_message: data.maintenance_message || '', retention_days: String(data.retention_days ?? ''), anonymize_after_days: String(data.anonymize_after_days ?? ''), max_login_attempts: String(data.max_login_attempts ?? ''), lockout_minutes: String(data.lockout_minutes ?? '') });
  }, [data]);
  if (!data || !form) return null;
  const set = (key: string, value: string) => setForm({ ...form, [key]: value });
  async function save(extra: Record<string, unknown> = {}) {
    try {
      await pilot('/settings/', { method: 'PUT', body: JSON.stringify({ ...form, retention_days: Number(form.retention_days) || 0, anonymize_after_days: Number(form.anonymize_after_days) || 0, max_login_attempts: Number(form.max_login_attempts) || 0, lockout_minutes: Number(form.lockout_minutes) || 0, ...extra }) });
      ui.toast('Paramètres enregistrés.');
      load();
    } catch (e) { ui.toast((e as Error).message, 'err'); }
  }
  return <div className="space-y-4"><Card title="Plateforme" subtitle={data.version_label}>
    <div className="grid gap-2 sm:grid-cols-2">
      <Field label="Nom"><Input value={form.name} onChange={(e) => set('name', e.target.value)} /></Field>
      <Field label="Raison sociale"><Input value={form.legal_name} onChange={(e) => set('legal_name', e.target.value)} /></Field>
      <Field label="E-mail de support"><Input value={form.support_email} onChange={(e) => set('support_email', e.target.value)} /></Field>
      <Field label="WhatsApp du support (ex. +22901970000000)"><Input value={form.support_whatsapp} onChange={(e) => set('support_whatsapp', e.target.value)} /></Field>
      <Field label="Annonce visible"><Input value={form.announcement} onChange={(e) => set('announcement', e.target.value)} /></Field>
      <Field label="Conservation (jours)"><Input value={form.retention_days} onChange={(e) => set('retention_days', e.target.value)} /></Field>
      <Field label="Anonymisation après (jours)"><Input value={form.anonymize_after_days} onChange={(e) => set('anonymize_after_days', e.target.value)} /></Field>
      <Field label="Essais de connexion"><Input value={form.max_login_attempts} onChange={(e) => set('max_login_attempts', e.target.value)} /></Field>
      <Field label="Blocage (minutes)"><Input value={form.lockout_minutes} onChange={(e) => set('lockout_minutes', e.target.value)} /></Field>
      <Field label="Message de maintenance" className="sm:col-span-2"><Input value={form.maintenance_message} onChange={(e) => set('maintenance_message', e.target.value)} /></Field>
    </div>
    <div className="mt-3 flex flex-wrap gap-2">
      <Button variant="primary" onClick={() => save()}>Enregistrer</Button>
      <Button onClick={() => save({ maintenance: !data.maintenance })}>{data.maintenance ? 'Sortir de maintenance' : 'Activer la maintenance'}</Button>
    </div>
  </Card>
  <Card title="Documents légaux">
    {data.legal.map((d: any) => <p key={d.id} className="text-sm"><b>{d.kind === 'privacy' ? 'Confidentialité' : 'Conditions'}</b> v{d.version} {d.active ? '(en vigueur)' : ''}</p>)}
    <div className="mt-3 grid gap-2">
      <Select value={legalKind} onChange={(e) => setLegalKind(e.target.value)} options={[{ value: 'terms', label: 'Conditions' }, { value: 'privacy', label: 'Confidentialité' }]} />
      <Input value={legalVersion} onChange={(e) => setLegalVersion(e.target.value)} placeholder="Version, ex. 1.1" />
      <Textarea rows={4} value={legalBody} onChange={(e) => setLegalBody(e.target.value)} placeholder="Nouveau texte. Il remplace la version en vigueur." />
      <Button onClick={async () => { try { await pilot('/legal/', { method: 'POST', body: JSON.stringify({ kind: legalKind, version: legalVersion, body: legalBody }) }); setLegalBody(''); ui.toast('Document publié.'); load(); } catch (e) { ui.toast((e as Error).message, 'err'); } }}>Publier</Button>
    </div>
  </Card></div>;
}

function Rapports() {
  const kinds = ['activity', 'signups', 'subscriptions', 'revenue', 'payments', 'refunds', 'fees', 'countries', 'features', 'cancellations'];
  const names: Record<string, string> = { activity: 'Activité', signups: 'Inscriptions', subscriptions: 'Abonnements', revenue: "Chiffre d'affaires", payments: 'Paiements', refunds: 'Remboursements', fees: 'Frais', countries: 'Pays', features: 'Fonctions', cancellations: 'Résiliations' };
  const ui = useUI();
  return <div className="flex flex-wrap gap-2">{kinds.map((k) => <span key={k} className="flex gap-1"><Button onClick={async () => { try { await downloadReport(k); } catch (e) { ui.toast((e as Error).message, 'err'); } }}>{names[k] ?? k} · CSV</Button><Button variant="ghost" onClick={() => downloadReport(k, true).catch((e) => ui.toast((e as Error).message, 'err'))}>Excel</Button></span>)}</div>;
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

const PAGES: Record<string, () => JSX.Element | null> = { tableau: Tableau, familles: Familles, utilisateurs: Utilisateurs, abonnements: Abonnements, paiements: Paiements, prestataires: Prestataires, pays: Pays, fonctions: Fonctions, notifications: Notifications, support: Support, roles: Roles, journal: Journal, incidents: Incidents, parametres: Parametres, rapports: Rapports, sauvegardes: Sauvegardes, invitations: Invitations };

export default function Pilotage() {
  const loc = useLocation();
  const [open, setOpen] = useState(false);
  // Le menu ne montre que les pages que ce rôle peut ouvrir (sans réponse du serveur : tout, comme avant).
  const [perms, setPerms] = useState<string[] | null>(null);
  useEffect(() => { pilot('/me/').then((r) => setPerms(r.perms)).catch(() => setPerms(null)); }, []);
  const allowed = (id: string) => !perms || perms.includes(NEEDS[id]);
  const key = loc.pathname.split('/').filter(Boolean)[0] || 'tableau';
  const Page = PAGES[key] ?? Tableau;
  return (
    <div className="admin-app">
      {open && <button className="admin-backdrop" aria-label="Fermer le menu" onClick={() => setOpen(false)} />}
      <aside className={`admin-side no-print${open ? ' open' : ''}`}>
        <div className="admin-brand"><span className="admin-mark" style={{ background: 'none', overflow: 'hidden' }}><img src={logoMark} alt="FinPilot" style={{ width: '100%', height: '100%', borderRadius: 'inherit' }} /></span><div><strong>FINPILOT</strong><span>Administration</span></div></div>
        <nav className="admin-nav" onClick={() => setOpen(false)}>
          {GROUPS.map((g) => ({ ...g, ids: g.ids.filter(allowed) })).filter((g) => g.ids.length).map((g) => (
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
          <div><h1>{LABEL[key] ?? 'Tableau de bord'}</h1><p>Coffres personnels illisibles · opérations de plateforme uniquement</p></div>
          <button className="admin-out" onClick={() => { clearAdminSession(); location.reload(); }}>Se déconnecter</button>
        </header>
        <main className="admin-main"><div className="admin-main-inner"><Page /></div></main>
      </div>
    </div>
  );
}
