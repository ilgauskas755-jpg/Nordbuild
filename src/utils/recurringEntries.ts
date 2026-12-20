import type {AccountingRecord} from '../types/accounting';
import {getTaxYearConfig} from './taxConfig';

export interface RecurringDraftResult {
  created: AccountingRecord[];
  skipped: string[];
}

function monthLabelLt(month: number): string {
  const names = [
    'sausis',
    'vasaris',
    'kovas',
    'balandis',
    'gegužė',
    'birželis',
    'liepa',
    'rugpjūtis',
    'rugsėjis',
    'spalis',
    'lapkritis',
    'gruodis',
  ];
  return names[month - 1] || String(month);
}

function lastDayOfMonth(year: number, month: number): string {
  const d = new Date(Date.UTC(year, month, 0));
  return d.toISOString().slice(0, 10);
}

export function buildMonthlyRecurringEntries(
  existingRecords: AccountingRecord[],
  yearMonth: string,
  options?: {
    managerAmountCents?: number;
    psdAmountCents?: number;
  }
): RecurringDraftResult {
  const match = yearMonth.match(/^(\d{4})-(\d{2})$/);
  if (!match) {
    return {created: [], skipped: ['Neteisingas laikotarpio formatas.']};
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  if (month < 1 || month > 12) {
    return {created: [], skipped: ['Neteisingas mėnuo.']};
  }

  const cfg = getTaxYearConfig(year);
  const ym = `${year}-${String(month).padStart(2, '0')}`;
  const mLabel = monthLabelLt(month);

  // Infer latest manager amount from ledger if not explicitly provided
  const latestManager = [...existingRecords]
    .filter((r) => r.type === 'manager' && r.amount > 0)
    .sort((a, b) => b.date.localeCompare(a.date))[0];
  const managerAmount =
    options?.managerAmountCents ?? latestManager?.amount ?? 200000;
  const psdAmount = options?.psdAmountCents ?? cfg.psdMonthlyCents;

  const created: AccountingRecord[] = [];
  const skipped: string[] = [];
  const nowIso = new Date().toISOString();

  const hasManagerForMonth = existingRecords.some(
    (r) =>
      r.type === 'manager' &&
      (r.date.startsWith(ym) || r.number === `VAD-${ym}`)
  );
  if (hasManagerForMonth) {
    skipped.push(`Vadovo atlygis (${ym})`);
  } else {
    created.push({
      id:
        typeof crypto !== 'undefined' && crypto.randomUUID
          ? crypto.randomUUID()
          : `vad-${ym}-${Date.now()}`,
      type: 'manager',
      date: `${ym}-05`,
      due_date: `${ym}-10`,
      title: `Vadovo atlygis pagal civilinę sutartį (${mLabel})`,
      number: `VAD-${ym}`,
      amount: managerAmount,
      vat: 0,
      paid: false,
      file_key: null,
      file_name: null,
      updated_at: nowIso,
    });
  }

  const hasPsdForMonth = existingRecords.some(
    (r) =>
      r.type === 'psd' && (r.date.startsWith(ym) || r.number === `PSD-${ym}`)
  );
  if (hasPsdForMonth) {
    skipped.push(`Sodra PSD įmoka (${ym})`);
  } else {
    created.push({
      id:
        typeof crypto !== 'undefined' && crypto.randomUUID
          ? crypto.randomUUID()
          : `psd-${ym}-${Date.now() + 1}`,
      type: 'psd',
      date: `${ym}-15`,
      due_date: lastDayOfMonth(year, month),
      title: `Sodra · MB nario minimali PSD įmoka (${mLabel})`,
      number: `PSD-${ym}`,
      amount: psdAmount,
      vat: 0,
      paid: false,
      file_key: null,
      file_name: null,
      updated_at: nowIso,
    });
  }

  return {created, skipped};
}
