import {
  CheckCircle2,
  Cloud,
  Download,
  FileArchive,
  Fingerprint,
  KeyRound,
  Lock,
  LogOut,
  Monitor,
  Moon,
  Printer,
  RotateCcw,
  ShieldCheck,
  Sun,
  Trash2,
  Unlock,
  Upload,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import React, {useEffect, useState} from 'react';
import {COMPANY_INFO} from '../data/seedData';
import type {
  AccountingRecord,
  EmployeeProfile,
  ThemeMode,
  UserRole,
} from '../types/accounting';
import {
  type BackupImportResult,
  downloadCloudflarePagesZip,
  exportNordbuildZipBackup,
  importNordbuildBackup,
} from '../utils/backupImport';
import {exportJournalCsv, exportJournalJson} from '../utils/formatters';
import {
  getVaultStateSnapshot,
  lockVault,
  restoreVaultSession,
  subscribeVaultState,
  unlockVault,
  VaultLockedError,
} from '../utils/vaultCrypto';
import {AuditLogPanel} from './AuditLogPanel';
import {resetMobileViewportZoom} from '../utils/mobileViewport';
import {
  listUserPasskeys,
  type PasskeySummary,
  registerUserPasskey,
  revokeUserPasskey,
  setPasskeyPasswordVisibility,
} from '../utils/passkeyAuth';

interface CabinetSectionProps {
  records: AccountingRecord[];
  role: UserRole;
  userEmail: string;
  cloudflareMode: boolean;
  employees: EmployeeProfile[];
  currentEmployee?: EmployeeProfile;
  themeMode: ThemeMode;
  onThemeModeChange: (mode: ThemeMode) => void;
  onSwitchUser: (email: string, role: UserRole) => void;
  onToggleEmployeeIssue: (email: string) => Promise<void> | void;
  onRestoreBackup: (
    imported: AccountingRecord[],
    mode: 'replace' | 'merge'
  ) => void;
  onResetDemoData: () => void;
  onPrintReport: () => void;
  onLogout: () => void;
  loggingOut?: boolean;
}

export const CabinetSection: React.FC<CabinetSectionProps> = ({
  records,
  role,
  userEmail,
  cloudflareMode,
  employees,
  currentEmployee,
  themeMode,
  onThemeModeChange,
  onSwitchUser,
  onToggleEmployeeIssue,
  onRestoreBackup,
  onResetDemoData,
  onPrintReport,
  onLogout,
  loggingOut = false,
}) => {
  const [importMode, setImportMode] = useState<'replace' | 'merge'>('merge');
  const [importStatus, setImportStatus] = useState('');
  const [importError, setImportError] = useState('');
  const [importing, setImporting] = useState(false);
  const [zipExporting, setZipExporting] = useState(false);
  const [zipProgress, setZipProgress] = useState<{done: number; total: number} | null>(null);
  const [cfZipExporting, setCfZipExporting] = useState(false);
  const [togglingEmail, setTogglingEmail] = useState<string | null>(null);
  const [permError, setPermError] = useState('');

  // Client-side Web Crypto RSA-OAEP + AES-256-GCM Vault state
  const [vaultPassphrase, setVaultPassphrase] = useState('');
  const [vaultState, setVaultState] = useState(() => getVaultStateSnapshot());
  const [vaultUnlocking, setVaultUnlocking] = useState(false);
  const [vaultError, setVaultError] = useState('');

  // Modal prompt when exporting all documents while vault is locked
  const [zipPromptOpen, setZipPromptOpen] = useState(false);
  const [zipPromptPass, setZipPromptPass] = useState('');
  const [zipPromptError, setZipPromptError] = useState('');

  // User Face ID / Passkey management state (admin & employee)
  const [passkeys, setPasskeys] = useState<PasskeySummary[]>([]);
  const [passkeyPasswordHidden, setPasskeyPasswordHidden] = useState(false);
  const [passkeyAccountPassword, setPasskeyAccountPassword] = useState('');
  const [passkeyBusy, setPasskeyBusy] = useState(false);
  const [passkeyStatusMsg, setPasskeyStatusMsg] = useState('');
  const [passkeyErrorMsg, setPasskeyErrorMsg] = useState('');

  useEffect(() => {
    const unsub = subscribeVaultState(() => {
      setVaultState(getVaultStateSnapshot());
    });
    if (role === 'admin' && cloudflareMode) {
      restoreVaultSession().catch(() => {
        // ignore restore failures
      });
    }
    return unsub;
  }, [role, cloudflareMode]);

  useEffect(() => {
    resetMobileViewportZoom({scrollToTop: false});
  }, [zipPromptOpen]);

  useEffect(() => {
    let cancelled = false;
    listUserPasskeys(cloudflareMode, userEmail)
      .then((res) => {
        if (cancelled) return;
        setPasskeys(res.keys);
        setPasskeyPasswordHidden(res.passwordHidden);
      })
      .catch(() => {
        // ignore load failure
      });
    return () => {
      cancelled = true;
    };
  }, [userEmail, role, cloudflareMode]);

  const reloadPasskeys = async () => {
    const res = await listUserPasskeys(cloudflareMode, userEmail);
    setPasskeys(res.keys);
    setPasskeyPasswordHidden(res.passwordHidden);
  };

  const handleRegisterPasskey = async (e: React.FormEvent) => {
    e.preventDefault();
    if (passkeyBusy) return;
    setPasskeyErrorMsg('');
    setPasskeyStatusMsg('');
    if (cloudflareMode && passkeyAccountPassword.length < 12) {
      setPasskeyErrorMsg('Įveskite savo paskyros slaptažodį.');
      return;
    }
    setPasskeyBusy(true);
    try {
      await registerUserPasskey(
        cloudflareMode,
        userEmail,
        passkeyAccountPassword
      );
      setPasskeyAccountPassword('');
      await reloadPasskeys();
      setPasskeyStatusMsg(
        `Face ID / Passkey raktas sėkmingai sukurtas paskyrai ${userEmail}.`
      );
    } catch (err) {
      setPasskeyErrorMsg(
        err instanceof Error
          ? err.message
          : 'Nepavyko sukurti Face ID / Passkey rakto.'
      );
    } finally {
      setPasskeyBusy(false);
    }
  };

  const handleRevokePasskey = async (id: string) => {
    if (passkeyBusy) return;
    setPasskeyErrorMsg('');
    setPasskeyStatusMsg('');
    if (cloudflareMode && passkeyAccountPassword.length < 12) {
      setPasskeyErrorMsg(
        'Norėdami pašalinti raktą, aukščiau įveskite savo paskyros slaptažodį.'
      );
      return;
    }
    setPasskeyBusy(true);
    try {
      await revokeUserPasskey(
        cloudflareMode,
        userEmail,
        id,
        passkeyAccountPassword
      );
      setPasskeyAccountPassword('');
      await reloadPasskeys();
      setPasskeyStatusMsg('Face ID / Passkey raktas pašalintas.');
    } catch (err) {
      setPasskeyErrorMsg(
        err instanceof Error
          ? err.message
          : 'Nepavyko pašalinti Face ID / Passkey rakto.'
      );
    } finally {
      setPasskeyBusy(false);
    }
  };

  const handleTogglePasswordVisibility = async () => {
    if (passkeyBusy || role !== 'admin') return;
    setPasskeyErrorMsg('');
    setPasskeyStatusMsg('');
    setPasskeyBusy(true);
    try {
      const next = await setPasskeyPasswordVisibility(
        !passkeyPasswordHidden,
        cloudflareMode
      );
      setPasskeyPasswordHidden(next);
      setPasskeyStatusMsg(
        next
          ? 'Slaptažodžio laukas prisijungimo lange paslėptas.'
          : 'Slaptažodžio laukas prisijungimo lange vėl rodomas.'
      );
    } catch (err) {
      setPasskeyErrorMsg(
        err instanceof Error ? err.message : 'Nepavyko pakeisti nustatymo.'
      );
    } finally {
      setPasskeyBusy(false);
    }
  };

  const vaultUnlocked = vaultState.unlocked;
  const vaultFingerprint = vaultState.fingerprint;

  const normalizedUserEmail = userEmail.trim().toLowerCase();
  const ownEmployee =
    currentEmployee ||
    employees.find(
      (e) => e.email.trim().toLowerCase() === normalizedUserEmail
    );
  const ownCanIssue = ownEmployee ? ownEmployee.canIssue : true;

  const applyImportResult = (result: BackupImportResult) => {
    if (result.kind === 'cloudflare-pages') {
      setImportStatus(
        `Atpažintas Cloudflare Pages paketas (${result.sourceLabel}): ${result.filesCount} failų (${(result.totalBytes / 1024).toFixed(1)} KB).`
      );
      return;
    }

    onRestoreBackup(result.records, importMode);
    setImportStatus(
      `Sėkmingai įkelta iš ${result.sourceLabel}${
        result.detectedManifestName ? ` (${result.detectedManifestName})` : ''
      }: ${result.records.length} apskaitos įrašų${
        result.attachmentsCount > 0
          ? `, ${result.attachmentsCount} dokumentų priedų (IndexedDB)`
          : ''
      }.`
    );
  };

  const handleBackupFile = async (file: File) => {
    if (importing) return;
    setImportError('');
    setImportStatus('');
    setImporting(true);
    try {
      const result = await importNordbuildBackup(file);
      applyImportResult(result);
    } catch (err) {
      setImportError(
        err instanceof Error
          ? err.message
          : 'Nepavyko atkurti atsarginės kopijos.'
      );
    } finally {
      setImporting(false);
    }
  };

  const runZipExport = async () => {
    if (zipExporting) return;
    setImportError('');
    setImportStatus('');
    setZipExporting(true);
    setZipProgress({done: 0, total: 0});
    try {
      const res = await exportNordbuildZipBackup(records, cloudflareMode, {
        onProgress: (done, total) => setZipProgress({done, total}),
      });
      const decryptedLabel =
        res.decryptedCount > 0
          ? ` (${res.attachmentsCount} peržiūrimi dokumentai, iš jų ${res.decryptedCount} iššifruoti`
          : ` (${res.attachmentsCount} dokumentai`;
      setImportStatus(
        `Sugeneruotas pilnas archyvas ${res.filename}: ${res.filesCount} failai${decryptedLabel}, ${(res.totalBytes / 1024).toFixed(1)} KB).`
      );
    } catch (err) {
      if (err instanceof VaultLockedError) {
        setZipPromptError('');
        setZipPromptOpen(true);
        return;
      }
      setImportError(
        err instanceof Error
          ? err.message
          : 'Nepavyko sugeneruoti .zip archyvo.'
      );
    } finally {
      setZipExporting(false);
      setZipProgress(null);
    }
  };

  const handleExportFullZip = async () => {
    await runZipExport();
  };

  const handleUnlockAndExportZip = async (e: React.FormEvent) => {
    e.preventDefault();
    if (vaultUnlocking || zipExporting) return;
    setZipPromptError('');
    setVaultUnlocking(true);
    try {
      await unlockVault(zipPromptPass);
      setZipPromptPass('');
      setZipPromptOpen(false);
    } catch (err) {
      setZipPromptError(
        err instanceof Error
          ? err.message
          : 'Neteisinga seifo slaptafrazė arba atkūrimo raktas.'
      );
      setVaultUnlocking(false);
      return;
    }
    setVaultUnlocking(false);
    await runZipExport();
  };

  const handleDownloadCloudflarePagesZip = async () => {
    if (cfZipExporting) return;
    setImportError('');
    setImportStatus('');
    setCfZipExporting(true);
    try {
      const res = await downloadCloudflarePagesZip();
      setImportStatus(
        `Parsisiųstas pilnas Cloudflare Pages paketas ${res.filename}: ${res.filesCount} failai (${(res.totalBytes / 1024).toFixed(1)} KB).`
      );
    } catch (err) {
      setImportError(
        err instanceof Error
          ? err.message
          : 'Nepavyko sugeneruoti Cloudflare Pages .zip paketo.'
      );
    } finally {
      setCfZipExporting(false);
    }
  };

  const handleUnlockVault = async (e: React.FormEvent) => {
    e.preventDefault();
    if (vaultUnlocking) return;
    setVaultError('');
    setVaultUnlocking(true);
    try {
      await unlockVault(vaultPassphrase);
      setVaultPassphrase('');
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

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold tracking-tight text-slate-900 dark:text-white">
            {role === 'admin'
              ? 'Šefo kabinetas ir administravimas'
              : 'Darbo kabinetas ir nustatymai'}
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {COMPANY_INFO.name}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onPrintReport}
            className="inline-flex min-h-[38px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
          >
            <Printer className="h-3.5 w-3.5" aria-hidden="true" />
            <span>PDF Ataskaita</span>
          </button>
          <button
            type="button"
            onClick={() => exportJournalCsv(records)}
            className="inline-flex min-h-[38px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            <span>CSV eksportas</span>
          </button>
          {role === 'admin' && (
            <>
              <button
                type="button"
                onClick={() => exportJournalJson(records)}
                className="inline-flex min-h-[38px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              >
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
                <span>JSON</span>
              </button>
              <button
                type="button"
                disabled={zipExporting}
                onClick={handleExportFullZip}
                className="inline-flex min-h-[38px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-3.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700/70"
              >
                <FileArchive className="h-3.5 w-3.5" aria-hidden="true" />
                <span>
                  {zipExporting
                    ? zipProgress && zipProgress.total > 0
                      ? `Iššifruojama ${zipProgress.done}/${zipProgress.total}…`
                      : 'Ruošiama…'
                    : 'Dokumentų kopija (.zip)'}
                </span>
              </button>
              <button
                type="button"
                disabled={cfZipExporting}
                onClick={handleDownloadCloudflarePagesZip}
                className="inline-flex min-h-[38px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg bg-[#0A192B] px-3.5 text-xs font-semibold text-white hover:bg-[#132C4A] disabled:opacity-60 dark:bg-teal-700 dark:hover:bg-teal-800"
              >
                <Cloud className="h-3.5 w-3.5" aria-hidden="true" />
                <span>
                  {cfZipExporting ? 'Ruošiama…' : 'Cloudflare Pages (.zip)'}
                </span>
              </button>
            </>
          )}
        </div>
      </div>

      {/* Session & Role Control */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <section
          className={`rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900 ${
            role === 'admin' ? 'lg:col-span-6' : 'lg:col-span-12'
          }`}
        >
          <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-3 dark:border-slate-800">
            <div className="flex items-center gap-2">
              <UserCheck className="h-4 w-4 text-teal-700 dark:text-teal-400" aria-hidden="true" />
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                Aktyvi paskyra ir prieigos režimas
              </h3>
            </div>
            <span className="font-mono text-xs text-slate-500 dark:text-slate-400">
              {role === 'admin'
                ? cloudflareMode
                  ? 'Cloudflare D1/R2'
                  : 'Vietinė saugykla'
                : 'Darbuotojo paskyra'}
            </span>
          </div>

          <div className="mt-4 space-y-3 text-xs">
            <div className="flex items-center justify-between rounded-lg border border-slate-200 bg-slate-50/70 px-3.5 py-2.5 dark:border-slate-800 dark:bg-slate-800/40">
              <div>
                <div className="font-semibold text-slate-900 dark:text-white">
                  {userEmail}
                </div>
                <div className="text-slate-500 dark:text-slate-400">
                  {role === 'admin'
                    ? 'Administratorius · Pilnos redagavimo ir failų teisės'
                    : 'Darbuotojo paskyra · Dokumentų išrašymas pagal leidimą'}
                </div>
              </div>
              <span className="font-mono font-semibold text-teal-700 dark:text-teal-400">
                {role === 'admin' ? 'ADMIN' : 'VIEWER'}
              </span>
            </div>

            {!cloudflareMode && role === 'admin' && (
              <div className="space-y-2 pt-1">
                <div className="font-medium text-slate-600 dark:text-slate-400">
                  Greitas paskyros perjungimas (peržiūrai ir testavimui):
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => onSwitchUser(COMPANY_INFO.adminEmail, 'admin')}
                    className="min-h-[36px] whitespace-nowrap rounded-lg border border-[#0A192B] bg-[#0A192B] px-3 text-xs font-semibold text-white transition-colors dark:border-teal-600 dark:bg-teal-700"
                  >
                    Ilgas · Admin
                  </button>
                  {employees.map((emp) => (
                    <button
                      key={emp.email}
                      type="button"
                      onClick={() => onSwitchUser(emp.email, 'viewer')}
                      className="min-h-[36px] whitespace-nowrap rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                    >
                      {emp.nickname}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {!cloudflareMode && role !== 'admin' && (
              <div className="pt-1">
                <button
                  type="button"
                  onClick={() => onSwitchUser(COMPANY_INFO.adminEmail, 'admin')}
                  className="min-h-[36px] whitespace-nowrap rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                >
                  Grįžti į administratoriaus paskyrą
                </button>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3 dark:border-slate-800">
              {!cloudflareMode && role === 'admin' && (
                <button
                  type="button"
                  onClick={onResetDemoData}
                  className="inline-flex min-h-[36px] items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-red-700 dark:text-slate-400 dark:hover:text-red-400"
                >
                  <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Atstatyti pradinius 2026 m. pavyzdinius duomenis</span>
                </button>
              )}
              <button
                type="button"
                disabled={loggingOut}
                onClick={onLogout}
                className="ml-auto inline-flex min-h-[36px] items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 transition-colors hover:border-red-200 hover:bg-red-50 hover:text-red-700 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:border-red-900/60 dark:hover:bg-red-950/30 dark:hover:text-red-300"
              >
                <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                <span>
                  {loggingOut ? 'Atsijungiama…' : 'Atsijungti nuo paskyros'}
                </span>
              </button>
            </div>
          </div>
        </section>

        {/* Web Crypto RSA-OAEP + AES-256-GCM Encrypted Vault (Admin Only) */}
        {role === 'admin' && (
          <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900 lg:col-span-6">
            <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-3 dark:border-slate-800">
              <div className="flex items-center gap-2">
                <ShieldCheck className="h-4 w-4 text-teal-700 dark:text-teal-400" aria-hidden="true" />
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  Šifruotas dokumentų seifas
                </h3>
              </div>
              <span className="inline-flex items-center gap-1 text-xs font-medium text-slate-500 dark:text-slate-400">
                {vaultUnlocked ? (
                  <>
                    <Unlock className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                    <span className="text-emerald-700 dark:text-emerald-400">Atrakintas</span>
                  </>
                ) : (
                  <>
                    <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Užrakintas</span>
                  </>
                )}
              </span>
            </div>

            {vaultUnlocked ? (
              <div className="mt-4 space-y-3 text-xs">
                <div className="rounded-lg border border-emerald-200 bg-emerald-50/70 p-3.5 text-emerald-900 dark:border-emerald-900/50 dark:bg-emerald-950/30 dark:text-emerald-200">
                  <div className="font-semibold">
                    Seifo raktas paruoštas naršyklėje (15 min. sesija) — visi
                    atsisiunčiami dokumentai ir .zip kopijos bus iššifruoti.
                  </div>
                  {vaultFingerprint && (
                    <div className="mt-1 font-mono text-[11px] opacity-80">
                      Rakto kontrolinis kodas: {vaultFingerprint}
                    </div>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => lockVault()}
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-slate-200 px-3.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200"
                >
                  <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Užrakinti seifą</span>
                </button>
              </div>
            ) : (
              <form onSubmit={handleUnlockVault} className="mt-4 space-y-3">
                <p className="text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                  Atrakinkite seifą slaptafraze (arba atkūrimo raktu), kad
                  galėtumėte peržiūrėti dokumentus ir atsisiųsti iššifruotą
                  visų dokumentų <span className="font-mono">.zip</span> kopiją.
                </p>
                <div className="flex flex-wrap gap-2">
                  <div className="relative min-w-[200px] flex-1">
                    <KeyRound
                      className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
                      aria-hidden="true"
                    />
                    <input
                      type="password"
                      value={vaultPassphrase}
                      onChange={(e) => setVaultPassphrase(e.target.value)}
                      placeholder="Seifo slaptafrazė arba atkūrimo raktas…"
                      className="min-h-[40px] w-full rounded-lg border border-slate-200 bg-white pl-9 pr-3 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={vaultUnlocking}
                    className="inline-flex min-h-[40px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg bg-teal-700 px-4 text-xs font-semibold text-white hover:bg-teal-800 disabled:opacity-60"
                  >
                    <Unlock className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{vaultUnlocking ? 'Tikrinama…' : 'Atrakinti seifą'}</span>
                  </button>
                </div>
                {vaultError && (
                  <p role="alert" className="text-xs font-medium text-red-700 dark:text-red-400">
                    {vaultError}
                  </p>
                )}
              </form>
            )}
          </section>
        )}
      </div>

      {/* Face ID / Passkey Section (Admin & Employees with strict role preservation) */}
      <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3 dark:border-slate-800">
          <div className="flex items-center gap-2">
            <Fingerprint className="h-4 w-4 text-teal-700 dark:text-teal-400" aria-hidden="true" />
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              Face ID / Passkey prisijungimas ({userEmail})
            </h3>
          </div>
          <span className="font-mono text-xs text-slate-500 dark:text-slate-400">
            {passkeys.length} / 5 raktai
          </span>
        </div>

        <p className="mt-3 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
          {role === 'admin' ? (
            <>
              Face ID / Passkey raktas susiejamas tik su administratoriaus paskyra{' '}
              <span className="font-mono font-semibold text-slate-700 dark:text-slate-200">
                {userEmail}
              </span>{' '}
              ir šiuo svetainės adresu. Prisijungimas galimas tik įrenginyje su
              išsaugotu raktu ir privalomu Face ID / biometriniu patvirtinimu.
            </>
          ) : (
            <>
              Susikurkite asmeninį Face ID / Passkey raktą darbuotojo paskyrai{' '}
              <span className="font-mono font-semibold text-slate-700 dark:text-slate-200">
                {userEmail}
              </span>
              . Prisijungus su šiuo raktu išlieka tik darbuotojo peržiūros teisės
              (ir dokumentų išrašymas pagal šefo leidimą).
            </>
          )}
        </p>

        <form onSubmit={handleRegisterPasskey} className="mt-4 flex flex-wrap items-center gap-2">
          {cloudflareMode && (
            <input
              type="password"
              value={passkeyAccountPassword}
              onChange={(e) => setPasskeyAccountPassword(e.target.value)}
              placeholder={
                role === 'admin'
                  ? 'Administratoriaus slaptažodis patvirtinimui…'
                  : 'Jūsų paskyros slaptažodis patvirtinimui…'
              }
              className="min-h-[40px] min-w-[230px] flex-1 rounded-lg border border-slate-200 bg-white px-3 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            />
          )}
          <button
            type="submit"
            disabled={passkeyBusy || passkeys.length >= 5}
            className="inline-flex min-h-[40px] items-center gap-1.5 whitespace-nowrap rounded-lg bg-teal-700 px-4 text-xs font-semibold text-white hover:bg-teal-800 disabled:opacity-60"
          >
            <Fingerprint className="h-3.5 w-3.5" aria-hidden="true" />
            <span>
              {passkeyBusy ? 'Vykdoma…' : 'Sukurti Face ID / Passkey raktą'}
            </span>
          </button>
          {role === 'admin' && passkeys.length > 0 && (
            <button
              type="button"
              disabled={passkeyBusy}
              onClick={handleTogglePasswordVisibility}
              className="inline-flex min-h-[40px] items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-200 px-3.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              <span>
                {passkeyPasswordHidden
                  ? 'Rodyti slaptažodžio lauką'
                  : 'Slėpti slaptažodžio lauką'}
              </span>
            </button>
          )}
        </form>

        {passkeys.length > 0 && (
          <div className="mt-4 divide-y divide-slate-100 rounded-lg border border-slate-200 dark:divide-slate-800 dark:border-slate-800">
            {passkeys.map((pk, index) => (
              <div
                key={pk.id}
                className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 text-xs"
              >
                <div>
                  <div className="font-semibold text-slate-800 dark:text-slate-200">
                    Face ID / Passkey #{index + 1}
                  </div>
                  <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                    Sukurtas:{' '}
                    {new Date(pk.createdAt).toLocaleDateString('lt-LT')}
                    {pk.lastUsedAt > 0 &&
                      ` · Paskutinis prisijungimas: ${new Date(
                        pk.lastUsedAt
                      ).toLocaleDateString('lt-LT')}`}
                  </div>
                </div>
                <button
                  type="button"
                  disabled={passkeyBusy}
                  onClick={() => handleRevokePasskey(pk.id)}
                  className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-slate-200 px-2.5 text-xs font-medium text-red-700 hover:bg-red-50 disabled:opacity-60 dark:border-slate-700 dark:text-red-400 dark:hover:bg-red-950/30"
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Pašalinti</span>
                </button>
              </div>
            ))}
          </div>
        )}

        {passkeyStatusMsg && (
          <div
            role="status"
            className="mt-3 flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs font-medium text-emerald-800 dark:border-emerald-900/50 dark:bg-emerald-950/40 dark:text-emerald-300"
          >
            <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{passkeyStatusMsg}</span>
          </div>
        )}

        {passkeyErrorMsg && (
          <p
            role="alert"
            className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-700 dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-300"
          >
            {passkeyErrorMsg}
          </p>
        )}
      </section>

      {/* Admin-only Backup Restore & Archive Section (No Drag & Drop) */}
      {role === 'admin' && (
        <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3 dark:border-slate-800">
            <div className="flex items-center gap-2">
              <FileArchive className="h-4 w-4 text-teal-700 dark:text-teal-400" aria-hidden="true" />
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                Atsarginių kopijų valdymas ir atkūrimas
              </h3>
            </div>
            <div className="inline-flex rounded-lg bg-slate-100 p-1 text-xs dark:bg-slate-800">
              <button
                type="button"
                onClick={() => setImportMode('merge')}
                className={`min-h-[30px] whitespace-nowrap rounded-md px-2.5 font-medium transition-colors ${
                  importMode === 'merge'
                    ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-700 dark:text-white'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                Sujungti su esamais
              </button>
              <button
                type="button"
                onClick={() => setImportMode('replace')}
                className={`min-h-[30px] whitespace-nowrap rounded-md px-2.5 font-medium transition-colors ${
                  importMode === 'replace'
                    ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-700 dark:text-white'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                Pakeisti visą žurnalą
              </button>
            </div>
          </div>

          <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
            <p className="max-w-xl text-xs leading-relaxed text-slate-500 dark:text-slate-400">
              Parsisiųskite visų dokumentų (PDF, JPG, PNG) ir apskaitos įrašų{' '}
              <span className="font-mono">.zip</span> kopiją arba atkurkite
              duomenis iš turimo <span className="font-mono">.zip</span> /{' '}
              <span className="font-mono">.json</span> archyvo.
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={zipExporting}
                onClick={handleExportFullZip}
                className="inline-flex min-h-[38px] items-center gap-2 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-3.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700/70"
              >
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
                <span>
                  {zipExporting
                    ? zipProgress && zipProgress.total > 0
                      ? `Iššifruojama ${zipProgress.done}/${zipProgress.total}…`
                      : 'Ruošiama kopija…'
                    : 'Atsisiųsti visų dokumentų kopiją (.zip)'}
                </span>
              </button>
              <label className="inline-flex min-h-[38px] cursor-pointer items-center gap-2 whitespace-nowrap rounded-lg bg-teal-700 px-4 text-xs font-semibold text-white hover:bg-teal-800">
                <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                <span>
                  {importing ? 'Apdorojama…' : 'Įkelti .zip / .json kopiją'}
                </span>
                <input
                  type="file"
                  accept=".zip,.json,application/zip,application/json"
                  disabled={importing}
                  className="sr-only"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) handleBackupFile(file);
                    e.target.value = '';
                  }}
                />
              </label>
            </div>
          </div>

          {importStatus && (
            <div
              role="status"
              className="mt-3 flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs font-medium text-emerald-800 dark:border-emerald-900/50 dark:bg-emerald-950/40 dark:text-emerald-300"
            >
              <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{importStatus}</span>
            </div>
          )}

          {importError && (
            <p
              role="alert"
              className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-700 dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-300"
            >
              {importError}
            </p>
          )}
        </section>
      )}

      {/* Employee Document Issuance Permissions (Admin sees all; employee sees only own status) */}
      <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-3 dark:border-slate-800">
          <div className="flex items-center gap-2">
            <Users className="h-4 w-4 text-teal-700 dark:text-teal-400" aria-hidden="true" />
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              {role === 'admin'
                ? 'Darbuotojų teisės išrašyti dokumentus'
                : 'Mano teisė išrašyti dokumentus'}
            </h3>
          </div>
          {role === 'admin' && (
            <span className="text-xs text-slate-500 dark:text-slate-400">
              {employees.filter((e) => e.canIssue).length} / {employees.length} aktyvūs
            </span>
          )}
        </div>

        {role === 'admin' ? (
          <div className="mt-3 divide-y divide-slate-100 dark:divide-slate-800">
            {employees.map((emp) => (
              <div
                key={emp.email}
                className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-1 last:pb-0"
              >
                <div>
                  <div className="text-sm font-semibold text-slate-900 dark:text-white">
                    {emp.nickname}
                  </div>
                  <div className="font-mono text-xs text-slate-500 dark:text-slate-400">
                    {emp.email}
                  </div>
                </div>

                <div className="flex items-center gap-3">
                  <span
                    className={`text-xs font-medium ${
                      emp.canIssue
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : 'text-amber-700 dark:text-amber-400'
                    }`}
                  >
                    {emp.canIssue ? 'Leidžiama išrašyti' : 'Laikinai pristabdyta'}
                  </span>

                  <button
                    type="button"
                    disabled={togglingEmail === emp.email}
                    onClick={async () => {
                      if (togglingEmail) return;
                      setPermError('');
                      setTogglingEmail(emp.email);
                      try {
                        await onToggleEmployeeIssue(emp.email);
                      } catch (err) {
                        setPermError(
                          err instanceof Error
                            ? err.message
                            : 'Nepavyko pakeisti darbuotojo leidimo.'
                        );
                      } finally {
                        setTogglingEmail(null);
                      }
                    }}
                    className={`min-h-[36px] whitespace-nowrap rounded-lg border px-3 text-xs font-semibold transition-colors disabled:opacity-60 ${
                      emp.canIssue
                        ? 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200'
                        : 'border-teal-700 bg-teal-700 text-white hover:bg-teal-800'
                    }`}
                  >
                    {togglingEmail === emp.email
                      ? 'Saugoma…'
                      : emp.canIssue
                        ? 'Pristabdyti'
                        : 'Leisti išrašyti'}
                  </button>
                </div>
              </div>
            ))}
            {permError && (
              <p
                role="alert"
                className="mt-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700 dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-300"
              >
                {permError}
              </p>
            )}
          </div>
        ) : (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-3 py-1">
            <div>
              <div className="text-sm font-semibold text-slate-900 dark:text-white">
                {ownEmployee?.nickname || userEmail}
              </div>
              <div className="font-mono text-xs text-slate-500 dark:text-slate-400">
                {userEmail}
              </div>
            </div>
            <span
              className={`text-xs font-medium ${
                ownCanIssue
                  ? 'text-emerald-700 dark:text-emerald-400'
                  : 'text-amber-700 dark:text-amber-400'
              }`}
            >
              {ownCanIssue ? 'Leidžiama išrašyti' : 'Laikinai pristabdyta'}
            </span>
          </div>
        )}
      </section>

      {/* Appearance & Desktop Workspace Shortcuts */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900 lg:col-span-6">
          <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-3 dark:border-slate-800">
            <div className="flex items-center gap-2">
              <Sun className="h-4 w-4 text-teal-700 dark:text-teal-400" aria-hidden="true" />
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                Sąsajos išvaizda ir tamsusis režimas
              </h3>
            </div>
            <span className="font-mono text-xs text-slate-500 dark:text-slate-400">
              {themeMode === 'system'
                ? 'Sistemos'
                : themeMode === 'dark'
                  ? 'Tamsi'
                  : 'Šviesi'}
            </span>
          </div>

          <p className="mt-3 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
            Pasirinkite šviesų dienos, tamsų naktinį arba automatinį pagal jūsų
            kompiuterio / naršyklės nustatymus pritaikytą spalvų režimą.
          </p>

          <div className="mt-4 grid grid-cols-3 gap-2 rounded-lg bg-slate-100 p-1 dark:bg-slate-800">
            <button
              type="button"
              onClick={() => onThemeModeChange('light')}
              className={`inline-flex min-h-[38px] items-center justify-center gap-1.5 whitespace-nowrap rounded-md px-3 text-xs font-semibold transition-colors ${
                themeMode === 'light'
                  ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-700 dark:text-white'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
              }`}
            >
              <Sun className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Šviesi</span>
            </button>
            <button
              type="button"
              onClick={() => onThemeModeChange('dark')}
              className={`inline-flex min-h-[38px] items-center justify-center gap-1.5 whitespace-nowrap rounded-md px-3 text-xs font-semibold transition-colors ${
                themeMode === 'dark'
                  ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-700 dark:text-white'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
              }`}
            >
              <Moon className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Tamsi</span>
            </button>
            <button
              type="button"
              onClick={() => onThemeModeChange('system')}
              className={`inline-flex min-h-[38px] items-center justify-center gap-1.5 whitespace-nowrap rounded-md px-3 text-xs font-semibold transition-colors ${
                themeMode === 'system'
                  ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-700 dark:text-white'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
              }`}
            >
              <Monitor className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Sistema</span>
            </button>
          </div>
        </section>

        <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900 lg:col-span-6">
          <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-3 dark:border-slate-800">
            <div className="flex items-center gap-2">
              <Monitor className="h-4 w-4 text-teal-700 dark:text-teal-400" aria-hidden="true" />
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                Darbalaukio spartieji klavišai
              </h3>
            </div>
            <span className="text-xs text-slate-500 dark:text-slate-400">
              Web & Desktop
            </span>
          </div>

          <div className="mt-3 divide-y divide-slate-100 text-xs dark:divide-slate-800">
            <div className="flex items-center justify-between py-2 first:pt-0">
              <span className="text-slate-600 dark:text-slate-300">
                Uždaryti aktyvų dialogą
              </span>
              <kbd className="rounded border border-slate-200 bg-slate-50 px-2 py-0.5 font-mono font-semibold text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200">
                Esc
              </kbd>
            </div>
            <div className="flex items-center justify-between py-2 pb-0">
              <span className="text-slate-600 dark:text-slate-300">
                Spausdinti apskaitos ataskaitą / PDF
              </span>
              <kbd className="rounded border border-slate-200 bg-slate-50 px-2 py-0.5 font-mono font-semibold text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200">
                Ctrl / ⌘ + P
              </kbd>
            </div>
          </div>
        </section>
      </div>

      {/* Vault Unlock Prompt Modal for ZIP Export */}
      {zipPromptOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/60 backdrop-blur-xs sm:items-center sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="zip-unlock-title"
          onClick={(e) => {
            if (e.target === e.currentTarget && !vaultUnlocking && !zipExporting) {
              setZipPromptOpen(false);
            }
          }}
        >
          <div className="w-full max-w-md rounded-t-2xl bg-white p-5 shadow-xl dark:bg-slate-900 sm:rounded-2xl">
            <div className="flex items-start justify-between gap-3 border-b border-slate-100 pb-3 dark:border-slate-800">
              <div className="flex items-center gap-2">
                <Lock className="h-4 w-4 text-teal-700 dark:text-teal-400" aria-hidden="true" />
                <h3
                  id="zip-unlock-title"
                  className="text-sm font-bold text-slate-900 dark:text-white"
                >
                  Atrakinkite seifą prieš atsisiunčiant
                </h3>
              </div>
              <button
                type="button"
                disabled={vaultUnlocking || zipExporting}
                onClick={() => setZipPromptOpen(false)}
                aria-label="Uždaryti"
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            <form onSubmit={handleUnlockAndExportZip} className="mt-4 space-y-3">
              <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                Serverio R2 saugykloje esantys dokumentai yra užšifruoti.
                Įveskite dokumentų seifo slaptafrazę (arba atkūrimo raktą), kad
                visi dokumentai į <span className="font-mono">.zip</span> kopiją
                būtų iššifruoti ir paruošti peržiūrai.
              </p>

              <div className="relative">
                <KeyRound
                  className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
                  aria-hidden="true"
                />
                <input
                  type="password"
                  value={zipPromptPass}
                  onChange={(e) => setZipPromptPass(e.target.value)}
                  placeholder="Seifo slaptafrazė arba atkūrimo raktas…"
                  autoFocus
                  className="min-h-[42px] w-full rounded-lg border border-slate-200 bg-white pl-9 pr-3 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                />
              </div>

              {zipPromptError && (
                <p role="alert" className="text-xs font-medium text-red-700 dark:text-red-400">
                  {zipPromptError}
                </p>
              )}

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  disabled={vaultUnlocking || zipExporting}
                  onClick={() => setZipPromptOpen(false)}
                  className="min-h-[40px] rounded-lg border border-slate-200 px-3.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200"
                >
                  Atšaukti
                </button>
                <button
                  type="submit"
                  disabled={vaultUnlocking || zipExporting}
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-teal-700 px-4 text-xs font-semibold text-white hover:bg-teal-800 disabled:opacity-60"
                >
                  <Unlock className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>
                    {vaultUnlocking
                      ? 'Atrakinama…'
                      : zipExporting
                        ? 'Iššifruojama…'
                        : 'Atrakinti ir atsisiųsti .zip'}
                  </span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      {role === 'admin' && <AuditLogPanel cloudflareMode={cloudflareMode} />}
    </div>
  );
};
