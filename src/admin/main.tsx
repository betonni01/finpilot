import React, { useState } from 'react';
import ReactDOM from 'react-dom/client';
import { HashRouter } from 'react-router-dom';
import '../index.css';
import { UIProvider, Button, Card, Field, Input } from '../ui/ui';
import Pilotage from '../pages/pilotage/Pilotage';
import { adminAccess, adminApi, saveAdminSession } from './session';

function Login({ onDone }: { onDone: () => void }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr('');
    try {
      const r = await adminApi('/pilotage/login/', { method: 'POST', body: JSON.stringify({ username: email.trim().toLowerCase(), password, code }) });
      saveAdminSession(r.access, r.refresh);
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
          <p className="mt-1 text-sm text-slate-500">Réservé aux personnes autorisées. Le compte de l'application ne donne pas accès ici.</p>
        </div>
        <form onSubmit={submit} className="space-y-3">
          <Field label="Adresse"><Input type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required /></Field>
          <Field label="Mot de passe"><Input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required /></Field>
          <Field label="Code d'authentification"><Input inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value)} placeholder="Si la double authentification est active" /></Field>
          {err && <p className="text-sm text-rose-600">{err}</p>}
          <Button variant="primary" type="submit" disabled={busy}>{busy ? 'Connexion…' : 'Entrer dans le portail'}</Button>
        </form>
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
