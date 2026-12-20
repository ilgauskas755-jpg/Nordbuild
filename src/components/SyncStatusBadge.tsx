import {Cloud, CloudOff, WifiOff} from 'lucide-react';
import React from 'react';
import {useOnlineStatus} from '../hooks/useOnlineStatus';

interface SyncStatusBadgeProps {
  cloudflareMode: boolean;
}

export const SyncStatusBadge: React.FC<SyncStatusBadgeProps> = ({
  cloudflareMode,
}) => {
  const isOnline = useOnlineStatus();

  if (!isOnline) {
    return (
      <div
        role="status"
        className="no-print fixed bottom-[calc(4.75rem+env(safe-area-inset-bottom))] left-3 z-40 inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-900 shadow-sm md:bottom-4 md:left-4 dark:border-amber-700/70 dark:bg-amber-950/90 dark:text-amber-200"
      >
        <WifiOff className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span>Nėra ryšio — rodomi išsaugoti duomenys</span>
      </div>
    );
  }

  return (
    <span
      title={
        cloudflareMode
          ? 'Prisijungta prie Cloudflare D1 duomenų bazės'
          : 'Vietinė naršyklės saugykla (neprisijungta prie D1)'
      }
      className={`no-print hidden items-center gap-1.5 rounded-lg border px-2 py-1 text-[11px] font-medium sm:inline-flex ${
        cloudflareMode
          ? 'border-emerald-200 bg-emerald-50/70 text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300'
          : 'border-slate-200 bg-slate-50 text-slate-600 dark:border-slate-700 dark:bg-slate-800/60 dark:text-slate-300'
      }`}
    >
      {cloudflareMode ? (
        <Cloud className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      ) : (
        <CloudOff className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      )}
      <span>{cloudflareMode ? 'D1 sinchronizuota' : 'Vietinis režimas'}</span>
    </span>
  );
};
