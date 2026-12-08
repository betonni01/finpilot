import React, { useState } from 'react';
import ReactDOM from 'react-dom/client';
import { HashRouter } from 'react-router-dom';
import '../index.css';
import './admin.css';
import { UIProvider } from '../ui/ui';
import Pilotage from './Pilotage';
import { adminAccess } from './session';
import { TeamLogin, type LoginCopy } from './Login';
import { BarChart3, ShieldCheck, Users } from 'lucide-react';

const ADMIN_LOGIN: LoginCopy = {
  endpoint: '/pilotage/login/', product: 'FINPILOT', space: 'Console d’administration',
  headline: <>Pilote la plateforme, <em>sans jamais voir les coffres.</em></>,
  bullets: [
    { icon: <BarChart3 />, text: 'Abonnements, paiements et chiffres clés au même endroit.' },
    { icon: <Users />, text: 'Aide les utilisateurs : comptes, familles, pauses de sécurité.' },
    { icon: <ShieldCheck />, text: 'Chaque action est tracée dans le journal.' },
  ],
  intro: 'Connecte-toi à la console d’administration.', footer: '© FINPILOT · accès réservé à l’équipe',
};

function Gate() {
  const [ok, setOk] = useState(!!adminAccess());
  if (!ok) return <TeamLogin copy={ADMIN_LOGIN} onDone={() => setOk(true)} />;
  return <div className="admin-root"><HashRouter><Pilotage /></HashRouter></div>;
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <UIProvider>
      <Gate />
    </UIProvider>
  </React.StrictMode>,
);
