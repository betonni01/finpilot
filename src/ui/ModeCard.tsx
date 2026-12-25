/** Haut de chaque mode de Pito : choix du mode, démarrer ou arrêter l'écoute, puis ce qui se passe en direct. */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { BookUser, Bike, Check, ChevronDown, Megaphone, Mic, MicOff, MoonStar, PartyPopper, Smartphone, Scissors, ShoppingBasket, Store } from 'lucide-react';
import { MODES, type ModeId } from '../engine/modes';
import { ASSISTANT_NAME, getVoicePrefs, micSupported, setVoicePrefs } from '../voice/speech';
import type { Attentive } from '../voice/useAttentive';
import type { SheetDoc } from '../engine/sheet';
import { BlackScreen } from './BlackScreen';
import { SheetButton } from './SheetExport';
import { Badge, Button, Card, Modal, Toggle, cx } from './ui';

export const MODE_ICON: Record<ModeId, ReactNode> = {
  commerce: <Store size={20} />, credit: <BookUser size={20} />, artisan: <Scissors size={20} />, trajet: <Bike size={20} />,
  marche: <ShoppingBasket size={20} />, reunion: <Megaphone size={20} />, evenement: <PartyPopper size={20} />, soir: <MoonStar size={20} />,
};
/** Présent seulement dans l'appli Android, qui sait écouter écran éteint. */
type AndroidBridge = { openSortie?: () => void };
export const android = () => (window as unknown as { FinPilotAndroid?: AndroidBridge }).FinPilotAndroid;

/** Gardé d'un mode à l'autre : « Pito, mode Trajet » ne rallume pas l'écran. */
let blackKept = false;

export function useDiscreet(): [boolean, (v: boolean) => void] {
  const [on, setOn] = useState(false);
  useEffect(() => {
    const read = () => { getVoicePrefs().then((p) => setOn(!!p.discreet)).catch(() => {}); };
    read(); window.addEventListener('finpilot-voice-prefs', read);
    return () => window.removeEventListener('finpilot-voice-prefs', read);
  }, []);
  return [on, (v) => { setOn(v); void setVoicePrefs({ discreet: v }); }];
}

export function ModeCard({ id, a, tips, note, startLabel = 'Démarrer', onStop, sheet, children }: {
  id: ModeId; a: Attentive; tips: ReactNode; note?: ReactNode; startLabel?: string; onStop?: () => void; /** la fiche affichée, à exporter */ sheet?: SheetDoc | null; /** en écoute */ children: ReactNode;
}) {
  const [pick, setPick] = useState(false);
  const [discreet, setDiscreet] = useDiscreet();
  const [black, setBlackState] = useState(blackKept);
  const setBlack = (v: boolean) => { blackKept = v; setBlackState(v); };
  // L'écoute s'arrête (« Pito, pause », 2 h sans un mot, micro refusé) : l'écran revient.
  const was = useRef(false);
  useEffect(() => { if (was.current && !a.on) setBlack(false); was.current = a.on; }, [a.on]);
  const mode = MODES.find((m) => m.id === id)!;
  return (
    <Card className="mb-4">
      <div className="flex items-center justify-between gap-2">
        <button onClick={() => setPick(true)} className="flex min-w-0 items-center gap-3 text-left" aria-label="Changer de mode">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-brand-50 text-brand-700 dark:bg-brand-500/15 dark:text-brand-300">{MODE_ICON[id]}</span>
          <span className="min-w-0"><span className="block text-xs font-medium text-slate-500">Mode de {ASSISTANT_NAME}</span><span className="flex items-center gap-1 text-sm font-bold">{mode.label}<ChevronDown size={16} className="text-slate-500" /></span></span>
        </button>
        {a.on && <Badge tone={a.live ? 'green' : 'amber'}><Mic size={13} />{a.live ? 'J\'écoute' : 'Un instant…'}</Badge>}
      </div>
      {!a.on ? (
        <div className="mt-4">
          {micSupported()
            ? <Button variant="primary" className="h-14 w-full text-base" icon={<Mic size={20} />} onClick={() => void a.start()}>{startLabel}</Button>
            : <p className="flex gap-2 text-sm text-slate-600 dark:text-slate-300"><MicOff size={18} className="shrink-0" />Ce navigateur ne permet pas l'écoute. Tu peux tout noter à la main.</p>}
          <ul className="mt-3 space-y-1 text-sm text-slate-600 dark:text-slate-300">{tips}</ul>
          <p className="mt-3 text-xs text-slate-500">Pito continue de noter quand tu changes de page. {android() ? 'Tu peux éteindre l\'écran.' : 'Garde FinPilot ouvert. Pour économiser la batterie, touche « Écran noir » une fois démarré.'} {note} FinPilot ne garde pas le son. Avec Internet, l'écoute passe par le service vocal du téléphone (Google ou Apple).</p>
        </div>
      ) : (
        <>
          <div className="mt-4 rounded-2xl bg-brand-50 p-4 dark:bg-brand-500/10" aria-live="polite">
            {children}
            {a.partial && <p className="mt-2 text-sm italic text-slate-500">{a.partial}</p>}
          </div>
          <Button className="mt-3 w-full" icon={<Smartphone size={16} />} onClick={() => setBlack(true)}>Écran noir (économise la batterie)</Button>
          <div className="mt-2 grid grid-cols-2 gap-2"><Button variant="primary" icon={<Check size={16} />} onClick={a.finish}>Terminer</Button><Button icon={<MicOff size={16} />} onClick={() => (onStop ? onStop() : a.stop())}>Pause</Button></div>
          <p className="mt-2 text-xs text-slate-500">Pour finir à la voix : « {ASSISTANT_NAME}, c'est tout bon ». Tu peux aussi changer de page, {ASSISTANT_NAME} continue.</p>
        </>
      )}
      {!a.on && sheet && <SheetButton doc={sheet} className="mt-3 w-full" />}
      <div className="mt-3 border-t border-slate-100 pt-3 dark:border-slate-800"><Toggle checked={discreet} onChange={setDiscreet} label="Discret : aucun montant à voix haute" /></div>
      {black && <BlackScreen label={a.live ? `${ASSISTANT_NAME} écoute` : 'Un instant…'} onClose={() => setBlack(false)} />}
      {pick && (
        <Modal open onClose={() => setPick(false)} title="Choisir un mode">
          <ul className="space-y-1">{MODES.map((m) => (
            <li key={m.id}><button onClick={() => { setPick(false); if (m.id !== id) a.goMode(m.id); }} className={cx('flex w-full items-center gap-3 rounded-2xl p-3 text-left', m.id === id ? 'bg-brand-50 dark:bg-brand-500/10' : 'hover:bg-slate-50 dark:hover:bg-white/5')}>
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-brand-50 text-brand-700 dark:bg-brand-500/15 dark:text-brand-300">{MODE_ICON[m.id]}</span>
              <span className="min-w-0"><span className="block text-sm font-bold">{m.label}</span><span className="block text-xs text-slate-500">{m.text}</span></span>
            </button></li>))}</ul>
        </Modal>
      )}
    </Card>
  );
}
export function Row({ k, v, bold }: { k: string; v: string; bold?: boolean }) {
  return <div className={cx('flex justify-between gap-3', bold && 'text-base font-extrabold')}><dt className={bold ? '' : 'text-slate-600 dark:text-slate-300'}>{k}</dt><dd className="num whitespace-nowrap">{v}</dd></div>;
}
/** Ce que Pito vient de noter, avec de quoi l'annuler. */
export function LastNote({ text, onCancel }: { text: string; onCancel: () => void }) {
  return <><p className="flex items-center gap-2 text-sm font-bold text-brand-700 dark:text-brand-300"><Check size={16} />Noté</p><p className="mt-1 text-sm">{text}</p><Button size="sm" className="mt-3" onClick={onCancel}>Annuler</Button></>;
}
