import {describe, expect, it} from 'vitest';
import {SAMPLE_LUMINOR_CSV, SEED_RECORDS} from '../../data/seedData';
import {parseBankStatement, parseLuminorCsv} from '../bankCsv';
import {amountToWordsLt, csvSafeCell, getPaymentStatus} from '../formatters';
import {buildMonthlyRecurringEntries} from '../recurringEntries';
import {getPsdStartMonthForYear, getTaxYearConfig} from '../taxConfig';
import {
  calculateForecastForYear,
  calculateLtProgressiveGpm,
  calculateTaxDraft,
  DEFAULT_TAX_PROFILE,
} from '../taxEngine';

describe('taxConfig & taxEngine', () => {
  it('calculates 2026 forecast with 4 PSD months from September', () => {
    const fc = calculateForecastForYear(SEED_RECORDS, '2026', DEFAULT_TAX_PROFILE);
    expect(fc.year).toBe('2026');
    expect(fc.psdMonths).toBe(4);
    expect(fc.psdMonthly).toBe(8048);
    expect(fc.psd).toBe(32192);
    expect(fc.total).toBeGreaterThan(0);
  });

  it('supports 2027 forecast with 12 PSD months and configured MMA', () => {
    const cfg2027 = getTaxYearConfig(2027);
    const startMonth = getPsdStartMonthForYear(2027, '2026-09-01', '9');
    expect(startMonth).toBe(1);
    const fc = calculateForecastForYear(
      [
        {
          ...SEED_RECORDS[0],
          id: 'r-2027',
          date: '2027-01-31',
          amount: 500000,
          paid: true,
        },
      ],
      '2027',
      {...DEFAULT_TAX_PROFILE, year: '2027', psdMonthly: '84.46'}
    );
    expect(fc.year).toBe('2027');
    expect(fc.psdMonths).toBe(12);
    expect(fc.psdMonthly).toBe(cfg2027.psdMonthlyCents);
    expect(fc.psd).toBe(12 * cfg2027.psdMonthlyCents);
  });

  it('computes progressive LT GPM across brackets', () => {
    expect(Math.round(calculateLtProgressiveGpm(10000, 2026))).toBe(1500);
    expect(calculateLtProgressiveGpm(40000, 2026)).toBeGreaterThan(6000);
  });

  it('flags preliminary status for non-official 2027 tax draft', () => {
    const draft = calculateTaxDraft([], {...DEFAULT_TAX_PROFILE, year: '2027'}, '2027');
    expect(draft.year).toBe(2027);
    expect(draft.gaps.some((g) => g.includes('preliminarūs'))).toBe(true);
  });
});

describe('bankCsv multi-bank parser', () => {
  it('parses Luminor CSV and finds matching candidates', () => {
    const rows = parseLuminorCsv(SAMPLE_LUMINOR_CSV, SEED_RECORDS);
    expect(rows.length).toBe(3);
    expect(rows[0].valid).toBe(true);
    expect(rows[0].direction).toBe('C');
    expect(rows[0].sum).toBe(480000);
    expect(rows[0].candidates.some((c) => c.number === 'NBP-2026-003')).toBe(true);
  });

  it('detects and parses Swedbank CSV', () => {
    const csv = [
      'Sąskaitos Nr;Eil. nr.;Data;Gavėjas;Paaiškinimai;Suma;Valiuta;D/K;Įrašo Nr.',
      'LT123;1;2026-12-01;UAB Testas;Sąskaita NBP-2026-003;4800,00;EUR;K;SW-001',
      'LT123;2;2026-12-02;Sodra;PSD įmoka;80,48;EUR;D;SW-002',
    ].join('\n');
    const res = parseBankStatement(csv, SEED_RECORDS);
    expect(res.format).toBe('swedbank');
    expect(res.rows.length).toBe(2);
    expect(res.rows[0].direction).toBe('C');
    expect(res.rows[0].sum).toBe(480000);
    expect(res.rows[1].direction).toBe('D');
    expect(res.rows[1].sum).toBe(8048);
  });

  it('detects and parses SEB CSV', () => {
    const csv = [
      'DOK NR.;DATA;VALIUTA;SUMA;MOKĖTOJO ARBA GAVĖJO PAVADINIMAS;MOKĖJIMO PASKIRTIS;DEBETAS/KREDITAS',
      'SEB-1;2026-12-05;EUR;125.50;Circle K;Kuras;D',
    ].join('\n');
    const res = parseBankStatement(csv, SEED_RECORDS);
    expect(res.format).toBe('seb');
    expect(res.rows[0].valid).toBe(true);
    expect(res.rows[0].direction).toBe('D');
    expect(res.rows[0].sum).toBe(12550);
  });

  it('detects and parses Revolut CSV', () => {
    const csv = [
      'Type,Product,Started Date,Completed Date,Description,Amount,Fee,Currency,State,Balance',
      'TRANSFER,Current,2026-12-01 10:00:00,2026-12-01 10:05:00,Client payment,4800.00,0.00,EUR,COMPLETED,10000.00',
      'CARD_PAYMENT,Current,2026-12-02 12:00:00,2026-12-02 12:01:00,Bolt,-14.20,0.00,EUR,COMPLETED,9985.80',
    ].join('\n');
    const res = parseBankStatement(csv, SEED_RECORDS);
    expect(res.format).toBe('revolut');
    expect(res.rows[0].direction).toBe('C');
    expect(res.rows[0].sum).toBe(480000);
    expect(res.rows[1].direction).toBe('D');
    expect(res.rows[1].sum).toBe(1420);
  });
});

describe('formatters & recurringEntries', () => {
  it('neutralizes spreadsheet formula prefixes in CSV cells', () => {
    expect(csvSafeCell('=SUM(A1:A2)')).toBe('"\'=SUM(A1:A2)"');
    expect(csvSafeCell('+123')).toBe('"\'+123"');
    expect(csvSafeCell('Normal text')).toBe('"Normal text"');
  });

  it('formats Lithuanian amount in words correctly', () => {
    const out = amountToWordsLt(12550);
    expect(out.toLowerCase()).toContain('šimtas');
    expect(out).toContain('50');
  });

  it('computes payment statuses accurately', () => {
    expect(getPaymentStatus(SEED_RECORDS[0], '2026-12-10')).toBe('paid');
    expect(getPaymentStatus(SEED_RECORDS[8], '2026-12-10')).toBe('overdue');
    expect(getPaymentStatus(SEED_RECORDS[9], '2026-12-10')).toBe('unpaid');
  });

  it('generates monthly recurring entries without duplicates', () => {
    const first = buildMonthlyRecurringEntries(SEED_RECORDS, '2027-01');
    expect(first.created.length).toBe(2);
    expect(first.skipped.length).toBe(0);
    const second = buildMonthlyRecurringEntries(
      [...SEED_RECORDS, ...first.created],
      '2027-01'
    );
    expect(second.created.length).toBe(0);
    expect(second.skipped.length).toBe(2);
  });
});
