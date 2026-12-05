import { Moon, Sun, MonitorSmartphone } from 'lucide-react';
import { useData } from '../state';
import { updateSettings } from '../db/repo';
import { cx } from './ui';

type Theme = 'light' | 'dark' | 'system';
const isDark = (t: Theme) => t === 'dark' || (t === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);

/** Bouton soleil / lune : passe du mode jour au mode nuit en un geste (le choix est gardé dans les paramètres). */
export function ThemeToggle({ className, size = 20, label }: { className?: string; size?: number; label?: boolean }) {
  const { s } = useData();
  const dark = isDark(s.settings.theme);
  return (
    <button type="button" onClick={() => updateSettings({ theme: dark ? 'light' : 'dark' })} className={className}
      aria-label={dark ? 'Passer en mode jour' : 'Passer en mode nuit'} title={dark ? 'Mode jour' : 'Mode nuit'}>
      {dark ? <Sun size={size} /> : <Moon size={size} />}{label && (dark ? 'Mode jour' : 'Mode nuit')}
    </button>
  );
}

/** Choix en trois positions pour les paramètres : Jour, Nuit, Automatique (suit le téléphone). */
export function ThemeChoice() {
  const { s } = useData();
  const opts: { v: Theme; label: string; icon: JSX.Element }[] = [
    { v: 'light', label: 'Jour', icon: <Sun size={16} /> },
    { v: 'dark', label: 'Nuit', icon: <Moon size={16} /> },
    { v: 'system', label: 'Auto', icon: <MonitorSmartphone size={16} /> },
  ];
  return (
    <div className="grid grid-cols-3 gap-1 rounded-2xl bg-slate-200/60 p-1 dark:bg-white/5" role="radiogroup" aria-label="Apparence">
      {opts.map((o) => (
        <button key={o.v} type="button" role="radio" aria-checked={s.settings.theme === o.v} onClick={() => updateSettings({ theme: o.v })}
          className={cx('flex items-center justify-center gap-1.5 rounded-xl py-2 text-sm font-semibold transition', s.settings.theme === o.v ? 'bg-white text-slate-900 shadow-sm dark:bg-panel dark:text-white' : 'text-slate-500 dark:text-slate-400')}>
          {o.icon}{o.label}
        </button>
      ))}
    </div>
  );
}
