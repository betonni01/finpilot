import { useState, type ReactNode } from 'react';
import { useSearchParams, Link } from 'react-router-dom';
import { Scale, ChevronRight, Users, House, Target, LineChart, HandCoins, Mic, CalendarDays, PieChart, FileText, Calculator, FolderKanban, Cloud, History, Store, BookUser, Megaphone, Bike } from 'lucide-react';
import { cx } from '../ui/ui';
import { AffordSheet } from '../ui/Afford';
import { upgradeFor, usePlan, type Feature } from '../plan';

type Tool = { to: string; icon: ReactNode; title: string; text: string; tone: 'gold' | 'green' | 'grey'; need?: Feature };
// Chaque outil est présenté par ce qu'il apporte : c'est la vitrine des fonctions de FINPILOT.
const TOOLS: Tool[] = [
  { to: '/commerce', icon: <Store size={20} />, title: 'Commerce', text: 'Pito note tes ventes', tone: 'gold' },
  { to: '/credit-client', icon: <BookUser size={20} />, title: 'Crédit client', text: 'Qui a pris à crédit', tone: 'gold' },
  { to: '/reunion', icon: <Megaphone size={20} />, title: 'Réunion de tontine', text: 'Pito fait l\'appel', tone: 'gold' },
  { to: '/trajet', icon: <Bike size={20} />, title: 'Trajet', text: 'Courses, essence, bénéfice', tone: 'gold' },
  { to: '/famille', icon: <House size={20} />, title: 'Famille', text: 'Le budget de la maison', tone: 'gold', need: 'family' },
  { to: '/cotisations', icon: <Users size={20} />, title: 'Tontines', text: 'Qui a payé, à qui le tour', tone: 'gold' },
  { to: '/epargne', icon: <Target size={20} />, title: 'Épargne', text: 'Mettre de côté pas à pas', tone: 'gold' },
  { to: '/dettes', icon: <HandCoins size={20} />, title: 'Dettes et prêts', text: 'Ce que tu dois, ce qu\'on te doit', tone: 'green', need: 'debts' },
  { to: '/assistant', icon: <Mic size={20} />, title: 'Parler à Pito', text: '« J\'ai payé 2 000 de taxi »', tone: 'green' },
  { to: '/planification', icon: <LineChart size={20} />, title: 'Prévisions', text: 'Ton solde dans 3 mois', tone: 'green' },
  { to: '/calendrier', icon: <CalendarDays size={20} />, title: 'Calendrier', text: 'Tes dates à payer', tone: 'grey' },
  { to: '/budgets', icon: <PieChart size={20} />, title: 'Budgets', text: 'Une limite par dépense', tone: 'grey' },
  { to: '/simulations', icon: <Calculator size={20} />, title: 'Simulations', text: 'Crédit, achat à crédit', tone: 'grey', need: 'simulations' },
  { to: '/projets', icon: <FolderKanban size={20} />, title: 'Projets', text: 'Boutique, chantier, fête', tone: 'grey' },
  { to: '/documents', icon: <FileText size={20} />, title: 'Rapports', text: 'Un bilan à imprimer', tone: 'grey' },
  { to: '/journal', icon: <History size={20} />, title: 'Historique', text: 'Ce qui a changé', tone: 'grey' },
];
const TONE = { gold: 'bg-gold-100 text-gold-700 dark:bg-gold-500/15 dark:text-gold-300', green: 'bg-brand-50 text-brand-700 dark:bg-brand-500/15 dark:text-brand-300', grey: 'bg-slate-100 text-slate-600 dark:bg-white/5 dark:text-slate-300' };

export default function Tools() {
  const [params] = useSearchParams();
  const [afford, setAfford] = useState(params.get('afford') === '1');
  const plan = usePlan();
  return (
    <div>
      <h1 className="text-2xl font-extrabold tracking-tight sm:text-3xl">Outils</h1>
      

      <button onClick={() => setAfford(true)} className="relative mt-5 w-full overflow-hidden rounded-[1.75rem] bg-linear-to-br from-brand-700 via-brand-600 to-brand-500 p-5 text-left text-white shadow-xl shadow-brand-900/20 transition active:scale-[.99] sm:p-7 dark:from-brand-900 dark:via-brand-800 dark:to-brand-700">
        <span className="pointer-events-none absolute -right-10 -top-10 h-44 w-44 rounded-full bg-white/10" />
        <span className="pointer-events-none absolute -bottom-16 right-20 h-36 w-36 rounded-full bg-gold-300/20" />
        <span className="relative flex h-11 w-11 items-center justify-center rounded-2xl bg-white/20"><Scale size={20} /></span>
        <span className="relative mt-4 block text-xl font-extrabold">Puis-je me le permettre ?</span>
        <span className="relative mt-1 block max-w-md text-sm text-white/85">Tape un prix, FinPilot te répond.</span>
        <span className="relative mt-4 inline-flex items-center gap-1 rounded-full bg-white px-4 py-2 text-sm font-bold text-brand-700">Essayer <ChevronRight size={16} /></span>
      </button>

      <div className="mt-4 grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-4">
        {TOOLS.map((t) => (
          <Link key={t.title} to={t.to} className="soft relative rounded-3xl bg-white p-4 transition active:scale-[.98] dark:bg-panel">
            {t.need && !plan.has(t.need) && upgradeFor(t.need, plan.code) && <span className="absolute right-3 top-3 rounded-full bg-gold-100 px-2 py-0.5 text-[11px] font-bold text-gold-700 dark:bg-gold-400/15 dark:text-gold-300">{upgradeFor(t.need, plan.code)?.name}</span>}
            <span className={cx('flex h-11 w-11 items-center justify-center rounded-2xl', TONE[t.tone])}>{t.icon}</span>
            <span className="mt-3 block text-[15px] font-bold leading-snug">{t.title}</span>
            <span className="mt-1 block text-xs leading-relaxed text-slate-500 dark:text-slate-400">{t.text}</span>
          </Link>
        ))}
      </div>

      <Link to="/abonnement" className="mt-4 flex items-center gap-3 rounded-3xl bg-brand-700 p-4 text-white">
        <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-white/10 dark:bg-slate-900/10"><Cloud size={20} /></span>
        <span className="min-w-0 flex-1"><span className="block text-sm font-bold">Ta formule : {plan.name}</span><span className="block text-xs opacity-75">{plan.code === 'decouverte' ? 'Essentiel dès 500 F par mois : historique complet, dettes, Mobile Money' : 'Voir ta formule et tes paiements'}</span></span>
        <ChevronRight size={18} />
      </Link>
      <AffordSheet open={afford} onClose={() => setAfford(false)} />
    </div>
  );
}
