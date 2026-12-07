import { useEffect, useState } from 'react';

declare const __SINGLE__: boolean;

const BUILD = '2026-12-02-pilotage';
const SEEN = 'finpilot.seenBuild';
type UpdateFn = (reloadPage?: boolean) => Promise<void>;
const listeners = new Set<(ready: boolean) => void>();
let pendingUpdate: UpdateFn | null = null;
let bootstrapped = false;

function notify(ready: boolean) {
  listeners.forEach((fn) => fn(ready));
}

/** Affiche une demande quand une nouvelle version est prête, y compris sur l'écran du coffre. */
export function UpdatePrompt() {
  const [ready, setReady] = useState(() => {
    try {
      // Première ouverture (aucune version installée) : rien à mettre à jour, on note la version actuelle.
      if (!('serviceWorker' in navigator) || !navigator.serviceWorker.controller) { localStorage.setItem(SEEN, BUILD); return false; }
      return localStorage.getItem(SEEN) !== BUILD;
    } catch { return false; }
  });
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    listeners.add(setReady);
    if (pendingUpdate) setReady(true);
    if (!bootstrapped && !__SINGLE__ && 'serviceWorker' in navigator && location.protocol.startsWith('http')) {
      bootstrapped = true;
      // Le service worker s'active tout seul (skipWaiting) : « onNeedRefresh » n'arrive donc jamais.
      // Quand une nouvelle version prend la main alors qu'une ancienne tournait déjà, cette page
      // exécute encore l'ancien code : on propose de recharger.
      const hadController = !!navigator.serviceWorker.controller;
      navigator.serviceWorker.addEventListener('controllerchange', () => { if (hadController) notify(true); });
      // Ancienne page qui ouvre un écran dont le fichier n'existe plus après la mise à jour : on recharge une fois.
      window.addEventListener('vite:preloadError', (e) => {
        try {
          const last = Number(sessionStorage.getItem('finpilot.preloadReload') || 0);
          if (Date.now() - last < 30000) return;
          sessionStorage.setItem('finpilot.preloadReload', String(Date.now()));
        } catch { /* */ }
        e.preventDefault();
        location.reload();
      });
      import('virtual:pwa-register').then(({ registerSW }) => {
        pendingUpdate = registerSW({
          immediate: true,
          onNeedRefresh() { notify(true); },
          onRegisteredSW(_url, registration) {
            if (!registration) return;
            const check = () => { registration.update().catch(() => {}); };
            document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') check(); });
            window.setInterval(check, 15000);
          },
        });
      }).catch(() => {});
    }
    return () => { listeners.delete(setReady); };
  }, []);
  if (!ready) return null;
  return (
    // En haut de l'écran : en bas, ce bandeau cachait le bouton Enregistrer des formulaires.
    <div className="fixed inset-x-3 top-3 z-[80] mx-auto flex max-w-sm items-center gap-2 rounded-2xl bg-emerald-500 p-2.5 pl-3.5 text-slate-950 shadow-lg" style={{ marginTop: 'env(safe-area-inset-top)' }}>
      <p className="min-w-0 flex-1 text-sm font-semibold">Une mise à jour est prête.</p>
      <button type="button" disabled={busy} onClick={() => { setBusy(true); try { localStorage.setItem(SEEN, BUILD); } catch { /* */ } void pendingUpdate?.(true); window.setTimeout(() => location.reload(), 400); }} className="h-10 shrink-0 rounded-xl bg-slate-950 px-3 text-sm font-semibold text-white disabled:opacity-60">{busy ? '…' : 'Mettre à jour'}</button>
      <button type="button" onClick={() => setReady(false)} aria-label="Plus tard" className="h-10 shrink-0 rounded-xl px-2 text-sm font-semibold text-slate-900/70">Plus tard</button>
    </div>
  );
}
