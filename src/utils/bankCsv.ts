import type {AccountingRecord, BankCsvRow} from '../types/accounting';

export type BankFormatId =
  | 'luminor'
  | 'swedbank'
  | 'seb'
  | 'revolut'
  | 'camt053';

export const BANK_FORMAT_LABELS: Record<BankFormatId, string> = {
  luminor: 'Luminor CSV',
  swedbank: 'Swedbank CSV',
  seb: 'SEB CSV',
  revolut: 'Revolut CSV',
  camt053: 'ISO 20022 (camt.053 XML)',
};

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
  const text = (raw || '').trim().slice(0, 10);
  const full = (raw || '').trim();
  const match =
    full.match(/^(\d{4})(\d{2})(\d{2})$/) ||
    text.match(/^(\d{4})[-./](\d{2})[-./](\d{2})$/) ||
    text.match(/^(\d{2})[-./](\d{2})[-./](\d{4})$/);
  if (!match) return '';
  const iso =
    match[1].length === 4
      ? `${match[1]}-${match[2]}-${match[3]}`
      : `${match[3]}-${match[2]}-${match[1]}`;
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

function findCandidates(
  records: AccountingRecord[],
  direction: 'C' | 'D' | '',
  sum: number
): AccountingRecord[] {
  if (!direction || !Number.isFinite(sum) || sum <= 0) return [];
  return records.filter(
    (r) =>
      ((direction === 'C' && r.type === 'income') ||
        (direction === 'D' &&
          ['expense', 'manager', 'psd', 'withdrawal'].includes(r.type))) &&
      r.amount === sum
  );
}

function detectDelimiter(headerLine: string): string {
  const semi = (headerLine.match(/;/g) || []).length;
  const comma = (headerLine.match(/,/g) || []).length;
  const tab = (headerLine.match(/\t/g) || []).length;
  if (tab > semi && tab > comma) return '\t';
  if (semi >= comma && semi > 0) return ';';
  return ',';
}

function normalizeHeaderKey(h: string): string {
  return h.trim().toLowerCase().replace(/\s+/g, ' ');
}

function pickField(
  raw: Record<string, string>,
  aliases: string[]
): string {
  for (const alias of aliases) {
    if (alias in raw && raw[alias] !== undefined && raw[alias] !== '') {
      return raw[alias];
    }
  }
  const lowered = Object.entries(raw);
  for (const alias of aliases) {
    const target = normalizeHeaderKey(alias);
    const hit = lowered.find(([k]) => normalizeHeaderKey(k) === target);
    if (hit && hit[1] !== '') return hit[1];
  }
  return '';
}

function buildRow(
  index: number,
  raw: Record<string, string>,
  date: string,
  signedOrAbsSum: number,
  directionHint: 'C' | 'D' | '',
  currency: string,
  ref: string,
  party: string,
  purpose: string,
  refdoc: string,
  records: AccountingRecord[]
): BankCsvRow {
  const direction: 'C' | 'D' | '' =
    directionHint || (signedOrAbsSum >= 0 ? 'C' : 'D');
  const sum = Math.abs(signedOrAbsSum);
  const type =
    direction === 'C' ? 'bank_in' : direction === 'D' ? 'bank_out' : '';
  const cleanCurrency = (currency || 'EUR').trim().toUpperCase();
  const safeParty = (party || 'Banko operacija').trim().slice(0, 200);
  const safeRef = (
    ref ||
    `${date}-${direction}-${sum}-${safeParty.slice(0, 24)}-${index + 1}`
  ).trim();
  const valid =
    Boolean(date) &&
    sum > 0 &&
    Number.isSafeInteger(sum) &&
    Boolean(type) &&
    Boolean(safeRef) &&
    cleanCurrency === 'EUR';

  return {
    i: index,
    raw,
    date,
    sum,
    direction,
    currency: cleanCurrency,
    type,
    ref: safeRef,
    party: safeParty,
    purpose: (purpose || '').trim(),
    refdoc: (refdoc || '').trim(),
    valid,
    candidates: findCandidates(records, direction, sum),
  };
}

function parseCamt053Xml(
  text: string,
  records: AccountingRecord[]
): BankCsvRow[] {
  const parser = new DOMParser();
  const doc = parser.parseFromString(text, 'application/xml');
  if (doc.querySelector('parsererror')) {
    throw new Error('Neteisingas camt.053 XML failas.');
  }
  const entries = Array.from(doc.getElementsByTagName('Ntry'));
  if (entries.length === 0) {
    throw new Error('camt.053 XML faile nerasta operacijų (<Ntry>).');
  }
  if (entries.length > 5000) {
    throw new Error('Faile per daug operacijų (daugiausia 5 000).');
  }

  return entries.map((ntry, index) => {
    const getText = (parent: Element | null, tag: string): string => {
      if (!parent) return '';
      const el = parent.getElementsByTagName(tag)[0];
      return (el?.textContent || '').trim();
    };
    const amtEl = ntry.getElementsByTagName('Amt')[0];
    const amt = parseAmountCents(amtEl?.textContent || '');
    const currency = (amtEl?.getAttribute('Ccy') || 'EUR').toUpperCase();
    const ind = getText(ntry, 'CdtDbtInd').toUpperCase();
    const direction: 'C' | 'D' | '' =
      ind === 'CRDT' ? 'C' : ind === 'DBIT' ? 'D' : '';
    const bookDt =
      getText(ntry.getElementsByTagName('BookgDt')[0] || null, 'Dt') ||
      getText(ntry.getElementsByTagName('BookgDt')[0] || null, 'DtTm') ||
      getText(ntry.getElementsByTagName('ValDt')[0] || null, 'Dt');
    const date = normalizeDate(bookDt);
    const ref =
      getText(ntry, 'AcctSvcrRef') ||
      getText(ntry, 'NtryRef') ||
      getText(ntry, 'EndToEndId') ||
      `XML-${date}-${index + 1}`;
    const party =
      direction === 'C'
        ? getText(ntry.getElementsByTagName('Dbtr')[0] || null, 'Nm') ||
          getText(ntry.getElementsByTagName('RltdPties')[0] || null, 'Nm')
        : getText(ntry.getElementsByTagName('Cdtr')[0] || null, 'Nm') ||
          getText(ntry.getElementsByTagName('RltdPties')[0] || null, 'Nm');
    const purpose = getText(ntry, 'Ustrd') || getText(ntry, 'AddtlNtryInf');
    const refdoc = getText(ntry, 'EndToEndId') || getText(ntry, 'InstrId');

    return buildRow(
      index,
      {
        Data: date,
        Suma: Number.isFinite(amt) ? (amt / 100).toFixed(2) : '',
        'C/D': direction,
        Valiuta: currency,
        Nuoroda: ref,
        Pavadinimas: party,
        Paskirtis: purpose,
      },
      date,
      amt,
      direction,
      currency,
      ref,
      party || 'Banko operacija',
      purpose,
      refdoc,
      records
    );
  });
}

const LUMINOR_HEADERS = [
  'Data',
  'Suma',
  'C/D',
  'Operacijos eilutė (identifikatorius)',
  'Mokėjimo paskirtis',
  'Kitos pusės Pavadinimas',
];

export function parseBankStatement(
  rawText: string,
  records: AccountingRecord[]
): {format: BankFormatId; rows: BankCsvRow[]} {
  const cleaned = rawText.replace(/^\ufeff/, '').trim();
  if (!cleaned) {
    throw new Error('Failas tuščias.');
  }

  if (
    cleaned.startsWith('<?xml') ||
    /<Document[\s>]/i.test(cleaned) ||
    /<Ntry[\s>]/i.test(cleaned)
  ) {
    return {
      format: 'camt053',
      rows: parseCamt053Xml(cleaned, records),
    };
  }

  const firstLine = cleaned.split(/\r?\n/, 1)[0] || '';
  const delimiter = detectDelimiter(firstLine);
  const rows = parseCsvRows(cleaned, delimiter);
  const headers = (rows[0] || []).map((h) => h.trim());
  const lowerHeaders = headers.map(normalizeHeaderKey);

  if (rows.length < 2 || rows.length > 5001) {
    throw new Error(
      'Failas netinkamo ilgio (reikia bent 1 operacijos ir ne daugiau kaip 5 000).'
    );
  }

  // 1. Luminor CSV
  if (LUMINOR_HEADERS.every((col) => headers.includes(col))) {
    const parsed = rows.slice(1).map((cols, index) => {
      const raw: Record<string, string> = {};
      headers.forEach((h, i) => {
        raw[h] = cols[i] || '';
      });
      const date = normalizeDate(raw.Data);
      const sum = parseAmountCents(raw.Suma);
      const cd = (raw['C/D'] || '').trim().toUpperCase();
      const direction = cd === 'C' ? 'C' : cd === 'D' ? 'D' : '';
      return buildRow(
        index,
        raw,
        date,
        sum,
        direction,
        raw['Orig. valiuta'] || 'EUR',
        raw['Operacijos eilutė (identifikatorius)'] || '',
        raw['Kitos pusės Pavadinimas'] || 'Banko operacija',
        raw['Mokėjimo paskirtis'] || '',
        raw['Operacijos dok. Nr.'] || '',
        records
      );
    });
    return {format: 'luminor', rows: parsed};
  }

  // 2. Swedbank CSV (e.g. "Sąskaitos Nr";"Eil. nr.";"Data";"Gavėjas";"Paaiškinimai";"Suma";"Valiuta";"D/K";"Įrašo Nr.")
  const hasSwedbank =
    (lowerHeaders.includes('d/k') || lowerHeaders.includes('kreditas/debetas')) &&
    (lowerHeaders.includes('paaiškinimai') ||
      lowerHeaders.includes('gavėjas') ||
      lowerHeaders.includes('gavėjas/mokėtojas'));
  if (hasSwedbank) {
    const parsed = rows.slice(1).map((cols, index) => {
      const raw: Record<string, string> = {};
      headers.forEach((h, i) => {
        raw[h] = cols[i] || '';
      });
      const date = normalizeDate(pickField(raw, ['Data', 'Operacijos data']));
      const rawSum = parseAmountCents(pickField(raw, ['Suma', 'Amount']));
      const dk = pickField(raw, ['D/K', 'C/D', 'Kreditas/Debetas']).toUpperCase();
      const direction: 'C' | 'D' | '' =
        dk === 'K' || dk === 'C' ? 'C' : dk === 'D' ? 'D' : '';
      const currency = pickField(raw, ['Valiuta', 'Currency']) || 'EUR';
      const ref =
        pickField(raw, ['Įrašo Nr.', 'Archyvo kodas', 'Eil. nr.', 'Ref']) || '';
      const party =
        pickField(raw, ['Gavėjas', 'Gavėjas/Mokėtojas', 'Mokėtojas']) ||
        'Banko operacija';
      const purpose = pickField(raw, ['Paaiškinimai', 'Mokėjimo paskirtis']);
      const refdoc = pickField(raw, ['Dok. Nr.', 'Dokumento Nr.']);
      return buildRow(
        index,
        raw,
        date,
        rawSum,
        direction,
        currency,
        ref,
        party,
        purpose,
        refdoc,
        records
      );
    });
    return {format: 'swedbank', rows: parsed};
  }

  // 3. SEB CSV (e.g. "DOK NR.";"DATA";"VALIUTA";"SUMA";"MOKĖTOJO ARBA GAVĖJO PAVADINIMAS";"MOKĖJIMO PASKIRTIS";"DEBETAS/KREDITAS")
  const hasSeb =
    lowerHeaders.includes('debetas/kreditas') ||
    lowerHeaders.includes('dok nr.') ||
    lowerHeaders.includes('mokėtojo arba gavėjo pavadinimas');
  if (hasSeb) {
    const parsed = rows.slice(1).map((cols, index) => {
      const raw: Record<string, string> = {};
      headers.forEach((h, i) => {
        raw[h] = cols[i] || '';
      });
      const date = normalizeDate(pickField(raw, ['DATA', 'Data']));
      const rawSum = parseAmountCents(pickField(raw, ['SUMA', 'Suma']));
      const dk = pickField(raw, ['DEBETAS/KREDITAS', 'D/K', 'C/D']).toUpperCase();
      const direction: 'C' | 'D' | '' =
        dk === 'C' || dk === 'K' ? 'C' : dk === 'D' ? 'D' : '';
      const currency = pickField(raw, ['VALIUTA', 'Valiuta']) || 'EUR';
      const ref = pickField(raw, ['TRANSAKCIJOS KODAS', 'DOK NR.', 'Eil. nr.']);
      const party =
        pickField(raw, [
          'MOKĖTOJO ARBA GAVĖJO PAVADINIMAS',
          'Gavėjas',
          'Mokėtojas',
        ]) || 'Banko operacija';
      const purpose = pickField(raw, ['MOKĖJIMO PASKIRTIS', 'Paskirtis']);
      const refdoc = pickField(raw, ['DOK NR.', 'NUORODA']);
      return buildRow(
        index,
        raw,
        date,
        rawSum,
        direction,
        currency,
        ref,
        party,
        purpose,
        refdoc,
        records
      );
    });
    return {format: 'seb', rows: parsed};
  }

  // 4. Revolut CSV (e.g. "Type,Product,Started Date,Completed Date,Description,Amount,Fee,Currency,State,Balance")
  const hasRevolut =
    (lowerHeaders.includes('completed date') ||
      lowerHeaders.includes('started date')) &&
    lowerHeaders.includes('amount') &&
    lowerHeaders.includes('currency');
  if (hasRevolut) {
    const parsed = rows.slice(1).map((cols, index) => {
      const raw: Record<string, string> = {};
      headers.forEach((h, i) => {
        raw[h] = cols[i] || '';
      });
      const date = normalizeDate(
        pickField(raw, ['Completed Date', 'Started Date', 'Date'])
      );
      const signed = parseAmountCents(pickField(raw, ['Amount']));
      const currency = pickField(raw, ['Currency']) || 'EUR';
      const description = pickField(raw, ['Description', 'Reference']);
      const reference = pickField(raw, ['Reference', 'ID', 'Type']);
      const state = pickField(raw, ['State']).toUpperCase();
      const row = buildRow(
        index,
        raw,
        date,
        signed,
        Number.isFinite(signed) ? (signed >= 0 ? 'C' : 'D') : '',
        currency,
        reference ? `${reference}-${date}-${index + 1}` : '',
        description || 'Revolut operacija',
        description,
        reference,
        records
      );
      if (state && state !== 'COMPLETED' && state !== 'PENDING') {
        row.valid = false;
      }
      return row;
    });
    return {format: 'revolut', rows: parsed};
  }

  throw new Error(
    'Neatpažintas banko išrašo formatas. Palaikomi: Luminor CSV, Swedbank CSV, SEB CSV, Revolut CSV ir ISO 20022 (camt.053 XML).'
  );
}

export function parseLuminorCsv(
  text: string,
  records: AccountingRecord[]
): BankCsvRow[] {
  return parseBankStatement(text, records).rows;
}
