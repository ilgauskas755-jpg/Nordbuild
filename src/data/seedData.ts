import type {
  AccountingRecord,
  DocumentState,
  EmployeeProfile,
  RecordType,
} from '../types/accounting';

export const COMPANY_INFO = {
  name: 'MB „Nordbuild“',
  code: '',
  registrationDate: '2026-09-01',
  clientName: 'UAB „Caverion Lietuva“',
  contractNumber: '26-VT-0018',
  projectTitle: 'GDC Tallinn P3',
  adminEmail: 'ilgauskas77@gmail.com',
} as const;

export const ACCOUNT_DISPLAY_NAMES: Record<string, string> = {
  'ilgauskas77@gmail.com': 'Ilgas',
  'ilgauskas@mail.ru': 'Tomas',
  'dkelmelis@gmail.com': 'Darius',
  'alionakovalionok@gmail.com': 'Funtia',
};

export function resolveAccountName(
  email: string,
  role?: 'admin' | 'viewer',
  fallback?: string
): string {
  const norm = email.trim().toLowerCase();
  if (ACCOUNT_DISPLAY_NAMES[norm]) return ACCOUNT_DISPLAY_NAMES[norm];
  if (role === 'admin') return 'Ilgas';
  if (fallback && fallback.trim() && fallback !== 'Puntė' && fallback !== 'Alus') {
    return fallback.trim();
  }
  return email.split('@')[0] || email;
}

export const TYPE_LABELS: Record<RecordType, string> = {
  income: 'Pajamos',
  expense: 'Išlaidos',
  manager: 'Vadovo atlygis',
  psd: 'Vadovo PSD',
  withdrawal: 'Dividendai',
  act: 'Darbų aktas',
  bank_in: 'Banko įplauka',
  bank_out: 'Banko išmoka',
};

export const DOCUMENT_STATE_LABELS: Record<Exclude<DocumentState, ''>, string> = {
  prepared: 'Parengtas',
  sent: 'Išsiųstas pasirašyti',
  signed: 'Pasirašytas',
};

export const LT_MONTHS = [
  'Sausis',
  'Vasaris',
  'Kovas',
  'Balandis',
  'Gegužė',
  'Birželis',
  'Liepa',
  'Rugpjūtis',
  'Rugsėjis',
  'Spalis',
  'Lapkritis',
  'Gruodis',
] as const;

export const SEED_RECORDS: AccountingRecord[] = [
  {
    id: 'nb-2026-001',
    type: 'income',
    date: '2026-09-30',
    due_date: '2026-10-10',
    title: 'UAB „Caverion Lietuva“ · GDC Tallinn P3',
    number: 'NBP-2026-001',
    amount: 420000,
    vat: 0,
    paid: true,
    document_state: 'signed',
    file_key: 'demo/nbp-2026-001.pdf',
    file_name: '2026-09-30_Saskaita_Caverion_NBP-2026-001.pdf',
    file_document_date: '2026-09-30',
    file_document_number: 'NBP-2026-001',
    act_name: '2026-09-30_Darbu_aktas_Caverion_ADA-2026-09-30_1.pdf',
    act_document_date: '2026-09-30',
    act_document_number: 'ADA-2026-09-30/1',
    other_name: 'Luminor_2026-10-08.pdf',
    bank_data: true,
    updated_at: '2026-10-08T10:15:00Z',
  },
  {
    id: 'nb-2026-002',
    type: 'act',
    date: '2026-09-30',
    title: 'UAB „Caverion Lietuva“ · Atliktų darbų aktas (rugsėjis)',
    number: 'ADA-2026-09-30/1',
    amount: 0,
    vat: 0,
    paid: false,
    document_state: 'signed',
    file_key: null,
    file_name: null,
    act_name: 'ADA-2026-09-30_1_pasirasytas.pdf',
    act_document_date: '2026-09-30',
    act_document_number: 'ADA-2026-09-30/1',
    updated_at: '2026-10-02T09:00:00Z',
  },
  {
    id: 'nb-2026-003',
    type: 'manager',
    date: '2026-10-05',
    due_date: '2026-10-10',
    title: 'Vadovo atlygis pagal civilinę sutartį',
    number: 'VAD-2026-10',
    amount: 200000,
    vat: 0,
    paid: true,
    file_key: null,
    file_name: null,
    other_name: 'Luminor_pavedimas_VAD-2026-10.pdf',
    bank_data: true,
    updated_at: '2026-10-05T14:20:00Z',
  },
  {
    id: 'nb-2026-004',
    type: 'psd',
    date: '2026-10-15',
    due_date: '2026-10-31',
    title: 'Sodra · MB nario minimali PSD įmoka (spalis)',
    number: 'PSD-2026-10',
    amount: 8048,
    vat: 0,
    paid: true,
    file_key: null,
    file_name: null,
    other_name: 'Luminor_PSD_2026-10.pdf',
    bank_data: true,
    updated_at: '2026-10-15T11:10:00Z',
  },
  {
    id: 'nb-2026-005',
    type: 'income',
    date: '2026-10-31',
    due_date: '2026-11-10',
    title: 'UAB „Caverion Lietuva“ · GDC Tallinn P3 (spalis)',
    number: 'NBP-2026-002',
    amount: 460000,
    vat: 0,
    paid: true,
    document_state: 'signed',
    file_key: 'demo/nbp-2026-002.pdf',
    file_name: '2026-10-31_Saskaita_Caverion_NBP-2026-002.pdf',
    file_document_date: '2026-10-31',
    file_document_number: 'NBP-2026-002',
    act_name: '2026-10-31_Darbu_aktas_ADA-2026-10-31_2.pdf',
    act_document_date: '2026-10-31',
    act_document_number: 'ADA-2026-10-31/2',
    other_name: 'Luminor_2026-11-06.pdf',
    bank_data: true,
    updated_at: '2026-11-06T12:00:00Z',
  },
  {
    id: 'nb-2026-006',
    type: 'expense',
    date: '2026-11-04',
    due_date: '2026-11-14',
    title: 'Tallink Grupp · Komandiruotės keltas Talinas',
    number: 'TLK-88412',
    amount: 16400,
    vat: 0,
    paid: true,
    file_key: 'demo/tlk-88412.pdf',
    file_name: 'Tallink_TLK-88412.pdf',
    updated_at: '2026-11-04T16:40:00Z',
  },
  {
    id: 'nb-2026-007',
    type: 'manager',
    date: '2026-11-05',
    due_date: '2026-11-10',
    title: 'Vadovo atlygis pagal civilinę sutartį',
    number: 'VAD-2026-11',
    amount: 200000,
    vat: 0,
    paid: true,
    file_key: null,
    file_name: null,
    other_name: 'Luminor_pavedimas_VAD-2026-11.pdf',
    bank_data: true,
    updated_at: '2026-11-05T09:30:00Z',
  },
  {
    id: 'nb-2026-008',
    type: 'expense',
    date: '2026-11-18',
    due_date: '2026-11-28',
    title: 'Buhalterinių paslaugų centras MB · Konsultacija',
    number: 'BPC-119',
    amount: 12000,
    vat: 0,
    paid: true,
    file_key: null,
    file_name: null,
    updated_at: '2026-11-18T13:15:00Z',
  },
  {
    id: 'nb-2026-009',
    type: 'income',
    date: '2026-11-30',
    due_date: '2026-12-01',
    title: 'UAB „Caverion Lietuva“ · GDC Tallinn P3 (lapkritis)',
    number: 'NBP-2026-003',
    amount: 480000,
    vat: 0,
    paid: false,
    document_state: 'sent',
    file_key: 'demo/nbp-2026-003.pdf',
    file_name: '2026-11-30_Saskaita_Caverion_NBP-2026-003.pdf',
    file_document_date: '2026-11-30',
    file_document_number: 'NBP-2026-003',
    act_name: '2026-11-30_Darbu_aktas_ADA-2026-11-30_3.pdf',
    act_document_date: '2026-11-30',
    act_document_number: 'ADA-2026-11-30/3',
    updated_at: '2026-11-30T17:00:00Z',
  },
  {
    id: 'nb-2026-010',
    type: 'psd',
    date: '2026-12-02',
    due_date: '2026-12-31',
    title: 'Sodra · MB nario minimali PSD įmoka (lapkritis)',
    number: 'PSD-2026-11',
    amount: 8048,
    vat: 0,
    paid: false,
    file_key: null,
    file_name: null,
    other_name: null,
    updated_at: '2026-12-02T08:10:00Z',
  },
];

export const DEFAULT_EMPLOYEES: EmployeeProfile[] = [
  {
    email: 'alionakovalionok@gmail.com',
    nickname: 'Funtia',
    role: 'viewer',
    enabled: true,
    canIssue: false,
    pauseReason: 'funtia',
  },
  {
    email: 'ilgauskas@mail.ru',
    nickname: 'Tomas',
    role: 'viewer',
    enabled: true,
    canIssue: false,
    pauseReason: 'missing-acts',
  },
  {
    email: 'dkelmelis@gmail.com',
    nickname: 'Darius',
    role: 'viewer',
    enabled: true,
    canIssue: false,
    pauseReason: 'missing-acts',
  },
];

export const SAMPLE_LUMINOR_CSV = `Data;Suma;C/D;Orig. valiuta;Operacijos eilutė (identifikatorius);Mokėjimo paskirtis;Kitos pusės Pavadinimas;Operacijos dok. Nr.
2026-11-30;4800.00;C;EUR;LUM-20261130-001;Apmokėjimas pagal sąskaitą NBP-2026-003 (26-VT-0018);UAB „Caverion Lietuva“;DOC-90812
2026-11-28;80.48;D;EUR;LUM-20261128-002;MB nario PSD įmoka už lapkričio mėn.;Valstybinė mokesčių inspekcija / Sodra;PSD-2026-11
2026-11-25;185.40;D;EUR;LUM-20261125-003;Kuro ir komandiruotės išlaidos Taline;Circle K Lietuva;CK-44190`;

export const VMI_DEADLINES = [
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
];
