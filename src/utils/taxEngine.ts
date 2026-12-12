import type {
  AccountingRecord,
  TaxDraftResult,
  TaxForecast,
  TaxProfile,
} from '../types/accounting';

export function calculateForecast2026(
  records: AccountingRecord[],
  year: string
): TaxForecast {
  if (year !== '2026' && year !== 'all') {
    return {
      year,
      total: null,
      managerPaid: 0,
      managerGpm: 0,
      balance: 0,
      dividendBase: 0,
      prospectiveDividendGpm: 0,
      psd: 0,
      psdMonths: 4,
      psdMonthly: 8048,
    };
  }

  const scoped = records.filter((r) => r.date.startsWith('2026'));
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
  const managerGpm = Math.round(managerPaid * 0.15);
  const prospectiveDividendGpm = Math.round(dividendBase * 0.15);
  const psdMonthly = 8048;
  const psdMonths = 4;
  const psd = psdMonths * psdMonthly;

  return {
    year: '2026',
    total: managerGpm + prospectiveDividendGpm + psd,
    managerPaid,
    managerGpm,
    balance,
    dividendBase,
    prospectiveDividendGpm,
    psd,
    psdMonths,
    psdMonthly,
  };
}

export function calculateLtProgressiveGpm(annualEur: number): number {
  return (
    Math.min(annualEur, 27745.8) * 0.15 +
    Math.max(0, Math.min(annualEur, 83237.4) - 27745.8) * 0.2 +
    Math.max(0, Math.min(annualEur, 138729) - 83237.4) * 0.25 +
    Math.max(0, annualEur - 138729) * 0.32
  );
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

function taxAmountCents(value: string | undefined | null): number | null {
  if (value === undefined || value === null || String(value).trim() === '') {
    return null;
  }
  const text = String(value).replace(/\s/g, '').replace(',', '.');
  if (!/^\d+(\.\d{1,2})?$/.test(text)) return null;
  const amount = Math.round(Number(text) * 100);
  return Number.isSafeInteger(amount) && amount <= 100000000000 ? amount : null;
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
  p: TaxProfile
): TaxDraftResult {
  const included = rows.filter((r) => r.type !== 'income' || r.paid);
  const year = Number(p.year || 2026);
  const standard =
    year === 2026 && p.ownerResident === 'lt' && p.otherIncome === 'no';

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

  const start = Number(p.psdStart);
  const monthly = year === 2026 ? 8048 : taxAmountCents(p.psdMonthly);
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
      Math.min(managerPaid, 2774580) * 0.15 +
        Math.max(0, Math.min(managerPaid, 8323740) - 2774580) * 0.2 +
        Math.max(0, Math.min(managerPaid, 13872900) - 8323740) * 0.25 +
        Math.max(0, managerPaid - 13872900) * 0.32
    );
  } else if (!standard) {
    managerGpm = taxAmountCents(p.managerGpmManual);
  }

  const dividendGpm = standard
    ? dividendsPaid === null
      ? null
      : Math.round(dividendsPaid * 0.15)
    : taxAmountCents(p.dividendGpmManual);

  const gaps: string[] = [];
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
  if (rate === 0 && total('income') > 30000000) {
    gaps.push('Pajamos viršija 300 000 €: 0 % tarifas pagal šį profilį netinka.');
  }
  if (rate === 7 && total('income') > 30000000) {
    gaps.push('Pajamos viršija 300 000 €: patikrinkite 7 % tarifo taikymą.');
  }
  if (managerPaid !== null && managerPaid > 10000000) {
    gaps.push(
      'Vadovo civilinių paslaugų pajamos viršija 100 000 €: reikalinga išplėstinė analizė.'
    );
  }
  if (psd === null) {
    gaps.push('Patvirtinti PSD prievolės pradžios mėnesį.');
  }
  if (p.serviceCountry === 'ee' && (!p.customerVAT || !/^EE\d{9}$/.test(p.customerVAT))) {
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
