import { useEffect, useState, type InputHTMLAttributes, type ReactNode } from 'react';
import { KeyRound } from 'lucide-react';
import { checkPassphrase, enableVault, initKeys, lockVault, onVaultLock, unlockVault, vaultDelay, type VaultBoot } from '../db/vault';
import { HELLO_HELP, bioReady, enrollPhrases, hasBiometric, readPhrases, type BioReady } from './biometric';
import { refreshRates } from '../db/rates';
import { db } from '../db/db';
import { activeProfile, createProfile, switchTo } from '../db/profiles';
import { PinScreen } from './Lock';

/** Avant toute lecture : le coffre est obligatoire. Sans phrase secrète, la clé n'existe pas sur le disque. */
export function VaultGate({ children }: { children: ReactNode }) {
  const [state, setState] = useState<VaultBoot | 'loading' | 'pin' | 'error'>('loading');
  const [err, setErr] = useState('');
  useEffect(() => { initKeys().then(setState).catch((e) => { setErr(String(e?.message ?? e)); setState('error'); }); }, []);
  useEffect(() => onVaultLock(() => setState('locked')), []);
  useEffect(() => { if (state === 'ready') refreshRates().catch(() => {}); }, [state]);
  const opened = async () => {
    const s = await db.settings.get('main');
    setState(s?.pinHash ? 'pin' : 'ready');
  };
  if (state === 'loading') return <div className="flex h-full items-center justify-center text-sm text-slate-500">Ouverture de FINPILOT…</div>;
  if (state === 'error') return <div className="p-8 text-sm text-rose-600">Impossible d'ouvrir la base locale : {err}</div>;
  if (state === 'setup' || state === 'migrate') return <Setup migrate={state === 'migrate'} onDone={opened} />;
  if (state === 'locked') return <Unlock onDone={opened} />;
  if (state === 'pin') return <PinScreen onUnlock={() => setState('ready')} onGiveUp={() => { lockVault(); }} />;
  return <>{children}</>;
}

function SecretField(p: InputHTMLAttributes<HTMLInputElement>) {
  const [show, setShow] = useState(true);
  return (
    <div className="relative">
      <input {...p} type={show ? 'text' : 'password'} spellCheck={false} autoCapitalize="off" className="h-12 w-full rounded-xl bg-slate-800 px-4 pr-24 text-base text-white outline-none ring-emerald-400 focus:ring-2" />
      <button type="button" tabIndex={-1} onMouseDown={(e) => e.preventDefault()} onClick={() => setShow((v) => !v)} className="absolute inset-y-0 right-3 text-xs font-medium text-slate-300">{show ? 'Masquer' : 'Afficher'}</button>
    </div>
  );
}

function PhraseForm({ title, text, submitLabel, extra, onSubmit }: { title: string; text: string; submitLabel: string; extra?: ReactNode; onSubmit: (pass: string) => Promise<void> }) {
  const [a, setA] = useState('');
  const [b, setB] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  async function go(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    if (a !== b) { setErr('Les deux saisies diffèrent.'); return; }
    const why = checkPassphrase(a);
    if (why) { setErr(why); return; }
    setBusy(true); setErr('');
    try { await onSubmit(a); }
    catch (x) { setErr((x as Error).message); }
    finally { setBusy(false); }
  }
  return (
    <div className="flex min-h-full flex-col items-center justify-center bg-slate-950 px-6 text-white">
      <form onSubmit={go} className="w-full max-w-sm space-y-4">
        <div className="flex flex-col items-center gap-2 text-center"><div className="rounded-2xl bg-slate-800 p-3"><KeyRound className="text-emerald-400" /></div><h1 className="text-lg font-semibold">{title}</h1><p className="text-sm text-slate-400">{text}</p></div>
        <SecretField autoFocus autoComplete="new-password" value={a} onChange={(e) => setA(e.target.value)} placeholder="Phrase secrète" />
        <SecretField autoComplete="new-password" value={b} onChange={(e) => setB(e.target.value)} placeholder="Confirmation" />
        {extra}
        {err && <p className="text-sm text-rose-400">{err}</p>}
        <button disabled={busy || !a || !b} className="h-12 w-full rounded-xl bg-emerald-500 font-semibold text-slate-950 disabled:opacity-40">{busy ? 'Chiffrement…' : submitLabel}</button>
        <p className="text-center text-xs text-slate-500">Au moins 10 caractères, avec un espace, un chiffre ou un symbole. Phrase oubliée : les données de cet appareil sont irrécupérables.</p>
      </form>
    </div>
  );
}

function Setup({ migrate, onDone }: { migrate: boolean; onDone: () => Promise<void> }) {
  const [remember, setRemember] = useState(false);
  const [ready, setReady] = useState<BioReady>('unsupported');
  useEffect(() => { bioReady().then(setReady); }, []);
  return (
    <PhraseForm
      title={migrate ? 'Protège tes données' : 'Crée ton coffre'}
      text={migrate
        ? 'Des données sont déjà sur cet appareil, avec la clé en clair. Choisis une phrase secrète : elles seront chiffrées, et la clé en clair sera effacée.'
        : 'Choisis la phrase de ce téléphone. Juste après, tu pourras créer un compte ou en rejoindre un. La phrase n\'est pas le mot de passe du compte.'}
      submitLabel={migrate ? 'Chiffrer maintenant' : 'Créer le coffre'}
      extra={ready === 'ready'
        ? <label className="flex items-start gap-2 text-left text-sm text-slate-300"><input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} className="mt-1" /><span>Sur cet appareil, rouvrir ensuite avec le visage ou l'empreinte</span></label>
        : ready === 'no-hello' ? <p className="text-left text-xs text-amber-300">{HELLO_HELP}</p> : undefined}
      onSubmit={async (pass) => { await enableVault(pass); if (remember) await enrollPhrases({ vault: pass }); await onDone(); }}
    />
  );
}

function Unlock({ onDone }: { onDone: () => Promise<void> }) {
  const [pass, setPass] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [wait, setWait] = useState(0);
  const [bio, setBio] = useState(false);
  const [ready, setReady] = useState<BioReady>('unsupported');
  const [remember, setRemember] = useState(false);
  const [linked] = useState(() => activeProfile().email || '');
  useEffect(() => { vaultDelay().then(setWait); hasBiometric().then(setBio); bioReady().then(setReady); }, []);
  function freshStart() {
    const p = createProfile('Nouveau');
    switchTo(p.id);
  }
  useEffect(() => { if (wait <= 0) return; const t = setTimeout(() => setWait((w) => w - 1), 1000); return () => clearTimeout(t); }, [wait]);
  async function go(e: React.FormEvent) {
    e.preventDefault();
    if (!pass || busy || wait > 0) return;
    setBusy(true); setErr('');
    try { await unlockVault(pass); if (remember) await enrollPhrases({ vault: pass }); await onDone(); }
    catch (x) { setErr((x as Error).message); setPass(''); const d = await vaultDelay(); setWait(d); }
    finally { setBusy(false); }
  }
  return (
    <div className="flex min-h-full flex-col items-center justify-center bg-slate-950 px-6 text-white">
      <form onSubmit={go} className="w-full max-w-sm space-y-4">
        <div className="flex flex-col items-center gap-2 text-center"><div className="rounded-2xl bg-slate-800 p-3"><KeyRound className="text-emerald-400" /></div><h1 className="text-lg font-semibold">{linked ? 'Coffre FINPILOT' : 'Pas encore de compte'}</h1><p className="text-sm text-slate-400">{wait > 0 ? `Trop d'essais. Réessaie dans ${wait} s.` : linked ? `Ce téléphone a déjà un coffre pour ${linked}. Saisis sa phrase pour l'ouvrir.` : 'Ce téléphone a déjà un coffre local, sans compte. Pour créer un compte, ouvre un coffre neuf. L\'ancien reste sur le téléphone.'}</p></div>
        {!linked && <button type="button" onClick={freshStart} className="h-12 w-full rounded-xl bg-emerald-500 font-semibold text-slate-950">Créer un compte</button>}
        <SecretField autoFocus={!!linked} autoComplete="current-password" value={pass} onChange={(e) => setPass(e.target.value)} placeholder={linked ? 'Phrase secrète' : 'Phrase du coffre déjà créé'} />
        {err && <p className="text-sm text-rose-400">{err}</p>}
        {bio && <button type="button" disabled={busy || wait > 0} onClick={async () => { setBusy(true); setErr(''); try { const s = await readPhrases(); if (!s.vault) throw new Error('La phrase du coffre n\'est pas retenue sur cet appareil.'); await unlockVault(s.vault); await onDone(); } catch (x) { setErr((x as Error).message); } finally { setBusy(false); } }} className="h-12 w-full rounded-xl bg-slate-800 font-semibold ring-1 ring-slate-700">Visage ou empreinte</button>}
        {!bio && ready === 'ready' && <label className="flex items-start gap-2 text-left text-sm text-slate-300"><input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} className="mt-1" /><span>La prochaine fois, visage ou empreinte sur cet appareil</span></label>}
        {!bio && ready === 'no-hello' && <p className="text-left text-xs text-amber-300">{HELLO_HELP}</p>}
        <button disabled={busy || !pass || wait > 0} className={`h-12 w-full rounded-xl font-semibold disabled:opacity-40 ${linked ? 'bg-emerald-500 text-slate-950' : 'bg-slate-800 text-white ring-1 ring-slate-700'}`}>{busy ? 'Vérification…' : 'Déverrouiller'}</button>
        {linked && <button type="button" onClick={freshStart} className="w-full text-center text-sm text-slate-300 underline">Nouveau coffre pour une autre personne</button>}
        <p className="text-center text-xs text-slate-500">{linked ? 'Phrase oubliée : les données de cet appareil sont irrécupérables. Restaure une sauvegarde chiffrée, ou resynchronise depuis ton compte avec la même phrase de synchronisation.' : 'Créer un compte n\'efface pas le coffre déjà présent : il est gardé à part sur ce téléphone.'}</p>
      </form>
    </div>
  );
}
