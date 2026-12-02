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
    try { return localStorage.getItem(SEEN) !== BUILD; } catch { return false; }
  });
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    listeners.add(setReady);
    if (pendingUpdate) setReady(true);
    if (!bootstrapped && !__SINGLE__ && 'serviceWorker' in navigator && location.protocol.startsWith('http')) {
      bootstrapped = true;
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
    <div className="fixed inset-x-3 bottom-3 z-[80] mx-auto flex max-w-sm items-center gap-3 rounded-2xl bg-emerald-500 p-3 text-slate-950 shadow-2xl" style={{ marginBottom: 'env(safe-area-inset-bottom)' }}>
      <p className="min-w-0 flex-1 text-sm font-semibold">Une mise à jour est prête sur ce téléphone.</p>
      <button type="button" disabled={busy} onClick={() => { setBusy(true); try { localStorage.setItem(SEEN, BUILD); } catch { /* */ } void pendingUpdate?.(true); window.setTimeout(() => location.reload(), 400); }} className="h-10 shrink-0 rounded-xl bg-slate-950 px-3 text-sm font-semibold text-white disabled:opacity-60">{busy ? '…' : 'Mettre à jour'}</button>
    </div>
  );
}
