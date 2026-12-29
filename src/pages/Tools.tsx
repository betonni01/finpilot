import { useState, type ReactNode } from 'react';
import { useSearchParams, Link } from 'react-router-dom';
import { Scale, ChevronRight, Users, House, Target, LineChart, HandCoins, Mic, CalendarDays, PieChart, FileText, Calculator, FolderKanban, History, AudioLines } from 'lucide-react';
import { AffordSheet } from '../ui/Afford';
import { upgradeFor, usePlan, type Feature } from '../plan';

type Tool = { to?: string; icon: ReactNode; title: string; text: string; need?: Feature };
/** Chaque outil est présenté par ce qu'il apporte, rangé selon ce qu'on vient faire. */
const GROUPS: { name: string; tools: Tool[] }[] = [
  { name: 'Avec Pito', tools: [
    { to: '/modes', icon: <AudioLines size={20} />, title: 'Modes de Pito', text: 'Vente, crédit, tontine, trajet…' },
    { to: '/assistant', icon: <Mic size={20} />, title: 'Parler à Pito', text: '« J\'ai payé 2 000 de taxi »' },
  ] },
  { name: 'Décider et prévoir', tools: [
    { icon: <Scale size={20} />, title: 'Puis-je me le permettre ?', text: 'Tape un prix, FinPilot te répond' },
    { to: '/planification', icon: <LineChart size={20} />, title: 'Prévisions', text: 'Ton solde dans 3 mois' },
    { to: '/simulations', icon: <Calculator size={20} />, title: 'Simulations', text: 'Crédit, achat en plusieurs fois', need: 'simulations' },
    { to: '/budgets', icon: <PieChart size={20} />, title: 'Budgets', text: 'Une limite par dépense' },
    { to: '/epargne', icon: <Target size={20} />, title: 'Épargne', text: 'Mettre de côté pas à pas' },
    { to: '/calendrier', icon: <CalendarDays size={20} />, title: 'Calendrier', text: 'Tes dates à payer' },
  ] },
  { name: 'Avec les autres', tools: [
    { to: '/cotisations', icon: <Users size={20} />, title: 'Tontines', text: 'Qui a payé, à qui le tour' },
    { to: '/famille', icon: <House size={20} />, title: 'Famille', text: 'Le budget de la maison', need: 'family' },
    { to: '/dettes', icon: <HandCoins size={20} />, title: 'Dettes et prêts', text: 'Ce que tu dois, ce qu\'on te doit', need: 'debts' },
  ] },
  { name: 'Garder une trace', tools: [
    { to: '/projets', icon: <FolderKanban size={20} />, title: 'Projets', text: 'Boutique, chantier, fête' },
    { to: '/documents', icon: <FileText size={20} />, title: 'Rapports', text: 'Un bilan à imprimer' },
    { to: '/journal', icon: <History size={20} />, title: 'Historique', text: 'Ce qui a changé' },
  ] },
];

export default function Tools() {
  const [params] = useSearchParams();
  const [afford, setAfford] = useState(params.get('afford') === '1');
  const plan = usePlan();
  return (
    <div>
      <h1 className="text-2xl font-extrabold tracking-tight sm:text-3xl">Outils</h1>
      <div className="mt-4 grid gap-5 lg:grid-cols-2">
        {GROUPS.map((g) => (
          <section key={g.name}>
            <h2 className="mb-2 text-sm font-bold text-slate-600 dark:text-slate-300">{g.name}</h2>
            <ul className="soft divide-y divide-slate-100 overflow-hidden rounded-2xl bg-white dark:divide-white/5 dark:bg-panel">
              {g.tools.map((t) => {
                const need = t.need && !plan.has(t.need) ? upgradeFor(t.need, plan.code) : null;
                const row = <>
                  <span className="shrink-0 text-brand-600 dark:text-brand-400">{t.icon}</span>
                  <span className="min-w-0 flex-1"><span className="block text-[15px] font-bold leading-snug">{t.title}</span><span className="block truncate text-[13px] text-slate-500 dark:text-slate-400">{t.text}</span></span>
                  {need && <span className="shrink-0 rounded bg-gold-300 px-1.5 py-0.5 text-[11px] font-bold text-brand-900">{need.name}</span>}
                  <ChevronRight size={17} className="shrink-0 text-slate-400" />
                </>;
                const cls = 'flex w-full items-center gap-3.5 px-4 py-3 text-left hover:bg-slate-50 dark:hover:bg-white/5';
                return <li key={t.title}>{t.to ? <Link to={t.to} className={cls}>{row}</Link> : <button onClick={() => setAfford(true)} className={cls}>{row}</button>}</li>;
              })}
            </ul>
          </section>
        ))}
      </div>

      <Link to="/abonnement" className="mt-5 flex items-center gap-3 rounded-2xl bg-brand-700 px-4 py-3.5 text-white">
        <span className="min-w-0 flex-1"><span className="block text-sm font-bold">Ta formule : {plan.name}</span><span className="block text-xs text-white/80">{plan.code === 'decouverte' ? 'Essentiel dès 500 F par mois : historique complet, dettes, Mobile Money' : 'Voir ta formule et tes paiements'}</span></span>
        <ChevronRight size={18} />
      </Link>
      <AffordSheet open={afford} onClose={() => setAfford(false)} />
    </div>
  );
}
