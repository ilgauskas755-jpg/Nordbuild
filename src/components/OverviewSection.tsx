import {
  ArrowDownRight,
  ArrowRight,
  ArrowUpRight,
  Building2,
  CheckCircle2,
  ChevronRight,
  Clock,
  Eye,
  FileCheck2,
  FilePlus2,
  FileText,
  FileWarning,
  Mail,
  Wallet,
} from 'lucide-react';
import React, {useMemo} from 'react';
import {COMPANY_INFO, TYPE_LABELS} from '../data/seedData';
import type {AccountingRecord, UserRole} from '../types/accounting';
import {
  formatEur,
  getMissingDocs,
  getPaymentStatus,
  getPaymentStatusLabel,
  getRecordSummary,
} from '../utils/formatters';

interface OverviewSectionProps {
  year: string;
  availableYears: string[];
  onYearChange: (year: string) => void;
  periodLabel: string;
  periodRecords: AccountingRecord[];
  role: UserRole;
  isVertical: boolean;
  onFilterJournal: (
    preset: 'all' | 'income' | 'expense' | 'receivable' | 'overdue'
  ) => void;
  onPreviewDoc: (
    record: AccountingRecord,
    kind: 'file' | 'act' | 'other' | 'bank'
  ) => void;
  onOpenMissing: () => void;
  onOpenBalance: () => void;
  onOpenIssue: () => void;
  onOpenDocuments: () => void;
}

export const OverviewSection: React.FC<OverviewSectionProps> = ({
  year,
  availableYears,
  onYearChange,
  periodLabel,
  periodRecords,
  role,
  isVertical,
  onFilterJournal,
  onPreviewDoc,
  onOpenMissing,
  onOpenBalance,
  onOpenIssue,
  onOpenDocuments,
}) => {
  const summary = useMemo(() => getRecordSummary(periodRecords), [periodRecords]);
  const missingDocs = useMemo(() => getMissingDocs(periodRecords), [periodRecords]);

  const receivables = useMemo(() => {
    const unpaid = periodRecords.filter(
      (r) => r.type === 'income' && !r.paid && r.amount > 0
    );
    const total = unpaid.reduce((acc, r) => acc + r.amount, 0);
    const overdueRows = unpaid.filter((r) => getPaymentStatus(r) === 'overdue');
    const overdue = overdueRows.reduce((acc, r) => acc + r.amount, 0);
    return {count: unpaid.length, total, overdue, overdueRows};
  }, [periodRecords]);

  const reminderMailHref = useMemo(() => {
    if (receivables.overdueRows.length === 0) return '';
    const first = receivables.overdueRows[0];
    const subject = `Priminimas dėl sąskaitos apmokėjimo ${first.number || ''}`.trim();
    const lines = [
      'Sveiki,',
      '',
      `primename apie vėluojančią ${COMPANY_INFO.name} sąskaitą:`,
      ...receivables.overdueRows.map(
        (r) =>
          `• ${r.number || r.title} — ${formatEur(r.amount)}${r.due_date ? ` (terminas: ${r.due_date})` : ''}`
      ),
      '',
      'Jei apmokėjimas jau atliktas, prašome šio pranešimo nepaisyti.',
      '',
      `Pagarbiai,\n${COMPANY_INFO.name}`,
    ];
    return `mailto:?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(lines.join('\n'))}`;
  }, [receivables.overdueRows]);

  const recentRecords = useMemo(
    () =>
      [...periodRecords]
        .sort((a, b) => {
          const dateCmp = b.date.localeCompare(a.date);
          if (dateCmp !== 0) return dateCmp;
          return (b.updated_at || '').localeCompare(a.updated_at || '');
        })
        .slice(0, 5),
    [periodRecords]
  );

  const contractProgress = useMemo(() => {
    const totalBilled = summary.received + receivables.total;
    const paidPct =
      totalBilled > 0
        ? Math.min(100, Math.round((summary.received / totalBilled) * 100))
        : 100;
    const unsignedActs = periodRecords.filter(
      (r) =>
        ['income', 'act'].includes(r.type) &&
        r.document_state !== 'signed' &&
        (r.type === 'act' || Boolean(r.act_name))
    ).length;
    const invoiceCount = periodRecords.filter((r) => r.type === 'income').length;
    return {totalBilled, paidPct, unsignedActs, invoiceCount};
  }, [periodRecords, summary.received, receivables.total]);

  return (
    <div className="space-y-5">
      <div className="flex flex-nowrap items-center justify-between gap-2 sm:gap-3">
        <div className="min-w-0">
          <h2 className="truncate text-base font-bold tracking-tight text-slate-900 dark:text-slate-100 sm:text-lg">
            Finansų rodikliai
          </h2>
          <p className="truncate text-xs text-slate-500 dark:text-slate-400">
            {periodLabel} · Suvestinė
          </p>
        </div>

        <div className="flex shrink-0 items-center gap-1 rounded-lg border border-slate-200 bg-white p-1 dark:border-slate-800 dark:bg-slate-900">
          <button
            type="button"
            onClick={() => onYearChange('all')}
            className={`min-h-[30px] whitespace-nowrap rounded-md px-2.5 text-xs font-semibold transition-colors sm:min-h-[32px] sm:px-3 ${
              year === 'all'
                ? 'bg-[#0A192B] text-white dark:bg-teal-700'
                : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
            }`}
          >
            Visi metai
          </button>
          {availableYears.map((yr) => (
            <button
              key={yr}
              type="button"
              onClick={() => onYearChange(yr)}
              className={`min-h-[30px] whitespace-nowrap rounded-md px-2.5 font-mono text-xs font-semibold transition-colors sm:min-h-[32px] sm:px-3 ${
                year === yr
                  ? 'bg-[#0A192B] text-white dark:bg-teal-700'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
              }`}
            >
              {yr} m.
            </button>
          ))}
        </div>
      </div>

      {/* 6 Core KPI & Action Cards (Mobile: Pajamos, Išlaidos -> Trūkstami dok., Balansas -> Klientai skolingi -> Išrašymas; Desktop: 2 rows of 3) */}
      <div
        className={`grid gap-3 ${
          isVertical ? 'grid-cols-2' : 'grid-cols-1 md:grid-cols-3'
        }`}
      >
        <button
          type="button"
          onClick={() => onFilterJournal('income')}
          className="order-1 group flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-4 text-left transition-colors hover:border-teal-600/50 hover:bg-slate-50/70 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-700 dark:border-slate-800 dark:bg-slate-900 dark:hover:border-teal-500/40 dark:hover:bg-slate-800/60"
        >
          <div className="flex w-full items-center justify-between gap-2">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Pajamos
            </span>
            <ArrowUpRight
              className="h-4 w-4 text-emerald-600 dark:text-emerald-400"
              aria-hidden="true"
            />
          </div>
          <strong className="my-2.5 block font-display text-xl font-semibold tracking-tight text-slate-900 tabular-nums dark:text-white sm:text-2xl">
            {formatEur(summary.received)}
          </strong>
          <span className="text-xs text-slate-500 dark:text-slate-400">
            Tik apmokėtos sąskaitos
          </span>
        </button>

        <button
          type="button"
          onClick={() => onFilterJournal('expense')}
          className="order-2 group flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-4 text-left transition-colors hover:border-teal-600/50 hover:bg-slate-50/70 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-700 dark:border-slate-800 dark:bg-slate-900 dark:hover:border-teal-500/40 dark:hover:bg-slate-800/60"
        >
          <div className="flex w-full items-center justify-between gap-2">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Išlaidos
            </span>
            <ArrowDownRight
              className="h-4 w-4 text-slate-400 dark:text-slate-500"
              aria-hidden="true"
            />
          </div>
          <strong className="my-2.5 block font-display text-xl font-semibold tracking-tight text-slate-900 tabular-nums dark:text-white sm:text-2xl">
            {formatEur(summary.expense)}
          </strong>
          <span className="text-xs text-slate-500 dark:text-slate-400">
            Su vadovo atlygiu ir PSD
          </span>
        </button>

        <button
          type="button"
          onClick={onOpenBalance}
          className="order-4 md:order-3 group flex flex-col justify-between rounded-xl border border-[#163454] bg-[#0A192B] p-4 text-left text-white transition-colors hover:bg-[#132C4A] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-500"
        >
          <div className="flex w-full items-center justify-between gap-2">
            <span className="text-xs font-medium text-slate-300">Balansas</span>
            <Wallet className="h-4 w-4 text-teal-300" aria-hidden="true" />
          </div>
          <strong className="my-2.5 block font-display text-xl font-semibold tracking-tight text-white tabular-nums sm:text-2xl">
            {formatEur(summary.balance)}
          </strong>
          <span className="text-xs text-slate-300">
            Detali suvestinė{' '}
            <ChevronRight className="inline h-3 w-3" aria-hidden="true" />
          </span>
        </button>

        <button
          type="button"
          onClick={onOpenMissing}
          className="order-3 md:order-4 group flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-4 text-left transition-colors hover:border-amber-600/50 hover:bg-slate-50/70 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-700 dark:border-slate-800 dark:bg-slate-900 dark:hover:border-amber-500/40 dark:hover:bg-slate-800/60"
        >
          <div className="flex w-full items-center justify-between gap-2">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Trūkstami dokumentai
            </span>
            <FileWarning
              className={`h-4 w-4 shrink-0 ${
                missingDocs.length > 0
                  ? 'text-amber-600 dark:text-amber-400'
                  : 'text-emerald-600 dark:text-emerald-400'
              }`}
              aria-hidden="true"
            />
          </div>
          <strong className="my-2.5 block font-display text-xl font-semibold tracking-tight text-slate-900 tabular-nums dark:text-white sm:text-2xl">
            {missingDocs.length}
          </strong>
          <span className="text-xs text-slate-500 dark:text-slate-400">
            {missingDocs.length > 0
              ? 'Paspauskite ir peržiūrėkite'
              : 'Visi priedai tvarkoje'}
          </span>
        </button>

        <button
          type="button"
          onClick={() => onFilterJournal('receivable')}
          className={`order-5 flex flex-col justify-between rounded-xl border border-rose-300 bg-rose-50/90 p-4 text-left text-rose-950 transition-colors hover:border-rose-400 hover:bg-rose-100/80 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-600 dark:border-rose-800/70 dark:bg-rose-950/50 dark:text-rose-50 dark:hover:border-rose-700 dark:hover:bg-rose-950/70 ${
            isVertical ? 'col-span-2' : ''
          }`}
        >
          <div className="flex w-full items-center justify-between">
            <span className="text-xs font-medium text-rose-800 dark:text-rose-300">
              Klientai skolingi
            </span>
            {receivables.overdue > 0 && (
              <span className="text-xs font-semibold text-red-700 dark:text-rose-200">
                Vėluoja {formatEur(receivables.overdue)}
              </span>
            )}
          </div>
          <strong className="my-2 block font-display text-2xl font-semibold tracking-tight text-rose-950 tabular-nums dark:text-white">
            {formatEur(receivables.total)}
          </strong>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs text-rose-800/90 dark:text-rose-300">
              {receivables.count} neapmokėtos sąskaitos · Spustelėkite peržiūrai
            </span>
            {reminderMailHref && (
              <a
                href={reminderMailHref}
                onClick={(e) => e.stopPropagation()}
                className="no-print inline-flex items-center gap-1 rounded-md border border-rose-300 bg-white/80 px-2 py-0.5 text-[11px] font-semibold text-rose-800 hover:bg-white dark:border-rose-700 dark:bg-rose-900/50 dark:text-rose-100"
              >
                <Mail className="h-3 w-3" aria-hidden="true" />
                <span>Paruošti priminimą</span>
              </a>
            )}
          </div>
        </button>

        <button
          type="button"
          onClick={onOpenIssue}
          className={`order-6 flex flex-col justify-between rounded-xl border border-teal-800 bg-teal-700 p-4 text-left text-white transition-colors hover:bg-teal-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-700 ${
            isVertical ? 'col-span-2' : ''
          }`}
        >
          <div className="flex w-full items-center justify-between gap-2">
            <span className="text-xs font-medium text-teal-100">
              Dokumentų išrašymas
            </span>
            <FilePlus2 className="h-4 w-4 text-teal-100" aria-hidden="true" />
          </div>
          <div className="my-2">
            <span className="block text-xs font-semibold text-teal-100">
              {COMPANY_INFO.clientName}
            </span>
            <strong className="mt-0.5 block font-display text-base font-bold leading-snug text-white">
              Išrašyti sąskaitą ir darbų aktą
            </strong>
          </div>
          <span className="text-xs text-teal-100">
            Automatinė numeracija NBP / ADA
          </span>
        </button>
      </div>

      {/* Lower Workspace Summary: Recent Operations + Contract & Settlement Progress */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900 lg:col-span-7">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3 dark:border-slate-800">
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                Paskutinės operacijos
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Naujausi {periodLabel.toLowerCase()} apskaitos įrašai
              </p>
            </div>
            <button
              type="button"
              onClick={() => onFilterJournal('all')}
              className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
            >
              <span>Visas žurnalas</span>
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>

          {recentRecords.length === 0 ? (
            <div className="py-10 text-center text-xs text-slate-500 dark:text-slate-400">
              Pasirinktu laikotarpiu operacijų dar nėra.
            </div>
          ) : (
            <div className="mt-3 divide-y divide-slate-100 dark:divide-slate-800">
              {recentRecords.map((row) => {
                const payStatus = getPaymentStatus(row);
                const statusLabel = getPaymentStatusLabel(row);
                const isCredit = row.type === 'income' || row.type === 'bank_in';
                const primaryDocKind: 'file' | 'act' | 'other' | 'bank' | null =
                  row.file_key || row.file_name || row.type === 'income'
                    ? 'file'
                    : row.act_name || row.type === 'act'
                      ? 'act'
                      : row.other_name
                        ? 'other'
                        : row.bank_data
                          ? 'bank'
                          : null;
                return (
                  <div
                    key={row.id}
                    className="flex items-center justify-between gap-3 py-2.5 first:pt-1 last:pb-0"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500 dark:text-slate-400">
                        <span className="font-mono tabular-nums">{row.date}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-medium text-slate-700 dark:text-slate-300">
                          {TYPE_LABELS[row.type]}
                        </span>
                        {row.number && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono">{row.number}</span>
                          </>
                        )}
                      </div>
                      <div className="mt-0.5 truncate text-sm font-medium text-slate-900 dark:text-white">
                        {row.title}
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-2">
                      {role === 'admin' && primaryDocKind && (
                        <button
                          type="button"
                          onClick={() => onPreviewDoc(row, primaryDocKind)}
                          title="Peržiūrėti dokumentą"
                          aria-label={`Peržiūrėti dokumentą: ${row.title}`}
                          className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-teal-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-teal-400 dark:hover:bg-slate-700"
                        >
                          <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      )}
                      <div className="text-right">
                        <div
                          className={`font-sans text-sm font-semibold tabular-nums ${
                            isCredit
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : 'text-slate-900 dark:text-white'
                          }`}
                        >
                          {isCredit ? '+' : ''}
                          {formatEur(row.amount)}
                        </div>
                        <div
                          className={`text-[11px] font-medium ${
                            payStatus === 'paid'
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : payStatus === 'overdue'
                                ? 'text-red-700 dark:text-red-400'
                                : payStatus === 'unpaid'
                                  ? 'text-amber-700 dark:text-amber-400'
                                  : 'text-slate-500 dark:text-slate-400'
                          }`}
                        >
                          {statusLabel}
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        <section className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900 lg:col-span-5">
          <div className="space-y-4">
            <div className="flex items-start justify-between gap-2 border-b border-slate-100 pb-3 dark:border-slate-800">
              <div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                  Atsiskaitymų eiga ir sutartis
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Sąskaitų apmokėjimas ir aktų pasirašymas
                </p>
              </div>
              <Building2
                className="h-4 w-4 shrink-0 text-teal-700 dark:text-teal-400"
                aria-hidden="true"
              />
            </div>

            {/* Payment Collection Progress */}
            <div className="rounded-lg border border-slate-200 bg-slate-50/80 p-3.5 dark:border-slate-800 dark:bg-slate-800/40">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-slate-600 dark:text-slate-300">
                  Apmokėta išrašytų sąskaitų dalis
                </span>
                <span className="font-mono font-bold text-slate-900 tabular-nums dark:text-white">
                  {contractProgress.paidPct} %
                </span>
              </div>
              <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-700">
                <div
                  className="h-full rounded-full bg-teal-700 transition-all duration-300 dark:bg-teal-400"
                  style={{width: `${contractProgress.paidPct}%`}}
                />
              </div>
              <div className="mt-2 flex items-center justify-between text-[11px] text-slate-500 tabular-nums dark:text-slate-400">
                <span>Gauta: {formatEur(summary.received)}</span>
                <span>Išrašyta: {formatEur(contractProgress.totalBilled)}</span>
              </div>
            </div>

            {/* Quick Checklist Indicators */}
            <div className="grid grid-cols-2 gap-2.5 text-xs">
              <div className="rounded-lg border border-slate-200 p-3 dark:border-slate-800">
                <div className="flex items-center gap-1.5 text-slate-500 dark:text-slate-400">
                  <FileText className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>Išrašytos sąskaitos</span>
                </div>
                <strong className="mt-1 block font-display text-lg font-semibold text-slate-900 tabular-nums dark:text-white">
                  {contractProgress.invoiceCount}
                </strong>
              </div>

              <div className="rounded-lg border border-slate-200 p-3 dark:border-slate-800">
                <div className="flex items-center gap-1.5 text-slate-500 dark:text-slate-400">
                  {contractProgress.unsignedActs > 0 ? (
                    <Clock
                      className="h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400"
                      aria-hidden="true"
                    />
                  ) : (
                    <FileCheck2
                      className="h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400"
                      aria-hidden="true"
                    />
                  )}
                  <span>Nepasirašyti aktai</span>
                </div>
                <strong className="mt-1 block font-display text-lg font-semibold text-slate-900 tabular-nums dark:text-white">
                  {contractProgress.unsignedActs}
                </strong>
              </div>
            </div>

            {/* Active Contract Strip */}
            <div className="rounded-lg border border-slate-200/80 px-3.5 py-2.5 text-xs dark:border-slate-800">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-slate-900 dark:text-white">
                  {COMPANY_INFO.clientName}
                </span>
                <span className="font-mono text-[11px] font-semibold text-teal-700 dark:text-teal-400">
                  {COMPANY_INFO.contractNumber}
                </span>
              </div>
              <div className="mt-0.5 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                <span>{COMPANY_INFO.projectTitle}</span>
                <span>Apmokėjimo terminas: 10 d.</span>
              </div>
            </div>
          </div>

          <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3 dark:border-slate-800">
            <span className="inline-flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
              <CheckCircle2
                className="h-3.5 w-3.5 text-teal-700 dark:text-teal-400"
                aria-hidden="true"
              />
              <span>{periodRecords.length} įrašai laikotarpyje</span>
            </span>
            <button
              type="button"
              onClick={onOpenDocuments}
              className="inline-flex items-center gap-1 text-xs font-semibold text-teal-700 hover:underline dark:text-teal-400"
            >
              <span>Dokumentai ir šablonai</span>
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        </section>
      </div>
    </div>
  );
};
