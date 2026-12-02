import { useEffect, useState } from 'react';
import { Badge, Button, Card, Empty, Field, Input, PageHeader, Select, Stat, Table, td, useUI } from '../ui/ui';
import { fmt } from '../engine/money';
import { api } from '../sync/sync';

type Price = { cycle: string; amount: number; currency: string };
type Plan = { code: string; name: string; description: string; trial_days: number; grace_days: number; prices: Price[]; limits: Record<string, number> };
type Method = { code: string; label: string; mode: string };
type Pay = { reference: string; status: string; amount: number; currency: string; kind: string; fund: string; label: string; created_at: string; test_mode?: boolean; receipt?: string | null };
type Sub = { plan: string; plan_name: string; status: string; cycle: string; expires_at: string | null; grace_until: string | null; price_amount: number; currency: string; cancel_at_period_end: boolean } | null;

const STATUS: Record<string, string> = { active: 'Actif', trialing: 'Essai', grace: 'Grâce', expired: 'Expiré', suspended: 'Suspendu', cancelled: 'Résilié', pending: 'En attente', succeeded: 'Confirmé', failed: 'Échoué', declared: 'Déclaré', refunded: 'Remboursé' };
const when = (s?: string | null) => (s ? new Date(s).toLocaleDateString('fr-FR') : '-');

export function ExpiryBanner() {
  const [text, setText] = useState('');
  useEffect(() => {
    api('/billing/me/').then((m) => {
      const s = m.subscription as Sub;
      if (!s) return;
      if (s.status === 'grace') setText(`Ton abonnement est en période de grâce jusqu'au ${when(s.grace_until)}. Renouvelle-le pour garder le paiement Mobile Money.`);
      else if (s.status === 'expired') setText('Ton abonnement est expiré. Les fonctions de ta formule sont suspendues jusqu\'au renouvellement.');
      else if (s.expires_at) {
        const days = (new Date(s.expires_at).getTime() - Date.now()) / 86400000;
        if (days >= 0 && days < 7) setText(`Ton abonnement ${s.plan_name} se termine le ${when(s.expires_at)}.`);
      }
    }).catch(() => {});
  }, []);
  if (!text) return null;
  return <a href="#/abonnement" className="mb-4 block rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-900 ring-1 ring-amber-200 dark:bg-amber-500/10 dark:text-amber-200 dark:ring-amber-500/30">{text}</a>;
}

export function MobilePay({ amount, currency, label, groupRef, expected, allowPartial, onDone }: { amount: number; currency: string; label: string; groupRef: string; expected?: number; allowPartial?: boolean; onDone: () => void }) {
  const ui = useUI();
  const [countries, setCountries] = useState<{ code: string; name: string }[]>([]);
  const [country, setCountry] = useState('CI');
  const [methods, setMethods] = useState<Method[]>([]);
  const [method, setMethod] = useState('sandbox');
  const [phone, setPhone] = useState('');
  const [pay, setPay] = useState<Pay | null>(null);
  useEffect(() => { api('/billing/catalog/?country=CI').then((c) => setCountries(c.countries)).catch(() => {}); }, []);
  useEffect(() => { api(`/billing/catalog/?country=${country}`).then((c) => { setMethods(c.methods); setMethod(c.methods[0]?.code ?? ''); }).catch(() => setMethods([])); }, [country]);
  const start = async () => {
    try {
      const r = await api('/payments/', { method: 'POST', body: JSON.stringify({ kind: 'tontine', amount, currency, country, method, phone, label, group_ref: groupRef, expected: expected ?? amount, allow_partial: allowPartial !== false }) });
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
      <Field label="Numéro Mobile Money"><Input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+225…" /></Field>
      <Button variant="primary" onClick={start} disabled={!method || !phone}>Payer {fmt(amount, currency)}</Button>
    </div>
  );
}

export default function Abonnement() {
  const ui = useUI();
  const [country, setCountry] = useState('CI');
  const [countries, setCountries] = useState<{ code: string; name: string; currency: string }[]>([]);
  const [plans, setPlans] = useState<Plan[]>([]);
  const [methods, setMethods] = useState<Method[]>([]);
  const [sub, setSub] = useState<Sub>(null);
  const [pays, setPays] = useState<Pay[]>([]);
  const [phone, setPhone] = useState('');
  const [method, setMethod] = useState('sandbox');
  const [cycle, setCycle] = useState<'monthly' | 'yearly'>('monthly');
  const [promo, setPromo] = useState('');
  const [pending, setPending] = useState<Pay | null>(null);
  const [hint, setHint] = useState('');
  const load = async (c = country) => {
    const [cat, me] = await Promise.all([api(`/billing/catalog/?country=${c}`), api('/billing/me/')]);
    setCountries(cat.countries); setPlans(cat.plans); setMethods(cat.methods); setMethod(cat.methods[0]?.code ?? '');
    setSub(me.subscription); setPays(me.payments.filter((p: Pay) => p.kind === 'subscription' || p.fund === 'platform'));
    if (me.profile?.phone) setPhone(me.profile.phone);
  };
  useEffect(() => { load().catch((e) => ui.toast((e as Error).message, 'err')); }, []); // eslint-disable-line
  const choose = async (code: string, trial = false) => {
    try {
      const r = await api('/billing/subscribe/', { method: 'POST', body: JSON.stringify({ plan: code, cycle, country, phone, method, promo, trial }) });
      if (r.payment) { setPending(r.payment); setHint(r.instructions?.hint || ''); ui.toast('Le paiement est en attente de confirmation.', 'info'); }
      else { ui.toast(r.trial ? 'Période d\'essai activée' : 'Formule mise à jour'); load(); }
    } catch (e) { ui.toast((e as Error).message, 'err'); }
  };
  const simulate = async () => {
    if (!pending) return;
    try { await api(`/payments/${pending.reference}/simulate/`, { method: 'POST', body: '{}' }); setPending(null); setHint(''); ui.toast('Abonnement activé'); load(); }
    catch (e) { ui.toast((e as Error).message, 'err'); }
  };
  return (
    <div className="space-y-5">
      <PageHeader title="Abonnement" subtitle="La formule ouvre des fonctions. Elle n'ouvre pas ton coffre." />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Formule" value={sub?.plan_name ?? '-'} hint={sub ? STATUS[sub.status] ?? sub.status : 'Sans compte serveur'} />
        <Stat label="Échéance" value={when(sub?.expires_at)} hint={sub?.grace_until ? `Grâce jusqu'au ${when(sub.grace_until)}` : sub?.cancel_at_period_end ? 'Résiliation en fin de période' : ''} />
        <Stat label="Montant" value={sub ? fmt(sub.price_amount, sub.currency) : '-'} hint={sub?.cycle === 'yearly' ? 'par an' : 'par mois'} />
        <Stat label="Paiements" value={String(pays.length)} hint="abonnement seulement" />
      </div>
      <Card title="Souscrire ou renouveler" subtitle="Le montant est fixé par le serveur. En mode test, tu confirmes toi-même : aucun prélèvement réel.">
        <div className="grid gap-3 sm:grid-cols-4">
          <Field label="Pays"><Select value={country} onChange={(e) => { setCountry(e.target.value); load(e.target.value); }} options={countries.map((c) => ({ value: c.code, label: `${c.name} · ${c.currency}` }))} /></Field>
          <Field label="Période"><Select value={cycle} onChange={(e) => setCycle(e.target.value as 'monthly')} options={[{ value: 'monthly', label: 'Mensuel' }, { value: 'yearly', label: 'Annuel' }]} /></Field>
          <Field label="Mobile Money"><Select value={method} onChange={(e) => setMethod(e.target.value)} options={methods.map((m) => ({ value: m.code, label: m.label }))} /></Field>
          <Field label="Numéro"><Input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="Numéro Mobile Money" /></Field>
        </div>
        <Field label="Code de réduction" className="mt-3 max-w-xs"><Input value={promo} onChange={(e) => setPromo(e.target.value)} /></Field>
        {pending && <div className="mt-3 flex flex-wrap items-center gap-2 text-sm"><Badge tone="amber">{pending.reference}</Badge><span>{fmt(pending.amount, pending.currency)} en attente</span>{hint && <span className="text-slate-500">{hint}</span>}{pending.test_mode !== false && <Button size="sm" variant="primary" onClick={simulate}>Confirmer le paiement test</Button>}</div>}
      </Card>
      <div className="grid gap-3 lg:grid-cols-2">
        {plans.map((p) => {
          const price = p.prices.find((x) => x.cycle === cycle);
          return (
            <Card key={p.code} title={p.name} subtitle={p.description} action={price ? <Badge tone="blue">{fmt(price.amount, price.currency)}</Badge> : undefined}>
              <p className="text-xs text-slate-500">{p.trial_days ? `${p.trial_days} jours d'essai · ` : ''}{p.grace_days} jours de grâce{p.limits.cotisations ? ` · ${p.limits.cotisations} cotisations` : ''}</p>
              <div className="mt-3 flex flex-wrap gap-2">
                <Button variant="primary" onClick={() => choose(p.code)}>{sub?.plan === p.code ? 'Renouveler' : 'Choisir'}</Button>
                {p.trial_days > 0 && <Button onClick={() => choose(p.code, true)}>Essayer</Button>}
              </div>
            </Card>
          );
        })}
        {!plans.length && <Card><Empty title="Connecte ton compte" text="Ouvre Paramètres, onglet Synchronisation, puis reviens ici." /></Card>}
      </div>
      <Card title="Historique" pad={false}>
        <div className="px-4 pb-3 sm:px-5">
          {pays.length ? <Table head={['Date', 'Référence', 'Montant', 'Statut', '']} className="mt-3">{pays.map((p) => <tr key={p.reference}><td className={td}>{when(p.created_at)}</td><td className={td + ' font-mono text-xs'}>{p.reference}</td><td className={td}>{fmt(p.amount, p.currency)}</td><td className={td}><Badge tone={p.status === 'succeeded' ? 'green' : p.status === 'failed' ? 'red' : 'amber'}>{STATUS[p.status] ?? p.status}</Badge></td><td className={td}>{p.receipt && <button className="text-xs text-slate-500" onClick={async () => { const r = await api(`/payments/${p.reference}/receipt/`); ui.toast(`Reçu ${r.number}`); }}>Reçu</button>}</td></tr>)}</Table> : <p className="py-4 text-sm text-slate-500">Aucun paiement d'abonnement.</p>}
        </div>
      </Card>
      {sub && sub.status !== 'cancelled' && <Button variant="ghost" onClick={async () => { if (!(await ui.confirm({ title: 'Résilier à l\'échéance ?', text: 'La formule reste active jusqu\'à la fin de la période déjà payée.' }))) return; await api('/billing/cancel/', { method: 'POST', body: '{}' }); ui.toast('Résiliation programmée'); load(); }}>Résilier à l'échéance</Button>}
    </div>
  );
}
