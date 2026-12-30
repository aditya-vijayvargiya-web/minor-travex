import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { Toaster } from 'react-hot-toast';
import './index.css';
import i18n, { ensureLanguageResources, getInitialLang } from './i18n';
import { AuthProvider } from './lib/auth';
import { checkInitialBackendHealth } from './lib/api';
import { PreferencesProvider } from './lib/preferences';
import App from './App';

function mountApp() {
  checkInitialBackendHealth();
  createRoot(document.getElementById('root')).render(
    <StrictMode>
      <BrowserRouter>
        <PreferencesProvider>
          <AuthProvider>
            <App />
            <Toaster position="top-center" toastOptions={{
              duration: 3500,
              style: { background: '#241F1B', color: '#fff', borderRadius: '18px', maxWidth: 'calc(100vw - 24px)', textAlign: 'center', fontFamily: 'var(--font-sans)', fontWeight: 600, fontSize: 14, padding: '10px 18px' },
              success: { iconTheme: { primary: '#F5A477', secondary: '#241F1B' } },
              error: { iconTheme: { primary: '#F8E3DF', secondary: '#A8443A' } },
            }} />
          </AuthProvider>
        </PreferencesProvider>
      </BrowserRouter>
    </StrictMode>
  );
}

const initialLang = getInitialLang();
if (initialLang !== 'en') {
  ensureLanguageResources(i18n, initialLang)
    .then(() => i18n.changeLanguage(initialLang))
    .catch(() => {})
    .finally(mountApp);
} else {
  mountApp();
}
