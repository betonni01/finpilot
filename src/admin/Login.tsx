import React, { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Button, Field, Input } from '../ui/ui';
import logoMark from '../assets/logo-mark.webp';
import { adminApi, checkSession, clearAdminSession, onSessionEnd, publicApi, rememberMfa, saveAdminSession } from './session';
import { AuthenticatorQr } from './Authenticator';
import { Lock, ShieldCheck, WifiOff } from 'lucide-react';

type Enroll = { access: string; secret: string; otpauth: string };

export interface LoginCopy {
  endpoint: string; product: string; space: string; mark?: ReactNode; headline: ReactNode; bullets: { icon: ReactNode; text: string }[]; intro: string; footer: string;
}

/** Connexion d'un espace de l'équipe (administration ou service client) : mot de passe puis double vérification. */
export function TeamLogin({ onDone, copy, notice }: { onDone: () => void; copy: LoginCopy; notice?: string }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [needCode, setNeedCode] = useState(false);
  // Première activation de la double authentification : le mot de passe ne suffit pas, il faut la clé du serveur.
  const [enrollKey, setEnrollKey] = useState('');
  const [needKey, setNeedKey] = useState(false);
  const [enroll, setEnroll] = useState<Enroll | null>(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr('');
    try {
      const r = await publicApi(copy.endpoint, { method: 'POST', body: JSON.stringify({ username: email.trim().toLowerCase(), password, code, ...(enrollKey.trim() ? { enroll_key: enrollKey.trim() } : {}) }) });
      if (r.enrollment) {
        setEnroll({ access: r.access, secret: r.secret, otpauth: r.otpauth });
        setCode('');
        return;
      }
      saveAdminSession(r.access, r.refresh);
      if (r.mfa) rememberMfa(r.mfa);
      onDone();
    } catch (ex) {
      const message = (ex as Error).message;
      // Le serveur dit « code d'activation » (un code par compte) : à ne pas confondre avec le code à 6 chiffres.
      if ((ex as { code?: string }).code === 'enroll' || /activation/i.test(message)) setNeedKey(true);
      else if (message.toLowerCase().includes('code')) setNeedCode(true);
      setErr(message);
    } finally {
      setBusy(false);
    }
  };
  const activate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!enroll) return;
    setBusy(true);
    setErr('');
    try {
      const r = await publicApi('/pilotage/mfa/confirm/', {
        method: 'POST',
        body: JSON.stringify({ code }),
        headers: { Authorization: `Bearer ${enroll.access}` },
      });
      saveAdminSession(r.access, r.refresh);
      rememberMfa(r.token);
      onDone();
    } catch (ex) {
      setErr((ex as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="admin-root admin-login">
      <aside className="admin-login-side">
        <div className="admin-brand" style={{ padding: 0, height: 'auto' }}><span className="admin-mark">{copy.mark ?? <img src={logoMark} alt="" />}</span><div><strong>{copy.product}</strong><span>{copy.space}</span></div></div>
        <div>
          <h2>{copy.headline}</h2>
          <ul>{copy.bullets.map((b) => <li key={b.text}>{b.icon}{b.text}</li>)}</ul>
        </div>
        <footer>{copy.footer}</footer>
      </aside>
      <main className="admin-login-main">
      <div className="admin-login-card">
        <div className="admin-mark">{copy.mark ?? <img src={logoMark} alt="" />}</div>
        <h1>{enroll ? 'Active la double vérification' : 'Bon retour'}</h1>
        <p className="hint">{enroll ? 'Scanne le code, puis saisis les 6 chiffres.' : copy.intro}</p>
        {notice && !enroll && <p className="admin-notice">{notice}</p>}
        {enroll ? (
          <form onSubmit={activate} className="admin-form">
            <p className="admin-note">Google Authenticator, Microsoft Authenticator ou une autre application TOTP.</p>
            <AuthenticatorQr otpauth={enroll.otpauth} />
            <p className="admin-secret">Saisie manuelle : {enroll.secret}</p>
            <Field label="Code"><Input inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value)} placeholder="000000" required /></Field>
            {err && <p className="admin-error">{err}</p>}
            <Button variant="primary" type="submit" disabled={busy}>{busy ? 'Vérification…' : 'Activer et entrer'}</Button>
          </form>
        ) : (
          <form onSubmit={submit} className="admin-form">
            <Field label="E-mail ou téléphone"><Input type="text" inputMode="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required /></Field>
            <Field label="Mot de passe"><Input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required /></Field>
            {needKey && <Field label="Code d'activation (donné par ton administrateur)"><Input autoComplete="off" value={enrollKey} onChange={(e) => setEnrollKey(e.target.value)} required /></Field>}
            {needCode && <Field label="Code"><Input inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value)} placeholder="000000" required /></Field>}
            {err && <p className="admin-error">{err}</p>}
            <Button variant="primary" type="submit" disabled={busy}>{busy ? 'Connexion…' : 'Se connecter'}</Button>
          </form>
        )}
        <p className="admin-lock"><Lock />Connexion chiffrée, double vérification obligatoire.</p>
      </div>
      </main>
    </div>
  );
}

type GateState = { s: 'checking' } | { s: 'login'; notice?: string } | { s: 'mfa' } | { s: 'offline'; message: string } | { s: 'ready'; me: any };

/** Porte d'un espace de l'équipe : rien n'est affiché comme « connecté » tant que le serveur n'a pas reconnu la session.
 *  Une session perdue (ici ou dans un autre onglet) ramène à la connexion avec un message clair. */
export function TeamGate({ copy, mePath, mfaPath, children }: { copy: LoginCopy; mePath: string; mfaPath?: string; children: (me: any) => ReactNode }) {
  const [st, setSt] = useState<GateState>({ s: 'checking' });
  const check = useCallback(async () => {
    setSt({ s: 'checking' });
    const r = await checkSession(mePath);
    if (r.state === 'ok') setSt({ s: 'ready', me: r.me });
    else if (r.state === 'mfa' && mfaPath) setSt({ s: 'mfa' });
    else if (r.state === 'offline') setSt({ s: 'offline', message: r.message });
    // Session refusée par le serveur : session.ts l'a déjà fermée et a mis le message « expirée » ; sinon simple connexion.
    else setSt((p) => (p.s === 'login' ? p : { s: 'login' }));
  }, [mePath, mfaPath]);
  useEffect(() => { check(); }, [check]);
  useEffect(() => onSessionEnd((why) => setSt({ s: 'login', notice: why === 'expired' ? 'Ta session a expiré ou a été fermée. Reconnecte-toi pour continuer.' : undefined })), []);
  if (st.s === 'login') return <TeamLogin copy={copy} notice={st.notice} onDone={check} />;
  if (st.s === 'ready') return <>{children(st.me)}</>;
  return (
    <div className="admin-root admin-gate">
      <div className="admin-gate-card">
        <div className="admin-mark">{copy.mark ?? <img src={logoMark} alt="" />}</div>
        {st.s === 'checking' && <><h1>{copy.product}</h1><p className="hint">Vérification de la session…</p><div className="admin-gate-bar"><i /></div></>}
        {st.s === 'offline' && <><WifiOff className="admin-gate-ic" /><h1>Serveur injoignable</h1><p className="hint">Ta session est gardée. Le serveur se réveille peut-être : réessaie dans quelques secondes.</p><p className="admin-secret">{st.message}</p><Button variant="primary" onClick={check}>Réessayer</Button></>}
        {st.s === 'mfa' && mfaPath && <MfaAgain path={mfaPath} onDone={check} />}
      </div>
    </div>
  );
}

function MfaAgain({ path, onDone }: { path: string; onDone: () => void }) {
  const [code, setCode] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setErr('');
    try { const r = await adminApi(path, { method: 'POST', body: JSON.stringify({ code }) }); rememberMfa(r.token); onDone(); }
    catch (ex) { setErr((ex as Error).message); }
    finally { setBusy(false); }
  };
  return (
    <form onSubmit={submit} className="admin-form">
      <ShieldCheck className="admin-gate-ic" />
      <h1>Confirme ta session</h1>
      <p className="hint">Saisis le code à 6 chiffres de ton application d’authentification.</p>
      <Field label="Code"><Input inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value)} placeholder="000000" required /></Field>
      {err && <p className="admin-error">{err}</p>}
      <Button variant="primary" type="submit" disabled={busy}>{busy ? 'Vérification…' : 'Confirmer'}</Button>
      <button type="button" className="admin-link-btn" onClick={() => clearAdminSession()}>Se connecter avec un autre compte</button>
    </form>
  );
}
