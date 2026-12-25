import { createPortal } from 'react-dom';
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode, type InputHTMLAttributes, type SelectHTMLAttributes, type ButtonHTMLAttributes } from 'react';
import { X, AlertTriangle, CheckCircle2, Info, AlertOctagon, Eye, EyeOff } from 'lucide-react';
import { convertEntry, curShort, fmt, parseAmount, payCurrencies, toMajor, toMinor, CURRENCIES, type RateRow } from '../engine/money';

/** Devise principale et taux, pour qu'une case de montant accepte une saisie dans une autre devise. */
export const MoneyCtx = createContext<{ main: string; rates: RateRow[] }>({ main: 'XOF', rates: [] });

export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ');

// ---------------------------------------------------------------- Boutons
type BtnVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'soft';
export function Button({ variant = 'secondary', size = 'md', className, icon, children, ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: BtnVariant; size?: 'sm' | 'md'; icon?: ReactNode }) {
  const v: Record<BtnVariant, string> = {
    primary: 'bg-brand-600 text-white shadow-sm shadow-brand-900/10 hover:bg-brand-700 dark:bg-brand-500 dark:text-slate-950 dark:hover:bg-brand-400',
    secondary: 'bg-white text-slate-800 ring-1 ring-slate-900/10 hover:bg-slate-50 dark:bg-slate-900 dark:text-slate-100 dark:ring-slate-700 dark:hover:bg-slate-800',
    ghost: 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800',
    danger: 'bg-rose-600 text-white hover:bg-rose-500',
    soft: 'bg-brand-50 text-brand-700 hover:bg-brand-100 dark:bg-brand-500/10 dark:text-brand-400 dark:hover:bg-brand-500/20',
  };
  return (
    <button {...p} className={cx('inline-flex items-center justify-center gap-1.5 rounded-xl font-semibold transition active:scale-[.98] disabled:opacity-50 disabled:pointer-events-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500', size === 'sm' ? 'h-8 px-3 text-xs' : 'h-11 px-4 text-sm', v[variant], className)}>
      {icon}{children}
    </button>
  );
}

// ---------------------------------------------------------------- Cartes
export function Card({ className, children, title, action, subtitle, pad = true }: { className?: string; children?: ReactNode; title?: ReactNode; action?: ReactNode; subtitle?: ReactNode; pad?: boolean }) {
  return (
    <section className={cx('print-area soft min-w-0 rounded-3xl bg-white dark:bg-panel', className)}>
      {(title || action) && (
        <header className="flex flex-wrap items-start justify-between gap-3 px-4 pt-4 sm:px-5">
          <div className="min-w-0">
            {title && <h3 className="text-[15px] font-bold text-slate-900 dark:text-slate-100">{title}</h3>}
            {subtitle && <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">{subtitle}</p>}
          </div>
          {action && <div className="no-print flex flex-wrap items-center gap-1.5">{action}</div>}
        </header>
      )}
      <div className={pad ? 'p-4 sm:p-5' : ''}>{children}</div>
    </section>
  );
}

export function Stat({ label, value, hint, tone = 'default', icon, onClick }: { label: string; value: ReactNode; hint?: ReactNode; tone?: 'default' | 'good' | 'bad' | 'warn' | 'brand' | 'gold'; icon?: ReactNode; onClick?: () => void }) {
  const t = { default: '', good: 'text-emerald-600 dark:text-emerald-400', bad: 'text-rose-600 dark:text-rose-400', warn: 'text-amber-600 dark:text-amber-400', brand: 'text-brand-700 dark:text-brand-400', gold: 'text-gold-600 dark:text-gold-400' }[tone];
  return (
    <div onClick={onClick} className={cx('soft min-w-0 rounded-3xl bg-white p-4 dark:bg-panel', onClick && 'cursor-pointer transition active:scale-[.99]')}>
      <div className="flex items-center justify-between gap-2 text-xs font-medium text-slate-500 dark:text-slate-400"><span className="truncate">{label}</span>{icon && <span className={cx('flex h-7 w-7 shrink-0 items-center justify-center rounded-lg', tone === 'gold' ? 'bg-gold-50 text-gold-600 dark:bg-gold-500/10 dark:text-gold-400' : tone === 'bad' ? 'bg-rose-50 text-rose-600 dark:bg-rose-500/10 dark:text-rose-400' : tone === 'warn' ? 'bg-amber-50 text-amber-600 dark:bg-amber-500/10 dark:text-amber-400' : 'bg-brand-50 text-brand-600 dark:bg-brand-500/10 dark:text-brand-400')}>{icon}</span>}</div>
      <div className={cx('num mt-1.5 break-words text-lg font-extrabold leading-tight sm:text-2xl', t)}>{value}</div>
      {hint && <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">{hint}</div>}
    </div>
  );
}

export function Money({ v, cur, sign, className, colored }: { v: number; cur: string; sign?: boolean; className?: string; colored?: boolean }) {
  return <span className={cx('num whitespace-nowrap', colored && (v < 0 ? 'text-rose-600 dark:text-rose-400' : v > 0 ? 'text-emerald-600 dark:text-emerald-400' : ''), className)}>{fmt(v, cur, { sign })}</span>;
}

export function Badge({ children, tone = 'slate', className }: { children: ReactNode; tone?: 'slate' | 'green' | 'red' | 'amber' | 'blue' | 'violet' | 'gold'; className?: string }) {
  const t = {
    slate: 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300', green: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-400',
    red: 'bg-rose-50 text-rose-700 dark:bg-rose-500/10 dark:text-rose-400', amber: 'bg-amber-50 text-amber-700 dark:bg-amber-500/10 dark:text-amber-400',
    blue: 'bg-sky-50 text-sky-700 dark:bg-sky-500/10 dark:text-sky-400', violet: 'bg-violet-50 text-violet-700 dark:bg-violet-500/10 dark:text-violet-400',
    gold: 'bg-gold-50 text-gold-700 dark:bg-gold-500/10 dark:text-gold-300',
  }[tone];
  return <span className={cx('inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium', t, className)}>{children}</span>;
}

export function Progress({ value, tone }: { value: number; tone?: 'auto' | 'brand' | 'gold' }) {
  const pct = Math.max(0, Math.min(1, value));
  const color = tone === 'brand' ? 'bg-brand-500' : tone === 'gold' ? 'bg-gold-400' : value >= 1 ? 'bg-rose-500' : value >= 0.9 ? 'bg-orange-500' : value >= 0.75 ? 'bg-amber-400' : 'bg-brand-500';
  return <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800"><div className={cx('h-full rounded-full transition-all', color)} style={{ width: `${pct * 100}%` }} /></div>;
}

export function Empty({ icon, title, text, action }: { icon?: ReactNode; title: string; text?: string; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 px-6 py-10 text-center">
      {icon && <div className="text-slate-300 dark:text-slate-600">{icon}</div>}
      <p className="font-medium text-slate-700 dark:text-slate-200">{title}</p>
      {text && <p className="max-w-sm text-sm text-slate-500 dark:text-slate-400">{text}</p>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}

/** Vrai quand une page est affichée dans un onglet d'une autre (ex. « Mon argent ») : son grand titre est alors masqué. */
export const EmbeddedCtx = createContext(false);

export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: ReactNode; actions?: ReactNode }) {
  const embedded = useContext(EmbeddedCtx);
  if (embedded) return (subtitle || actions) ? <div className="mb-4 space-y-3">{subtitle && <p className="text-sm text-slate-500 dark:text-slate-400">{subtitle}</p>}{actions && <div className="no-print flex flex-wrap items-center gap-2">{actions}</div>}</div> : null;
  return (
    <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
      <div className="min-w-0">
        <h1 className="text-2xl font-extrabold tracking-tight sm:text-3xl">{title}</h1>
        {subtitle && <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">{subtitle}</p>}
      </div>
      {actions && <div className="no-print flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function Tabs<T extends string>({ value, onChange, items, className }: { value: T; onChange: (v: T) => void; items: { value: T; label: ReactNode }[]; className?: string }) {
  return (
    <div className={cx('no-scrollbar inline-flex max-w-full gap-1 overflow-x-auto rounded-2xl bg-slate-200/60 p-1 dark:bg-white/5', className)}>
      {items.map((i) => (
        <button key={i.value} onClick={() => onChange(i.value)} className={cx('whitespace-nowrap rounded-xl px-3.5 py-1.5 text-sm font-semibold transition', value === i.value ? 'bg-white text-slate-900 shadow-sm dark:bg-panel dark:text-white' : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200')}>{i.label}</button>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------- Formulaires
export function Field({ label, children, hint, className }: { label: ReactNode; children: ReactNode; hint?: ReactNode; className?: string }) {
  return (
    <label className={cx('block', className)}>
      <span className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-xs text-slate-500">{hint}</span>}
    </label>
  );
}
const inputCls = 'h-11 w-full rounded-xl border-0 bg-white px-3.5 text-base ring-1 ring-slate-900/10 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-brand-500 dark:bg-white/5 dark:ring-white/10';
export function Input(p: InputHTMLAttributes<HTMLInputElement>) { return <input {...p} className={cx(inputCls, p.className)} />; }
/** Mot de passe ou phrase : visible pendant la saisie, avec un bouton pour masquer. */
export function SecretInput({ className, shown = true, ...p }: InputHTMLAttributes<HTMLInputElement> & { shown?: boolean }) {
  const [show, setShow] = useState(shown);
  return (
    <div className="relative">
      <input {...p} type={show ? 'text' : 'password'} autoCapitalize="off" autoCorrect="off" spellCheck={false} className={cx(inputCls, 'pr-12', className)} />
      <button type="button" tabIndex={-1} onMouseDown={(e) => e.preventDefault()} onClick={() => setShow((v) => !v)} className="absolute inset-y-0 right-0 flex w-12 items-center justify-center text-slate-500 hover:text-slate-700 dark:hover:text-white" aria-pressed={show} aria-label={show ? 'Masquer' : 'Afficher'}>{show ? <EyeOff size={18} /> : <Eye size={18} />}</button>
    </div>
  );
}
export function Textarea(p: React.TextareaHTMLAttributes<HTMLTextAreaElement>) { return <textarea {...p} className={cx(inputCls, 'h-auto min-h-[72px] py-2', p.className)} />; }
export function Select({ options, className, ...p }: SelectHTMLAttributes<HTMLSelectElement> & { options: { value: string; label: string; group?: string }[] }) {
  const groups = [...new Set(options.map((o) => o.group).filter(Boolean))] as string[];
  return (
    <select {...p} className={cx(inputCls, 'pr-8', className)}>
      {groups.length ? (
        <>
          {options.filter((o) => !o.group).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          {groups.map((g) => <optgroup key={g} label={g}>{options.filter((o) => o.group === g).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</optgroup>)}
        </>
      ) : options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
    </select>
  );
}
export function Toggle({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label?: ReactNode }) {
  return (
    <button type="button" onClick={() => onChange(!checked)} className="inline-flex items-center gap-2 text-sm">
      <span className={cx('relative h-6 w-10 rounded-full transition', checked ? 'bg-brand-500' : 'bg-slate-300 dark:bg-slate-700')}>
        <span className={cx('absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition', checked ? 'left-[18px]' : 'left-0.5')} />
      </span>
      {label && <span className="text-slate-700 dark:text-slate-300">{label}</span>}
    </button>
  );
}

/** Saisie de montant : affiche des unités majeures, renvoie des unités mineures. */
/**
 * Case de montant. La devise à droite se choisit : un montant tapé dans une autre devise est converti
 * dans celle de la case (taux enregistrés, ou parité fixe euro / franc CFA), et l'équivalent s'affiche dessous.
 * fixedCurrency : la devise ne se change pas (ex. cagnotte, toujours en francs CFA).
 */
export function MoneyInput({ value, onChange, currency, placeholder, autoFocus, allowNegative, fixedCurrency }: { value: number | null; onChange: (minor: number | null) => void; currency: string; placeholder?: string; autoFocus?: boolean; allowNegative?: boolean; fixedCurrency?: boolean }) {
  const { main, rates } = useContext(MoneyCtx);
  const [inCur, setInCur] = useState(currency);
  const [txt, setTxt] = useState(value == null ? '' : String(toMajor(value, currency)).replace('.', ','));
  const last = useRef(value);
  useEffect(() => {
    if (value !== last.current) { setInCur(currency); setTxt(value == null ? '' : String(toMajor(value, currency)).replace('.', ',')); last.current = value; }
  }, [value, currency]);
  useEffect(() => { setInCur(currency); }, [currency]);
  const read = (t: string, c: string): number | null => {
    const n = parseAmount(t);
    if (t.trim() === '' || !Number.isFinite(n)) return null;
    const typed = toMinor(allowNegative ? n : Math.abs(n), c);
    if (c === currency) return typed;
    const v = convertEntry(typed, c, currency, main, rates);
    return Number.isFinite(v) ? v : null;
  };
  const push = (t: string, c: string) => { const v = read(t, c); last.current = v; onChange(v); };
  const foreign = inCur !== currency && txt.trim() !== '';
  const conv = foreign ? read(txt, inCur) : null;
  return (
    <div>
      <div className="relative">
        <input inputMode="decimal" autoFocus={autoFocus} placeholder={placeholder ?? '0'} className={cx(inputCls, 'num text-right', fixedCurrency ? 'pr-12' : 'pr-[4.5rem]')} value={txt}
          onChange={(e) => { setTxt(e.target.value); push(e.target.value, inCur); }} />
        {fixedCurrency
          ? <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-xs text-slate-500">{curShort(currency) === 'F' ? 'FCFA' : currency}</span>
          : <select aria-label="Devise du montant" value={inCur} onChange={(e) => { setInCur(e.target.value); push(txt, e.target.value); }}
              className="absolute inset-y-1 right-1 rounded-lg border-0 bg-slate-100 px-1.5 text-xs font-semibold text-slate-600 focus:outline-none focus:ring-2 focus:ring-brand-500 dark:bg-white/10 dark:text-slate-200">
              {payCurrencies(currency).map((o) => <option key={o.value} value={o.value}>{o.value === 'XOF' ? 'FCFA' : o.value}</option>)}
            </select>}
      </div>
      {foreign && <p className={cx('mt-1 text-right text-xs', conv == null ? 'text-rose-600' : 'text-slate-500')}>{conv == null ? `Taux ${inCur} inconnu : ajoute-le dans Paramètres > Devises.` : `= ${fmt(conv, currency)}`}</p>}
    </div>
  );
}
export const currencyOptions = Object.entries(CURRENCIES).map(([k, v]) => ({ value: k, label: `${k} · ${v.name}` }));

// ---------------------------------------------------------------- Modale
/** Vrai dans un écran gardé vivant mais pas affiché : ses fiches ne doivent pas s'ouvrir par-dessus un autre. */
export const ScreenHidden = createContext(false);
export function Modal({ open, onClose, title, children, footer, wide }: { open: boolean; onClose: () => void; title: ReactNode; children: ReactNode; footer?: ReactNode; wide?: boolean }) {
  const hidden = useContext(ScreenHidden);
  useEffect(() => {
    if (!open || hidden) return;
    const h = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [open, onClose, hidden]);
  if (!open || hidden) return null;
  // Rendue au niveau de la page : un écran animé (.anim-page) ne doit pas enfermer la fiche sous la barre du bas.
  return createPortal(
    <div className="anim-fade fixed inset-0 z-50 flex items-end justify-center bg-slate-950/40 backdrop-blur-[3px] sm:items-center sm:p-4" onMouseDown={(e) => e.target === e.currentTarget && onClose()} role="dialog" aria-modal="true">
      <div className={cx('anim-sheet flex max-h-[92dvh] w-full flex-col rounded-t-[1.75rem] bg-white shadow-2xl dark:bg-panel dark:ring-1 dark:ring-white/10 sm:rounded-3xl', wide ? 'sm:max-w-3xl' : 'sm:max-w-lg')}>
        <div className="relative flex items-center justify-between px-5 pb-2 pt-5">
          <span className="absolute left-1/2 top-2 h-1.5 w-10 -translate-x-1/2 rounded-full bg-slate-200 sm:hidden dark:bg-white/15" aria-hidden="true" />
          <h2 className="text-lg font-extrabold tracking-tight">{title}</h2>
          <button onClick={onClose} className="rounded-full bg-slate-100 p-2 text-slate-500 hover:bg-slate-200 dark:bg-white/10 dark:hover:bg-white/15" aria-label="Fermer"><X size={18} /></button>
        </div>
        <div className="scroll-thin min-h-0 flex-1 overflow-y-auto px-5 py-4" onFocus={(e) => {
          // Quand le clavier s'ouvre, garder le champ visible au-dessus de lui.
          const t = e.target as HTMLElement;
          if (t.matches('input, select, textarea')) window.setTimeout(() => t.scrollIntoView({ block: 'nearest' }), 300);
        }}>{children}</div>
        {footer && <div className="flex justify-end gap-2 px-5 pb-[max(1rem,env(safe-area-inset-bottom))] pt-3">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}

// ---------------------------------------------------------------- Notifications et confirmations
type ToastT = { id: number; text: string; tone: 'ok' | 'err' | 'info' };
type ConfirmT = { title: string; text?: string; danger?: boolean; confirmLabel?: string; typed?: string; resolve: (v: boolean) => void };
const UICtx = createContext<{ toast: (t: string, tone?: ToastT['tone']) => void; confirm: (o: Omit<ConfirmT, 'resolve'>) => Promise<boolean> } | null>(null);
export const useUI = () => useContext(UICtx)!;

export function UIProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastT[]>([]);
  const [c, setC] = useState<ConfirmT | null>(null);
  const [typed, setTyped] = useState('');
  const toast = useCallback((text: string, tone: ToastT['tone'] = 'ok') => {
    haptic(tone === 'err' ? 'err' : tone === 'ok' ? 'ok' : 'tap');
    const id = Date.now() + Math.random();
    setToasts((t) => [...t, { id, text, tone }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 3500);
  }, []);
  const confirm = useCallback((o: Omit<ConfirmT, 'resolve'>) => new Promise<boolean>((resolve) => { setTyped(''); setC({ ...o, resolve }); }), []);
  const close = (v: boolean) => { c?.resolve(v); setC(null); };
  return (
    <UICtx.Provider value={{ toast, confirm }}>
      {children}
      <div className="pointer-events-none fixed inset-x-0 bottom-28 z-[60] flex flex-col items-center gap-2 px-4 sm:bottom-6">
        {toasts.map((t) => (
          <div key={t.id} className={cx('anim-sheet pointer-events-auto flex items-center gap-2 rounded-full px-5 py-3 text-sm font-semibold shadow-xl', t.tone === 'err' ? 'bg-rose-600 text-white' : 'bg-slate-900 text-white dark:bg-white dark:text-slate-900')}>
            {t.tone === 'err' ? <AlertOctagon size={16} /> : t.tone === 'info' ? <Info size={16} /> : <CheckCircle2 size={16} />}{t.text}
          </div>
        ))}
      </div>
      <Modal open={!!c} onClose={() => close(false)} title={c?.title ?? ''} footer={<>
        <Button variant="ghost" onClick={() => close(false)}>Annuler</Button>
        <Button variant={c?.danger ? 'danger' : 'primary'} disabled={!!c?.typed && typed !== c.typed} onClick={() => close(true)}>{c?.confirmLabel ?? 'Confirmer'}</Button>
      </>}>
        <div className="flex gap-3">
          {c?.danger && <AlertTriangle className="mt-0.5 shrink-0 text-rose-500" size={20} />}
          <div className="space-y-3 text-sm text-slate-600 dark:text-slate-300">
            {c?.text && <p>{c.text}</p>}
            {c?.typed && <Field label={<>Tape <b>{c.typed}</b> pour confirmer</>}><Input value={typed} onChange={(e) => setTyped(e.target.value)} autoFocus /></Field>}
          </div>
        </div>
      </Modal>
    </UICtx.Provider>
  );
}

export function LevelBadge({ level }: { level: 'ok' | 'tendu' | 'risque' | null | undefined }) {
  if (!level) return <Badge tone="slate">Non finançable</Badge>;
  return level === 'ok' ? <Badge tone="green">🟢 Raisonnable</Badge> : level === 'tendu' ? <Badge tone="amber">🟠 Tendu</Badge> : <Badge tone="red">🔴 Risqué</Badge>;
}

export function Table({ head, children, className }: { head: ReactNode[]; children: ReactNode; className?: string }) {
  return (
    <div className={cx('scroll-thin overflow-x-auto', className)}>
      <table className="w-full text-sm">
        <thead><tr className="border-b border-slate-100 text-left text-xs text-slate-500 dark:border-slate-800">{head.map((h, i) => <th key={i} className="whitespace-nowrap px-3 py-2 font-medium first:pl-0 last:pr-0">{h}</th>)}</tr></thead>
        <tbody className="divide-y divide-slate-100 dark:divide-slate-800">{children}</tbody>
      </table>
    </div>
  );
}
export const td = 'px-3 py-2.5 first:pl-0 last:pr-0 align-middle';

export function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

/** Blocs gris qui « respirent » pendant un chargement, à la place d'un écran vide. */
export function Skeleton({ rows = 3 }: { rows?: number }) {
  return (
    <div className="space-y-4 py-2" aria-busy="true" aria-label="Chargement">
      <div className="skel h-8 w-1/2 rounded-xl" />
      <div className="skel h-4 w-3/4 rounded-lg" />
      <div className="grid grid-cols-2 gap-3"><div className="skel h-24 rounded-3xl" /><div className="skel h-24 rounded-3xl" /></div>
      {Array.from({ length: rows }, (_, i) => <div key={i} className="skel h-16 rounded-3xl" />)}
    </div>
  );
}

/** Petite vibration de confirmation (Android ; ignoré ailleurs). */
export function haptic(kind: 'tap' | 'ok' | 'err' = 'tap') {
  try { navigator.vibrate?.(kind === 'err' ? [30, 50, 30] : kind === 'ok' ? 18 : 8); } catch { /* non pris en charge */ }
}
