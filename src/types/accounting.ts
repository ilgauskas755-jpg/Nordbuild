export type RecordType =
  | 'income'
  | 'expense'
  | 'manager'
  | 'psd'
  | 'withdrawal'
  | 'act'
  | 'bank_in'
  | 'bank_out';

export type DocumentState = '' | 'prepared' | 'sent' | 'signed';

export type UserRole = 'admin' | 'viewer';

export type NavTab = 'overview' | 'journal' | 'documents' | 'taxes' | 'cabinet';

export type ThemeMode = 'light' | 'dark' | 'system';

export type PaymentStatus = 'paid' | 'unpaid' | 'overdue' | 'na';

export interface AccountingRecord {
  id: string;
  type: RecordType;
  date: string;
  due_date?: string;
  title: string;
  number: string;
  amount: number; // in cents
  vat: number; // in cents
  paid: boolean;
  document_state?: DocumentState;
  file_key: string | null;
  file_name: string | null;
  file_document_date?: string;
  file_document_number?: string;
  act_name?: string | null;
  act_document_date?: string;
  act_document_number?: string;
  other_name?: string | null;
  bank_data?: boolean;
  link_warning?: string;
  updated_at?: string;
}

export interface EmployeeProfile {
  email: string;
  nickname: string;
  role: UserRole;
  enabled: boolean;
  canIssue: boolean;
  pauseReason?: string | null;
}

export interface BalanceSummary {
  income: number;
  received: number;
  unpaid: number;
  expense: number;
  expenseOnly: number;
  manager: number;
  psd: number;
  bankIn: number;
  bankOut: number;
  balance: number;
}

export interface MissingDocItem {
  row: AccountingRecord;
  text: string;
}

export interface TaxForecast {
  year: string;
  total: number | null;
  managerPaid: number;
  managerGpm: number;
  balance: number;
  dividendBase: number;
  prospectiveDividendGpm: number;
  psd: number;
  psdMonths: number;
  psdMonthly: number;
}

export interface TaxProfile {
  year: string;
  ownerResident: 'lt' | 'other' | 'unknown';
  otherInsurance: 'yes' | 'no' | 'unknown';
  otherIncome: 'yes' | 'no' | 'unknown';
  serviceCountry: 'lt' | 'ee' | 'other' | 'unknown';
  vatStatus: 'yes' | 'no' | 'unknown';
  psdObligation: 'yes' | 'no' | 'unknown';
  psdStart: string;
  psdMonthly: string;
  psdPaid: string;
  profitRate: '0' | '7' | '17' | '';
  profitAdjustment: string;
  rateConfirmed: boolean;
  accountsConfirmed: boolean;
  paymentsConfirmed: boolean;
  managerPaid: string;
  dividendsPaid: string;
  providerPaid: string;
  providerResident: 'lt' | 'other' | 'unknown';
  providerActivity: 'iv' | 'company' | 'other' | 'unknown';
  paymentFrequency: 'monthly' | 'quarterly' | 'other' | 'unknown';
  providerA1: 'yes' | 'no' | 'unknown';
  companyCode: string;
  registrationDate: string;
  ownerName: string;
  ownerCode: string;
  providerName: string;
  providerCode: string;
  customerVAT: string;
  estoniaConfirmed: boolean;
  managerGpmManual: string;
  dividendGpmManual: string;
}

export interface TaxDraftResult {
  year: number;
  result: number;
  income: number;
  expenses: number;
  psdCosts: number;
  psdSource: 'ledger' | 'profile';
  managerCosts: number;
  taxable: number | null;
  profitTax: number | null;
  rate: number | null;
  managerPaid: number | null;
  managerSource: 'ledger' | 'profile';
  dividendsPaid: number | null;
  providerPaid: number | null;
  managerGpm: number | null;
  dividendGpm: number | null;
  psd: number | null;
  psdPaid: number | null;
  psdRemaining: number | null;
  gaps: string[];
  status: string;
}

export interface BankCsvRow {
  i: number;
  raw: Record<string, string>;
  date: string;
  sum: number;
  direction: 'C' | 'D' | '';
  currency: string;
  type: 'bank_in' | 'bank_out' | '';
  ref: string;
  party: string;
  purpose: string;
  refdoc: string;
  valid: boolean;
  imported?: boolean;
  candidates: AccountingRecord[];
}

export interface SmartInsight {
  id: string;
  severity: 'info' | 'warning' | 'danger' | 'success';
  title: string;
  detail: string;
  actionLabel?: string;
  actionType?: 'filter-overdue' | 'open-missing' | 'open-issue' | 'open-taxes';
}
