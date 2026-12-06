import type { ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Lock, RefreshCw, Sparkles } from 'lucide-react';
import { refreshPlan, upgradeFor, usePlan, type Feature } from '../plan';
import { useUI } from './ui';

const WHY: Partial<Record<Feature, { title: string; text: string }>> = {
  debts: { title: 'Dettes et créances', text: 'Note ce que tu dois et ce qu\'on te doit, suis les remboursements et reçois un rappel avant chaque échéance.' },
  simulations: { title: 'Simulations', text: 'Crédit, achat en plusieurs fois, grosse dépense : vois l\'effet sur tes mois à venir avant de décider.' },
  export: { title: 'Export Excel et CSV', text: 'Sors tes opérations dans un tableau, pour ton comptable, ta banque ou ta tontine.' },
  budget_advanced: { title: 'Budget avancé', text: 'Budgets à la semaine ou à l\'année, report du reste, budget par compte ou par projet, et la répartition besoins, envies, épargne.' },
  stats_advanced: { title: 'Statistiques avancées', text: 'Ce qui change d\'un mois à l\'autre, tes plus grosses dépenses, tes jours qui coûtent cher et le rapport annuel.' },
  goals_advanced: { title: 'Objectifs avancés', text: 'Date d\'arrivée prévue, montant à mettre chaque mois, versements programmés, et un plan qui répartit ton épargne entre tes objectifs.' },
  family: { title: 'Gestion familiale', text: 'Jusqu\'à 5 comptes dans la famille, chacun avec toutes les fonctions Pro, et un budget commun de la maison.' },
  history_full: { title: 'Historique complet', text: 'Retrouve toutes tes opérations, même celles d\'il y a plus de 3 mois.' },
};

/** Carte qui présente une fonction réservée et mène aux formules. */
export function Upsell({ feature, title, text, compact }: { feature: Feature; title?: string; text?: string; compact?: boolean }) {
  const current = usePlan();
  const plan = upgradeFor(feature, current.code);
  const why = WHY[feature];
  const box = compact ? 'rounded-2xl bg-gold-50 p-4 dark:bg-gold-400/10' : 'soft mx-auto mt-6 max-w-md rounded-3xl bg-white p-6 text-center dark:bg-panel';
  const btn = 'inline-flex items-center justify-center gap-1.5 rounded-2xl bg-brand-600 font-bold text-white dark:bg-brand-500 dark:text-slate-950 ' + (compact ? 'mt-3 h-10 px-4 text-sm' : 'mt-5 h-12 w-full text-sm');
  // La formule actuelle contient déjà cette fonction (Famille contient tout Pro) : on ne propose jamais une formule plus petite.
  if (!plan) return (
    <div className={box}>
      <div className={compact ? 'text-sm font-bold' : 'text-lg font-extrabold'}>{title ?? why?.title ?? 'Fonction incluse'}</div>
      <p className={compact ? 'mt-1 text-sm text-slate-600 dark:text-slate-300' : 'mt-2 text-sm text-slate-500 dark:text-slate-400'}>Incluse dans ta formule {current.name}, mais pas encore ouverte sur ce téléphone.</p>
      <button type="button" onClick={() => { refreshPlan().catch(() => {}); }} className={btn}><RefreshCw size={16} className="shrink-0" />Actualiser ma formule</button>
    </div>
  );
  return (
    <div className={box}>
      {!compact && <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-gold-100 text-gold-700 dark:bg-gold-400/15 dark:text-gold-300"><Lock size={24} /></span>}
      <div className={compact ? 'text-sm font-bold' : 'mt-4 text-lg font-extrabold'}>{title ?? why?.title ?? 'Fonction réservée'}</div>
      <p className={compact ? 'mt-1 text-sm text-slate-600 dark:text-slate-300' : 'mt-2 text-sm text-slate-500 dark:text-slate-400'}>{text ?? why?.text}</p>
      <Link to={`/abonnement?formule=${plan.code}`} className={btn}>
        <Sparkles size={16} className="shrink-0" />Passer à {plan.name}
      </Link>
      <div className={'text-xs text-slate-500 dark:text-slate-400 ' + (compact ? 'mt-1.5' : 'mt-2')}>Dès {plan.month} F par mois</div>
    </div>
  );
}

/** Affiche la page si la formule l'inclut, sinon la présentation de la fonction. */
export function PlanGate({ feature, children }: { feature: Feature; children: ReactNode }) {
  const p = usePlan();
  return p.has(feature) ? <>{children}</> : <Upsell feature={feature} />;
}

/** Pour un bouton : lance l'action si la formule l'inclut, sinon explique et mène aux formules. */
export function useGuard() {
  const p = usePlan();
  const ui = useUI();
  const nav = useNavigate();
  return (feature: Feature, action: () => void) => {
    if (p.has(feature)) return action();
    const title = WHY[feature]?.title ?? 'Cette fonction';
    const up = upgradeFor(feature, p.code);
    if (!up) {
      // Déjà incluse dans la formule (ex. Famille pour une fonction Pro) : on redemande la formule au serveur au lieu de vendre une formule plus petite.
      refreshPlan().then((n) => (n.features.includes(feature) ? action() : ui.toast(`${title} : incluse dans ta formule ${p.name}, mais pas disponible pour le moment. Réessaie dans un instant.`, 'info')))
        .catch(() => ui.toast(`${title} : incluse dans ta formule ${p.name}. Connecte-toi à Internet pour l'ouvrir.`, 'info'));
      return;
    }
    ui.toast(`${title} : disponible avec ${up.name}.`, 'info');
    nav(`/abonnement?formule=${up.code}`);
  };
}

/** Free : rappelle que les mois plus anciens sont gardés mais cachés, avec le chemin vers Essentiel. */
export function OlderHidden({ months, className }: { months?: number; className?: string }) {
  if (!months) return null;
  return (
    <Link to="/abonnement?formule=essentiel" className={`block rounded-2xl bg-gold-50 px-4 py-3 text-sm text-gold-700 dark:bg-gold-400/10 dark:text-gold-300 ${className ?? ''}`}>
      Avec Free, tu vois les {months} derniers mois. Les opérations plus anciennes restent gardées et comptent dans tes soldes. <b>Voir tout l'historique avec Essentiel</b>
    </Link>
  );
}
