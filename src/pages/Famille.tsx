import { useCallback, useEffect, useMemo, useState } from 'react';
import type { PotState } from '../sync/pot';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Home as HomeIcon, Link2, PauseCircle, PlayCircle, Plus, Trash2, UserPlus, Users } from 'lucide-react';
import { useData } from '../state';
import { activeProfile } from '../db/profiles';
import { Badge, Button, Card, Field, Input, Modal, MoneyInput, PageHeader, Progress, Select, Skeleton, Toggle, cx, useUI } from '../ui/ui';
import { Upsell } from '../ui/PlanGate';
import { refreshPlan } from '../plan';
import { ApiError, getConfig } from '../sync/sync';
import { convertEntry, curShort, fmt, payCurrencies, sum, toMajor, toMinor } from '../engine/money';
import { fmtDate, today } from '../engine/date';
import {
  addEntry, createFamily, deleteEntry, familyLink, getFamily, joinFamily, leaveFamily, listEntries, loadFamilyKey,
  parseFamilyLink, readNames, readSettings, saveFamilyKey, saveMyName, suspendFamily, switchFamily, who, saveLimits, saveSettings, syncFamilyCurrency, invite, uninvite, type FamilyEntry, type FamilySettings, type FamilyState, type LimitPeriod,
} from '../sync/family';
import { PERIOD_WORDS, beninDay, leftToday, limitFor, overLimit, periodFor, potOf, tampered } from '../engine/familyPot';
import { OPERATORS, PHONE_HELP, normPhone, prettyPhone } from '../engine/standing';
import { PayShareSheet, StandingPill } from '../ui/PayShare';
import { FamilyPot, useProof } from '../ui/FamilyPot';
import type { MomoOperator } from '../engine/types';
import type { RateRow } from '../engine/money';


/** Formule Famille : jusqu'à 5 comptes et un budget commun de la maison, chiffré de bout en bout. */
export default function Famille() {
  const ui = useUI();
  const nav = useNavigate();
  const { main, s: data } = useData();
  const [params] = useSearchParams();
  const fromLink = parseFamilyLink(`rejoindre=${params.get('rejoindre') ?? ''}&cle=${params.get('cle') ?? ''}`);
  const [online, setOnline] = useState<boolean | null>(null);
  const [st, setSt] = useState<FamilyState | null>(null);
  const [key, setKey] = useState<{ id: string; key: string } | null>(null);
  const [entries, setEntries] = useState<FamilyEntry[]>([]);
  const [name, setName] = useState('Ma famille');
  const [budget, setBudget] = useState<number | null>(null);
  const [email, setEmail] = useState('');
  const [lastInvite, setLastInvite] = useState('');
  const [paste, setPaste] = useState(fromLink ? `rejoindre=${fromLink.id}&cle=${fromLink.key}` : '');
  const [add, setAdd] = useState<null | 'depense' | 'apport'>(null);
  const [editBudget, setEditBudget] = useState(false);
  const [payShare, setPayShare] = useState(false);
  const [shareAmt, setShareAmt] = useState<number | null>(null);
  const [holder, setHolder] = useState('');
  const [op, setOp] = useState<MomoOperator>('mtn');
  const [phone, setPhone] = useState('');
  const [holderName, setHolderName] = useState('');
  const [lims, setLims] = useState<Record<string, number | null>>({});
  const [pers, setPers] = useState<Record<string, LimitPeriod>>({});
  const [editLimits, setEditLimits] = useState(false);
  // Devise de la famille : FCFA par défaut (Bénin), au choix.
  const [famCur, setFamCur] = useState('XOF');
  const [keepFigures, setKeepFigures] = useState(false);
  // Formule Groupes : créer une autre famille alors qu'on en a déjà une.
  const [creating, setCreating] = useState(false);

  const load = useCallback(async () => {
    const c = await getConfig();
    if (!c?.access) { setOnline(false); return; }
    setOnline(true);
    const s = await getFamily();
    const k = s.family ? await loadFamilyKey(s.family.id) : null;
    setSt(s);
    const good = k && s.family && k.id === s.family.id ? k : null;
    setKey(good);
    if (good) setEntries(await listEntries(good.key));
    // Famille créée avant que le serveur connaisse sa devise : le créateur la lui donne une fois.
    const sc = good && s.family ? readSettings(good.key, s.family.payload)?.currency : null;
    if (s.family?.owner && sc && s.family.currency !== sc) syncFamilyCurrency(sc).then(() => getFamily().then(setSt)).catch(() => {});
    // Chacun donne son prénom à la famille (chiffré), pour qu'on voie « Awa » et non un numéro.
    const prof = activeProfile().name;
    const mine = (data.settings.userName || (prof !== 'Mon profil' ? prof : '')).trim();
    if (good && s.family && mine) {
      readNames(good.key, s.family);
      if (who(s.family.me) !== mine) saveMyName(good.key, mine).then((f) => setSt((x) => (x ? { ...x, family: f } : x))).catch(() => {});
    }
  }, [data.settings.userName]); // eslint-disable-line
  useEffect(() => { load().catch((e) => ui.toast((e as Error).message, 'err')); }, [load]); // eslint-disable-line

  const fam = st?.family ?? null;
  useMemo(() => { if (fam && key) readNames(key.key, fam); }, [fam, key]);
  // Les plafonds (montant et période) viennent du serveur, qui les applique ; le reste des réglages est chiffré.
  const settings: FamilySettings | null = fam && key ? { ...(readSettings(key.key, fam.payload) ?? { budget: 0, currency: main }), limits: fam.limits ?? {}, limitPeriods: fam.limit_periods ?? {} } : null;
  const myPer = PERIOD_WORDS[periodFor(settings, fam?.me ?? '')];
  const cur = settings?.currency ?? main;
  const month = today().slice(0, 7);
  const pot = useMemo(() => potOf(entries, settings, (fam?.members ?? []).filter((m) => m.status === 'active').map((m) => m.email), fam?.owner_email ?? '', today()), [entries, settings, fam]);
  const day = beninDay();
  const myLeft = fam ? leftToday(entries, settings, fam.me, day) : null;
  const over = useMemo(() => overLimit(entries, settings), [entries, settings]);
  const now = useMemo(() => entries.filter((e) => e.kind !== 'confirm' && e.date.startsWith(month)), [entries, month]);
  // La cagnotte compte toute seule dans le budget de la maison : un paiement envoyé est une dépense, un versement un apport.
  const [potSt, setPotSt] = useState<PotState | null>(null);
  const proof = useProof();
  const potOn = !!potSt?.open && cur === 'XOF';
  const potSpent = potOn ? sum(potSt!.spends.filter((s) => s.status === 'sent' && s.test_mode === potSt!.test_mode && s.created_at.slice(0, 7) === month).map((s) => s.amount)) : 0;
  const potIn = potOn ? sum(potSt!.deposits.filter((d) => d.status === 'succeeded' && d.test_mode === potSt!.test_mode && d.created_at.slice(0, 7) === month).map((d) => d.amount)) : 0;
  const spent = sum(now.filter((e) => e.kind === 'depense').map((e) => e.amount)) + potSpent;
  const brought = sum(now.filter((e) => pot.counts(e)).map((e) => e.amount)) + potIn;
  const perMember = useMemo(() => {
    const m = new Map<string, { spent: number; brought: number }>();
    for (const e of now) { const x = m.get(e.author) ?? { spent: 0, brought: 0 }; if (e.kind === 'depense') x.spent += e.amount; else if (pot.counts(e)) x.brought += e.amount; m.set(e.author, x); }
    return [...m];
  }, [now, pot]);

  const doJoin = async (ref: { id: string; key: string }) => {
    try {
      if (st?.families?.some((f) => f.id === ref.id)) { await saveFamilyKey(ref); await switchFamily(ref.id); }
      else await joinFamily(ref.id, ref.key);
      await refreshPlan();
      ui.toast('Bienvenue dans la famille !');
      nav('/famille', { replace: true });
      await load();
    } catch (e) { ui.toast((e as Error).message, 'err'); }
  };

  if (online === null) return <Skeleton rows={2} />;
  if (!online) return <div><PageHeader title="Famille" /><Upsell feature="family" text="Jusqu'à 5 comptes dans la famille, chacun avec toutes les fonctions Pro, et un budget commun de la maison. Crée d'abord ton compte FINPILOT en ligne." /></div>;

  // Invitation reçue (par lien ou en attente sur ce compte)
  const pending = st?.invites ?? [];
  const mine = st?.families ?? [];
  const knownLink = !!fromLink && mine.some((f) => f.id === fromLink.id);
  if ((fromLink && !knownLink && pending.some((p) => p.id === fromLink.id)) || (!fam && (fromLink || pending.length))) {
    const inv = pending.find((p) => p.id === fromLink?.id) ?? pending[0];
    return (
      <div className="mx-auto max-w-lg">
        <PageHeader title="Famille" />
        <Card title={inv ? `${who(inv.owner_email)} t'invite dans « ${inv.name} »` : 'Rejoindre une famille'} subtitle="Tu profiteras de toutes les fonctions Pro et du budget commun de la maison. Ton argent personnel reste privé.">
          {fromLink && inv?.id === fromLink.id ? <Button variant="primary" className="w-full" onClick={() => doJoin(fromLink)}>Rejoindre la famille</Button> : (
            <div className="space-y-2">
              <Field label="Colle le lien d'invitation reçu"><Input value={paste} onChange={(e) => setPaste(e.target.value)} placeholder="https://…/#/famille?rejoindre=…" /></Field>
              <Button variant="primary" className="w-full" disabled={!parseFamilyLink(paste)} onClick={() => { const r = parseFamilyLink(paste); if (r) doJoin(r); }}>Rejoindre</Button>
            </div>
          )}
          {fromLink && !inv && <p className="mt-3 text-sm text-amber-600">Ce lien n'est pas pour ce compte. Demande au créateur de la famille d'inviter le numéro ou l'adresse avec lequel tu es connecté.</p>}
        </Card>
      </div>
    );
  }

  if (!fam || (creating && st?.can_create)) {
    if (!st?.can_create) return <div><PageHeader title="Famille" /><Upsell feature="family" /></div>;
    return (
      <div className="mx-auto max-w-lg">
        <PageHeader title={fam ? 'Nouvelle famille' : 'Famille'} subtitle={fam ? 'Une autre maison, un groupe ou une association, avec sa propre cagnotte.' : 'Jusqu\'à 5 personnes, chacune avec toutes les fonctions Pro.'} />
        {fam && <Button variant="ghost" className="mb-3" onClick={() => setCreating(false)}>Retour à {fam.name}</Button>}
        <Card title={fam ? 'Crée une autre famille' : 'Crée ta famille'} subtitle="Ensuite, invite jusqu'à 4 personnes avec leur numéro ou leur e-mail.">
          <div className="space-y-3">
            <Field label="Nom de la famille"><Input value={name} onChange={(e) => setName(e.target.value)} /></Field>
            <Field label="Devise de la famille" hint="Les budgets et les plafonds sont dans cette devise. La cagnotte marche en FCFA."><Select value={famCur} onChange={(e) => setFamCur(e.target.value)} options={payCurrencies('XOF')} /></Field>
            <Field label="Budget commun de la maison, par mois" hint="Courses, loyer, électricité, eau, école… Tu pourras le changer."><MoneyInput value={budget} onChange={setBudget} currency={famCur} fixedCurrency /></Field>
            <Button variant="primary" className="w-full" icon={<HomeIcon size={16} />} onClick={async () => { try { await createFamily(name.trim() || 'Ma famille', { budget: budget ?? 0, currency: famCur }); ui.toast('Famille créée'); setCreating(false); setName('Ma famille'); await load(); } catch (e) { ui.toast((e as Error).message, 'err'); } }}>Créer la famille</Button>
          </div>
        </Card>
      </div>
    );
  }

  // Plusieurs familles (formule Groupes, ou membre de plusieurs) : on passe de l'une à l'autre.
  // Créateur avec la formule Famille : « + Nouvelle » mène à la formule Groupes (3 familles).
  const upsellGroups = !st?.can_create && fam.owner && (st?.max_families ?? 1) <= 1;
  const switcher = (mine.length > 1 || st?.can_create || upsellGroups) ? (
    <div className="-mt-2 flex gap-2 overflow-x-auto pb-1">
      {mine.map((f) => (
        <button key={f.id} onClick={async () => { if (f.id === fam.id) return; try { await switchFamily(f.id); setEntries([]); setPotSt(null); await load(); } catch (e) { ui.toast((e as Error).message, 'err'); } }}
          className={cx('shrink-0 rounded-full px-3 py-1.5 text-sm font-semibold', f.id === fam.id ? 'bg-brand-600 text-white dark:bg-brand-500 dark:text-slate-950' : 'bg-white text-slate-700 ring-1 ring-slate-200 dark:bg-panel dark:text-slate-200 dark:ring-white/10')}>{f.name}</button>
      ))}
      {(st?.can_create || upsellGroups) && <button onClick={() => { if (upsellGroups) { nav('/abonnement?formule=groupes'); return; } setCreating(true); setBudget(null); }} className="flex shrink-0 items-center gap-1 rounded-full px-3 py-1.5 text-sm font-semibold text-brand-700 ring-1 ring-brand-200 dark:text-brand-300 dark:ring-brand-500/30"><Plus size={14} />Nouvelle</button>}
    </div>
  ) : null;

  if (!key) {
    return (
      <div className="mx-auto max-w-lg">
        <PageHeader title={fam.name} />
        {switcher}
        <Card title="Ouvre le budget commun sur ce téléphone" subtitle="Le budget commun est chiffré. Colle le lien d'invitation de la famille pour le lire ici.">
          <div className="space-y-2">
            <Input value={paste} onChange={(e) => setPaste(e.target.value)} placeholder="https://…/#/famille?rejoindre=…" />
            <Button variant="primary" className="w-full" disabled={!parseFamilyLink(paste)} onClick={() => { const r = parseFamilyLink(paste); if (r) doJoin(r); }}>Ouvrir</Button>
          </div>
        </Card>
      </div>
    );
  }

  const link = familyLink(key.id, key.key);
  const openSettings = () => { setBudget(settings?.budget ?? null); setShareAmt(settings?.share ?? null); setHolder(settings?.collect?.holder ?? fam.owner_email); setOp(settings?.collect?.operator ?? 'mtn'); setPhone(settings?.collect?.phone ? prettyPhone(settings.collect.phone).replace('+229 ', '') : ''); setHolderName(settings?.collect?.name ?? ''); setLims(Object.fromEntries(fam.members.map((m) => [m.email, limitFor(settings, m.email) || null]))); setPers(Object.fromEntries(fam.members.map((m) => [m.email, periodFor(settings, m.email)]))); setFamCur(cur); setKeepFigures(false); setEditBudget(true);
  };
  const left = (settings?.budget ?? 0) - spent;
  // Passer la famille en FCFA d'un geste : budget, part et plafonds convertis au taux, arrondis proprement.
  const toFcfa = async () => {
    if (!settings) return;
    const c = (v: number | undefined) => (v ? convertClean(v, cur, 'XOF', main, data.rates) : 0);
    const limits = Object.fromEntries(fam.members.map((m) => [m.email, c(limitFor(settings, m.email))]));
    try {
      await saveSettings(key.key, { ...settings, budget: c(settings.budget), share: c(settings.share), currency: 'XOF' }, undefined, limits, Object.fromEntries(fam.members.map((m) => [m.email, periodFor(settings, m.email)])));
      ui.toast('La famille est en FCFA.');
      load();
    } catch (e) { ui.toast((e as Error).message, 'err'); }
  };
  const isParent = fam.owner || (fam.managers ?? []).includes(fam.me);
  const setFam = (f: typeof fam) => setSt((x) => (x ? { ...x, family: f } : x));
  const pause = async () => {
    if (!(await ui.confirm({ title: 'Suspendre la famille ?', text: 'Plus aucun paiement, versement ni dépense jusqu’à ce qu’un parent relance. Tous les membres sont prévenus.', confirmLabel: 'Suspendre', danger: true }))) return;
    try { setFam(await suspendFamily(true)); ui.toast('Famille en pause.'); } catch (e) { ui.toast((e as Error).message, 'err'); }
  };
  const resume = async () => {
    try { const f = await proof.withProof((p) => suspendFamily(false, p)); if (f) { setFam(f); ui.toast('La famille reprend.'); } } catch (e) { ui.toast((e as Error).message, 'err'); }
  };
  return (
    <div className="space-y-5">
      <PageHeader title={fam.name} />
      {switcher}
      {!fam.active && <div className="rounded-2xl bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:bg-amber-500/10 dark:text-amber-200">La formule Famille de {who(fam.owner_email)} n'est plus active. Le budget commun est en lecture seule.</div>}

      {fam.suspended && (
        <div className="space-y-2 rounded-2xl bg-rose-50 px-4 py-3 text-sm text-rose-800 dark:bg-rose-500/10 dark:text-rose-200">
          <div className="flex items-start gap-2 font-semibold"><PauseCircle size={18} className="mt-0.5 shrink-0" />Famille en pause depuis le {new Date(fam.suspended.at).toLocaleString('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })} ({who(fam.suspended.by)}). Aucun paiement ni dépense.</div>
          {isParent && <Button size="sm" variant="primary" icon={<PlayCircle size={16} />} onClick={resume}>Relancer la famille</Button>}
        </div>
      )}

      <FamilyPot fam={fam} onSettings={fam.owner ? () => openSettings() : undefined} onFcfa={fam.owner && cur !== 'XOF' ? toFcfa : undefined} onState={setPotSt} />

      {fam.owner && cur !== 'XOF' && (
        <div className="flex items-center justify-between gap-3 rounded-2xl bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:bg-amber-500/10 dark:text-amber-200">
          <span>Les montants de la famille sont en {curShort(cur)}.</span>
          <Button size="sm" variant="primary" onClick={toFcfa}>Passer en FCFA</Button>
        </div>
      )}
      <div className="relative overflow-hidden rounded-[1.75rem] bg-linear-to-br from-brand-700 via-brand-600 to-brand-500 p-5 text-white shadow-xl shadow-brand-900/20 dark:from-brand-900 dark:via-brand-800 dark:to-brand-700">
        <div className="text-sm font-semibold text-white/80">{settings?.budget ? 'Budget de la maison : reste ce mois' : 'Budget de la maison : dépensé ce mois'}</div>
        <div className="num mt-1 text-4xl font-extrabold">{fmt(settings?.budget ? left : spent, cur)}</div>
        {settings?.budget ? <><div className="mt-3"><Progress value={spent / settings.budget} /></div>
        <div className="mt-2 flex flex-wrap justify-between gap-2 text-xs text-white/85"><span>Dépensé {fmt(spent, cur)} sur {fmt(settings.budget, cur)}</span><span>Apports {fmt(brought, cur)}</span></div></>
          : <div className="mt-2 text-xs text-white/85">Apports {fmt(brought, cur)}{fam.owner ? ' · fixe un budget commun avec le bouton « Réglages »' : ''}</div>}
        {myLeft != null && <div className={cx('mt-3 rounded-xl px-3 py-2 text-xs font-semibold', myLeft > 0 ? 'bg-white/15' : 'bg-rose-500/30')}>{myLeft > 0 ? `Reste ${myPer.of} : ${fmt(myLeft, cur)}` : `Plafond atteint. De nouveau possible ${myPer.again}.`}</div>}
        {/* Avec la cagnotte, tout passe par elle (un retrait en liquide = « Transférer ») : rien à noter à la main. */}
        {!potOn && <div className="mt-3 grid grid-cols-2 gap-2">
          <button disabled={!fam.active || !!fam.suspended || myLeft === 0} onClick={() => setAdd('depense')} className="flex h-11 items-center justify-center gap-1.5 rounded-2xl bg-white text-sm font-bold text-brand-700 disabled:opacity-50"><Plus size={16} />Noter une dépense</button>
          <button disabled={!fam.active || !!fam.suspended} onClick={() => setAdd('apport')} className="flex h-11 items-center justify-center gap-1.5 rounded-2xl bg-white/20 text-sm font-bold disabled:opacity-50"><Plus size={16} />Noter un apport</button>
        </div>}
      </div>

      {(() => {
        const me = fam.me;
        const mine = pot.standings.get(me);
        const iHold = !!settings?.collect && (settings.collect.holder === me || (fam.owner && !fam.members.some((m) => m.email === settings.collect!.holder)));
        const toConfirm = iHold ? pot.pending : [];
        // Caisse tenue par un membre (envois Mobile Money directs) : montrée seulement si elle est réglée ou utilisée.
        if (!settings?.collect && !settings?.share && !pot.pending.length && !pot.balance) return null;
        return (
          <div className="soft space-y-3 rounded-3xl bg-white p-5 dark:bg-panel">
            <div className="flex items-start justify-between gap-3">
              <div><div className="text-xs font-semibold text-slate-500">Caisse tenue par un membre</div><div className="num text-3xl font-extrabold">{fmt(pot.balance, cur)}</div></div>
              {mine && <StandingPill s={mine} currency={cur} />}
            </div>
            {settings?.collect
              ? <p className="flex items-start gap-2 text-xs text-slate-500"><span className="mt-0.5 h-3 w-3 shrink-0 rounded-full" style={{ background: OPERATORS[settings.collect.operator].color }} /><span>Caisse tenue par <b className="text-slate-700 dark:text-slate-200">{settings.collect.name}</b> · {OPERATORS[settings.collect.operator].label} · <span className="num whitespace-nowrap">{prettyPhone(settings.collect.phone)}</span>{settings.share ? ` · part de chacun : ${fmt(settings.share, cur)} par mois` : ''}</span></p>
              : <p className="text-xs text-slate-500">{fam.owner ? 'Qui tient la caisse : à choisir dans « Réglages ».' : 'Personne ne tient encore la caisse.'}</p>}
            {settings?.collect && mine?.next && settings.collect.holder !== me && !pot.pending.some((e) => e.author === me && e.period === mine.next!.period) && (
              <Button variant="primary" className="h-12 w-full" disabled={!fam.active} onClick={() => setPayShare(true)}>Payer ma part · {fmt(mine.next.amount, cur)}</Button>
            )}
            {pot.pending.some((e) => e.author === me) && <p className="text-sm text-slate-500">Ton envoi attend la confirmation de {settings?.collect?.name ?? 'celui qui tient la caisse'}.</p>}
            {pot.standings.size > 0 && (
              <ul className="space-y-1.5 border-t border-slate-100 pt-3 text-sm dark:border-white/5">
                {[...pot.standings].map(([m, s]) => <li key={m} className="flex items-center justify-between gap-2"><span className="truncate font-medium">{who(m)}</span><StandingPill s={s} currency={cur} className="px-2 py-0.5 text-[10px]" /></li>)}
              </ul>
            )}
            {toConfirm.length > 0 && (
              <div className="rounded-2xl bg-amber-50 p-3 ring-1 ring-amber-200 dark:bg-amber-500/10 dark:ring-amber-500/30">
                <div className="mb-1 text-sm font-bold text-amber-900 dark:text-amber-200">Versements à confirmer ({toConfirm.length})</div>
                <p className="mb-2 text-xs text-amber-900/80 dark:text-amber-200/80">Vérifie ton Mobile Money avant de confirmer.</p>
                <ul className="space-y-2">{toConfirm.map((e) => (
                  <li key={e.id} className="rounded-xl bg-white p-3 text-sm dark:bg-panel">
                    <div className="flex justify-between gap-2"><span><b>{who(e.author)}</b><span className="block text-xs text-slate-500">{fmtDate(e.date)}{e.momoRef ? ` · réf. ${e.momoRef}` : ''}</span></span><b className="num">{fmt(e.amount, e.currency)}</b></div>
                    <div className="mt-2 grid grid-cols-2 gap-2">
                      <Button size="sm" variant="ghost" onClick={async () => { await addEntry(key.key, { kind: 'confirm', ref: e.id, ok: false, label: '', amount: 0, currency: cur, date: today() }); ui.toast('Noté : pas reçu.', 'info'); load(); }}>Pas reçu</Button>
                      <Button size="sm" variant="primary" onClick={async () => { await addEntry(key.key, { kind: 'confirm', ref: e.id, ok: true, label: '', amount: 0, currency: cur, date: today() }); ui.toast('Versement confirmé.'); load(); }}>Bien reçu</Button>
                    </div>
                  </li>))}</ul>
              </div>
            )}
          </div>
        );
      })()}

      <div className="grid gap-4 lg:grid-cols-2">
        {perMember.length > 0 && <Card title="Ce mois, par personne">
          {perMember.length ? <ul className="space-y-2 text-sm">{perMember.map(([email, v]) => <li key={email} className="flex items-center justify-between gap-2"><span className="font-medium">{who(email)}</span><span className="text-xs text-slate-500">a dépensé <b className="num text-slate-800 dark:text-slate-100">{fmt(v.spent, cur)}</b> · a apporté <b className="num text-slate-800 dark:text-slate-100">{fmt(v.brought, cur)}</b></span></li>)}</ul>
            : null}
        </Card>}
        <Card title={<span className="flex items-center gap-2"><Users size={16} />Membres ({fam.members.length}/{fam.max})</span>} action={fam.owner ? <Button size="sm" variant="ghost" onClick={() => openSettings()}>Réglages</Button> : fam.can_set_limits ? <Button size="sm" variant="ghost" onClick={() => { setLims(Object.fromEntries(fam.members.map((m) => [m.email, limitFor(settings, m.email) || null]))); setPers(Object.fromEntries(fam.members.map((m) => [m.email, periodFor(settings, m.email)]))); setEditLimits(true); }}>Plafonds</Button> : undefined}>
          <ul className="space-y-1.5 text-sm">{fam.members.map((m) => (
            <li key={m.email} className="flex items-center justify-between gap-2">
              <span className="truncate" title={m.email}>{who(m.email)}{limitFor(settings, m.email) > 0 && <span className="ml-1 text-xs text-slate-500">· {fmt(limitFor(settings, m.email), cur)}/{PERIOD_WORDS[periodFor(settings, m.email)].per}</span>}{m.owner && <Badge tone="green" className="ml-2">créateur</Badge>}{m.status === 'pending' && <Badge tone="gold" className="ml-2">invité</Badge>}</span>
              {fam.owner && !m.owner && <button aria-label={`Retirer ${who(m.email)}`} className="p-1 text-slate-500 hover:text-rose-600" onClick={async () => { if (!(await ui.confirm({ title: `Retirer ${who(m.email)} ?`, danger: true }))) return; await uninvite(m.email); load(); }}><Trash2 size={15} /></button>}
            </li>))}</ul>
          {fam.owner && fam.members.length < fam.max && (
            <form className="mt-3 flex gap-2" onSubmit={async (e) => { e.preventDefault(); try { await invite(email.trim()); setLastInvite(email.trim()); setEmail(''); load(); } catch (err) { ui.toast((err as Error).message, 'err'); } }}>
              <Input className="min-w-0 flex-1" inputMode="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="Téléphone ou e-mail" />
              <Button type="submit" icon={<UserPlus size={16} />}>Inviter</Button>
            </form>
          )}
          {fam.owner && fam.members.length >= fam.max && (
            <div className="mt-3 flex items-center justify-between gap-2 rounded-2xl bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:bg-amber-500/10 dark:text-amber-200">
              <span>Famille complète. 50 F par mois par personne en plus.</span>
              <Button size="sm" variant="primary" icon={<UserPlus size={14} />} onClick={() => nav('/abonnement?places=1')}>Ajouter</Button>
            </div>
          )}
          <div className={cx('mt-3 rounded-2xl p-3 text-xs', lastInvite ? 'bg-brand-50 dark:bg-brand-500/10' : 'bg-slate-50 dark:bg-white/5')}>
            {lastInvite && <p className="text-slate-600 dark:text-slate-300">{`${lastInvite} est invité. Envoie-lui le lien.`}</p>}
            <div className={cx('flex flex-wrap gap-2', lastInvite && 'mt-2')}>
              <Button size="sm" icon={<Link2 size={14} />} onClick={() => navigator.clipboard.writeText(link).then(() => ui.toast('Lien copié'))}>Copier le lien</Button>
              <a className="inline-flex h-9 items-center rounded-xl bg-[#25d366] px-3 text-xs font-bold text-white" href={`https://wa.me/?text=${encodeURIComponent(`Rejoins notre famille sur FINPILOT : ${link}`)}`} target="_blank" rel="noreferrer">Envoyer sur WhatsApp</a>
            </div>
          </div>
        </Card>
      </div>

      {now.length > 0 && <Card title="Dépenses et apports du mois" pad={false}>
        <ul className="divide-y divide-slate-100 dark:divide-white/5">
          {now.map((e) => (
            <li key={e.id} className="flex items-center gap-3 px-4 py-2.5 sm:px-5">
              <span className={cx('flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-sm font-bold', e.kind === 'depense' ? 'bg-rose-50 text-rose-600 dark:bg-rose-500/10' : 'bg-brand-50 text-brand-700 dark:bg-brand-500/15 dark:text-brand-300')}>{e.kind === 'depense' ? '↑' : '↓'}</span>
              <span className="min-w-0 flex-1"><span className="block truncate text-sm font-medium">{e.label}</span><span className="text-xs text-slate-500">{who(e.author)} · {fmtDate(e.date)}{e.status === 'declared' ? (pot.answers.get(e.id) === true ? ' · reçu' : pot.answers.get(e.id) === false ? ' · pas reçu' : ' · à confirmer') : ''}{over.has(e.id) && <b className="text-rose-600"> · au-dessus du plafond</b>}{tampered(e) && <b className="text-rose-600"> · montant modifié hors de l'app</b>}</span></span>
              <span className={cx('num text-sm font-semibold', e.kind === 'depense' ? 'text-rose-600' : 'text-brand-700 dark:text-brand-300')}>{e.kind === 'depense' ? '−' : '+'}{fmt(e.amount, e.currency)}</span>
              {(fam.owner || e.author === fam.me) && <button aria-label="Supprimer" className="p-1 text-slate-500 hover:text-rose-600" onClick={async () => { if (!(await ui.confirm({ title: 'Supprimer cette ligne ?', danger: true }))) return; await deleteEntry(e.id); load(); }}><Trash2 size={15} /></button>}
            </li>))}
        </ul>
      </Card>}

      {/* Actions graves, bien visibles : la pause (réversible) puis la suppression ou le départ (définitifs). */}
      <div className="space-y-2">
        {isParent && !fam.suspended && <Button className="h-11 w-full border border-amber-400 text-amber-800 dark:text-amber-200" variant="ghost" icon={<PauseCircle size={16} />} onClick={pause}>Suspendre la famille</Button>}
        <Button className="h-11 w-full" variant="danger" icon={<Trash2 size={16} />} onClick={async () => {
          if (!(await ui.confirm({ title: fam.owner ? 'Supprimer la famille ?' : 'Quitter la famille ?', text: fam.owner ? 'Les membres perdent l\'accès Pro et le budget commun est effacé. Pour une pause, utilise plutôt « Suspendre ».' : 'Tu perds l\'accès Pro de la famille. Tes données personnelles restent à toi.', danger: true }))) return;
          try { await leaveFamily(fam.id); await refreshPlan(); setEntries([]); setPotSt(null); load(); } catch (e) { ui.toast((e as Error).message, 'err'); }
        }}>{fam.owner ? 'Supprimer la famille' : 'Quitter la famille'}</Button>
      </div>
      {proof.modal}

      <EntryForm kind={add} currency={cur} left={myLeft} of={myPer.of} onClose={() => setAdd(null)} onSave={async (line) => {
        try {
          await addEntry(key.key, line.kind === 'apport' && settings?.collect && settings.collect.holder !== fam.me ? { ...line, status: 'declared' } : line);
        } catch (e) {
          // Le serveur refuse une dépense au-delà du plafond du jour, même si l'app a été modifiée.
          const left = e instanceof ApiError && e.data.code === 'daily_limit' ? Number(e.data.left ?? 0) : null;
          ui.toast(left == null ? (e as Error).message : left > 0 ? `Plafond ${myPer.of} : il te reste ${fmt(left, cur)}.` : `Tu as atteint ton plafond de dépense ${myPer.of}.`, 'err');
          load(); return;
        }
        setAdd(null); ui.toast('Noté dans le budget commun'); load(); }} />
      {fam.can_set_limits && !fam.owner && (
        <Modal open={editLimits} onClose={() => setEditLimits(false)} title="Plafonds des enfants" footer={<><Button variant="ghost" onClick={() => setEditLimits(false)}>Annuler</Button><Button variant="primary" onClick={async () => {
          try {
            await saveLimits(
              Object.fromEntries(fam.members.map((m) => [m.email, lims[m.email] && lims[m.email]! > 0 ? Math.round(lims[m.email]!) : 0])),
              Object.fromEntries(fam.members.map((m) => [m.email, pers[m.email] ?? 'day'])),
            );
            ui.toast('Plafonds enregistrés'); setEditLimits(false); load();
          } catch (e) { ui.toast((e as Error).message, 'err'); }
        }}>Enregistrer</Button></>}>
          <div className="space-y-2">
            <p className="text-xs text-slate-500">{who(fam.owner_email)} t'a donné le droit de régler les plafonds. Ton plafond et le sien restent réglés par lui.</p>
            {fam.members.filter((m) => !m.owner && m.email !== fam.me && m.status === 'active').map((m) => (
              <div key={m.email} className="grid grid-cols-[1fr_8rem] items-center gap-x-2 gap-y-1">
                <span className="col-span-2 truncate text-sm font-medium">{who(m.email)}</span>
                <MoneyInput value={lims[m.email] ?? null} onChange={(v) => setLims((x) => ({ ...x, [m.email]: v }))} currency={cur} fixedCurrency placeholder="Aucun" />
                <Select aria-label={`Période du plafond de ${who(m.email)}`} value={pers[m.email] ?? 'day'} onChange={(e) => setPers((x) => ({ ...x, [m.email]: e.target.value as LimitPeriod }))} options={[{ value: 'day', label: 'par jour' }, { value: 'week', label: 'par semaine' }, { value: 'month', label: 'par mois' }]} />
              </div>
            ))}
          </div>
        </Modal>
      )}
      <Modal open={editBudget} onClose={() => setEditBudget(false)} title="Budget et caisse de la maison" footer={<><Button variant="ghost" onClick={() => setEditBudget(false)}>Annuler</Button><Button variant="primary" onClick={async () => {
        let collect: FamilySettings['collect'];
        if (phone.trim()) {
          const p = normPhone(phone);
          if (!p) { ui.toast(PHONE_HELP, 'err'); return; }
          collect = { holder, name: holderName.trim() || who(holder), operator: op, phone: p };
        }
        // Changement de devise : les chiffres déjà tapés sont gardés (50 000 € → 50 000 F) ou convertis au taux.
        const move = (v: number | null) => v == null || famCur === cur ? v : keepFigures ? toMinor(toMajor(v, cur), famCur) : convertClean(v, cur, famCur, main, data.rates);
        const limsNew = Object.fromEntries(Object.entries(lims).map(([k, v]) => [k, move(v)]));
        try {
          await saveSettings(key.key, { ...(settings ?? { currency: cur }), budget: move(budget) ?? 0, currency: famCur, share: move(shareAmt) ?? 0, dailyLimit: 0, shareStart: settings?.shareStart ?? today().slice(0, 8) + '01', collect }, undefined, Object.fromEntries(fam.members.map((m) => [m.email, limsNew[m.email] && limsNew[m.email]! > 0 ? Math.round(limsNew[m.email]!) : 0])), Object.fromEntries(fam.members.map((m) => [m.email, pers[m.email] ?? 'day'])));
        } catch (e) { ui.toast((e as Error).message, 'err'); return; }
        setEditBudget(false); load();
      }}>Enregistrer</Button></>}>
        <div className="space-y-3">
          <Field label="Devise de la famille"><Select value={famCur} onChange={(e) => setFamCur(e.target.value)} options={payCurrencies(cur)} /></Field>
          {famCur !== cur && (
            <div className="space-y-1 rounded-2xl bg-amber-50 p-3 text-xs text-amber-900 dark:bg-amber-500/10 dark:text-amber-200">
              <Toggle checked={keepFigures} onChange={setKeepFigures} label={`Garder les chiffres (50 000 ${curShort(cur)} → 50 000 ${curShort(famCur)})`} />
              <p>{keepFigures ? 'Les chiffres restent les mêmes.' : 'Les montants sont convertis au taux.'}</p>
            </div>
          )}
          <Field label="Budget commun de la maison, par mois"><MoneyInput value={budget} onChange={setBudget} currency={cur} fixedCurrency /></Field>
          <div className="space-y-2 rounded-2xl bg-slate-50 p-3 dark:bg-white/5">
            <div className="text-sm font-semibold">Plafond de dépense</div>
            <p className="text-xs text-slate-500">Vide = pas de limite. La semaine va du lundi au dimanche.</p>
            {fam.members.map((m) => (
              <div key={m.email} className="grid grid-cols-[1fr_8rem] items-center gap-x-2 gap-y-1">
                <span className="col-span-2 truncate text-sm font-medium">{m.owner ? `${who(m.email)} (toi)` : who(m.email)}</span>
                <MoneyInput value={lims[m.email] ?? null} onChange={(v) => setLims((x) => ({ ...x, [m.email]: v }))} currency={cur} fixedCurrency placeholder="Aucun" />
                <Select aria-label={`Période du plafond de ${who(m.email)}`} value={pers[m.email] ?? 'day'} onChange={(e) => setPers((x) => ({ ...x, [m.email]: e.target.value as LimitPeriod }))} options={[{ value: 'day', label: 'par jour' }, { value: 'week', label: 'par semaine' }, { value: 'month', label: 'par mois' }]} />
              </div>
            ))}
          </div>
          <details className="space-y-2 rounded-2xl bg-slate-50 p-3 dark:bg-white/5" open={!!settings?.collect}>
            <summary className="cursor-pointer text-sm font-semibold">Caisse tenue par un membre</summary>
            <p className="text-xs text-slate-500">Chacun envoie sa part sur ce numéro Mobile Money.</p>
            <Field label="Part de chacun dans la caisse, par mois" hint="Vide = chacun verse ce qu'il veut."><MoneyInput value={shareAmt} onChange={setShareAmt} currency={cur} fixedCurrency /></Field>

            <Field label="Membre"><Select value={holder} onChange={(e) => setHolder(e.target.value)} options={fam.members.filter((m) => m.status === 'active').map((m) => ({ value: m.email, label: m.owner ? `${who(m.email)} (toi)` : who(m.email) }))} /></Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Nom affiché"><Input value={holderName} onChange={(e) => setHolderName(e.target.value)} placeholder="ex. Maman" /></Field>
              <Field label="Réseau"><Select value={op} onChange={(e) => setOp(e.target.value as MomoOperator)} options={Object.entries(OPERATORS).map(([value, o]) => ({ value, label: o.label }))} /></Field>
            </div>
            <Field label="Numéro"><Input inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="01 97 00 00 00" /></Field>
          </details>
        </div>
      </Modal>
      {settings?.collect && pot.standings.get(fam.me)?.next && (
        <PayShareSheet open={payShare} onClose={() => setPayShare(false)} collect={settings.collect} currency={cur}
          amount={pot.standings.get(fam.me)!.next!.amount} period={pot.standings.get(fam.me)!.next!.period}
          onDeclare={async ({ amount, momoRef }) => { await addEntry(key.key, { kind: 'apport', label: 'Ma part de la caisse', amount, currency: cur, date: today(), period: pot.standings.get(fam.me)!.next!.period, status: 'declared', momoRef }); load(); }} />
      )}
    </div>
  );
}

/** Conversion entre devises, arrondie à un montant rond (50 000 F plutôt que 49 997 F). */
function convertClean(minor: number, from: string, to: string, main: string, rates: RateRow[]): number {
  const v = convertEntry(minor, from, to, main, rates);
  if (!Number.isFinite(v)) return toMinor(toMajor(minor, from), to);
  const major = toMajor(v, to);
  const step = major >= 1000 ? 100 : major >= 100 ? 5 : 0;
  return step ? toMinor(Math.round(major / step) * step, to) : v;
}

function EntryForm({ kind, currency, left, of, onClose, onSave }: { kind: null | 'depense' | 'apport'; currency: string; left: number | null; of: string; onClose: () => void; onSave: (l: { kind: 'depense' | 'apport'; label: string; amount: number; currency: string; date: string }) => Promise<void> }) {
  const [label, setLabel] = useState('');
  const [amount, setAmount] = useState<number | null>(null);
  const [date, setDate] = useState(today());
  const [k, setK] = useState<'depense' | 'apport'>('depense');
  useEffect(() => { if (kind) { setK(kind); setLabel(''); setAmount(null); setDate(today()); } }, [kind]);
  const capped = k === 'depense' && left != null;
  const tooMuch = capped && (amount ?? 0) > left!;
  return (
    <Modal open={!!kind} onClose={onClose} title={k === 'depense' ? 'Noter une dépense de la maison' : 'Noter un apport pour la maison'} footer={<><Button variant="ghost" onClick={onClose}>Annuler</Button><Button variant="primary" disabled={!label.trim() || !amount || tooMuch} onClick={() => amount && onSave({ kind: k, label: label.trim(), amount, currency, date })}>Enregistrer</Button></>}>
      <div className="space-y-3">
        <Field label="Type"><Select value={k} onChange={(e) => setK(e.target.value as 'depense')} options={[{ value: 'depense', label: 'Dépense' }, { value: 'apport', label: 'Apport' }]} /></Field>
        <Field label="Libellé"><Input value={label} onChange={(e) => setLabel(e.target.value)} placeholder={k === 'depense' ? 'ex. Courses au marché' : 'ex. Ma part du loyer'} autoFocus /></Field>
        <div className="grid grid-cols-2 gap-3"><Field label="Montant"><MoneyInput value={amount} onChange={setAmount} currency={currency} fixedCurrency /></Field><Field label="Date"><Input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field></div>
        {capped && <p className={cx('rounded-xl px-3 py-2 text-xs font-semibold', tooMuch || left === 0 ? 'bg-rose-50 text-rose-700 dark:bg-rose-500/10 dark:text-rose-300' : 'bg-slate-50 text-slate-600 dark:bg-white/5 dark:text-slate-300')}>{left === 0 ? `Tu as atteint ton plafond de dépense ${of}.` : tooMuch ? `C'est au-dessus de ton plafond ${of} : il te reste ${fmt(left!, currency)}.` : `Plafond ${of} : il te reste ${fmt(left!, currency)}.`}</p>}
      </div>
    </Modal>
  );
}
