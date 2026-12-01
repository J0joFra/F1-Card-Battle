import { StrictMode, lazy, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource/titillium-web/400.css';
import '@fontsource/titillium-web/600.css';
import '@fontsource/titillium-web/700.css';
import '@fontsource/titillium-web/900.css';
import App from './App';
import { I18nProvider } from './lib/i18n';
import './styles.css';

// indirizzo del sito + #admin: pagina admin (chi è online), solo per gli account amministratori
const AdminPage = lazy(() => import('./screens/AdminPage'));
const isAdminPage = window.location.hash === '#admin';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <I18nProvider>
      {isAdminPage ? (
        <Suspense fallback={null}>
          <AdminPage />
        </Suspense>
      ) : (
        <App />
      )}
    </I18nProvider>
  </StrictMode>,
);
