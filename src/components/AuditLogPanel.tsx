import {History, RefreshCw} from 'lucide-react';
import React, {useCallback, useEffect, useState} from 'react';
import {type AuditLogEntry, fetchAuditLog} from '../utils/auditLog';

interface AuditLogPanelProps {
  cloudflareMode: boolean;
}

const ACTION_LABELS: Record<string, string> = {
  login: 'Prisijungimas',
  password_hash_upgraded: 'Slaptažodžio apsauga atnaujinta',
  record_created: 'Sukurtas įrašas',
  record_updated: 'Atnaujintas įrašas',
  record_deleted: 'Ištrintas įrašas',
  state_changed: 'Pakeista būsena',
  state_cleared: 'Išvalyta būsena',
  recurring_created: 'Sukurti mėnesio įrašai',
  bank_import: 'Banko išrašo importas',
  permission_changed: 'Pakeisti leidimai',
};

function formatTimestamp(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('lt-LT', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export const AuditLogPanel: React.FC<AuditLogPanelProps> = ({
  cloudflareMode,
}) => {
  const [entries, setEntries] = useState<AuditLogEntry[]>([]);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const list = await fetchAuditLog(cloudflareMode);
      setEntries(list);
    } finally {
      setLoading(false);
    }
  }, [cloudflareMode]);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3 dark:border-slate-800">
        <div className="flex items-center gap-2">
          <History className="h-4 w-4 text-teal-700 dark:text-teal-400" aria-hidden="true" />
          <h3 className="text-sm font-bold text-slate-900 dark:text-white">
            Veiksmų istorija (Audit Log)
          </h3>
        </div>
        <button
          type="button"
          onClick={load}
          disabled={loading}
          className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
        >
          <RefreshCw
            className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`}
            aria-hidden="true"
          />
          <span>Atnaujinti</span>
        </button>
      </div>

      {entries.length === 0 ? (
        <p className="mt-3 text-xs text-slate-500 dark:text-slate-400">
          Dar nėra užfiksuotų veiksmų. Čia bus rodomi nauji įrašai, redagavimai,
          būsenų pakeitimai, banko importai ir prisijungimai.
        </p>
      ) : (
        <div className="mt-3 max-h-64 divide-y divide-slate-100 overflow-y-auto rounded-lg border border-slate-200 dark:divide-slate-800 dark:border-slate-800">
          {entries.map((entry) => (
            <div
              key={entry.id}
              className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs"
            >
              <div className="min-w-0 flex-1">
                <span className="font-semibold text-slate-900 dark:text-white">
                  {ACTION_LABELS[entry.action] || entry.action}
                </span>
                {entry.target && (
                  <span className="ml-1.5 font-mono text-[11px] text-slate-600 dark:text-slate-300">
                    {entry.target}
                  </span>
                )}
                {entry.detail && (
                  <span className="ml-1.5 text-slate-500 dark:text-slate-400">
                    · {entry.detail}
                  </span>
                )}
              </div>
              <div className="shrink-0 text-right text-[11px] text-slate-500 dark:text-slate-400">
                <span className="mr-2 font-medium text-slate-700 dark:text-slate-300">
                  {entry.actor}
                </span>
                <span className="font-mono tabular-nums">
                  {formatTimestamp(entry.createdAt)}
                </span>
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
};
