import React, { useState } from 'react';
import ReactDOM from 'react-dom/client';
import { HashRouter } from 'react-router-dom';
import '../index.css';
import { UIProvider, Button, Card, Field, Input } from '../ui/ui';
import Pilotage from '../pages/pilotage/Pilotage';
import { adminAccess, adminApi, rememberMfa, saveAdminSession } from './session';
import { AuthenticatorQr } from './Authenticator';

type Enroll = { access: string; secret: string; otpauth: string };

function Login({ onDone }: { onDone: () => void }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [needCode, setNeedCode] = useState(false);
  const [enroll, setEnroll] = useState<Enroll | null>(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr('');
    try {
      const r = await adminApi('/pilotage/login/', { method: 'POST', body: JSON.stringify({ username: email.trim().toLowerCase(), password, code }) });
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
      if (message.toLowerCase().includes('code')) setNeedCode(true);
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
      const r = await adminApi('/pilotage/mfa/confirm/', {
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
    <div className="flex min-h-full items-center justify-center bg-slate-950 px-4 py-10">
      <Card className="w-full max-w-md">
        <div className="mb-4">
          <div className="text-sm font-bold tracking-wide">FINPILOT</div>
          <h1 className="text-lg font-semibold">Portail d'administration</h1>
          <p className="mt-1 text-sm text-slate-500">Réservé aux personnes autorisées. Une application d'authentification est exigée.</p>
        </div>
        {enroll ? (
          <form onSubmit={activate} className="space-y-3">
            <p className="text-sm text-slate-600">Scanne ce code avec Google Authenticator, Microsoft Authenticator ou une autre application TOTP, puis saisis les 6 chiffres.</p>
            <AuthenticatorQr otpauth={enroll.otpauth} />
            <p className="break-all text-center font-mono text-xs text-slate-500">Saisie manuelle : {enroll.secret}</p>
            <Field label="Code à 6 chiffres"><Input inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value)} required /></Field>
            {err && <p className="text-sm text-rose-600">{err}</p>}
            <Button variant="primary" type="submit" disabled={busy}>{busy ? 'Vérification…' : 'Activer et entrer'}</Button>
          </form>
        ) : (
          <form onSubmit={submit} className="space-y-3">
            <Field label="Adresse"><Input type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required /></Field>
            <Field label="Mot de passe"><Input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required /></Field>
            {needCode && <Field label="Code d'authentification"><Input inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value)} placeholder="6 chiffres" required /></Field>}
            {err && <p className="text-sm text-rose-600">{err}</p>}
            <Button variant="primary" type="submit" disabled={busy}>{busy ? 'Connexion…' : 'Entrer dans le portail'}</Button>
          </form>
        )}
      </Card>
    </div>
  );
}

function Gate() {
  const [ok, setOk] = useState(!!adminAccess());
  if (!ok) return <Login onDone={() => setOk(true)} />;
  return <HashRouter><Pilotage /></HashRouter>;
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <UIProvider>
      <Gate />
    </UIProvider>
  </React.StrictMode>,
);
