import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import { Area, AreaChart, Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Activity, ArrowUpRight, Bell, CheckCircle2, ChevronsLeft, ChevronsRight, Moon, Sun, X, CreditCard, Download, House, Database, FileBarChart, Globe, Landmark, LayoutDashboard, LifeBuoy, LogOut, Mail, Menu, MessageSquare, RefreshCw, ScrollText, Search, Send, Settings, Shield, ShieldCheck, SlidersHorizontal, Ticket, TrendingUp, TriangleAlert, UserCheck, UserMinus, Users, Wallet, Wrench } from 'lucide-react';
import { Badge, Button, Card, Empty, Field, Input, Modal, Select, Stat, Table, Textarea, td, useUI } from '../ui/ui';
import { adminApi, adminServer, clearAdminSession, downloadReport, pilot, rememberMfa } from './session';
import { AuthenticatorQr } from './Authenticator';
import logoMark from '../assets/logo-mark.webp';

// Audit du 8 déc. 2026 : Prestataires + Pays → « Pays et paiement », Incidents + Sauvegardes → « Santé du service »,
// Rapports → bouton « Exporter » sur chaque page, Support → site MINIYI Service Client, Invitations masquées si l'inscription est ouverte.
const NAV = [
  ['tableau', 'Tableau de bord'], ['utilisateurs', 'Utilisateurs'], ['abonnements', 'Abonnements'], ['paiements', 'Paiements'],
  ['pays', 'Pays et paiement'], ['fonctions', 'Fonctions'], ['notifications', 'Notifications'],
  ['roles', 'Rôles'], ['journal', 'Journal'], ['sante', 'Santé du service'],
  ['parametres', 'Paramètres'], ['invitations', 'Invitations'], ['familles', 'Familles'], ['transmissions', 'Transmissions'],
] as const;
const GROUPS: { label: string; ids: string[] }[] = [
  { label: 'Opérations', ids: ['tableau', 'transmissions', 'utilisateurs', 'familles', 'paiements', 'invitations'] },
  { label: 'Offre', ids: ['abonnements', 'pays'] },
  { label: 'Communication', ids: ['notifications'] },
  { label: 'Contrôle', ids: ['roles', 'journal', 'sante', 'parametres', 'fonctions'] },
];
/** Anciennes adresses (favoris, liens) : elles mènent à la page qui a repris la fonction. */
const ALIAS: Record<string, string> = { prestataires: 'pays', incidents: 'sante', sauvegardes: 'sante', rapports: 'tableau', support: 'tableau' };
const REPORTS: Record<string, string> = { activity: 'Activité', signups: 'Inscriptions', subscriptions: 'Abonnements', revenue: "Chiffre d'affaires", payments: 'Paiements', refunds: 'Remboursements', fees: 'Frais', countries: 'Pays', features: 'Fonctions', cancellations: 'Résiliations' };
const EXPORTS: Record<string, string[]> = { tableau: ['activity', 'features'], utilisateurs: ['signups', 'countries'], abonnements: ['subscriptions', 'cancellations'], paiements: ['payments', 'revenue', 'refunds', 'fees'] };
/** Droits du compte connecté (null : pas encore connus, tout s'affiche comme avant). */
let PERMS_NOW: string[] | null = null;
const can = (p: string) => !PERMS_NOW || PERMS_NOW.includes(p);
const LABEL = Object.fromEntries(NAV) as Record<string, string>;
const SUB: Record<string, string> = {
  tableau: 'Vue d’ensemble de la plateforme, en temps réel.', utilisateurs: 'Rechercher un compte, le suspendre, lever une pause.', abonnements: 'Formules, prix, attributions et codes de réduction.',
  familles: 'Les familles créées et leurs membres.', paiements: 'Tous les paiements, à valider ou rembourser.', invitations: 'Codes d’invitation à l’application.',
  pays: 'Pays ouverts, devises, prestataires et moyens de paiement.', fonctions: 'Activer ou couper une fonction de l’application, par pays.',
  notifications: 'Écrire à une personne, à une liste ou à tout un groupe d’utilisateurs.', roles: 'Comptes de l’équipe, agents du service client et double authentification.',
  transmissions: 'Demandes transmises par le service client : régler, puis écrire le compte rendu.',
  journal: 'Chaque action de l’équipe, tracée.', sante: 'Pannes ouvertes, contrôles automatiques et sauvegardes.', parametres: 'Réglages généraux, envoi des e-mails, produits MINIYI et documents légaux.',
};
const GROUP_OF = Object.fromEntries(GROUPS.flatMap((g) => g.ids.map((id) => [id, g.label]))) as Record<string, string>;
const initials = (s?: string) => (s || '?').replace(/@.*/, '').split(/[.\s_-]+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase() || '?';
/** Permission qu'il faut pour ouvrir chaque page (la même que celle vérifiée par le serveur). */
const NEEDS: Record<string, string> = {
  tableau: 'dashboard.view', utilisateurs: 'users.view', familles: 'users.view', abonnements: 'subscriptions.view', paiements: 'payments.view',
  invitations: 'settings.view', pays: 'countries.view', fonctions: 'features.view', notifications: 'notifications.view',
  roles: 'roles.view', journal: 'audit.view', sante: 'incidents.view', parametres: 'settings.view', transmissions: 'escalations.manage',
};
const FR: Record<string, string> = {
  active: 'Actif', trialing: 'Essai', grace: 'Grâce', expired: 'Expiré', suspended: 'Suspendu', cancelled: 'Résilié', blocked: 'Bloqué',
  pending: 'En attente', succeeded: 'Confirmé', failed: 'Échoué', declared: 'Déclaré', refunded: 'Remboursé', sent: 'Envoyé', queued: 'En file',
  platform: 'Plateforme', group: 'Tontine', open: 'Ouvert', resolved: 'Résolu', closed: 'Clos', answered: 'Répondu', investigating: 'En cours',
};
const fr = (v?: string | null) => (v ? FR[v] ?? v : '-');
const ICONS: Record<string, typeof Shield> = {
  tableau: LayoutDashboard, utilisateurs: Users, familles: House, abonnements: CreditCard, paiements: Wallet, invitations: Ticket,
  pays: Globe, fonctions: SlidersHorizontal, notifications: Bell,
  roles: Shield, journal: ScrollText, sante: Activity, parametres: Settings, transmissions: Wrench,
};
const when = (s?: string | null) => (s ? new Date(s).toLocaleString('fr-FR') : '-');
const dayLabel = (value: unknown) => {
  const parts = String(value).slice(0, 10).split('-');
  return parts.length === 3 ? `${parts[2]}/${parts[1]}` : String(value);
};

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

const tip = {
  contentStyle: { borderRadius: 12, border: '1px solid var(--line)', background: 'var(--panel)', color: 'var(--ink)', boxShadow: '0 12px 30px -12px rgba(15,23,42,.25)', fontSize: 12, padding: '8px 12px' },
  labelStyle: { color: 'var(--muted)', fontWeight: 600, marginBottom: 2 },
};
const NAMES: Record<string, string> = { inscriptions: 'Inscriptions', montant: 'Montant', n: 'Nombre' };

const PLAN_NAMES: Record<string, string> = { decouverte: 'Free', essentiel: 'Essentiel', pro: 'Pro', famille: 'Famille', groupes: 'Groupes' };
const COUNTRY_NAMES: Record<string, string> = { BJ: 'Bénin', TG: 'Togo', CI: 'Côte d’Ivoire', SN: 'Sénégal', BF: 'Burkina Faso', ML: 'Mali', NE: 'Niger', CM: 'Cameroun', GA: 'Gabon', GH: 'Ghana', NG: 'Nigeria', FR: 'France' };
// Tables synchronisées montrées à l'équipe, en mots ; les tables techniques (taux, réglages, journal…) restent cachées.
const TABLE_NAMES: Record<string, string> = { txs: 'Opérations', accounts: 'Comptes', categories: 'Catégories', rules: 'Factures et revenus', budgets: 'Budgets', goals: 'Objectifs d’épargne', goalMoves: 'Versements d’épargne', debts: 'Dettes et prêts', cotisations: 'Tontines', projects: 'Projets', wishes: 'Envies d’achat', documents: 'Documents', occurrences: 'Échéances' };

function Trend({ data, xKey, yKey, color, kind, unit }: { data: Record<string, unknown>[]; xKey: string; yKey: string; color: string; kind: 'line' | 'bar'; unit?: string }) {
  if (!data.length || data.every((d) => !Number(d[yKey]))) return <div className="flex h-64 items-center justify-center"><p className="admin-muted">Rien sur cette période pour l’instant.</p></div>;
  // Peu de jours remplis : 14 jours suffisent, sinon une seule barre reste collée au bord droit d'un graphique vide.
  if (kind === 'bar' && data.length > 14) data = data.slice(-14);
  const axis = { fontSize: 11, fill: '#8a97a8' };
  const id = `g-${yKey}-${color.replace('#', '')}`;
  const fmtV = (v: unknown) => [`${Number(v).toLocaleString('fr-FR')}${unit ? ` ${unit}` : ''}`, NAMES[yKey] ?? yKey] as [string, string];
  return (
    <div className="h-64 w-full">
      <ResponsiveContainer width="100%" height="100%">
        {kind === 'line' ? (
          <AreaChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
            <defs><linearGradient id={id} x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor={color} stopOpacity={0.22} /><stop offset="100%" stopColor={color} stopOpacity={0} /></linearGradient></defs>
            <CartesianGrid stroke="#94a3b8" strokeOpacity={0.15} vertical={false} />
            <XAxis dataKey={xKey} tick={axis} tickLine={false} axisLine={false} minTickGap={24} tickFormatter={dayLabel} />
            <YAxis tick={axis} tickLine={false} axisLine={false} width={56} allowDecimals={false} tickFormatter={(v) => Number(v).toLocaleString('fr-FR')} />
            <Tooltip {...tip} cursor={{ stroke: '#94a3b8', strokeDasharray: '3 3' }} labelFormatter={(v) => dayLabel(v)} formatter={fmtV} />
            <Area type="monotone" dataKey={yKey} stroke={color} strokeWidth={2} fill={`url(#${id})`} dot={false} activeDot={{ r: 4, strokeWidth: 2, stroke: '#fff' }} isAnimationActive={false} />
          </AreaChart>
        ) : (
          <BarChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
            <CartesianGrid stroke="#94a3b8" strokeOpacity={0.15} vertical={false} />
            <XAxis dataKey={xKey} tick={axis} tickLine={false} axisLine={false} minTickGap={16} tickFormatter={dayLabel} />
            <YAxis tick={axis} tickLine={false} axisLine={false} width={40} allowDecimals={false} />
            <Tooltip {...tip} cursor={{ fill: 'rgba(148,163,184,.12)' }} labelFormatter={(v) => dayLabel(v)} formatter={fmtV} />
            <Bar dataKey={yKey} fill={color} radius={[4, 4, 0, 0]} maxBarSize={32} isAnimationActive={false} />
          </BarChart>
        )}
      </ResponsiveContainer>
    </div>
  );
}

/** Mini histogramme des 30 derniers jours sous un chiffre clé (lisible même avec peu de données). */
function Spark({ data, k, color }: { data: Record<string, unknown>[]; k: string; color: string }) {
  const vals = (data ?? []).map((d) => Number(d[k]) || 0);
  const max = Math.max(0, ...vals);
  if (!vals.length || !max) return null;
  return (
    <div className="admin-spark" title="30 derniers jours">
      {vals.map((v, i) => <i key={i} style={{ height: v ? `${Math.max(12, (v / max) * 100)}%` : undefined, background: v ? color : undefined }} />)}
    </div>
  );
}

function Delta({ pct }: { pct: number | null }) {
  if (pct == null) return null;
  return <span className={`admin-delta ${pct >= 0 ? 'up' : 'down'}`}>{pct >= 0 ? '↑' : '↓'} {Math.abs(pct)} %</span>;
}

function Kpi({ label, value, hint, icon, spark, tone = 'brand' }: { label: string; value: ReactNode; hint?: ReactNode; icon: ReactNode; spark?: ReactNode; tone?: 'brand' | 'amber' | 'red' | 'sky' | 'violet' }) {
  return (
    <div className={`admin-kpi t-${tone}`}>
      <div className="admin-kpi-top"><span className="admin-ic">{icon}</span><span>{label}</span></div>
      <div className="admin-kpi-val">{value}</div>
      {hint && <div className="admin-kpi-hint">{hint}</div>}
      {spark}
    </div>
  );
}

function Mini({ label, value, hint }: { label: string; value: ReactNode; hint?: ReactNode }) {
  return <div className="admin-mini"><span>{label}</span><b>{value}</b>{hint && <small>{hint}</small>}</div>;
}

function Skeleton() {
  return <div className="space-y-4"><div className="admin-skel" style={{ height: 96 }} /><div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">{[0, 1, 2, 3].map((i) => <div key={i} className="admin-skel" style={{ height: 150 }} />)}</div><div className="admin-skel" style={{ height: 300 }} /></div>;
}

/** Ce qui attend une action de l'équipe. -1 : pas le droit de voir. */
function useTodo() {
  const [todo, setTodo] = useState<Record<string, number> | null>(null);
  const load = useCallback(async () => {
    const safe = async (p: string, f: (r: any) => number) => { try { return f(await pilot(p)); } catch { return -1; } };
    const [escalations, declared, tickets, incidents, failed, holds] = await Promise.all([
      safe('/escalations/', (r) => r.counts.open + r.counts.doing),
      safe('/payments/?status=declared&fund=', (r) => r.payments.length),
      safe('/desk-stats/', (r) => r.open + r.progress),
      safe('/incidents/', (r) => r.incidents.filter((i: any) => i.status !== 'resolved').length),
      safe('/messages/', (r) => r.messages.filter((m: any) => m.status === 'failed').length),
      safe('/users/?hold=1', (r) => r.users.length),
    ]);
    setTodo({ escalations, declared, tickets, incidents, failed, holds });
  }, []);
  useEffect(() => { load(); }, [load]);
  return { todo, reload: load };
}

function Tableau() {
  const nav = useNavigate();
  const { data, err, load } = usePilot('/dashboard/');
  const { todo, reload } = useTodo();
  if (err) return <Err text={err} />;
  if (!data) return <Skeleton />;
  const days: Record<string, number>[] = data.curves?.days ?? [];
  const money = (rows: { currency: string; amount?: number; gross?: number; net?: number }[], key: 'amount' | 'gross' | 'net') => rows.map((r) => `${(r[key] ?? 0).toLocaleString('fr-FR')} ${r.currency}`).join(' · ') || '0';
  const week = (k: string) => {
    const sum = (a: Record<string, number>[]) => a.reduce((s, d) => s + (Number(d[k]) || 0), 0);
    const now = sum(days.slice(-7)); const before = sum(days.slice(-14, -7));
    return { now, pct: before >= 5 ? Math.round(((now - before) / before) * 100) : null };
  };
  // Peu de jours avec des données : des barres se lisent mieux qu'une courbe.
  const shape = (k: string): 'line' | 'bar' => (days.filter((d) => Number(d[k]) > 0).length < 10 ? 'bar' : 'line');
  const ins = week('inscriptions');
  const ca = week('montant');
  const conv = data.users.total ? Math.round((data.subscribers / data.users.total) * 100) : 0;
  const items = todo ? [
    { k: 'escalations', label: 'Transmis par le service client', hint: 'À régler, puis compte rendu', icon: <Wrench />, to: '/transmissions', tone: 'red' },
    { k: 'declared', label: 'Paiements à valider', hint: 'Déclarés par Mobile Money', icon: <Wallet />, to: '/paiements', tone: 'amber' },
    { k: 'tickets', label: 'Demandes d’aide', hint: 'Traitées dans MINIYI Service Client', icon: <LifeBuoy />, to: DESK, tone: 'sky' },
    { k: 'holds', label: 'Cagnottes en pause', hint: 'Pause de sécurité à vérifier', icon: <ShieldCheck />, to: '/utilisateurs?hold=1', tone: 'amber' },
    { k: 'incidents', label: 'Incidents ouverts', hint: 'Service à surveiller', icon: <TriangleAlert />, to: '/sante', tone: 'red' },
    { k: 'failed', label: 'Envois échoués', hint: 'E-mails ou SMS à renvoyer', icon: <Bell />, to: '/notifications', tone: 'violet' },
  ].filter((i) => todo[i.k] >= 0) : [];
  const pending = items.reduce((s, i) => s + (todo?.[i.k] ?? 0), 0) + data.alerts.length;
  return (
    <div className="space-y-7">
      <section>
        <div className="admin-sec"><h2>À traiter</h2><span className={`admin-pill ${pending ? 'warn' : 'ok'}`}>{todo ? (pending ? `${pending} en attente` : 'Tout est à jour') : '…'}</span><button className="admin-link-btn" onClick={() => { load(); reload(); }}><RefreshCw />Actualiser</button></div>
        <div className="admin-todo-grid">
          {items.map((i) => { const n = todo?.[i.k] ?? 0; return (
            <button key={i.k} className={`admin-todo t-${i.tone}${n ? '' : ' done'}`} onClick={() => (i.to.startsWith('http') ? window.open(i.to, '_blank', 'noopener') : nav(i.to))}>
              <span className="admin-ic">{n ? i.icon : <CheckCircle2 />}</span>
              <div><b>{n}</b><span>{i.label}</span><small>{n ? i.hint : 'Rien en attente'}</small></div>
              <ArrowUpRight className="admin-todo-go" />
            </button>
          ); })}
          {!todo && [0, 1, 2, 3, 4, 5].map((i) => <div key={i} className="admin-skel" style={{ height: 92 }} />)}
        </div>
        {data.alerts.length > 0 && <div className="admin-alerts">{data.alerts.map((a: any, i: number) => <div key={i}><TriangleAlert />{a.title}</div>)}</div>}
      </section>

      <section>
        <div className="admin-sec"><h2>Croissance</h2><span className="admin-sec-hint">7 derniers jours comparés aux 7 précédents</span></div>
        <div className="admin-kpi-grid">
          <Kpi label="Utilisateurs" icon={<Users />} value={data.users.total.toLocaleString('fr-FR')} hint={<><Delta pct={ins.pct} /> {ins.now} inscription(s) en 7 jours</>} spark={<Spark data={days} k="inscriptions" color="#10b981" />} />
          <Kpi label="Abonnés payants" icon={<UserCheck />} tone="violet" value={data.subscribers.toLocaleString('fr-FR')} hint={`${conv} % des comptes paient`} />
          {!data.money_hidden && <Kpi label="Revenu mensuel (MRR)" icon={<TrendingUp />} tone="sky" value={money(data.mrr, 'amount')} hint={<><Delta pct={ca.pct} /> annuel {money(data.arr, 'amount')}</>} spark={<Spark data={days} k="montant" color="#0ea5e9" />} />}
          <Kpi label="Résiliation" icon={<Activity />} tone="red" value={data.churn_rate == null ? '-' : `${Math.round(data.churn_rate * 100)} %`} hint={data.renewal_rate == null ? 'Pas encore de renouvellement mesurable' : `Renouvellement ${Math.round(data.renewal_rate * 100)} %`} />
        </div>
        <div className="admin-mini-grid">
          <Mini label="Actifs" value={data.users.active.toLocaleString('fr-FR')} hint={`${data.users.new} nouveaux`} />
          <Mini label="Inactifs" value={data.users.inactive.toLocaleString('fr-FR')} />
          {!data.money_hidden && <>
            <Mini label="Chiffre d’affaires" value={money(data.revenue, 'gross')} hint="Abonnements confirmés" />
            <Mini label="Revenu net" value={money(data.revenue, 'net')} hint="Après frais" />
            <Mini label="Paiements" value={`${data.payments.succeeded} réussis`} hint={`${data.payments.failed} échoués · ${data.payments.pending} en attente`} />
            <Mini label="Fonds de tontine" value={(data.group_funds as any[]).map((r) => `${r.gross.toLocaleString('fr-FR')} ${r.currency}`).join(' · ') || '0'} hint="En transit, hors CA" />
          </>}
        </div>
      </section>

      <div className="grid gap-4 xl:grid-cols-5">
        <Card className="xl:col-span-3" title="Inscriptions" subtitle={shape('inscriptions') === 'bar' ? '14 derniers jours' : '30 derniers jours'} action={<Delta pct={ins.pct} />}><Trend data={days} xKey="date" yKey="inscriptions" color="#10b981" kind={shape('inscriptions')} /></Card>
        <Card className="xl:col-span-2" title="Abonnements par état"><Bars rows={Object.entries(data.subscriptions).map(([k, n]) => [fr(k), Number(n)])} /></Card>
      </div>
      <div className="grid gap-4 xl:grid-cols-5">
        {!data.money_hidden && <Card className="xl:col-span-3" title="Chiffre d’affaires confirmé" subtitle={`${shape('montant') === 'bar' ? 14 : 30} derniers jours, ${data.curves?.currency || 'XOF'}, hors fonds de tontine`} action={<Delta pct={ca.pct} />}><Trend data={days} xKey="date" yKey="montant" color="#0ea5e9" kind={shape('montant')} unit={data.curves?.currency || 'XOF'} /></Card>}
        <Card className={data.money_hidden ? 'xl:col-span-5' : 'xl:col-span-2'} title="Abonnés par formule"><Bars rows={(data.by_plan as any[]).map((r) => [PLAN_NAMES[r.plan__code] ?? r.plan__code, Number(r.n)])} /></Card>
      </div>
      {!data.money_hidden && <RevenueMonths rows={data.revenue_months ?? []} currency={data.curves?.currency || 'XOF'} />}
      <DeskCard />
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Utilisateurs par pays"><Bars rows={(data.by_country as any[]).map((r) => [COUNTRY_NAMES[r.country] ?? (r.country || 'Pays inconnu'), Number(r.n)])} /></Card>
        <Card title="Usage des fonctions" subtitle="Nombre d’éléments enregistrés par les clients. Le contenu reste chiffré."><Bars rows={(data.usage as any[]).filter((u) => TABLE_NAMES[u.table]).map((u) => [TABLE_NAMES[u.table], Number(u.n)])} /></Card>
      </div>
    </div>
  );
}

const DESK = 'https://miniyi-support.web.app/';
const PLAN_COLORS = ['#10b981', '#0ea5e9', '#8b5cf6', '#f59e0b', '#ef4444', '#64748b'];

/** Revenus confirmés des 6 derniers mois, par formule (hors fonds de tontine). */
function RevenueMonths({ rows, currency }: { rows: { month: string; plan: string; currency: string; amount: number }[]; currency: string }) {
  const mine = rows.filter((r) => r.currency === currency);
  const plans = [...new Set(mine.map((r) => r.plan))];
  const months: Record<string, any>[] = [];
  for (const r of mine) {
    let m = months.find((x) => x.month === r.month);
    if (!m) { m = { month: r.month }; months.push(m); }
    m[r.plan] = (m[r.plan] ?? 0) + r.amount;
  }
  const label = (v: unknown) => { const [y, mo] = String(v).split('-'); return new Date(Number(y), Number(mo) - 1, 1).toLocaleDateString('fr-FR', { month: 'short', year: '2-digit' }); };
  const axis = { fontSize: 11, fill: '#8a97a8' };
  return (
    <Card title="Revenus par mois et par formule" subtitle={`6 derniers mois, ${currency}, paiements confirmés`}>
      {!months.length ? <p className="admin-muted">Aucun paiement confirmé sur ces 6 mois.</p> : (
        <div className="h-64 w-full"><ResponsiveContainer width="100%" height="100%">
          <BarChart data={months} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
            <CartesianGrid stroke="#94a3b8" strokeOpacity={0.15} vertical={false} />
            <XAxis dataKey="month" tick={axis} tickLine={false} axisLine={false} tickFormatter={label} />
            <YAxis tick={axis} tickLine={false} axisLine={false} width={64} tickFormatter={(v) => Number(v).toLocaleString('fr-FR')} />
            <Tooltip {...tip} cursor={{ fill: 'rgba(148,163,184,.12)' }} labelFormatter={label} formatter={(v, n) => [`${Number(v).toLocaleString('fr-FR')} ${currency}`, String(n)]} />
            {plans.map((p, i) => <Bar key={p} dataKey={p} stackId="r" fill={PLAN_COLORS[i % PLAN_COLORS.length]} maxBarSize={44} isAnimationActive={false} radius={i === plans.length - 1 ? [4, 4, 0, 0] : undefined} />)}
          </BarChart>
        </ResponsiveContainer></div>
      )}
      {plans.length > 0 && <div className="admin-legend">{plans.map((p, i) => <span key={p}><i style={{ background: PLAN_COLORS[i % PLAN_COLORS.length] }} />{p}</span>)}</div>}
    </Card>
  );
}

/** Le service client en chiffres. Le travail lui-même se fait sur le site MINIYI Service Client. */
function DeskCard() {
  const { data } = usePilot('/desk-stats/');
  if (!data) return null;
  const wait = data.first_response_minutes;
  const fmt = wait == null ? '-' : wait < 60 ? `${wait} min` : `${Math.round(wait / 6) / 10} h`;
  return (
    <Card title="Service client MINIYI" subtitle="Lecture seule. Les demandes se traitent sur le site du service client." action={<a className="admin-link-btn" href={data.desk_url || DESK} target="_blank" rel="noopener noreferrer"><ArrowUpRight />Ouvrir</a>}>
      <div className="admin-mini-grid" style={{ marginTop: 0 }}>
        <Mini label="Nouvelles" value={data.open} hint={`${data.unassigned} sans agent`} />
        <Mini label="En cours" value={data.progress} hint={`${data.urgent} urgente(s)`} />
        <Mini label="En attente du client" value={data.waiting} />
        <Mini label="Première réponse" value={fmt} hint="Moyenne sur 30 jours" />
        <Mini label="Résolues" value={data.resolved_week} hint="7 derniers jours" />
      </div>
    </Card>
  );
}

/** Exports CSV et Excel de la page (ancienne page Rapports). */
function ExportMenu({ kinds }: { kinds: string[] }) {
  const ui = useUI();
  const [open, setOpen] = useState(false);
  return (
    <div className="admin-export">
      <Button size="sm" variant="soft" icon={<Download size={14} />} onClick={() => setOpen(!open)}>Exporter</Button>
      {open && <div className="admin-export-menu" onMouseLeave={() => setOpen(false)}>{kinds.map((k) => <div key={k}><span><FileBarChart size={14} />{REPORTS[k] ?? k}</span><button onClick={() => downloadReport(k).catch((e) => ui.toast((e as Error).message, 'err'))}>CSV</button><button onClick={() => downloadReport(k, true).catch((e) => ui.toast((e as Error).message, 'err'))}>Excel</button></div>)}</div>}
    </div>
  );
}

function MfaBox({ onReady }: { onReady: () => void }) {
  const ui = useUI();
  const [secret, setSecret] = useState('');
  const [otpauth, setOtpauth] = useState('');
  const [code, setCode] = useState('');
  const [needCurrent, setNeedCurrent] = useState(false);
  const [current, setCurrent] = useState('');
  return (
    <Card title="Double authentification">
      <p className="mb-3 text-sm text-slate-500">Saisis le code à 6 chiffres de ton application d'authentification. Pour remplacer l'appareil, génère un nouveau code à scanner.</p>
      <div className="flex gap-2"><Input value={code} onChange={(e) => setCode(e.target.value)} placeholder="123 456" inputMode="numeric" /><Button onClick={async () => { try { const r = await adminApi('/pilotage/mfa/verify/', { method: 'POST', body: JSON.stringify({ code }) }); rememberMfa(r.token); onReady(); } catch (e) { ui.toast((e as Error).message, 'err'); } }}>Confirmer la session</Button></div>
      {!secret ? <Button className="mt-3" onClick={async () => { try { const r = await adminApi('/pilotage/mfa/setup/', { method: 'POST', body: '{}' }); setSecret(r.secret); setOtpauth(r.otpauth); setNeedCurrent(!!r.need_current); } catch (e) { ui.toast((e as Error).message, 'err'); } }}>Nouvel appareil</Button> : <div className="mt-3 space-y-2"><AuthenticatorQr otpauth={otpauth} /><p className="break-all text-center font-mono text-xs text-slate-500">{secret}</p>{needCurrent && <Input value={current} onChange={(e) => setCurrent(e.target.value)} placeholder="Code de l'appareil actuel" inputMode="numeric" />}<p className="text-xs text-slate-500">{needCurrent ? 'Saisis en haut le code du nouvel appareil, ici celui de l’appareil actuel.' : 'Saisis en haut le code affiché par le nouvel appareil.'}</p><Button variant="primary" onClick={async () => { try { const r = await adminApi('/pilotage/mfa/confirm/', { method: 'POST', body: JSON.stringify({ code, current }) }); rememberMfa(r.token); onReady(); } catch (e) { ui.toast((e as Error).message, 'err'); } }}>Activer ce code</Button></div>}
    </Card>
  );
}

/** Petites barres horizontales : un libellé, un nombre, la part du plus grand. */
function Bars({ rows }: { rows: [string, number][] }) {
  if (!rows.length) return <p className="admin-muted">Rien pour l’instant.</p>;
  const max = Math.max(1, ...rows.map((r) => r[1]));
  return <div className="space-y-3">{rows.map(([k, n]) => <div key={k}><div className="flex justify-between text-sm"><span className="font-medium">{k}</span><span className="font-semibold tabular-nums">{n.toLocaleString('fr-FR')}</span></div><div className="admin-bar"><i style={{ width: `${Math.max(3, (n / max) * 100)}%` }} /></div></div>)}</div>;
}

function Err({ text }: { text: string }) {
  return <Card><Empty icon={<Shield size={32} />} title="Back-office indisponible" text={text} /></Card>;
}

/** Mot de passe oublié sans SMS ni e-mail : le super administrateur crée un code (24 h) et le dicte au client,
 *  après avoir vérifié que c'est bien lui (rappel sur son numéro, questions). Le client le saisit dans
 *  « Mot de passe oublié ? › J'ai déjà un code ». */
function ResetCode({ user }: { user: any }) {
  const ui = useUI();
  const [code, setCode] = useState<{ code: string; emailed: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => setCode(null), [user.id]);
  const make = async () => {
    const ok = await ui.confirm({
      title: 'Créer un code pour un nouveau mot de passe ?',
      text: `Ce code ouvre le compte ${user.email}. Ne le donne qu'après avoir vérifié que c'est bien la personne : rappelle-la sur son numéro et pose-lui une question. Sa cagnotte familiale sera en pause 48 h.`,
    });
    if (!ok) return;
    setBusy(true);
    try { const r = await adminApi(`/admin/users/${user.id}/reset-code/`, { method: 'POST' }); setCode({ code: r.code, emailed: r.emailed }); }
    catch (e) { ui.toast((e as Error).message, 'err'); }
    finally { setBusy(false); }
  };
  return (
    <div className="mt-3 rounded-xl bg-slate-50 p-3 text-sm dark:bg-white/5">
      <div className="font-semibold">Mot de passe oublié</div>
      {code ? (
        <>
          <p className="mt-1 text-slate-600 dark:text-slate-300">Dicte ce code au client. Valable 24 h, une seule fois{code.emailed ? ' (envoyé aussi par e-mail)' : ''}.</p>
          <p className="mt-2 select-all text-center font-mono text-2xl font-bold tracking-[.2em]">{code.code}</p>
          <p className="mt-2 text-xs text-slate-500">Sur son téléphone : « Mot de passe oublié ? », puis « J'ai déjà un code », son numéro, ce code et son nouveau mot de passe.</p>
        </>
      ) : (
        <>
          <p className="mt-1 text-xs text-slate-500">Quand le client ne reçoit pas de SMS : crée un code et dicte-le-lui.</p>
          <Button className="mt-2" variant="soft" disabled={busy} onClick={make}>Créer un code pour nouveau mot de passe</Button>
        </>
      )}
    </div>
  );
}

type UserAct = 'suspend' | 'reactivate' | 'block' | 'anonymize';
const USER_ACTS: Record<UserAct, { title: string; text: string; label: string; min: number; typed?: string; danger?: boolean }> = {
  suspend: { title: 'Suspendre ce compte ?', text: 'La personne ne peut plus se connecter tant que le compte est suspendu. Ses données restent intactes et tu peux le réactiver.', label: 'Suspendre', min: 0 },
  reactivate: { title: 'Réactiver ce compte ?', text: 'La personne peut de nouveau se connecter.', label: 'Réactiver', min: 0 },
  block: { title: 'Bloquer ce compte ?', text: 'Blocage pour fraude ou abus : la personne ne peut plus se connecter. Le motif est gardé dans le journal.', label: 'Bloquer', min: 10, danger: true },
  anonymize: { title: 'Anonymiser ce compte ?', text: 'Définitif : le coffre synchronisé est effacé et l’identité retirée. Les paiements restent, sans le nom.', label: 'Anonymiser', min: 10, typed: 'ANONYMISER', danger: true },
};

/** Une fenêtre par action : le motif se saisit dedans, le bouton reste gris tant qu'il manque quelque chose. */
function UserActionDialog({ act, onClose, onDone }: { act: UserAct | null; onClose: () => void; onDone: (a: UserAct, reason: string) => Promise<boolean> }) {
  const [reason, setReason] = useState('');
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { setReason(''); setTyped(''); setBusy(false); }, [act]);
  if (!act) return null;
  const c = USER_ACTS[act];
  const left = Math.max(0, c.min - reason.trim().length);
  const ok = !left && (!c.typed || typed.trim().toUpperCase() === c.typed) && !busy;
  const go = async () => { if (!ok) return; setBusy(true); if (await onDone(act, reason.trim())) onClose(); else setBusy(false); };
  return (
    <Modal open onClose={onClose} title={c.title} footer={<><Button variant="ghost" onClick={onClose}>Annuler</Button><Button variant={c.danger ? 'danger' : 'primary'} disabled={!ok} onClick={go}>{busy ? 'Un instant…' : c.label}</Button></>}>
      <div className="space-y-3 text-sm text-slate-600 dark:text-slate-300">
        <p>{c.text}</p>
        <Field label={c.min ? `Motif (obligatoire, ${c.min} caractères minimum)` : 'Motif (facultatif)'}>
          <Textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={2} autoFocus placeholder={act === 'anonymize' ? 'Ex. : demande écrite du client reçue le 20/12' : act === 'block' ? 'Ex. : fraude au paiement signalée par MTN' : 'Ex. : appareil perdu, à la demande du client'} />
        </Field>
        {c.min > 0 && <p className={`text-xs ${left ? 'text-amber-600' : 'text-emerald-600'}`}>{left ? `Encore ${left} caractère${left > 1 ? 's' : ''}.` : 'Motif suffisant.'}</p>}
        {c.typed && <Field label={<>Pour confirmer, tape <b>{c.typed}</b></>}><Input value={typed} onChange={(e) => setTyped(e.target.value)} autoCapitalize="characters" /></Field>}
      </div>
    </Modal>
  );
}

function Utilisateurs() {
  const ui = useUI();
  const nav = useNavigate();
  const search = new URLSearchParams(useLocation().search);
  const [q, setQ] = useState(() => search.get('q') ?? '');
  const [hold, setHold] = useState(() => search.get('hold') === '1');
  const [rows, setRows] = useState<any[]>([]);
  const [one, setOne] = useState<any>(null);
  const [dialog, setDialog] = useState<UserAct | null>(null);
  const [note, setNote] = useState('');
  const load = async () => { const r = await pilot(`/users/?q=${encodeURIComponent(q)}${hold ? '&hold=1' : ''}`); setRows(r.users); };
  useEffect(() => { load().catch((e) => ui.toast((e as Error).message, 'err')); }, [hold]); // eslint-disable-line
  const open = async (id: number) => setOne(await pilot(`/users/${id}/`));
  useEffect(() => { if (!one) return; const h = (e: KeyboardEvent) => { if (e.key === 'Escape') setOne(null); }; addEventListener('keydown', h); return () => removeEventListener('keydown', h); }, [one]);
  const act = async (action: string, reason = ''): Promise<boolean> => {
    if (!one) return false;
    try { await pilot(`/users/${one.id}/`, { method: 'PATCH', body: JSON.stringify({ action, reason }) }); load(); await open(one.id); ui.toast(DONE[action] ?? 'Compte mis à jour'); return true; }
    catch (e) { ui.toast((e as Error).message, 'err'); return false; }
  };
  return (
    <div className="space-y-4">
      <form className="admin-toolbar" onSubmit={(e) => { e.preventDefault(); load(); }}><Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Nom, e-mail, téléphone, identifiant" /><Button variant="primary" type="submit" icon={<Search size={15} />}>Chercher</Button><button type="button" className={`admin-filter${hold ? ' on' : ''}`} aria-pressed={hold} onClick={() => setHold(!hold)}><ShieldCheck size={14} />Cagnottes en pause</button></form>
      <Card pad={false}><div className="px-3 py-3 sm:px-4"><Table head={['Compte', 'Pays', 'Formule', 'Vérifié', 'État', '']}>{rows.map((u) => <tr key={u.id}><td className={td}><span className="flex items-center gap-2.5"><span className="admin-avatar-sm">{initials(u.email)}</span><span className="font-medium">{u.email}</span></span></td><td className={td}>{u.country || '-'}</td><td className={td}>{u.family_plan ? <>{u.family_plan} <span className="text-xs text-slate-500">(famille)</span></> : u.plan_name || u.plan || '-'}</td><td className={td}><span className="flex gap-1">{u.email_verified && <Badge tone="blue">e-mail</Badge>}{u.phone_verified && <Badge tone="blue">tél.</Badge>}{!u.email_verified && !u.phone_verified && <span className="text-slate-400">-</span>}</span></td><td className={td}>{u.is_active ? <Badge tone="green">{fr(u.status)}</Badge> : <Badge tone="red">{fr(u.status)}</Badge>}</td><td className={td}><Button size="sm" onClick={() => open(u.id)}>Ouvrir</Button></td></tr>)}</Table></div></Card>
      {one && <div className="admin-drawer-wrap" onClick={() => setOne(null)}><aside className="admin-drawer" role="dialog" aria-label="Fiche du compte" onClick={(e) => e.stopPropagation()}>
        <div className="admin-drawer-head"><span className="admin-avatar lg">{initials(one.email)}</span><div className="min-w-0 flex-1"><h3>{one.email}</h3><p>{one.phone || 'Pas de téléphone'}</p></div><button className="admin-icon-btn" aria-label="Fermer" onClick={() => setOne(null)}><X size={18} /></button></div>
        <div className="admin-facts"><div><span>Inscrit</span><b>{when(one.date_joined)}</b></div><div><span>Dernière connexion</span><b>{when(one.last_login)}</b></div><div><span>Paiements</span><b>{(one.payments ?? []).length}</b></div><div><span>Cagnotte</span><b>{one.pot_hold_until ? 'En pause' : 'Normale'}</b></div></div>
        <div className="admin-drawer-body"><Button className="mb-3 w-full" variant="soft" icon={<Send size={15} />} onClick={() => nav(`/notifications?to=${one.id}&email=${encodeURIComponent(one.email)}`)}>Envoyer un message à cette personne</Button>
        <p className="mb-2 text-xs text-slate-500">Les mots de passe, codes PIN et opérations du coffre ne sont pas accessibles.</p>
        <div className="mt-2 flex flex-wrap gap-2">
          {one.is_active ? <Button onClick={() => setDialog('suspend')}>Suspendre</Button> : <Button onClick={() => setDialog('reactivate')}>Réactiver</Button>}
          {one.pot_hold_until && <Button onClick={() => act('end_hold')}>Lever la pause cagnotte (jusqu'au {new Date(one.pot_hold_until).toLocaleString('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })})</Button>}
          {one.status !== 'blocked' && <Button variant="danger" onClick={() => setDialog('block')}>Bloquer</Button>}
          <Button variant="danger" onClick={() => setDialog('anonymize')}>Anonymiser</Button>
        </div>
        <p className="mt-1 text-xs text-slate-500">État actuel : <b>{fr(one.status)}</b>. La suppression du compte se fait par le client lui-même (son coffre est chiffré).</p>
        <div className="mt-3 rounded-2xl border border-slate-200 p-3 dark:border-white/10">
          <p className="text-sm font-semibold">Dépannage rapide</p>
          <p className="mb-2 text-xs text-slate-500">Pour les petits soucis de compte. Le coffre (les chiffres du client) reste chiffré : personne ne peut le lire ni le corriger ici.</p>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="soft" onClick={async () => { try { const r = await pilot(`/users/${one.id}/`, { method: 'PATCH', body: JSON.stringify({ action: 'unlock_login' }) }); ui.toast(r.cleared ? 'Connexion débloquée : le client peut réessayer tout de suite' : 'Aucun blocage de connexion en cours'); } catch (e) { ui.toast((e as Error).message, 'err'); } }}>Débloquer la connexion (« Trop de tentatives »)</Button>
            <Button size="sm" variant="soft" onClick={async () => { if (!(await ui.confirm({ title: 'Déconnecter tous ses appareils ?', text: 'Utile si le téléphone est perdu ou volé. La personne devra se reconnecter avec son mot de passe.' }))) return; try { await pilot(`/users/${one.id}/`, { method: 'PATCH', body: JSON.stringify({ action: 'logout_all' }) }); ui.toast('Tous ses appareils sont déconnectés'); open(one.id); } catch (e) { ui.toast((e as Error).message, 'err'); } }}>Déconnecter tous ses appareils</Button>
            {can('subscriptions.grant') && <Button size="sm" variant="soft" onClick={() => nav(`/abonnements?email=${encodeURIComponent(one.username || one.email)}`)}>Accorder ou prolonger une formule</Button>}
          </div>
        </div>
        {can('roles.manage') && <ResetCode user={one} />}
        <div className="mt-3 flex gap-2"><Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Note interne" /><Button onClick={async () => {
          if (!note.trim()) return ui.toast('Écris la note avant de cliquer sur Noter.', 'err');
          try { await pilot(`/users/${one.id}/notes/`, { method: 'POST', body: JSON.stringify({ body: note }) }); setNote(''); open(one.id); ui.toast('Note ajoutée'); }
          catch (e) { ui.toast((e as Error).message, 'err'); }
        }}>Noter</Button></div>
        <div className="mt-3 space-y-1 text-sm">{one.notes?.map((n: any) => <p key={n.id}>{when(n.at)} · {n.body}</p>)}{one.requests?.map((r: any) => <p key={r.id}><Badge>{r.kind}</Badge> {fr(r.status)}. {r.note} <Button size="sm" onClick={async () => { await pilot(`/requests/${r.id}/`, { method: 'PATCH', body: JSON.stringify({ status: 'resolved' }) }); open(one.id); }}>Clore</Button></p>)}</div>
        <Table head={['Paiement', 'Fonds', 'Montant', 'Statut']} className="mt-3">{(one.payments ?? []).map((p: any) => <tr key={p.reference}><td className={td + ' font-mono text-xs'}>{p.reference}</td><td className={td}>{fr(p.fund)}</td><td className={td}>{p.amount} {p.currency}</td><td className={td}>{fr(p.status)}</td></tr>)}</Table>
      </div>
      </aside></div>}
      <UserActionDialog act={dialog} onClose={() => setDialog(null)} onDone={(a, r) => act(a, r)} />
    </div>
  );
}
const DONE: Record<string, string> = { suspend: 'Compte suspendu', reactivate: 'Compte réactivé', block: 'Compte bloqué', anonymize: 'Compte anonymisé', end_hold: 'Pause cagnotte levée' };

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
  const loc = useLocation();
  const [userEmail, setUserEmail] = useState(() => new URLSearchParams(loc.search).get('email') ?? '');
  const [plan, setPlan] = useState('essentiel');
  const [promoPlan, setPromoPlan] = useState(''); // menu à part : avant, le code de réduction et l'attribution partageaient la même formule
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
        <Button className="mt-2" variant="primary" onClick={async () => { if (!userEmail.trim()) return ui.toast('Écris l’e-mail ou le numéro du client.', 'err'); if (reason.trim().length < 5) return ui.toast('Écris un motif (5 caractères minimum), ex. : geste commercial.', 'err'); try { await pilot('/subscriptions/', { method: 'POST', body: JSON.stringify({ email: userEmail.trim(), plan, days: Number(days), reason, cycle: 'monthly' }) }); ui.toast('Abonnement accordé.'); loadSubs(); } catch (e) { ui.toast((e as Error).message, 'err'); } }}>Accorder</Button>
      </Card>
      <Card title="Abonnements en cours">
        <Select className="mb-3 max-w-xs" value={status} onChange={(e) => setStatus(e.target.value)} options={[{ value: '', label: 'Tous les états' }, { value: 'active', label: 'Actif' }, { value: 'trialing', label: 'Essai' }, { value: 'grace', label: 'Grâce' }, { value: 'suspended', label: 'Suspendu' }, { value: 'cancelled', label: 'Résilié' }]} />
        <div className="admin-rows">{subs.map((s) => <div key={s.id} className="admin-row"><span className="admin-row-main"><span className="admin-avatar-sm">{initials(s.email)}</span><span><b>{s.email}</b><small>{s.plan_name} · jusqu’au {when(s.expires_at)}</small></span><Badge tone={s.status === 'active' ? 'green' : s.status === 'trialing' ? 'blue' : s.status === 'grace' ? 'amber' : 'slate'}>{fr(s.status)}</Badge></span><span className="admin-row-act"><Button size="sm" onClick={() => touch(s.id, { action: 'extend', days: 30, reason: 'prolongation' })}>+ 30 jours</Button><Button size="sm" onClick={() => touch(s.id, { action: 'suspend', reason: 'suspension' })}>Suspendre</Button><Button size="sm" onClick={() => touch(s.id, { action: 'reactivate', reason: 'réactivation' })}>Réactiver</Button><Button size="sm" variant="ghost" onClick={() => touch(s.id, { action: 'cancel', reason: 'résiliation' })}>Résilier</Button></span></div>)}{!subs.length && <p className="text-sm text-slate-500">Aucun abonnement pour ce filtre.</p>}</div>
      </Card>
      <Card title="Codes de réduction">
        <div className="grid gap-2 sm:grid-cols-4">
          <Field label="Code"><Input value={code} onChange={(e) => setCode(e.target.value)} /></Field>
          <Field label="Réduction (%)"><Input value={percent} onChange={(e) => setPercent(e.target.value)} /></Field>
          <Field label="Formule"><Select value={promoPlan} onChange={(e) => setPromoPlan(e.target.value)} options={[{ value: '', label: 'Toutes' }, ...planOptions]} /></Field>
          <div className="flex items-end"><Button onClick={async () => { try { await pilot('/promos/', { method: 'POST', body: JSON.stringify({ code, percent: Number(percent) || 0, plan: promoPlan }) }); setCode(''); ui.toast('Code créé.'); promos.load(); } catch (e) { ui.toast((e as Error).message, 'err'); } }}>Créer</Button></div>
        </div>
        <div className="admin-rows mt-3">{(promos.data?.promos ?? []).map((p: any) => <div key={p.id} className="admin-row"><span className="admin-row-main"><span className={`admin-dot${p.active ? ' ok' : ''}`} /><span><b className="font-mono">{p.code}</b><small>{p.percent ? `${p.percent} %` : `${p.amount_off} ${p.currency}`} · utilisé {p.uses}/{p.max_uses || '∞'} · {p.plan || 'toutes les formules'}</small></span></span><Button size="sm" onClick={async () => { try { await pilot(`/promos/${p.id}/`, { method: 'PATCH', body: JSON.stringify({ active: !p.active }) }); promos.load(); } catch (e) { ui.toast((e as Error).message, 'err'); } }}>{p.active ? 'Désactiver' : 'Activer'}</Button></div>)}</div>
      </Card>
    </div>
  );
}

function Familles() {
  const ui = useUI();
  const loc = useLocation(); // hors de useState : un hook ne s'appelle pas dans une fonction d'initialisation
  const [q, setQ] = useState(() => new URLSearchParams(loc.search).get('q') ?? '');
  const [rows, setRows] = useState<any[]>([]);
  const load = async () => { const r = await pilot(`/families/?q=${encodeURIComponent(q)}`); setRows(r.families); };
  useEffect(() => { load().catch((e) => ui.toast((e as Error).message, 'err')); }, []); // eslint-disable-line
  return (
    <div className="space-y-4">
      <p className="text-sm text-slate-500">Famille : 5 personnes incluses, 50 F par personne en plus. Le budget commun est chiffré, seuls les membres le lisent.</p>
      <form className="admin-toolbar" onSubmit={(e) => { e.preventDefault(); load(); }}><Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Nom de la famille, numéro ou e-mail d'un membre" /><Button variant="primary" type="submit" icon={<Search size={15} />}>Chercher</Button></form>
      {!rows.length && <Card><Empty icon={<House size={32} />} title="Aucune famille" text="Les familles apparaissent ici quand un client Famille crée la sienne." /></Card>}
      {rows.map((f) => (
        <Card key={f.id} title={f.name} subtitle={`Créée le ${when(f.created_at)} par ${f.owner_email} · ${f.entries} ligne(s) de budget commun`} action={<Badge tone={f.active ? 'green' : 'amber'}>{f.active ? 'Formule active' : 'Formule inactive'}</Badge>}>
          <Table head={['Membre', 'État', 'Rejoint le']}>{f.members.map((m: any) => <tr key={m.email}><td className={td}>{m.email}{m.owner ? ' (créateur)' : ''}</td><td className={td}>{m.status === 'active' ? <Badge tone="green">Membre</Badge> : <Badge tone="amber">Invité</Badge>}</td><td className={td}>{when(m.joined_at)}</td></tr>)}</Table>
        </Card>
      ))}
    </div>
  );
}

const DIRECT_NAMES: Record<string, string> = { 'direct-mtn': 'MTN MoMo', 'direct-moov': 'Moov Money', 'direct-celtiis': 'Celtiis Cash' };

function Paiements() {
  const ui = useUI();
  const [status, setStatus] = useState('');
  const [fund, setFund] = useState('');
  const [rows, setRows] = useState<any[]>([]);
  const load = async () => setRows((await pilot(`/payments/?status=${status}&fund=${fund}`)).payments);
  useEffect(() => { load().catch((e) => ui.toast((e as Error).message, 'err')); }, [status, fund]); // eslint-disable-line
  const PAY_DONE: Record<string, string> = { verify: 'Paiement validé', refund: 'Paiement marqué remboursé', dispute: 'Paiement mis en litige' };
  const act = async (ref: string, action: string, extra = {}) => {
    if (action !== 'verify' && !(await ui.confirm({ title: action === 'refund' ? `Marquer ${ref} comme remboursé ?` : `Mettre ${ref} en litige ?`, text: action === 'refund' ? 'L’argent se rend chez l’opérateur (MTN, Moov…) ; ici on note seulement le remboursement et l’abonnement s’arrête.' : 'Le paiement est signalé pour vérification. Rien n’est débité ni rendu.', danger: action === 'refund' }))) return;
    try { await pilot(`/payments/${ref}/`, { method: 'POST', body: JSON.stringify({ action, reason: 'traitement back-office', ...extra }) }); ui.toast(PAY_DONE[action] ?? 'Fait'); load(); } catch (e) { ui.toast((e as Error).message, 'err'); }
  };
  // Paiement déclaré : on compare avec le SMS reçu avant de valider ou de refuser.
  const [one, setOne] = useState<any>(null);
  const [why, setWhy] = useState('');
  const [busy, setBusy] = useState(false);
  const decide = async (accept: boolean) => {
    setBusy(true);
    try {
      const r = await pilot(`/payments/${one.reference}/`, { method: 'POST', body: JSON.stringify({ action: 'verify', accept, reason: why.trim() }) });
      if (accept && r.status !== 'succeeded') ui.toast('Refusé : cette référence a déjà servi pour un autre paiement.', 'err');
      else ui.toast(accept ? 'Paiement validé, le client est prévenu.' : 'Paiement refusé, le client est prévenu.');
      setOne(null); load();
    } catch (e) { ui.toast((e as Error).message, 'err'); }
    finally { setBusy(false); }
  };
  return (
    <div className="space-y-3">
      <Modal open={!!one} onClose={() => setOne(null)} title="Vérifier ce paiement">
        {one && <div className="space-y-3 text-sm">
          <p>Cherche ce transfert dans les SMS ou l'historique de ton compte Mobile Money. Tout doit correspondre.</p>
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2">
            <dt className="text-slate-500">Montant</dt><dd className="font-bold">{Number(one.amount).toLocaleString('fr-FR')} {one.currency}</dd>
            <dt className="text-slate-500">Référence du SMS</dt><dd className="break-all font-mono">{one.provider_ref || '-'}</dd>
            <dt className="text-slate-500">Envoyé depuis</dt><dd>{one.sender || one.phone || '-'}</dd>
            <dt className="text-slate-500">Reçu sur</dt><dd>{DIRECT_NAMES[one.method] ?? '-'}</dd>
            <dt className="text-slate-500">Pour</dt><dd>{one.label}{one.credit ? ` (${one.credit} ${one.currency} de jours déjà payés déduits)` : ''}</dd>
            <dt className="text-slate-500">Client</dt><dd className="break-all">{one.email}</dd>
            <dt className="text-slate-500">Date</dt><dd>{when(one.created_at)}</dd>
          </dl>
          <Field label="Motif, envoyé au client si tu refuses"><Input value={why} onChange={(e) => setWhy(e.target.value)} placeholder="ex. Aucun argent reçu avec cette référence" /></Field>
          <div className="flex gap-2">
            <Button variant="primary" disabled={busy} onClick={() => decide(true)}>Argent reçu, valider</Button>
            <Button variant="danger" disabled={busy || why.trim().length < 5} onClick={() => decide(false)}>Refuser</Button>
          </div>
        </div>}
      </Modal>
      <p className="text-sm text-slate-500">Les lignes « group » appartiennent aux tontines. Elles sont séparées du chiffre d'affaires FINPILOT.</p>
      <div className="admin-toolbar"><Select value={status} onChange={(e) => setStatus(e.target.value)} options={['', 'pending', 'succeeded', 'failed', 'declared', 'refunded'].map((v) => ({ value: v, label: v ? fr(v) : 'Tous les statuts' }))} /><Select value={fund} onChange={(e) => setFund(e.target.value)} options={[{ value: '', label: 'Tous les fonds' }, { value: 'platform', label: 'Revenus FINPILOT' }, { value: 'group', label: 'Fonds de groupe' }]} /></div>
      <Card pad={false}><div className="px-3 py-3 sm:px-4"><Table head={['Réf.', 'Fonds', 'Montant', 'Frais', 'Net', 'Statut', '']}>{rows.map((p) => <tr key={p.reference}><td className={td + ' font-mono text-xs'}>{p.reference}<div className="text-slate-400">{p.email}</div></td><td className={td}>{fr(p.fund)}</td><td className={td}>{p.amount} {p.currency}</td><td className={td}>{p.fee}</td><td className={td}>{p.net || '-'}</td><td className={td}><Badge tone={p.status === 'succeeded' ? 'green' : p.status === 'failed' ? 'red' : p.status === 'refunded' ? 'violet' : 'amber'}>{fr(p.status)}</Badge>{p.disputed ? <Badge tone="red" className="ml-1">litige</Badge> : null}</td><td className={td + ' whitespace-nowrap space-x-1'}>{p.status === 'declared' && <Button size="sm" onClick={() => { setWhy(''); setOne(p); }}>Vérifier</Button>}{p.status === 'succeeded' && <Button size="sm" onClick={() => act(p.reference, 'refund')}>Rembourser</Button>}<Button size="sm" variant="ghost" onClick={() => act(p.reference, 'dispute', { disputed: true })}>Litige</Button></td></tr>)}</Table>{!rows.length && <p className="admin-muted px-3 py-6 text-center">Aucun paiement pour ce filtre.</p>}</div></Card>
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

const CHANNELS = [
  { code: 'app', label: 'Dans l’application', icon: Bell },
  { code: 'email', label: 'E-mail', icon: Mail },
  { code: 'sms', label: 'SMS', icon: MessageSquare },
] as const;
const KIND_FR: Record<string, string> = { broadcast: 'Message de l’équipe', account: 'Compte', security: 'Sécurité', signup: 'Inscription', payment: 'Paiement', renewal: 'Renouvellement', expiry: 'Fin d’abonnement', contribution: 'Cotisation', otp: 'Code' };

/** Écrire à un, plusieurs ou un groupe d'utilisateurs. */
function Composer({ segments, onSent }: { segments: { code: string; label: string }[]; onSent: () => void }) {
  const ui = useUI();
  const loc = useLocation();
  const preset = new URLSearchParams(loc.search);
  const [mode, setMode] = useState<'group' | 'people'>(preset.get('to') ? 'people' : 'group');
  const [segment, setSegment] = useState('all');
  const [plan, setPlan] = useState('');
  const [country, setCountry] = useState('');
  const [people, setPeople] = useState<{ id: number; email: string }[]>(preset.get('to') ? [{ id: Number(preset.get('to')), email: preset.get('email') || `#${preset.get('to')}` }] : []);
  const [q, setQ] = useState('');
  const [found, setFound] = useState<any[]>([]);
  const [channels, setChannels] = useState<string[]>(['app']);
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [count, setCount] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const plans = usePilot('/plans/');
  const countries = usePilot('/countries/');
  const audience = mode === 'people' ? { user_ids: people.map((p) => p.id) } : { segment, plan, country };
  const key = JSON.stringify(audience);
  useEffect(() => {
    if (mode === 'people') { setCount(people.length); return; }
    setCount(null);
    const t = setTimeout(() => { pilot('/broadcast/', { method: 'POST', body: JSON.stringify({ ...audience, dry_run: true }) }).then((r) => setCount(r.count)).catch(() => setCount(null)); }, 250);
    return () => clearTimeout(t);
  }, [key]); // eslint-disable-line
  useEffect(() => {
    if (q.trim().length < 2) { setFound([]); return; }
    const t = setTimeout(() => { pilot(`/users/?q=${encodeURIComponent(q.trim())}`).then((r) => setFound(r.users.slice(0, 6))).catch(() => setFound([])); }, 250);
    return () => clearTimeout(t);
  }, [q]);
  const toggle = (c: string) => setChannels(channels.includes(c) ? channels.filter((x) => x !== c) : [...channels, c]);
  const send = async () => {
    if (!count) return;
    const ok = await ui.confirm({ title: `Envoyer à ${count} personne${count > 1 ? 's' : ''} ?`, text: `« ${title} » partira ${channels.map((c) => CHANNELS.find((x) => x.code === c)?.label.toLowerCase()).join(', ')}. Un envoi ne se reprend pas.`, ...(count > 100 ? { typed: 'ENVOYER' } : {}) });
    if (!ok) return;
    setBusy(true);
    try {
      const r = await pilot('/broadcast/', { method: 'POST', body: JSON.stringify({ ...audience, title, body, channels }) });
      ui.toast(`Message envoyé à ${r.count} personne${r.count > 1 ? 's' : ''}.`);
      setTitle(''); setBody(''); onSent();
    } catch (e) { ui.toast((e as Error).message, 'err'); } finally { setBusy(false); }
  };
  const planOptions = [{ value: '', label: 'Toutes les formules' }, ...((plans.data?.plans ?? []) as any[]).map((p) => ({ value: p.code, label: p.name }))];
  const countryOptions = [{ value: '', label: 'Tous les pays' }, ...((countries.data?.countries ?? []) as any[]).map((c) => ({ value: c.code, label: c.name }))];
  return (
    <div className="admin-compose">
      <section className="admin-compose-form">
        <div className="admin-step"><span>1</span><b>Destinataires</b></div>
        <div className="admin-seg" role="tablist">
          <button className={mode === 'group' ? 'on' : ''} onClick={() => setMode('group')}><Users size={15} />Un groupe</button>
          <button className={mode === 'people' ? 'on' : ''} onClick={() => setMode('people')}><UserCheck size={15} />Des personnes choisies</button>
        </div>
        {mode === 'group' ? (
          <div className="grid gap-2 sm:grid-cols-3">
            <Select value={segment} onChange={(e) => setSegment(e.target.value)} options={segments.map((s) => ({ value: s.code, label: s.label }))} />
            <Select value={plan} onChange={(e) => setPlan(e.target.value)} options={planOptions} />
            <Select value={country} onChange={(e) => setCountry(e.target.value)} options={countryOptions} />
          </div>
        ) : (
          <div className="admin-pick">
            <div className="admin-chips">
              {people.map((p) => <span key={p.id} className="admin-chip-x">{p.email}<button aria-label="Retirer" onClick={() => setPeople(people.filter((x) => x.id !== p.id))}><X size={12} /></button></span>)}
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={people.length ? 'Ajouter quelqu’un…' : 'Chercher par e-mail ou téléphone…'} />
            </div>
            {found.length > 0 && <div className="admin-pick-list">{found.map((u) => { const on = people.some((p) => p.id === u.id); return <button key={u.id} disabled={on} onClick={() => { setPeople([...people, { id: u.id, email: u.email }]); setQ(''); setFound([]); }}><span className="admin-avatar-sm">{initials(u.email)}</span><span>{u.email}</span><small>{on ? 'Déjà ajouté' : u.plan_name || u.family_plan || 'Sans formule'}</small></button>; })}</div>}
          </div>
        )}
        <p className={`admin-reach${count ? '' : ' none'}`}><Users size={14} />{count == null ? 'Calcul…' : count ? <><b>{count.toLocaleString('fr-FR')}</b>&nbsp;personne{count > 1 ? 's' : ''} recevr{count > 1 ? 'ont' : 'a'} ce message</> : 'Personne ne correspond pour l’instant'}</p>

        <div className="admin-step"><span>2</span><b>Canaux</b></div>
        <div className="admin-channels">
          {CHANNELS.map((c) => { const I = c.icon; const on = channels.includes(c.code); return <button key={c.code} className={on ? 'on' : ''} aria-pressed={on} onClick={() => toggle(c.code)}><I size={16} />{c.label}{on && <CheckCircle2 size={14} className="admin-check" />}</button>; })}
        </div>
        <p className="admin-muted text-xs">Chaque personne ne reçoit que sur les canaux qu’elle a acceptés dans ses réglages. Le SMS demande un numéro vérifié.</p>

        <div className="admin-step"><span>3</span><b>Message</b></div>
        <Input value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)} placeholder="Titre, ex. : Nouveau : la cagnotte famille" />
        <div className="relative mt-2"><Textarea rows={5} maxLength={1000} value={body} onChange={(e) => setBody(e.target.value)} placeholder="Ton message, simple et court." /><span className="admin-count">{body.length}/1000</span></div>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Button variant="primary" icon={<Send size={15} />} disabled={busy || !count || !title.trim() || !body.trim() || !channels.length} onClick={send}>{busy ? 'Envoi…' : count ? `Envoyer à ${count.toLocaleString('fr-FR')} personne${count > 1 ? 's' : ''}` : 'Envoyer'}</Button>
          <span className="admin-muted text-xs">L’envoi est noté dans le journal.</span>
        </div>
      </section>
      <aside className="admin-preview">
        <p className="admin-preview-label">Aperçu sur le téléphone</p>
        <div className="admin-phone">
          <div className="admin-phone-bar"><span>09:41</span><span>FINPILOT</span></div>
          <div className="admin-notif"><span className="admin-mark"><img src={logoMark} alt="" /></span><div><b>{title || 'Titre du message'}</b><p>{body || 'Le texte de ton message apparaîtra ici.'}</p></div></div>
        </div>
      </aside>
    </div>
  );
}

function Notifications() {
  const tpl = usePilot('/templates/');
  const msg = usePilot('/messages/');
  const bc = usePilot('/broadcast/');
  const segLabel = Object.fromEntries(((bc.data?.segments ?? []) as any[]).map((s) => [s.code, s.label])) as Record<string, string>;
  const [showTpl, setShowTpl] = useState(false);
  return <div className="space-y-5">
    <Card title="Nouveau message" subtitle="À une personne, à une liste ou à tout un groupe."><Composer segments={bc.data?.segments ?? [{ code: 'all', label: 'Tous les comptes' }]} onSent={() => { bc.load(); msg.load(); }} /></Card>
    <div className="grid gap-4 xl:grid-cols-2">
      <Card title="Messages envoyés" subtitle="Les 30 derniers envois de l’équipe."><div className="admin-rows">{((bc.data?.history ?? []) as any[]).map((h) => <div key={h.id} className="admin-row"><span className="admin-row-main"><span className="admin-ic"><Send /></span><span><b>{h.title}</b><small>{h.audience === 'liste' ? 'Personnes choisies' : segLabel[h.audience] ?? h.audience}{h.plan ? ` · ${h.plan}` : ''}{h.country ? ` · ${h.country}` : ''} · {(h.channels ?? []).map((c: string) => CHANNELS.find((x) => x.code === c)?.label ?? c).join(', ')}</small><small>{when(h.at)}{h.by ? ` · ${h.by}` : ''}</small></span></span><Badge tone="green">{h.count} pers.</Badge></div>)}{!(bc.data?.history ?? []).length && <p className="admin-muted">Aucun message envoyé pour l’instant.</p>}</div></Card>
      <Card title="Suivi des envois" subtitle="Chaque e-mail, SMS ou notification, un par personne."><div className="admin-rows">{(msg.data?.messages ?? []).slice(0, 30).map((m: any) => <div key={m.id} className="admin-row"><span className="admin-row-main"><span className={`admin-dot${m.status === 'sent' ? ' ok' : m.status === 'failed' ? ' bad' : ''}`} /><span><b>{m.subject || KIND_FR[m.kind] || m.kind}</b> <Badge>{CHANNELS.find((x) => x.code === m.channel)?.label ?? m.channel}</Badge><small>{m.destination} · {fr(m.status)}{m.error ? ` · ${m.error}` : ''}</small></span></span>{m.status === 'failed' && <Button size="sm" onClick={() => pilot(`/messages/${m.id}/retry/`, { method: 'POST', body: '{}' }).then(msg.load)}>Renvoyer</Button>}</div>)}{!(msg.data?.messages ?? []).length && <p className="admin-muted">Aucun envoi.</p>}</div></Card>
    </div>
    <Card title="Modèles des messages automatiques" subtitle="Inscription, paiement, renouvellement… envoyés par l’application." action={<Button size="sm" onClick={() => setShowTpl(!showTpl)}>{showTpl ? 'Masquer' : 'Modifier les modèles'}</Button>}>{showTpl ? (tpl.data?.templates ?? []).map((t: any) => <TemplateCard key={t.id} t={t} onSaved={tpl.load} />) : <p className="admin-muted">{(tpl.data?.templates ?? []).length} modèle(s). Ouvre-les pour changer un texte.</p>}</Card>
  </div>;
}

function Roles() {
  const { data, err, load } = usePilot('/roles/');
  const [email, setEmail] = useState(''); const [password, setPassword] = useState(''); const [role, setRole] = useState('support');
  const [given, setGiven] = useState<{ email: string; code: string; until: string; role: string } | null>(null);
  const ui = useUI();
  if (err?.includes('MFA')) return <MfaBox onReady={load} />;
  if (!data) return err ? <Err text={err} /> : null;
  const act = async (s: any, body: Record<string, unknown>, ask: string, done: string, danger = false) => {
    if (!(await ui.confirm({ title: ask, danger, confirmLabel: 'Oui' }))) return;
    try {
      const r = await pilot(`/staff/${s.id}/`, { method: 'PATCH', body: JSON.stringify(body) });
      if (r.activation_code) setGiven({ email: s.email, code: r.activation_code, until: r.activation_until, role: s.role });
      ui.toast(done);
      load();
    } catch (e) { ui.toast((e as Error).message, 'err'); }
  };
  // Un rôle qui n'a que des droits « desk.* » travaille sur le site Service Client, les autres sur ce portail.
  const portal = (role: string) => { const p: string[] = data.roles.find((r: any) => r.code === role)?.permissions ?? []; return p.length && p.every((x) => x.startsWith('desk.')) ? DESK : `${location.origin}/`; };
  const until = (d: string) => new Date(d).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' });
  return <div className="space-y-3">
    {given && <Card title="Code d'activation à transmettre"><p className="text-sm text-slate-500">Donne ce code à <b>{given.email}</b> de vive voix ou par un autre canal que son mot de passe. Il sert une seule fois, jusqu'au {until(given.until)}, et ne sera plus affiché. Si tu t’es trompé de personne, clique « Annuler le code » sur sa ligne : il ne marchera plus.</p>
      <ol className="mt-2 list-decimal space-y-1 pl-5 text-sm text-slate-500"><li>La personne ouvre <b className="break-all">{portal(given.role)}</b>.</li><li>Elle se connecte avec son e-mail (ou numéro) et le mot de passe que tu lui as donné.</li><li>On lui demande ce code d’activation : elle le saisit.</li><li>Elle scanne le QR code avec une application d’authentification (Google Authenticator, Microsoft Authenticator…). Ensuite, à chaque connexion : mot de passe + code à 6 chiffres de cette application.</li></ol>
      <p className="my-3 text-center font-mono text-2xl tracking-widest">{given.code}</p><Button size="sm" onClick={() => setGiven(null)}>C'est transmis</Button></Card>}
    <Card title="Comptes d'administration" subtitle="Pour retirer l’accès à quelqu’un tout de suite : « Désactiver ». Ses sessions s’arrêtent et son code d’activation ne marche plus."><div className="admin-rows">{data.staff.map((s: any) => <div key={s.id} className={`admin-row${s.active ? '' : ' opacity-70'}`}><span className="admin-row-main"><span className="admin-avatar-sm">{initials(s.email)}</span><span><b>{s.email}</b><small>{s.role_name}{s.code_pending ? ` · code valable jusqu’au ${until(s.code_until)}` : ''}</small></span>{!s.active ? <Badge tone="red">Accès coupé</Badge> : s.mfa ? <Badge tone="green"><ShieldCheck size={12} />Double vérification</Badge> : s.code_pending ? <Badge tone="blue">Code en attente</Badge> : <Badge tone="amber">Pas encore activé</Badge>}</span>
      <span className="flex flex-wrap gap-1">{!s.active ? <Button size="sm" variant="soft" onClick={() => act(s, { active: true }, `Rétablir l'accès de ${s.email} ?`, 'Accès rétabli')}>Rétablir l’accès</Button> : <>
        {s.code_pending && <Button size="sm" variant="danger" onClick={() => act(s, { revoke_code: true }, `Annuler le code d'activation de ${s.email} ? Il ne marchera plus.`, 'Code annulé', true)}>Annuler le code</Button>}
        {s.mfa ? <Button size="sm" variant="soft" onClick={() => act(s, { reset_mfa: true }, `Réinitialiser la double vérification de ${s.email} ? Son appareil actuel ne marchera plus, un nouveau code d'activation sera créé.`, 'Nouveau code créé')}>Appareil perdu</Button> : <Button size="sm" variant="soft" onClick={() => act(s, { new_code: true }, `Créer un nouveau code d'activation pour ${s.email} ? L'ancien ne marchera plus.`, 'Nouveau code créé')}>Nouveau code</Button>}
        <Button size="sm" onClick={() => act(s, { active: false }, `Désactiver l'accès de ${s.email} ? Ses sessions s'arrêtent tout de suite.`, 'Accès désactivé', true)}>Désactiver</Button></>}</span></div>)}</div></Card>
    <Card title="Nouveau compte"><div className="grid gap-2 sm:grid-cols-3"><Input value={email} onChange={(e) => setEmail(e.target.value)} placeholder="E-mail ou téléphone" /><Input type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Mot de passe" /><Select value={role} onChange={(e) => setRole(e.target.value)} options={data.roles.map((r: any) => ({ value: r.code, label: r.name }))} /></div><Button className="mt-2" onClick={async () => { try { const r = await pilot('/staff/', { method: 'POST', body: JSON.stringify({ email, password, role }) }); if (r.activation_code) setGiven({ email: r.email, code: r.activation_code, until: r.activation_until, role: r.role }); ui.toast('Compte créé'); setEmail(''); setPassword(''); load(); } catch (e) { ui.toast((e as Error).message, 'err'); } }}>Créer</Button></Card>
    <MfaBox onReady={load} /></div>;
}

/** Le journal en phrases : le code technique reste visible au survol. */
const ACTIONS: Record<string, string> = {
  'user.suspend': 'Compte suspendu', 'user.reactivate': 'Compte réactivé', 'user.block': 'Compte bloqué', 'user.anonymize': 'Compte anonymisé', 'user.delete': 'Compte supprimé',
  'user.end_hold': 'Pause cagnotte levée', 'user.note': 'Note ajoutée', 'user.reset_code': 'Code mot de passe créé', 'user.update': 'Compte modifié',
  'mfa.enable': 'Double vérification activée', 'session.revoke': 'Sessions fermées', 'staff.grant': 'Accès équipe donné', 'staff.update': 'Accès équipe modifié',
  'settings.update': 'Paramètres modifiés', 'legal.publish': 'Texte légal publié', 'feature.update': 'Fonction modifiée', 'template.update': 'Modèle de message modifié',
  'product.create': 'Produit ajouté', 'product.update': 'Produit modifié', 'escalation.take': 'Transmission prise en charge', 'escalation.done': 'Transmission réglée', 'desk.escalate': 'Transmise à l’équipe technique', 'user.unlock_login': 'Connexion débloquée', 'user.logout_all': 'Appareils déconnectés',
  'plan.create': 'Formule créée', 'plan.update': 'Formule modifiée', 'promo.create': 'Code de réduction créé', 'promo.update': 'Code de réduction modifié',
  'subscription.grant': 'Formule accordée', 'subscription.extend': 'Abonnement prolongé', 'subscription.suspend': 'Abonnement suspendu', 'subscription.reactivate': 'Abonnement réactivé',
  'subscription.cancel': 'Abonnement résilié', 'subscription.change': 'Formule changée', 'payment.refund': 'Paiement remboursé', 'payment.verify': 'Paiement vérifié', 'payment.dispute': 'Paiement contesté',
  'country.create': 'Pays ajouté', 'country.update': 'Pays modifié', 'method.save': 'Moyen de paiement modifié', 'provider.create': 'Prestataire ajouté', 'provider.update': 'Prestataire modifié',
  'notify.user': 'Message envoyé à une personne', 'notify.broadcast': 'Message envoyé à un groupe', 'message.retry': 'Message renvoyé',
  'incident.open': 'Incident ouvert', 'incident.update': 'Incident mis à jour', 'backup.record': 'Sauvegarde notée', 'account_request.update': 'Demande traitée',
  'ticket.update': 'Demande d\'aide mise à jour', 'desk.reply': 'Réponse du service client', 'desk.new': 'Nouvelle demande (service client)', 'desk.update': 'Demande modifiée (service client)',
  'desk.search': 'Recherche (service client)', 'desk.campaign': 'Campagne (service client)', 'desk.quick.create': 'Réponse rapide créée', 'desk.quick.delete': 'Réponse rapide supprimée',
};
const actionLabel = (code: string) => <span title={code}>{ACTIONS[code] ?? code}</span>;
const TARGETS: Record<string, string> = { user: 'Compte', plan: 'Formule', subscription: 'Abonnement', payment: 'Paiement', country: 'Pays', promo: 'Code', staff: 'Équipe', settings: '', family: 'Famille', product: 'Produit', escalation: 'Transmission', ticket: 'Demande' };
const targetLabel = (type: string, id: unknown) => { const t = TARGETS[type] ?? type; return t ? `${t} n° ${id}` : '-'; };

function Journal() {
  const { data } = usePilot('/audit/');
  if (!data) return null;
  return <Card pad={false}><div className="px-3 py-3 sm:px-4"><Table head={['Quand', 'Qui', 'Action', 'Cible', 'Motif']}>{data.entries.map((a: any) => <tr key={a.id}><td className={td + ' whitespace-nowrap text-xs text-slate-500'}>{when(a.at)}</td><td className={td + ' text-xs'}>{a.actor}</td><td className={td}>{actionLabel(a.action)}</td><td className={td + ' text-xs'}>{targetLabel(a.target_type, a.target_id)}</td><td className={td + ' text-xs'}>{a.reason}</td></tr>)}</Table></div></Card>;
}

function Incidents() {
  const { data, load } = usePilot('/incidents/');
  const checks = usePilot('/checks/');
  const [title, setTitle] = useState('');
  const ui = useUI();
  const run = async (fn: () => Promise<unknown>, done: string) => { try { await fn(); ui.toast(done); } catch (e) { ui.toast((e as Error).message, 'err'); } };
  if (!data) return null;
  return <div className="space-y-4"><div className="admin-toolbar"><Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Décrire un nouvel incident" /><Button onClick={() => { if (!title.trim()) return ui.toast('Décris l’incident avant de cliquer sur Ouvrir.', 'err'); run(async () => { await pilot('/incidents/', { method: 'POST', body: JSON.stringify({ title: title.trim(), service: 'api', severity: 'warn' }) }); setTitle(''); await load(); }, 'Incident ouvert'); }}>Ouvrir</Button><Button onClick={() => run(async () => { await pilot('/checks/', { method: 'POST', body: '{}' }); await checks.load(); }, 'Contrôle terminé')}>Contrôler</Button></div>
    {data.incidents.map((i: any) => <Card key={i.id} title={i.title} subtitle={`${i.service} · ${i.severity} · ${fr(i.status)}`} action={i.status !== 'resolved' ? <Button size="sm" onClick={() => run(async () => { await pilot(`/incidents/${i.id}/`, { method: 'PATCH', body: JSON.stringify({ status: 'resolved' }) }); await load(); }, 'Incident résolu')}>Résoudre</Button> : undefined}><p className="text-sm">{i.detail}</p></Card>)}
    <Card title="Contrôles"><div className="admin-rows">{(checks.data?.checks ?? []).map((c: any, n: number) => <div key={n} className="admin-row"><span className="admin-row-main"><span className={`admin-dot ${c.ok ? 'ok' : 'bad'}`} /><span><b>{c.service}</b><small>{c.detail}</small></span></span><Badge tone={c.ok ? 'green' : 'red'}>{c.ok ? 'OK' : 'Échec'}</Badge></div>)}{!(checks.data?.checks ?? []).length && <p className="admin-muted">Lance un contrôle pour voir l’état des services.</p>}</div></Card></div>;
}

/** Expéditeur des e-mails. Sans nom de domaine, Brevo (gratuit, 300 e-mails par jour) accepte une adresse Gmail vérifiée. */
function EnvoiMails() {
  const ui = useUI();
  const [st, setSt] = useState<any>(null);
  const [from, setFrom] = useState('');
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);
  const load = async () => { try { const r = await adminApi('/admin/mail/'); setSt(r); setFrom((r.from_email || '').replace(/^.*<([^>]+)>\s*$/, '$1')); } catch (e) { ui.toast((e as Error).message, 'err'); } };
  useEffect(() => { load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  if (!st) return null;
  const save = async () => {
    const k = key.trim();
    if (k && !/^(xkeysib-|re_)/.test(k)) return ui.toast('La clé Brevo commence par xkeysib-', 'err');
    const addr = from.trim();
    if (!/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(addr)) return ui.toast('Écris l’adresse d’expédition, ex. : finpilot.app@gmail.com', 'err');
    setBusy(true);
    try { setSt(await adminApi('/admin/mail/', { method: 'PUT', body: JSON.stringify({ from_email: `FINPILOT <${addr}>`, ...(k ? { api_key: k } : {}) }) })); setKey(''); ui.toast('Envoi des e-mails enregistré'); load(); }
    catch (e) { ui.toast((e as Error).message, 'err'); } finally { setBusy(false); }
  };
  const test = async () => { setBusy(true); try { const r = await adminApi('/admin/mail/test/', { method: 'POST', body: '{}' }); ui.toast(`Essai envoyé à ${r.sent_to}`); } catch (e) { ui.toast((e as Error).message, 'err'); } finally { setBusy(false); } };
  const via = st.provider === 'brevo' ? 'Brevo' : st.provider === 'resend' ? 'Resend' : st.provider === 'smtp' ? 'SMTP' : '';
  return <Card title="Envoi des e-mails" subtitle={via ? `Service utilisé : ${via}` : 'Aucun service réglé : les e-mails ne partent pas.'} action={st.enabled ? <Badge tone="green">Actif</Badge> : <Badge tone="amber">Inactif</Badge>}>
    {st.provider === 'resend' && <p className="mb-3 rounded-xl bg-amber-50 p-3 text-sm text-amber-800 dark:bg-amber-500/10 dark:text-amber-300">Resend n’envoie pas depuis une adresse Gmail sans nom de domaine. Colle une clé Brevo ci-dessous : elle passera avant Resend.</p>}
    <div className="grid gap-2 sm:grid-cols-2">
      <Field label="Adresse d’expédition (vérifiée chez Brevo)"><Input value={from} onChange={(e) => setFrom(e.target.value)} placeholder="finpilot.app@gmail.com" inputMode="email" /></Field>
      <Field label={st.key_set ? 'Nouvelle clé API (laisse vide pour garder l’actuelle)' : 'Clé API Brevo (xkeysib-…)'}><Input type="password" value={key} onChange={(e) => setKey(e.target.value)} placeholder="xkeysib-…" autoComplete="off" /></Field>
    </div>
    <div className="mt-3 flex flex-wrap gap-2"><Button variant="primary" disabled={busy} onClick={save}>Enregistrer</Button><Button disabled={busy || !st.enabled} onClick={test}>M’envoyer un essai</Button></div>
    <p className="mt-2 text-xs text-slate-500">L’essai part à l’adresse de ton compte admin. La clé n’est jamais réaffichée.</p>
    <BoiteGmail st={st} onSaved={load} />
  </Card>;
}

/** Boîte Gmail du service client : les e-mails des clients (toutes les applis MINIYI) arrivent dans le service client. */
function BoiteGmail({ st, onSaved }: { st: any; onSaved: () => void }) {
  const ui = useUI();
  const [user, setUser] = useState(st.imap_user || '');
  const [pw, setPw] = useState('');
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try { await adminApi('/admin/mail/', { method: 'PUT', body: JSON.stringify({ from_email: st.from_email, imap_user: user.trim(), ...(pw.trim() ? { imap_password: pw } : {}) }) }); setPw(''); ui.toast(user.trim() ? 'Boîte Gmail enregistrée' : 'Boîte Gmail retirée'); onSaved(); }
    catch (e) { ui.toast((e as Error).message, 'err'); } finally { setBusy(false); }
  };
  const poll = async () => {
    setBusy(true);
    try { const r = await adminApi('/admin/mail/poll/', { method: 'POST', body: '{}' }); ui.toast(r.new || r.added ? `${r.new} nouvelle(s) demande(s), ${r.added} réponse(s) ajoutée(s)` : 'Aucun nouvel e-mail'); onSaved(); }
    catch (e) { ui.toast((e as Error).message, 'err'); } finally { setBusy(false); }
  };
  return <div className="mt-5 border-t border-slate-200 pt-4 dark:border-white/10">
    <p className="text-sm font-semibold">E-mails reçus par le service client</p>
    <p className="mb-3 text-xs text-slate-500">Les e-mails envoyés à cette adresse Gmail arrivent dans le service client (toutes les 10 minutes), et les réponses des clients rejoignent leur demande. Il faut un « mot de passe d’application » Google (16 lettres), pas ton mot de passe Gmail.</p>
    <div className="grid gap-2 sm:grid-cols-2">
      <Field label="Adresse Gmail du service client"><Input value={user} onChange={(e) => setUser(e.target.value)} placeholder="miniyi.support@gmail.com" inputMode="email" /></Field>
      <Field label={st.imap_set ? 'Nouveau mot de passe d’application (vide = garder)' : 'Mot de passe d’application (16 lettres)'}><Input type="password" value={pw} onChange={(e) => setPw(e.target.value)} placeholder="abcd efgh ijkl mnop" autoComplete="off" /></Field>
    </div>
    <div className="mt-3 flex flex-wrap items-center gap-2"><Button variant="primary" disabled={busy} onClick={save}>Enregistrer</Button><Button disabled={busy || !st.imap_set} onClick={poll}>Relever maintenant</Button>
      {st.imap_set && <span className="text-xs text-slate-500">{st.imap_error ? <span className="text-rose-600">{st.imap_error}</span> : st.imap_checked_at ? `Dernier relevé : ${when(st.imap_checked_at)}` : 'Pas encore relevée'}</span>}</div>
  </div>;
}

/** Produits de MINIYI TECHNOLOGIES suivis par le service client. */
function Produits() {
  const ui = useUI();
  const { data, load } = usePilot('/products/');
  const [name, setName] = useState('');
  if (!data) return null;
  const add = async () => {
    if (name.trim().length < 2) return ui.toast('Écris le nom du produit, ex. : Miniyi Transport.', 'err');
    try { await pilot('/products/', { method: 'POST', body: JSON.stringify({ name: name.trim() }) }); setName(''); ui.toast('Produit ajouté'); load(); } catch (e) { ui.toast((e as Error).message, 'err'); }
  };
  const toggle = async (p: any) => { try { await pilot(`/products/${p.code}/`, { method: 'PATCH', body: JSON.stringify({ active: !p.active }) }); ui.toast(p.active ? 'Produit arrêté' : 'Produit réactivé'); load(); } catch (e) { ui.toast((e as Error).message, 'err'); } };
  return <Card title="Produits MINIYI" subtitle="Le service client range chaque demande par produit et peut filtrer par produit.">
    <div className="admin-rows">{data.products.map((p: any) => <div key={p.code} className="admin-row"><span className="admin-row-main"><span className={`admin-dot${p.active ? ' ok' : ''}`} /><span><b>{p.name}</b><small>{p.open} demande{p.open > 1 ? 's' : ''} en cours</small></span>{!p.active && <Badge tone="slate">Arrêté</Badge>}</span>{p.code !== 'finpilot' && <span className="admin-row-act"><Button size="sm" onClick={() => toggle(p)}>{p.active ? 'Arrêter' : 'Réactiver'}</Button></span>}</div>)}</div>
    <div className="mt-3 flex gap-2"><Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Nouveau produit, ex. : Miniyi Transport" onKeyDown={(e) => { if (e.key === 'Enter') add(); }} /><Button variant="primary" onClick={add}>Ajouter</Button></div>
  </Card>;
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
  <EnvoiMails />
  <Produits />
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

/** Numéros Mobile Money de l'entreprise : le client y envoie le prix de sa formule. */
function NumerosPaiement() {
  const ui = useUI();
  const { data, load } = usePilot('/pay-accounts/');
  const [rows, setRows] = useState<Record<string, { phone: string; name: string }>>({});
  const [pw, setPw] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (data) setRows(data.accounts); }, [data]);
  if (!data) return null;
  const set = (op: string, k: 'phone' | 'name', v: string) => setRows((r) => ({ ...r, [op]: { ...(r[op] ?? { phone: '', name: '' }), [k]: v } }));
  const save = async () => {
    setBusy(true);
    try { await pilot('/pay-accounts/', { method: 'PUT', body: JSON.stringify({ accounts: rows, password: pw }) }); setPw(''); ui.toast('Numéros enregistrés.'); load(); }
    catch (e) { ui.toast((e as Error).message, 'err'); }
    finally { setBusy(false); }
  };
  const none = !Object.keys(data.accounts).length;
  return (
    <Card title="Numéros qui reçoivent les abonnements" subtitle="Le client envoie l'argent ici, puis tu valides dans Paiements." action={<Badge tone={none ? 'amber' : 'green'}>{none ? 'Aucun numéro' : 'Paiement ouvert'}</Badge>}>
      <div className="space-y-3">
        {data.operators.map((o: any) => <div key={o.code} className="grid gap-2 sm:grid-cols-2">
          <Field label={`Numéro ${o.label}`}><Input inputMode="tel" disabled={!data.can_edit} value={rows[o.code]?.phone ?? ''} onChange={(e) => set(o.code, 'phone', e.target.value)} placeholder="01 97 12 34 56" /></Field>
          <Field label="Nom affiché chez l'opérateur"><Input disabled={!data.can_edit} value={rows[o.code]?.name ?? ''} onChange={(e) => set(o.code, 'name', e.target.value)} /></Field>
        </div>)}
        <p className="admin-muted">Laisse un numéro vide pour ne pas proposer cet opérateur.</p>
        {data.can_edit
          ? <div className="flex flex-wrap items-end gap-2"><Field label="Ton mot de passe"><Input type="password" autoComplete="current-password" value={pw} onChange={(e) => setPw(e.target.value)} /></Field><Button variant="primary" disabled={busy || !pw} onClick={save}>Enregistrer</Button></div>
          : <p className="admin-muted">Seul le super administrateur peut changer ces numéros.</p>}
      </div>
    </Card>
  );
}

/** Pays, devises, moyens de paiement et prestataires : un seul endroit pour ouvrir un pays. */
function PaysPaiement() {
  return <div className="space-y-6">{can('providers.view') && <NumerosPaiement />}<Pays />{can('providers.view') && <section><div className="admin-sec"><h2>Prestataires de paiement</h2><span className="admin-sec-hint">Mobile Money, carte et frais</span></div><Prestataires /></section>}</div>;
}

/** Incidents, contrôles automatiques et sauvegardes : le service va-t-il bien ? */
function Sante() {
  return <div className="space-y-6">{can('incidents.view') && <Incidents />}{can('backups.view') && <Sauvegardes />}</div>;
}

function Sauvegardes() {
  const { data, load } = usePilot('/backups/');
  const ui = useUI();
  const note = async (body: Record<string, unknown>, done: string) => { try { await pilot('/backups/', { method: 'POST', body: JSON.stringify(body) }); ui.toast(done); load(); } catch (e) { ui.toast((e as Error).message, 'err'); } };
  if (!data) return null;
  return <Card title="Sauvegardes" subtitle={data.last ? `Dernière : ${when(data.last.at)} · ${data.last.ok ? 'réussie' : 'échec'}${data.last.verified ? ' · restauration vérifiée' : ''}` : 'Aucune sauvegarde enregistrée'}>
    <p className="mb-2 text-xs text-slate-500">Le serveur note le résultat. La copie elle-même se fait par l'hébergeur. Une alerte s'ouvre si rien n'a réussi depuis deux jours.</p>
    <div className="flex gap-2"><Button onClick={() => note({ ok: true, note: 'Sauvegarde constatée', verified: false }, 'Sauvegarde notée')}>Noter une sauvegarde</Button><Button onClick={() => note({ ok: true, note: 'Restauration d\'essai', verified: true }, 'Restauration notée')}>Noter une restauration vérifiée</Button></div>
  </Card>;
}

function Invitations() {
  const ui = useUI();
  const [rows, setRows] = useState<any[]>([]);
  const [note, setNote] = useState('');
  const load = async () => setRows((await adminApi('/admin/invites/')).invites);
  useEffect(() => { load().catch((e) => ui.toast((e as Error).message, 'err')); }, []);
  const state = (i: any) => (i.revoked ? 'annulé' : i.uses >= i.max_uses ? 'utilisé' : i.valid ? 'valide' : 'expiré');
  return <Card title="Invitations" subtitle="Un code par personne, valable 14 jours. La personne le tape dans « Code d’invitation » en créant son compte dans l’application."><div className="flex gap-2"><Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Pour qui" /><Button variant="primary" onClick={async () => { try { const r = await adminApi('/admin/invites/', { method: 'POST', body: JSON.stringify({ note, max_uses: 1, days: 14 }) }); ui.toast(`Code créé : ${r.code}`); setNote(''); load(); } catch (e) { ui.toast((e as Error).message, 'err'); } }}>Créer</Button></div><div className="admin-rows mt-3">{rows.map((i) => <div key={i.id} className="admin-row"><span className="admin-row-main"><span className={`admin-dot${i.valid ? ' ok' : ''}`} /><span><b className="font-mono">{i.code}</b><small>{i.note || '-'}{i.expires_at ? ` · jusqu’au ${new Date(i.expires_at).toLocaleDateString('fr-FR')}` : ''}</small></span><Badge tone={i.valid ? 'green' : 'slate'}>{state(i)} · {i.uses}/{i.max_uses}</Badge></span>{i.valid && <span className="admin-row-act"><Button size="sm" variant="soft" onClick={() => open(`https://wa.me/?text=${encodeURIComponent(`Ton code d'invitation FinPilot : ${i.code}\nOuvre https://finpilot-pilotage.web.app, choisis « Je crée mon compte » et tape ce code dans « Code d'invitation ».`)}`, '_blank')}>WhatsApp</Button><Button size="sm" variant="danger" onClick={async () => { if (!(await ui.confirm({ title: `Annuler le code ${i.code} ?`, text: 'Il ne marchera plus, tout de suite.', danger: true, confirmLabel: 'Annuler le code' }))) return; try { await adminApi(`/admin/invites/${i.id}/`, { method: 'DELETE' }); ui.toast('Code annulé'); load(); } catch (e) { ui.toast((e as Error).message, 'err'); } }}>Annuler le code</Button></span>}</div>)}</div></Card>;
}

/** Circuit service client → équipe technique → service client. L'équipe ne lit pas la conversation : seulement le résumé de l'agent. */
function Transmissions() {
  const ui = useUI();
  const nav = useNavigate();
  const [status, setStatus] = useState('live');
  const [data, setData] = useState<any>(null);
  const [closing, setClosing] = useState<any>(null);
  const [text, setText] = useState('');
  const load = useCallback(async () => { try { setData(await pilot(`/escalations/?status=${status}`)); } catch (e) { ui.toast((e as Error).message, 'err'); } }, [status]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { load(); }, [load]);
  const act = async (e: any, body: Record<string, unknown>, done: string) => {
    try { await pilot(`/escalations/${e.id}/`, { method: 'PATCH', body: JSON.stringify(body) }); ui.toast(done); load(); return true; }
    catch (err) { ui.toast((err as Error).message, 'err'); return false; }
  };
  const left = Math.max(0, 10 - text.trim().length);
  return <div className="space-y-4">
    <Card><p className="text-sm text-slate-600 dark:text-slate-300"><b>Comment ça marche.</b> Un agent du service client transmet une demande avec un résumé. Tu cliques « Je m’en occupe », tu règles (fiche du client, abonnements, ou correction par les ingénieurs), puis « Réglé » avec un compte rendu en mots simples. Le compte rendu arrive dans la conversation du service client, qui prévient le client.</p></Card>
    <div className="admin-toolbar">{[['live', 'À régler'], ['done', 'Réglées'], ['all', 'Toutes']].map(([v, l]) => <button key={v} type="button" className={`admin-filter${status === v ? ' on' : ''}`} aria-pressed={status === v} onClick={() => setStatus(v)}>{l}{v === 'live' && data ? ` (${data.counts.open + data.counts.doing})` : ''}</button>)}</div>
    {!data ? <div className="admin-skel" style={{ height: 120 }} /> : !data.escalations.length ? <Empty title={status === 'live' ? 'Rien à régler' : 'Aucune demande'} text="Les demandes transmises par le service client apparaissent ici." /> : data.escalations.map((e: any) => (
      <Card key={e.id} title={<span className="flex flex-wrap items-center gap-2"><Wrench size={15} />{e.kind_label}<Badge tone={e.status === 'done' ? 'green' : e.status === 'doing' ? 'amber' : 'red'}>{e.status_label}</Badge></span>} subtitle={`Demande n° ${e.ticket} · transmise ${when(e.created_at)} par ${e.by || 'le service client'}`}>
        <p className="whitespace-pre-wrap text-sm">{e.summary}</p>
        {e.customer && <p className="mt-2 text-sm text-slate-500">Client : <b>{e.customer.name}</b>{e.customer.phone ? ` · ${e.customer.phone}` : ''} · compte {fr(e.customer.status).toLowerCase()}</p>}
        {e.status === 'done' && <p className="mt-2 rounded-xl bg-emerald-50 p-3 text-sm text-emerald-900 dark:bg-emerald-500/10 dark:text-emerald-200"><b>Compte rendu ({e.resolved_by.split('@')[0]}, {when(e.resolved_at)}) :</b> {e.resolution}</p>}
        {e.status === 'doing' && e.assignee && <p className="mt-2 text-xs text-slate-500">Pris par {e.assignee}.</p>}
        <div className="mt-3 flex flex-wrap gap-2">
          {e.customer && can('users.view') && <Button size="sm" variant="soft" onClick={() => nav(`/utilisateurs?q=${encodeURIComponent(e.customer.name)}`)}>Ouvrir la fiche du client</Button>}
          {e.status === 'open' && <Button size="sm" onClick={() => act(e, { action: 'take' }, 'Tu t’en occupes')}>Je m’en occupe</Button>}
          {e.status !== 'done' && <Button size="sm" variant="primary" onClick={() => { setText(''); setClosing(e); }}>Réglé : écrire le compte rendu</Button>}
        </div>
      </Card>
    ))}
    <Modal open={!!closing} onClose={() => setClosing(null)} title="Compte rendu pour le service client" footer={<><Button variant="ghost" onClick={() => setClosing(null)}>Annuler</Button><Button variant="primary" disabled={!!left} onClick={async () => { if (await act(closing, { action: 'done', resolution: text.trim() }, 'Compte rendu envoyé au service client')) setClosing(null); }}>Envoyer au service client</Button></>}>
      <div className="space-y-2 text-sm">
        <p className="text-slate-600 dark:text-slate-300">Écris ce qui a été fait et ce que le client doit faire maintenant, en mots simples. L’agent le reprendra pour répondre au client.</p>
        <Textarea rows={5} value={text} onChange={(e) => setText(e.target.value)} autoFocus placeholder="Ex. : Connexion débloquée. Le client peut se reconnecter tout de suite avec son mot de passe habituel." />
        {left > 0 && <p className="text-xs text-amber-600">Encore {left} caractère{left > 1 ? 's' : ''}.</p>}
      </div>
    </Modal>
  </div>;
}

const PAGES: Record<string, () => JSX.Element | null> = { tableau: Tableau, familles: Familles, utilisateurs: Utilisateurs, abonnements: Abonnements, paiements: Paiements, pays: PaysPaiement, fonctions: Fonctions, notifications: Notifications, roles: Roles, journal: Journal, sante: Sante, parametres: Parametres, invitations: Invitations, transmissions: Transmissions };

type PalItem = { key: string; label: string; hint: string; icon: typeof Shield; to: string };
const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/** Recherche rapide (Ctrl+K) : aller à une page, chercher un compte ou une famille. */
function Palette({ pages, onClose, go }: { pages: string[]; onClose: () => void; go: (to: string) => void }) {
  const [q, setQ] = useState('');
  const [i, setI] = useState(0);
  const t = q.trim();
  const list: PalItem[] = [
    ...(t && pages.includes('utilisateurs') ? [{ key: 'u', label: `Chercher « ${t} » dans les utilisateurs`, hint: 'Compte', icon: Users, to: `/utilisateurs?q=${encodeURIComponent(t)}` }] : []),
    ...(t && pages.includes('familles') ? [{ key: 'f', label: `Chercher « ${t} » dans les familles`, hint: 'Famille', icon: House, to: `/familles?q=${encodeURIComponent(t)}` }] : []),
    ...pages.filter((id) => norm(`${LABEL[id]} ${SUB[id] ?? ''} ${GROUP_OF[id] ?? ''}`).includes(norm(t))).map((id) => ({ key: id, label: LABEL[id], hint: GROUP_OF[id] ?? '', icon: ICONS[id] ?? Shield, to: id === 'tableau' ? '/' : `/${id}` })),
  ];
  const sel = Math.min(i, Math.max(0, list.length - 1));
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setI((sel + 1) % Math.max(1, list.length)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setI((sel - 1 + list.length) % Math.max(1, list.length)); }
    else if (e.key === 'Enter' && list[sel]) go(list[sel].to);
    else if (e.key === 'Escape') onClose();
  };
  return (
    <div className="admin-palette-wrap" onClick={onClose}>
      <div className="admin-palette" role="dialog" aria-label="Recherche rapide" onClick={(e) => e.stopPropagation()}>
        <div className="admin-palette-in"><Search /><input autoFocus value={q} onChange={(e) => { setQ(e.target.value); setI(0); }} onKeyDown={onKey} placeholder="Page, e-mail, téléphone, nom de famille…" /><kbd>Échap</kbd></div>
        <div className="admin-palette-list">
          {list.map((it, n) => { const I = it.icon; return <button key={it.key} className={n === sel ? 'on' : ''} onMouseEnter={() => setI(n)} onClick={() => go(it.to)}><I /><span>{it.label}</span><small>{it.hint}</small></button>; })}
          {!list.length && <p>Aucun résultat.</p>}
        </div>
        <div className="admin-palette-foot"><span><kbd>↑</kbd><kbd>↓</kbd> choisir</span><span><kbd>Entrée</kbd> ouvrir</span><span><kbd>Ctrl</kbd><kbd>K</kbd> ouvrir ou fermer</span></div>
      </div>
    </div>
  );
}

export default function Pilotage({ initialMe }: { initialMe: any }) {
  const loc = useLocation();
  const nav = useNavigate();
  const [open, setOpen] = useState(false);
  const [palette, setPalette] = useState(false);
  const [collapsed, setCollapsed] = useState(() => { try { return localStorage.getItem('finpilot.admin.collapsed') === '1'; } catch { return false; } });
  const [dark, setDark] = useState(() => { try { return localStorage.getItem('finpilot.admin.theme') === 'dark'; } catch { return false; } });
  useEffect(() => { document.documentElement.classList.toggle('dark', dark); try { localStorage.setItem('finpilot.admin.theme', dark ? 'dark' : 'light'); } catch { /* privé */ } }, [dark]);
  useEffect(() => { try { localStorage.setItem('finpilot.admin.collapsed', collapsed ? '1' : '0'); } catch { /* privé */ } }, [collapsed]);
  useEffect(() => {
    const h = (e: KeyboardEvent) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setPalette((p) => !p); } };
    addEventListener('keydown', h);
    return () => removeEventListener('keydown', h);
  }, []);
  // Le menu ne montre que les pages que ce rôle peut ouvrir (sans réponse du serveur : tout, comme avant).
  // La porte (TeamGate) a déjà demandé au serveur qui est connecté : pas d'en-tête « Connecté » sans réponse du serveur.
  const me: { email?: string; role_name?: string; registration?: string; perms?: string[] } = initialMe ?? {};
  const perms = me.perms ?? null;
  PERMS_NOW = perms;
  const out = () => clearAdminSession();
  // Les codes d'invitation ne servent que si l'inscription n'est pas ouverte à tous.
  const allowed = (id: string) => (!perms || perms.includes(NEEDS[id])) && !(id === 'invitations' && me?.registration === 'open');
  const raw = loc.pathname.split('/').filter(Boolean)[0] || 'tableau';
  const key = ALIAS[raw] ?? raw;
  const Page = PAGES[key] ?? Tableau;
  const live = /onrender\.com|finpilot/i.test(adminServer());
  const pages = NAV.map(([id]) => id as string).filter(allowed);
  return (
    <div className={`admin-app${collapsed ? ' collapsed' : ''}`}>
      {open && <button className="admin-backdrop" aria-label="Fermer le menu" onClick={() => setOpen(false)} />}
      <aside className={`admin-side no-print${open ? ' open' : ''}`}>
        <div className="admin-brand">
          <span className="admin-mark"><img src={logoMark} alt="FinPilot" /></span>
          <div className="admin-hide"><strong>FINPILOT</strong><span>Console d’administration</span></div>
          <button className="admin-collapse" aria-label={collapsed ? 'Déplier le menu' : 'Replier le menu'} title={collapsed ? 'Déplier le menu' : 'Replier le menu'} onClick={() => setCollapsed(!collapsed)}>{collapsed ? <ChevronsRight size={16} /> : <ChevronsLeft size={16} />}</button>
        </div>
        <nav className="admin-nav" onClick={() => setOpen(false)}>
          {GROUPS.map((g) => ({ ...g, ids: g.ids.filter(allowed) })).filter((g) => g.ids.length).map((g) => (
            <div key={g.label} className="admin-group">
              <p>{g.label}</p>
              {g.ids.map((id) => {
                const Icon = ICONS[id] ?? Shield;
                return <NavLink key={id} to={id === 'tableau' ? '/' : `/${id}`} end title={LABEL[id]} className={({ isActive }) => `admin-link${isActive ? ' active' : ''}`}><Icon /><span>{LABEL[id]}</span></NavLink>;
              })}
            </div>
          ))}
        </nav>
        <div className="admin-user"><span className="admin-avatar">{initials(me?.email)}</span><div className="admin-hide"><strong>{me.email}</strong><span>{me.role_name}</span></div><button aria-label="Se déconnecter" title="Se déconnecter" onClick={out}><LogOut size={16} /></button></div>
      </aside>
      <div className="admin-column">
        <header className="admin-top no-print">
          <button className="admin-menu" aria-label="Ouvrir le menu" onClick={() => setOpen(true)}><Menu size={18} /></button>
          <button className="admin-search" onClick={() => setPalette(true)}><Search /><span>Rechercher une page, un compte…</span><kbd>Ctrl K</kbd></button>
          <div className="admin-top-right">
            <span className={`admin-env${live ? ' live' : ''}`} title={adminServer()}><i />{live ? 'Production' : 'Local'}</span>
            <span className="admin-env" title="Les coffres personnels restent illisibles pour l’équipe"><ShieldCheck size={14} />Coffres chiffrés</span>
            <button className="admin-icon-btn" aria-label={dark ? 'Mode clair' : 'Mode sombre'} title={dark ? 'Mode clair' : 'Mode sombre'} onClick={() => setDark(!dark)}>{dark ? <Sun size={17} /> : <Moon size={17} />}</button>
          </div>
        </header>
        <main className="admin-main"><div className="admin-main-inner">
          <div className="admin-head admin-head-row"><div><p className="admin-crumb">{GROUP_OF[key] ?? 'Opérations'}</p><h1>{LABEL[key] ?? 'Tableau de bord'}</h1><p className="admin-sub">{SUB[key] ?? SUB.tableau}</p></div>{EXPORTS[key] && (!perms || perms.includes('reports.view')) && <ExportMenu kinds={EXPORTS[key]} />}</div>
          <Page key={key + loc.search} />
        </div></main>
      </div>
      {palette && <Palette pages={pages} onClose={() => setPalette(false)} go={(to) => { nav(to); setPalette(false); setOpen(false); }} />}
    </div>
  );
}
