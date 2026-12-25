import { PitoBar } from '../voice/WakeInvite';
import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Bell, ChevronRight, Plus, ArrowDownLeft, Scale, Users, CalendarClock, CheckCircle2, UserRound } from 'lucide-react';
import { useData } from '../state';
import { cx } from '../ui/ui';
import { AffordSheet } from '../ui/Afford';
import { ExecuteForm } from '../ui/forms';
import { activeProfile } from '../db/profiles';
import { pendingOccurrences, type PendingOcc } from '../engine/recurrence';
import { addDays, diffDays, fmtDate, startOfMonth } from '../engine/date';
import { fmt } from '../engine/money';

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
    const from = a.next ? addDays(a.next.date, -30) : startOfMonth(ref);
    const span = Math.max(1, diffDays(a.until, from) + 1);
    const elapsed = Math.min(1, Math.max(0, (diffDays(ref, from) + 1) / span));
    const week = pendingOccurrences(L.activeRules(), s.occurrences, ref, addDays(ref, 7), 120, ref)
      .filter((p) => p.rule.kind !== 'income' && p.rule.kind !== 'loan_back');
    const focus = week.find((p) => p.status === 'en_retard') ?? week.find((p) => p.rule.cotisationId) ?? week[0];
    return { a, days, elapsed, week: week.filter((p) => p !== focus).slice(0, 3), focus };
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
  const f = d.focus;
  const fTontine = !!f?.rule.cotisationId;

  return (
    <div className="mx-auto max-w-5xl">
      <div className="hidden items-center justify-between lg:flex">
        <div className="flex items-center gap-3">
          <span className="flex h-11 w-11 items-center justify-center rounded-full text-base font-bold text-white" style={{ background: activeProfile().color }}>{name ? name[0].toUpperCase() : <UserRound size={20} />}</span>
          <div><div className="text-xs font-medium text-slate-500 dark:text-slate-400">{fmtDate(ref, 'long')}</div><div className="text-lg font-bold">{hello}{name ? ` ${name}` : ''}</div></div>
        </div>
        <Link to="/calendrier" className="soft relative flex h-11 w-11 items-center justify-center rounded-full bg-white text-slate-600 dark:bg-panel dark:text-slate-300" aria-label="Échéances"><Bell size={19} /></Link>
      </div>

      <div className="grid grid-cols-[minmax(0,1fr)] gap-8 lg:mt-8 lg:grid-cols-[1.15fr_1fr] lg:gap-10">
        <div className="min-w-0">
          <section className="glow -mx-2 rounded-[2rem] px-2 pb-2 pt-7 text-center lg:pt-10">
            <div className="text-sm font-semibold text-slate-500 dark:text-slate-400">Tu peux dépenser</div>
            <div className={cx('num mt-2 text-[clamp(2.6rem,12vw,4.5rem)] font-extrabold leading-none tracking-tighter', tone === 'bad' && 'text-rose-600 dark:text-rose-400')}>{(() => { const t = M(empty ? 0 : a.value); const m = t.match(/^(.*?\d)\s*([^\d]+)$/u); return m ? <>{m[1]}<span className="ml-2 align-baseline text-[0.38em] font-bold tracking-normal text-slate-500 dark:text-slate-400">{m[2].trim()}</span></> : t; })()}</div>
            {empty ? (
              <button onClick={() => nav('/argent?v=comptes')} className="mt-3 inline-flex items-center gap-1.5 rounded-full bg-gold-50 px-3 py-1 text-sm font-semibold text-gold-700 dark:bg-gold-500/15 dark:text-gold-300">Indique tes soldes pour commencer</button>
            ) : (

            <div className={cx('mt-3 inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-sm font-semibold', tone === 'ok' ? 'bg-brand-50 text-brand-700 dark:bg-brand-500/15 dark:text-brand-300' : tone === 'warn' ? 'bg-gold-50 text-gold-700 dark:bg-gold-500/15 dark:text-gold-300' : 'bg-rose-50 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300')}>
              <i className={cx('h-1.5 w-1.5 rounded-full', tone === 'ok' ? 'bg-brand-500' : tone === 'warn' ? 'bg-gold-400' : 'bg-rose-500')} />
              {tone === 'ok' ? 'Tout va bien' : tone === 'warn' ? 'Sous ta réserve de sécurité' : 'Attention, tu es dans le rouge'}
            </div>
            )}
            {!empty && <div className="mx-auto mt-7 max-w-xs text-left">
              <div className="flex items-baseline justify-between gap-2 text-sm">
                <span className="font-semibold">{a.value > 0 ? <>Environ <span className="num">{M(a.value / d.days)}</span> / jour</> : 'Rien à dépenser pour l\'instant'}</span>
                <span className="shrink-0 text-slate-500 dark:text-slate-400">{a.next ? `${a.next.label.length > 14 ? 'revenu' : a.next.label} dans ${d.days} j` : `jusqu'au ${fmtDate(a.until, 'day')}`}</span>
              </div>
              <div className="mt-2 h-2.5 overflow-hidden rounded-full bg-slate-200/70 dark:bg-white/10"><div className="h-full rounded-full bg-linear-to-r from-brand-500 to-brand-400 transition-all" style={{ width: `${Math.round(d.elapsed * 100)}%` }} /></div>
            </div>}
          </section>

          <div className="mt-5"><PitoBar /></div>
          <div className="mt-5 grid grid-cols-3 gap-2.5">
            <button onClick={() => add()} className="flex h-14 min-w-0 items-center justify-center gap-1.5 rounded-2xl bg-brand-600 text-sm font-bold text-white shadow-lg shadow-brand-900/20 transition active:scale-[.98] dark:bg-brand-500 dark:text-slate-950"><Plus size={18} />Dépense</button>
            <button onClick={() => add('income')} className="soft flex h-14 min-w-0 items-center justify-center gap-1.5 rounded-2xl bg-white text-sm font-bold transition active:scale-[.98] dark:bg-panel"><ArrowDownLeft size={18} />Revenu</button>
            <button onClick={() => setAfford(true)} className="soft flex h-14 min-w-0 items-center justify-center gap-1.5 rounded-2xl bg-white text-sm font-bold transition active:scale-[.98] dark:bg-panel"><Scale size={18} />Acheter ?</button>
          </div>
        </div>

        <div className="min-w-0 space-y-4 lg:pt-4">
          {f ? (
            <button onClick={() => (fTontine ? nav('/cotisations') : setExec(f))} className={cx('flex w-full items-center gap-3.5 rounded-3xl p-4 text-left ring-1', fTontine ? 'bg-gold-50 ring-gold-100 dark:bg-gold-500/10 dark:ring-gold-500/15' : f.status === 'en_retard' ? 'bg-rose-50 ring-rose-100 dark:bg-rose-500/10 dark:ring-rose-500/15' : 'bg-white ring-slate-900/5 dark:bg-panel dark:ring-white/5')}>
              <span className={cx('flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl', fTontine ? 'bg-gold-300 text-gold-700' : 'bg-slate-100 text-slate-600 dark:bg-white/10 dark:text-slate-300')}>{fTontine ? <Users size={20} /> : <CalendarClock size={20} />}</span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-bold">{f.rule.label} · {f.status === 'en_retard' ? 'en retard' : f.date === ref ? "aujourd'hui" : fmtDate(f.date, 'day')}</span>
                <span className="block text-sm text-slate-600 dark:text-slate-300"><b className="num">{fmt(f.remaining, L.accCur(f.rule.accountId))}</b>, déjà compté dans ce que tu peux dépenser.</span>
              </span>
              <ChevronRight size={18} className="shrink-0 text-slate-500" />
            </button>
          ) : (
            <div className="flex items-center gap-3.5 rounded-3xl bg-brand-50 p-4 text-brand-800 dark:bg-brand-500/10 dark:text-brand-200"><CheckCircle2 size={22} /><span className="text-sm font-semibold">Rien à payer dans les 7 prochains jours.</span></div>
          )}

          {d.week.length > 0 && (
            <section className="soft rounded-3xl bg-white p-2 dark:bg-panel">
              <header className="flex items-center justify-between px-3 pb-1 pt-3"><h3 className="font-bold">Cette semaine</h3><Link to="/calendrier" className="text-sm font-semibold text-brand-600 dark:text-brand-400">Tout voir</Link></header>
              {d.week.map((p) => (
                <button key={p.rule.id + p.date} onClick={() => setExec(p)} className="flex w-full items-center gap-3 rounded-2xl px-3 py-3 text-left hover:bg-slate-50 dark:hover:bg-white/5">
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-slate-100 text-slate-600 dark:bg-white/5 dark:text-slate-300"><CalendarClock size={18} /></span>
                  <span className="min-w-0 flex-1"><span className="block truncate text-sm font-semibold">{p.rule.label}</span><span className="block text-xs text-slate-500 dark:text-slate-400">{p.date === ref ? "Aujourd'hui" : fmtDate(p.date, 'day')}</span></span>
                  <span className="num whitespace-nowrap text-sm font-bold">−{fmt(p.remaining, L.accCur(p.rule.accountId))}</span>
                </button>
              ))}
            </section>
          )}
          <Link to="/tableau" className="flex items-center justify-center gap-1 py-2 text-sm font-semibold text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-white">Voir le tableau de bord complet <ChevronRight size={16} /></Link>
        </div>
      </div>
      <AffordSheet open={afford} onClose={() => setAfford(false)} />
      <ExecuteForm open={!!exec} onClose={() => setExec(null)} rule={exec?.rule} date={exec?.date} remaining={exec?.remaining} />
    </div>
  );
}
