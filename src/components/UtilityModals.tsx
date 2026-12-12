import {
  Check,
  Download,
  FileText,
  FileWarning,
  KeyRound,
  Landmark,
  Loader2,
  Lock,
  Plus,
  Save,
  Unlock,
  X,
} from 'lucide-react';
import React, {lazy, Suspense, useEffect, useState} from 'react';
import {TYPE_LABELS} from '../data/seedData';
import type {
  AccountingRecord,
  BalanceSummary,
  MissingDocItem,
  UserRole,
} from '../types/accounting';
import {
  CloudflareNotFoundError,
  fetchCloudflareAttachment,
} from '../utils/cloudflareApi';
import {getRecordFile} from '../utils/fileStore';
import {
  amountToWordsLt,
  buildArchiveFilename,
  formatAmountPlain,
  formatEur,
  formatLithuanianDate,
} from '../utils/formatters';
import {
  decryptVaultBytesIfNeeded,
  detectMimeTypeFromBytes,
  unlockVault,
  VaultLockedError,
} from '../utils/vaultCrypto';

const PdfCanvasViewer = lazy(() =>
  import('./PdfCanvasViewer').then((m) => ({default: m.PdfCanvasViewer}))
);

/* -------------------------------------------------------------------------- */
/* 1. Balance Details Modal                                                   */
/* -------------------------------------------------------------------------- */

interface BalanceDetailsModalProps {
  summary: BalanceSummary;
  periodLabel: string;
  onClose: () => void;
}

export const BalanceDetailsModal: React.FC<BalanceDetailsModalProps> = ({
  summary,
  periodLabel,
  onClose,
}) => {
  const rows = [
    {
      label: 'Apmokėtos sąskaitos (gautos įplaukos)',
      amount: summary.received,
      tone: 'positive' as const,
    },
    {
      label: 'Neapmokėtos sąskaitos (laukia apmokėjimo)',
      amount: summary.unpaid,
      tone: 'muted' as const,
    },
    {
      label: 'Išlaidos ir sąnaudos',
      amount: -summary.expenseOnly,
      tone: 'negative' as const,
    },
    {
      label: 'Vadovo atlygis pagal civilinę sutartį',
      amount: -summary.manager,
      tone: 'negative' as const,
    },
    {
      label: 'MB nario PSD įmokos',
      amount: -summary.psd,
      tone: 'negative' as const,
    },
    {
      label: 'Kitos banko įplaukos',
      amount: summary.bankIn,
      tone: 'positive' as const,
    },
    {
      label: 'Kitos banko išmokos',
      amount: -summary.bankOut,
      tone: 'negative' as const,
    },
  ];

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/60 backdrop-blur-xs sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="balance-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="max-h-[90dvh] w-full max-w-lg overflow-y-auto rounded-t-2xl bg-white p-5 shadow-xl dark:bg-slate-900 sm:rounded-2xl">
        <div className="mb-4 flex items-start justify-between gap-3 border-b border-slate-200 pb-3 dark:border-slate-800">
          <div>
            <span className="text-xs font-medium text-teal-700 dark:text-teal-400">
              {periodLabel}
            </span>
            <h2
              id="balance-modal-title"
              className="mt-0.5 text-lg font-bold text-slate-900 dark:text-white"
            >
              Detali balanso suvestinė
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

        <div className="divide-y divide-slate-100 dark:divide-slate-800">
          {rows.map((r) => (
            <div
              key={r.label}
              className="flex items-center justify-between gap-3 py-3 text-sm"
            >
              <span className="text-slate-600 dark:text-slate-300">{r.label}</span>
              <span
                className={`shrink-0 font-sans font-semibold tabular-nums ${
                  r.tone === 'positive'
                    ? 'text-emerald-700 dark:text-emerald-400'
                    : r.tone === 'negative'
                      ? 'text-slate-900 dark:text-slate-200'
                      : 'text-amber-700 dark:text-amber-400'
                }`}
              >
                {formatEur(r.amount)}
              </span>
            </div>
          ))}
        </div>

        <div className="mt-4 flex items-center justify-between rounded-xl bg-[#0A192B] p-4 text-white">
          <span className="text-sm font-medium text-slate-200">
            Faktinis grynasis likutis
          </span>
          <strong className="font-display text-xl font-bold tabular-nums">
            {formatEur(summary.balance)}
          </strong>
        </div>
      </div>
    </div>
  );
};

/* -------------------------------------------------------------------------- */
/* 2. Missing Documents Modal                                                 */
/* -------------------------------------------------------------------------- */

interface MissingDocsModalProps {
  items: MissingDocItem[];
  role: UserRole;
  onClose: () => void;
  onEditRecord: (record: AccountingRecord) => void;
}

export const MissingDocsModal: React.FC<MissingDocsModalProps> = ({
  items,
  role,
  onClose,
  onEditRecord,
}) => {
  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/60 backdrop-blur-xs sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="missing-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="max-h-[90dvh] w-full max-w-2xl overflow-y-auto rounded-t-2xl bg-white p-5 shadow-xl dark:bg-slate-900 sm:rounded-2xl">
        <div className="mb-4 flex items-start justify-between gap-3 border-b border-slate-200 pb-3 dark:border-slate-800">
          <div>
            <span className="text-xs font-medium text-amber-700 dark:text-amber-400">
              Pirminių dokumentų kontrolė
            </span>
            <h2
              id="missing-modal-title"
              className="mt-0.5 text-lg font-bold text-slate-900 dark:text-white"
            >
              Trūkstami dokumentai ({items.length})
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

        {items.length === 0 ? (
          <div className="py-10 text-center text-sm text-slate-600 dark:text-slate-400">
            Visi pirminiai dokumentai, darbų aktai ir banko išrašai prisegti.
          </div>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {items.map((item, idx) => (
              <div
                key={`${item.row.id}-${idx}`}
                className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-1 last:pb-0"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 text-xs font-semibold text-amber-700 dark:text-amber-400">
                    <FileWarning className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>{item.text}</span>
                  </div>
                  <div className="mt-0.5 truncate text-sm font-semibold text-slate-900 dark:text-white">
                    {item.row.title}
                  </div>
                  <div className="font-sans text-xs text-slate-500 tabular-nums dark:text-slate-400">
                    <span className="font-mono">{item.row.date}</span> · {TYPE_LABELS[item.row.type]}
                    {item.row.number ? <span className="font-mono"> · {item.row.number}</span> : ''} ·{' '}
                    <span className="font-semibold text-slate-700 dark:text-slate-300">
                      {formatEur(item.row.amount)}
                    </span>
                  </div>
                </div>

                {role === 'admin' && (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onEditRecord(item.row);
                    }}
                    className="inline-flex min-h-[38px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg bg-teal-700 px-3 text-xs font-semibold text-white hover:bg-teal-800"
                  >
                    <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Pridėti dokumentą</span>
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};

/* -------------------------------------------------------------------------- */
/* 3. Document Preview & Archive Metadata Modal                               */
/* -------------------------------------------------------------------------- */

async function renderRecordTemplatePreviewBlob(
  record: AccountingRecord,
  kind: 'file' | 'act' | 'other' | 'bank'
): Promise<Blob | null> {
  if (typeof document === 'undefined') return null;
  const imgSrc =
    kind === 'act'
      ? '/assets/aistudio/preview-act_6f2f9d6d_6f2f9d6d.jpg'
      : '/assets/aistudio/preview-invoice_092be9e9_092be9e9.jpg';

  const img = await new Promise<HTMLImageElement | null>((resolve) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => resolve(null);
    el.src = imgSrc;
  });
  if (!img || !img.naturalWidth || !img.naturalHeight) return null;

  const canvas = document.createElement('canvas');
  canvas.width = img.naturalWidth;
  canvas.height = img.naturalHeight;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.drawImage(img, 0, 0);
  const w = canvas.width;
  const h = canvas.height;
  const docDate =
    (kind === 'act' ? record.act_document_date : record.file_document_date) ||
    record.date ||
    '';
  const docNum =
    (kind === 'act' ? record.act_document_number : record.file_document_number) ||
    record.number ||
    record.title;
  const [yyyy = '', mm = '', dd = ''] = docDate.split('-');
  const formattedMoney = formatAmountPlain(record.amount);

  ctx.fillStyle = '#0F172A';
  if (kind === 'act') {
    ctx.font = `600 ${Math.round(w * 0.016)}px "Plus Jakarta Sans", sans-serif`;
    ctx.fillText(
      `Akto Nr. ${docNum}${docDate ? ` · ${formatLithuanianDate(docDate)}` : ''}`,
      w * 0.57,
      h * 0.175
    );
    if (record.amount > 0) {
      ctx.font = `700 ${Math.round(w * 0.017)}px "Plus Jakarta Sans", sans-serif`;
      ctx.fillText(`${formattedMoney} EUR (be PVM)`, w * 0.63, h * 0.585);
      ctx.font = `400 ${Math.round(w * 0.013)}px "DM Sans", sans-serif`;
      ctx.fillText(`(${amountToWordsLt(record.amount)})`, w * 0.09, h * 0.612);
    }
  } else {
    ctx.font = `600 ${Math.round(w * 0.017)}px "Plus Jakarta Sans", sans-serif`;
    ctx.fillText(`Serija / Nr. ${docNum}`, w * 0.49, h * 0.145);
    if (yyyy && mm && dd) {
      ctx.font = `400 ${Math.round(w * 0.015)}px "DM Sans", sans-serif`;
      ctx.fillText(`Išrašymo data: ${dd}.${mm}.${yyyy}`, w * 0.49, h * 0.17);
    }
    ctx.font = `600 ${Math.round(w * 0.016)}px "DM Sans", sans-serif`;
    ctx.fillText(`${formattedMoney} €`, w * 0.62, h * 0.43);
    ctx.fillText(`${formattedMoney} €`, w * 0.78, h * 0.43);
    ctx.font = `700 ${Math.round(w * 0.018)}px "Plus Jakarta Sans", sans-serif`;
    ctx.fillText(`Iš viso mokėti: ${formattedMoney} EUR`, w * 0.09, h * 0.56);
    ctx.font = `400 ${Math.round(w * 0.014)}px "DM Sans", sans-serif`;
    ctx.fillText(
      `Suma žodžiais: ${amountToWordsLt(record.amount)}`,
      w * 0.09,
      h * 0.585
    );
  }

  return new Promise<Blob | null>((resolve) =>
    canvas.toBlob((b) => resolve(b), 'image/png')
  );
}

interface DocumentPreviewModalProps {
  record: AccountingRecord;
  kind: 'file' | 'act' | 'other' | 'bank';
  role: UserRole;
  cloudflareMode: boolean;
  localFile?: File | null;
  onClose: () => void;
  onUpdateDocDetails: (
    id: string,
    kind: 'file' | 'act',
    docDate: string,
    docNumber: string
  ) => Promise<void> | void;
}

export const DocumentPreviewModal: React.FC<DocumentPreviewModalProps> = ({
  record,
  kind,
  role,
  cloudflareMode,
  localFile = null,
  onClose,
  onUpdateDocDetails,
}) => {
  const [loading, setLoading] = useState(true);
  const [objectUrl, setObjectUrl] = useState<string | null>(null);
  const [pdfBytes, setPdfBytes] = useState<Uint8Array | null>(null);
  const [jsonText, setJsonText] = useState<string | null>(null);
  const [mimeType, setMimeType] = useState<string>('');
  const [filename, setFilename] = useState<string>('');
  const [isFallbackTemplate, setIsFallbackTemplate] = useState(false);
  const [vaultLocked, setVaultLocked] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [vaultPassphrase, setVaultPassphrase] = useState('');
  const [vaultUnlocking, setVaultUnlocking] = useState(false);
  const [vaultError, setVaultError] = useState('');
  const [reloadTick, setReloadTick] = useState(0);

  const [docDate, setDocDate] = useState(
    (kind === 'act' ? record.act_document_date : record.file_document_date) ||
      record.date
  );
  const [docNumber, setDocNumber] = useState(
    (kind === 'act' ? record.act_document_number : record.file_document_number) ||
      record.number ||
      ''
  );
  const [savedMeta, setSavedMeta] = useState(false);

  const originalName =
    localFile?.name ||
    (kind === 'act'
      ? record.act_name
      : kind === 'bank'
        ? record.other_name || 'banko-duomenys.json'
        : kind === 'other'
          ? record.other_name
          : record.file_name);

  useEffect(() => {
    let cancelled = false;
    let createdUrl: string | null = null;

    async function applyPlainBytes(
      plainBytes: Uint8Array,
      resolvedName: string,
      hintMime?: string
    ) {
      const detected = detectMimeTypeFromBytes(plainBytes, resolvedName);
      const resolvedMime =
        detected.mimeType !== 'application/octet-stream'
          ? detected.mimeType
          : hintMime || 'application/octet-stream';
      const safeCopy = new Uint8Array(plainBytes.byteLength);
      safeCopy.set(plainBytes);
      createdUrl = URL.createObjectURL(new Blob([safeCopy], {type: resolvedMime}));
      setObjectUrl(createdUrl);
      if (resolvedMime === 'application/pdf') {
        setPdfBytes(safeCopy);
      } else if (resolvedMime === 'application/json') {
        setJsonText(new TextDecoder('utf-8').decode(safeCopy));
      }
      setMimeType(resolvedMime);
      setFilename(resolvedName);
      setLoading(false);
    }

    async function load() {
      setLoading(true);
      setIsFallbackTemplate(false);
      setVaultLocked(false);
      setLoadError('');
      setObjectUrl(null);
      setPdfBytes(null);
      setJsonText(null);

      if (role !== 'admin') {
        setLoadError(
          'Dokumentų peržiūra ir atsisiuntimas skirti tik administratoriui.'
        );
        setLoading(false);
        return;
      }

      try {
        if (localFile) {
          const rawBytes = new Uint8Array(await localFile.arrayBuffer());
          const {bytes: plainBytes} = await decryptVaultBytesIfNeeded(rawBytes);
          if (!cancelled) {
            await applyPlainBytes(
              plainBytes,
              localFile.name,
              localFile.type || 'application/octet-stream'
            );
          }
          return;
        }

        const idbKind: 'file' | 'act' | 'other' =
          kind === 'bank' ? 'other' : kind;
        const stored = await getRecordFile(record.id, idbKind);
        if (!cancelled && stored) {
          const rawBytes = new Uint8Array(await stored.blob.arrayBuffer());
          const {bytes: plainBytes} = await decryptVaultBytesIfNeeded(rawBytes);
          if (!cancelled) {
            await applyPlainBytes(plainBytes, stored.filename, stored.mimeType);
          }
          return;
        }

        if (cloudflareMode) {
          try {
            const remote = await fetchCloudflareAttachment(record.id, kind);
            if (!cancelled) {
              createdUrl = URL.createObjectURL(remote.blob);
              setObjectUrl(createdUrl);
              if (remote.mimeType === 'application/pdf') {
                setPdfBytes(new Uint8Array(await remote.blob.arrayBuffer()));
              } else if (remote.mimeType === 'application/json') {
                setJsonText(await remote.blob.text());
              }
              setMimeType(remote.mimeType);
              setFilename(remote.filename);
              setLoading(false);
              return;
            }
          } catch (remoteErr) {
            if (remoteErr instanceof VaultLockedError) {
              throw remoteErr;
            }
            if (
              remoteErr instanceof CloudflareNotFoundError &&
              kind === 'other' &&
              record.bank_data
            ) {
              const bankRemote = await fetchCloudflareAttachment(
                record.id,
                'bank'
              ).catch((e) => {
                if (e instanceof CloudflareNotFoundError) return null;
                throw e;
              });
              if (!cancelled && bankRemote) {
                createdUrl = URL.createObjectURL(bankRemote.blob);
                setObjectUrl(createdUrl);
                if (bankRemote.mimeType === 'application/json') {
                  setJsonText(await bankRemote.blob.text());
                } else if (bankRemote.mimeType === 'application/pdf') {
                  setPdfBytes(new Uint8Array(await bankRemote.blob.arrayBuffer()));
                }
                setMimeType(bankRemote.mimeType);
                setFilename(bankRemote.filename);
                setLoading(false);
                return;
              }
            } else if (!(remoteErr instanceof CloudflareNotFoundError)) {
              if (!cancelled) {
                setLoadError(
                  remoteErr instanceof Error
                    ? remoteErr.message
                    : 'Nepavyko užkrauti dokumento iš serverio.'
                );
                setFilename(
                  originalName || buildArchiveFilename(record, kind, originalName)
                );
                setLoading(false);
              }
              return;
            }
          }
        }
      } catch (err) {
        if (!cancelled && err instanceof VaultLockedError) {
          setVaultLocked(true);
          setFilename(
            originalName || buildArchiveFilename(record, kind, originalName)
          );
          setLoading(false);
          return;
        }
        if (!cancelled) {
          setLoadError(
            err instanceof Error
              ? err.message
              : 'Nepavyko iššifruoti arba atidaryti dokumento.'
          );
          setFilename(
            originalName || buildArchiveFilename(record, kind, originalName)
          );
          setLoading(false);
          return;
        }
      }

      if (!cancelled) {
        if (kind === 'other' || kind === 'bank') {
          const bankSummaryText = JSON.stringify(
            {
              dokumentas: 'Luminor banko išrašo ir suderinimo įrašas',
              id: record.id,
              data: record.date,
              pavadinimas: record.title,
              numeris: record.number || '—',
              suma: formatEur(record.amount),
              apmoketa: record.paid ? 'Taip' : 'Ne',
              buhalterinėŽyma: record.other_name || 'Banko išrašas',
              atnaujinta: record.updated_at || record.date,
            },
            null,
            2
          );
          createdUrl = URL.createObjectURL(
            new Blob([bankSummaryText], {type: 'application/json'})
          );
          setObjectUrl(createdUrl);
          setJsonText(bankSummaryText);
          setMimeType('application/json');
          setFilename(originalName || `Luminor_${record.date}.json`);
          setIsFallbackTemplate(false);
          setLoading(false);
          return;
        }

        const renderedBlob = await renderRecordTemplatePreviewBlob(record, kind);
        if (cancelled) return;
        if (renderedBlob) {
          createdUrl = URL.createObjectURL(renderedBlob);
          setObjectUrl(createdUrl);
          setMimeType('image/png');
        } else if (kind === 'act') {
          setObjectUrl('/assets/aistudio/preview-act_6f2f9d6d_6f2f9d6d.jpg');
          setMimeType('image/jpeg');
        } else {
          setObjectUrl('/assets/aistudio/preview-invoice_092be9e9_092be9e9.jpg');
          setMimeType('image/jpeg');
        }
        setFilename(
          originalName || buildArchiveFilename(record, kind, originalName)
        );
        setIsFallbackTemplate(true);
        setLoading(false);
      }
    }

    load();
    return () => {
      cancelled = true;
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [record, kind, role, cloudflareMode, localFile, originalName, reloadTick]);

  const archiveFilename = buildArchiveFilename(
    record,
    kind,
    filename || originalName
  );

  const handleDownload = () => {
    if (!objectUrl) return;
    const a = document.createElement('a');
    a.href = objectUrl;
    a.download = archiveFilename;
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    a.remove();
  };

  const handleUnlockInPreview = async (e: React.FormEvent) => {
    e.preventDefault();
    if (vaultUnlocking) return;
    setVaultError('');
    setVaultUnlocking(true);
    try {
      await unlockVault(vaultPassphrase);
      setVaultPassphrase('');
      setVaultLocked(false);
      setReloadTick((t) => t + 1);
    } catch (err) {
      setVaultError(
        err instanceof Error
          ? err.message
          : 'Nepavyko atrakinti dokumentų seifo.'
      );
    } finally {
      setVaultUnlocking(false);
    }
  };

  const handleSaveMeta = async (e: React.FormEvent) => {
    e.preventDefault();
    if (kind !== 'file' && kind !== 'act') return;
    await onUpdateDocDetails(record.id, kind, docDate, docNumber);
    setSavedMeta(true);
    setTimeout(() => setSavedMeta(false), 2000);
  };

  return (
    <div
      className="fixed inset-0 z-[60] flex items-end justify-center bg-slate-950/60 backdrop-blur-xs sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="preview-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex max-h-[92dvh] w-full max-w-4xl flex-col overflow-hidden rounded-t-2xl bg-white shadow-xl dark:bg-slate-900 sm:rounded-2xl">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-slate-200 px-5 py-4 dark:border-slate-800">
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-xs font-medium text-teal-700 dark:text-teal-400">
              {kind === 'other' || kind === 'bank' ? (
                <Landmark className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <FileText className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span>
                {kind === 'act'
                  ? 'Darbų aktas'
                  : kind === 'other' || kind === 'bank'
                    ? 'Banko išrašas / kitas dokumentas'
                    : 'Sąskaita faktūra / dokumentas'}
              </span>
            </div>
            <h2
              id="preview-modal-title"
              className="mt-0.5 truncate text-base font-bold text-slate-900 dark:text-white"
            >
              {record.title}
            </h2>
            <p className="truncate font-mono text-xs text-slate-500 dark:text-slate-400">
              Archyvo failas: {archiveFilename}
            </p>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {objectUrl && !vaultLocked && (
              <button
                type="button"
                onClick={handleDownload}
                className="inline-flex min-h-[38px] items-center gap-1.5 whitespace-nowrap rounded-lg bg-teal-700 px-3 text-xs font-semibold text-white hover:bg-teal-800"
              >
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Atsisiųsti</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Uždaryti"
              className="inline-flex min-h-[38px] min-w-[38px] items-center justify-center rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300"
            >
              <X className="h-5 w-5" aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* Viewer Body */}
        <div className="flex-1 overflow-y-auto bg-slate-100 p-4 dark:bg-slate-950">
          {isFallbackTemplate && (
            <div className="mb-3 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs text-slate-600 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300">
              Rodoma pagal apskaitos įrašo duomenis sugeneruota dokumento
              peržiūra (originalus failas{' '}
              <span className="font-mono">{originalName || 'neįkeltas'}</span>{' '}
              dar nepridėtas).
            </div>
          )}

          {loading ? (
            <div className="flex h-64 items-center justify-center gap-2 text-sm text-slate-500">
              <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />
              <span>Kraunamas dokumentas…</span>
            </div>
          ) : vaultLocked ? (
            <div className="mx-auto my-8 max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-xs dark:border-slate-800 dark:bg-slate-900">
              <div className="flex items-center gap-2.5 text-sm font-bold text-slate-900 dark:text-white">
                <Lock className="h-4 w-4 text-teal-700 dark:text-teal-400" aria-hidden="true" />
                <span>Dokumentas užšifruotas seife</span>
              </div>
              <p className="mt-2 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                Įveskite dokumentų seifo slaptafrazę (arba atkūrimo raktą), kad
                šis dokumentas būtų iššifruotas naršyklėje ir paruoštas
                peržiūrai bei atsisiuntimui.
              </p>
              <form onSubmit={handleUnlockInPreview} className="mt-4 space-y-3">
                <div className="relative">
                  <KeyRound
                    className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
                    aria-hidden="true"
                  />
                  <input
                    type="password"
                    value={vaultPassphrase}
                    onChange={(e) => setVaultPassphrase(e.target.value)}
                    placeholder="Seifo slaptafrazė arba atkūrimo raktas…"
                    autoFocus
                    className="min-h-[40px] w-full rounded-lg border border-slate-200 bg-white pl-9 pr-3 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                  />
                </div>
                {vaultError && (
                  <p role="alert" className="text-xs font-medium text-red-700 dark:text-red-400">
                    {vaultError}
                  </p>
                )}
                <button
                  type="submit"
                  disabled={vaultUnlocking}
                  className="inline-flex min-h-[40px] w-full items-center justify-center gap-1.5 rounded-lg bg-teal-700 px-4 text-xs font-semibold text-white hover:bg-teal-800 disabled:opacity-60"
                >
                  <Unlock className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{vaultUnlocking ? 'Tikrinama…' : 'Atrakinti ir atidaryti'}</span>
                </button>
              </form>
            </div>
          ) : loadError ? (
            <div className="mx-auto my-8 max-w-md rounded-xl border border-red-200 bg-white p-6 text-center shadow-xs dark:border-red-900/50 dark:bg-slate-900">
              <p className="text-sm font-semibold text-red-700 dark:text-red-400">
                Nepavyko atidaryti dokumento
              </p>
              <p className="mt-1.5 text-xs text-slate-600 dark:text-slate-300">
                {loadError}
              </p>
              <button
                type="button"
                onClick={() => setReloadTick((t) => t + 1)}
                className="mt-4 inline-flex min-h-[38px] items-center justify-center rounded-lg bg-teal-700 px-4 text-xs font-semibold text-white hover:bg-teal-800"
              >
                Bandyti dar kartą
              </button>
            </div>
          ) : mimeType === 'application/pdf' && pdfBytes ? (
            <Suspense
              fallback={
                <div className="flex h-64 items-center justify-center gap-2 text-sm text-slate-500">
                  <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />
                  <span>Kraunama PDF peržiūra…</span>
                </div>
              }
            >
              <PdfCanvasViewer
                pdfBytes={pdfBytes}
                fallbackUrl={objectUrl}
                title={archiveFilename}
              />
            </Suspense>
          ) : mimeType === 'application/pdf' && objectUrl ? (
            <iframe
              src={objectUrl}
              title={archiveFilename}
              className="h-[58dvh] w-full rounded-lg border border-slate-200 bg-white dark:border-slate-800"
            />
          ) : mimeType === 'application/json' && objectUrl ? (
            <div className="h-[58dvh] w-full overflow-y-auto rounded-lg border border-slate-200 bg-white p-5 font-mono text-xs text-slate-900 shadow-xs dark:border-slate-800 dark:bg-slate-900 dark:text-slate-100">
              <div className="mb-3 flex items-center gap-2 font-semibold text-teal-700 dark:text-teal-400">
                <Landmark className="h-4 w-4" aria-hidden="true" />
                <span>Luminor banko išrašo ir suderinimo duomenys</span>
              </div>
              <pre className="whitespace-pre-wrap">
                {jsonText ||
                  JSON.stringify(
                    {
                      id: record.id,
                      data: record.date,
                      operacija: record.title,
                      suma: formatEur(record.amount),
                      tipas: record.type,
                      apmoketa: record.paid,
                      buhalterinėŽyma: record.other_name || 'Banko išrašas',
                    },
                    null,
                    2
                  )}
              </pre>
            </div>
          ) : mimeType.startsWith('image/') && objectUrl ? (
            <img
              src={objectUrl}
              alt={archiveFilename}
              className="mx-auto max-h-[60dvh] rounded-lg border border-slate-200 bg-white object-contain shadow-xs dark:border-slate-800"
            />
          ) : objectUrl ? (
            <div className="mx-auto my-8 max-w-md rounded-xl border border-slate-200 bg-white p-6 text-center shadow-xs dark:border-slate-800 dark:bg-slate-900">
              <FileText
                className="mx-auto h-8 w-8 text-teal-700 dark:text-teal-400"
                aria-hidden="true"
              />
              <p className="mt-3 text-sm font-semibold text-slate-900 dark:text-white">
                {archiveFilename}
              </p>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                Šio formato failą galite atsisiųsti peržiūrai savo įrenginyje.
              </p>
              <button
                type="button"
                onClick={handleDownload}
                className="mt-4 inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-teal-700 px-4 text-xs font-semibold text-white hover:bg-teal-800"
              >
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Atsisiųsti failą</span>
              </button>
            </div>
          ) : null}
        </div>

        {/* Archive Metadata Editor (Admin + File/Act) */}
        {role === 'admin' && (kind === 'file' || kind === 'act') && (
          <form
            onSubmit={handleSaveMeta}
            className="flex flex-wrap items-end gap-3 border-t border-slate-200 bg-white px-5 py-3.5 text-xs dark:border-slate-800 dark:bg-slate-900"
          >
            <label className="block font-semibold text-slate-700 dark:text-slate-300">
              Dokumento data
              <input
                type="date"
                value={docDate}
                onChange={(e) => setDocDate(e.target.value)}
                className="mt-1 block min-h-[36px] rounded-lg border border-slate-200 bg-white px-2.5 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              />
            </label>

            <label className="block min-w-[180px] flex-1 font-semibold text-slate-700 dark:text-slate-300">
              Dokumento numeris archyvui
              <input
                type="text"
                value={docNumber}
                onChange={(e) => setDocNumber(e.target.value)}
                className="mt-1 block min-h-[36px] w-full rounded-lg border border-slate-200 bg-white px-2.5 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              />
            </label>

            <button
              type="submit"
              className="inline-flex min-h-[36px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-200 bg-slate-50 px-3.5 font-semibold text-slate-800 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            >
              {savedMeta ? (
                <>
                  <Check className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
                  <span>Išsaugota</span>
                </>
              ) : (
                <>
                  <Save className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Atnaujinti archyvo žymą</span>
                </>
              )}
            </button>
          </form>
        )}
      </div>
    </div>
  );
};
