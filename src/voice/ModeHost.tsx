/**
 * Écrans des modes de Pito. Celui qui écoute reste monté quand on va ailleurs : il continue de noter,
 * et une pastille au-dessus de la barre du bas permet d'y revenir ou de l'arrêter.
 */
import { lazy, Suspense, useEffect, useMemo, type ComponentType } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Check, ChevronRight, Mic, Square, X } from 'lucide-react';
import { MODES, type ModeId } from '../engine/modes';
import { cx, ScreenHidden, Skeleton } from '../ui/ui';
import { ASSISTANT_NAME } from './speech';
import { ModeCtx, setEnded, useEnded, useRunning } from './running';

const PAGE: Record<ModeId, ComponentType> = {
  commerce: lazy(() => import('../pages/Commerce')), credit: lazy(() => import('../pages/CreditClient')), artisan: lazy(() => import('../pages/Artisan')),
  trajet: lazy(() => import('../pages/Trajet')), marche: lazy(() => import('../pages/Marche')), reunion: lazy(() => import('../pages/Reunion')),
  evenement: lazy(() => import('../pages/Evenement')), soir: lazy(() => import('../pages/BilanSoir')),
};

export function ModeHost() {
  const loc = useLocation();
  const running = useRunning();
  const here = MODES.find((m) => m.to === loc.pathname)?.id;
  const ids = [...new Set([running?.id, here].filter((x): x is ModeId => !!x))];
  return <>{ids.map((id) => <Screen key={id} id={id} visible={id === here} />)}</>;
}
function Screen({ id, visible }: { id: ModeId; visible: boolean }) {
  const Page = PAGE[id];
  const ctx = useMemo(() => ({ id, visible }), [id, visible]);
  return (
    <div hidden={!visible} className={cx(visible && 'anim-page')}>
      <ScreenHidden.Provider value={!visible}><ModeCtx.Provider value={ctx}><Suspense fallback={<Skeleton />}><Page /></Suspense></ModeCtx.Provider></ScreenHidden.Provider>
    </div>
  );
}

const PILL = 'soft pointer-events-auto mx-auto flex max-w-md items-center gap-1 rounded-full p-1 pl-4 text-sm font-semibold shadow-xl ring-1 backdrop-blur-xl';
export function ModePill() {
  const loc = useLocation(); const nav = useNavigate();
  const running = useRunning(); const ended = useEnded();
  const id = running?.id ?? ended?.id;
  const mode = MODES.find((m) => m.id === id);
  // Une fois sur la fiche, « fiche enregistrée » n'a plus rien à dire ; ailleurs, l'annonce part au bout d'une minute.
  useEffect(() => {
    if (!ended) return;
    if (mode?.to === loc.pathname) { setEnded(null); return; }
    const t = setTimeout(() => setEnded(null), 60000); return () => clearTimeout(t);
  }, [ended, mode, loc.pathname]);
  if (!mode || mode.to === loc.pathname) return null;
  return (
    <div className="no-print pointer-events-none fixed inset-x-0 bottom-[calc(5.25rem+max(0.75rem,env(safe-area-inset-bottom)))] z-30 px-4 lg:bottom-6 lg:left-60">
      {running ? (
        <div className={cx(PILL, 'bg-brand-600 text-white ring-brand-700/30 dark:bg-brand-500 dark:text-slate-950')} role="status">
          <button className="flex min-w-0 flex-1 items-center gap-2 py-2 text-left" onClick={() => nav(mode.to)}><Mic size={17} className={cx('shrink-0', running.live && 'animate-pulse')} /><span className="truncate">{ASSISTANT_NAME} écoute · {mode.label}</span><ChevronRight size={16} className="shrink-0" /></button>
          <button className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-white/20" aria-label={`Arrêter le mode ${mode.label}`} onClick={running.stop}><Square size={15} fill="currentColor" /></button>
        </div>
      ) : (
        <div className={cx(PILL, 'bg-white/95 text-slate-800 ring-slate-900/5 dark:bg-slate-900/95 dark:text-slate-100 dark:ring-white/10')} role="status">
          <button className="flex min-w-0 flex-1 items-center gap-2 py-2 text-left" onClick={() => nav(mode.to)}><Check size={17} className="shrink-0 text-brand-600 dark:text-brand-300" /><span className="truncate">{ended!.text} · Voir ou exporter</span></button>
          <button className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full" aria-label="Fermer" onClick={() => setEnded(null)}><X size={16} /></button>
        </div>
      )}
    </div>
  );
}
