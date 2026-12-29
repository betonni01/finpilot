import { PitoBar } from '../voice/WakeInvite';
import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Bell, ChevronRight, Plus, ArrowDownLeft, Scale, AlertTriangle, UserRound } from 'lucide-react';
import { useData } from '../state';
import { cx } from '../ui/ui';
import { AffordSheet } from '../ui/Afford';
import { ExecuteForm } from '../ui/forms';
import { activeProfile } from '../db/profiles';
import { pendingOccurrences, type PendingOcc } from '../engine/recurrence';
import { addDays, diffDays, fmtDate } from '../engine/date';
import { fmt } from '../engine/money';

const HERO_BTN = 'flex h-12 min-w-0 items-center justify-center gap-1.5 rounded-lg text-sm font-bold text-white ring-1 ring-inset ring-white/35 active:bg-white/10';
/** « 3 janv. » coupé en deux pour la colonne des dates. */
const dayParts = (iso: string): [string, string] => { const [y, m, d] = iso.split('-').map(Number); return [String(d), new Date(y, m - 1, d).toLocaleDateString('fr-FR', { month: 'short' })]; };

/** Accueil épuré : une seule réponse (« Tu peux dépenser »), trois actions, une échéance à surveiller, la semaine. */
export default function Home() {
  const { s, L, main } = useData();
  const nav = useNavigate();
  const [afford, setAfford] = useState(false);
  const [exec, setExec] = useState<PendingOcc | null>(null);
  const M = (v: number) => fmt(v, main);
  const ref = L.ref;
  const d = useMemo(() => {
    const a = L.available();
    const days = Math.max(1, diffDays(a.until, ref) + 1);
    const week = pendingOccurrences(L.activeRules(), s.occurrences, ref, addDays(ref, 7), 120, ref)
      .filter((p) => p.rule.kind !== 'income' && p.rule.kind !== 'loan_back');
    return { a, days, week: [...week].sort((x, y) => Number(y.status === 'en_retard') - Number(x.status === 'en_retard') || x.date.localeCompare(y.date)).slice(0, 4) };
  }, [L, s, ref]);
  const { a } = d;
  // Tout neuf : aucun solde ni opération. On n'affiche pas « dans le rouge » à cause de la seule réserve de sécurité.
  const empty = s.txs.length === 0 && s.accounts.every((x) => !x.initialBalance);
  const tone = empty ? 'new' : a.value < 0 ? 'bad' : a.value < s.settings.safetyThreshold ? 'warn' : 'ok';
  // « Mon profil » est le nom technique du premier profil : on ne l'affiche pas (« Bonjour Mon profil »).
  const prof = activeProfile().name;
  const name = (s.settings.userName || (prof !== 'Mon profil' && prof !== 'Nouveau' ? prof : '')).trim();
  const hello = new Date().getHours() < 18 ? 'Bonjour' : 'Bonsoir';
  const add = (kind?: 'income') => window.dispatchEvent(new CustomEvent('finpilot:add', { detail: kind ? { kind } : undefined }));

  return (
    <div className="mx-auto max-w-5xl">
      <div className="hidden items-center justify-between lg:flex">
        <div className="flex items-center gap-3">
          <span className="flex h-11 w-11 items-center justify-center rounded-full text-base font-bold text-white" style={{ background: activeProfile().color }}>{name ? name[0].toUpperCase() : <UserRound size={20} />}</span>
          <div><div className="text-xs font-medium text-slate-500 dark:text-slate-400">{fmtDate(ref, 'long')}</div><div className="text-lg font-bold">{hello}{name ? ` ${name}` : ''}</div></div>
        </div>
        <Link to="/calendrier" className="soft relative flex h-11 w-11 items-center justify-center rounded-full bg-white text-slate-600 dark:bg-panel dark:text-slate-300" aria-label="Échéances"><Bell size={19} /></Link>
      </div>

      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 lg:mt-6 lg:grid-cols-[1.15fr_1fr] lg:gap-6">
        <div className="min-w-0">
          <section className="-mx-4 bg-brand-700 px-5 pb-5 pt-5 text-white sm:-mx-6 lg:mx-0 lg:rounded-t-2xl lg:px-7 lg:pt-7">
            <div className="text-sm font-medium text-white/75">Tu peux dépenser</div>
            <div className="num mt-1 text-[clamp(2.5rem,12vw,3.75rem)] font-extrabold leading-none tracking-tighter">{(() => { const t = M(empty ? 0 : a.value); const m = t.match(/^(.*?\d)\s*([^\d]+)$/u); return m ? <>{m[1]}<span className="ml-2 align-baseline text-[0.38em] font-semibold tracking-normal text-white/70">{m[2].trim()}</span></> : t; })()}</div>
            {empty ? (
              <button onClick={() => nav('/argent?v=comptes')} className="mt-3 text-sm font-semibold text-gold-300 underline underline-offset-4">Indique tes soldes pour commencer</button>
            ) : (
              <>
                {tone !== 'ok' && <p className={cx('mt-3 flex items-center gap-2 text-sm font-semibold', tone === 'warn' ? 'text-gold-300' : 'text-rose-300')}><AlertTriangle size={16} />{tone === 'warn' ? 'Sous ta réserve de sécurité' : 'Attention, tu es dans le rouge'}</p>}
                <p className="mt-3 text-sm text-white/85">{a.value > 0 ? <><b className="num font-bold text-white">{M(a.value / d.days)}</b> par jour, </> : 'Rien à dépenser '}{a.next ? `jusqu'au ${fmtDate(a.next.date, 'day')} (${a.next.label.length > 18 ? 'prochain revenu' : a.next.label})` : `jusqu'au ${fmtDate(a.until, 'day')}`}</p>
              </>
            )}
            <div className="mt-5 grid grid-cols-3 gap-2">
              <button onClick={() => add()} className="flex h-12 min-w-0 items-center justify-center gap-1.5 rounded-lg bg-white text-sm font-bold text-brand-700 active:bg-white/85 dark:text-slate-950"><Plus size={17} />Dépense</button>
              <button onClick={() => add('income')} className={HERO_BTN}><ArrowDownLeft size={17} />Revenu</button>
              <button onClick={() => setAfford(true)} className={HERO_BTN}><Scale size={17} />Acheter ?</button>
            </div>
          </section>
          <div className="lisere -mx-4 sm:-mx-6 lg:mx-0" />
          <div className="mt-4"><PitoBar /></div>
        </div>

        <div className="min-w-0 space-y-4">
          <section className="soft rounded-2xl bg-white dark:bg-panel">
            <header className="flex items-center justify-between px-4 pb-2 pt-4"><h3 className="font-bold">À payer sous 7 jours</h3><Link to="/calendrier" className="text-sm font-semibold text-brand-600 dark:text-brand-400">Calendrier</Link></header>
            {d.week.length === 0 && <p className="px-4 pb-4 text-sm text-slate-600 dark:text-slate-300">Rien à payer dans les 7 prochains jours.</p>}
            <ul className="divide-y divide-slate-100 dark:divide-white/5">
              {d.week.map((p) => {
                const [day, month] = dayParts(p.date);
                const late = p.status === 'en_retard';
                return (
                  <li key={p.rule.id + p.date}>
                    <button onClick={() => (p.rule.cotisationId ? nav('/cotisations') : setExec(p))} className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-slate-50 dark:hover:bg-white/5">
                      <span className="w-9 shrink-0 text-center leading-none"><span className={cx('num block text-lg font-extrabold', late ? 'text-rose-600 dark:text-rose-400' : 'text-brand-700 dark:text-white')}>{day}</span><span className="mt-1 block text-[11px] text-slate-500 dark:text-slate-400">{month}</span></span>
                      <span className="min-w-0 flex-1"><span className="block truncate text-sm font-semibold">{p.rule.label}</span><span className={cx('block text-xs', late ? 'font-semibold text-rose-600 dark:text-rose-400' : 'text-slate-500 dark:text-slate-400')}>{late ? 'En retard' : p.date === ref ? "Aujourd'hui" : p.rule.cotisationId ? 'Tontine' : 'Prévu'}</span></span>
                      <span className="num whitespace-nowrap text-sm font-bold">{fmt(p.remaining, L.accCur(p.rule.accountId))}</span>
                      <ChevronRight size={16} className="shrink-0 text-slate-400" />
                    </button>
                  </li>
                );
              })}
            </ul>
            {d.week.length > 0 && <p className="border-t border-slate-100 px-4 py-2.5 text-xs text-slate-500 dark:border-white/5 dark:text-slate-400">Déjà retiré de ce que tu peux dépenser.</p>}
          </section>
          <Link to="/tableau" className="flex items-center justify-between rounded-2xl px-4 py-2 text-sm font-semibold text-brand-700 dark:text-brand-300">Voir le tableau détaillé <ChevronRight size={16} /></Link>
        </div>
      </div>
      <AffordSheet open={afford} onClose={() => setAfford(false)} />
      <ExecuteForm open={!!exec} onClose={() => setExec(null)} rule={exec?.rule} date={exec?.date} remaining={exec?.remaining} />
    </div>
  );
}
