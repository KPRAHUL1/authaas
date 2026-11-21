import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { AccountCeremony, CancelRecovery } from './Account.js';
import { App } from './App.js';
import { OidcErrorPage } from './Problems.js';
import './index.css';

const path = window.location.pathname;
const ceremony = path.match(/^\/account\/verify\/([\w-]+)$/)?.[1];

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {ceremony ? (
      <AccountCeremony id={ceremony} />
    ) : path === '/account/recovery/cancel' ? (
      <CancelRecovery />
    ) : path === '/error' ? (
      <OidcErrorPage />
    ) : (
      <App />
    )}
  </StrictMode>,
);
