/** Haut de chaque mode de Pito : choix du mode, démarrer ou arrêter l'écoute, puis ce qui se passe en direct. */
import type { ReactNode } from 'react';
import { Mic, MicOff } from 'lucide-react';
import { MODES, type ModeId } from '../engine/modes';
import { ASSISTANT_NAME, micSupported } from '../voice/speech';
import type { Attentive } from '../voice/useAttentive';
import { Badge, Button, Card, Tabs, cx } from './ui';

export function ModeCard({ id, a, tips, note, startLabel = 'Démarrer', onStart, onStop, canStart = true, children }: {
  id: ModeId; a: Attentive; tips: ReactNode; note: ReactNode; startLabel?: string; onStart?: () => void; onStop?: () => void; canStart?: boolean; /** en écoute */ children: ReactNode;
}) {
  return (
    <Card className="mb-4">
      <div className="mb-1 flex min-h-6 items-center justify-between gap-2"><span className="text-xs font-medium text-slate-500">Mode de {ASSISTANT_NAME}</span>{a.on && <Badge tone={a.live ? 'green' : 'amber'}><Mic size={13} />{a.live ? 'J\'écoute' : 'Un instant…'}</Badge>}</div>
      <Tabs className="!grid w-full grid-cols-4" value={id} onChange={(v) => { if (v !== id) a.goMode(v); }} items={MODES.map((m) => ({ value: m.id, label: m.label }))} />
      {!a.on ? (
        <div className="mt-4">
          {micSupported()
            ? <Button variant="primary" className="h-14 w-full text-base" icon={<Mic size={20} />} disabled={!canStart} onClick={() => (onStart ? onStart() : void a.start())}>{startLabel}</Button>
            : <p className="flex gap-2 text-sm text-slate-600 dark:text-slate-300"><MicOff size={18} className="shrink-0" />Ce navigateur ne permet pas l'écoute. Tu peux tout noter à la main.</p>}
          <ul className="mt-3 space-y-1 text-sm text-slate-600 dark:text-slate-300">{tips}</ul>
          <p className="mt-3 text-xs text-slate-500">{note} FinPilot ne garde pas le son. Avec Internet, l'écoute passe par le service vocal du navigateur (Google ou Apple).</p>
        </div>
      ) : (
        <>
          <div className="mt-4 rounded-2xl bg-brand-50 p-4 dark:bg-brand-500/10" aria-live="polite">
            {children}
            {a.partial && <p className="mt-2 text-sm italic text-slate-500">{a.partial}</p>}
          </div>
          <Button className="mt-3 w-full" icon={<MicOff size={16} />} onClick={() => (onStop ? onStop() : a.stop())}>Arrêter l'écoute</Button>
        </>
      )}
    </Card>
  );
}
export function Row({ k, v, bold }: { k: string; v: string; bold?: boolean }) {
  return <div className={cx('flex justify-between gap-3', bold && 'text-base font-extrabold')}><dt className={bold ? '' : 'text-slate-600 dark:text-slate-300'}>{k}</dt><dd className="num whitespace-nowrap">{v}</dd></div>;
}
