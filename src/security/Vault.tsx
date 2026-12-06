import { useEffect, useRef, useState, type InputHTMLAttributes, type ReactNode } from 'react';
import { Delete, Fingerprint } from 'lucide-react';
import { checkCode, checkPassphrase, enableVault, initKeys, lockVault, onVaultLock, unlockVault, vaultDelay, vaultKind, type VaultBoot } from '../db/vault';
import { bioReady, enrollPhrases, hasBiometric, readPhrases } from './biometric';
import { refreshRates } from '../db/rates';
import { db } from '../db/db';
import { activeProfile, createProfile, switchTo } from '../db/profiles';
import { PinScreen } from './Lock';
import logoMark from '../assets/logo-mark.webp';

/** Avant toute lecture : le coffre est obligatoire. Sans code (ou phrase), la clé n'existe pas sur le disque. */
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
  if (state === 'loading') return <div className="flex h-full items-center justify-center text-sm text-slate-500">Ouverture de FinPilot…</div>;
  if (state === 'error') return <div className="p-8 text-sm text-rose-600">Impossible d'ouvrir les données de ce téléphone : {err}</div>;
  if (state === 'setup' || state === 'migrate') return <Setup migrate={state === 'migrate'} onDone={opened} />;
  if (state === 'locked') return <Unlock onDone={opened} />;
  if (state === 'pin') return <PinScreen onUnlock={() => setState('ready')} onGiveUp={() => { lockVault(); }} />;
  return <>{children}</>;
}

// ---------------------------------------------------------------- présentation commune
function Screen({ title, text, children }: { title: string; text?: ReactNode; children: ReactNode }) {
  return (
    <div className="flex min-h-full flex-col items-center justify-center bg-[#f5f5f0] px-6 py-10 text-slate-900">
      <div className="w-full max-w-sm">
        <div className="flex flex-col items-center text-center">
          <img src={logoMark} alt="FinPilot" className="h-16 w-16 rounded-2xl bg-white p-1.5 shadow-sm" />
          <h1 className="mt-5 text-2xl font-extrabold tracking-tight">{title}</h1>
          {text && <p className="mt-2 text-sm text-slate-500">{text}</p>}
        </div>
        <div className="mt-6">{children}</div>
      </div>
    </div>
  );
}

/** Six points et un pavé numérique, comme une application bancaire. Le clavier de l'ordinateur marche aussi. */
function CodePad({ onComplete, busy, error, shakeKey }: { onComplete: (code: string) => void; busy?: boolean; error?: string; shakeKey?: number }) {
  const [code, setCode] = useState('');
  const done = useRef(onComplete);
  done.current = onComplete;
  useEffect(() => { setCode(''); }, [shakeKey]);
  const press = (d: string) => setCode((c) => {
    if (busy) return c;
    const next = d === 'del' ? c.slice(0, -1) : c.length < 6 ? c + d : c;
    if (next.length === 6 && c.length === 5) setTimeout(() => done.current(next), 120);
    return next;
  });
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (/^\d$/.test(e.key)) press(e.key); else if (e.key === 'Backspace') press('del'); };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  });
  return (
    <div>
      <div className="flex justify-center gap-3" aria-label={`${code.length} chiffre(s) sur 6`}>
        {Array.from({ length: 6 }, (_, i) => <span key={i} className={`h-4 w-4 rounded-full transition ${i < code.length ? 'scale-110 bg-brand-600' : 'bg-slate-300'}`} />)}
      </div>
      <p className={`mt-3 min-h-5 text-center text-sm ${error ? 'text-rose-600' : 'text-slate-400'}`}>{busy ? 'Vérification…' : error}</p>
      <div className="mx-auto mt-3 grid max-w-[18rem] grid-cols-3 gap-3">
        {['1', '2', '3', '4', '5', '6', '7', '8', '9', '', '0', 'del'].map((d, i) => d === ''
          ? <span key={i} />
          : <button key={i} type="button" disabled={busy} onClick={() => press(d)} aria-label={d === 'del' ? 'Effacer' : d}
              className={`flex h-16 items-center justify-center rounded-2xl text-2xl font-bold transition active:scale-95 disabled:opacity-50 ${d === 'del' ? 'text-slate-500' : 'bg-white shadow-sm ring-1 ring-slate-200/70'}`}>
              {d === 'del' ? <Delete size={24} /> : d}
            </button>)}
      </div>
    </div>
  );
}

function SecretField(p: InputHTMLAttributes<HTMLInputElement>) {
  const [show, setShow] = useState(false);
  return (
    <div className="relative">
      <input {...p} type={show ? 'text' : 'password'} spellCheck={false} autoCapitalize="off" className="w-full rounded-2xl bg-white px-4 py-3.5 pr-24 text-base shadow-sm outline-none ring-1 ring-slate-200 focus:ring-2 focus:ring-brand-500" />
      <button type="button" tabIndex={-1} onMouseDown={(e) => e.preventDefault()} onClick={() => setShow((v) => !v)} className="absolute inset-y-0 right-4 text-xs font-semibold text-slate-500">{show ? 'Masquer' : 'Afficher'}</button>
    </div>
  );
}
const primary = 'w-full rounded-2xl bg-brand-600 py-3.5 font-bold text-white shadow-sm transition active:scale-[.99] disabled:opacity-40';
const linkBtn = 'w-full py-2 text-center text-sm font-semibold text-brand-700';

// ---------------------------------------------------------------- première ouverture
function Setup({ migrate, onDone }: { migrate: boolean; onDone: () => Promise<void> }) {
  const [first, setFirst] = useState<string | null>(null);
  const [err, setErr] = useState('');
  const [shake, setShake] = useState(0);
  const [busy, setBusy] = useState(false);
  const [bio, setBio] = useState(false);
  const [useBio, setUseBio] = useState(true);
  const [phrase, setPhrase] = useState(false);
  useEffect(() => { bioReady().then((r) => setBio(r === 'ready')); }, []);
  const fail = (m: string) => { setErr(m); setShake((n) => n + 1); };
  async function finish(secret: string, kind: 'code' | 'phrase') {
    setBusy(true);
    try {
      await enableVault(secret, kind);
      if (bio && useBio) await enrollPhrases({ vault: secret }).catch(() => {});
      await onDone();
    } catch (x) { fail((x as Error).message); setFirst(null); } finally { setBusy(false); }
  }
  if (phrase) return <PhraseSetup migrate={migrate} onBack={() => setPhrase(false)} onSubmit={(p) => finish(p, 'phrase')} />;
  return (
    <Screen
      title={first === null ? (migrate ? 'Protège tes données' : 'Choisis ton code secret') : 'Confirme ton code'}
      text={first === null ? '6 chiffres pour ouvrir FinPilot sur ce téléphone. Tes données sont chiffrées avec.' : 'Tape le même code une deuxième fois.'}>
      <CodePad busy={busy} error={err} shakeKey={shake} onComplete={(c) => {
        if (first === null) { const why = checkCode(c); if (why) return fail(why); setErr(''); setFirst(c); setShake((n) => n + 1); return; }
        if (c !== first) { setFirst(null); return fail('Les deux codes sont différents. Recommence.'); }
        void finish(c, 'code');
      }} />
      {bio && <label className="mt-6 flex items-center justify-center gap-2 text-sm text-slate-600"><input type="checkbox" checked={useBio} onChange={(e) => setUseBio(e.target.checked)} className="h-4 w-4 accent-brand-600" />Ouvrir ensuite avec mon empreinte ou mon visage</label>}
      <p className="mt-6 text-center text-xs text-slate-400">Retiens bien ce code : sans lui, les données de ce téléphone ne peuvent pas être ouvertes. Avec un compte en ligne, tu les retrouves quand même.</p>
      <button type="button" className={`${linkBtn} mt-2 text-slate-500`} onClick={() => setPhrase(true)}>Je préfère une phrase secrète</button>
    </Screen>
  );
}

function PhraseSetup({ migrate, onBack, onSubmit }: { migrate: boolean; onBack: () => void; onSubmit: (p: string) => Promise<void> }) {
  const [a, setA] = useState('');
  const [b, setB] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <Screen title={migrate ? 'Protège tes données' : 'Choisis ta phrase secrète'} text="Plus longue qu'un code, donc encore plus sûre. Au moins 10 caractères, avec un espace, un chiffre ou un symbole.">
      <form className="space-y-3" onSubmit={async (e) => {
        e.preventDefault();
        if (a !== b) return setErr('Les deux saisies diffèrent.');
        const why = checkPassphrase(a); if (why) return setErr(why);
        setBusy(true); setErr('');
        try { await onSubmit(a); } catch (x) { setErr((x as Error).message); } finally { setBusy(false); }
      }}>
        <SecretField autoFocus autoComplete="new-password" value={a} onChange={(e) => setA(e.target.value)} placeholder="Phrase secrète" />
        <SecretField autoComplete="new-password" value={b} onChange={(e) => setB(e.target.value)} placeholder="Confirmation" />
        {err && <p className="text-sm text-rose-600">{err}</p>}
        <button disabled={busy || !a || !b} className={primary}>{busy ? 'Chiffrement…' : 'Continuer'}</button>
        <button type="button" className={linkBtn} onClick={onBack}>Utiliser plutôt un code à 6 chiffres</button>
      </form>
    </Screen>
  );
}

// ---------------------------------------------------------------- réouverture
function Unlock({ onDone }: { onDone: () => Promise<void> }) {
  const [kind, setKind] = useState<'code' | 'phrase' | null>(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [wait, setWait] = useState(0);
  const [bio, setBio] = useState(false);
  const [shake, setShake] = useState(0);
  const [pass, setPass] = useState('');
  const [forgot, setForgot] = useState(false);
  const [linked] = useState(() => activeProfile().email || '');
  const [name] = useState(() => { const n = activeProfile().name; return n && n !== 'Mon profil' && n !== 'Nouveau' ? n : ''; });
  useEffect(() => { vaultKind().then((k) => setKind(k ?? 'phrase')); vaultDelay().then(setWait); hasBiometric().then(setBio); }, []);
  useEffect(() => { if (wait <= 0) return; const t = setTimeout(() => setWait((w) => w - 1), 1000); return () => clearTimeout(t); }, [wait]);
  async function tryOpen(secret: string) {
    if (busy || wait > 0) return;
    setBusy(true); setErr('');
    try { await unlockVault(secret); await onDone(); }
    catch (x) { setErr(kind === 'code' ? 'Code incorrect.' : (x as Error).message); setPass(''); setShake((n) => n + 1); setWait(await vaultDelay()); }
    finally { setBusy(false); }
  }
  async function withBio() {
    setBusy(true); setErr('');
    try { const s = await readPhrases(); if (!s.vault) throw new Error('Empreinte non enregistrée sur ce téléphone.'); await unlockVault(s.vault); await onDone(); }
    catch (x) { setErr((x as Error).message); } finally { setBusy(false); }
  }
  const freshStart = () => switchTo(createProfile('Nouveau').id);
  if (forgot) return (
    <Screen title={kind === 'code' ? 'Code oublié' : 'Phrase oubliée'} text={`Pour ta sécurité, personne ne peut retrouver ${kind === 'code' ? 'ton code' : 'ta phrase'}, pas même FinPilot.`}>
      <div className="space-y-3 rounded-3xl bg-white p-5 text-sm text-slate-600 shadow-sm">
        {linked
          ? <p>Ton compte en ligne garde une copie chiffrée de tes données. Repars de zéro sur ce téléphone, puis connecte-toi avec <b>{linked}</b> et ton mot de passe : tout revient.</p>
          : <p>Sans compte en ligne, les données de ce téléphone restent fermées. Tu peux repartir de zéro, ou restaurer une sauvegarde si tu en as une.</p>}
        <button type="button" className={primary} onClick={freshStart}>Repartir de zéro sur ce téléphone</button>
        <p className="text-xs text-slate-400">Les anciennes données restent sur le téléphone, toujours fermées. Si le code te revient, tu pourras les rouvrir.</p>
      </div>
      <button type="button" className={`${linkBtn} mt-3`} onClick={() => setForgot(false)}>Retour</button>
    </Screen>
  );
  const subtitle = wait > 0 ? `Trop d'essais. Réessaie dans ${wait} s.` : kind === 'code' ? 'Entre ton code secret' : 'Entre ta phrase secrète';
  return (
    <Screen title={name ? `Bonjour ${name}` : 'Bon retour'} text={subtitle}>
      {kind === 'code'
        ? <CodePad busy={busy || wait > 0} error={err} shakeKey={shake} onComplete={(c) => void tryOpen(c)} />
        : kind === 'phrase' && (
          <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); if (pass) void tryOpen(pass); }}>
            <SecretField autoFocus autoComplete="current-password" value={pass} onChange={(e) => setPass(e.target.value)} placeholder="Phrase secrète" />
            {err && <p className="text-sm text-rose-600">{err}</p>}
            <button disabled={busy || !pass || wait > 0} className={primary}>{busy ? 'Vérification…' : 'Ouvrir'}</button>
          </form>
        )}
      {bio && <button type="button" disabled={busy || wait > 0} onClick={withBio} className="mx-auto mt-5 flex items-center gap-2 rounded-2xl bg-white px-5 py-3 text-sm font-bold text-brand-700 shadow-sm ring-1 ring-slate-200/70 disabled:opacity-50"><Fingerprint size={20} />Empreinte ou visage</button>}
      <button type="button" className={`${linkBtn} mt-4`} onClick={() => setForgot(true)}>{kind === 'code' ? 'Code oublié ?' : 'Phrase oubliée ?'}</button>
      <button type="button" className={`${linkBtn} text-slate-500`} onClick={freshStart}>Une autre personne utilise ce téléphone</button>
    </Screen>
  );
}
