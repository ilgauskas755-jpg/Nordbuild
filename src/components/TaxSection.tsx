import {
  AlertTriangle,
  Calculator,
  Calendar,
  Check,
  CheckCircle2,
  Copy,
  FileSpreadsheet,
  Info,
  Printer,
  Scale,
} from 'lucide-react';
import React, {useMemo, useState} from 'react';
import {COMPANY_INFO} from '../data/seedData';
import type {
  AccountingRecord,
  TaxForecast,
  TaxProfile,
  UserRole,
} from '../types/accounting';
import {formatEur, formatGbp, getRecordSummary} from '../utils/formatters';
import {getTaxYearConfig} from '../utils/taxConfig';
import {
  calculateLtProgressiveGpm,
  calculateTaxDraft,
  calculateUkIncomeTax,
  DEFAULT_TAX_PROFILE,
} from '../utils/taxEngine';

interface TaxSectionProps {
  year: string;
  yearRecords: AccountingRecord[];
  forecast: TaxForecast;
  role: UserRole;
  isVertical: boolean;
  taxProfile: TaxProfile;
  onUpdateTaxProfile: (next: TaxProfile) => void;
}

export const TaxSection: React.FC<TaxSectionProps> = ({
  year,
  yearRecords,
  forecast,
  role,
  isVertical,
  taxProfile,
  onUpdateTaxProfile,
}) => {
  const [ltAnnualInput, setLtAnnualInput] = useState('24000');
  const [ukAnnualInput, setUkAnnualInput] = useState('25000');
  const [copiedSummary, setCopiedSummary] = useState(false);
  const [copyError, setCopyError] = useState(false);

  const activeYearLabel = year === 'all' ? taxProfile.year || '2026' : year;
  const activeYearNum = Number(activeYearLabel) || 2026;
  const yearConfig = useMemo(
    () => getTaxYearConfig(activeYearNum),
    [activeYearNum]
  );

  const summary = useMemo(() => getRecordSummary(yearRecords), [yearRecords]);
  const draft = useMemo(
    () => calculateTaxDraft(yearRecords, taxProfile, activeYearLabel),
    [yearRecords, taxProfile, activeYearLabel]
  );

  const ltAnnual = Math.max(0, Number(ltAnnualInput) || 0);
  const ukAnnual = Math.max(0, Number(ukAnnualInput) || 0);
  const ltGpm = useMemo(
    () => calculateLtProgressiveGpm(ltAnnual, activeYearNum),
    [ltAnnual, activeYearNum]
  );
  const ukTax = useMemo(() => calculateUkIncomeTax(ukAnnual), [ukAnnual]);

  const accountantText = useMemo(() => {
    const lines = [
      `${COMPANY_INFO.name} · Buhalterinė suvestinė (${activeYearLabel} m.)`,
      `Pagrindinis užsakovas: ${COMPANY_INFO.clientName} (Sutartis ${COMPANY_INFO.contractNumber}, ${COMPANY_INFO.projectTitle})`,
      `--------------------------------------------------`,
      `Apmokėtos pajamos: ${formatEur(summary.received)}`,
      `Laukiama apmokėjimo: ${formatEur(summary.unpaid)}`,
      `Išlaidos (sąnaudos): ${formatEur(summary.expenseOnly)}`,
      `Vadovo atlygis: ${formatEur(summary.manager)}`,
      `MB nario PSD įmokos (žurnale): ${formatEur(summary.psd)}`,
      `Pinigų likutis: ${formatEur(summary.balance)}`,
      `--------------------------------------------------`,
      `PLN204 preliminarus rezultatas: ${formatEur(draft.result)}`,
      `Pelno mokesčio tarifas: ${draft.rate !== null ? `${draft.rate} %` : 'Nenurodytas'} (${formatEur(draft.profitTax)})`,
      `Vadovo GPM (preliminarus): ${formatEur(forecast.managerGpm)}`,
      `Dividendų GPM rezervas (15 %): ${formatEur(forecast.prospectiveDividendGpm)}`,
      `${activeYearLabel} m. PSD prievolė (${forecast.psdMonths} mėn. × ${formatEur(forecast.psdMonthly)}): ${formatEur(forecast.psd)}`,
      `Visi preliminarūs mokesčiai: ${formatEur(forecast.total)}`,
      `Pastaba dėl PVM: VMI paaiškinimas GM-58728 (Estija, atvirkštinis PVM ${taxProfile.customerVAT || 'EE100547198'}).`,
    ];
    return lines.join('\n');
  }, [activeYearLabel, summary, draft, forecast, taxProfile.customerVAT]);

  const handleCopySummary = async () => {
    setCopyError(false);
    try {
      await navigator.clipboard.writeText(accountantText);
      setCopiedSummary(true);
      setTimeout(() => setCopiedSummary(false), 2500);
    } catch {
      setCopyError(true);
    }
  };

  const updateField = <K extends keyof TaxProfile>(key: K, value: TaxProfile[K]) => {
    onUpdateTaxProfile({...taxProfile, [key]: value});
  };

  return (
    <div className="space-y-5">
      {/* Top Banner Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold tracking-tight text-slate-900 dark:text-white">
            {role === 'admin'
              ? 'Mokesčių prognozė ir VMI paruoštis'
              : 'Mokesčiai ir deklaracijos'}
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {COMPANY_INFO.name} · Preliminarus {activeYearLabel} m. skaičiavimas
          </p>
        </div>

        <div className="no-print flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex min-h-[40px] shrink-0 items-center gap-2 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-3.5 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700/70"
          >
            <Printer className="h-4 w-4" aria-hidden="true" />
            <span>Spausdinti / PDF</span>
          </button>
          <button
            type="button"
            onClick={handleCopySummary}
            className="inline-flex min-h-[40px] shrink-0 items-center gap-2 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-3.5 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700/70"
          >
            {copiedSummary ? (
              <>
                <Check className="h-4 w-4 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                <span>Suvestinė nukopijuota</span>
              </>
            ) : (
              <>
                <Copy className="h-4 w-4" aria-hidden="true" />
                <span>Kopijuoti suvestinę buhalteriui</span>
              </>
            )}
          </button>
        </div>
      </div>

      {copyError && (
        <div
          role="alert"
          className="no-print rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-900 dark:border-amber-800/60 dark:bg-amber-950/40 dark:text-amber-200"
        >
          <div className="mb-2 flex items-center justify-between gap-2 font-semibold">
            <span>Naršyklė neleido nukopijuoti automatiškai — pažymėkite ir nukopijuokite tekstą žemiau:</span>
            <button
              type="button"
              onClick={() => setCopyError(false)}
              className="underline"
            >
              Uždaryti
            </button>
          </div>
          <textarea
            readOnly
            value={accountantText}
            onFocus={(e) => e.currentTarget.select()}
            rows={6}
            className="w-full rounded-lg border border-amber-300 bg-white p-2 font-mono text-[11px] text-slate-900 dark:border-amber-700 dark:bg-slate-900 dark:text-slate-100"
          />
        </div>
      )}

      {/* Preliminary 2026 Tax Forecast Strip */}
      <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-4 dark:border-slate-800">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-[#0A192B] text-white dark:bg-teal-900/60 dark:text-teal-300">
              <Calculator className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                Deklaracijos ir preliminarūs {activeYearLabel} m. mokesčiai
              </h3>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                {forecast.total === null
                  ? 'Automatinė prognozė paruošta tik 2026 m.'
                  : role === 'admin'
                    ? 'Šefo GPM + PSD + dividendų bazė · Pagal realiai apmokėtas pajamas (nuo rugsėjo 1 d.)'
                    : 'Preliminarus skaičiavimas · Pagal realiai apmokėtas pajamas (nuo rugsėjo 1 d.)'}
              </p>
            </div>
          </div>

          <div className="text-right">
            <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Deklaracijos ir mokesčiai · {activeYearLabel}
            </div>
            <strong className="font-display text-2xl font-bold text-slate-900 tabular-nums dark:text-white">
              {forecast.total === null ? 'Neparengta' : formatEur(forecast.total)}
            </strong>
          </div>
        </div>

        <div
          className={`mt-4 grid gap-3 ${
            isVertical ? 'grid-cols-1' : 'grid-cols-2 lg:grid-cols-4'
          }`}
        >
          <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3.5 dark:border-slate-800 dark:bg-slate-800/40">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Vadovo atlygio GPM (15 %)
            </span>
            <strong className="mt-1.5 block font-display text-lg font-semibold text-slate-900 tabular-nums dark:text-white">
              {formatEur(forecast.managerGpm)}
            </strong>
            <span className="mt-1 block text-xs text-slate-500 dark:text-slate-400">
              Bazė: {formatEur(forecast.managerPaid)}
            </span>
          </div>

          <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3.5 dark:border-slate-800 dark:bg-slate-800/40">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Dividendų GPM rezervas (15 %)
            </span>
            <strong className="mt-1.5 block font-display text-lg font-semibold text-slate-900 tabular-nums dark:text-white">
              {formatEur(forecast.prospectiveDividendGpm)}
            </strong>
            <span className="mt-1 block text-xs text-slate-500 dark:text-slate-400">
              Likutis dividendams: {formatEur(forecast.dividendBase)}
            </span>
          </div>

          <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3.5 dark:border-slate-800 dark:bg-slate-800/40">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
              MB nario PSD ({forecast.psdMonths} mėn.)
            </span>
            <strong className="mt-1.5 block font-display text-lg font-semibold text-slate-900 tabular-nums dark:text-white">
              {formatEur(forecast.psd)}
            </strong>
            <span className="mt-1 block text-xs text-slate-500 dark:text-slate-400">
              {forecast.psdMonths} × {formatEur(forecast.psdMonthly)} / mėn.
            </span>
          </div>

          <div className="rounded-lg border border-teal-200 bg-teal-50/70 p-3.5 dark:border-teal-900/50 dark:bg-teal-950/30">
            <span className="text-xs font-medium text-teal-800 dark:text-teal-300">
              Pelno mokestis (PLN204)
            </span>
            <strong className="mt-1.5 block font-display text-lg font-semibold text-teal-950 tabular-nums dark:text-white">
              {draft.profitTax === null ? '—' : formatEur(draft.profitTax)}
            </strong>
            <span className="mt-1 block text-xs text-teal-800/80 dark:text-teal-300/80">
              Tarifas: {draft.rate !== null ? `${draft.rate} %` : 'Nepasirinkta'}
            </span>
          </div>
        </div>

        <div className="mt-4 flex items-start gap-2.5 rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-600 dark:border-slate-800 dark:bg-slate-800/40 dark:text-slate-300">
          <Info className="mt-0.5 h-4 w-4 shrink-0 text-teal-700 dark:text-teal-400" aria-hidden="true" />
          <span>
            <strong>PVM pastaba (VMI GM-58728):</strong> paslaugos teikiamos
            Estijos statybvietėje ({COMPANY_INFO.projectTitle}), todėl taikomas
            atvirkštinis PVM ({taxProfile.customerVAT || 'EE100547198'}). LT PVM
            ribos skaičiuojamos atskirai nuo vietinių sandorių.
          </span>
        </div>
      </section>

      {/* Interactive PLN204 Profile & Readiness Checklist */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900 lg:col-span-7">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3 dark:border-slate-800">
            <div className="flex items-center gap-2">
              <FileSpreadsheet className="h-4 w-4 text-teal-700 dark:text-teal-400" aria-hidden="true" />
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                PLN204 ir veiklos profilio nustatymai
              </h3>
            </div>
            <button
              type="button"
              onClick={() => onUpdateTaxProfile(DEFAULT_TAX_PROFILE)}
              className="text-xs font-medium text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white"
            >
              Atstatyti numatytuosius
            </button>
          </div>

          <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
              Pelno mokesčio tarifas
              <select
                value={taxProfile.profitRate}
                onChange={(e) =>
                  updateField(
                    'profitRate',
                    e.target.value as TaxProfile['profitRate']
                  )
                }
                className="mt-1.5 min-h-[40px] w-full rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              >
                {yearConfig.profitTaxRates.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </label>

            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
              Paslaugų teikimo šalis
              <select
                value={taxProfile.serviceCountry}
                onChange={(e) =>
                  updateField(
                    'serviceCountry',
                    e.target.value as TaxProfile['serviceCountry']
                  )
                }
                className="mt-1.5 min-h-[40px] w-full rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              >
                <option value="ee">Estija (GDC Tallinn · EE PVM)</option>
                <option value="lt">Lietuva</option>
                <option value="other">Kita ES / trečioji šalis</option>
              </select>
            </label>

            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
              Užsakovo PVM kodas
              <input
                type="text"
                value={taxProfile.customerVAT}
                onChange={(e) => updateField('customerVAT', e.target.value.toUpperCase())}
                placeholder="EE100547198"
                className="mt-1.5 min-h-[40px] w-full rounded-lg border border-slate-200 bg-white px-3 font-mono text-xs font-normal text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              />
            </label>

            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
              Vadovo asmens kodas (GPM312/311)
              <input
                type="text"
                inputMode="numeric"
                maxLength={11}
                value={taxProfile.ownerCode}
                onChange={(e) => updateField('ownerCode', e.target.value.replace(/\D/g, ''))}
                placeholder="3XXXXXXXXXX"
                className="mt-1.5 min-h-[40px] w-full rounded-lg border border-slate-200 bg-white px-3 font-mono text-xs font-normal text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              />
            </label>

            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
              Išmokėti dividendai (EUR)
              <input
                type="text"
                inputMode="decimal"
                value={taxProfile.dividendsPaid}
                onChange={(e) => updateField('dividendsPaid', e.target.value)}
                className="mt-1.5 min-h-[40px] w-full rounded-lg border border-slate-200 bg-white px-3 font-mono text-xs font-normal text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              />
            </label>

            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
              PSD prievolė nuo mėnesio
              <select
                value={taxProfile.psdStart}
                onChange={(e) => updateField('psdStart', e.target.value)}
                className="mt-1.5 min-h-[40px] w-full rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              >
                <option value="9">Nuo rugsėjo (9 mėn. · 4 mėn. 2026 m.)</option>
                <option value="1">Nuo sausio (visus metus)</option>
                <option value="10">Nuo spalio (3 mėn.)</option>
              </select>
            </label>
          </div>

          <div className="mt-4 flex flex-wrap gap-4 border-t border-slate-100 pt-3 text-xs dark:border-slate-800">
            <label className="inline-flex cursor-pointer items-center gap-2 text-slate-700 dark:text-slate-300">
              <input
                type="checkbox"
                checked={taxProfile.rateConfirmed}
                onChange={(e) => updateField('rateConfirmed', e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-teal-700"
              />
              <span>Tarifas patikrintas</span>
            </label>

            <label className="inline-flex cursor-pointer items-center gap-2 text-slate-700 dark:text-slate-300">
              <input
                type="checkbox"
                checked={taxProfile.estoniaConfirmed}
                onChange={(e) => updateField('estoniaConfirmed', e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-teal-700"
              />
              <span>Estijos PVM / buveinė įvertinta</span>
            </label>
          </div>
        </section>

        {/* Readiness Audit Card */}
        <section className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900 lg:col-span-5">
          <div>
            <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-3 dark:border-slate-800">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                Deklaracijų paruošties patikra
              </h3>
              {draft.gaps.length === 0 ? (
                <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
              ) : (
                <AlertTriangle className="h-4 w-4 text-amber-600 dark:text-amber-400" aria-hidden="true" />
              )}
            </div>

            <div className="mt-3 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-800 dark:border-slate-800 dark:bg-slate-800/40 dark:text-slate-200">
              {draft.status}
            </div>

            <div className="mt-3 grid grid-cols-2 gap-2 text-xs">
              <div className="rounded-lg border border-slate-100 p-2.5 dark:border-slate-800">
                <span className="text-slate-500 dark:text-slate-400">
                  Apmokestinamas pelnas
                </span>
                <strong className="mt-0.5 block font-sans text-sm font-semibold text-slate-900 tabular-nums dark:text-white">
                  {formatEur(draft.taxable)}
                </strong>
              </div>
              <div className="rounded-lg border border-slate-100 p-2.5 dark:border-slate-800">
                <span className="text-slate-500 dark:text-slate-400">
                  Liko sumokėti PSD
                </span>
                <strong className="mt-0.5 block font-sans text-sm font-semibold text-slate-900 tabular-nums dark:text-white">
                  {formatEur(draft.psdRemaining)}
                </strong>
              </div>
            </div>

            {draft.gaps.length > 0 ? (
              <ul className="mt-3 space-y-1.5 text-xs text-amber-800 dark:text-amber-300">
                {draft.gaps.map((gap, idx) => (
                  <li key={idx} className="flex items-start gap-2">
                    <span className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-amber-500" />
                    <span>{gap}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-3 text-xs text-emerald-700 dark:text-emerald-400">
                Visi profilio duomenys ir pirminiai priedai užpildyti deklaravimui.
              </p>
            )}
          </div>
        </section>
      </div>

      {/* Admin Only: LT vs UK Progressive Tax Comparator */}
      {role === 'admin' && (
        <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center gap-2 border-b border-slate-100 pb-3 dark:border-slate-800">
            <Scale className="h-4 w-4 text-teal-700 dark:text-teal-400" aria-hidden="true" />
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                Vadovo GPM skaičiuoklė: Lietuva vs Jungtinė Karalystė
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Palyginimas tik administratoriui pagal {activeYearLabel} m. progresinius tarifus
                {!yearConfig.isOfficial ? ' (preliminarūs)' : ''}
              </p>
            </div>
          </div>

          <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-2">
            <div className="rounded-lg border border-slate-200 p-4 dark:border-slate-800">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-slate-900 dark:text-white">
                  Lietuva · Vadovo civilinė sutartis (15–32 %)
                </span>
                <span className="font-mono text-xs text-slate-500">EUR</span>
              </div>
              <label className="mt-3 block text-xs font-medium text-slate-600 dark:text-slate-400">
                Metinė vadovo išmoka, €
                <input
                  type="number"
                  min={0}
                  step={500}
                  value={ltAnnualInput}
                  onChange={(e) => setLtAnnualInput(e.target.value)}
                  className="mt-1 min-h-[40px] w-full rounded-lg border border-slate-200 bg-white px-3 font-mono text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                />
              </label>
              <div className="mt-3 flex items-center justify-between border-t border-slate-100 pt-2.5 text-xs dark:border-slate-800">
                <span className="text-slate-500 dark:text-slate-400">
                  Apskaičiuotas GPM ({ltAnnual > 0 ? Math.round((ltGpm / ltAnnual) * 100) : 0} %):
                </span>
                <strong className="font-display text-base font-bold text-slate-900 tabular-nums dark:text-white">
                  {formatEur(Math.round(ltGpm * 100))}
                </strong>
              </div>
            </div>

            <div className="rounded-lg border border-slate-200 p-4 dark:border-slate-800">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-slate-900 dark:text-white">
                  UK Income Tax (£12,570 neapmokestinama)
                </span>
                <span className="font-mono text-xs text-slate-500">GBP</span>
              </div>
              <label className="mt-3 block text-xs font-medium text-slate-600 dark:text-slate-400">
                Metinės pajamos, £
                <input
                  type="number"
                  min={0}
                  step={500}
                  value={ukAnnualInput}
                  onChange={(e) => setUkAnnualInput(e.target.value)}
                  className="mt-1 min-h-[40px] w-full rounded-lg border border-slate-200 bg-white px-3 font-mono text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                />
              </label>
              <div className="mt-3 flex items-center justify-between border-t border-slate-100 pt-2.5 text-xs dark:border-slate-800">
                <span className="text-slate-500 dark:text-slate-400">
                  UK Income Tax ({ukAnnual > 0 ? Math.round((ukTax / ukAnnual) * 100) : 0} %):
                </span>
                <strong className="font-display text-base font-bold text-slate-900 tabular-nums dark:text-white">
                  {formatGbp(ukTax)}
                </strong>
              </div>
            </div>
          </div>
        </section>
      )}

      {/* VMI & Sodra Calendar Deadlines */}
      <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center gap-2 border-b border-slate-100 pb-3 dark:border-slate-800">
          <Calendar className="h-4 w-4 text-teal-700 dark:text-teal-400" aria-hidden="true" />
          <h3 className="text-sm font-bold text-slate-900 dark:text-white">
            VMI ir Sodra deklaravimo kalendorius ({activeYearLabel} m.)
          </h3>
        </div>

        <div className="mt-3 divide-y divide-slate-100 dark:divide-slate-800">
          {yearConfig.deadlines.map((item) => (
            <div
              key={item.form}
              className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-1 last:pb-0"
            >
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="font-mono font-semibold text-teal-700 dark:text-teal-400">
                    {item.date}
                  </span>
                  <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
                    ·
                  </span>
                  <strong className="text-slate-900 dark:text-white">
                    {item.form}
                  </strong>
                </div>
                <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                  {item.desc}
                </p>
              </div>
              <span className="shrink-0 font-mono text-xs font-semibold text-slate-700 dark:text-slate-300">
                {item.rate}
              </span>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
};
