import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Check, ChevronRight, CreditCard, Lock, Phone, Sparkles, Star } from 'lucide-react';
import { PLANS, isFamilyPlan, planInfo, planRank, refreshPlan, usePlan } from '../plan';
import { getConfig } from '../sync/sync';
import { Button, Field, Input, Modal, PageHeader, Select, cx, useUI } from '../ui/ui';
import { fmt } from '../engine/money';
import { api } from '../sync/sync';
import { DirectPay, DirectWaiting, type DirectAccount } from '../ui/DirectPay';

type Price = { cycle: string; amount: number; currency: string };
type Plan = { code: string; name: string; description: string; trial_days: number; grace_days: number; prices: Price[]; limits: Record<string, number> };
type Method = { code: string; label: string; mode: string };
type Pay = { reference: string; status: string; amount: number; currency: string; kind: string; fund: string; label: string; created_at: string; test_mode?: boolean; receipt?: string | null; method?: string; direct?: DirectAccount | null };
type Sub = { plan: string; plan_name: string; status: string; cycle: string; expires_at: string | null; grace_until: string | null; price_amount: number; currency: string; cancel_at_period_end: boolean; source?: string; people?: number | null } | null;

const STATUS: Record<string, string> = { active: 'Actif', trialing: 'Essai', grace: 'Grâce', expired: 'Expiré', suspended: 'Suspendu', cancelled: 'Résilié', pending: 'En attente', succeeded: 'Confirmé', failed: 'Échoué', declared: 'Déclaré', refunded: 'Remboursé' };
const isDirect = (p: Pay) => !!p.method?.startsWith('direct-');
const when = (s?: string | null) => (s ? new Date(s).toLocaleDateString('fr-FR') : '-');

export function ExpiryBanner() {
  const [text, setText] = useState('');
  const [action, setAction] = useState('');
  useEffect(() => {
    api('/billing/me/').then((m) => {
      const s = m.subscription as Sub;
      if (!s) return;
      // Un paiement déjà en vérification : inutile de relancer la personne.
      if ((m.payments as Pay[]).some((p) => p.status === 'declared' && isDirect(p))) return;
      if (s.status === 'grace') { setText(`Ta formule ${s.plan_name} est terminée. Tu la gardes jusqu'au ${when(s.grace_until)}, le temps de payer.`); setAction('Payer'); }
      else if (s.status === 'expired') setText('Ton abonnement est expiré. Les fonctions de ta formule sont suspendues jusqu\'au renouvellement.');
      else if (s.expires_at) {
        const days = (new Date(s.expires_at).getTime() - Date.now()) / 86400000;
        if (s.status === 'trialing') { if (days >= 0 && days <= 2) { setText(`Ton essai gratuit de ${s.plan_name} se termine le ${when(s.expires_at)}.`); setAction('Payer et garder'); } }
        else if (days >= 0 && days < 7) { setAction(s.source === 'paid' ? 'Renouveler' : ''); setText(`Ton abonnement ${s.plan_name} se termine le ${when(s.expires_at)}.`); }
      }
    }).catch(() => {});
  }, []);
  if (!text) return null;
  return <a href={action ? '#/abonnement?payer=1' : '#/abonnement'} className="mb-4 flex items-center justify-between gap-3 rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-900 ring-1 ring-amber-200 dark:bg-amber-500/10 dark:text-amber-200 dark:ring-amber-500/30"><span>{text}</span>{action && <b className="shrink-0 rounded-lg bg-amber-200/70 px-3 py-1.5 text-xs dark:bg-amber-500/25">{action}</b>}</a>;
}

export function MobilePay({ amount, currency, label, groupRef, expected, allowPartial, onDone }: { amount: number; currency: string; label: string; groupRef: string; expected?: number; allowPartial?: boolean; onDone: () => void }) {
  const ui = useUI();
  const [countries, setCountries] = useState<{ code: string; name: string }[]>([]);
  const [country, setCountry] = useState('BJ');
  const [methods, setMethods] = useState<Method[]>([]);
  const [method, setMethod] = useState('sandbox');
  const [phone, setPhone] = useState('');
  const [pay, setPay] = useState<Pay | null>(null);
  useEffect(() => { api('/billing/catalog/?country=BJ').then((c) => setCountries(c.countries)).catch(() => {}); }, []);
  useEffect(() => { api(`/billing/catalog/?country=${country}`).then((c) => { setMethods(c.methods); setMethod(c.methods[0]?.code ?? ''); }).catch(() => setMethods([])); }, [country]);
  const start = async () => {
    try {
      const r = await api('/payments/', { method: 'POST', body: JSON.stringify({ kind: 'tontine', amount, currency, country, method, phone, label, group_ref: groupRef, expected: expected ?? amount, allow_partial: allowPartial !== false, return_to: returnTo() }) });
      if (r.instructions?.redirect_url) { window.location.href = r.instructions.redirect_url; return; }
      setPay(r.payment);
    } catch (e) { ui.toast((e as Error).message, 'err'); }
  };
  const simulate = async () => {
    if (!pay) return;
    try {
      const r = await api(`/payments/${pay.reference}/simulate/`, { method: 'POST', body: '{}' });
      setPay(r); ui.toast('Paiement confirmé'); onDone();
    } catch (e) { ui.toast((e as Error).message, 'err'); }
  };
  if (pay) return <div className="space-y-2 text-sm"><p>Référence <b className="font-mono">{pay.reference}</b> · {STATUS[pay.status] ?? pay.status}</p><p className="text-slate-500">{pay.test_mode ? 'Mode test : confirme ici, aucun argent n\'est débité.' : 'Valide la demande sur ton téléphone. Le statut se met à jour à la confirmation du prestataire.'}</p>{pay.test_mode && pay.status === 'pending' && <Button variant="primary" onClick={simulate}>Confirmer le paiement test</Button>}</div>;
  return (
    <div className="space-y-3">
      <Field label="Pays"><Select value={country} onChange={(e) => setCountry(e.target.value)} options={countries.map((c) => ({ value: c.code, label: c.name }))} /></Field>
      <Field label="Moyen"><Select value={method} onChange={(e) => setMethod(e.target.value)} options={methods.map((m) => ({ value: m.code, label: `${m.label}${m.mode === 'test' ? ' · test' : ''}` }))} /></Field>
      {method !== 'card' && <Field label="Numéro Mobile Money"><Input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+229…" /></Field>}
      <Button variant="primary" onClick={start} disabled={!method || (method !== 'card' && !phone)}>Payer {fmt(amount, currency)}{method === 'card' ? ' par carte' : ''}</Button>
    </div>
  );
}

const OP_COLOR: Record<string, string> = { mtn: '#ffcc00', moov: '#0055a5', celtiis: '#e30613', orange: '#ff7900', wave: '#1dc8f2', airtel: '#e40000', sandbox: '#94a3b8' };
const returnTo = () => `${location.origin}${location.pathname}`;
const F = (n: number) => n.toLocaleString('fr-FR').replace(/ | /g, ' ');

/** Écran « Ta formule » : les offres d'abord, le paiement Mobile Money dans une fiche. */
export default function Abonnement() {
  const ui = useUI();
  const nav = useNavigate();
  const plan = usePlan();
  const [params, setParams] = useSearchParams();
  const [online, setOnline] = useState<boolean | null>(null);
  const [country, setCountry] = useState('BJ');
  const [countries, setCountries] = useState<{ code: string; name: string; currency: string; dial: string }[]>([]);
  const [server, setServer] = useState<Plan[]>([]);
  const [methods, setMethods] = useState<Method[]>([]);
  // Valeur des jours déjà payés, déduite quand on change de formule.
  const [credit, setCredit] = useState(0);
  const [waiting, setWaiting] = useState(false);
  const [sub, setSub] = useState<Sub>(null);
  const [granted, setGranted] = useState<string | null>(null);
  const [pays, setPays] = useState<Pay[]>([]);
  const [phone, setPhone] = useState('');
  const [method, setMethod] = useState('');
  const [cycle, setCycle] = useState<'monthly' | 'yearly'>('yearly');
  const [promo, setPromo] = useState('');
  const [showPromo, setShowPromo] = useState(false);
  const [pick, setPick] = useState<string | null>(null);
  const [pending, setPending] = useState<Pay | null>(null);
  const [hint, setHint] = useState('');
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  // Formule Famille : nombre de personnes (5 comprises, puis 50 F par mois par personne). seats : on change celui de la formule en cours.
  const [people, setPeople] = useState(5);
  const [seats, setSeats] = useState(false);

  const load = async (c = country) => {
    const [cat, me] = await Promise.all([api(`/billing/catalog/?country=${c}`), api('/billing/me/')]);
    // Paiement direct d'abord : envoyer l'argent au numéro de FinPilot. Il remplace le même opérateur en automatique.
    const own: DirectAccount[] = cat.direct ?? [];
    const list: Method[] = [...own.map((d) => ({ code: `direct-${d.operator}`, label: d.label, mode: 'direct' })), ...cat.methods.filter((m: Method) => !own.some((d) => d.operator === m.code))];
    setCountries(cat.countries); setServer(cat.plans); setMethods(list); setCredit(me.credit ?? 0);
    setMethod((m) => (list.some((x) => x.code === m) ? m : list[0]?.code ?? ''));
    setSub(me.subscription); setGranted(me.access?.plan ?? null); setPays(me.payments.filter((p: Pay) => p.kind === 'subscription' || p.fund === 'platform'));
    if (me.profile?.phone) setPhone((v) => v || me.profile.phone);
    refreshPlan().catch(() => {});
  };
  useEffect(() => {
    getConfig().then((c) => {
      const ok = !!c?.access;
      setOnline(ok);
      if (ok) load().catch((e) => ui.toast((e as Error).message, 'err'));
      const back = params.get('paiement');
      if (ok && back) {
        // Retour de la page de paiement par carte.
        api(`/payments/${back}/`).then((p: Pay) => {
          if (p.status === 'succeeded') ui.toast('Paiement par carte confirmé. Ta formule est active.');
          else if (p.status === 'pending') ui.toast('Paiement en cours de confirmation. La formule s\'active dès que la banque confirme.', 'info');
          else ui.toast('Le paiement par carte n\'a pas abouti. Aucun montant n\'a été pris.', 'err');
          load().catch(() => {});
        }).catch(() => {}).finally(() => setParams({}, { replace: true }));
      }
    }).catch(() => setOnline(false));
  }, []); // eslint-disable-line

  const priceOf = (code: string) => {
    const sp = server.find((x) => x.code === code)?.prices.find((x) => x.cycle === cycle);
    if (sp) return { amount: sp.amount, currency: sp.currency };
    const lp = planInfo(code);
    return { amount: cycle === 'yearly' ? lp.year : lp.month, currency: 'XOF' };
  };
  const seatOf = (c: 'monthly' | 'yearly', base: { amount: number; currency: string }) =>
    base.currency === 'XOF' ? (c === 'yearly' ? 500 : 50) : Math.max(1, Math.round(base.amount * 50 / 1200));
  const famPrice = (c: 'monthly' | 'yearly', n: number, code = 'famille') => {
    const sp = server.find((x) => x.code === code)?.prices.find((x) => x.cycle === c);
    const base = sp ? { amount: sp.amount, currency: sp.currency } : { amount: c === 'yearly' ? planInfo(code).year : planInfo(code).month, currency: 'XOF' };
    return { amount: base.amount + Math.max(0, n - 5) * seatOf(c, base), currency: base.currency };
  };
  const nowPeople = sub?.people ?? 5;
  // Places ajoutées en cours de période : le reste de la période, en mois (au moins un).
  const monthsLeft = sub?.expires_at ? Math.max(1, Math.round((new Date(sub.expires_at).getTime() - Date.now()) / 86400000 / 30.4)) : 1;
  const seatCost = sub?.status === 'trialing' || (sub?.source && sub.source !== 'paid') ? 0 : (() => { const b = famPrice('monthly', 5); return Math.max(0, people - nowPeople) * seatOf('monthly', b) * monthsLeft; })();
  const money = (a: { amount: number; currency: string }) => (a.currency === 'EUR' ? fmt(a.amount, 'EUR') : `${F(a.amount)} F`);
  const own = sub && ['active', 'trialing', 'grace'].includes(sub.status) ? sub.plan : null;
  // La formule réellement ouverte (le serveur tient compte de la famille qui prête la sienne).
  const current = granted ?? own ?? plan.code;
  const fromFamily = !!granted && granted !== (own ?? 'decouverte');
  const picked = pick ? planInfo(pick) : null;
  const canTrial = (code: string) => (server.find((x) => x.code === code)?.trial_days ?? planInfo(code).trial) > 0 && current === 'decouverte' && !pays.length;
  const dial = countries.find((c) => c.code === country)?.dial ?? '+229';

  const open = async (code: string) => {
    // Le statut de connexion peut ne pas être encore lu quand on touche une formule.
    const connected = online ?? !!(await getConfig().catch(() => undefined))?.access;
    if (connected && online === null) { setOnline(true); load().catch(() => {}); }
    if (!connected) {
      const known = !!(await getConfig().catch(() => undefined))?.email;
      ui.toast(known ? 'Ta connexion au compte en ligne FinPilot a expiré (ce n\'est pas le coffre). Remets le mot de passe de ton compte une fois pour choisir une formule.' : 'Crée ton compte FINPILOT en ligne pour choisir une formule. Tes données restent chiffrées.', 'info'); nav('/parametres?tab=synchro'); return; }
    setPick(code); setPending(null); setWaiting(false); setDone(false); setHint(''); setSeats(false); setPeople(Math.max(5, sub?.people ?? 5));
  };
  // Payer sa propre formule : fin d'essai, grâce, ou renouvellement dans les 10 derniers jours.
  const daysLeft = sub?.expires_at ? (new Date(sub.expires_at).getTime() - Date.now()) / 86400000 : 0;
  const toCheck = pays.find((p) => isDirect(p) && p.status === 'declared');
  const toFinish = toCheck ? undefined : pays.find((p) => isDirect(p) && p.status === 'pending');
  const renewable = !!own && own !== 'decouverte' && own === current && !toCheck && (sub?.status !== 'active' || (!!sub?.expires_at && daysLeft <= 10));
  const resume = () => { if (!toFinish) return; setPick(current); setDone(false); setSeats(toFinish.kind === 'seats'); setWaiting(false); setPending(toFinish); };
  const wantsPay = params.get('payer');
  useEffect(() => {
    if (!wantsPay || !sub) return;
    const next = new URLSearchParams(params); next.delete('payer'); setParams(next, { replace: true });
    if (toFinish) resume();
    else if (!toCheck && sub.plan !== 'decouverte' && (renewable || sub.status === 'expired')) { setCycle(sub.cycle === 'monthly' ? 'monthly' : 'yearly'); open(sub.plan).catch(() => {}); }
  }, [wantsPay, sub]); // eslint-disable-line
  const openSeats = () => { setPick(own && isFamilyPlan(own) ? own : 'famille'); setWaiting(false); setPending(null); setDone(false); setHint(''); setSeats(true); setPeople(Math.min(30, nowPeople + 1)); };
  const wantSeats = params.get('places');
  useEffect(() => {
    if (!wantSeats || !sub) return;
    const next = new URLSearchParams(params); next.delete('places'); setParams(next, { replace: true });
    if (isFamilyPlan(sub.plan) && ['active', 'trialing', 'grace'].includes(sub.status)) openSeats();
  }, [wantSeats, sub]); // eslint-disable-line
  // Venu d'une fonction réservée (« Activer l'offre ») : on ouvre directement la bonne formule.
  const wantedPlan = params.get('formule');
  useEffect(() => {
    if (!wantedPlan || online === null || done) return;
    const next = new URLSearchParams(params); next.delete('formule'); setParams(next, { replace: true });
    if (PLANS.some((p) => p.code === wantedPlan) && planRank(wantedPlan) > planRank(current)) open(wantedPlan).catch(() => {});
  }, [wantedPlan, online]); // eslint-disable-line

  const choose = async () => {
    if (!pick) return;
    const trial = canTrial(pick);
    setBusy(true);
    try {
      const r = seats
        ? await api('/billing/seats/', { method: 'POST', body: JSON.stringify({ people, phone, method, return_to: returnTo() }) })
        : await api('/billing/subscribe/', { method: 'POST', body: JSON.stringify({ plan: pick, cycle, country, phone, method, promo, trial, return_to: returnTo(), ...(isFamilyPlan(pick) ? { people } : {}) }) });
      if (r.instructions?.redirect_url) { window.location.href = r.instructions.redirect_url; return; }
      if (r.payment) { setPending(r.payment); setHint(r.instructions?.hint || ''); }
      else { setDone(true); await load(); }
    } catch (e) { ui.toast((e as Error).message, 'err'); }
    finally { setBusy(false); }
  };
  const simulate = async () => {
    if (!pending) return;
    try { await api(`/payments/${pending.reference}/simulate/`, { method: 'POST', body: '{}' }); setPending(null); setDone(true); await load(); }
    catch (e) { ui.toast((e as Error).message, 'err'); }
  };
  const cancelDirect = async () => {
    if (pending) await api(`/payments/${pending.reference}/cancel/`, { method: 'POST', body: '{}' }).catch(() => {});
    close(); load().catch(() => {});
  };
  const close = () => { setPick(null); setPending(null); setWaiting(false); setDone(false); setSeats(false); };
  const fullPrice = picked ? (isFamilyPlan(picked.code) ? famPrice(cycle, people, picked.code) : priceOf(picked.code)) : { amount: 0, currency: 'XOF' };
  const less = picked && !seats && picked.code !== own && fullPrice.currency === (sub?.currency ?? 'XOF') ? credit : 0;
  // Même règle que le serveur : moins de 100 F à payer, rien n'est demandé.
  const covered = less > 0 && fullPrice.amount - less < (fullPrice.currency === 'EUR' ? 50 : 100);
  const due = { ...fullPrice, amount: covered ? 0 : fullPrice.amount - less };
  const opLabel = methods.find((m) => m.code === method)?.label ?? 'Mobile Money';

  return (
    <div className="mx-auto max-w-2xl">
      <PageHeader title="Ta formule" subtitle="La formule ouvre des fonctions. Tes données restent chiffrées sur ton téléphone." />

      <div className="soft flex items-center gap-3 rounded-3xl bg-white p-4 dark:bg-panel">
        <span className={cx('flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl', current === 'decouverte' ? 'bg-slate-100 text-slate-600 dark:bg-white/5 dark:text-slate-300' : 'bg-brand-50 text-brand-700 dark:bg-brand-500/15 dark:text-brand-300')}>{current === 'decouverte' ? <Star size={20} /> : <Check size={20} />}</span>
        <div className="min-w-0 flex-1">
          <div className="font-bold">{planInfo(current).name}</div>
          <div className="text-xs text-slate-500 dark:text-slate-400">
            {fromFamily ? 'Offerte par ta famille' : sub?.source === 'grant' && sub.status === 'active' && sub.plan !== 'decouverte' ? `Offerte jusqu'au ${when(sub.expires_at)}, sans rien payer` : sub && sub.status !== 'cancelled' && sub.plan !== 'decouverte'
              ? `${STATUS[sub.status] ?? sub.status}${sub.expires_at ? ` jusqu'au ${when(sub.expires_at)}` : ''}${sub.grace_until && sub.status === 'grace' ? `, grâce jusqu'au ${when(sub.grace_until)}` : ''}${sub.cancel_at_period_end ? ' · résiliation à l\'échéance' : ''}`
              : 'Gratuit, sans limite de durée'}
          </div>
        </div>
        {current !== 'decouverte' && <span className="rounded-full bg-brand-50 px-2.5 py-1 text-xs font-bold text-brand-700 dark:bg-brand-500/15 dark:text-brand-300">Active</span>}
      </div>
      {isFamilyPlan(own) && sub?.people && (
        <div className="soft mt-3 flex items-center justify-between gap-3 rounded-3xl bg-white p-4 dark:bg-panel">
          <div className="text-sm"><b>{sub.people} personnes</b> {own === 'groupes' ? 'par famille' : 'dans ta famille'}<div className="text-xs text-slate-500">5 comprises, puis 50 F par mois par personne</div></div>
          <Button size="sm" onClick={openSeats}>Changer</Button>
        </div>
      )}

      {toCheck && (
        <div className="mt-3 rounded-3xl bg-gold-50 p-4 text-sm text-gold-700 dark:bg-gold-400/10 dark:text-gold-300"><b>Paiement en vérification</b><div>{toCheck.label} · {fmt(toCheck.amount, toCheck.currency)}. Ta formule s'active dès que nous avons vu ton argent arriver.</div></div>
      )}
      {toFinish && (
        <div className="mt-3 flex items-center justify-between gap-3 rounded-3xl bg-gold-50 p-4 text-sm text-gold-700 dark:bg-gold-400/10 dark:text-gold-300"><div><b>Paiement à terminer</b><div>{toFinish.label} · {fmt(toFinish.amount, toFinish.currency)}. Argent envoyé ? Donne la référence du SMS.</div></div><Button size="sm" onClick={resume}>Terminer</Button></div>
      )}

      <div className="mt-4 grid grid-cols-2 gap-1 rounded-2xl bg-slate-200/60 p-1 dark:bg-white/5" role="tablist">
        <button role="tab" aria-selected={cycle === 'monthly'} onClick={() => setCycle('monthly')} className={cx('rounded-xl py-2 text-sm font-bold', cycle === 'monthly' ? 'bg-white shadow-sm dark:bg-panel' : 'text-slate-500 dark:text-slate-400')}>Mensuel</button>
        <button role="tab" aria-selected={cycle === 'yearly'} onClick={() => setCycle('yearly')} className={cx('flex items-center justify-center gap-1.5 rounded-xl py-2 text-sm font-bold', cycle === 'yearly' ? 'bg-white shadow-sm dark:bg-panel' : 'text-slate-500 dark:text-slate-400')}>Annuel <span className="rounded-full bg-gold-100 px-2 py-0.5 text-[11px] font-bold text-gold-700 dark:bg-gold-400/15 dark:text-gold-300">2 mois offerts</span></button>
      </div>

      <div className="mt-5 space-y-5">
        {PLANS.map((p, i) => {
          const price = isFamilyPlan(p.code) ? famPrice(cycle, p.code === own ? nowPeople : 5, p.code) : priceOf(p.code);
          const best = p.code === 'essentiel';
          return (
            <div key={p.code} className={cx('relative rounded-3xl bg-white p-5 dark:bg-panel', best ? 'ring-2 ring-brand-500' : 'soft')}>
              {best && <span className="absolute -top-3 left-5 rounded-full bg-brand-600 px-3 py-1 text-xs font-bold text-white dark:bg-brand-500 dark:text-slate-950">Le plus choisi</span>}
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="text-lg font-extrabold">{p.name}</div>
                  <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">{p.pitch}</div>
                  {p.trial > 0 && <div className="text-xs font-semibold text-brand-700 dark:text-brand-300">{p.trial} jours d'essai gratuit</div>}
                </div>
                <div className="text-right">
                  <div className="num text-2xl font-extrabold">{price.amount ? money(price) : '0 F'}</div>
                  <div className="text-xs text-slate-500 dark:text-slate-400">{price.amount ? (cycle === 'yearly' ? `par an · soit ${F(Math.round(price.amount / 12))} ${price.currency === 'EUR' ? 'c' : 'F'}/mois` : 'par mois') : 'pour toujours'}</div>
                </div>
              </div>
              {i > 0 && i < 3 && <div className="mt-3 text-xs font-bold text-slate-500 dark:text-slate-400">Tout {PLANS[i - 1].name}, plus :</div>}
              <ul className="mt-2 space-y-2">{p.items.map((t) => <li key={t} className="flex gap-2 text-sm"><Check size={16} className="mt-0.5 shrink-0 text-brand-600 dark:text-brand-400" />{t}</li>)}</ul>
              {p.code === current && renewable
                ? <button onClick={() => open(p.code)} className="mt-4 flex h-12 w-full items-center justify-center rounded-2xl bg-brand-600 text-sm font-bold text-white dark:bg-brand-500 dark:text-slate-950">{sub?.status === 'trialing' ? `Payer et garder ${p.name}` : `Renouveler ${p.name}`}</button>
                : p.code === current
                ? <div className="mt-4 flex h-12 items-center justify-center rounded-2xl bg-slate-100 text-sm font-bold text-slate-500 dark:bg-white/5 dark:text-slate-400">Ta formule actuelle</div>
                : planRank(p.code) < planRank(current)
                  ? <div className="mt-4 flex h-12 items-center justify-center gap-1.5 rounded-2xl bg-brand-50 text-sm font-bold text-brand-700 dark:bg-brand-500/10 dark:text-brand-300"><Check size={16} />Inclus dans ta formule {planInfo(current).name}</div>
                  : p.month > 0 && <button onClick={() => open(p.code)} className={cx('mt-4 flex h-12 w-full items-center justify-center rounded-2xl text-sm font-bold', best ? 'bg-brand-600 text-white shadow-lg shadow-brand-900/20 dark:bg-brand-500 dark:text-slate-950' : 'bg-brand-50 text-brand-800 ring-1 ring-brand-200 dark:bg-brand-500/15 dark:text-brand-200 dark:ring-brand-500/30')}>{canTrial(p.code) && online ? `Essayer ${p.trial} jours gratuitement` : current === 'decouverte' ? `Choisir ${p.name}` : `Passer à ${p.name}`}</button>}
            </div>
          );
        })}
      </div>

      {online === false && (
        <Link to="/parametres?tab=synchro" className="mt-5 flex items-center gap-3 rounded-3xl bg-gold-50 p-4 text-gold-700 dark:bg-gold-400/10 dark:text-gold-300">
          <Sparkles size={20} className="shrink-0" />
          <span className="min-w-0 flex-1 text-sm"><b>Pour payer, crée ton compte FINPILOT.</b> Il sert aussi à retrouver tes données sur un autre téléphone. Elles restent chiffrées.</span>
          <ChevronRight size={18} />
        </Link>
      )}

      <p className="mt-5 px-2 text-center text-xs text-slate-500 dark:text-slate-400">Paiement par MTN MoMo, Moov Money, Celtiis Cash ou carte bancaire (Visa, Mastercard, carte MTN). Aucun prélèvement automatique. Tu peux arrêter quand tu veux.</p>

      {online && (
        <details className="mt-4 rounded-2xl bg-white/60 px-4 py-3 text-sm dark:bg-white/5">
          <summary className="cursor-pointer font-semibold">Historique des paiements</summary>
          {pays.length ? <ul className="mt-2 divide-y divide-slate-100 dark:divide-white/5">{pays.map((p) => (
            <li key={p.reference} className="flex items-center justify-between gap-2 py-2">
              <span><span className="block font-medium">{p.label || 'Abonnement'} · {fmt(p.amount, p.currency)}</span><span className="text-xs text-slate-500">{when(p.created_at)} · {STATUS[p.status] ?? p.status}</span></span>
              {p.receipt && <button className="text-xs font-semibold text-brand-700 dark:text-brand-300" onClick={async () => { const r = await api(`/payments/${p.reference}/receipt/`); ui.toast(`Reçu ${r.number}`); }}>Reçu</button>}
            </li>))}</ul> : <p className="mt-2 text-slate-500 dark:text-slate-400">Aucun paiement pour l'instant.</p>}
        </details>
      )}
      {sub && sub.status !== 'cancelled' && sub.plan !== 'decouverte' && !sub.cancel_at_period_end && (
        <div className="mt-3 text-center"><Button variant="ghost" onClick={async () => { if (!(await ui.confirm({ title: 'Arrêter à l\'échéance ?', text: 'Ta formule reste active jusqu\'à la fin de la période déjà payée.' }))) return; await api('/billing/cancel/', { method: 'POST', body: '{}' }); ui.toast('Arrêt programmé à l\'échéance'); load(); }}>Arrêter à l'échéance</Button></div>
      )}

      <Modal open={!!picked} onClose={close} title={waiting || (pending && isDirect(pending)) ? 'Ton paiement' : seats ? 'Personnes dans ta famille' : picked ? `${picked.name} · ${cycle === 'yearly' ? 'annuel' : 'mensuel'}` : ''}>
        {picked && done ? (
          <div className="py-4 text-center">
            <span className="mx-auto flex h-20 w-20 items-center justify-center rounded-full bg-brand-50 text-brand-600 dark:bg-brand-500/15 dark:text-brand-300"><Check size={38} /></span>
            <h3 className="mt-5 text-xl font-extrabold">{seats ? `${people} personnes` : `Bienvenue dans ${picked.name} !`}</h3>
            <p className="mx-auto mt-2 max-w-xs text-sm text-slate-500 dark:text-slate-400">{seats ? 'Tu peux inviter les nouvelles personnes dans la page Famille.' : sub?.expires_at ? `Ta formule est active jusqu'au ${when(sub.expires_at)}.` : 'Ta formule est active.'}{seats ? '' : (pays[0]?.status === 'succeeded' ? ' Ton reçu est dans l\'historique.' : '')}</p>
            {isFamilyPlan(picked.code) && seats ? <Button variant="primary" className="mt-6 w-full" onClick={() => { close(); nav('/famille'); }}>Aller à la famille</Button> : isFamilyPlan(picked.code) ? <Button variant="primary" className="mt-6 w-full" onClick={() => { close(); nav('/famille'); }}>{picked.code === 'groupes' ? 'Aller aux familles' : 'Créer ma famille'}</Button> : <Button variant="primary" className="mt-6 w-full" onClick={close}>Super</Button>}
          </div>
        ) : waiting ? (
          <DirectWaiting onClose={close} />
        ) : picked && pending && isDirect(pending) ? (
          <DirectPay key={pending.reference} pay={pending} onCancel={cancelDirect} onSent={() => { setPending(null); setWaiting(true); load().catch(() => {}); }} />
        ) : picked && pending ? (
          <div className="py-4 text-center">
            <span className="mx-auto flex h-20 w-20 animate-pulse items-center justify-center rounded-full bg-gold-100 text-gold-700 dark:bg-gold-400/15 dark:text-gold-300"><Phone size={34} /></span>
            <h3 className="mt-5 text-xl font-extrabold">Valide sur ton téléphone</h3>
            <p className="mx-auto mt-2 max-w-xs text-sm text-slate-500 dark:text-slate-400">{opLabel} t'envoie une demande de <b className="num">{fmt(pending.amount, pending.currency)}</b>. {hint || 'Tape ton code secret pour confirmer.'}</p>
            {pending.test_mode !== false && <Button variant="primary" className="mt-6 w-full" onClick={simulate}>Confirmer le paiement test</Button>}
            <Button variant="ghost" className="mt-2 w-full" onClick={async () => { const me = await api('/billing/me/').catch(() => null); if (me?.payments?.some((p: Pay) => p.reference === pending.reference && p.status === 'succeeded')) { setPending(null); setDone(true); await load(); } else ui.toast('Pas encore confirmé. Valide la demande sur ton téléphone, puis réessaie.', 'info'); }}>J'ai validé</Button>
          </div>
        ) : picked && (
          <div>
            {isFamilyPlan(picked.code) && (
              <div className="mb-4 flex items-center justify-between gap-3 rounded-2xl bg-slate-50 p-3 dark:bg-white/5">
                <div className="text-sm"><b>Personnes</b><div className="text-xs text-slate-500">5 comprises, puis 50 F par mois chacune</div></div>
                <div className="flex items-center gap-2">
                  <button aria-label="Moins" className="h-9 w-9 rounded-xl bg-white text-lg font-bold ring-1 ring-slate-200 disabled:opacity-40 dark:bg-panel dark:ring-white/10" disabled={people <= 5} onClick={() => setPeople((n) => Math.max(5, n - 1))}>−</button>
                  <span className="num w-8 text-center text-lg font-extrabold">{people}</span>
                  <button aria-label="Plus" className="h-9 w-9 rounded-xl bg-white text-lg font-bold ring-1 ring-slate-200 disabled:opacity-40 dark:bg-panel dark:ring-white/10" disabled={people >= 30} onClick={() => setPeople((n) => Math.min(30, n + 1))}>+</button>
                </div>
              </div>
            )}
            {seats
              ? <div className="text-sm text-slate-500 dark:text-slate-400">{people > nowPeople ? <>À payer maintenant : <b className="num text-slate-800 dark:text-slate-100">{F(seatCost)} F</b>{monthsLeft > 1 ? ` (${monthsLeft} mois restants)` : ''}. Ensuite {money(famPrice(sub?.cycle === 'yearly' ? 'yearly' : 'monthly', people, picked.code))} {sub?.cycle === 'yearly' ? 'par an' : 'par mois'}.</> : people < nowPeople ? 'Moins de personnes : le prix baisse au prochain renouvellement.' : 'Choisis le nouveau nombre de personnes.'}</div>
              : <div className="text-sm text-slate-500 dark:text-slate-400">{canTrial(picked.code) ? `${picked.trial} jours gratuits, sans payer maintenant. Ensuite ` : ''}<b className="num text-slate-800 dark:text-slate-100">{money(isFamilyPlan(picked.code) ? famPrice(cycle, people, picked.code) : priceOf(picked.code))}</b> {cycle === 'yearly' ? 'par an' : 'par mois'}
                {less > 0 && <div className="mt-2 rounded-2xl bg-brand-50 p-3 text-brand-800 dark:bg-brand-500/10 dark:text-brand-200">{covered
                  ? <>Tes jours déjà payés sur {planInfo(own ?? '').name} valent <b>{money({ ...fullPrice, amount: less })}</b> : tu n'as rien à payer.{less > fullPrice.amount ? ` Le surplus prolonge ${picked.name}.` : ''}</>
                  : <>Jours déjà payés sur {planInfo(own ?? '').name} : <b>− {money({ ...fullPrice, amount: less })}</b>. Tu paies <b>{money(due)}</b> aujourd'hui.</>}</div>}</div>}
            {(seats ? people > nowPeople && seatCost > 0 : !canTrial(picked.code) && !covered) && <>
              <div className="mt-5 flex items-center justify-between gap-2"><span className="text-sm font-bold">Payer avec</span>
                {countries.length > 1 && <Select className="!h-9 !w-auto text-xs" value={country} onChange={(e) => { setCountry(e.target.value); load(e.target.value).catch(() => {}); }} options={countries.map((c) => ({ value: c.code, label: c.name }))} />}
              </div>
              <div className="mt-2 grid grid-cols-2 gap-2">{methods.map((m) => (
                <button key={m.code} onClick={() => setMethod(m.code)} className={cx('flex items-center gap-2.5 rounded-2xl p-3 text-left text-sm font-semibold ring-2', method === m.code ? 'bg-brand-50/50 ring-brand-500 dark:bg-brand-500/10' : 'ring-slate-900/5 dark:ring-white/10')}>
                  {m.code === 'card' ? <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-slate-800 text-white"><CreditCard size={16} /></span> : <span className="h-7 w-7 shrink-0 rounded-lg" style={{ background: OP_COLOR[m.code.replace('direct-', '')] ?? '#64748b' }} />}{m.label}{m.mode === 'test' ? <span className="text-[10px] font-normal text-slate-500">test</span> : null}
                </button>))}
                {!methods.length && <p className="col-span-2 text-sm text-slate-500">Aucun moyen de paiement ouvert pour ce pays pour l'instant.</p>}
              </div>
              {method === 'card'
                ? <p className="mt-4 rounded-2xl bg-slate-50 p-3 text-sm text-slate-600 dark:bg-white/5 dark:text-slate-300">Visa, Mastercard, carte MTN ou autre carte prépayée. Tu tapes ta carte sur la page sécurisée de notre partenaire de paiement : FINPILOT ne voit jamais son numéro.</p>
                : <Field label={method.startsWith('direct-') ? 'Le numéro avec lequel tu envoies' : `Numéro ${opLabel}`} hint={method.startsWith('direct-') ? 'Il nous aide à retrouver ton paiement.' : undefined} className="mt-4"><Input inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder={`${dial} 01 97 12 34 56`} /></Field>}
              {!seats && (showPromo ? <Field label="Code de réduction" className="mt-3"><Input value={promo} onChange={(e) => setPromo(e.target.value)} /></Field>
                : <button className="mt-3 text-sm font-semibold text-brand-700 dark:text-brand-300" onClick={() => setShowPromo(true)}>J'ai un code de réduction</button>)}
            </>}
            {seats ? (
              <Button variant="primary" className="mt-5 h-14 w-full text-base" disabled={busy || people === nowPeople || (people > nowPeople && seatCost > 0 && (!method || (method !== 'card' && !phone)))} icon={<Lock size={18} />} onClick={choose}>
                {people > nowPeople && seatCost > 0 ? `Payer ${F(seatCost)} F${method === 'card' ? ' par carte' : ''}` : 'Enregistrer'}
              </Button>
            ) : (
            <Button variant="primary" className="mt-5 h-14 w-full text-base" disabled={busy || (!canTrial(picked.code) && !covered && (!method || (method !== 'card' && !phone)))} icon={<Lock size={18} />} onClick={choose}>
              {canTrial(picked.code) ? 'Commencer l\'essai' : covered ? `Passer à ${picked.name} sans payer` : `Payer ${money(due)}${method === 'card' ? ' par carte' : ''}`}
            </Button>
            )}
            <p className="mt-3 text-center text-xs text-slate-500 dark:text-slate-400">{method === 'card' ? 'Paiement sécurisé par FedaPay. Ta banque peut te demander un code de confirmation.' : method.startsWith('direct-') ? 'Tu envoies toi-même l\'argent : rien n\'est prélevé.' : 'Aucun prélèvement sans ta validation sur ton téléphone.'}</p>
          </div>
        )}
      </Modal>
    </div>
  );
}
