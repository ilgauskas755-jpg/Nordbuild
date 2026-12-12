import {createRoot} from 'react-dom/client';
import {registerSW} from 'virtual:pwa-register';
import App from './App.tsx';
import './index.css';

const SW_RELOAD_GUARD_KEY = 'nb-sw-reload-ts';
const SW_RELOAD_COOLDOWN_MS = 60_000;

try {
  if (import.meta.env.DEV) {
    // Clear any leftover dev-sw / stale preview service workers and caches
    navigator.serviceWorker
      ?.getRegistrations()
      .then((regs) => Promise.all(regs.map((r) => r.unregister())))
      .catch(() => {});
    if ('caches' in window) {
      caches
        .keys()
        .then((keys) =>
          Promise.all(
            keys
              .filter((k) => k.includes('workbox') || k.includes('html-navigation'))
              .map((k) => caches.delete(k))
          )
        )
        .catch(() => {});
    }
  } else {
    let refreshing = false;
    const hasExistingController = Boolean(navigator.serviceWorker?.controller);
    navigator.serviceWorker?.addEventListener('controllerchange', () => {
      if (!hasExistingController || refreshing) return;
      try {
        const lastReload = Number(
          sessionStorage.getItem(SW_RELOAD_GUARD_KEY) || '0'
        );
        if (lastReload && Date.now() - lastReload < SW_RELOAD_COOLDOWN_MS) {
          return;
        }
        sessionStorage.setItem(SW_RELOAD_GUARD_KEY, String(Date.now()));
      } catch {
        // If sessionStorage is unavailable, avoid blind reload loops
        return;
      }
      refreshing = true;
      window.location.reload();
    });

    registerSW({
      immediate: true,
      onRegisteredSW(_swUrl, registration) {
        if (!registration) return;
        const checkUpdate = () => {
          registration.update().catch(() => {});
        };
        document.addEventListener('visibilitychange', () => {
          if (document.visibilityState === 'visible') {
            checkUpdate();
          }
        });
        window.setInterval(checkUpdate, 5 * 60 * 1000);
      },
      onOfflineReady() {
        // App shell cached for offline use
      },
    });
  }
} catch {
  // Safe fallback in restricted iframe environments
}

createRoot(document.getElementById('root')!).render(<App />);
