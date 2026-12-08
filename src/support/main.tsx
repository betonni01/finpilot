import React, { useState } from 'react';
import ReactDOM from 'react-dom/client';
import { HashRouter } from 'react-router-dom';
import { MessagesSquare, Mic, ShieldCheck } from 'lucide-react';
import '../index.css';
import '../admin/admin.css';
import './desk.css';
import { UIProvider } from '../ui/ui';
import { adminAccess } from '../admin/session';
import { TeamLogin, type LoginCopy } from '../admin/Login';
import Desk, { Mark } from './Desk';

const LOGIN: LoginCopy = {
  endpoint: '/desk/login/', product: 'MINIYI', space: 'Service client', mark: <Mark />,
  headline: <>Chaque demande a une réponse, <em>en français comme en fon.</em></>,
  bullets: [
    { icon: <MessagesSquare />, text: 'Toutes les demandes FINPILOT dans une seule boîte.' },
    { icon: <Mic />, text: 'Écoute les vocaux, réponds par écrit, par vocal ou avec un fichier.' },
    { icon: <ShieldCheck />, text: 'Les coffres restent chiffrés : tu vois le compte, jamais les chiffres.' },
  ],
  intro: 'Connecte-toi au service client MINIYI.', footer: '© MINIYI TECHNOLOGIES · accès réservé à l’équipe',
};

function Gate() {
  const [ok, setOk] = useState(!!adminAccess());
  if (!ok) return <TeamLogin copy={LOGIN} onDone={() => setOk(true)} />;
  return <div className="admin-root"><HashRouter><Desk /></HashRouter></div>;
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <UIProvider>
      <Gate />
    </UIProvider>
  </React.StrictMode>,
);
