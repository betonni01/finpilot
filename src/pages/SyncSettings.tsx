import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Link } from 'react-router-dom';
import { upgradeFor, usePlan } from '../plan';
import { Cloud, CloudOff, RefreshCw, LogOut, Bell, BellOff, KeyRound, ShieldCheck, Lock, LockKeyhole, Smartphone, Trash2 } from 'lucide-react';
import { db } from '../db/db';
import { Badge, Button, Card, Field, Input, SecretInput, Tabs, cx, useUI } from '../ui/ui';
import { LegalSheet } from '../ui/Legal';
import { refreshMe, api, changePassword, confirmPasswordReset, connect, defaultServer, disconnect, KeyMismatch, passwordProof, requestPasswordReset, serverInfo, syncNow, updateSyncConfig, type ServerInfo, type SyncConfig } from '../sync/sync';
import { loginError, newLoginError, passwordError } from '../sync/identity';
import { disablePush, enablePush, pushSupported, scheduleReminders } from '../sync/push';
import { changeVaultPass, lockVault, unlockVault, vaultKind } from '../db/vault';
import { isVaultOn } from '../db/secure';
import { bioReady, clearBiometric, enrollPhrases, hasBiometric, rememberMore, type BioReady } from '../security/biometric';

export function useSyncConfig() {
  return useLiveQuery(() => db.meta.get('sync'), []) as SyncConfig | undefined;
}
const ago = (iso?: string | null) => {
  if (!iso) return 'jamais';
  const s = Math.round((Date.now() - Date.parse(iso)) / 1000);
  return s < 60 ? "à l'instant" : s < 3600 ? `il y a ${Math.round(s / 60)} min` : s < 86400 ? `il y a ${Math.round(s / 3600)} h` : new Date(iso).toLocaleString('fr-FR');
};

export function SyncSettings() {
  const c = useSyncConfig();
  const pending = useLiveQuery(() => db.outbox.count(), []) ?? 0;
  const ui = useUI();
  const connected = !!c?.enabled && !!c.access;
  const [busy, setBusy] = useState(false);
  const [usage, setUsage] = useState<{ usage_bytes: number; quota_bytes: number } | null>(null);
  useEffect(() => { if (connected) refreshMe().then(setUsage).catch(() => {}); }, [connected, c?.lastSyncAt]);
  const run = async (fn: () => Promise<unknown>, ok?: string) => { setBusy(true); try { await fn(); if (ok) ui.toast(ok); } catch (e) { ui.toast((e as Error).message, 'err'); } finally { setBusy(false); } };

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      {connected ? (
        <Card title={<span className="flex items-center gap-2"><Cloud size={16} className="text-emerald-500" />Synchronisation active</span>} subtitle={`${c!.email} · ${c!.server}`}>
          <div className="space-y-2 text-sm">
            <div className="flex justify-between"><span>Dernière synchronisation</span><span>{ago(c!.lastSyncAt)}</span></div>
            <div className="flex justify-between"><span>Modifications en attente d'envoi</span><Badge tone={pending ? 'amber' : 'green'}>{pending}</Badge></div>
            {c!.stats && <div className="flex justify-between text-slate-500"><span>Dernier échange</span><span>{c!.stats.sent} envoyé(s), {c!.stats.received} reçu(s){c!.stats.conflicts ? `, ${c!.stats.conflicts} conflit(s)` : ''}</span></div>}
            {usage && <div className="flex justify-between"><span>Espace utilisé sur le serveur</span><span>{(usage.usage_bytes / 1048576).toFixed(1)} Mo sur {Math.round(usage.quota_bytes / 1048576)} Mo</span></div>}
            {c!.lastError && <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:bg-amber-500/10 dark:text-amber-300">{c!.lastError}</p>}
            <Field label="Synchronisation automatique"><select className="h-10 w-full rounded-lg bg-white px-3 text-base ring-1 ring-slate-200 dark:bg-slate-950 dark:ring-slate-700" value={c!.autoMin} onChange={(e) => updateSyncConfig({ autoMin: Number(e.target.value) })}>{[1, 5, 15, 60].map((m) => <option key={m} value={m}>Toutes les {m} min et à chaque modification</option>)}</select></Field>
            <div className="flex flex-wrap gap-2 pt-1">
              <Button variant="primary" icon={<RefreshCw size={15} className={busy ? 'animate-spin' : ''} />} disabled={busy} onClick={() => run(async () => { const r = await syncNow(); if (r?.lastError) throw new Error(r.lastError); }, 'Synchronisé')}>Synchroniser maintenant</Button>
              <Button icon={<LogOut size={15} />} onClick={() => run(() => disconnect(false), 'Appareil déconnecté')}>Déconnecter cet appareil</Button>
              <Button variant="ghost" onClick={async () => { if (await ui.confirm({ title: 'Déconnecter tous les appareils ?', text: 'Toutes les sessions ouvertes devront se reconnecter.' })) run(() => disconnect(true), 'Toutes les sessions sont fermées'); }}>Fermer toutes les sessions</Button>
            </div>
          </div>
        </Card>
      ) : <ConnectForm prev={c} />}
      <Card title={<span className="flex items-center gap-2"><ShieldCheck size={16} />Comment c'est protégé</span>}>
        <ul className="space-y-2 text-sm text-slate-600 dark:text-slate-300">
          <li>• Chiffrement de bout en bout : chaque enregistrement est chiffré sur ton appareil (AES-256-GCM) avant l'envoi. Le serveur ne voit ni montants, ni libellés, ni documents.</li>
          <li>• La clé de chiffrement est protégée par ton <b>mot de passe</b>. Le serveur ne reçoit jamais ton mot de passe lui-même, seulement une preuve calculée sur ton téléphone : il ne peut pas ouvrir tes données.</li>
          <li>• Conflits : pour un même élément modifié sur deux appareils, la modification la plus récente l'emporte ; chaque résolution est notée dans le journal.</li>
          <li>• Hors connexion, les modifications s'accumulent et partent dès le retour du réseau.</li>
        </ul>
      </Card>
      {connected && <PushCard c={c!} />}
      {connected && <AccountCard />}
    </div>
  );
}

export function ConnectForm({ prev, join, onDone, onSwitch, title, screen }: { prev?: SyncConfig; join?: boolean; onDone?: (r: 'new' | 'joined') => void; onSwitch?: (create: boolean) => void; title?: string; screen?: boolean }) {
  const ui = useUI();
  const [create, setCreate] = useState(!join);
  const [server, setServer] = useState(prev?.server || defaultServer());
  const [legal, setLegal] = useState<'terms' | 'privacy' | null>(null);
  const [info, setInfo] = useState<ServerInfo | null>(null);
  const [infoErr, setInfoErr] = useState('');
  const [login, setLogin] = useState(prev?.email ?? '');
  const [password, setPassword] = useState('');
  const [invite, setInvite] = useState('');
  const [mode, setMode] = useState<'auto' | 'replace' | 'merge'>('auto');
  const [advanced, setAdvanced] = useState(!defaultServer());
  const [mismatch, setMismatch] = useState(false);
  const [oldSecret, setOldSecret] = useState('');
  const [busy, setBusy] = useState(false);
  const [forgot, setForgot] = useState(false);
  const [err, setErr] = useState('');
  const [useMail, setUseMail] = useState(() => /@/.test(prev?.email ?? ''));
  useEffect(() => {
    if (!server) return;
    let off = false;
    const t = setTimeout(() => serverInfo(server).then((i) => { if (!off) { setInfo(i); setInfoErr(''); } }).catch((e) => { if (!off) { setInfo(null); setInfoErr(e.message); } }), 400);
    return () => { off = true; clearTimeout(t); };
  }, [server]);
  const needInvite = create && info?.registration === 'invite' && !info.first_user;
  const closed = create && info?.registration === 'closed' && !info.first_user;
  async function go(extra: { oldSecret?: string; restart?: boolean } = {}) {
    const bad = (create ? newLoginError(login) : loginError(login)) ?? (create ? passwordError(password) : null);
    if (bad) return ui.toast(bad, 'err');
    setBusy(true); setErr('');
    try {
      const r = await connect({ server, login, password, create, invite, mode: mode === 'auto' ? undefined : mode, ...extra });
      setMismatch(false);
      ui.toast(r === 'new' ? (info?.first_user ? 'Compte administrateur créé' : 'Compte créé') : 'Connecté : tes données sont là');
      onDone?.(r);
    } catch (err) {
      if (err instanceof KeyMismatch) setMismatch(true);
      else if (!create && (err as { status?: number }).status === 401) setErr(/@/.test(login) ? 'E-mail ou mot de passe incorrect.' : 'Numéro ou mot de passe incorrect.');
      else if (screen) setErr((err as Error).message);
      else ui.toast((err as Error).message, 'err');
    } finally { setBusy(false); }
  }
  if (forgot) return <ForgotPassword server={server} email={login} onBack={() => setForgot(false)} />;
  const switchTo = (c: boolean) => { setCreate(c); setMismatch(false); setErr(''); onSwitch?.(c); };
  const form = (
      <form onSubmit={(e) => { e.preventDefault(); void go(); }} className={screen ? 'space-y-4' : 'space-y-3'}>
        {!screen && <Tabs value={create ? 'new' : 'join'} onChange={(v) => switchTo(v === 'new')} items={[{ value: 'new', label: 'Créer mon compte' }, { value: 'join', label: "J'ai déjà un compte" }]} />}
        {closed && <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:bg-amber-500/10 dark:text-amber-300">Les inscriptions sont fermées pour le moment.</p>}
        {info?.first_user && create && <p className="rounded-lg bg-brand-50 px-3 py-2 text-xs text-brand-800 dark:bg-brand-500/10 dark:text-brand-300">Premier compte : il sera administrateur.</p>}
        {screen ? (
          <>
            <div>
              <div className="relative"><Smartphone size={18} className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-slate-500" /><Input aria-label={useMail ? 'Ton e-mail' : 'Ton numéro de téléphone'} autoComplete="username" inputMode={useMail ? 'email' : 'tel'} value={login} onChange={(e) => { setLogin(e.target.value); setErr(''); }} placeholder={useMail ? 'Ton e-mail' : 'Ton numéro, ex. 01 97 12 34 56'} required className="h-14 rounded-2xl bg-slate-50 pl-12 text-base ring-slate-200 dark:bg-white/5" /></div>
              <button type="button" className="mt-1 pl-1 text-xs font-semibold text-slate-500" onClick={() => setUseMail((v) => !v)}>{useMail ? 'Utiliser un numéro de téléphone' : 'Utiliser un e-mail à la place'}</button>
            </div>
            <div className="relative"><LockKeyhole size={18} className="pointer-events-none absolute left-4 top-1/2 z-10 -translate-y-1/2 text-slate-500" /><SecretInput shown={false} aria-label="Mot de passe du compte" autoComplete={create ? 'new-password' : 'current-password'} value={password} onChange={(e) => { setPassword(e.target.value); setErr(''); }} placeholder={create ? 'Choisis un mot de passe' : 'Mot de passe du compte'} required className="h-14 rounded-2xl bg-slate-50 pl-12 text-base ring-slate-200 dark:bg-white/5" /></div>
            <p className="-mt-2 pl-1 text-xs text-slate-500">{create ? '8 caractères minimum. Ce n\'est pas ton code à 6 chiffres.' : 'Le mot de passe de ton compte, pas ton code à 6 chiffres.'}</p>
            {err && (
              <div role="alert" className="rounded-2xl bg-rose-50 px-4 py-3 text-sm text-rose-700 dark:bg-rose-500/10 dark:text-rose-300">
                <p className="font-semibold">{err}</p>
                {!create && <p className="mt-1">Pas encore de compte ? <button type="button" className="font-bold underline" onClick={() => switchTo(true)}>Crée-le ici</button>. Mot de passe oublié ? <button type="button" className="font-bold underline" onClick={() => setForgot(true)}>Récupère-le</button>.</p>}
              </div>
            )}
            {!create && <div className="-mt-1 flex justify-end"><button type="button" className="text-sm font-semibold text-brand-700 dark:text-brand-300" onClick={() => setForgot(true)}>Mot de passe oublié ?</button></div>}
          </>
        ) : (
          <>
        <Field label="Téléphone ou e-mail"><Input autoComplete="username" inputMode="email" value={login} onChange={(e) => setLogin(e.target.value)} placeholder="01 97 12 34 56" required /></Field>
        <Field label="Mot de passe" hint={create ? '8 caractères minimum' : <span className="flex justify-end"><button type="button" className="font-semibold text-brand-600 hover:underline" onClick={() => setForgot(true)}>Mot de passe oublié ?</button></span>}><SecretInput autoComplete={create ? 'new-password' : 'current-password'} value={password} onChange={(e) => setPassword(e.target.value)} required /></Field>
          </>
        )}
        {needInvite && <Field label="Code d'invitation" hint="Demande-le à la personne qui t'a fait découvrir FinPilot."><Input value={invite} onChange={(e) => setInvite(e.target.value.toUpperCase())} placeholder="ex. K7Q2M9XH4P" required className="font-mono tracking-wider" /></Field>}
        {mismatch && (
          <div className="space-y-2 rounded-2xl bg-amber-50 p-3 text-sm dark:bg-amber-500/10">
            <p className="font-semibold text-amber-900 dark:text-amber-200">Ce mot de passe n'ouvre pas encore tes données</p>
            <p className="text-xs text-amber-800 dark:text-amber-300">Ton mot de passe a changé, ou ton compte utilisait une phrase de chiffrement. Tape l'ancien mot de passe ou la phrase une dernière fois : ensuite, ton mot de passe actuel suffira.</p>
            <SecretInput placeholder="Ancien mot de passe ou phrase" value={oldSecret} onChange={(e) => setOldSecret(e.target.value)} />
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="primary" disabled={busy || !oldSecret} onClick={() => go({ oldSecret })}>Valider</Button>
              <Button type="button" variant="ghost" disabled={busy} onClick={async () => {
                if (!(await ui.confirm({ title: 'Repartir des données de ce téléphone ?', danger: true, text: 'Les données gardées en ligne seront remplacées par celles de ce téléphone. Tes autres téléphones devront se reconnecter.' }))) return;
                void go({ restart: true });
              }}>Je ne m'en souviens pas</Button>
            </div>
          </div>
        )}
        {!screen && <button type="button" className="text-xs font-semibold text-slate-500 hover:underline" onClick={() => setAdvanced((v) => !v)}>{advanced ? 'Masquer' : 'Avancé'}</button>}
        {advanced && (
          <div className="space-y-3 rounded-2xl bg-slate-50 p-3 text-sm dark:bg-white/5">
            <Field label="Adresse du serveur" hint={infoErr ? <span className="text-rose-600">{infoErr}</span> : info ? <span className="text-emerald-600">Serveur joignable</span> : undefined}><Input value={server} onChange={(e) => setServer(e.target.value)} placeholder="https://…" required /></Field>
            {!create && (
              <div className="space-y-1">
                <div className="font-medium">Si ce téléphone a déjà des données</div>
                <label className="flex items-start gap-2"><input type="radio" checked={mode === 'auto'} onChange={() => setMode('auto')} className="mt-1" /><span>Choisir pour moi (recommandé)</span></label>
                <label className="flex items-start gap-2"><input type="radio" checked={mode === 'replace'} onChange={() => setMode('replace')} className="mt-1" /><span>Les remplacer par celles du compte</span></label>
                <label className="flex items-start gap-2"><input type="radio" checked={mode === 'merge'} onChange={() => setMode('merge')} className="mt-1" /><span>Les ajouter à celles du compte</span></label>
              </div>
            )}
          </div>
        )}
        {screen
          ? <button type="submit" disabled={busy || closed} className="mt-2 h-14 w-full rounded-2xl bg-linear-to-r from-brand-600 to-brand-500 text-base font-bold text-white shadow-lg shadow-brand-600/30 transition active:scale-[.99] disabled:opacity-40">{busy ? 'Un instant…' : create ? 'Créer mon compte' : 'Se connecter'}</button>
          : <Button variant="primary" className="w-full" disabled={busy || closed} type="submit" icon={<Cloud size={15} />}>{busy ? 'Un instant…' : create ? 'Créer mon compte' : 'Me connecter'}</Button>}
        {create && (
          <p className="text-center text-xs text-slate-500">En créant ton compte, tu acceptes les{' '}
            <button type="button" className="font-semibold text-brand-700 underline dark:text-brand-300" onClick={() => setLegal('terms')}>conditions d'utilisation</button> et la{' '}
            <button type="button" className="font-semibold text-brand-700 underline dark:text-brand-300" onClick={() => setLegal('privacy')}>politique de confidentialité</button>.</p>
        )}
        <LegalSheet kind={legal} onClose={() => setLegal(null)} server={server} />
      </form>
  );
  if (screen) return (
    <div>
      <div className="mb-6 grid grid-cols-2 gap-1 rounded-2xl bg-slate-100 p-1 dark:bg-white/5" role="tablist">
        {[{ c: false, t: 'Connexion' }, { c: true, t: 'Inscription' }].map((x) => (
          <button key={x.t} type="button" role="tab" aria-selected={create === x.c} onClick={() => switchTo(x.c)} className={cx('rounded-xl py-2.5 text-sm font-bold transition', create === x.c ? 'bg-white text-slate-900 shadow-sm dark:bg-panel dark:text-white' : 'text-slate-500')}>{x.t}</button>
        ))}
      </div>
      {form}
    </div>
  );
  return <Card title={title ?? 'Mon compte FinPilot'}>{form}</Card>;
}

function ForgotPassword({ server, email: e0, onBack }: { server: string; email: string; onBack: () => void }) {
  const ui = useUI();
  const [email, setEmail] = useState(e0);
  const [step, setStep] = useState<'ask' | 'code'>('ask');
  // sent : code parti par SMS ou e-mail ; none : envoi pas encore possible (le support donne le code) ; had : la personne a déjà son code.
  const [sent, setSent] = useState<'sent' | 'none' | 'had'>('had');
  const [code, setCode] = useState('');
  const [pwd, setPwd] = useState('');
  const [wa, setWa] = useState('');
  useEffect(() => { serverInfo(server).then((i) => setWa((i.support_whatsapp ?? '').replace(/[^\d]/g, ''))).catch(() => {}); }, [server]);
  const support = wa && (
    <a href={`https://wa.me/${wa}?text=${encodeURIComponent(`Bonjour, j'ai oublié mon mot de passe FinPilot. Mon numéro : ${email}`)}`} target="_blank" rel="noreferrer"
      className="flex h-12 items-center justify-center gap-2 rounded-2xl bg-[#25d366] text-sm font-bold text-white">Demander un code sur WhatsApp</a>
  );
  return (
    <Card title="Mot de passe oublié">
      <div className="space-y-3 text-sm">
        <p className="text-slate-500">Tu reçois un code, puis tu choisis un nouveau mot de passe. Les données de ce téléphone restent.</p>
        <Field label="Ton numéro (ou ton e-mail)"><Input inputMode="tel" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="01 97 12 34 56" /></Field>
        {step === 'ask' ? (
          <div className="flex flex-col gap-2">
            <Button variant="primary" onClick={async () => {
              const bad = loginError(email); if (bad) return ui.toast(bad, 'err');
              // Compte par numéro : les SMS ne sont pas encore branchés, rien ne partirait. Le service client donne le code.
              if (!/@/.test(email)) { setSent('none'); setStep('code'); return; }
              try { const r = await requestPasswordReset(server, email); setSent(r.email_enabled ? 'sent' : 'none'); setStep('code'); } catch (e) { ui.toast((e as Error).message, 'err'); }
            }}>Recevoir un code</Button>
            <Button variant="ghost" onClick={() => { setSent('had'); setStep('code'); }}>J'ai déjà un code</Button>
          </div>
        ) : (
          <>
            {sent === 'sent' && <p className="text-emerald-700 dark:text-emerald-400">Si ce compte existe, le code vient de partir. Regarde tes e-mails.</p>}
            {sent === 'none' && <div className="space-y-2 rounded-2xl bg-amber-50 p-3 dark:bg-amber-500/10"><p className="text-amber-800 dark:text-amber-300">Les codes par SMS arrivent bientôt. En attendant, le service client te donne ton code : écris-lui ou appelle-le.</p>{support}</div>}
            <Field label="Code reçu"><Input value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} className="font-mono tracking-wider" autoComplete="one-time-code" /></Field>
            <Field label="Nouveau mot de passe" hint="8 caractères minimum"><SecretInput autoComplete="new-password" value={pwd} onChange={(e) => setPwd(e.target.value)} /></Field>
            <Button variant="primary" onClick={async () => { try { await confirmPasswordReset(server, email, code, pwd); ui.toast('Mot de passe changé : connecte-toi'); onBack(); } catch (e) { ui.toast((e as Error).message, 'err'); } }}>Changer le mot de passe</Button>
          </>
        )}
        <Button variant="ghost" onClick={onBack}>Retour</Button>
      </div>
    </Card>
  );
}

function PushCard({ c }: { c: SyncConfig }) {
  const ui = useUI();
  const [busy, setBusy] = useState(false);
  const [health, setHealth] = useState<boolean | null>(null);
  const plan = usePlan();
  useEffect(() => { api('/health/').then((h) => setHealth(!!h.push)).catch(() => setHealth(null)); }, []);
  return (
    <Card title={<span className="flex items-center gap-2"><Bell size={16} />Rappels en arrière-plan</span>} subtitle="Notifications reçues même application fermée, envoyées par ton serveur">
      <div className="space-y-3 text-sm">
        {health === false && <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:bg-amber-500/10 dark:text-amber-300">Les rappels ne sont pas encore disponibles. Ils arrivent bientôt.</p>}
        {!pushSupported() && <p className="text-xs text-slate-500">Ce navigateur ne gère pas les notifications push. Sur iPhone : installe FINPILOT sur l'écran d'accueil (iOS 16.4 ou plus), puis rouvre cette page.</p>}
        <div className="flex items-center justify-between"><span>Sur cet appareil</span>{c.push ? <Badge tone="green">Actives</Badge> : <Badge>Inactives</Badge>}</div>
        <p className="text-xs text-slate-500">Le serveur ne reçoit ni le libellé ni le montant : seulement qu'un paiement approche, et combien.</p>
        <div className="flex gap-2">
          {c.push
            ? <Button icon={<BellOff size={15} />} disabled={busy} onClick={async () => { setBusy(true); try { await disablePush(); ui.toast('Notifications désactivées'); } finally { setBusy(false); } }}>Désactiver</Button>
            : <Button variant="primary" icon={<Bell size={15} />} disabled={busy || !pushSupported()} onClick={async () => { setBusy(true); try { await enablePush(); ui.toast('Notifications activées'); } catch (e) { ui.toast((e as Error).message, 'err'); } finally { setBusy(false); } }}>Activer sur cet appareil</Button>}
          {c.push && plan.has('reminders') && <Button variant="ghost" onClick={() => scheduleReminders().then((ok) => ui.toast(ok ? 'Rappels reprogrammés' : 'Les rappels sont inclus à partir d\'Essentiel.', ok ? 'ok' : 'info')).catch((e) => ui.toast(e.message, 'err'))}>Reprogrammer</Button>}
        </div>
        {!plan.has('reminders') && upgradeFor('reminders', plan.code) && (
          <p className="rounded-lg bg-brand-50 px-3 py-2 text-xs text-brand-800 dark:bg-brand-500/10 dark:text-brand-300">
            Les rappels avant chaque échéance sont inclus à partir d'Essentiel. Les nouvelles de tes tontines et de tes dettes arrivent quand même.{' '}
            <Link className="font-semibold underline" to={`/abonnement?formule=${upgradeFor('reminders', plan.code)?.code}`}>Voir l'offre</Link>
          </p>
        )}
      </div>
    </Card>
  );
}

function AccountCard() {
  const ui = useUI();
  const [oldP, setOldP] = useState('');
  const [newP, setNewP] = useState('');
  return (
    <Card title="Mot de passe et compte">
      <div className="space-y-3">
        <div className="grid gap-2 sm:grid-cols-2"><SecretInput placeholder="Mot de passe actuel" value={oldP} onChange={(e) => setOldP(e.target.value)} /><SecretInput placeholder="Nouveau mot de passe" value={newP} onChange={(e) => setNewP(e.target.value)} /></div>
        <Button size="sm" onClick={() => { const bad = passwordError(newP); if (bad) return ui.toast(bad, 'err'); changePassword(oldP, newP).then(() => { ui.toast('Mot de passe modifié'); setOldP(''); setNewP(''); }).catch((e) => ui.toast(e.message, 'err')); }}>Changer le mot de passe</Button>
        <div className="rounded-lg bg-rose-50 p-3 dark:bg-rose-500/10">
          <p className="text-xs text-rose-700 dark:text-rose-300">Supprimer le compte efface toutes les données stockées sur le serveur. Les données de cet appareil sont conservées.</p>
          <Button size="sm" className="mt-2" variant="danger" icon={<Trash2 size={14} />} onClick={async () => {
            const pwd = oldP;
            if (!pwd) return ui.toast('Saisis ton mot de passe actuel ci-dessus', 'err');
            if (!(await ui.confirm({ title: 'Supprimer le compte de synchronisation ?', danger: true, typed: 'SUPPRIMER', text: 'Irréversible côté serveur.' }))) return;
            try { await api('/auth/account/', { method: 'DELETE', body: JSON.stringify({ password: await passwordProof(pwd) }) }); await disconnect(false); ui.toast('Compte supprimé'); } catch (e) { ui.toast((e as Error).message, 'err'); }
          }}>Supprimer le compte</Button>
        </div>
      </div>
    </Card>
  );
}

function BioRow({ kind }: { kind: 'code' | 'phrase' }) {
  const ui = useUI();
  const [on, setOn] = useState(false);
  const [ready, setReady] = useState<BioReady>('unsupported');
  const [phrase, setPhrase] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { bioReady().then(setReady); hasBiometric().then(setOn); }, []);
  if (ready !== 'ready' && !on) return null;
  return (
    <div className="space-y-2 rounded-lg bg-slate-50 p-3 dark:bg-slate-800/50">
      <div className="flex items-center justify-between"><span>Empreinte ou visage</span><Badge tone={on ? 'green' : 'slate'}>{on ? 'Activé sur ce téléphone' : 'Inactif'}</Badge></div>
      <p className="text-xs text-slate-500">Ouvre FinPilot sans taper ton {kind === 'code' ? 'code' : 'ta phrase'}. Fonctionne seulement sur ce téléphone.</p>
      {on
        ? <Button size="sm" variant="ghost" disabled={busy} onClick={async () => { setBusy(true); try { await clearBiometric(); setOn(false); ui.toast('Empreinte retirée de ce téléphone'); } finally { setBusy(false); } }}>Retirer de ce téléphone</Button>
        : <div className="flex flex-wrap gap-2"><SecretInput placeholder={kind === 'code' ? 'Ton code' : 'Ta phrase'} inputMode={kind === 'code' ? 'numeric' : undefined} value={phrase} onChange={(e) => setPhrase(e.target.value)} className="min-w-48 flex-1" /><Button size="sm" disabled={busy || !phrase} onClick={async () => { setBusy(true); try { await unlockVault(phrase); await enrollPhrases({ vault: phrase }); setOn(true); setPhrase(''); ui.toast('Empreinte activée'); } catch (e) { ui.toast((e as Error).message, 'err'); } finally { setBusy(false); } }}>Activer</Button></div>}
    </div>
  );
}

export function VaultCard() {
  const ui = useUI();
  const [p1, setP1] = useState('');
  const [p2, setP2] = useState('');
  const [busy, setBusy] = useState(false);
  const [kind, setKind] = useState<'code' | 'phrase'>('code');
  useEffect(() => { vaultKind().then((k) => setKind(k ?? 'phrase')); }, []);
  const run = async (fn: () => Promise<unknown>, ok: string) => { setBusy(true); try { await fn(); ui.toast(ok); setP1(''); setP2(''); } catch (e) { ui.toast((e as Error).message === 'Phrase secrète incorrecte.' && kind === 'code' ? 'Code actuel incorrect.' : (e as Error).message, 'err'); } finally { setBusy(false); } };
  const change = (to: 'code' | 'phrase') => run(async () => { await changeVaultPass(p1, p2, to); setKind(to); if (await hasBiometric()) await rememberMore({ vault: p2 }); }, to === 'code' ? 'Code modifié' : 'Phrase modifiée');
  return (
    <Card title={<span className="flex items-center gap-2"><KeyRound size={16} />{kind === 'code' ? 'Mon code secret' : 'Ma phrase secrète'}</span>} subtitle="Il ouvre FinPilot sur ce téléphone et chiffre tes données. Il n'est jamais envoyé.">
      <div className="space-y-3 text-sm">
        <BioRow kind={kind} />
        <div className="grid gap-2 sm:grid-cols-2">
          <SecretInput placeholder={kind === 'code' ? 'Code actuel' : 'Phrase actuelle'} inputMode={kind === 'code' ? 'numeric' : undefined} value={p1} onChange={(e) => setP1(e.target.value)} autoComplete="current-password" />
          <SecretInput placeholder={kind === 'code' ? 'Nouveau code (6 chiffres)' : 'Nouvelle phrase ou code à 6 chiffres'} inputMode={kind === 'code' ? 'numeric' : undefined} value={p2} onChange={(e) => setP2(e.target.value)} autoComplete="new-password" />
        </div>
        <div className="flex flex-wrap gap-2">
          {kind === 'code'
            ? <Button disabled={busy || !p1 || !p2} onClick={() => change('code')}>Changer mon code</Button>
            : <>
                <Button disabled={busy || !p1 || !p2} onClick={() => change(/^\d{6}$/.test(p2) ? 'code' : 'phrase')}>{/^\d{6}$/.test(p2) ? 'Passer au code à 6 chiffres' : 'Changer ma phrase'}</Button>
              </>}
          <Button variant="ghost" icon={<Lock size={15} />} onClick={() => lockVault()}>Verrouiller maintenant</Button>
        </div>
      </div>
    </Card>
  );
}
