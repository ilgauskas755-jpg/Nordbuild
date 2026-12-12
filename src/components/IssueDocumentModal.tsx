import {CheckCircle2, Download, Eye, Send, X} from 'lucide-react';
import React, {useEffect, useMemo, useRef, useState} from 'react';
import type {
  AccountingRecord,
  EmployeeProfile,
  UserRole,
} from '../types/accounting';
import {
  fetchCloudflareIssueDefault,
  issueCloudflareDocument,
} from '../utils/cloudflareApi';
import {
  amountToWordsLt,
  defaultIssueSequence,
  formatActNumber,
  formatAmountPlain,
  formatInvoiceNumber,
  formatLithuanianDate,
  parseDecimalAmount,
  todayVilnius,
} from '../utils/formatters';
import {resetMobileViewportZoom} from '../utils/mobileViewport';

interface IssueDocumentModalProps {
  records: AccountingRecord[];
  role: UserRole;
  currentEmployee?: EmployeeProfile;
  isVertical: boolean;
  cloudflareMode?: boolean;
  initialKind?: 'invoice' | 'act';
  onClose: () => void;
  onIssueRecord: (record: AccountingRecord) => void;
  onCloudflareIssued?: () => Promise<void>;
}

export const IssueDocumentModal: React.FC<IssueDocumentModalProps> = ({
  records,
  role,
  currentEmployee,
  isVertical,
  cloudflareMode = false,
  initialKind = 'invoice',
  onClose,
  onIssueRecord,
  onCloudflareIssued,
}) => {
  const defaultDate = useMemo(() => {
    const today = todayVilnius();
    return today < '2026-09-01' ? '2026-12-04' : today;
  }, []);

  const getLocalNextSeq = (targetKind: 'invoice' | 'act', targetDate: string) => {
    if (targetKind === 'act') {
      const monthPrefix = targetDate.slice(0, 7);
      const actCount = records.filter(
        (r) =>
          (r.type === 'act' || Boolean(r.act_name)) &&
          r.date.startsWith(monthPrefix)
      ).length;
      return Math.max(1, actCount + 1);
    }
    const incCount = records.filter((r) => r.type === 'income').length;
    return Math.max(defaultIssueSequence(targetDate), incCount + 1);
  };

  const [kind, setKind] = useState<'invoice' | 'act'>(initialKind);
  const [date, setDate] = useState(defaultDate);
  const [sequence, setSequence] = useState(() =>
    getLocalNextSeq(initialKind, defaultDate)
  );
  const [amountStr, setAmountStr] = useState('4800.00');
  const [periodFrom, setPeriodFrom] = useState(() => `${defaultDate.slice(0, 7)}-01`);
  const [periodTo, setPeriodTo] = useState(defaultDate);
  const [mobilePreviewStep, setMobilePreviewStep] = useState(false);
  const [issuedSuccess, setIssuedSuccess] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const modalBodyRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    resetMobileViewportZoom({scrollToTop: false});
    modalBodyRef.current?.scrollTo({top: 0, left: 0});
  }, [mobilePreviewStep, issuedSuccess]);

  const isPaused =
    role !== 'admin' && Boolean(currentEmployee && !currentEmployee.canIssue);

  const docNumber = useMemo(
    () =>
      kind === 'invoice'
        ? formatInvoiceNumber(date, sequence)
        : formatActNumber(date, sequence),
    [kind, date, sequence]
  );

  const linkedInvoice = useMemo(
    () => records.find((r) => r.type === 'income' && r.date === date),
    [records, date]
  );

  useEffect(() => {
    if (!cloudflareMode && kind === 'act' && linkedInvoice) {
      setAmountStr((linkedInvoice.amount / 100).toFixed(2));
    }
  }, [cloudflareMode, kind, linkedInvoice]);

  useEffect(() => {
    if (!cloudflareMode || !date || date < '2026-09-01') return;
    let cancelled = false;
    fetchCloudflareIssueDefault(kind, date)
      .then((res) => {
        if (cancelled) return;
        setSequence(res.seq);
        if (typeof res.amount === 'number' && res.amount > 0) {
          setAmountStr((res.amount / 100).toFixed(2));
        }
      })
      .catch(() => {
        // ignore if offline
      });
    return () => {
      cancelled = true;
    };
  }, [cloudflareMode, kind, date]);

  const amountCents = useMemo(() => {
    const val = parseDecimalAmount(amountStr);
    return Number.isFinite(val) && val > 0 ? Math.round(val * 100) : 0;
  }, [amountStr]);

  // Live Canvas Document Renderer (always active on desktop split-pane, or mobile preview step)
  const shouldRenderCanvas = !isVertical || mobilePreviewStep;

  useEffect(() => {
    if (!shouldRenderCanvas || !canvasRef.current || isPaused || issuedSuccess) {
      return;
    }
    let aborted = false;
    const img = new Image();
    img.src =
      kind === 'invoice'
        ? '/assets/aistudio/preview-invoice_092be9e9_092be9e9.jpg'
        : '/assets/aistudio/preview-act_6f2f9d6d_6f2f9d6d.jpg';

    img.onload = () => {
      if (aborted || !canvasRef.current) return;
      const canvas = canvasRef.current;
      canvas.width = img.naturalWidth;
      canvas.height = img.naturalHeight;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      ctx.drawImage(img, 0, 0);
      const w = canvas.width;
      const h = canvas.height;
      const [yyyy, mm, dd] = date.split('-');
      const formattedMoney = formatAmountPlain(amountCents);

      ctx.fillStyle = '#0F172A';
      if (kind === 'invoice') {
        ctx.font = `600 ${Math.round(w * 0.017)}px "Plus Jakarta Sans", sans-serif`;
        ctx.fillText(`Serija / Nr. ${docNumber}`, w * 0.49, h * 0.145);

        ctx.font = `400 ${Math.round(w * 0.015)}px "DM Sans", sans-serif`;
        ctx.fillText(`Išrašymo data: ${dd}.${mm}.${yyyy}`, w * 0.49, h * 0.17);

        ctx.font = `600 ${Math.round(w * 0.016)}px "DM Sans", sans-serif`;
        ctx.fillText(`${formattedMoney} €`, w * 0.62, h * 0.43);
        ctx.fillText(`${formattedMoney} €`, w * 0.78, h * 0.43);

        ctx.font = `700 ${Math.round(w * 0.018)}px "Plus Jakarta Sans", sans-serif`;
        ctx.fillText(`Iš viso mokėti: ${formattedMoney} EUR`, w * 0.09, h * 0.56);

        ctx.font = `400 ${Math.round(w * 0.014)}px "DM Sans", sans-serif`;
        ctx.fillText(
          `Suma žodžiais: ${amountToWordsLt(amountCents)}`,
          w * 0.09,
          h * 0.585
        );
      } else {
        ctx.font = `600 ${Math.round(w * 0.016)}px "Plus Jakarta Sans", sans-serif`;
        ctx.fillText(
          `Akto Nr. ${docNumber} · ${formatLithuanianDate(date)}`,
          w * 0.57,
          h * 0.175
        );

        ctx.font = `400 ${Math.round(w * 0.014)}px "DM Sans", sans-serif`;
        ctx.fillText(
          `${formatLithuanianDate(periodFrom)} – ${formatLithuanianDate(periodTo)}`,
          w * 0.32,
          h * 0.237
        );

        ctx.font = `700 ${Math.round(w * 0.017)}px "Plus Jakarta Sans", sans-serif`;
        ctx.fillText(`${formattedMoney} EUR (be PVM)`, w * 0.63, h * 0.585);

        ctx.font = `400 ${Math.round(w * 0.013)}px "DM Sans", sans-serif`;
        ctx.fillText(`(${amountToWordsLt(amountCents)})`, w * 0.09, h * 0.612);
      }
    };

    return () => {
      aborted = true;
    };
  }, [
    shouldRenderCanvas,
    isPaused,
    issuedSuccess,
    kind,
    date,
    docNumber,
    amountCents,
    periodFrom,
    periodTo,
  ]);

  const handleSaveAndSend = async () => {
    if (saving) return;
    setError('');
    if (amountCents <= 0) {
      setError('Įveskite teigiamą sumą.');
      return;
    }
    if (kind === 'act' && (!periodFrom || !periodTo || periodFrom > periodTo)) {
      setError('Patikrinkite ataskaitinio laikotarpio datas.');
      return;
    }

    if (cloudflareMode) {
      setSaving(true);
      try {
        await issueCloudflareDocument({
          kind,
          date,
          amount: amountCents,
          sequence,
          periodFrom,
          periodTo,
          invoiceId: linkedInvoice?.id || null,
        });
        if (onCloudflareIssued) await onCloudflareIssued();
        setIssuedSuccess(true);
      } catch (err) {
        setError(
          err instanceof Error
            ? err.message
            : 'Nepavyko išsaugoti dokumento serveryje.'
        );
      } finally {
        setSaving(false);
      }
    } else {
      onIssueRecord({
        id: `nb-${crypto.randomUUID().slice(0, 8)}`,
        type: kind === 'invoice' ? 'income' : 'act',
        date,
        due_date:
          kind === 'invoice'
            ? new Date(Date.parse(`${date}T00:00:00Z`) + 864000000)
                .toISOString()
                .slice(0, 10)
            : '',
        title: 'UAB „Caverion Lietuva“ · GDC Tallinn P3',
        number: docNumber,
        amount: kind === 'invoice' ? amountCents : 0,
        vat: 0,
        paid: false,
        document_state: 'sent',
        file_key: kind === 'invoice' ? `issued/${docNumber}.pdf` : null,
        file_name:
          kind === 'invoice' ? `${date}_Saskaita_${docNumber}.pdf` : null,
        act_name:
          kind === 'act'
            ? `${date}_Darbu_aktas_${docNumber.replace('/', '_')}.pdf`
            : null,
        updated_at: new Date().toISOString(),
      });
      setIssuedSuccess(true);
    }
  };

  const handleDownloadPng = () => {
    if (!canvasRef.current) return;
    const url = canvasRef.current.toDataURL('image/png');
    const a = document.createElement('a');
    a.href = url;
    a.download = `${date}_${kind === 'invoice' ? 'Saskaita' : 'Darbu_aktas'}_${docNumber.replace('/', '_')}.png`;
    a.click();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/60 backdrop-blur-xs sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="issue-modal-title"
    >
      <div
        ref={modalBodyRef}
        className={`max-h-[92dvh] w-full overflow-y-auto bg-white p-5 shadow-xl dark:bg-slate-900 ${
          isVertical
            ? 'max-w-md rounded-t-2xl sm:rounded-2xl'
            : 'max-w-5xl rounded-2xl'
        }`}
      >
        <div className="mb-4 flex items-start justify-between gap-3 border-b border-slate-200 pb-3 dark:border-slate-800">
          <div>
            <span className="text-xs font-medium text-teal-700 dark:text-teal-400">
              UAB „Caverion Lietuva“ · Sutartis 26-VT-0018
            </span>
            <h2
              id="issue-modal-title"
              className="mt-0.5 text-lg font-bold text-slate-900 dark:text-white"
            >
              {issuedSuccess
                ? 'Dokumentas išsiųstas direktoriui'
                : 'Išrašyti sąskaitą faktūrą arba darbų aktą'}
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

        {isPaused ? (
          <div className="space-y-4 py-2">
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/40 dark:text-amber-200">
              <p className="font-semibold">
                {currentEmployee?.pauseReason === 'funtia'
                  ? 'Funte, dokumentų išrašymas šiuo metu priskirtas šefui.'
                  : 'Naujų sąskaitų ir darbų aktų išrašymas laikinai sustabdytas.'}
              </p>
              <p className="mt-1.5 text-xs leading-relaxed">
                {currentEmployee?.pauseReason === 'missing-acts'
                  ? 'Kol nepateikti pirmojo ir antrojo Caverion pasirašyti darbų aktai, naujų dokumentų išrašymas sustabdytas. Leidimą gali atnaujinti administratorius.'
                  : 'Šefas laikinai sustabdė šios paskyros dokumentų išrašymą.'}
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="min-h-[44px] w-full rounded-lg bg-slate-900 text-sm font-semibold text-white dark:bg-slate-700"
            >
              Supratau
            </button>
          </div>
        ) : issuedSuccess ? (
          <div className="space-y-4 py-6 text-center">
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-400">
              <CheckCircle2 className="h-7 w-7" aria-hidden="true" />
            </div>
            <h3 className="text-xl font-bold text-slate-900 dark:text-white">
              Šefas gavo, dokumentas įtrauktas!
            </h3>
            <p className="mx-auto max-w-md text-sm text-slate-600 dark:text-slate-400">
              {kind === 'invoice'
                ? 'Sąskaita faktūra'
                : 'Priėmimo-perdavimo aktas'}{' '}
              <span className="font-mono font-semibold text-slate-900 dark:text-white">
                {docNumber}
              </span>{' '}
              išsaugota apskaitos žurnale su būsena „Išsiųstas pasirašyti“.
            </p>
            <button
              type="button"
              onClick={onClose}
              className="mx-auto min-h-[44px] w-full max-w-xs rounded-lg bg-teal-700 text-sm font-semibold text-white hover:bg-teal-800"
            >
              Grįžti į apskaitą
            </button>
          </div>
        ) : isVertical && mobilePreviewStep ? (
          /* Mobile Step 2 Preview */
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs dark:border-slate-800 dark:bg-slate-800/50">
              <span>
                Numeris: <strong className="font-mono">{docNumber}</strong> · Data:{' '}
                <strong className="font-mono">{date}</strong>
              </span>
              {role === 'admin' && (
                <button
                  type="button"
                  onClick={handleDownloadPng}
                  className="inline-flex items-center gap-1 font-semibold text-teal-700 hover:underline dark:text-teal-400"
                >
                  <Download className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Atsisiųsti</span>
                </button>
              )}
            </div>
            <div className="max-h-[52dvh] overflow-auto rounded-xl border border-slate-200 bg-slate-100 p-2 dark:border-slate-700 dark:bg-slate-800">
              <canvas
                ref={canvasRef}
                className="mx-auto block h-auto max-w-full rounded shadow-xs"
              />
            </div>
            {error && (
              <p role="alert" className="text-xs font-medium text-red-700 dark:text-red-400">
                {error}
              </p>
            )}
            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                disabled={saving}
                onClick={() => setMobilePreviewStep(false)}
                className="min-h-[44px] rounded-lg border border-slate-200 px-4 text-sm font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200"
              >
                ← Koreguoti
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={handleSaveAndSend}
                className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-lg bg-teal-700 px-4 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-60"
              >
                <Send className="h-4 w-4" aria-hidden="true" />
                <span>{saving ? 'Išsaugoma…' : 'Išsaugoti ir siųsti'}</span>
              </button>
            </div>
          </div>
        ) : (
          /* Desktop Split-Pane Studio (Form Left + Live Preview Right) */
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                setError('');
                if (amountCents <= 0) {
                  setError('Įveskite teigiamą sumą.');
                  return;
                }
                if (kind === 'act' && (!periodFrom || !periodTo || periodFrom > periodTo)) {
                  setError('Patikrinkite ataskaitinio laikotarpio datas.');
                  return;
                }
                if (isVertical) {
                  setMobilePreviewStep(true);
                } else {
                  handleSaveAndSend();
                }
              }}
              className="space-y-4 lg:col-span-5"
            >
              <div className="grid grid-cols-2 gap-2 rounded-lg bg-slate-100 p-1 dark:bg-slate-800">
                <button
                  type="button"
                  onClick={() => {
                    setKind('invoice');
                    if (!cloudflareMode) {
                      setSequence(getLocalNextSeq('invoice', date));
                    }
                  }}
                  className={`min-h-[38px] rounded-md text-xs font-semibold transition-colors ${
                    kind === 'invoice'
                      ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-700 dark:text-white'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  Sąskaita faktūra
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setKind('act');
                    if (!cloudflareMode) {
                      setSequence(getLocalNextSeq('act', date));
                    }
                  }}
                  className={`min-h-[38px] rounded-md text-xs font-semibold transition-colors ${
                    kind === 'act'
                      ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-700 dark:text-white'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  Priėmimo-perdavimo aktas
                </button>
              </div>

              <div className="flex items-center justify-between rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs dark:border-slate-800 dark:bg-slate-800/40">
                <span className="text-slate-600 dark:text-slate-400">
                  Sugeneruotas numeris
                </span>
                <strong className="font-mono text-sm text-slate-900 dark:text-white">
                  {docNumber}
                </strong>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Eilės numeris
                  <input
                    type="number"
                    min={1}
                    max={999999}
                    required
                    value={sequence}
                    onChange={(e) =>
                      setSequence(Math.max(1, Number(e.target.value) || 1))
                    }
                    className="mt-1.5 min-h-[42px] w-full rounded-lg border border-slate-200 bg-white px-3 font-mono text-sm font-normal text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                  />
                </label>

                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Išrašymo data
                  <input
                    type="date"
                    min="2026-09-01"
                    required
                    value={date}
                    onChange={(e) => {
                      const val = e.target.value;
                      setDate(val);
                      setPeriodFrom(`${val.slice(0, 7)}-01`);
                      setPeriodTo(val);
                    }}
                    className="mt-1.5 min-h-[42px] w-full rounded-lg border border-slate-200 bg-white px-3 text-sm font-normal text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                  />
                </label>
              </div>

              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                Suma, EUR (be PVM · EE atvirkštinis)
                <input
                  type="text"
                  inputMode="decimal"
                  required
                  value={amountStr}
                  onChange={(e) => setAmountStr(e.target.value)}
                  className="mt-1.5 min-h-[42px] w-full rounded-lg border border-slate-200 bg-white px-3 font-mono text-sm font-normal text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                />
                {amountCents > 0 && (
                  <span className="mt-1 block text-xs font-normal text-slate-500 dark:text-slate-400">
                    Žodžiais: {amountToWordsLt(amountCents)}
                  </span>
                )}
              </label>

              {kind === 'act' && (
                <div className="grid grid-cols-2 gap-3">
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Laikotarpis nuo
                    <input
                      type="date"
                      required
                      value={periodFrom}
                      onChange={(e) => setPeriodFrom(e.target.value)}
                      className="mt-1.5 min-h-[42px] w-full rounded-lg border border-slate-200 bg-white px-3 text-sm font-normal text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                    />
                  </label>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Laikotarpis iki
                    <input
                      type="date"
                      required
                      value={periodTo}
                      onChange={(e) => setPeriodTo(e.target.value)}
                      className="mt-1.5 min-h-[42px] w-full rounded-lg border border-slate-200 bg-white px-3 text-sm font-normal text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                    />
                  </label>
                </div>
              )}

              <p className="text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                {kind === 'invoice'
                  ? 'Apmokėti per 10 kalendorinių dienų nuo atliktų darbų perdavimo-priėmimo akto pasirašymo dienos.'
                  : linkedInvoice
                    ? `Automatiškai susieta su tos dienos sąskaita ${linkedInvoice.number}.`
                    : 'Pasirašius aktą direktoriui ir Caverion atstovui, pažymėkite būseną žurnale.'}
              </p>

              {error && (
                <p
                  role="alert"
                  className="text-xs font-medium text-red-700 dark:text-red-400"
                >
                  {error}
                </p>
              )}

              {isVertical ? (
                <button
                  type="submit"
                  className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-lg bg-teal-700 text-sm font-semibold text-white hover:bg-teal-800"
                >
                  <Eye className="h-4 w-4" aria-hidden="true" />
                  <span>Peržiūrėti dokumentą</span>
                </button>
              ) : (
                <button
                  type="submit"
                  disabled={saving}
                  className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-lg bg-teal-700 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-60"
                >
                  <Send className="h-4 w-4" aria-hidden="true" />
                  <span>
                    {saving ? 'Išsaugoma…' : 'Išsaugoti ir siųsti direktoriui'}
                  </span>
                </button>
              )}
            </form>

            {/* Right Column Live Preview on Desktop */}
            {!isVertical && (
              <div className="flex flex-col space-y-2.5 lg:col-span-7">
                <div className="flex items-center justify-between rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs dark:border-slate-800 dark:bg-slate-800/40">
                  <span className="font-medium text-slate-600 dark:text-slate-300">
                    Tiesioginė dokumento peržiūra ·{' '}
                    <span className="font-mono font-semibold text-slate-900 dark:text-white">
                      {docNumber}
                    </span>
                  </span>
                  {role === 'admin' && (
                    <button
                      type="button"
                      onClick={handleDownloadPng}
                      className="inline-flex items-center gap-1.5 font-semibold text-teal-700 hover:underline dark:text-teal-400"
                    >
                      <Download className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Atsisiųsti vaizdą (PNG)</span>
                    </button>
                  )}
                </div>
                <div className="max-h-[62dvh] flex-1 overflow-auto rounded-xl border border-slate-200 bg-slate-100 p-3 dark:border-slate-700 dark:bg-slate-800">
                  <canvas
                    ref={canvasRef}
                    className="mx-auto block h-auto max-w-full rounded shadow-sm"
                  />
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
