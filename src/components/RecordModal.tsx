import {Eye, X} from 'lucide-react';
import React, {useState} from 'react';
import {DOCUMENT_STATE_LABELS, TYPE_LABELS} from '../data/seedData';
import type {
  AccountingRecord,
  DocumentState,
  RecordType,
  UserRole,
} from '../types/accounting';
import {saveRecordFile} from '../utils/fileStore';
import {
  fileLabelForType,
  isOtherDocType,
  parseDecimalAmount,
  todayVilnius,
} from '../utils/formatters';

interface RecordModalProps {
  record: AccountingRecord | null;
  role?: UserRole;
  isVertical: boolean;
  cloudflareMode?: boolean;
  onClose: () => void;
  onPreviewAttachment?: (
    record: AccountingRecord,
    kind: 'file' | 'act' | 'other' | 'bank',
    localFile?: File | null
  ) => void;
  onSave: (
    record: AccountingRecord,
    isUpdate: boolean,
    meta: {
      pickedFiles: Partial<Record<'file' | 'act' | 'other', File>>;
      removedKinds: Array<'file' | 'act' | 'other'>;
      expectedUpdatedAt?: string;
    }
  ) => Promise<void> | void;
}

export const RecordModal: React.FC<RecordModalProps> = ({
  record,
  role = 'admin',
  isVertical,
  cloudflareMode = false,
  onClose,
  onPreviewAttachment,
  onSave,
}) => {
  const [type, setType] = useState<RecordType>(record?.type || 'income');
  const [title, setTitle] = useState(record?.title || '');
  const [date, setDate] = useState(record?.date || todayVilnius());
  const [number, setNumber] = useState(record?.number || '');
  const [amountStr, setAmountStr] = useState(
    record ? (record.amount / 100).toFixed(2) : ''
  );
  const [vatStr, setVatStr] = useState(
    record ? (record.vat / 100).toFixed(2) : '0'
  );
  const [dueDate, setDueDate] = useState(record?.due_date || '');
  const [paid, setPaid] = useState(Boolean(record?.paid));
  const [docState, setDocState] = useState<DocumentState>(
    record?.document_state || ''
  );
  const [fileName, setFileName] = useState<string | null>(
    record?.file_name || null
  );
  const [actName, setActName] = useState<string | null>(
    record?.act_name || null
  );
  const [otherName, setOtherName] = useState<string | null>(
    record?.other_name || null
  );
  const [pickedFiles, setPickedFiles] = useState<
    Partial<Record<'file' | 'act' | 'other', File>>
  >({});
  const [removedKinds, setRemovedKinds] = useState<
    Array<'file' | 'act' | 'other'>
  >([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const showsDueDate = [
    'income',
    'expense',
    'manager',
    'psd',
    'withdrawal',
  ].includes(type);
  const showsDocState = ['income', 'expense', 'act'].includes(type);

  const handleFilePick = (
    e: React.ChangeEvent<HTMLInputElement>,
    kind: 'file' | 'act' | 'other',
    setName: (name: string | null) => void
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 10 * 1024 * 1024 || !/\.(pdf|jpg|jpeg|png)$/i.test(file.name)) {
      setError('Leidžiami PDF, JPG arba PNG failai iki 10 MB.');
      return;
    }
    setError('');
    setName(file.name);
    setPickedFiles((prev) => ({...prev, [kind]: file}));
    setRemovedKinds((prev) => prev.filter((k) => k !== kind));
  };

  const handleRemoveFile = (
    kind: 'file' | 'act' | 'other',
    setName: (name: string | null) => void,
    hadExisting: boolean
  ) => {
    setName(null);
    setPickedFiles((prev) => {
      const next = {...prev};
      delete next[kind];
      return next;
    });
    if (hadExisting) {
      setRemovedKinds((prev) => (prev.includes(kind) ? prev : [...prev, kind]));
    }
  };

  const buildPreviewDraft = (): AccountingRecord => {
    const parsedAmount = Math.round(parseDecimalAmount(amountStr || '0') * 100);
    const parsedVat = Math.round(parseDecimalAmount(vatStr || '0') * 100);
    return {
      ...(record || {
        id: 'preview-draft',
        type,
        date,
        title: title.trim() || TYPE_LABELS[type],
        number: number.trim(),
        amount: Number.isSafeInteger(parsedAmount) && parsedAmount >= 0 ? parsedAmount : 0,
        vat: Number.isSafeInteger(parsedVat) && parsedVat >= 0 ? parsedVat : 0,
        paid,
        file_key: null,
        file_name: null,
      }),
      type,
      date,
      title: title.trim() || record?.title || TYPE_LABELS[type],
      number: number.trim(),
      amount:
        Number.isSafeInteger(parsedAmount) && parsedAmount >= 0
          ? parsedAmount
          : record?.amount || 0,
      vat:
        Number.isSafeInteger(parsedVat) && parsedVat >= 0
          ? parsedVat
          : record?.vat || 0,
      due_date: showsDueDate ? dueDate : '',
      paid,
      document_state: showsDocState ? docState : '',
      file_name: fileName,
      act_name: actName,
      other_name: otherName,
    };
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    setError('');

    const amountCents = Math.round(parseDecimalAmount(amountStr) * 100);
    const vatCents =
      type === 'psd' ? 0 : Math.round(parseDecimalAmount(vatStr || '0') * 100);

    if (!title.trim()) {
      setError('Įrašykite pavadinimą arba partnerį.');
      return;
    }
    if (
      !Number.isSafeInteger(amountCents) ||
      !Number.isSafeInteger(vatCents) ||
      amountCents < 0 ||
      vatCents < 0
    ) {
      setError(
        'Įrašykite teisingą sumą. Centus atskirkite kableliu arba tašku.'
      );
      return;
    }
    if (vatCents > amountCents) {
      setError('PVM negali būti didesnis už bendrą sumą.');
      return;
    }

    const id = record?.id || `nb-${crypto.randomUUID().slice(0, 8)}`;
    const expectedUpdatedAt = record?.updated_at;
    setSaving(true);

    try {
      if (!cloudflareMode) {
        if (pickedFiles.file) {
          await saveRecordFile(id, 'file', pickedFiles.file, pickedFiles.file.name);
        }
        if (pickedFiles.act) {
          await saveRecordFile(id, 'act', pickedFiles.act, pickedFiles.act.name);
        }
        if (pickedFiles.other) {
          await saveRecordFile(
            id,
            'other',
            pickedFiles.other,
            pickedFiles.other.name
          );
        }
      }

      await onSave(
        {
          id,
          type,
          title: title.trim(),
          date,
          number: number.trim(),
          amount: amountCents,
          vat: vatCents,
          due_date: showsDueDate ? dueDate : '',
          paid,
          document_state: showsDocState ? docState : '',
          file_key: fileName
            ? record?.file_key || (cloudflareMode ? null : `local/${fileName}`)
            : null,
          file_name: fileName,
          act_name: actName,
          other_name: otherName,
          bank_data: record?.bank_data,
          updated_at: expectedUpdatedAt || new Date().toISOString(),
        },
        Boolean(record),
        {pickedFiles, removedKinds, expectedUpdatedAt}
      );
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Nepavyko išsaugoti įrašo. Patikrinkite duomenis.'
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/60 backdrop-blur-xs sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="record-modal-title"
    >
      <div
        className={`max-h-[92dvh] w-full overflow-y-auto bg-white p-5 shadow-xl dark:bg-slate-900 ${
          isVertical
            ? 'max-w-md rounded-t-2xl sm:rounded-2xl'
            : 'max-w-xl rounded-2xl'
        }`}
      >
        <div className="mb-4 flex items-start justify-between gap-3 border-b border-slate-200 pb-3 dark:border-slate-800">
          <div>
            <span className="text-xs font-medium text-teal-700 dark:text-teal-400">
              Apskaitos žurnalas
            </span>
            <h2
              id="record-modal-title"
              className="mt-0.5 text-lg font-bold text-slate-900 dark:text-white"
            >
              {record ? 'Redaguoti įrašą' : 'Naujas įrašas'}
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

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
              Įrašo tipas
              <select
                value={type}
                onChange={(e) => {
                  const val = e.target.value as RecordType;
                  setType(val);
                  if (val === 'psd') setVatStr('0');
                }}
                className="mt-1.5 min-h-[42px] w-full rounded-lg border border-slate-200 bg-white px-3 text-sm font-normal text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              >
                {Object.entries(TYPE_LABELS).map(([k, label]) => (
                  <option key={k} value={k}>
                    {label}
                  </option>
                ))}
              </select>
            </label>

            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
              Dokumento numeris
              <input
                type="text"
                maxLength={100}
                value={number}
                onChange={(e) => setNumber(e.target.value)}
                placeholder="Pvz., NBP-2026-004"
                className="mt-1.5 min-h-[42px] w-full rounded-lg border border-slate-200 bg-white px-3 font-mono text-sm font-normal text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              />
            </label>
          </div>

          {type === 'psd' && (
            <p className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-600 dark:border-slate-800 dark:bg-slate-800/50 dark:text-slate-300">
              Vadovo PSD įtraukiamas į išlaidas ir mažina balansą. Jei mokėjimas
              jau įvestas kaip banko išmoka, redaguokite tą įrašą.
            </p>
          )}

          {(type === 'bank_in' || type === 'bank_out') && (
            <p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800 dark:border-amber-900/50 dark:bg-amber-950/40 dark:text-amber-200">
              Banko operacija keičia balansą, bet savaime nėra pajamos ar
              sąnaudos. Nedubliuokite jau įvestų sąskaitų.
            </p>
          )}

          <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
            Pavadinimas / partneris
            <input
              type="text"
              required
              maxLength={200}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Pvz., UAB „Caverion Lietuva“"
              className="mt-1.5 min-h-[42px] w-full rounded-lg border border-slate-200 bg-white px-3 text-sm font-normal text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            />
          </label>

          <div className="grid grid-cols-2 gap-3">
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
              Data
              <input
                type="date"
                required
                value={date}
                onChange={(e) => setDate(e.target.value)}
                className="mt-1.5 min-h-[42px] w-full rounded-lg border border-slate-200 bg-white px-3 text-sm font-normal text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              />
            </label>

            {showsDueDate && (
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                Terminas (neprivalomas)
                <input
                  type="date"
                  value={dueDate}
                  onChange={(e) => setDueDate(e.target.value)}
                  className="mt-1.5 min-h-[42px] w-full rounded-lg border border-slate-200 bg-white px-3 text-sm font-normal text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                />
              </label>
            )}
          </div>

          <div className="grid grid-cols-2 gap-3">
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
              Bendra suma, €
              <input
                type="text"
                inputMode="decimal"
                required
                value={amountStr}
                onChange={(e) => setAmountStr(e.target.value)}
                placeholder="0.00"
                className="mt-1.5 min-h-[42px] w-full rounded-lg border border-slate-200 bg-white px-3 font-mono text-sm font-normal text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              />
            </label>

            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
              Įtrauktas PVM, €
              <input
                type="text"
                inputMode="decimal"
                disabled={type === 'psd'}
                value={vatStr}
                onChange={(e) => setVatStr(e.target.value)}
                className="mt-1.5 min-h-[42px] w-full rounded-lg border border-slate-200 bg-white px-3 font-mono text-sm font-normal text-slate-900 disabled:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              />
            </label>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 p-3 dark:border-slate-800">
            <label className="inline-flex min-h-[36px] cursor-pointer items-center gap-2.5 text-sm font-medium text-slate-800 dark:text-slate-200">
              <input
                type="checkbox"
                checked={paid}
                onChange={(e) => setPaid(e.target.checked)}
                className="h-5 w-5 rounded border-slate-300 text-teal-700 focus:ring-teal-700"
              />
              <span>Apmokėta / išmokėta</span>
            </label>

            {showsDocState && (
              <select
                aria-label="Dokumento būsena"
                value={docState}
                onChange={(e) => setDocState(e.target.value as DocumentState)}
                className="min-h-[38px] rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              >
                <option value="">Būsena nenurodyta</option>
                {Object.entries(DOCUMENT_STATE_LABELS).map(([k, label]) => (
                  <option key={k} value={k}>
                    {label}
                  </option>
                ))}
              </select>
            )}
          </div>

          {/* Attachments */}
          <div className="space-y-2.5 rounded-lg border border-slate-200 p-3 dark:border-slate-800">
            <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
              Pridėti dokumentai (PDF, JPG, PNG iki 10 MB)
            </div>

            {(['income', 'expense'].includes(type) || isOtherDocType(type)) && (
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div>
                  <span className="font-medium text-slate-800 dark:text-slate-200">
                    {fileLabelForType(type)}:
                  </span>{' '}
                  <span className="text-slate-500">
                    {fileName || 'Nepridėta'}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  {role === 'admin' &&
                    onPreviewAttachment &&
                    (fileName || type === 'income') && (
                      <button
                        type="button"
                        onClick={() =>
                          onPreviewAttachment(
                            buildPreviewDraft(),
                            'file',
                            pickedFiles.file || null
                          )
                        }
                        className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2.5 py-1.5 font-medium text-teal-700 hover:bg-slate-50 dark:border-slate-700 dark:text-teal-400"
                      >
                        <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Peržiūrėti</span>
                      </button>
                    )}
                  <label className="cursor-pointer rounded-md border border-slate-200 px-2.5 py-1.5 font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200">
                    Pasirinkti
                    <input
                      type="file"
                      accept=".pdf,.jpg,.jpeg,.png"
                      className="sr-only"
                      onChange={(e) => handleFilePick(e, 'file', setFileName)}
                    />
                  </label>
                  {fileName && (
                    <button
                      type="button"
                      onClick={() =>
                        handleRemoveFile(
                          'file',
                          setFileName,
                          Boolean(record?.file_key)
                        )
                      }
                      className="text-red-600 hover:underline dark:text-red-400"
                    >
                      Pašalinti
                    </button>
                  )}
                </div>
              </div>
            )}

            {['income', 'act'].includes(type) && (
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div>
                  <span className="font-medium text-slate-800 dark:text-slate-200">
                    Darbų aktas:
                  </span>{' '}
                  <span className="text-slate-500">
                    {actName || 'Nepridėta'}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  {role === 'admin' &&
                    onPreviewAttachment &&
                    (actName || type === 'act') && (
                      <button
                        type="button"
                        onClick={() =>
                          onPreviewAttachment(
                            buildPreviewDraft(),
                            'act',
                            pickedFiles.act || null
                          )
                        }
                        className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2.5 py-1.5 font-medium text-teal-700 hover:bg-slate-50 dark:border-slate-700 dark:text-teal-400"
                      >
                        <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Peržiūrėti</span>
                      </button>
                    )}
                  <label className="cursor-pointer rounded-md border border-slate-200 px-2.5 py-1.5 font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200">
                    Pasirinkti
                    <input
                      type="file"
                      accept=".pdf,.jpg,.jpeg,.png"
                      className="sr-only"
                      onChange={(e) => handleFilePick(e, 'act', setActName)}
                    />
                  </label>
                  {actName && (
                    <button
                      type="button"
                      onClick={() =>
                        handleRemoveFile(
                          'act',
                          setActName,
                          Boolean(record?.act_name)
                        )
                      }
                      className="text-red-600 hover:underline dark:text-red-400"
                    >
                      Pašalinti
                    </button>
                  )}
                </div>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div>
                <span className="font-medium text-slate-800 dark:text-slate-200">
                  Banko išrašas:
                </span>{' '}
                <span className="text-slate-500">
                  {otherName || (record?.bank_data ? 'Luminor banko įrašas' : 'Nepridėta')}
                </span>
              </div>
              <div className="flex items-center gap-2">
                {role === 'admin' &&
                  onPreviewAttachment &&
                  (otherName || record?.bank_data) && (
                    <button
                      type="button"
                      onClick={() =>
                        onPreviewAttachment(
                          buildPreviewDraft(),
                          otherName || pickedFiles.other ? 'other' : 'bank',
                          pickedFiles.other || null
                        )
                      }
                      className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2.5 py-1.5 font-medium text-teal-700 hover:bg-slate-50 dark:border-slate-700 dark:text-teal-400"
                    >
                      <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Peržiūrėti</span>
                    </button>
                  )}
                <label className="cursor-pointer rounded-md border border-slate-200 px-2.5 py-1.5 font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200">
                  Pasirinkti
                  <input
                    type="file"
                    accept=".pdf,.jpg,.jpeg,.png"
                    className="sr-only"
                    onChange={(e) => handleFilePick(e, 'other', setOtherName)}
                  />
                </label>
                {otherName && (
                  <button
                    type="button"
                    onClick={() =>
                      handleRemoveFile(
                        'other',
                        setOtherName,
                        Boolean(record?.other_name)
                      )
                    }
                    className="text-red-600 hover:underline dark:text-red-400"
                  >
                    Pašalinti
                  </button>
                )}
              </div>
            </div>
          </div>

          {error && (
            <p
              role="alert"
              className="text-xs font-medium text-red-700 dark:text-red-400"
            >
              {error}
            </p>
          )}

          <div className="flex items-center justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              disabled={saving}
              className="min-h-[42px] rounded-lg border border-slate-200 px-4 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:text-slate-200"
            >
              Atšaukti
            </button>
            <button
              type="submit"
              disabled={saving}
              className="min-h-[42px] rounded-lg bg-teal-700 px-5 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-60"
            >
              {saving ? 'Išsaugoma…' : 'Išsaugoti įrašą'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
