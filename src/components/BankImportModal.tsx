import {AlertCircle, CheckCircle2, FileSpreadsheet, Upload, X} from 'lucide-react';
import React, {useState} from 'react';
import {SAMPLE_LUMINOR_CSV} from '../data/seedData';
import type {AccountingRecord, BankCsvRow} from '../types/accounting';
import {
  BANK_FORMAT_LABELS,
  type BankFormatId,
  parseBankStatement,
} from '../utils/bankCsv';
import {formatEur} from '../utils/formatters';

interface BankImportModalProps {
  records: AccountingRecord[];
  isVertical: boolean;
  onClose: () => void;
  onImport: (
    items: Array<{row: BankCsvRow; targetId: string}>
  ) => Promise<void> | void;
}

export const BankImportModal: React.FC<BankImportModalProps> = ({
  records,
  isVertical,
  onClose,
  onImport,
}) => {
  const [rows, setRows] = useState<BankCsvRow[]>([]);
  const [selected, setSelected] = useState<Record<number, boolean>>({});
  const [targets, setTargets] = useState<Record<number, string>>({});
  const [importing, setImporting] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');
  const [detectedFormat, setDetectedFormat] = useState<BankFormatId | null>(null);
  const [error, setError] = useState('');

  const processCsvText = (csvText: string) => {
    setError('');
    try {
      const {format, rows: parsed} = parseBankStatement(csvText, records);
      setDetectedFormat(format);
      setRows(parsed);
      const sel: Record<number, boolean> = {};
      const tgt: Record<number, string> = {};
      for (const row of parsed) {
        if (row.valid) {
          sel[row.i] = true;
          tgt[row.i] = row.candidates.length > 0 ? row.candidates[0].id : 'new';
        }
      }
      setSelected(sel);
      setTargets(tgt);

      const credits = parsed
        .filter((r) => r.valid && r.direction === 'C')
        .reduce((acc, r) => acc + r.sum, 0);
      const debits = parsed
        .filter((r) => r.valid && r.direction === 'D')
        .reduce((acc, r) => acc + r.sum, 0);

      setStatusMsg(
        `Atpažintas formatas: ${BANK_FORMAT_LABELS[format]}. Rasta ${parsed.length} operacijų. Įplaukos: ${formatEur(credits)}, išmokos: ${formatEur(debits)}.`
      );
    } catch (err) {
      setDetectedFormat(null);
      setError(
        err instanceof Error ? err.message : 'Nepavyko perskaityti išrašo failo.'
      );
      setRows([]);
    }
  };

  const handleFile = async (file: File) => {
    if (file.size > 5 * 1024 * 1024) {
      setError('CSV failas per didelis (daugiausia 5 MB).');
      return;
    }
    const buf = await file.arrayBuffer();
    let text = '';
    try {
      text = new TextDecoder('utf-8', {fatal: true}).decode(buf);
    } catch {
      text = new TextDecoder('windows-1257').decode(buf);
    }
    processCsvText(text);
  };

  const handleConfirm = async () => {
    if (importing) return;
    setError('');
    const chosen = rows.filter((r) => selected[r.i] && r.valid && !r.imported);
    if (chosen.length === 0) {
      setError('Pažymėkite bent vieną operaciją.');
      return;
    }
    const payload = chosen.map((r) => ({
      row: r,
      targetId: targets[r.i] || 'new',
    }));
    setImporting(true);
    try {
      await onImport(payload);
      setStatusMsg(`Sėkmingai suderinta / įtraukta operacijų: ${chosen.length}.`);
      setRows((prev) =>
        prev.map((r) => (selected[r.i] ? {...r, imported: true} : r))
      );
      setSelected({});
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Nepavyko importuoti operacijų.'
      );
    } finally {
      setImporting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/60 backdrop-blur-xs sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="bank-modal-title"
    >
      <div
        className={`max-h-[92dvh] w-full overflow-y-auto bg-white p-5 shadow-xl dark:bg-slate-900 ${
          isVertical
            ? 'max-w-md rounded-t-2xl sm:rounded-2xl'
            : 'max-w-3xl rounded-2xl'
        }`}
      >
        <div className="mb-4 flex items-start justify-between gap-3 border-b border-slate-200 pb-3 dark:border-slate-800">
          <div>
            <span className="text-xs font-medium text-teal-700 dark:text-teal-400">
              Banko išrašas ·{' '}
              {detectedFormat
                ? BANK_FORMAT_LABELS[detectedFormat]
                : 'Luminor / Swedbank / SEB / Revolut / camt.053'}
            </span>
            <h2
              id="bank-modal-title"
              className="mt-0.5 text-lg font-bold text-slate-900 dark:text-white"
            >
              Importuoti ir suderinti operacijas
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Uždaryti"
            className="inline-flex min-h-[40px] min-w-[40px] items-center justify-center rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <p className="mb-4 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
          Banko išrašas (Luminor, Swedbank, SEB, Revolut CSV arba ISO 20022
          camt.053 XML) apdorojamas tiesiogiai naršyklėje. Sistema automatiškai
          atpažįsta formatą ir randa sutampančias sumas su sąskaitomis ar
          išlaidomis.
        </p>

        <div className="flex flex-wrap items-center gap-3">
          <label className="inline-flex min-h-[42px] cursor-pointer items-center gap-2 rounded-lg bg-teal-700 px-4 text-xs font-semibold text-white hover:bg-teal-800">
            <Upload className="h-4 w-4" aria-hidden="true" />
            <span>Pasirinkti CSV / XML išrašą</span>
            <input
              type="file"
              accept=".csv,.xml,text/csv,application/xml,text/xml"
              className="sr-only"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) handleFile(file);
              }}
            />
          </label>

          <button
            type="button"
            onClick={() => processCsvText(SAMPLE_LUMINOR_CSV)}
            className="inline-flex min-h-[42px] items-center gap-2 rounded-lg border border-slate-200 bg-white px-4 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
          >
            <FileSpreadsheet className="h-4 w-4" aria-hidden="true" />
            <span>Įkelti pavyzdinį išrašą</span>
          </button>
        </div>

        {statusMsg && (
          <div
            role="status"
            className="mt-4 rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs font-medium text-slate-700 dark:border-slate-800 dark:bg-slate-800/50 dark:text-slate-200"
          >
            {statusMsg}
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="mt-3 flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-700 dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-300"
          >
            <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{error}</span>
          </div>
        )}

        {rows.length > 0 && (
          <div className="mt-4 space-y-3">
            <div className="max-h-[42dvh] divide-y divide-slate-200 overflow-y-auto rounded-xl border border-slate-200 dark:divide-slate-800 dark:border-slate-800">
              {rows.map((row) => (
                <div key={row.i} className="flex items-start gap-3 p-3.5 text-xs">
                  <input
                    type="checkbox"
                    disabled={!row.valid || row.imported}
                    checked={Boolean(selected[row.i])}
                    onChange={(e) =>
                      setSelected((prev) => ({
                        ...prev,
                        [row.i]: e.target.checked,
                      }))
                    }
                    aria-label={`Pasirinkti operaciją ${row.party}`}
                    className="mt-1 h-5 w-5 rounded border-slate-300 text-teal-700"
                  />

                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold text-slate-900 dark:text-white">
                        {row.direction === 'C' ? 'Įplauka' : 'Išmoka'} ·{' '}
                        {row.party}
                      </span>
                      <span className="font-sans text-sm font-bold text-slate-900 tabular-nums dark:text-white">
                        {formatEur(row.sum)}
                      </span>
                    </div>

                    <div className="text-slate-500 dark:text-slate-400">
                      <span className="font-mono">{row.date}</span> ·{' '}
                      {row.purpose || 'Paskirtis nenurodyta'}
                    </div>

                    {row.imported ? (
                      <div className="inline-flex items-center gap-1 font-semibold text-emerald-700 dark:text-emerald-400">
                        <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Įtraukta į apskaitą</span>
                      </div>
                    ) : (
                      row.valid && (
                        <div className="pt-1">
                          <select
                            aria-label={`Suderinimo veiksmas operacijai ${row.party}`}
                            value={targets[row.i] || 'new'}
                            onChange={(e) =>
                              setTargets((prev) => ({
                                ...prev,
                                [row.i]: e.target.value,
                              }))
                            }
                            className="min-h-[38px] w-full rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-800 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                          >
                            {row.candidates.map((cand) => (
                              <option key={cand.id} value={cand.id}>
                                Susieti su įrašu: {cand.number || cand.title} ·{' '}
                                {cand.date}
                                {cand.paid
                                  ? ' (jau apmokėta)'
                                  : ' (pažymėti apmokėta)'}
                              </option>
                            ))}
                            <option value="new">
                              Įtraukti kaip naują banko operaciją (
                              {row.direction === 'C' ? 'Įplauka' : 'Išmoka'})
                            </option>
                          </select>
                        </div>
                      )
                    )}
                  </div>
                </div>
              ))}
            </div>

            <button
              type="button"
              disabled={importing}
              onClick={handleConfirm}
              className="min-h-[44px] w-full rounded-lg bg-teal-700 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-60"
            >
              {importing
                ? 'Importuojama…'
                : 'Patvirtinti pažymėtas operacijas'}
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
