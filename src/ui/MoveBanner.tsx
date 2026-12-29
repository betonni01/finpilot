import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { isOldHost, MOVED_KEY, NEW_HOST, newHomeReady } from '../engine/moving';

const movedOn = () => { try { return !!localStorage.getItem(MOVED_KEY); } catch { return false; } };

/** Bandeau de l'ancienne adresse. Il n'apparaît que lorsque la nouvelle adresse fonctionne. */
export function MoveBanner() {
  const [ready, setReady] = useState(false);
  useEffect(() => { if (isOldHost(location.hostname)) newHomeReady().then(setReady); }, []);
  if (!ready) return null;
  return (
    <Link to="/demenagement" className="mb-4 mt-4 flex items-center justify-between gap-3 rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-900 ring-1 ring-amber-200 dark:bg-amber-500/10 dark:text-amber-200 dark:ring-amber-500/30">
      <span>{movedOn() ? `Tu as déménagé. Continue sur ${NEW_HOST}.` : `FinPilot a une nouvelle adresse : ${NEW_HOST}. Emporte tes données.`}</span>
      <b className="shrink-0 rounded-lg bg-amber-200/70 px-3 py-1.5 text-xs dark:bg-amber-500/25">Voir</b>
    </Link>
  );
}
