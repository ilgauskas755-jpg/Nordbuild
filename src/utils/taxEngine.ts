import type {
  AccountingRecord,
  TaxDraftResult,
  TaxForecast,
  TaxProfile,
} from '../types/accounting';
import {
  getPsdStartMonthForYear,
  getTaxYearConfig,
} from './taxConfig';

function computeProgressive(
  amount: number,
  brackets: Array<{upTo: number | null; rate: number}>,
  scale = 1
): number {
  let prev = 0;
  let tax = 0;
  for (const bracket of brackets) {
    const cap = bracket.upTo === null ? Infinity : bracket.upTo * scale;
    if (amount <= prev) break;
    const slice = Math.min(amount, cap) - prev;
    if (slice > 0) tax += slice * bracket.rate;
    prev = cap;
  }
  return tax;
}

function taxAmountCents(value: string | undefined | null): number | null {
  if (value === undefined || value === null || String(value).trim() === '') {
    return null;
  }
  const text = String(value).replace(/\s/g, '').replace(',', '.');
  if (!/^\d+(\.\d{1,2})?$/.test(text)) return null;
  const amount = Math.round(Number(text) * 100);
  return Number.isSafeInteger(amount) && amount <= 100000000000 ? amount : null;
}

export function calculateForecastForYear(
  records: AccountingRecord[],
  year: string,
  profile?: Partial<TaxProfile>
): TaxForecast {
  const effectiveYearStr = year === 'all' ? (profile?.year || '2026') : year;
  const effectiveYear = Number(effectiveYearStr);
  const cfg = getTaxYearConfig(effectiveYear);

  if (!Number.isFinite(effectiveYear) || effectiveYear < 2020) {
    return {
      year,
      total: null,
      managerPaid: 0,
      managerGpm: 0,
      balance: 0,
      dividendBase: 0,
      prospectiveDividendGpm: 0,
      psd: 0,
      psdMonths: 0,
      psdMonthly: cfg.psdMonthlyCents,
    };
  }

  const scoped = records.filter((r) => r.date.startsWith(String(effectiveYear)));
  const sumType = (type: AccountingRecord['type'], onlyPaid = false) =>
    scoped
      .filter((r) => r.type === type && (!onlyPaid || r.paid))
      .reduce((acc, r) => acc + (Number(r.amount) || 0), 0);

  const managerPaid = sumType('manager', true);
  const balance =
    sumType('income', true) -
    sumType('expense') -
    sumType('manager') -
    sumType('psd') +
    sumType('bank_in') -
    sumType('bank_out');
  const dividendBase = Math.max(0, balance);
  const managerGpm = Math.round(managerPaid * cfg.managerFlatPreviewRate);
  const prospectiveDividendGpm = Math.round(dividendBase * cfg.dividendGpmRate);

  const customMonthly =
    effectiveYear === 2026
      ? cfg.psdMonthlyCents
      : (taxAmountCents(profile?.psdMonthly) ?? cfg.psdMonthlyCents);
  const startMonth =
    profile?.psdObligation === 'no'
      ? 13
      : getPsdStartMonthForYear(
          effectiveYear,
          profile?.registrationDate,
          profile?.psdStart
        );
  const psdMonths = Math.max(0, Math.min(12, 13 - startMonth));
  const psd = psdMonths * customMonthly;

  return {
    year: String(effectiveYear),
    total: managerGpm + prospectiveDividendGpm + psd,
    managerPaid,
    managerGpm,
    balance,
    dividendBase,
    prospectiveDividendGpm,
    psd,
    psdMonths,
    psdMonthly: customMonthly,
  };
}

export function calculateForecast2026(
  records: AccountingRecord[],
  year: string,
  profile?: Partial<TaxProfile>
): TaxForecast {
  return calculateForecastForYear(records, year, profile);
}

export function calculateLtProgressiveGpm(
  annualEur: number,
  year: number | string = 2026
): number {
  const cfg = getTaxYearConfig(year);
  return computeProgressive(Math.max(0, annualEur), cfg.gpmBracketsEur, 1);
}

export function calculateUkIncomeTax(annualGbp: number): number {
  const allowance = Math.max(0, 12570 - Math.max(0, annualGbp - 100000) / 2);
  const taxable = Math.max(0, annualGbp - allowance);
  return (
    Math.min(taxable, 37700) * 0.2 +
    Math.max(0, Math.min(taxable, 125140) - 37700) * 0.4 +
    Math.max(0, taxable - 125140) * 0.45
  );
}

export const DEFAULT_TAX_PROFILE: TaxProfile = {
  year: '2026',
  ownerResident: 'lt',
  otherInsurance: 'no',
  otherIncome: 'no',
  serviceCountry: 'ee',
  vatStatus: 'no',
  psdObligation: 'yes',
  psdStart: '9',
  psdMonthly: '80.48',
  psdPaid: '0',
  profitRate: '0',
  profitAdjustment: '0',
  rateConfirmed: true,
  accountsConfirmed: true,
  paymentsConfirmed: true,
  managerPaid: '0',
  dividendsPaid: '0',
  providerPaid: '0',
  providerResident: 'lt',
  providerActivity: 'iv',
  paymentFrequency: 'monthly',
  providerA1: 'yes',
  companyCode: '',
  registrationDate: '2026-09-01',
  ownerName: '',
  ownerCode: '',
  providerName: '',
  providerCode: '',
  customerVAT: 'EE100547198',
  estoniaConfirmed: true,
  managerGpmManual: '0',
  dividendGpmManual: '0',
};

export function calculateTaxDraft(
  rows: AccountingRecord[],
  p: TaxProfile,
  selectedYear?: string
): TaxDraftResult {
  const included = rows.filter((r) => r.type !== 'income' || r.paid);
  const year = Number(
    selectedYear && selectedYear !== 'all' ? selectedYear : p.year || 2026
  );
  const cfg = getTaxYearConfig(year);
  const standard = p.ownerResident === 'lt' && p.otherIncome === 'no';

  const total = (type: AccountingRecord['type']) =>
    included
      .filter((r) => r.type === type)
      .reduce((n, r) => n + (Number(r.amount) || 0), 0);

  const result =
    total('income') - total('expense') - total('manager') - total('psd');
  const adjustment = taxAmountCents(p.profitAdjustment || '0');
  const taxable =
    adjustment === null ? null : Math.max(0, result + adjustment);
  const rate = ['0', '7', '17'].includes(p.profitRate)
    ? Number(p.profitRate)
    : null;
  const profitTax =
    rate === null || taxable === null ? null : Math.round((taxable * rate) / 100);

  const managerRows = included.filter((r) => r.type === 'manager');
  const managerSource = managerRows.length ? 'ledger' : 'profile';
  const managerPaid = managerRows.length
    ? managerRows
        .filter((r) => r.paid)
        .reduce((sum, r) => sum + (Number(r.amount) || 0), 0)
    : taxAmountCents(p.managerPaid);

  const dividendsPaid = taxAmountCents(p.dividendsPaid);
  const providerPaid = taxAmountCents(p.providerPaid);
  const psdPaid = included.some((r) => r.type === 'psd')
    ? included
        .filter((r) => r.type === 'psd' && r.paid)
        .reduce((n, r) => n + (Number(r.amount) || 0), 0)
    : taxAmountCents(p.psdPaid);

  const start = getPsdStartMonthForYear(year, p.registrationDate, p.psdStart);
  const monthly =
    year === 2026
      ? cfg.psdMonthlyCents
      : (taxAmountCents(p.psdMonthly) ?? cfg.psdMonthlyCents);
  const psd =
    p.psdObligation === 'no'
      ? 0
      : p.psdObligation === 'yes' &&
          start >= 1 &&
          start <= 12 &&
          monthly !== null
        ? (13 - start) * monthly
        : null;

  let managerGpm: number | null = null;
  if (standard && managerPaid !== null) {
    managerGpm = Math.round(
      computeProgressive(managerPaid, cfg.gpmBracketsEur, 100)
    );
  } else if (!standard) {
    managerGpm = taxAmountCents(p.managerGpmManual);
  }

  const dividendGpm = standard
    ? dividendsPaid === null
      ? null
      : Math.round(dividendsPaid * cfg.dividendGpmRate)
    : taxAmountCents(p.dividendGpmManual);

  const gaps: string[] = [];
  if (!cfg.isOfficial) {
    gaps.push(
      `${year} m. MMA, PSD ir GPM tarifai yra preliminarūs — prieš deklaravimą patikslinkite pagal VMI.`
    );
  }
  const profileChecks: Array<[keyof TaxProfile, string]> = [
    ['ownerResident', 'šefo rezidavimas'],
    ['otherInsurance', 'draustumas kitur'],
    ['otherIncome', 'kitos pajamos'],
    ['serviceCountry', 'paslaugų šalis'],
    ['vatStatus', 'PVM statusas'],
    ['psdObligation', 'PSD prievolė'],
  ];
  for (const [key, label] of profileChecks) {
    if (!p[key] || p[key] === 'unknown') {
      gaps.push(`Patvirtinti veiklos profilio lauką: ${label}.`);
    }
  }
  if (!standard && (managerGpm === null || dividendGpm === null)) {
    gaps.push(
      'Įrašyti pagal pasirinktų metų ir veiklos profilio taisykles patikrintas GPM sumas.'
    );
  }
  if (p.vatStatus === 'yes') {
    gaps.push('PVM mokėtojo deklaracijas ir atskaitymus patikrinti atskirai.');
  }
  if (!p.registrationDate) {
    gaps.push('Įrašyti ir patikrinti įregistravimo datą.');
  }
  if (!p.ownerCode) {
    gaps.push('Įrašyti šefo asmens kodą GPM312 ir GPM311 ruošiniams.');
  }
  if (rate === null || !p.rateConfirmed) {
    gaps.push('Patikrinti ir pasirinkti pelno mokesčio tarifą.');
  }
  if (rate === 0 && total('income') > cfg.smallCompanyRevenueLimitCents) {
    gaps.push('Pajamos viršija 300 000 €: 0 % tarifas pagal šį profilį netinka.');
  }
  if (rate === 7 && total('income') > cfg.smallCompanyRevenueLimitCents) {
    gaps.push('Pajamos viršija 300 000 €: patikrinkite 7 % tarifo taikymą.');
  }
  if (managerPaid !== null && managerPaid > cfg.managerAnalysisLimitCents) {
    gaps.push(
      'Vadovo civilinių paslaugų pajamos viršija 100 000 €: reikalinga išplėstinė analizė.'
    );
  }
  if (psd === null) {
    gaps.push('Patvirtinti PSD prievolės pradžios mėnesį.');
  }
  if (
    p.serviceCountry === 'ee' &&
    (!p.customerVAT || !/^EE\d{9}$/.test(p.customerVAT))
  ) {
    gaps.push(
      'Patikrinti paslaugų gavėjo Estijos PVM kodą ir registracijos galiojimą.'
    );
  }
  if (p.serviceCountry === 'ee' && !p.estoniaConfirmed) {
    gaps.push(
      'Įvertinti MB paslaugų teikimo vietą ir galimą nuolatinę buveinę Estijoje.'
    );
  }
  if (['ee', 'other'].includes(p.serviceCountry) && p.providerA1 !== 'yes') {
    gaps.push(
      'Paslaugų teikėjo A1 pažyma nepatvirtinta: socialinio draudimo šalies klausimas nebaigtas.'
    );
  }
  const missingDocs = included.filter(
    (r) => ['income', 'expense'].includes(r.type) && !r.file_key
  );
  if (missingDocs.length) {
    gaps.push(
      `Trūksta ${missingDocs.length} pajamų / išlaidų pirminių dokumentų priedų.`
    );
  }

  return {
    year,
    result,
    income: total('income'),
    expenses: total('expense') + total('psd'),
    psdCosts: total('psd'),
    psdSource: included.some((r) => r.type === 'psd') ? 'ledger' : 'profile',
    managerCosts: total('manager'),
    taxable,
    profitTax,
    rate,
    managerPaid,
    managerSource,
    dividendsPaid,
    providerPaid,
    managerGpm,
    dividendGpm,
    psd,
    psdPaid,
    psdRemaining:
      psd === null || psdPaid === null ? null : Math.max(0, psd - psdPaid),
    gaps,
    status: gaps.length
      ? 'Ruošinys — yra nepatikrintų punktų'
      : 'Ruošinys — duomenys pažymėti patikrintais; EDS nepateikta',
  };
}
