import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ChevronRight } from 'lucide-react';
import { useData } from '../state';
import { Modal, MoneyInput, cx } from './ui';
import { diffDays, fmtDate } from '../engine/date';
import { fmt } from '../engine/money';

/**
 * « Puis-je me le permettre ? » : compare un prix au disponible réel jusqu'au prochain revenu certain.
 * Réponse en trois niveaux, en mots simples, avec un lien vers l'analyse complète (Décisions).
 */
export function AffordSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { L, main } = useData();
  const nav = useNavigate();
  const [price, setPrice] = useState<number | null>(null);
  const a = L.available();
  const days = Math.max(1, diffDays(a.until, L.ref) + 1);
  const left = a.value - (price ?? 0);
  const perDayNow = a.value / days, perDayAfter = left / days;
  const M = (v: number) => fmt(v, main);
  const verdict = price == null || price <= 0 ? null
    : left < 0 ? { tone: 'bad' as const, title: 'Pas ce mois-ci', text: `Il te manquerait ${M(-left)}. Tu peux plutôt créer un objectif d'épargne pour cet achat.` }
    : perDayAfter >= perDayNow * 0.5 ? { tone: 'ok' as const, title: 'Oui, tranquillement', text: `Il te restera environ ${M(perDayAfter)} par jour jusqu'au ${fmtDate(a.until, 'day').replace(/\.$/, '')}.` }
    : { tone: 'warn' as const, title: 'Oui, mais ça devient serré', text: `Il ne te restera qu'environ ${M(Math.max(0, perDayAfter))} par jour jusqu'au ${fmtDate(a.until, 'day')}. Attendre ${a.next ? `ton revenu du ${fmtDate(a.next.date, 'day')}` : 'le mois prochain'} serait plus confortable.` };
  return (
    <Modal open={open} onClose={onClose} title="Puis-je me le permettre ?">
      <p className="text-sm text-slate-500 dark:text-slate-400">Tape le prix de ce que tu veux acheter. FINPILOT tient compte de tes échéances et de ta réserve.</p>
      <div className="mt-4 [&_input]:h-16 [&_input]:text-3xl [&_input]:font-extrabold"><MoneyInput value={price} onChange={setPrice} currency={main} autoFocus placeholder="Prix" /></div>
      {verdict && (
        <div className={cx('mt-4 rounded-3xl p-5', verdict.tone === 'ok' ? 'bg-brand-50 text-brand-800 dark:bg-brand-500/10 dark:text-brand-200' : verdict.tone === 'warn' ? 'bg-gold-50 text-gold-700 dark:bg-gold-500/10 dark:text-gold-200' : 'bg-rose-50 text-rose-700 dark:bg-rose-500/10 dark:text-rose-200')}>
          <div className="text-lg font-extrabold">{verdict.title}</div>
          <p className="mt-1 text-sm opacity-90">{verdict.text}</p>
        </div>
      )}
      <button onClick={() => { onClose(); nav('/decision'); }} className="mt-4 inline-flex items-center gap-1 text-sm font-semibold text-brand-700 dark:text-brand-300">Analyse détaillée (crédit, paiement en plusieurs fois) <ChevronRight size={16} /></button>
    </Modal>
  );
}
