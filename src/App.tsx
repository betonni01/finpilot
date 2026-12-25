import { lazy, Suspense, useEffect, useState, type ReactNode } from 'react';
import { HashRouter, NavLink, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import {
  ArrowLeftRight, Wallet, PiggyBank, Calculator, HandCoins, Users, FolderKanban, CalendarClock, LineChart,
  BarChart3, FileText, Settings as Cog, Compass, MessageCircle, Menu, Plus, CalendarDays, Target, History, Lock, X, Home as HomeIcon, LayoutGrid, Gauge,
} from 'lucide-react';
import { useData } from './state';
import { Skeleton, cx } from './ui/ui';
import { ThemeToggle } from './ui/ThemeToggle';
import logoMark from './assets/logo-mark.webp';
import { TxForm } from './ui/forms';
import type { Tx } from './engine/types';
import { LockGate, useLock } from './security/Lock';
import Onboarding from './pages/Onboarding';
import { SyncBadge, SyncManager } from './sync/SyncManager';
import { refreshMe } from './sync/sync';
import { NoticeBell } from './pages/Notices';
import { WakeInvite } from './voice/WakeInvite';
import { ExpiryBanner } from './pages/Abonnement';
import { PlanGate } from './ui/PlanGate';
import { VoiceProvider, MicButton } from './voice/VoiceAssistant';
import { activeProfile, showPicker } from './db/profiles';
import { scrubAudit } from './db/repo';
import { Sparkles, Users as UsersIcon, CreditCard, LifeBuoy, ChevronDown, UserRound } from 'lucide-react';
import { pendingOccurrences } from './engine/recurrence';
import { addDays, fmtDate } from './engine/date';
import { fmt } from './engine/money';

const Home = lazy(() => import('./pages/Home'));
const Dashboard = lazy(() => import('./pages/Dashboard'));
const MyMoney = lazy(() => import('./pages/MyMoney'));
const Tools = lazy(() => import('./pages/Tools'));
const Transactions = lazy(() => import('./pages/Transactions'));
const Accounts = lazy(() => import('./pages/Accounts'));
const Budgets = lazy(() => import('./pages/Budgets'));
const Simulations = lazy(() => import('./pages/Simulations'));
const Decision = lazy(() => import('./pages/Decision'));
const Debts = lazy(() => import('./pages/Debts'));
const Savings = lazy(() => import('./pages/Savings'));
const Cotisations = lazy(() => import('./pages/Cotisations'));
const Projects = lazy(() => import('./pages/Projects'));
const Engagements = lazy(() => import('./pages/Engagements'));
const Planning = lazy(() => import('./pages/Planning'));
const CalendarPage = lazy(() => import('./pages/Calendar'));
const Analyses = lazy(() => import('./pages/Analyses'));
const Documents = lazy(() => import('./pages/Documents'));
const SettingsPage = lazy(() => import('./pages/Settings'));
const Assistant = lazy(() => import('./pages/Assistant'));
const Invitations = lazy(() => import('./pages/Invitations'));
const Journal = lazy(() => import('./pages/Journal'));
const Aide = lazy(() => import('./pages/Aide'));
const Suivi = lazy(() => import('./pages/Suivi'));
const Abonnement = lazy(() => import('./pages/Abonnement'));
const Commerce = lazy(() => import('./pages/Commerce'));
const CreditClient = lazy(() => import('./pages/CreditClient'));
const Reunion = lazy(() => import('./pages/Reunion'));
const Trajet = lazy(() => import('./pages/Trajet'));
const Artisan = lazy(() => import('./pages/Artisan'));
const Marche = lazy(() => import('./pages/Marche'));
const Evenement = lazy(() => import('./pages/Evenement'));
const BilanSoir = lazy(() => import('./pages/BilanSoir'));
const Modes = lazy(() => import('./pages/Modes'));
const Famille = lazy(() => import('./pages/Famille'));

type NavItem = { to: string; label: string; icon: ReactNode };
const NAV: { group: string; items: NavItem[] }[] = [
  { group: 'Essentiel', items: [
    { to: '/', label: 'Accueil', icon: <HomeIcon size={18} /> },
    { to: '/transactions', label: 'Opérations', icon: <ArrowLeftRight size={18} /> },
    { to: '/argent', label: 'Mon argent', icon: <Wallet size={18} /> },
    { to: '/outils', label: 'Outils', icon: <LayoutGrid size={18} /> },
  ] },
  { group: 'Au quotidien', items: [
    { to: '/engagements', label: 'Factures et revenus', icon: <CalendarClock size={18} /> },
    { to: '/budgets', label: 'Budgets', icon: <Target size={18} /> },
    { to: '/cotisations', label: 'Tontines', icon: <Users size={18} /> },
    { to: '/epargne', label: 'Épargne', icon: <PiggyBank size={18} /> },
    { to: '/modes', label: 'Modes de Pito', icon: <Sparkles size={18} /> },
    { to: '/dettes', label: 'Dettes', icon: <HandCoins size={18} /> },
    { to: '/assistant', label: 'Poser une question', icon: <MessageCircle size={18} /> },
  ] },
];
/** Écrans avancés, rangés sous « Plus » pour ne pas noyer les débutants. */
const MORE: { to: string; label: string; icon: ReactNode }[] = [
  { to: '/tableau', label: 'Tableau détaillé', icon: <Gauge size={18} /> },
  { to: '/calendrier', label: 'Calendrier', icon: <CalendarDays size={18} /> },
  { to: '/simulations', label: 'Simulations', icon: <Calculator size={18} /> },
  { to: '/decision', label: 'Décisions', icon: <Compass size={18} /> },
  { to: '/planification', label: 'Prévisions', icon: <LineChart size={18} /> },
  { to: '/projets', label: 'Projets', icon: <FolderKanban size={18} /> },
  { to: '/analyses', label: 'Analyses', icon: <BarChart3 size={18} /> },
  { to: '/documents', label: 'Documents', icon: <FileText size={18} /> },
  { to: '/journal', label: 'Journal', icon: <History size={18} /> },
];
const FOOT: NavItem[] = [
  { to: '/abonnement', label: 'Ma formule', icon: <CreditCard size={18} /> },
  { to: '/parametres', label: 'Paramètres', icon: <Cog size={18} /> },
  { to: '/aide', label: 'Aide et contact', icon: <LifeBuoy size={18} /> },
];

function Logo() {
  return (
    <div className="flex items-center gap-2.5">
      <img src={logoMark} alt="" className="h-9 w-9 rounded-xl shadow-sm" />
      <div className="leading-tight"><div className="text-[15px] font-extrabold tracking-tight"><span className="text-brand-800 dark:text-brand-200">Fin</span><span className="text-brand-500 dark:text-brand-400">Pilot</span></div><div className="text-[11px] text-slate-500">Ton argent</div></div>
    </div>
  );
}

function ProfileChip() {
  const p = activeProfile();
  const { s } = useData();
  const name = s.settings.userName || p.name;
  return (
    <button onClick={showPicker} className="soft flex items-center gap-2.5 rounded-2xl bg-white px-2.5 py-2.5 text-left dark:bg-panel" title="Changer de profil">
      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-sm font-semibold text-white" style={{ background: p.color }}>{name.trim()[0]?.toUpperCase() ?? '?'}</span>
      <span className="min-w-0 flex-1"><span className="block truncate text-sm font-medium">{name}</span><span className="block truncate text-[11px] text-slate-500">{p.email ?? 'Profil local'} · changer</span></span>
      <UsersIcon size={15} className="text-slate-500" />
    </button>
  );
}

function NavItemLink({ i, onNavigate }: { i: NavItem; onNavigate?: () => void }) {
  return (
    <NavLink to={i.to} end={i.to === '/'} onClick={onNavigate}
      className={({ isActive }) => cx('flex items-center gap-2.5 rounded-xl px-2.5 py-2 text-sm transition', isActive ? 'soft bg-white font-semibold text-brand-700 dark:bg-panel dark:text-brand-300' : 'font-medium text-slate-600 hover:bg-white/70 dark:text-slate-300 dark:hover:bg-white/5')}>
      {i.icon}{i.label}
    </NavLink>
  );
}

function SideNav({ onNavigate }: { onNavigate?: () => void }) {
  const { lock } = useLock();
  const loc = useLocation();
  const [more, setMoreState] = useState(() => localStorage.getItem('finpilot-nav-more') === '1');
  const setMore = (v: boolean) => { setMoreState(v); try { localStorage.setItem('finpilot-nav-more', v ? '1' : '0'); } catch { /* */ } };
  const showMore = more || MORE.some((i) => loc.pathname.startsWith(i.to));
  return (
    <nav className="scroll-thin flex h-full flex-col gap-4 overflow-y-auto px-3 py-4">
      <div className="px-2"><Logo /></div>
      <ProfileChip />
      {NAV.map((g) => (
        <div key={g.group}>
          <div className="px-2 pb-1 text-[11px] font-semibold uppercase tracking-wider text-slate-500">{g.group}</div>
          {g.items.map((i) => <NavItemLink key={i.to} i={i} onNavigate={onNavigate} />)}
        </div>
      ))}
      <div>
        <button type="button" onClick={() => setMore(!showMore)} aria-expanded={showMore} className="flex w-full items-center justify-between px-2 pb-1 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
          Plus d'outils<ChevronDown size={14} className={cx('transition', showMore && 'rotate-180')} />
        </button>
        {showMore && MORE.map((i) => <NavItemLink key={i.to} i={i} onNavigate={onNavigate} />)}
      </div>
      <div>{FOOT.map((i) => <NavItemLink key={i.to} i={i} onNavigate={onNavigate} />)}</div>
      <div className="mt-auto space-y-1"><NoticeBell up /><SyncBadge /></div>
      <ThemeToggle label size={18} className="flex items-center gap-2.5 rounded-xl px-2.5 py-2 text-sm font-medium text-slate-500 hover:bg-white/70 dark:hover:bg-white/5" />
      <button onClick={lock} className="flex items-center gap-2.5 rounded-xl px-2.5 py-2 text-sm font-medium text-slate-500 hover:bg-white/70 dark:hover:bg-white/5"><Lock size={18} />Verrouiller</button>
    </nav>
  );
}

function useDueReminders() {
  const { s, L } = useData();
  useEffect(() => {
    if (!s.settings.notifications || !('Notification' in window) || Notification.permission !== 'granted') return;
    const key = 'finpilot-notified-' + L.ref;
    try { if (localStorage.getItem(key)) return; localStorage.setItem(key, '1'); } catch { /* stockage indisponible */ }
    const due = pendingOccurrences(L.activeRules(), s.occurrences, L.ref, addDays(L.ref, s.settings.reminderDays || 3), 60, L.ref);
    if (!due.length) return;
    const body = due.slice(0, 4).map((p) => `${p.rule.label} : ${fmt(p.remaining, L.accCur(p.rule.accountId))} (${p.overdue ? 'en retard' : fmtDate(p.date, 'day')})`).join('\n');
    try { new Notification(`FINPILOT : ${due.length} échéance(s) à venir`, { body, icon: './icon-192.png' }); } catch { /* */ }
  }, [s.settings.notifications, L.ref]); // eslint-disable-line
}

function Shell() {
  useDueReminders();
  const [menu, setMenu] = useState(false);
  const [add, setAdd] = useState(false);
  const [addInit, setAddInit] = useState<Partial<Tx> | undefined>();
  const loc = useLocation();
  const { s: data, L } = useData();
  const profile = activeProfile();
  // « Mon profil » est le nom technique du premier profil : pas de « Bonjour Mon profil ».
  const userName = (data.settings.userName || (profile.name !== 'Mon profil' && profile.name !== 'Nouveau' ? profile.name : '')).trim();
  const isHome = loc.pathname === '/';
  useEffect(() => { window.scrollTo(0, 0); }, [loc.pathname]);
  useEffect(() => { refreshMe().catch(() => {}); }, []);
  useEffect(() => { scrubAudit().catch(() => {}); }, []);
  useEffect(() => {
    const h = (e: KeyboardEvent) => { if ((e.key === 'n' || e.key === 'N') && !(e.target as HTMLElement)?.closest('input,textarea,select') && !e.metaKey && !e.ctrlKey) { e.preventDefault(); setAddInit(undefined); setAdd(true); } };
    window.addEventListener('keydown', h);
    const q = (e: Event) => { setAddInit((e as CustomEvent<Partial<Tx> | undefined>).detail ?? undefined); setAdd(true); };
    window.addEventListener('finpilot:add', q);
    return () => { window.removeEventListener('keydown', h); window.removeEventListener('finpilot:add', q); };
  }, []);
  const tab = (to: string, label: string, icon: ReactNode) => (
    <NavLink to={to} end={to === '/'} className={({ isActive }) => cx('flex flex-1 flex-col items-center gap-0.5 rounded-full py-1.5 text-[11px] font-semibold transition', isActive ? 'bg-brand-50 text-brand-700 dark:bg-brand-500/15 dark:text-brand-300' : 'text-slate-500 dark:text-slate-400')}>{icon}{label}</NavLink>
  );
  return (
    <div className="flex min-h-full">
      <aside className="no-print fixed inset-y-0 left-0 hidden w-60 bg-canvas lg:block dark:bg-night"><SideNav /></aside>
      {menu && (
        <div className="anim-fade fixed inset-0 z-40 bg-slate-950/40 backdrop-blur-[3px] lg:hidden" onClick={() => setMenu(false)}>
          <div className="h-full w-72 rounded-r-[1.75rem] bg-canvas shadow-2xl dark:bg-night" onClick={(e) => e.stopPropagation()}>
            <button className="absolute left-[17.5rem] top-4 rounded-full bg-white/90 p-2 text-slate-700 shadow" onClick={() => setMenu(false)} aria-label="Fermer"><X size={20} /></button>
            <SideNav onNavigate={() => setMenu(false)} />
          </div>
        </div>
      )}
      <div className="flex min-w-0 flex-1 flex-col lg:pl-60">
        <header className="no-print sticky top-0 z-30 flex items-center justify-between gap-3 bg-canvas/85 px-4 pb-2 pt-[max(0.75rem,env(safe-area-inset-top))] backdrop-blur-xl lg:hidden dark:bg-night/85">
          <button onClick={() => setMenu(true)} className="flex min-w-0 items-center gap-3 text-left" aria-label="Ouvrir le menu">
            <span className="relative shrink-0">
              <span className="flex h-11 w-11 items-center justify-center rounded-full text-base font-bold text-white" style={{ background: profile.color }}>{userName ? userName[0].toUpperCase() : <UserRound size={20} />}</span>
              <span className="absolute -bottom-0.5 -right-0.5 flex h-5 w-5 items-center justify-center rounded-full bg-white text-slate-700 shadow ring-2 ring-canvas dark:bg-slate-800 dark:text-slate-200 dark:ring-night"><Menu size={12} strokeWidth={2.5} /></span>
            </span>
            {isHome
              ? <span className="min-w-0"><span className="block truncate text-xs font-medium text-slate-500 dark:text-slate-400">{fmtDate(L.ref, 'long')}</span><span className="block truncate text-lg font-bold leading-tight">{new Date().getHours() < 18 ? 'Bonjour' : 'Bonsoir'}{userName ? ` ${userName}` : ''}</span></span>
              : null}
          </button>
          {!isHome && (
            <span className="pointer-events-none flex min-w-0 flex-1 items-center justify-center gap-2" aria-hidden="true"><img src={logoMark} alt="" className="h-8 w-8 rounded-lg shadow-sm" /><span className="text-[15px] font-extrabold tracking-tight"><span className="text-brand-800 dark:text-brand-200">Fin</span><span className="text-brand-500 dark:text-brand-400">Pilot</span></span></span>
          )}
          <div className="soft flex shrink-0 items-center rounded-full bg-white p-1 text-slate-600 dark:bg-panel dark:text-slate-300">
            <ThemeToggle className="flex h-9 w-9 items-center justify-center rounded-full hover:bg-slate-100 dark:hover:bg-white/10" size={19} />
            <MicButton className="flex h-9 w-9 items-center justify-center rounded-full hover:bg-slate-100 dark:hover:bg-white/10" size={19} />
            <NoticeBell />
          </div>
        </header>
        <main className="mx-auto w-full max-w-7xl flex-1 px-4 pb-[calc(8rem+env(safe-area-inset-bottom))] pt-3 sm:px-6 lg:pb-10 lg:pt-8">
          <ExpiryBanner />
          <Suspense fallback={<Skeleton />}>
            <div key={loc.pathname} className="anim-page">
            <Routes>
              <Route path="/" element={<Home />} />
              <Route path="/tableau" element={<Dashboard />} />
              <Route path="/argent" element={<MyMoney />} />
              <Route path="/outils" element={<Tools />} />
              <Route path="/transactions" element={<Transactions />} />
              <Route path="/comptes" element={<Accounts />} />
              <Route path="/budgets" element={<Budgets />} />
              <Route path="/simulations" element={<PlanGate feature="simulations"><Simulations /></PlanGate>} />
              <Route path="/decision" element={<PlanGate feature="simulations"><Decision /></PlanGate>} />
              <Route path="/dettes" element={<PlanGate feature="debts"><Debts /></PlanGate>} />
              <Route path="/epargne" element={<Savings />} />
              <Route path="/cotisations" element={<Cotisations />} />
              <Route path="/suivi/:id/:key" element={<Suivi />} />
              <Route path="/projets" element={<Projects />} />
              <Route path="/engagements" element={<Engagements />} />
              <Route path="/planification" element={<Planning />} />
              <Route path="/calendrier" element={<CalendarPage />} />
              <Route path="/analyses" element={<Analyses />} />
              <Route path="/documents" element={<Documents />} />
              <Route path="/journal" element={<Journal />} />
              <Route path="/aide" element={<Aide />} />
              <Route path="/parametres" element={<SettingsPage />} />
              <Route path="/abonnement" element={<Abonnement />} />
              <Route path="/commerce" element={<Commerce />} />
              <Route path="/credit-client" element={<CreditClient />} />
              <Route path="/reunion" element={<Reunion />} />
              <Route path="/trajet" element={<Trajet />} />
              <Route path="/artisan" element={<Artisan />} />
              <Route path="/marche" element={<Marche />} />
              <Route path="/evenement" element={<Evenement />} />
              <Route path="/bilan-du-soir" element={<BilanSoir />} />
              <Route path="/modes" element={<Modes />} />
              <Route path="/famille" element={<Famille />} />
              <Route path="/assistant" element={<Assistant />} />
              <Route path="/invitations" element={<Invitations />} />
              <Route path="*" element={<Home />} />
            </Routes>
            </div>
          </Suspense>
        </main>
        <MicButton className="no-print fixed bottom-24 right-7 z-30 hidden h-12 w-12 items-center justify-center rounded-full bg-white text-slate-800 shadow-lg ring-1 ring-slate-200 hover:bg-slate-50 lg:flex dark:bg-slate-800 dark:text-white dark:ring-slate-700" />
        <button onClick={() => { setAddInit(undefined); setAdd(true); }} className="no-print fixed bottom-6 right-6 z-30 hidden h-14 w-14 items-center justify-center rounded-full bg-brand-600 text-white shadow-lg shadow-brand-900/20 hover:bg-brand-700 lg:flex dark:bg-brand-500 dark:text-slate-950" title="Nouvelle opération (N)"><Plus /></button>
        <div className="no-print pointer-events-none fixed inset-x-0 bottom-0 z-30 px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] lg:hidden">
          <nav className="pointer-events-auto mx-auto flex max-w-md items-center rounded-full bg-white/85 p-1.5 shadow-xl ring-1 ring-slate-900/5 backdrop-blur-xl dark:bg-slate-900/85 dark:ring-white/10">
            {tab('/', 'Accueil', <HomeIcon size={20} />)}
            {tab('/transactions', 'Opérations', <ArrowLeftRight size={20} />)}
            <button onClick={() => { setAddInit(undefined); setAdd(true); }} className="mx-1 flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-brand-600 text-white shadow-lg shadow-brand-900/25 transition active:scale-95 dark:bg-brand-500 dark:text-slate-950" aria-label="Nouvelle opération"><Plus /></button>
            {tab('/argent', 'Mon argent', <Wallet size={20} />)}
            {tab('/outils', 'Outils', <LayoutGrid size={20} />)}
          </nav>
        </div>
      </div>
      <TxForm key={addInit?.kind ?? 'new'} open={add} onClose={() => setAdd(false)} initial={addInit} />
      <SyncManager />
      <WakeInvite />
    </div>
  );
}

export default function App() {
  const { s } = useData();
  return (
    <LockGate>
      <HashRouter>{s.settings.onboarded ? <VoiceProvider><Shell /></VoiceProvider> : <Onboarding />}</HashRouter>
    </LockGate>
  );
}
