import React, { useState } from 'react';
import ReactDOM from 'react-dom/client';
import { HashRouter } from 'react-router-dom';
import '../index.css';
import './admin.css';
import { UIProvider, Button, Field, Input } from '../ui/ui';
import Pilotage from './Pilotage';
import logoMark from '../assets/logo-mark.webp';
import { adminAccess, adminApi, rememberMfa, saveAdminSession } from './session';
import { AuthenticatorQr } from './Authenticator';
import { BarChart3, Lock, ShieldCheck, Users } from 'lucide-react';

type Enroll = { access: string; secret: string; otpauth: string };

function Login({ onDone }: { onDone: () => void }) {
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
      const r = await adminApi('/pilotage/login/', { method: 'POST', body: JSON.stringify({ username: email.trim().toLowerCase(), password, code, ...(enrollKey.trim() ? { enroll_key: enrollKey.trim() } : {}) }) });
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
      if (message.toLowerCase().includes("clé d'activation")) setNeedKey(true);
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
    <div className="admin-root admin-login">
      <aside className="admin-login-side">
        <div className="admin-brand" style={{ padding: 0, height: 'auto' }}><span className="admin-mark"><img src={logoMark} alt="FinPilot" /></span><div><strong>FINPILOT</strong><span>Console d’administration</span></div></div>
        <div>
          <h2>Pilote la plateforme, <em>sans jamais voir les coffres.</em></h2>
          <ul>
            <li><BarChart3 />Abonnements, paiements et chiffres clés au même endroit.</li>
            <li><Users />Aide les utilisateurs : comptes, familles, pauses de sécurité.</li>
            <li><ShieldCheck />Chaque action est tracée dans le journal.</li>
          </ul>
        </div>
        <footer>© FINPILOT · accès réservé à l’équipe</footer>
      </aside>
      <main className="admin-login-main">
      <div className="admin-login-card">
        <div className="admin-mark"><img src={logoMark} alt="FinPilot" /></div>
        <h1>{enroll ? 'Active la double vérification' : 'Bon retour'}</h1>
        <p className="hint">{enroll ? 'Scanne le code, puis saisis les 6 chiffres.' : 'Connecte-toi à la console d’administration.'}</p>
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
            {needKey && <Field label="Clé d'activation (Render › Environment › FINPILOT_ADMIN_ENROLL_KEY)"><Input autoComplete="off" value={enrollKey} onChange={(e) => setEnrollKey(e.target.value)} required /></Field>}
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

function Gate() {
  const [ok, setOk] = useState(!!adminAccess());
  if (!ok) return <Login onDone={() => setOk(true)} />;
  return <div className="admin-root"><HashRouter><Pilotage /></HashRouter></div>;
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <UIProvider>
      <Gate />
    </UIProvider>
  </React.StrictMode>,
);
