import type {AccountingRecord, BankCsvRow} from '../types/accounting';

function parseCsvRows(text: string, delimiter = ';'): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '"') {
      if (inQuotes && text[i + 1] === '"') {
        field += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (!inQuotes && ch === delimiter) {
      row.push(field);
      field = '';
    } else if (!inQuotes && (ch === '\n' || ch === '\r')) {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(field);
      if (row.some((cell) => cell.trim())) rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  if (inQuotes) {
    throw new Error('CSV kabutės neuždarytos.');
  }
  if (field || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

function normalizeDate(raw: string): string {
  const text = (raw || '').trim();
  const match =
    text.match(/^(\d{4})(\d{2})(\d{2})$/) ||
    text.match(/^(\d{4})[-./](\d{2})[-./](\d{2})$/);
  if (!match) return '';
  const iso = `${match[1]}-${match[2]}-${match[3]}`;
  const parsed = new Date(`${iso}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === iso
    ? iso
    : '';
}

function parseAmountCents(raw: string): number {
  let clean = (raw || '').trim().replace(/[\s\u00a0€]/g, '');
  if (clean.includes(',') && clean.includes('.')) {
    clean =
      clean.lastIndexOf(',') > clean.lastIndexOf('.')
        ? clean.replace(/\./g, '').replace(',', '.')
        : clean.replace(/,/g, '');
  } else {
    clean = clean.replace(',', '.');
  }
  return /^[-+]?\d+(\.\d{1,2})?$/.test(clean)
    ? Math.round(Number(clean) * 100)
    : NaN;
}

const REQUIRED_HEADERS = [
  'Data',
  'Suma',
  'C/D',
  'Operacijos eilutė (identifikatorius)',
  'Mokėjimo paskirtis',
  'Kitos pusės Pavadinimas',
];

export function parseLuminorCsv(
  text: string,
  records: AccountingRecord[]
): BankCsvRow[] {
  const rows = parseCsvRows(text.replace(/^\ufeff/, ''), ';');
  const headers = rows[0] || [];
  if (
    rows.length < 2 ||
    rows.length > 5001 ||
    REQUIRED_HEADERS.some((col) => !headers.includes(col))
  ) {
    throw new Error(
      'Neatpažintas Luminor CSV formatas. Reikia visos išrašo antraštės (Data;Suma;C/D;Orig. valiuta;Operacijos eilutė (identifikatorius);Mokėjimo paskirtis;Kitos pusės Pavadinimas).'
    );
  }

  return rows.slice(1).map((cols, index) => {
    const raw: Record<string, string> = {};
    headers.forEach((h, i) => {
      raw[h] = cols[i] || '';
    });

    const date = normalizeDate(raw.Data);
    const sum = parseAmountCents(raw.Suma);
    const cd = (raw['C/D'] || '').trim().toUpperCase();
    const direction = cd === 'C' ? 'C' : cd === 'D' ? 'D' : '';
    const currency = (raw['Orig. valiuta'] || 'EUR').trim().toUpperCase();
    const type =
      direction === 'C' ? 'bank_in' : direction === 'D' ? 'bank_out' : '';
    const ref = (raw['Operacijos eilutė (identifikatorius)'] || '').trim();
    const party = (raw['Kitos pusės Pavadinimas'] || 'Banko operacija').slice(
      0,
      200
    );
    const purpose = raw['Mokėjimo paskirtis'] || '';
    const refdoc = raw['Operacijos dok. Nr.'] || '';

    const valid =
      !!date &&
      sum > 0 &&
      Number.isSafeInteger(sum) &&
      !!type &&
      !!ref &&
      currency === 'EUR';

    const candidates = records.filter(
      (r) =>
        ((direction === 'C' && r.type === 'income') ||
          (direction === 'D' &&
            ['expense', 'manager', 'psd', 'withdrawal'].includes(r.type))) &&
        r.amount === sum
    );

    return {
      i: index,
      raw,
      date,
      sum,
      direction,
      currency,
      type,
      ref,
      party,
      purpose,
      refdoc,
      valid,
      candidates,
    };
  });
}
