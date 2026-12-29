import React from 'react';
import ReactDOM from 'react-dom/client';
import './index.css';
import App from './App';
import { DataProvider } from './state';
import { UIProvider } from './ui/ui';
import { VaultGate } from './security/Vault';
import { ProfileGate } from './security/Profiles';
import { UpdatePrompt } from './pwa/UpdatePrompt';
import { WakingServer } from './pwa/WakingServer';
import { Newcomers } from './pwa/Newcomers';

declare const __SINGLE__: boolean;

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ProfileGate>
      <VaultGate>
        <DataProvider>
          <UIProvider>
            <App />
          </UIProvider>
        </DataProvider>
      </VaultGate>
      <UpdatePrompt />
      <Newcomers />
      <WakingServer />
    </ProfileGate>
  </React.StrictMode>,
);
