export interface YearTaxConfig {
  year: number;
  label: string;
  mmaEur: number;
  psdMonthlyCents: number;
  defaultPsdStartMonth: number;
  profitTaxRates: Array<{value: '0' | '7' | '17'; label: string}>;
  smallCompanyRevenueLimitCents: number;
  gpmBracketsEur: Array<{upTo: number | null; rate: number}>;
  dividendGpmRate: number;
  managerFlatPreviewRate: number;
  managerAnalysisLimitCents: number;
  isOfficial: boolean;
  deadlines: Array<{
    date: string;
    form: string;
    desc: string;
    rate: string;
  }>;
}

export const TAX_YEAR_CONFIGS: Record<number, YearTaxConfig> = {
  2026: {
    year: 2026,
    label: '2026 m.',
    mmaEur: 1153,
    psdMonthlyCents: 8048,
    defaultPsdStartMonth: 9,
    profitTaxRates: [
      {value: '0', label: '0 % (pirmi veiklos metai, jei atitinka sąlygas)'},
      {value: '7', label: '7 % (lengvatinis tarifas 2026 m.)'},
      {value: '17', label: '17 % (standartinis tarifas)'},
    ],
    smallCompanyRevenueLimitCents: 30000000,
    gpmBracketsEur: [
      {upTo: 27745.8, rate: 0.15},
      {upTo: 83237.4, rate: 0.2},
      {upTo: 138729, rate: 0.25},
      {upTo: null, rate: 0.32},
    ],
    dividendGpmRate: 0.15,
    managerFlatPreviewRate: 0.15,
    managerAnalysisLimitCents: 10000000,
    isOfficial: true,
    deadlines: [
      {
        date: 'Iki 2027-02-15 / 03-15',
        form: 'GPM312 (Metinė A ir B klasės)',
        desc: 'Vadovo civilinės paslaugų sutarties išmokos ir išmokėti dividendai už 2026 m.',
        rate: '15 % GPM',
      },
      {
        date: 'Iki 2027-05-03',
        form: 'GPM311 (Metinė gyventojo)',
        desc: 'Galutinis vadovo ir nario pajamų deklaravimas bei progresinio GPM perskaičiavimas.',
        rate: '15–32 %',
      },
      {
        date: 'Iki 2027-06-15',
        form: 'PLN204 + Finansinės ataskaitos',
        desc: 'Pelno mokesčio deklaracija VMI ir metinės atskaitomybės pateikimas Registrų centrui.',
        rate: '0 % / 7 % / 17 %',
      },
      {
        date: 'Kiekvieno mėn. paskutinė d.',
        form: 'Sodra · MB nario PSD įmoka',
        desc: 'Minimali 6,98 % PSD įmoka nuo MMA (2026 m. — 80,48 €/mėn.).',
        rate: '80,48 €/mėn.',
      },
    ],
  },
  2027: {
    year: 2027,
    label: '2027 m.',
    mmaEur: 1210,
    psdMonthlyCents: 8446,
    defaultPsdStartMonth: 1,
    profitTaxRates: [
      {value: '0', label: '0 % (jei taikoma pirmųjų metų lengvata)'},
      {value: '7', label: '7 % (lengvatinis tarifas)'},
      {value: '17', label: '17 % (standartinis tarifas)'},
    ],
    smallCompanyRevenueLimitCents: 30000000,
    gpmBracketsEur: [
      {upTo: 29000, rate: 0.15},
      {upTo: 87000, rate: 0.2},
      {upTo: 145000, rate: 0.25},
      {upTo: null, rate: 0.32},
    ],
    dividendGpmRate: 0.15,
    managerFlatPreviewRate: 0.15,
    managerAnalysisLimitCents: 10000000,
    isOfficial: false,
    deadlines: [
      {
        date: 'Iki 2028-02-15 / 03-15',
        form: 'GPM312 (Metinė A ir B klasės)',
        desc: 'Vadovo civilinės paslaugų sutarties išmokos ir išmokėti dividendai už 2027 m.',
        rate: '15 % GPM',
      },
      {
        date: 'Iki 2028-05-02',
        form: 'GPM311 (Metinė gyventojo)',
        desc: 'Galutinis vadovo ir nario pajamų deklaravimas bei progresinio GPM perskaičiavimas.',
        rate: '15–32 %',
      },
      {
        date: 'Iki 2028-06-15',
        form: 'PLN204 + Finansinės ataskaitos',
        desc: 'Pelno mokesčio deklaracija VMI ir metinės atskaitomybės pateikimas Registrų centrui.',
        rate: '0 % / 7 % / 17 %',
      },
      {
        date: 'Kiekvieno mėn. paskutinė d.',
        form: 'Sodra · MB nario PSD įmoka',
        desc: 'Preliminari 6,98 % PSD įmoka (tikslinti pagal patvirtintą 2027 m. MMA).',
        rate: '84,46 €/mėn.*',
      },
    ],
  },
};

export function getTaxYearConfig(yearInput: string | number): YearTaxConfig {
  const num = Number(yearInput);
  if (Number.isFinite(num) && TAX_YEAR_CONFIGS[num]) {
    return TAX_YEAR_CONFIGS[num];
  }
  const latestYear = Math.max(...Object.keys(TAX_YEAR_CONFIGS).map(Number));
  const fallback = TAX_YEAR_CONFIGS[latestYear];
  if (!Number.isFinite(num) || num <= 2000) return TAX_YEAR_CONFIGS[2026];
  return {
    ...fallback,
    year: num,
    label: `${num} m.`,
    isOfficial: false,
    deadlines: fallback.deadlines.map((d) => ({
      ...d,
      date: d.date.replace(String(latestYear + 1), String(num + 1)),
      desc: d.desc.replace(String(latestYear), String(num)),
    })),
  };
}

export function getPsdStartMonthForYear(
  year: number,
  registrationDate?: string,
  configuredStart?: string
): number {
  const cfg = getTaxYearConfig(year);
  if (configuredStart) {
    const parsed = Number(configuredStart);
    if (Number.isInteger(parsed) && parsed >= 1 && parsed <= 12) {
      if (registrationDate && /^\d{4}-\d{2}-\d{2}$/.test(registrationDate)) {
        const regYear = Number(registrationDate.slice(0, 4));
        const regMonth = Number(registrationDate.slice(5, 7));
        if (year > regYear) return 1;
        if (year === regYear) return Math.max(regMonth, parsed);
      }
      return parsed;
    }
  }
  if (registrationDate && /^\d{4}-\d{2}-\d{2}$/.test(registrationDate)) {
    const regYear = Number(registrationDate.slice(0, 4));
    const regMonth = Number(registrationDate.slice(5, 7));
    if (year === regYear) return regMonth;
    if (year > regYear) return 1;
  }
  return cfg.defaultPsdStartMonth;
}

export function getSupportedTaxYears(): string[] {
  return Object.keys(TAX_YEAR_CONFIGS).sort();
}
