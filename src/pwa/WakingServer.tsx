import { useEffect, useState } from 'react';
import { onSlowServer, slowRequests } from '../sync/sync';

/** Le serveur gratuit peut mettre jusqu'à une minute à se réveiller : on le dit, pour que personne ne croie à une panne. */
export function WakingServer() {
  const [n, setN] = useState(slowRequests());
  useEffect(() => onSlowServer(setN), []);
  if (!n) return null;
  return (
    <div role="status" className="pointer-events-none fixed inset-x-3 top-3 z-[70] mx-auto flex max-w-sm items-center gap-3 rounded-2xl bg-slate-900/95 px-4 py-3 text-sm font-semibold text-white shadow-lg" style={{ marginTop: 'env(safe-area-inset-top)' }}>
      <span className="h-4 w-4 shrink-0 animate-spin rounded-full border-2 border-white/30 border-t-white" aria-hidden="true" />
      <span>Connexion au serveur… La première fois, ça peut prendre jusqu'à une minute.</span>
    </div>
  );
}
