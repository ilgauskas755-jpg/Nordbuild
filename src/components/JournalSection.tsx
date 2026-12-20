import {
  AlertTriangle,
  ArrowRight,
  ArrowUpDown,
  CalendarPlus,
  Check,
  CheckCircle2,
  Clock,
  Download,
  Eye,
  FileCheck2,
  FileText,
  FileWarning,
  Info,
  Landmark,
  Lock,
  PenLine,
  Plus,
  Printer,
  RefreshCw,
  Search,
  Trash2,
  TriangleAlert,
  X,
} from 'lucide-react';
import React, {useMemo, useState} from 'react';
import {LT_MONTHS, TYPE_LABELS} from '../data/seedData';
import type {
  AccountingRecord,
  DocumentState,
  SmartInsight,
  UserRole,
} from '../types/accounting';
import {
  exportJournalCsv,
  fileLabelForType,
  formatEur,
  generateInsights,
  getMissingDocMessage,
  getPaymentStatus,
  getPaymentStatusLabel,
  requiresPayment,
} from '../utils/formatters';

interface JournalSectionProps {
  records: AccountingRecord[];
  year: string;
  availableYears: string[];
  yearRecords: AccountingRecord[];
  periodLabel: string;
  role: UserRole;
  isVertical: boolean;
  typeFilter: string;
  paymentFilter: string;
  searchQuery: string;
  onTypeFilterChange: (type: string) => void;
  onPaymentFilterChange: (status: string) => void;
  onSearchChange: (q: string) => void;
  onResetFilters: () => void;
  onAddRecord: () => void;
  onCreateRecurring?: () => void;
  onEditRecord: (record: AccountingRecord) => void;
  onDeleteRecord: (id: string) => void;
  onTogglePaid: (id: string) => void;
  onBulkMarkPaid: (ids: string[]) => void;
  onSetDocumentState?: (id: string, state: DocumentState) => Promise<void> | void;
  onRefreshRecords?: () => void;
  isRefreshing: boolean;
  onPreviewDoc: (
    row: AccountingRecord,
    kind: 'file' | 'act' | 'other' | 'bank'
  ) => void;
  onOpenMissing: () => void;
  onOpenIssue: () => void;
  onOpenTax: () => void;
}

const TYPE_TABS = [
  {value: '', label: 'Visi'},
  {value: 'income', label: 'Pajamos'},
  {value: 'expense', label: 'Išlaidos'},
  {value: 'act', label: 'Darbų aktai'},
  {value: 'bank', label: 'Bankas'},
];

const PAYMENT_OPTIONS = [
  {value: '', label: 'Visos būsenos'},
  {value: 'paid', label: 'Apmokėta'},
  {value: 'unpaid', label: 'Neapmokėta'},
  {value: 'overdue', label: 'Vėluoja'},
];

function StatusInline({row}: {row: AccountingRecord}) {
  const status = getPaymentStatus(row);
  const label = getPaymentStatusLabel(row);

  if (status === 'paid') {
    return (
      <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 dark:text-emerald-400">
        <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span>{label}</span>
      </span>
    );
  }
  if (status === 'overdue') {
    return (
      <span className="inline-flex items-center gap-1 text-xs font-semibold text-red-700 dark:text-red-400">
        <TriangleAlert className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span>{label}</span>
      </span>
    );
  }
  if (status === 'unpaid') {
    return (
      <span className="inline-flex items-center gap-1 text-xs font-medium text-amber-700 dark:text-amber-400">
        <Clock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span>{label}</span>
      </span>
    );
  }
  return (
    <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
      {label}
    </span>
  );
}

export const JournalSection: React.FC<JournalSectionProps> = ({
  records,
  year,
  availableYears,
  yearRecords,
  periodLabel,
  role,
  isVertical,
  typeFilter,
  paymentFilter,
  searchQuery,
  onTypeFilterChange,
  onPaymentFilterChange,
  onSearchChange,
  onResetFilters,
  onAddRecord,
  onCreateRecurring,
  onEditRecord,
  onDeleteRecord,
  onTogglePaid,
  onBulkMarkPaid,
  onSetDocumentState,
  onRefreshRecords,
  isRefreshing,
  onPreviewDoc,
  onOpenMissing,
  onOpenIssue,
  onOpenTax,
}) => {
  const [page, setPage] = useState(0);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [signingId, setSigningId] = useState<string | null>(null);
  const [sortBy, setSortBy] = useState<'date' | 'amount'>('date');
  const [sortDir, setSortDir] = useState<'desc' | 'asc'>('desc');
  const [selectedIds, setSelectedIds] = useState<Record<string, boolean>>({});
  const [hoveredMonth, setHoveredMonth] = useState<number | null>(null);

  const insights = useMemo(() => generateInsights(records), [records]);
  const activeChartYear =
    year === 'all'
      ? availableYears[availableYears.length - 1] || '2026'
      : year;

  const monthlyData = useMemo(() => {
    const months = Array.from({length: 12}, (_, idx) => {
      const prefix = `${activeChartYear}-${String(idx + 1).padStart(2, '0')}`;
      const rows = yearRecords.filter((r) => r.date.startsWith(prefix));
      const inc = rows
        .filter((r) => r.type === 'income' && r.paid)
        .reduce((acc, r) => acc + r.amount, 0);
      const exp = rows
        .filter((r) => ['expense', 'manager', 'psd'].includes(r.type))
        .reduce((acc, r) => acc + r.amount, 0);
      return {
        idx,
        name: LT_MONTHS[idx],
        short: LT_MONTHS[idx].slice(0, 3),
        inc,
        exp,
        net: inc - exp,
      };
    });
    const maxVal = Math.max(
      100000,
      ...months.map((m) => Math.max(m.inc, m.exp))
    );
    return {months, maxVal};
  }, [activeChartYear, yearRecords]);

  const activeMonth = useMemo(() => {
    if (hoveredMonth !== null) return monthlyData.months[hoveredMonth];
    const lastActive = [...monthlyData.months]
      .reverse()
      .find((m) => m.inc > 0 || m.exp > 0);
    return lastActive || monthlyData.months[monthlyData.months.length - 1];
  }, [hoveredMonth, monthlyData]);

  const handleInsightAction = (insight: SmartInsight) => {
    if (insight.actionType === 'filter-overdue') {
      onTypeFilterChange('');
      onPaymentFilterChange('overdue');
      setPage(0);
      document
        .getElementById('journal-section')
        ?.scrollIntoView({behavior: 'smooth', block: 'start'});
    } else if (insight.actionType === 'open-missing') {
      onOpenMissing();
    } else if (insight.actionType === 'open-issue') {
      onOpenIssue();
    } else if (insight.actionType === 'open-taxes') {
      onOpenTax();
    }
  };

  const handleSign = async (id: string) => {
    if (!onSetDocumentState || signingId === id) return;
    setSigningId(id);
    try {
      await onSetDocumentState(id, 'signed');
    } finally {
      setSigningId(null);
    }
  };

  const filtered = useMemo(() => {
    let list = records;
    if (typeFilter) {
      if (typeFilter === 'expense') {
        list = list.filter((r) => ['expense', 'manager', 'psd'].includes(r.type));
      } else if (typeFilter === 'bank') {
        list = list.filter((r) => ['bank_in', 'bank_out'].includes(r.type));
      } else {
        list = list.filter((r) => r.type === typeFilter);
      }
    }

    const q = searchQuery.trim().toLocaleLowerCase('lt-LT');
    if (q) {
      list = list.filter((r) =>
        [r.title, r.number, r.date, TYPE_LABELS[r.type]].some((val) =>
          String(val || '').toLocaleLowerCase('lt-LT').includes(q)
        )
      );
    }

    if (paymentFilter) {
      list = list.filter((r) =>
        paymentFilter === 'unpaid'
          ? ['unpaid', 'overdue'].includes(getPaymentStatus(r))
          : getPaymentStatus(r) === paymentFilter
      );
    }

    return [...list].sort((a, b) => {
      if (sortBy === 'amount') {
        return sortDir === 'desc' ? b.amount - a.amount : a.amount - b.amount;
      }
      const dateCmp =
        sortDir === 'desc'
          ? b.date.localeCompare(a.date)
          : a.date.localeCompare(b.date);
      if (dateCmp !== 0) return dateCmp;
      return (b.updated_at || '').localeCompare(a.updated_at || '');
    });
  }, [records, typeFilter, searchQuery, paymentFilter, sortBy, sortDir]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / 25));
  const safePage = Math.min(page, totalPages - 1);
  const pageItems = filtered.slice(safePage * 25, safePage * 25 + 25);
  const hasFilters = Boolean(typeFilter || paymentFilter || searchQuery.trim());

  const checkedIds = useMemo(
    () =>
      pageItems
        .filter((r) => selectedIds[r.id])
        .map((r) => r.id),
    [pageItems, selectedIds]
  );

  const toggleSort = (col: 'date' | 'amount') => {
    if (sortBy === col) {
      setSortDir((d) => (d === 'desc' ? 'asc' : 'desc'));
    } else {
      setSortBy(col);
      setSortDir('desc');
    }
  };

  return (
    <div className="space-y-5">
      <section
        id="journal-section"
        className="rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900"
      >
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 p-4 dark:border-slate-800 sm:px-5">
        <div>
          <h2 className="text-base font-bold tracking-tight text-slate-900 dark:text-white sm:text-lg">
            Apskaitos žurnalas
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {periodLabel} · Rodoma {filtered.length} iš {records.length} įrašų
          </p>
        </div>

        <div className="no-print flex flex-wrap items-center gap-2">
          {role === 'admin' && onCreateRecurring && (
            <button
              type="button"
              onClick={onCreateRecurring}
              title="Sukurti šio mėnesio vadovo atlygį ir Sodra PSD įmoką"
              className="inline-flex min-h-[40px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            >
              <CalendarPlus className="h-3.5 w-3.5 text-teal-700 dark:text-teal-400" aria-hidden="true" />
              <span className="hidden sm:inline">Mėnesio PSD ir atlygis</span>
              <span className="sm:hidden">Mėn. įrašai</span>
            </button>
          )}
          {filtered.length > 0 && (
            <button
              type="button"
              onClick={() => window.print()}
              aria-label="Spausdinti žurnalą"
              className="inline-flex min-h-[40px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            >
              <Printer className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">PDF</span>
            </button>
          )}
          {role === 'admin' && filtered.length > 0 && (
            <button
              type="button"
              onClick={() => exportJournalCsv(filtered)}
              className="inline-flex min-h-[40px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              <span>CSV</span>
            </button>
          )}
          {onRefreshRecords && (
            <button
              type="button"
              onClick={onRefreshRecords}
              disabled={isRefreshing}
              aria-label="Atnaujinti įrašus iš serverio"
              className="inline-flex min-h-[40px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${isRefreshing ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              <span>Atnaujinti</span>
            </button>
          )}
          {role === 'admin' && (
            <button
              type="button"
              onClick={onAddRecord}
              className="inline-flex min-h-[40px] shrink-0 items-center gap-2 whitespace-nowrap rounded-lg bg-teal-700 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-teal-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-700"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              <span>Naujas įrašas</span>
            </button>
          )}
        </div>
      </div>

      {/* Filter Bar */}
      <div className="space-y-3 border-b border-slate-200 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-900/50 sm:px-5">
        <div
          className={`flex gap-2.5 ${
            isVertical
              ? 'flex-col'
              : 'flex-wrap items-center justify-between'
          }`}
        >
          <div
            role="tablist"
            aria-label="Įrašų tipai"
            className="flex flex-wrap items-center gap-1 rounded-lg bg-slate-200/70 p-1 dark:bg-slate-800"
          >
            {TYPE_TABS.map((tab) => {
              const active = typeFilter === tab.value;
              return (
                <button
                  key={tab.value || 'all'}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => {
                    onTypeFilterChange(tab.value);
                    setPage(0);
                  }}
                  className={`min-h-[34px] whitespace-nowrap rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                    active
                      ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-700 dark:text-white'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>

          <div
            className={`flex gap-2 ${
              isVertical ? 'w-full flex-col' : 'max-w-md flex-1 items-center'
            }`}
          >
            <div className="relative flex-1">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
                aria-hidden="true"
              />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => {
                  onSearchChange(e.target.value);
                  setPage(0);
                }}
                placeholder="Paieška: partneris, pavadinimas, Nr."
                aria-label="Paieška apskaitos žurnale"
                className="min-h-[40px] w-full rounded-lg border border-slate-200 bg-white pl-9 pr-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              />
            </div>

            <select
              aria-label="Apmokėjimo būsena"
              value={paymentFilter}
              onChange={(e) => {
                onPaymentFilterChange(e.target.value);
                setPage(0);
              }}
              className="min-h-[40px] rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            >
              {PAYMENT_OPTIONS.map((opt) => (
                <option key={opt.value || 'all'} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>

            {hasFilters && (
              <button
                type="button"
                onClick={() => {
                  onResetFilters();
                  setPage(0);
                }}
                className="inline-flex min-h-[40px] shrink-0 items-center justify-center gap-1 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Išvalyti</span>
              </button>
            )}
          </div>
        </div>

        {/* Bulk Action Bar on Desktop */}
        {!isVertical && role === 'admin' && checkedIds.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-teal-200 bg-teal-50/70 px-3.5 py-2 text-xs dark:border-teal-900/50 dark:bg-teal-950/30">
            <span className="font-semibold text-teal-900 dark:text-teal-200">
              Pasirinkta įrašų: {checkedIds.length}
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  onBulkMarkPaid(checkedIds);
                  setSelectedIds({});
                }}
                className="inline-flex min-h-[32px] items-center gap-1.5 rounded-md bg-teal-700 px-3 font-semibold text-white hover:bg-teal-800"
              >
                <Check className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Pažymėti apmokėtais</span>
              </button>
              <button
                type="button"
                onClick={() => setSelectedIds({})}
                className="min-h-[32px] rounded-md border border-slate-200 bg-white px-3 font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              >
                Atžymėti
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Empty State */}
      {pageItems.length === 0 ? (
        <div className="px-6 py-14 text-center">
          <FileText
            className="mx-auto mb-3 h-8 w-8 text-slate-300 dark:text-slate-600"
            aria-hidden="true"
          />
          <p className="text-sm font-semibold text-slate-900 dark:text-white">
            {records.length === 0
              ? 'Šiuo laikotarpiu įrašų nėra'
              : 'Pagal pasirinktus filtrus įrašų nerasta'}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {records.length === 0
              ? 'Pridėkite pirmąjį įrašą arba pakeiskite ataskaitinį laikotarpį.'
              : 'Išvalykite filtrus arba pakeiskite paieškos užklausą.'}
          </p>
          <div className="mt-4 flex justify-center gap-2">
            {hasFilters ? (
              <button
                type="button"
                onClick={onResetFilters}
                className="min-h-[40px] rounded-lg border border-slate-200 bg-white px-4 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              >
                Rodyti visus įrašus
              </button>
            ) : (
              role === 'admin' && (
                <button
                  type="button"
                  onClick={onAddRecord}
                  className="min-h-[40px] rounded-lg bg-teal-700 px-4 text-xs font-semibold text-white hover:bg-teal-800"
                >
                  + Pridėti įrašą
                </button>
              )
            )}
          </div>
        </div>
      ) : isVertical ? (
        /* Mobile Cards */
        <div className="divide-y divide-slate-100 dark:divide-slate-800">
          {pageItems.map((row) => {
            const missingMsg = getMissingDocMessage(row);
            const isDeleting = confirmDeleteId === row.id;
            return (
              <article key={row.id} className="space-y-2.5 p-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500 dark:text-slate-400">
                      <span className="font-medium text-slate-700 dark:text-slate-300">
                        {TYPE_LABELS[row.type]}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">{row.date}</span>
                      {row.number && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono">{row.number}</span>
                        </>
                      )}
                    </div>
                    <h3 className="mt-1 text-sm font-semibold text-slate-900 dark:text-white">
                      {row.title}
                    </h3>
                  </div>

                  <div className="shrink-0 text-right">
                    <div className="font-sans text-base font-bold text-slate-900 tabular-nums dark:text-white">
                      {formatEur(row.amount)}
                    </div>
                    <div className="mt-0.5">
                      <StatusInline row={row} />
                    </div>
                    {row.document_state &&
                      ['income', 'expense', 'act'].includes(row.type) && (
                        <div
                          className={`mt-0.5 text-[11px] font-medium ${
                            row.document_state === 'signed'
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : 'text-slate-500 dark:text-slate-400'
                          }`}
                        >
                          {row.document_state === 'signed'
                            ? 'Aktas pasirašytas'
                            : row.document_state === 'sent'
                              ? 'Išsiųstas pasirašyti'
                              : 'Parengtas'}
                        </div>
                      )}
                  </div>
                </div>

                {missingMsg && (
                  <div className="flex items-center gap-1.5 text-xs font-medium text-amber-700 dark:text-amber-400">
                    <TriangleAlert className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>{missingMsg}</span>
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  {role === 'admin' ? (
                    <>
                      {(row.file_key ||
                        row.file_name ||
                        row.type === 'income') && (
                        <button
                          type="button"
                          onClick={() => onPreviewDoc(row, 'file')}
                          className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                        >
                          <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>{fileLabelForType(row.type)}</span>
                        </button>
                      )}
                      {(row.act_name || row.type === 'act') && (
                        <button
                          type="button"
                          onClick={() => onPreviewDoc(row, 'act')}
                          className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                        >
                          <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Darbų aktas</span>
                        </button>
                      )}
                      {(row.other_name || row.bank_data) && (
                        <button
                          type="button"
                          onClick={() =>
                            onPreviewDoc(row, row.other_name ? 'other' : 'bank')
                          }
                          className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                        >
                          <Landmark className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Banko išrašas</span>
                        </button>
                      )}
                    </>
                  ) : (
                    (row.file_key ||
                      row.file_name ||
                      row.act_name ||
                      row.other_name ||
                      row.bank_data) && (
                      <span className="inline-flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
                        <Lock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        <span>Failų peržiūra tik administratoriui</span>
                      </span>
                    )
                  )}

                  {role === 'admin' && (
                    <div className="ml-auto flex flex-wrap items-center gap-1.5">
                      {onSetDocumentState &&
                        ['income', 'act'].includes(row.type) &&
                        row.document_state !== 'signed' && (
                          <button
                            type="button"
                            disabled={signingId === row.id}
                            onClick={() => handleSign(row.id)}
                            className="inline-flex min-h-[40px] items-center gap-1 rounded-lg border border-emerald-300 bg-emerald-50 px-2.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 disabled:opacity-60 dark:border-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300"
                          >
                            <FileCheck2 className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>
                              {signingId === row.id ? 'Saugoma…' : 'Pasirašytas'}
                            </span>
                          </button>
                        )}
                      {requiresPayment(row) && (
                        <button
                          type="button"
                          onClick={() => onTogglePaid(row.id)}
                          className="min-h-[40px] rounded-lg border border-slate-200 px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200"
                        >
                          {row.paid ? 'Atžymėti' : 'Apmokėta'}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => onEditRecord(row)}
                        aria-label={`Redaguoti ${row.title}`}
                        className="inline-flex min-h-[40px] min-w-[40px] items-center justify-center rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200"
                      >
                        <PenLine className="h-4 w-4" aria-hidden="true" />
                      </button>
                      {isDeleting ? (
                        <button
                          type="button"
                          onClick={() => {
                            onDeleteRecord(row.id);
                            setConfirmDeleteId(null);
                          }}
                          className="min-h-[40px] rounded-lg bg-red-600 px-3 text-xs font-semibold text-white"
                        >
                          Patvirtinti
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(row.id)}
                          aria-label={`Ištrinti ${row.title}`}
                          className="inline-flex min-h-[40px] min-w-[40px] items-center justify-center rounded-lg border border-slate-200 text-red-600 hover:bg-red-50 dark:border-slate-700 dark:text-red-400"
                        >
                          <Trash2 className="h-4 w-4" aria-hidden="true" />
                        </button>
                      )}
                    </div>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      ) : (
        /* Desktop High-Density Table */
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-semibold text-slate-500 dark:border-slate-800 dark:bg-slate-800/40 dark:text-slate-400">
                {role === 'admin' && (
                  <th className="w-10 py-3 pl-5 pr-2">
                    <input
                      type="checkbox"
                      aria-label="Pasirinkti visus šio puslapio įrašus"
                      checked={
                        pageItems.length > 0 &&
                        pageItems.every((r) => selectedIds[r.id])
                      }
                      onChange={(e) => {
                        const checked = e.target.checked;
                        const next: Record<string, boolean> = {...selectedIds};
                        for (const item of pageItems) {
                          if (checked) next[item.id] = true;
                          else delete next[item.id];
                        }
                        setSelectedIds(next);
                      }}
                      className="h-4 w-4 rounded border-slate-300 text-teal-700"
                    />
                  </th>
                )}
                <th
                  className={`py-3 ${role === 'admin' ? 'px-2' : 'pl-5 pr-3'}`}
                >
                  <button
                    type="button"
                    onClick={() => toggleSort('date')}
                    className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-white"
                  >
                    <span>Data ir Nr.</span>
                    <ArrowUpDown className="h-3 w-3" aria-hidden="true" />
                  </button>
                </th>
                <th className="px-3 py-3">Partneris / Aprašymas</th>
                <th className="px-3 py-3">Dokumentai</th>
                <th className="px-3 py-3">Būsena</th>
                <th className="px-3 py-3 text-right">
                  <button
                    type="button"
                    onClick={() => toggleSort('amount')}
                    className="ml-auto inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-white"
                  >
                    <span>Suma</span>
                    <ArrowUpDown className="h-3 w-3" aria-hidden="true" />
                  </button>
                </th>
                {role === 'admin' && (
                  <th className="py-3 pl-3 pr-5 text-right">Veiksmai</th>
                )}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {pageItems.map((row) => {
                const missingMsg = getMissingDocMessage(row);
                const isDeleting = confirmDeleteId === row.id;
                return (
                  <tr
                    key={row.id}
                    className="transition-colors hover:bg-slate-50/80 dark:hover:bg-slate-800/40"
                  >
                    {role === 'admin' && (
                      <td className="py-3 pl-5 pr-2 align-top">
                        <input
                          type="checkbox"
                          aria-label={`Pasirinkti ${row.title}`}
                          checked={Boolean(selectedIds[row.id])}
                          onChange={(e) =>
                            setSelectedIds((prev) => ({
                              ...prev,
                              [row.id]: e.target.checked,
                            }))
                          }
                          className="mt-0.5 h-4 w-4 rounded border-slate-300 text-teal-700"
                        />
                      </td>
                    )}
                    <td
                      className={`whitespace-nowrap py-3 align-top ${
                        role === 'admin' ? 'px-2' : 'pl-5 pr-3'
                      }`}
                    >
                      <div className="font-mono text-xs font-medium text-slate-900 tabular-nums dark:text-slate-100">
                        {row.date}
                      </div>
                      <div className="mt-0.5 font-mono text-xs text-slate-500 dark:text-slate-400">
                        {row.number || '—'}
                      </div>
                    </td>

                    <td className="max-w-xs px-3 py-3 align-top">
                      <div className="font-medium text-slate-900 dark:text-white">
                        {row.title}
                      </div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-xs text-slate-500 dark:text-slate-400">
                        <span>{TYPE_LABELS[row.type]}</span>
                        {requiresPayment(row) && row.due_date && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono tabular-nums">
                              Terminas {row.due_date}
                            </span>
                          </>
                        )}
                      </div>
                      {missingMsg && (
                        <div className="mt-1 flex items-center gap-1 text-xs font-medium text-amber-700 dark:text-amber-400">
                          <TriangleAlert
                            className="h-3.5 w-3.5 shrink-0"
                            aria-hidden="true"
                          />
                          <span>{missingMsg}</span>
                        </div>
                      )}
                    </td>

                    <td className="px-3 py-3 align-top">
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        {role === 'admin' ? (
                          <>
                            {(row.file_key ||
                              row.file_name ||
                              row.type === 'income') && (
                              <button
                                type="button"
                                onClick={() => onPreviewDoc(row, 'file')}
                                className="inline-flex items-center gap-1 font-medium text-teal-700 underline-offset-2 hover:underline dark:text-teal-400"
                              >
                                <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                                <span>{fileLabelForType(row.type)}</span>
                              </button>
                            )}
                            {(row.act_name || row.type === 'act') && (
                              <button
                                type="button"
                                onClick={() => onPreviewDoc(row, 'act')}
                                className="inline-flex items-center gap-1 font-medium text-teal-700 underline-offset-2 hover:underline dark:text-teal-400"
                              >
                                <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                                <span>Aktas</span>
                              </button>
                            )}
                            {(row.other_name || row.bank_data) && (
                              <button
                                type="button"
                                onClick={() =>
                                  onPreviewDoc(
                                    row,
                                    row.other_name ? 'other' : 'bank'
                                  )
                                }
                                className="inline-flex items-center gap-1 font-medium text-slate-700 underline-offset-2 hover:underline dark:text-slate-300"
                              >
                                <Landmark className="h-3.5 w-3.5" aria-hidden="true" />
                                <span>Išrašas</span>
                              </button>
                            )}
                            {!row.file_key &&
                              !row.file_name &&
                              !row.act_name &&
                              !row.other_name &&
                              !row.bank_data &&
                              !['income', 'act'].includes(row.type) && (
                                <span className="text-xs text-slate-400">
                                  Pridėtų nėra
                                </span>
                              )}
                          </>
                        ) : row.file_key ||
                          row.file_name ||
                          row.act_name ||
                          row.other_name ||
                          row.bank_data ? (
                          <span className="inline-flex items-center gap-1 text-xs text-slate-500 dark:text-slate-400">
                            <Lock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                            <span>Tik administratoriui</span>
                          </span>
                        ) : (
                          <span className="text-xs text-slate-400">
                            Pridėtų nėra
                          </span>
                        )}
                      </div>
                    </td>

                    <td className="whitespace-nowrap px-3 py-3 align-top">
                      <StatusInline row={row} />
                      {row.document_state &&
                        ['income', 'expense', 'act'].includes(row.type) && (
                          <div
                            className={`mt-0.5 text-xs font-medium ${
                              row.document_state === 'signed'
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : 'text-slate-500 dark:text-slate-400'
                            }`}
                          >
                            {row.document_state === 'signed'
                              ? 'Aktas pasirašytas'
                              : row.document_state === 'sent'
                                ? 'Išsiųstas pasirašyti'
                                : 'Parengtas'}
                          </div>
                        )}
                    </td>

                    <td className="whitespace-nowrap px-3 py-3 text-right align-top">
                      <span className="font-sans text-sm font-semibold text-slate-900 tabular-nums dark:text-white">
                        {formatEur(row.amount)}
                      </span>
                      {row.vat > 0 && (
                        <div className="mt-0.5 font-sans text-xs text-slate-500 tabular-nums">
                          PVM {formatEur(row.vat)}
                        </div>
                      )}
                    </td>

                    {role === 'admin' && (
                      <td className="whitespace-nowrap py-3 pl-3 pr-5 text-right align-top">
                        <div className="inline-flex items-center gap-1.5">
                          {onSetDocumentState &&
                            ['income', 'act'].includes(row.type) &&
                            row.document_state !== 'signed' && (
                              <button
                                type="button"
                                disabled={signingId === row.id}
                                onClick={() => handleSign(row.id)}
                                title="Pažymėti darbų aktą pasirašytu"
                                className="inline-flex min-h-[32px] items-center gap-1 rounded-md border border-emerald-300 bg-emerald-50 px-2.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 disabled:opacity-60 dark:border-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300"
                              >
                                <FileCheck2
                                  className="h-3.5 w-3.5"
                                  aria-hidden="true"
                                />
                                <span>
                                  {signingId === row.id ? 'Saugoma…' : 'Pasirašytas'}
                                </span>
                              </button>
                            )}
                          {requiresPayment(row) && (
                            <button
                              type="button"
                              onClick={() => onTogglePaid(row.id)}
                              className="min-h-[32px] rounded-md border border-slate-200 px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                            >
                              {row.paid ? 'Neapmokėta' : 'Apmokėta'}
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => onEditRecord(row)}
                            className="inline-flex min-h-[32px] min-w-[32px] items-center justify-center rounded-md border border-slate-200 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                            title="Redaguoti"
                            aria-label={`Redaguoti ${row.title}`}
                          >
                            <PenLine className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                          {isDeleting ? (
                            <button
                              type="button"
                              onClick={() => {
                                onDeleteRecord(row.id);
                                setConfirmDeleteId(null);
                              }}
                              className="min-h-[32px] rounded-md bg-red-600 px-2.5 text-xs font-semibold text-white hover:bg-red-700"
                            >
                              Trinti?
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(row.id)}
                              className="inline-flex min-h-[32px] min-w-[32px] items-center justify-center rounded-md border border-slate-200 text-red-600 hover:bg-red-50 dark:border-slate-700 dark:text-red-400 dark:hover:bg-red-950/40"
                              title="Ištrinti"
                              aria-label={`Ištrinti ${row.title}`}
                            >
                              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                            </button>
                          )}
                        </div>
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* Pagination */}
      {totalPages > 1 && (
        <div className="flex items-center justify-between border-t border-slate-200 px-4 py-3 text-xs text-slate-600 dark:border-slate-800 dark:text-slate-400 sm:px-5">
          <button
            type="button"
            disabled={safePage === 0}
            onClick={() => setPage((p) => Math.max(0, p - 1))}
            className="min-h-[36px] rounded-lg border border-slate-200 px-3 font-medium disabled:opacity-40 dark:border-slate-700"
          >
            ← Ankstesni
          </button>
          <span className="font-mono tabular-nums">
            {safePage + 1} / {totalPages}
          </span>
          <button
            type="button"
            disabled={safePage + 1 >= totalPages}
            onClick={() => setPage((p) => Math.min(totalPages - 1, p + 1))}
            className="min-h-[36px] rounded-lg border border-slate-200 px-3 font-medium disabled:opacity-40 dark:border-slate-700"
          >
            Kiti →
          </button>
        </div>
      )}
    </section>

    {/* Interactive Cashflow Chart + Smart Insights (Relocated to Journal) */}
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
      <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900 lg:col-span-7">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
              Pinigų srautai pagal mėnesius ({activeChartYear} m.)
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Užveskite žymeklį arba spustelėkite mėnesį detaliai analizei
            </p>
          </div>
          <div className="flex items-center gap-4 text-xs text-slate-600 dark:text-slate-400">
            <span className="inline-flex items-center gap-1.5">
              <span
                className="h-2.5 w-2.5 rounded-xs bg-teal-700 dark:bg-teal-500"
                aria-hidden="true"
              />
              Pajamos
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span
                className="h-2.5 w-2.5 rounded-xs bg-slate-300 dark:bg-slate-600"
                aria-hidden="true"
              />
              Išlaidos
            </span>
          </div>
        </div>

        {/* Live Inspected Month Readout */}
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-100 bg-slate-50/70 px-3.5 py-2.5 text-xs dark:border-slate-800 dark:bg-slate-800/40">
          <span className="font-semibold text-slate-900 dark:text-white">
            {activeMonth.name} {activeChartYear}
          </span>
          <div className="flex flex-wrap items-center gap-4 font-sans tabular-nums">
            <span className="text-teal-700 dark:text-teal-400">
              +{formatEur(activeMonth.inc)}
            </span>
            <span className="text-slate-600 dark:text-slate-300">
              −{formatEur(activeMonth.exp)}
            </span>
            <span
              className={`font-semibold ${
                activeMonth.net >= 0
                  ? 'text-emerald-700 dark:text-emerald-400'
                  : 'text-red-700 dark:text-red-400'
              }`}
            >
              Grynoji eiga: {activeMonth.net >= 0 ? '+' : ''}
              {formatEur(activeMonth.net)}
            </span>
          </div>
        </div>

        <div className="relative mt-4">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 bottom-6 top-1 flex flex-col justify-between"
          >
            <div className="border-t border-dashed border-slate-200/80 dark:border-slate-800" />
            <div className="border-t border-dashed border-slate-200/80 dark:border-slate-800" />
            <div className="border-t border-slate-200 dark:border-slate-800" />
          </div>

          <div
            className="relative grid grid-cols-12 items-end gap-1.5"
            style={{height: isVertical ? 124 : 164}}
          >
            {monthlyData.months.map((m) => {
              const incH = Math.round((m.inc / monthlyData.maxVal) * 100);
              const expH = Math.round((m.exp / monthlyData.maxVal) * 100);
              const isSelected = activeMonth.idx === m.idx;
              return (
                <button
                  key={m.idx}
                  type="button"
                  onClick={() => setHoveredMonth(m.idx)}
                  onMouseEnter={() => setHoveredMonth(m.idx)}
                  onFocus={() => setHoveredMonth(m.idx)}
                  onMouseLeave={() => setHoveredMonth(null)}
                  className={`flex h-full flex-col items-center justify-end gap-1.5 rounded-lg px-0.5 pt-1 transition-colors ${
                    isSelected
                      ? 'bg-slate-100/90 dark:bg-slate-800/70'
                      : 'hover:bg-slate-50/80 dark:hover:bg-slate-800/40'
                  }`}
                  title={`${m.name}: Pajamos ${formatEur(m.inc)} · Išlaidos ${formatEur(m.exp)}`}
                >
                  <div className="flex h-full w-full items-end justify-center gap-0.5">
                    <div
                      className="w-1/2 max-w-[14px] rounded-t-xs bg-teal-700 transition-all duration-200 dark:bg-teal-400"
                      style={{height: `${Math.max(m.inc > 0 ? 6 : 0, incH)}%`}}
                    />
                    <div
                      className="w-1/2 max-w-[14px] rounded-t-xs bg-slate-300 transition-all duration-200 dark:bg-slate-600"
                      style={{height: `${Math.max(m.exp > 0 ? 6 : 0, expH)}%`}}
                    />
                  </div>
                  <span
                    className={`font-mono text-[10px] ${
                      isSelected
                        ? 'font-bold text-slate-900 dark:text-white'
                        : 'text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    {m.short}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Smart Automated Insights Panel */}
      <div className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900 lg:col-span-5">
        <div>
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
              Išmani apskaitos kontrolė
            </h3>
            <span className="text-xs text-slate-500 dark:text-slate-400">
              {insights.length} įžvalgos
            </span>
          </div>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            Automatiniai perspėjimai pagal realų žurnalą
          </p>

          <div className="mt-4 divide-y divide-slate-100 dark:divide-slate-800">
            {insights.map((ins) => (
              <div key={ins.id} className="py-3 first:pt-0 last:pb-0">
                <div className="flex items-start gap-2.5">
                  {ins.severity === 'danger' ? (
                    <AlertTriangle
                      className="mt-0.5 h-4 w-4 shrink-0 text-red-600 dark:text-red-400"
                      aria-hidden="true"
                    />
                  ) : ins.severity === 'warning' ? (
                    <FileWarning
                      className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400"
                      aria-hidden="true"
                    />
                  ) : ins.severity === 'success' ? (
                    <CheckCircle2
                      className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400"
                      aria-hidden="true"
                    />
                  ) : (
                    <Info
                      className="mt-0.5 h-4 w-4 shrink-0 text-teal-700 dark:text-teal-400"
                      aria-hidden="true"
                    />
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-semibold text-slate-900 dark:text-white">
                      {ins.title}
                    </div>
                    <p className="mt-0.5 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                      {ins.detail}
                    </p>
                    {ins.actionLabel && (
                      <button
                        type="button"
                        onClick={() => handleInsightAction(ins)}
                        className="mt-1.5 inline-flex items-center gap-1 text-xs font-semibold text-teal-700 hover:underline dark:text-teal-400"
                      >
                        <span>{ins.actionLabel}</span>
                        <ArrowRight className="h-3 w-3" aria-hidden="true" />
                      </button>
                    )}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  </div>
  );
};
