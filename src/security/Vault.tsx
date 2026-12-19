import { useEffect, useRef, useState, type InputHTMLAttributes, type ReactNode } from 'react';
import { Delete, Eye, EyeOff, Fingerprint } from 'lucide-react';
import { checkCode, checkPassphrase, enableVault, initKeys, lockVault, onVaultLock, triesLeft, unlockVault, vaultDelay, vaultKind, type VaultBoot } from '../db/vault';
import { bioReady, enrollPhrases, hasBiometric, readPhrases } from './biometric';
import { refreshRates } from '../db/rates';
import { db } from '../db/db';
import { activeProfile, createProfile, switchTo } from '../db/profiles';
import { PinScreen } from './Lock';
import logoMark from '../assets/logo-mark.webp';
import { haptic } from '../ui/ui';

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
function Screen({ title, text, children, footer }: { title: string; text?: ReactNode; children: ReactNode; footer?: ReactNode }) {
  return (
    <div className="mx-auto flex min-h-full max-w-md flex-col bg-white text-slate-900 lg:my-8 lg:min-h-0 lg:overflow-hidden lg:rounded-[2rem] lg:shadow-xl">
      <div className="relative flex flex-col items-center overflow-hidden bg-linear-to-br from-brand-700 via-brand-600 to-emerald-400 px-7 pb-14 pt-[max(2.5rem,env(safe-area-inset-top))] text-center text-white">
        <span className="pointer-events-none absolute -bottom-24 -left-10 h-52 w-52 rounded-full bg-gold-300/25 blur-2xl" />
        <img src={logoMark} alt="FinPilot" className="relative h-14 w-14 rounded-2xl bg-white p-1.5 shadow-lg" />
        <h1 className="relative mt-5 text-[1.75rem] font-extrabold leading-tight tracking-tight">{title}</h1>
        <p className="relative mt-1 min-h-6 text-[15px] text-white/85">{text}</p>
      </div>
      <div className="relative -mt-8 flex flex-1 flex-col rounded-t-[2rem] bg-white px-6 pb-[max(1.5rem,env(safe-area-inset-bottom))] pt-8">
        {children}
        {footer && <div className="mt-auto flex flex-col items-center gap-1 pt-6">{footer}</div>}
      </div>
    </div>
  );
}

const ORDER = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0'];
/** Chiffres dans un ordre au hasard (tirage sûr), comme le clavier des banques en ligne. */
function shuffled(): string[] {
  const d = [...ORDER];
  const r = crypto.getRandomValues(new Uint32Array(d.length));
  for (let i = d.length - 1; i > 0; i--) { const j = r[i] % (i + 1); [d[i], d[j]] = [d[j], d[i]]; }
  return d;
}

/** Six points et un pavé numérique, comme une application bancaire. Le clavier de l'ordinateur marche aussi.
 * mix : chiffres mélangés à chaque affichage et après chaque erreur (on ne devine pas le code d'après les gestes ou les traces sur l'écran). */
function CodePad({ onComplete, busy, locked, error, shakeKey, mix }: { onComplete: (code: string) => void; busy?: boolean; locked?: boolean; error?: string; shakeKey?: number; mix?: boolean }) {
  const off = busy || locked;
  const [code, setCode] = useState('');
  const [keys, setKeys] = useState(() => (mix ? shuffled() : ORDER));
  useEffect(() => { if (mix) setKeys(shuffled()); }, [shakeKey, mix]);
  const done = useRef(onComplete);
  done.current = onComplete;
  const cur = useRef('');
  useEffect(() => { cur.current = ''; setCode(''); }, [shakeKey]);
  // L'envoi part hors de la mise à jour d'état : un seul essai par code saisi, même quand React rejoue la mise à jour.
  const press = (d: string) => {
    haptic();
    const c = cur.current;
    if (off) return;
    const next = d === 'del' ? c.slice(0, -1) : c.length < 6 ? c + d : c;
    cur.current = next;
    setCode(next);
    if (next.length === 6 && c.length === 5) setTimeout(() => done.current(next), 120);
  };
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
      <p className={`mt-3 min-h-5 text-center text-sm ${error ? 'text-rose-600' : 'text-slate-500'}`}>{busy ? 'Vérification…' : locked ? 'Pause de sécurité après 3 erreurs.' : error}</p>
      <div className="mx-auto mt-4 grid w-full max-w-[17.5rem] grid-cols-3 gap-x-5 gap-y-3">
        {[...keys.slice(0, 9), '', keys[9], 'del'].map((d, i) => d === ''
          ? <span key={i} />
          : <button key={i} type="button" disabled={off} onClick={() => press(d)} aria-label={d === 'del' ? 'Effacer' : d}
              className={`flex aspect-[1.25] items-center justify-center rounded-2xl text-2xl font-bold transition active:scale-95 disabled:opacity-50 ${d === 'del' ? 'text-slate-500' : 'bg-slate-50 ring-1 ring-slate-200/80 active:bg-brand-50'}`}>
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
      <input {...p} type={show ? 'text' : 'password'} spellCheck={false} autoCapitalize="off" className="h-14 w-full rounded-2xl bg-slate-50 px-4 pr-12 text-base outline-none ring-1 ring-slate-200 focus:ring-2 focus:ring-brand-500" />
      <button type="button" tabIndex={-1} onMouseDown={(e) => e.preventDefault()} onClick={() => setShow((v) => !v)} className="absolute inset-y-0 right-0 flex w-12 items-center justify-center text-slate-500" aria-label={show ? 'Masquer' : 'Afficher'}>{show ? <EyeOff size={18} /> : <Eye size={18} />}</button>
    </div>
  );
}
const primary = 'h-14 w-full rounded-2xl bg-linear-to-r from-brand-600 to-brand-500 font-bold text-white shadow-lg shadow-brand-600/30 transition active:scale-[.99] disabled:opacity-40';
const linkBtn = 'w-full py-2 text-center text-sm font-semibold text-brand-700';

export type Intent = 'new' | 'join';
const INTENT_KEY = 'fp-login-intent';
/** Ce que la personne a choisi sur l'écran de bienvenue : l'écran du compte s'ouvre ensuite sur le bon onglet. */
export function loginIntent(): Intent | null { try { const v = localStorage.getItem(INTENT_KEY); return v === 'new' || v === 'join' ? v : null; } catch { return null; } }
export function setLoginIntent(v: Intent | null) { try { if (v) localStorage.setItem(INTENT_KEY, v); else localStorage.removeItem(INTENT_KEY); } catch { /* stockage indisponible */ } }

function Welcome({ onPick }: { onPick: (i: Intent) => void }) {
  return (
    <Screen title="Bienvenue sur FinPilot" text="Ton argent, enfin clair.">
      <div className="space-y-3">
        <button type="button" className={primary} onClick={() => onPick('new')}>Je crée mon compte</button>
        <button type="button" className="h-14 w-full rounded-2xl bg-slate-100 font-bold text-slate-900 transition active:scale-[.99]" onClick={() => onPick('join')}>J'ai déjà un compte</button>
      </div>
      <ol className="mt-8 space-y-3 text-sm text-slate-600">
        <li className="flex gap-3"><span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-brand-50 text-xs font-bold text-brand-700">1</span>Un code à 6 chiffres pour protéger ce téléphone</li>
        <li className="flex gap-3"><span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-brand-50 text-xs font-bold text-brand-700">2</span>Ton numéro et un mot de passe pour ton compte</li>
      </ol>
    </Screen>
  );
}

// ---------------------------------------------------------------- première ouverture
function Setup({ migrate, onDone }: { migrate: boolean; onDone: () => Promise<void> }) {
  const [first, setFirst] = useState<string | null>(null);
  const [err, setErr] = useState('');
  const [shake, setShake] = useState(0);
  const [busy, setBusy] = useState(false);
  const [bio, setBio] = useState(false);
  const [useBio, setUseBio] = useState(true);
  const [phrase, setPhrase] = useState(false);
  // Première ouverture : on dit d'abord ce qui va se passer (compte à créer ou à retrouver), puis le code protège le téléphone.
  const [intent, setIntent] = useState<Intent | null>(() => (migrate ? 'join' : null));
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
  if (!intent) return <Welcome onPick={(i) => { setIntent(i); setLoginIntent(i); }} />;
  return (
    <Screen
      title={first === null ? 'Protège ce téléphone' : 'Confirme ton code'}
      text={first === null ? (migrate ? 'Choisis un code à 6 chiffres pour ouvrir FinPilot' : 'Étape 1 sur 2 : choisis un code à 6 chiffres') : 'Tape le même code encore une fois'}
      footer={<>
        {!migrate && first === null && <p className="px-2 text-center text-xs text-slate-500">Tu taperas ce code pour ouvrir FinPilot, comme le code de ta carte SIM. Il reste sur ce téléphone.</p>}
        {!migrate && <button type="button" className={`${linkBtn} text-xs text-slate-500`} onClick={() => { setFirst(null); setErr(''); setIntent(null); }}>Retour</button>}
        {bio && <label className="flex items-center justify-center gap-2 text-sm text-slate-600"><input type="checkbox" checked={useBio} onChange={(e) => setUseBio(e.target.checked)} className="h-4 w-4 accent-brand-600" />Utiliser aussi mon empreinte</label>}
        <button type="button" className={`${linkBtn} text-xs text-slate-500`} onClick={() => setPhrase(true)}>Plutôt une phrase secrète</button>
      </>}>
      <CodePad busy={busy} error={err} shakeKey={shake} onComplete={(c) => {
        if (first === null) { const why = checkCode(c); if (why) return fail(why); setErr(''); setFirst(c); setShake((n) => n + 1); return; }
        if (c !== first) { setFirst(null); return fail('Les deux codes sont différents. Recommence.'); }
        void finish(c, 'code');
      }} />
    </Screen>
  );
}

function PhraseSetup({ migrate, onBack, onSubmit }: { migrate: boolean; onBack: () => void; onSubmit: (p: string) => Promise<void> }) {
  const [a, setA] = useState('');
  const [b, setB] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <Screen title="Choisis ta phrase" text="10 caractères minimum, avec un chiffre ou un espace">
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
        <button type="button" className={linkBtn} onClick={onBack}>Plutôt un code à 6 chiffres</button>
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
    catch (x) {
      const left = await triesLeft();
      const base = kind === 'code' ? 'Code incorrect.' : (x as Error).message;
      setErr(left > 0 ? `${base} Encore ${left} essai${left > 1 ? 's' : ''} avant une pause.` : base);
      setPass(''); setShake((n) => n + 1); setWait(await vaultDelay());
    }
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
      <div className="space-y-3 text-sm text-slate-600">
        {linked
          ? <p>Ton compte en ligne garde une copie chiffrée de tes données. Repars de zéro sur ce téléphone, puis connecte-toi avec <b>{linked}</b> et ton mot de passe : tout revient.</p>
          : <p>Sans compte en ligne, les données de ce téléphone restent fermées. Tu peux repartir de zéro, ou restaurer une sauvegarde si tu en as une.</p>}
        <button type="button" className={primary} onClick={freshStart}>Repartir de zéro sur ce téléphone</button>
        <p className="text-xs text-slate-500">Les anciennes données restent sur le téléphone, toujours fermées. Si le code te revient, tu pourras les rouvrir.</p>
      </div>
      <button type="button" className={`${linkBtn} mt-3`} onClick={() => setForgot(false)}>Retour</button>
    </Screen>
  );
  const subtitle = wait > 0 ? `Réessaie dans ${wait} s` : kind === 'code' ? 'Ton code' : 'Ta phrase secrète';
  return (
    <Screen title={name ? `Bonjour ${name}` : 'Bon retour'} text={subtitle} footer={<>
      <button type="button" className={linkBtn} onClick={() => setForgot(true)}>{kind === 'code' ? 'Code oublié ?' : 'Phrase oubliée ?'}</button>
      <button type="button" className={`${linkBtn} py-1 text-xs text-slate-500`} onClick={freshStart}>Changer de personne</button>
    </>}>
      {kind === 'code'
        ? <CodePad busy={busy} locked={wait > 0} error={err} shakeKey={shake} onComplete={(c) => void tryOpen(c)} />
        : kind === 'phrase' && (
          <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); if (pass) void tryOpen(pass); }}>
            <SecretField autoFocus autoComplete="current-password" value={pass} onChange={(e) => setPass(e.target.value)} placeholder="Phrase secrète" />
            {err && <p className="text-sm text-rose-600">{err}</p>}
            <button disabled={busy || !pass || wait > 0} className={primary}>{busy ? 'Vérification…' : 'Ouvrir'}</button>
          </form>
        )}
      {bio && <button type="button" disabled={busy || wait > 0} onClick={withBio} className="mx-auto mt-5 flex items-center gap-2 rounded-2xl bg-brand-50 px-5 py-3 text-sm font-bold text-brand-700 disabled:opacity-50"><Fingerprint size={20} />Empreinte</button>}
    </Screen>
  );
}
