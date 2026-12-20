import {LT_MONTHS, TYPE_LABELS} from '../data/seedData';
import type {
  AccountingRecord,
  BalanceSummary,
  MissingDocItem,
  PaymentStatus,
  RecordType,
  SmartInsight,
} from '../types/accounting';

const EUR_FORMAT = new Intl.NumberFormat('lt-LT', {
  style: 'currency',
  currency: 'EUR',
});

const PLAIN_AMOUNT_FORMAT = new Intl.NumberFormat('lt-LT', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

const GBP_FORMAT = new Intl.NumberFormat('en-GB', {
  style: 'currency',
  currency: 'GBP',
});

function formatWithNarrowGroup(
  formatter: Intl.NumberFormat,
  value: number
): string {
  return formatter
    .formatToParts(value)
    .map((part) => (part.type === 'group' ? '\u202F' : part.value))
    .join('');
}

export function formatAmountPlain(cents: number | null | undefined): string {
  if (cents === null || cents === undefined || !Number.isFinite(Number(cents))) {
    return '—';
  }
  return formatWithNarrowGroup(PLAIN_AMOUNT_FORMAT, Number(cents) / 100);
}

export function formatEur(cents: number | null | undefined): string {
  if (cents === null || cents === undefined || !Number.isFinite(Number(cents))) {
    return '—';
  }
  return formatWithNarrowGroup(EUR_FORMAT, Number(cents) / 100);
}

export function formatGbp(pounds: number): string {
  return GBP_FORMAT.format(Number(pounds) || 0);
}

export function parseDecimalAmount(raw: string): number {
  const cleaned = String(raw)
    .trim()
    .replace(/[\s\u00a0]/g, '')
    .replace(',', '.');
  return /^\d+(?:\.\d{0,2})?$/.test(cleaned) ? Number(cleaned) : NaN;
}

export function todayVilnius(): string {
  return new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Europe/Vilnius',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

export function isOtherDocType(type: RecordType): boolean {
  return ['manager', 'psd', 'withdrawal', 'bank_in', 'bank_out'].includes(type);
}

export function fileLabelForType(type: RecordType): string {
  return isOtherDocType(type) ? 'Kitas dokumentas' : 'Sąskaita faktūra';
}

export function requiresPayment(row: AccountingRecord): boolean {
  return (
    ['income', 'expense', 'manager', 'psd', 'withdrawal'].includes(row.type) &&
    row.amount > 0
  );
}

export function getPaymentStatus(
  row: AccountingRecord,
  today = todayVilnius()
): PaymentStatus {
  if (!requiresPayment(row)) return 'na';
  if (row.paid) return 'paid';
  if (row.due_date && row.due_date < today) return 'overdue';
  return 'unpaid';
}

export function getPaymentStatusLabel(row: AccountingRecord): string {
  const status = getPaymentStatus(row);
  if (status === 'paid') return 'Apmokėta';
  if (status === 'unpaid') return 'Laukia apmokėjimo';
  if (status === 'overdue') return 'Vėluoja';
  if (row.type === 'act') return 'Darbų aktas';
  return 'Banko operacija';
}

export function getRecordSummary(rows: AccountingRecord[]): BalanceSummary {
  const sumType = (type: RecordType) =>
    rows
      .filter((r) => r.type === type)
      .reduce((acc, r) => acc + (Number(r.amount) || 0), 0);

  const income = sumType('income');
  const received = rows
    .filter((r) => r.type === 'income' && r.paid)
    .reduce((acc, r) => acc + (Number(r.amount) || 0), 0);
  const expenseOnly = sumType('expense');
  const manager = sumType('manager');
  const psd = sumType('psd');
  const expense = expenseOnly + manager + psd;
  const bankIn = sumType('bank_in');
  const bankOut = sumType('bank_out');

  return {
    income,
    received,
    unpaid: income - received,
    expense,
    expenseOnly,
    manager,
    psd,
    bankIn,
    bankOut,
    balance: received - expense + bankIn - bankOut,
  };
}

export function isMissingInvoiceFile(row: AccountingRecord): boolean {
  return ['income', 'expense'].includes(row.type) && !row.file_key;
}

export function getMissingDocMessage(row: AccountingRecord): string {
  if (row.link_warning) return row.link_warning;
  if (isMissingInvoiceFile(row)) return 'Trūksta sąskaitos faktūros';
  if (isOtherDocType(row.type) && !row.other_name) return 'Trūksta banko išrašo';
  return '';
}

export function getMissingDocs(rows: AccountingRecord[]): MissingDocItem[] {
  const out: MissingDocItem[] = [];
  for (const row of rows) {
    const text = getMissingDocMessage(row);
    if (text) out.push({row, text});
    if (
      ['income', 'act'].includes(row.type) &&
      ['prepared', 'sent'].includes(row.document_state || '')
    ) {
      out.push({row, text: 'Trūksta Caverion pasirašyto darbų akto'});
    }
  }
  return out;
}

export function numberToWordsLt(whole: number): string {
  const units = [
    '',
    'vienas',
    'du',
    'trys',
    'keturi',
    'penki',
    'šeši',
    'septyni',
    'aštuoni',
    'devyni',
  ];
  const teens = [
    'dešimt',
    'vienuolika',
    'dvylika',
    'trylika',
    'keturiolika',
    'penkiolika',
    'šešiolika',
    'septyniolika',
    'aštuoniolika',
    'devyniolika',
  ];
  const tens = [
    '',
    '',
    'dvidešimt',
    'trisdešimt',
    'keturiasdešimt',
    'penkiasdešimt',
    'šešiasdešimt',
    'septyniasdešimt',
    'aštuoniasdešimt',
    'devyniasdešimt',
  ];

  const plural = (n: number, one: string, few: string, many: string) =>
    (n % 100 >= 11 && n % 100 <= 19) || n % 10 === 0
      ? many
      : n % 10 === 1
        ? one
        : few;

  const triplet = (n: number): string => {
    const parts: string[] = [];
    if (n >= 100) {
      const h = Math.floor(n / 100);
      parts.push(h === 1 ? 'šimtas' : `${units[h]} šimtai`);
      n %= 100;
    }
    if (n >= 10 && n < 20) {
      parts.push(teens[n - 10]);
    } else {
      if (n >= 20) parts.push(tens[Math.floor(n / 10)]);
      if (n % 10) parts.push(units[n % 10]);
    }
    return parts.join(' ');
  };

  if (whole === 0) return 'nulis';
  let remaining = whole;
  const out: string[] = [];
  const scales: Array<[number, string, string, string]> = [
    [1e9, 'milijardas', 'milijardai', 'milijardų'],
    [1e6, 'milijonas', 'milijonai', 'milijonų'],
    [1e3, 'tūkstantis', 'tūkstančiai', 'tūkstančių'],
  ];
  for (const [div, one, few, many] of scales) {
    const chunk = Math.floor(remaining / div);
    if (chunk) {
      out.push(`${triplet(chunk)} ${plural(chunk, one, few, many)}`);
      remaining %= div;
    }
  }
  if (remaining) out.push(triplet(remaining));
  return out.join(' ');
}

export function amountToWordsLt(cents: number): string {
  const euros = Math.floor(cents / 100);
  const mod = euros % 100;
  const unit =
    (mod >= 11 && mod <= 19) || euros % 10 === 0
      ? 'eurų'
      : euros % 10 === 1
        ? 'euras'
        : 'eurai';
  return `${numberToWordsLt(euros)} ${unit} ${String(cents % 100).padStart(2, '0')} ct`;
}

export function defaultIssueSequence(dateStr: string): number {
  const year = Number(String(dateStr).slice(0, 4));
  const month = Number(String(dateStr).slice(5, 7));
  return year === 2026 ? Math.max(1, month - 8) : Math.max(1, month);
}

export function formatInvoiceNumber(
  dateStr: string,
  seq = defaultIssueSequence(dateStr)
): string {
  return `NBP-${String(dateStr).slice(0, 4)}-${String(seq).padStart(3, '0')}`;
}

export function formatActNumber(dateStr: string, seq: number): string {
  return `ADA-${dateStr}/${seq}`;
}

export function formatLithuanianDate(dateStr: string): string {
  const [y, m, d] = dateStr.split('-');
  const monthName = LT_MONTHS[Number(m) - 1]?.toLowerCase() || m;
  return `${y} m. ${monthName} ${Number(d)} d.`;
}

export function buildArchiveFilename(
  row: AccountingRecord,
  kind: 'file' | 'act' | 'other' | 'bank',
  originalName?: string | null
): string {
  const typeTag =
    kind === 'act'
      ? 'Darbu_aktas'
      : kind === 'other'
        ? 'Kitas_dokumentas'
        : kind === 'bank'
          ? 'Banko_duomenys'
          : ({
              income: 'Saskaita',
              expense: 'Islaidos',
              manager: 'Vadovo_atlygis',
              psd: 'Vadovo_PSD',
              withdrawal: 'Dividendai',
              act: 'Darbu_aktas',
              bank_in: 'Banko_iplauka',
              bank_out: 'Banko_ismoka',
            }[row.type] ?? 'Dokumentas');

  const ext =
    kind === 'bank'
      ? 'json'
      : (
          (String(originalName || '').match(/\.([a-z0-9]{1,8})$/i) || [])[1] ||
          'pdf'
        ).toLowerCase();

  const cleanPart = (val: string) =>
    val
      .normalize('NFKC')
      .replace(/[\\/:*?"<>|\x00-\x1f]/g, '_')
      .replace(/\s+/g, '_')
      .replace(/[. ]+$/g, '')
      .slice(0, 64);

  const docDate =
    (kind === 'act' ? row.act_document_date : row.file_document_date) ||
    row.date ||
    'Be_datos';
  const docNum =
    (kind === 'act' ? row.act_document_number : row.file_document_number) ||
    row.number ||
    'Be_numerio';

  return `${[cleanPart(docDate), typeTag, cleanPart(row.title || 'NORDBUILD'), cleanPart(docNum)].join('_')}.${ext}`;
}

export function generateInsights(records: AccountingRecord[]): SmartInsight[] {
  const insights: SmartInsight[] = [];
  const today = todayVilnius();
  const overdueRows = records.filter((r) => getPaymentStatus(r, today) === 'overdue');
  const unpaidIncome = records.filter(
    (r) => r.type === 'income' && !r.paid && r.amount > 0
  );
  const missing = getMissingDocs(records);
  const pendingActs = records.filter(
    (r) =>
      ['income', 'act'].includes(r.type) &&
      ['prepared', 'sent'].includes(r.document_state || '')
  );

  if (overdueRows.length > 0) {
    const sum = overdueRows.reduce((acc, r) => acc + r.amount, 0);
    insights.push({
      id: 'overdue',
      severity: 'danger',
      title: `${overdueRows.length} vėluojantys atsiskaitymai (${formatEur(sum)})`,
      detail:
        overdueRows[0].type === 'income'
          ? `Klientų sąskaitų apmokėjimo terminas praėjęs. Patikrinkite banko išrašą arba priminkite užsakovui.`
          : `Yra pradelstų mokėjimo terminų išlaidų ar įmokų eilutėse.`,
      actionLabel: 'Rodyti vėluojančius',
      actionType: 'filter-overdue',
    });
  }

  if (pendingActs.length > 0) {
    insights.push({
      id: 'pending-acts',
      severity: 'warning',
      title: `${pendingActs.length} nepasirašytas darbų aktas`,
      detail: `Laukiama Caverion atstovo arba direktoriaus parašo. Pasirašius atnaujinkite būseną žurnale.`,
      actionLabel: 'Peržiūrėti dokumentus',
      actionType: 'open-missing',
    });
  }

  if (missing.length > 0) {
    insights.push({
      id: 'missing-docs',
      severity: 'warning',
      title: `Trūksta ${missing.length} pirminių dokumentų ar priedų`,
      detail: `Pridėkite trūkstamas sąskaitas ar banko išrašus prieš perduodant ketvirčio ataskaitą buhalteriui.`,
      actionLabel: 'Peržiūrėti trūkstamus',
      actionType: 'open-missing',
    });
  }

  if (unpaidIncome.length === 0 && missing.length === 0) {
    insights.push({
      id: 'all-clear',
      severity: 'success',
      title: 'Apskaitos žurnalas visiškai suderintas',
      detail: `Visos išrašytos sąskaitos apmokėtos, o pirminiai dokumentai bei darbų aktai tvarkingai prisegti.`,
      actionLabel: 'Mokesčių prognozė',
      actionType: 'open-taxes',
    });
  } else if (insights.length < 3) {
    const summary = getRecordSummary(records);
    const margin =
      summary.received > 0
        ? Math.round((summary.balance / summary.received) * 100)
        : 0;
    insights.push({
      id: 'margin-health',
      severity: 'info',
      title: `Grynasis pinigų likutis: ${margin} % nuo gautų įplaukų`,
      detail: `Pajamos: ${formatEur(summary.received)}, išlaidos ir atlygis: ${formatEur(summary.expense)}.`,
      actionLabel: 'Tikrinti mokesčius',
      actionType: 'open-taxes',
    });
  }

  return insights.slice(0, 3);
}

export function csvSafeCell(value: unknown): string {
  const raw = String(value ?? '');
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${safe.replace(/"/g, '""')}"`;
}

export function exportJournalCsv(records: AccountingRecord[]): void {
  const header = [
    'Data',
    'Tipas',
    'Numeris',
    'Pavadinimas',
    'Suma EUR',
    'PVM EUR',
    'Apmokėta',
    'Dokumento būsena',
  ];
  const rows = records.map((r) => [
    csvSafeCell(r.date),
    csvSafeCell(TYPE_LABELS[r.type]),
    csvSafeCell(r.number || ''),
    csvSafeCell(r.title || ''),
    (r.amount / 100).toFixed(2),
    (r.vat / 100).toFixed(2),
    csvSafeCell(r.paid ? 'Taip' : 'Ne'),
    csvSafeCell(r.document_state || ''),
  ]);
  const csv = '\ufeff' + [header.join(';'), ...rows.map((r) => r.join(';'))].join('\n');
  const blob = new Blob([csv], {type: 'text/csv;charset=utf-8'});
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `nordbuild-zurnalas-${new Date().toISOString().slice(0, 10)}.csv`;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 10000);
}

export function exportJournalJson(records: AccountingRecord[]): void {
  const payload = {
    exported_at: new Date().toISOString(),
    company: 'MB „Nordbuild“',
    records,
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], {
    type: 'application/json',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `nordbuild-apskaita-backup-${new Date().toISOString().slice(0, 10)}.json`;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 10000);
}
