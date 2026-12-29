import React from 'react';
import ReactDOM from 'react-dom/client';
import { HashRouter } from 'react-router-dom';
import '../index.css';
import '../portals.css';
import './admin.css';
import { UIProvider } from '../ui/ui';
import Pilotage from './Pilotage';
import { TeamGate, type LoginCopy } from './Login';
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
  return (
    <TeamGate copy={ADMIN_LOGIN} mePath="/pilotage/me/" mfaPath="/pilotage/mfa/verify/">
      {(me) => <div className="admin-root"><HashRouter><Pilotage initialMe={me} /></HashRouter></div>}
    </TeamGate>
  );
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <UIProvider>
      <Gate />
    </UIProvider>
  </React.StrictMode>,
);
