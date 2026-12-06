import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Home as HomeIcon, Link2, Plus, Trash2, UserPlus, Users } from 'lucide-react';
import { useData } from '../state';
import { Badge, Button, Card, Field, Input, Modal, MoneyInput, PageHeader, Progress, Select, cx, useUI } from '../ui/ui';
import { Upsell } from '../ui/PlanGate';
import { refreshPlan } from '../plan';
import { getConfig } from '../sync/sync';
import { fmt, sum } from '../engine/money';
import { fmtDate, today } from '../engine/date';
import {
  addEntry, createFamily, deleteEntry, familyLink, getFamily, joinFamily, leaveFamily, listEntries, loadFamilyKey,
  parseFamilyLink, readSettings, saveFamilyKey, saveSettings, invite, uninvite, type FamilyEntry, type FamilyState,
} from '../sync/family';

const who = (email: string) => email.split('@')[0];

/** Formule Famille : jusqu'à 5 comptes et un budget commun de la maison, chiffré de bout en bout. */
export default function Famille() {
  const ui = useUI();
  const nav = useNavigate();
  const { main } = useData();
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

  const load = useCallback(async () => {
    const c = await getConfig();
    if (!c?.access) { setOnline(false); return; }
    setOnline(true);
    const [s, k] = await Promise.all([getFamily(), loadFamilyKey()]);
    setSt(s);
    const good = k && s.family && k.id === s.family.id ? k : null;
    setKey(good);
    if (good) setEntries(await listEntries(good.key));
  }, []);
  useEffect(() => { load().catch((e) => ui.toast((e as Error).message, 'err')); }, [load]); // eslint-disable-line

  const fam = st?.family ?? null;
  const settings = fam && key ? readSettings(key.key, fam.payload) : null;
  const cur = settings?.currency ?? main;
  const month = today().slice(0, 7);
  const now = useMemo(() => entries.filter((e) => e.date.startsWith(month)), [entries, month]);
  const spent = sum(now.filter((e) => e.kind === 'depense').map((e) => e.amount));
  const brought = sum(now.filter((e) => e.kind === 'apport').map((e) => e.amount));
  const perMember = useMemo(() => {
    const m = new Map<string, { spent: number; brought: number }>();
    for (const e of now) { const x = m.get(e.author) ?? { spent: 0, brought: 0 }; if (e.kind === 'depense') x.spent += e.amount; else x.brought += e.amount; m.set(e.author, x); }
    return [...m];
  }, [now]);

  const doJoin = async (ref: { id: string; key: string }) => {
    try {
      if (fam && fam.id === ref.id) await saveFamilyKey(ref);
      else await joinFamily(ref.id, ref.key);
      await refreshPlan();
      ui.toast('Bienvenue dans la famille !');
      nav('/famille', { replace: true });
      await load();
    } catch (e) { ui.toast((e as Error).message, 'err'); }
  };

  if (online === null) return <div className="py-16 text-center text-sm text-slate-400">Chargement…</div>;
  if (!online) return <div><PageHeader title="Famille" /><Upsell feature="family" text="Jusqu'à 5 comptes dans la famille, chacun avec toutes les fonctions Pro, et un budget commun de la maison. Crée d'abord ton compte FINPILOT en ligne." /></div>;

  // Invitation reçue (par lien ou en attente sur ce compte)
  const pending = st?.invites ?? [];
  if (!fam && (fromLink || pending.length)) {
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

  if (!fam) {
    if (!st?.can_create) return <div><PageHeader title="Famille" /><Upsell feature="family" /></div>;
    return (
      <div className="mx-auto max-w-lg">
        <PageHeader title="Famille" subtitle="Jusqu'à 5 personnes, chacune avec toutes les fonctions Pro." />
        <Card title="Crée ta famille" subtitle="Ensuite, invite jusqu'à 4 personnes avec leur numéro ou leur e-mail.">
          <div className="space-y-3">
            <Field label="Nom de la famille"><Input value={name} onChange={(e) => setName(e.target.value)} /></Field>
            <Field label="Budget commun de la maison, par mois" hint="Courses, loyer, électricité, eau, école… Tu pourras le changer."><MoneyInput value={budget} onChange={setBudget} currency={main} /></Field>
            <Button variant="primary" className="w-full" icon={<HomeIcon size={16} />} onClick={async () => { try { await createFamily(name.trim() || 'Ma famille', { budget: budget ?? 0, currency: main }); ui.toast('Famille créée'); await load(); } catch (e) { ui.toast((e as Error).message, 'err'); } }}>Créer la famille</Button>
          </div>
        </Card>
      </div>
    );
  }

  if (!key) {
    return (
      <div className="mx-auto max-w-lg">
        <PageHeader title={fam.name} />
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
  const left = (settings?.budget ?? 0) - spent;
  return (
    <div className="space-y-5">
      <PageHeader title={fam.name} subtitle="Le budget commun de la maison. Ton argent personnel reste privé." />
      {!fam.active && <div className="rounded-2xl bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:bg-amber-500/10 dark:text-amber-200">La formule Famille de {who(fam.owner_email)} n'est plus active. Le budget commun est en lecture seule.</div>}

      <div className="relative overflow-hidden rounded-[1.75rem] bg-linear-to-br from-brand-700 via-brand-600 to-brand-500 p-5 text-white shadow-xl shadow-brand-900/20 dark:from-brand-900 dark:via-brand-800 dark:to-brand-700">
        <div className="text-sm font-semibold text-white/80">{settings?.budget ? 'Reste dans le budget de la maison ce mois' : 'Dépensé pour la maison ce mois'}</div>
        <div className="num mt-1 text-4xl font-extrabold">{fmt(settings?.budget ? left : spent, cur)}</div>
        {settings?.budget ? <><div className="mt-3"><Progress value={spent / settings.budget} /></div>
        <div className="mt-2 flex flex-wrap justify-between gap-2 text-xs text-white/85"><span>Dépensé {fmt(spent, cur)} sur {fmt(settings.budget, cur)}</span><span>Apports {fmt(brought, cur)}</span></div></>
          : <div className="mt-2 text-xs text-white/85">Apports {fmt(brought, cur)}{fam.owner ? ' · fixe un budget commun avec le bouton « Budget »' : ''}</div>}
        <div className="mt-4 grid grid-cols-2 gap-2">
          <button disabled={!fam.active} onClick={() => setAdd('depense')} className="flex h-11 items-center justify-center gap-1.5 rounded-2xl bg-white text-sm font-bold text-brand-700 disabled:opacity-50"><Plus size={16} />Dépense</button>
          <button disabled={!fam.active} onClick={() => setAdd('apport')} className="flex h-11 items-center justify-center gap-1.5 rounded-2xl bg-white/20 text-sm font-bold disabled:opacity-50"><Plus size={16} />Apport</button>
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Ce mois, par personne">
          {perMember.length ? <ul className="space-y-2 text-sm">{perMember.map(([email, v]) => <li key={email} className="flex items-center justify-between gap-2"><span className="font-medium">{who(email)}</span><span className="text-xs text-slate-500">a dépensé <b className="num text-slate-800 dark:text-slate-100">{fmt(v.spent, cur)}</b> · a apporté <b className="num text-slate-800 dark:text-slate-100">{fmt(v.brought, cur)}</b></span></li>)}</ul>
            : <p className="text-sm text-slate-500">Rien pour l'instant. Chacun note ici les dépenses de la maison.</p>}
        </Card>
        <Card title={<span className="flex items-center gap-2"><Users size={16} />Membres ({fam.members.length}/{fam.max})</span>} action={fam.owner ? <Button size="sm" variant="ghost" onClick={() => { setBudget(settings?.budget ?? null); setEditBudget(true); }}>Budget</Button> : undefined}>
          <ul className="space-y-1.5 text-sm">{fam.members.map((m) => (
            <li key={m.email} className="flex items-center justify-between gap-2">
              <span className="truncate">{m.email}{m.owner && <Badge tone="green" className="ml-2">créateur</Badge>}{m.status === 'pending' && <Badge tone="gold" className="ml-2">invité</Badge>}</span>
              {fam.owner && !m.owner && <button aria-label={`Retirer ${m.email}`} className="p-1 text-slate-400 hover:text-rose-600" onClick={async () => { if (!(await ui.confirm({ title: `Retirer ${m.email} ?`, danger: true }))) return; await uninvite(m.email); load(); }}><Trash2 size={15} /></button>}
            </li>))}</ul>
          {fam.owner && fam.members.length < fam.max && (
            <form className="mt-3 flex gap-2" onSubmit={async (e) => { e.preventDefault(); try { await invite(email.trim()); setLastInvite(email.trim()); setEmail(''); load(); } catch (err) { ui.toast((err as Error).message, 'err'); } }}>
              <Input className="min-w-0 flex-1" inputMode="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="Téléphone ou e-mail" />
              <Button type="submit" icon={<UserPlus size={16} />}>Inviter</Button>
            </form>
          )}
          <div className={cx('mt-3 rounded-2xl p-3 text-xs', lastInvite ? 'bg-brand-50 dark:bg-brand-500/10' : 'bg-slate-50 dark:bg-white/5')}>
            <p className="text-slate-600 dark:text-slate-300">{lastInvite ? `${lastInvite} est invité. Envoie-lui ce lien : la personne ouvre FinPilot, se connecte avec ce numéro ou cette adresse, et rejoint la famille.` : 'Lien d\'invitation de la famille, à envoyer aux personnes invitées.'}</p>
            <div className="mt-2 flex flex-wrap gap-2">
              <Button size="sm" icon={<Link2 size={14} />} onClick={() => navigator.clipboard.writeText(link).then(() => ui.toast('Lien copié'))}>Copier le lien</Button>
              <a className="inline-flex h-9 items-center rounded-xl bg-[#25d366] px-3 text-xs font-bold text-white" href={`https://wa.me/?text=${encodeURIComponent(`Rejoins notre famille sur FINPILOT : ${link}`)}`} target="_blank" rel="noreferrer">Envoyer sur WhatsApp</a>
            </div>
          </div>
        </Card>
      </div>

      <Card title="Dépenses et apports du mois" pad={false}>
        <ul className="divide-y divide-slate-100 dark:divide-white/5">
          {now.map((e) => (
            <li key={e.id} className="flex items-center gap-3 px-4 py-2.5 sm:px-5">
              <span className={cx('flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-sm font-bold', e.kind === 'depense' ? 'bg-rose-50 text-rose-600 dark:bg-rose-500/10' : 'bg-brand-50 text-brand-700 dark:bg-brand-500/15 dark:text-brand-300')}>{e.kind === 'depense' ? '↑' : '↓'}</span>
              <span className="min-w-0 flex-1"><span className="block truncate text-sm font-medium">{e.label}</span><span className="text-xs text-slate-500">{who(e.author)} · {fmtDate(e.date)}</span></span>
              <span className={cx('num text-sm font-semibold', e.kind === 'depense' ? 'text-rose-600' : 'text-brand-700 dark:text-brand-300')}>{e.kind === 'depense' ? '−' : '+'}{fmt(e.amount, e.currency)}</span>
              {(fam.owner || e.author === fam.me) && <button aria-label="Supprimer" className="p-1 text-slate-400 hover:text-rose-600" onClick={async () => { if (!(await ui.confirm({ title: 'Supprimer cette ligne ?', danger: true }))) return; await deleteEntry(e.id); load(); }}><Trash2 size={15} /></button>}
            </li>))}
          {!now.length && <li className="px-5 py-4 text-sm text-slate-500">Aucune ligne ce mois.</li>}
        </ul>
      </Card>

      <div className="text-center"><Button variant="ghost" onClick={async () => { if (!(await ui.confirm({ title: fam.owner ? 'Supprimer la famille ?' : 'Quitter la famille ?', text: fam.owner ? 'Les membres perdent l\'accès Pro et le budget commun est effacé.' : 'Tu perds l\'accès Pro de la famille. Tes données personnelles restent à toi.', danger: true }))) return; await leaveFamily(); await refreshPlan(); load(); }}>{fam.owner ? 'Supprimer la famille' : 'Quitter la famille'}</Button></div>

      <EntryForm kind={add} currency={cur} onClose={() => setAdd(null)} onSave={async (line) => { await addEntry(key.key, line); setAdd(null); ui.toast('Noté dans le budget commun'); load(); }} />
      <Modal open={editBudget} onClose={() => setEditBudget(false)} title="Budget commun par mois" footer={<><Button variant="ghost" onClick={() => setEditBudget(false)}>Annuler</Button><Button variant="primary" onClick={async () => { await saveSettings(key.key, { budget: budget ?? 0, currency: cur }); setEditBudget(false); load(); }}>Enregistrer</Button></>}>
        <MoneyInput value={budget} onChange={setBudget} currency={cur} />
      </Modal>
    </div>
  );
}

function EntryForm({ kind, currency, onClose, onSave }: { kind: null | 'depense' | 'apport'; currency: string; onClose: () => void; onSave: (l: { kind: 'depense' | 'apport'; label: string; amount: number; currency: string; date: string }) => Promise<void> }) {
  const [label, setLabel] = useState('');
  const [amount, setAmount] = useState<number | null>(null);
  const [date, setDate] = useState(today());
  const [k, setK] = useState<'depense' | 'apport'>('depense');
  useEffect(() => { if (kind) { setK(kind); setLabel(''); setAmount(null); setDate(today()); } }, [kind]);
  return (
    <Modal open={!!kind} onClose={onClose} title={k === 'depense' ? 'Dépense de la maison' : 'Apport à la caisse de la maison'} footer={<><Button variant="ghost" onClick={onClose}>Annuler</Button><Button variant="primary" disabled={!label.trim() || !amount} onClick={() => amount && onSave({ kind: k, label: label.trim(), amount, currency, date })}>Enregistrer</Button></>}>
      <div className="space-y-3">
        <Field label="Type"><Select value={k} onChange={(e) => setK(e.target.value as 'depense')} options={[{ value: 'depense', label: 'Dépense' }, { value: 'apport', label: 'Apport' }]} /></Field>
        <Field label="Libellé"><Input value={label} onChange={(e) => setLabel(e.target.value)} placeholder={k === 'depense' ? 'ex. Courses au marché' : 'ex. Ma part du loyer'} autoFocus /></Field>
        <div className="grid grid-cols-2 gap-3"><Field label="Montant"><MoneyInput value={amount} onChange={setAmount} currency={currency} /></Field><Field label="Date"><Input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field></div>
      </div>
    </Modal>
  );
}
