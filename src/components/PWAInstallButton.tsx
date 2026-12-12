import {Download, MonitorDown, Share, WifiOff, X} from 'lucide-react';
import React, {useState} from 'react';
import {useOnlineStatus, usePWAInstall} from '../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  compact?: boolean;
  variant?: 'sidebar' | 'topbar';
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({
  compact = false,
  variant = 'sidebar',
}) => {
  const {isInstallable, isInstalled, isIOS, install} = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  if (isInstalled) {
    return null;
  }

  const handleClick = async () => {
    if (isInstallable) {
      await install();
      return;
    }
    setShowGuide(true);
  };

  const buttonClasses =
    variant === 'sidebar'
      ? `flex min-h-[38px] w-full items-center ${compact ? 'justify-center px-2' : 'justify-start gap-2.5 px-3'} rounded-lg border border-white/15 bg-white/5 text-xs font-medium text-slate-200 transition-colors hover:bg-white/10 hover:text-white focus-visible:outline-2 focus-visible:outline-teal-400`
      : 'inline-flex min-h-[38px] items-center gap-2 whitespace-nowrap shrink-0 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700/60';

  return (
    <>
      <button
        type="button"
        onClick={handleClick}
        title="Įdiegti darbalaukio / telefono versiją"
        className={buttonClasses}
      >
        {isIOS ? (
          <Share className="h-4 w-4 shrink-0 text-teal-400" aria-hidden="true" />
        ) : (
          <MonitorDown
            className="h-4 w-4 shrink-0 text-teal-400"
            aria-hidden="true"
          />
        )}
        {!compact && (
          <span className="truncate">
            {isInstallable
              ? 'Įdiegti darbalaukio versiją'
              : isIOS
                ? 'Įdiegti į iPhone / iPad'
                : 'Darbalaukio programa'}
          </span>
        )}
      </button>

      {showGuide && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-labelledby="pwa-guide-title"
        >
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 text-slate-900 shadow-xl dark:border-slate-800 dark:bg-slate-900 dark:text-slate-100">
            <div className="flex items-start justify-between gap-3 border-b border-slate-200 pb-3 dark:border-slate-800">
              <div>
                <span className="text-xs font-medium text-teal-700 dark:text-teal-400">
                  NORDBUILD darbalaukio programa
                </span>
                <h3 id="pwa-guide-title" className="mt-0.5 text-base font-bold">
                  {isIOS
                    ? 'Įdiegimas į iPhone arba iPad'
                    : 'Įdiegimas į kompiuterį (Windows / macOS)'}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                aria-label="Uždaryti"
                className="inline-flex min-h-[38px] min-w-[38px] items-center justify-center rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            {isIOS ? (
              <ol className="mt-4 space-y-2.5 text-sm text-slate-600 dark:text-slate-300">
                <li>
                  1. Safari apačioje paspauskite mygtuką{' '}
                  <strong className="text-slate-900 dark:text-white">
                    Bendrinti (Share)
                  </strong>
                  .
                </li>
                <li>
                  2. Slinkite žemyn ir pasirinkite{' '}
                  <strong className="text-slate-900 dark:text-white">
                    Pridėti prie pagrindinio ekrano
                  </strong>
                  .
                </li>
                <li>
                  3. Programa veiks atskirame lange be naršyklės juostų.
                </li>
              </ol>
            ) : (
              <div className="mt-4 space-y-3 text-sm text-slate-600 dark:text-slate-300">
                <p>
                  Norėdami paleisti <strong>NORDBUILD apskaita</strong> kaip
                  atskirą darbalaukio programą su darbalaukio piktograma ir
                  greitu paleidimu neprisijungus:
                </p>
                <ol className="space-y-2 rounded-lg border border-slate-200 bg-slate-50 p-3.5 text-xs dark:border-slate-800 dark:bg-slate-800/50">
                  <li>
                    <strong>Chrome / Edge:</strong> adreso juostos dešinėje
                    paspauskite{' '}
                    <span className="font-semibold text-slate-900 dark:text-white">
                      Įdiegti „NORDBUILD apskaita“
                    </span>{' '}
                    arba meniu →{' '}
                    <em>Išsaugoti ir bendrinti → Įdiegti programėlę</em>.
                  </li>
                  <li>
                    <strong>macOS Safari:</strong> meniu pasirinkite{' '}
                    <em>File → Add to Dock</em>.
                  </li>
                </ol>
                {isInstallable && (
                  <button
                    type="button"
                    onClick={async () => {
                      const ok = await install();
                      if (ok) setShowGuide(false);
                    }}
                    className="inline-flex min-h-[42px] w-full items-center justify-center gap-2 rounded-lg bg-teal-700 px-4 text-xs font-semibold text-white hover:bg-teal-800"
                  >
                    <Download className="h-4 w-4" aria-hidden="true" />
                    <span>Įdiegti dabar</span>
                  </button>
                )}
              </div>
            )}

            <button
              type="button"
              onClick={() => setShowGuide(false)}
              className="mt-4 min-h-[40px] w-full rounded-lg border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              Uždaryti
            </button>
          </div>
        </div>
      )}
    </>
  );
};

export const OfflineIndicator: React.FC = () => {
  const isOnline = useOnlineStatus();
  if (isOnline) return null;

  return (
    <div
      role="status"
      className="fixed bottom-[calc(5.75rem+env(safe-area-inset-bottom))] left-4 z-50 flex items-center gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3.5 py-2 text-xs font-semibold text-amber-950 shadow-lg dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100 md:bottom-4"
    >
      <WifiOff className="h-4 w-4 shrink-0 text-amber-700 dark:text-amber-300" aria-hidden="true" />
      <span>Neprisijungęs režimas — naudojami vietiniai duomenys</span>
    </div>
  );
};
