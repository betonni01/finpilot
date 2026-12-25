/**
 * Écran noir pendant l'écoute : le web ne peut pas garder le micro ouvert écran éteint, alors l'écran reste allumé mais noir.
 * Sur un écran AMOLED, un point noir ne consomme presque rien. Les touches accidentelles (poche, tablier) ne font rien.
 */
import { useEffect, useRef, useState, type PointerEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

const KNOB = 56, EDGE = 4;

/** children : commandes propres à un mode, au milieu de l'écran (bouton d'alerte de la Sortie). */
export function BlackScreen({ label, onClose, children }: { label: string; onClose: () => void; children?: ReactNode }) {
  const rail = useRef<HTMLDivElement>(null);
  const from = useRef<number | null>(null);
  const hide = useRef<number>();
  const close = useRef(onClose); close.current = onClose;
  const [seen, setSeen] = useState(true); // le geste de sortie est montré au début, puis à chaque toucher
  const [x, setX] = useState(EDGE);
  const [pos, setPos] = useState({ left: 30, top: 30 });
  const show = () => { setSeen(true); clearTimeout(hide.current); hide.current = window.setTimeout(() => setSeen(false), 4000); };

  useEffect(() => {
    show();
    // Le mot change de place : rien ne marque l'écran.
    const t = window.setInterval(() => setPos({ left: 8 + Math.random() * 50, top: 8 + Math.random() * 55 }), 30000);
    const root = document.documentElement; const over = root.style.overflow;
    root.style.overflow = 'hidden';
    root.requestFullscreen?.({ navigationUI: 'hide' }).catch(() => {}); // absent sur iPhone : le noir suffit
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') close.current(); };
    window.addEventListener('keydown', esc);
    return () => { clearInterval(t); clearTimeout(hide.current); root.style.overflow = over; window.removeEventListener('keydown', esc); if (document.fullscreenElement) document.exitFullscreen().catch(() => {}); };
  }, []);

  const move = (e: PointerEvent) => {
    if (from.current === null || !rail.current) return;
    const max = rail.current.clientWidth - KNOB - EDGE;
    const to = Math.max(EDGE, Math.min(max, EDGE + e.clientX - from.current));
    if (to >= max - 4) { from.current = null; onClose(); } else setX(to);
  };
  const drop = () => { from.current = null; setX(EDGE); };
  return createPortal(
    <div role="dialog" aria-modal="true" aria-label="Écran noir" className="fixed inset-0 z-[100] touch-none select-none bg-black" onPointerDown={show} onContextMenu={(e) => e.preventDefault()}>
      <p className="absolute text-sm text-slate-700 transition-all" style={{ left: `${pos.left}%`, top: `${children ? 4 + pos.top / 4 : pos.top}%` }}>{label}</p>
      {children && <div className="absolute inset-x-6 top-1/2 flex -translate-y-1/2 flex-col items-center gap-4 text-center">{children}</div>}
      <div ref={rail} className="absolute inset-x-6 bottom-[15vh] flex h-16 items-center justify-center rounded-full bg-slate-900 pl-12 text-sm text-slate-400 transition-opacity" style={{ opacity: seen ? 1 : 0 }}>
        Glisse pour revenir
        <button type="button" aria-label="Revenir à FinPilot" className="absolute top-1 h-14 w-14 rounded-full bg-slate-700" style={{ left: x }}
          onPointerDown={(e) => { if (!seen) return; from.current = e.clientX; e.currentTarget.setPointerCapture(e.pointerId); }}
          onPointerMove={move} onPointerUp={drop} onPointerCancel={drop} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') onClose(); }} />
      </div>
    </div>, document.body);
}
