import {
  Briefcase,
  Calculator,
  ChevronLeft,
  ChevronRight,
  FileCheck2,
  FilePlus2,
  Landmark,
  LayoutDashboard,
  ListOrdered,
  LogOut,
  Moon,
  Plus,
  Printer,
  Sun,
  User,
  X,
} from 'lucide-react';
import React, {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useState,
} from 'react';
import {OfflineIndicator, PWAInstallButton} from './components/PWAInstallButton';
import {
  COMPANY_INFO,
  DEFAULT_EMPLOYEES,
  resolveAccountName,
  SEED_RECORDS,
  TYPE_LABELS,
} from './data/seedData';
import type {
  AccountingRecord,
  BankCsvRow,
  DocumentState,
  EmployeeProfile,
  NavTab,
  TaxProfile,
  ThemeMode,
  UserRole,
} from './types/accounting';
import {
  CloudflareAuthError,
  deleteCloudflareAttachment,
  deleteCloudflareRecord,
  fetchBootstrap,
  importBankRowToCloudflare,
  logoutCloudflare,
  saveCloudflareRecord,
  setCloudflareDocumentState,
  setCloudflareEmployeePermission,
  updateCloudflareDocDetails,
  uploadCloudflareAttachment,
} from './utils/cloudflareApi';
import {deleteRecordFile} from './utils/fileStore';
import {
  fileLabelForType,
  formatEur,
  getMissingDocs,
  getRecordSummary,
  todayVilnius,
} from './utils/formatters';
import {SyncStatusBadge} from './components/SyncStatusBadge';
import {appendLocalAuditLog} from './utils/auditLog';
import {resetMobileViewportZoom} from './utils/mobileViewport';
import {buildMonthlyRecurringEntries} from './utils/recurringEntries';
import {getSupportedTaxYears} from './utils/taxConfig';
import {calculateForecastForYear, DEFAULT_TAX_PROFILE} from './utils/taxEngine';

const AuthScreen = lazy(() =>
  import('./components/AuthScreen').then((m) => ({default: m.AuthScreen}))
);
const OverviewSection = lazy(() =>
  import('./components/OverviewSection').then((m) => ({
    default: m.OverviewSection,
  }))
);
const JournalSection = lazy(() =>
  import('./components/JournalSection').then((m) => ({
    default: m.JournalSection,
  }))
);
const TaxSection = lazy(() =>
  import('./components/TaxSection').then((m) => ({default: m.TaxSection}))
);
const CabinetSection = lazy(() =>
  import('./components/CabinetSection').then((m) => ({default: m.CabinetSection}))
);
const IssueDocumentModal = lazy(() =>
  import('./components/IssueDocumentModal').then((m) => ({
    default: m.IssueDocumentModal,
  }))
);
const BankImportModal = lazy(() =>
  import('./components/BankImportModal').then((m) => ({
    default: m.BankImportModal,
  }))
);
const RecordModal = lazy(() =>
  import('./components/RecordModal').then((m) => ({default: m.RecordModal}))
);
const BalanceDetailsModal = lazy(() =>
  import('./components/UtilityModals').then((m) => ({
    default: m.BalanceDetailsModal,
  }))
);
const MissingDocsModal = lazy(() =>
  import('./components/UtilityModals').then((m) => ({
    default: m.MissingDocsModal,
  }))
);
const DocumentPreviewModal = lazy(() =>
  import('./components/UtilityModals').then((m) => ({
    default: m.DocumentPreviewModal,
  }))
);

const STORAGE_KEYS = {
  records: 'nb-v14-records',
  employees: 'nb-v14-employees',
  theme: 'nb-v14-theme',
  taxProfile: 'nb-v14-tax-profile',
  sidebarCollapsed: 'nb-v14-sidebar-collapsed',
  session: 'nb-v14-session',
} as const;

function loadStoredJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function normalizeStoredEmployees(raw: unknown): EmployeeProfile[] {
  if (!Array.isArray(raw) || raw.length === 0) {
    return DEFAULT_EMPLOYEES;
  }
  const byEmail = new Map<string, EmployeeProfile>();
  for (const def of DEFAULT_EMPLOYEES) {
    byEmail.set(def.email.trim().toLowerCase(), def);
  }
  const result: EmployeeProfile[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const candidate = item as Partial<EmployeeProfile>;
    if (typeof candidate.email !== 'string' || !candidate.email.trim()) continue;
    const norm = candidate.email.trim().toLowerCase();
    if (seen.has(norm)) continue;
    seen.add(norm);
    const def = byEmail.get(norm);
    const candidateRole = candidate.role === 'admin' ? 'admin' : 'viewer';
    result.push({
      email: def?.email || candidate.email.trim(),
      nickname: resolveAccountName(
        def?.email || candidate.email.trim(),
        candidateRole,
        typeof candidate.nickname === 'string'
          ? candidate.nickname.trim()
          : def?.nickname
      ),
      role: candidateRole,
      enabled: typeof candidate.enabled === 'boolean' ? candidate.enabled : true,
      canIssue: Boolean(candidate.canIssue),
      pauseReason:
        typeof candidate.pauseReason === 'string' ? candidate.pauseReason : null,
    });
  }
  for (const def of DEFAULT_EMPLOYEES) {
    const norm = def.email.trim().toLowerCase();
    if (!seen.has(norm)) {
      result.push(def);
    }
  }
  return result.length > 0 ? result : DEFAULT_EMPLOYEES;
}

const BASE_TAB_META: Record<NavTab, {label: string; short: string}> = {
  overview: {label: 'Apžvalga', short: 'Apžvalga'},
  journal: {label: 'Apskaitos žurnalas', short: 'Žurnalas'},
  documents: {label: 'Dokumentai ir šablonai', short: 'Dokumentai'},
  taxes: {label: 'Mokesčiai ir VMI', short: 'Mokesčiai'},
  cabinet: {label: 'Šefo kabinetas', short: 'Kabinetas'},
};

export default function App() {
  const [records, setRecords] = useState<AccountingRecord[]>(() =>
    loadStoredJson<AccountingRecord[]>(STORAGE_KEYS.records, SEED_RECORDS).map(
      (record) => ({
        ...record,
        title: record.title.replace(/^Rolandas Martušis\s*·\s*/i, ''),
      })
    )
  );
  const [employees, setEmployees] = useState<EmployeeProfile[]>(() =>
    normalizeStoredEmployees(
      loadStoredJson<unknown>(STORAGE_KEYS.employees, DEFAULT_EMPLOYEES)
    )
  );
  const [taxProfile, setTaxProfile] = useState<TaxProfile>(() => {
    const loaded = loadStoredJson<TaxProfile>(
      STORAGE_KEYS.taxProfile,
      DEFAULT_TAX_PROFILE
    );
    return {
      ...loaded,
      ownerName: loaded.ownerName === 'Rolandas Martušis' ? '' : loaded.ownerName,
      companyCode: loaded.companyCode === '308133614' ? '' : loaded.companyCode,
    };
  });

  const [themeMode, setThemeMode] = useState<ThemeMode>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEYS.theme);
      if (saved === 'light' || saved === 'dark' || saved === 'system') {
        return saved;
      }
      return 'system';
    } catch {
      return 'system';
    }
  });
  const [systemPrefersDark, setSystemPrefersDark] = useState<boolean>(() =>
    typeof window !== 'undefined' && window.matchMedia
      ? window.matchMedia('(prefers-color-scheme: dark)').matches
      : false
  );

  const darkMode =
    themeMode === 'dark' || (themeMode === 'system' && systemPrefersDark);

  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem(STORAGE_KEYS.sidebarCollapsed) === '1';
    } catch {
      return false;
    }
  });

  const [isVertical, setIsVertical] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth < 768 : false
  );
  const [isStandalone] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return (
      window.matchMedia('(display-mode: standalone)').matches ||
      (window.navigator as unknown as {standalone?: boolean}).standalone === true
    );
  });

  const [activeTab, setActiveTab] = useState<NavTab>('overview');
  const [year, setYear] = useState<string>('2026');
  const [typeFilter, setTypeFilter] = useState<string>('');
  const [paymentFilter, setPaymentFilter] = useState<string>('');
  const [searchQuery, setSearchQuery] = useState<string>('');

  const [initialSession] = useState<{
    email: string;
    role: UserRole;
  } | null>(() => {
    try {
      const raw = sessionStorage.getItem(STORAGE_KEYS.session);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as {email?: string; role?: UserRole};
      if (parsed?.email) {
        return {
          email: parsed.email,
          role: parsed.role === 'admin' ? 'admin' : 'viewer',
        };
      }
      return null;
    } catch {
      return null;
    }
  });

  const [isAuthenticated, setIsAuthenticated] = useState<boolean>(
    () => initialSession !== null
  );
  const [authBootstrapped, setAuthBootstrapped] = useState<boolean>(
    () => initialSession !== null
  );
  const [showIntroOnAuth, setShowIntroOnAuth] = useState<boolean>(
    () => initialSession === null
  );
  const [hasCloudflareAuth, setHasCloudflareAuth] = useState<boolean>(false);
  const [loggingOut, setLoggingOut] = useState<boolean>(false);
  const [role, setRole] = useState<UserRole>(
    () => initialSession?.role || 'admin'
  );
  const [userEmail, setUserEmail] = useState<string>(
    () => initialSession?.email || COMPANY_INFO.adminEmail
  );
  const [cloudflareMode, setCloudflareMode] = useState<boolean>(false);
  const [currentPermission, setCurrentPermission] = useState<{
    allowed: boolean;
    reason: string | null;
  } | null>(null);
  const [isRefreshing, setIsRefreshing] = useState<boolean>(false);
  const [bannerMsg, setBannerMsg] = useState<string>('');

  // Modals
  const [recordModalTarget, setRecordModalTarget] = useState<{
    open: boolean;
    record: AccountingRecord | null;
  }>({open: false, record: null});
  const [issueModal, setIssueModal] = useState<{
    open: boolean;
    kind: 'invoice' | 'act';
  }>({open: false, kind: 'invoice'});
  const [bankImportOpen, setBankImportOpen] = useState<boolean>(false);
  const [balanceModalOpen, setBalanceModalOpen] = useState<boolean>(false);
  const [missingModalOpen, setMissingModalOpen] = useState<boolean>(false);
  const [previewTarget, setPreviewTarget] = useState<{
    record: AccountingRecord;
    kind: 'file' | 'act' | 'other' | 'bank';
    localFile?: File | null;
  } | null>(null);

  // Listen to OS/browser dark mode changes
  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = (e: MediaQueryListEvent) => setSystemPrefersDark(e.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  // Sync dark class, native color-scheme, meta theme-color, and persist themeMode
  useEffect(() => {
    document.documentElement.classList.toggle('dark', darkMode);
    document.documentElement.style.colorScheme = darkMode ? 'dark' : 'light';
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) {
      metaTheme.setAttribute('content', darkMode ? '#070D17' : '#0A192B');
    }
    try {
      localStorage.setItem(STORAGE_KEYS.theme, themeMode);
    } catch {
      // ignore storage quota error
    }
  }, [darkMode, themeMode]);

  useEffect(() => {
    try {
      localStorage.setItem(
        STORAGE_KEYS.sidebarCollapsed,
        sidebarCollapsed ? '1' : '0'
      );
    } catch {
      // ignore
    }
  }, [sidebarCollapsed]);

  // Persist local state when not in Cloudflare mode
  useEffect(() => {
    if (cloudflareMode) return;
    try {
      localStorage.setItem(STORAGE_KEYS.records, JSON.stringify(records));
    } catch {
      // ignore
    }
  }, [records, cloudflareMode]);

  useEffect(() => {
    if (cloudflareMode) return;
    try {
      localStorage.setItem(STORAGE_KEYS.employees, JSON.stringify(employees));
    } catch {
      // ignore
    }
  }, [employees, cloudflareMode]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.taxProfile, JSON.stringify(taxProfile));
    } catch {
      // ignore
    }
  }, [taxProfile]);

  // Track viewport breakpoint
  useEffect(() => {
    const onResize = () => setIsVertical(window.innerWidth < 768);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  // Reset mobile browser zoom and scroll to top on page/tab or auth state transitions
  useEffect(() => {
    resetMobileViewportZoom({scrollToTop: true});
  }, [activeTab, isAuthenticated]);

  // Reset mobile browser zoom when opening or closing any modal/preview step
  useEffect(() => {
    resetMobileViewportZoom({scrollToTop: false});
  }, [
    recordModalTarget.open,
    issueModal.open,
    bankImportOpen,
    balanceModalOpen,
    missingModalOpen,
    previewTarget,
  ]);

  // Sync local changes (e.g., employee permissions changed in another tab) when running locally
  useEffect(() => {
    if (cloudflareMode) return;
    const syncLocalFromStorage = () => {
      try {
        const empRaw = localStorage.getItem(STORAGE_KEYS.employees);
        if (empRaw) {
          setEmployees(normalizeStoredEmployees(JSON.parse(empRaw)));
        }
        const recRaw = localStorage.getItem(STORAGE_KEYS.records);
        if (recRaw) {
          const parsedRec = JSON.parse(recRaw) as AccountingRecord[];
          if (Array.isArray(parsedRec)) {
            setRecords(parsedRec);
          }
        }
      } catch {
        // ignore storage parse failure
      }
    };
    const onStorage = (e: StorageEvent) => {
      if (
        e.key === STORAGE_KEYS.employees ||
        e.key === STORAGE_KEYS.records ||
        e.key === null
      ) {
        syncLocalFromStorage();
      }
    };
    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        syncLocalFromStorage();
      }
    };
    window.addEventListener('storage', onStorage);
    window.addEventListener('focus', syncLocalFromStorage);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.removeEventListener('storage', onStorage);
      window.removeEventListener('focus', syncLocalFromStorage);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [cloudflareMode]);

  const refreshCloudflare = useCallback(async (throwOnFailure = false): Promise<void> => {
    setIsRefreshing(true);
    try {
      const payload = await fetchBootstrap();
      if (!payload) {
        if (throwOnFailure) {
          throw new Error('Nepavyko užkrauti duomenų iš serverio duomenų bazės.');
        }
        return;
      }
      setHasCloudflareAuth(true);
      setCloudflareMode(true);
      try {
        sessionStorage.removeItem(STORAGE_KEYS.session);
      } catch {
        // ignore
      }
      setRecords(payload.records);
      setUserEmail(payload.user.email);
      setRole(payload.user.role);
      setCurrentPermission(payload.permission || null);
      setIsAuthenticated(true);

      const currentNorm = payload.user.email.trim().toLowerCase();
      setEmployees((prev) => {
        let next = [...prev];

        if (payload.users && payload.users.length > 0) {
          const remoteByEmail = new Map(
            payload.users.map((u) => [u.email.trim().toLowerCase(), u])
          );
          next = next.map((emp) => {
            const matched = remoteByEmail.get(emp.email.trim().toLowerCase());
            return matched
              ? {
                  ...emp,
                  canIssue: matched.canIssue,
                  pauseReason: matched.pauseReason,
                }
              : emp;
          });
          for (const remote of payload.users) {
            const norm = remote.email.trim().toLowerCase();
            if (norm === COMPANY_INFO.adminEmail.toLowerCase()) continue;
            if (!next.some((e) => e.email.trim().toLowerCase() === norm)) {
              next.push({
                email: remote.email,
                nickname: resolveAccountName(remote.email, 'viewer'),
                role: 'viewer',
                enabled: true,
                canIssue: remote.canIssue,
                pauseReason: remote.pauseReason,
              });
            }
          }
        }

        if (payload.permission) {
          const hasCurrent = next.some(
            (e) => e.email.trim().toLowerCase() === currentNorm
          );
          if (hasCurrent) {
            next = next.map((emp) =>
              emp.email.trim().toLowerCase() === currentNorm
                ? {
                    ...emp,
                    nickname: resolveAccountName(
                      emp.email,
                      emp.role,
                      emp.nickname
                    ),
                    canIssue: payload.permission!.allowed,
                    pauseReason: payload.permission!.reason,
                  }
                : emp
            );
          } else if (payload.user.role !== 'admin') {
            next.push({
              email: payload.user.email,
              nickname: resolveAccountName(
                payload.user.email,
                payload.user.role
              ),
              role: payload.user.role,
              enabled: true,
              canIssue: payload.permission.allowed,
              pauseReason: payload.permission.reason,
            });
          }
        }

        return next;
      });
    } catch (err) {
      if (err instanceof CloudflareAuthError) {
        setHasCloudflareAuth(true);
        setCloudflareMode(true);
        try {
          sessionStorage.removeItem(STORAGE_KEYS.session);
        } catch {
          // ignore
        }
        setCurrentPermission(null);
        setIsAuthenticated(false);
        setShowIntroOnAuth(false);
        if (throwOnFailure) {
          throw err;
        }
        return;
      }
      if (throwOnFailure) {
        throw err;
      }
    } finally {
      setIsRefreshing(false);
      setAuthBootstrapped(true);
    }
  }, []);

  // Re-sync remote Cloudflare permissions/records when user returns to tab/window
  useEffect(() => {
    if (!cloudflareMode || !isAuthenticated) return;
    const syncOnReturn = () => {
      if (document.visibilityState === 'visible') {
        void refreshCloudflare();
      }
    };
    window.addEventListener('focus', syncOnReturn);
    document.addEventListener('visibilitychange', syncOnReturn);
    return () => {
      window.removeEventListener('focus', syncOnReturn);
      document.removeEventListener('visibilitychange', syncOnReturn);
    };
  }, [cloudflareMode, isAuthenticated, refreshCloudflare]);

  const handleLocalLogin = (nextEmail: string, nextRole: UserRole) => {
    const cleanEmail = nextEmail.trim();
    try {
      sessionStorage.setItem(
        STORAGE_KEYS.session,
        JSON.stringify({email: cleanEmail, role: nextRole})
      );
      const empRaw = localStorage.getItem(STORAGE_KEYS.employees);
      if (empRaw) {
        setEmployees(normalizeStoredEmployees(JSON.parse(empRaw)));
      }
    } catch {
      // ignore storage failure
    }
    setUserEmail(cleanEmail);
    setRole(nextRole);
    setActiveTab('overview');
    setBannerMsg('');
    setIsAuthenticated(true);
  };

  const handleLogout = async () => {
    if (loggingOut) return;
    setLoggingOut(true);
    try {
      sessionStorage.removeItem(STORAGE_KEYS.session);
    } catch {
      // ignore
    }
    if (cloudflareMode) {
      try {
        await logoutCloudflare();
      } catch {
        // proceed to login screen even if remote session already expired
      }
      setEmployees(DEFAULT_EMPLOYEES);
    }
    setCurrentPermission(null);
    setBannerMsg('');
    setActiveTab('overview');
    setShowIntroOnAuth(false);
    setIsAuthenticated(false);
    setLoggingOut(false);
  };

  // Optional Cloudflare bootstrap check on initial mount
  useEffect(() => {
    refreshCloudflare();
  }, [refreshCloudflare]);

  const availableYears = useMemo(() => {
    const set = new Set<string>(getSupportedTaxYears());
    for (const r of records) {
      if (/^\d{4}/.test(r.date)) set.add(r.date.slice(0, 4));
    }
    return Array.from(set).sort();
  }, [records]);

  const periodRecords = useMemo(
    () =>
      year === 'all'
        ? records
        : records.filter((r) => r.date.startsWith(year)),
    [records, year]
  );

  const yearRecords = useMemo(() => {
    const targetYear =
      year === 'all'
        ? availableYears[availableYears.length - 1] || '2026'
        : year;
    return records.filter((r) => r.date.startsWith(targetYear));
  }, [records, year, availableYears]);

  const periodLabel = year === 'all' ? 'Visi metai' : `${year} m.`;
  const summary = useMemo(
    () => getRecordSummary(periodRecords),
    [periodRecords]
  );
  const missingDocs = useMemo(
    () => getMissingDocs(periodRecords),
    [periodRecords]
  );
  const forecast = useMemo(
    () => calculateForecastForYear(records, year, taxProfile),
    [records, year, taxProfile]
  );

  const currentEmployee = useMemo<EmployeeProfile | undefined>(() => {
    const normalized = userEmail.trim().toLowerCase();
    const found = employees.find(
      (e) => e.email.trim().toLowerCase() === normalized
    );
    if (cloudflareMode && currentPermission) {
      return {
        ...(found || {
          email: userEmail,
          nickname: resolveAccountName(userEmail, role),
          role,
          enabled: true,
        }),
        nickname: resolveAccountName(userEmail, role, found?.nickname),
        canIssue: currentPermission.allowed,
        pauseReason: currentPermission.reason,
      };
    }
    if (found) {
      return {
        ...found,
        nickname: resolveAccountName(found.email, found.role, found.nickname),
      };
    }
    if (role !== 'admin') {
      return {
        email: userEmail,
        nickname: resolveAccountName(userEmail, role),
        role,
        enabled: true,
        canIssue: true,
        pauseReason: null,
      };
    }
    return undefined;
  }, [employees, userEmail, role, cloudflareMode, currentPermission]);

  const accountDisplayName = resolveAccountName(
    userEmail,
    role,
    currentEmployee?.nickname
  );

  const handleSaveRecord = async (
    next: AccountingRecord,
    isUpdate: boolean,
    meta: {
      pickedFiles: Partial<Record<'file' | 'act' | 'other', File>>;
      removedKinds: Array<'file' | 'act' | 'other'>;
      expectedUpdatedAt?: string;
    }
  ) => {
    if (cloudflareMode) {
      const saved = await saveCloudflareRecord(
        next,
        isUpdate,
        meta.expectedUpdatedAt
      );
      let currentUpdatedAt = saved.updated_at;
      for (const kind of meta.removedKinds) {
        const res = await deleteCloudflareAttachment(
          saved.id,
          kind,
          currentUpdatedAt
        );
        if (res.updated_at) currentUpdatedAt = res.updated_at;
      }
      for (const kind of ['file', 'act', 'other'] as const) {
        const file = meta.pickedFiles[kind];
        if (file) {
          const res = await uploadCloudflareAttachment(
            saved.id,
            kind,
            file,
            currentUpdatedAt
          );
          if (res.updated_at) currentUpdatedAt = res.updated_at;
        }
      }
      await refreshCloudflare();
    } else {
      for (const kind of meta.removedKinds) {
        await deleteRecordFile(next.id, kind).catch(() => {});
      }
      setRecords((prev) =>
        isUpdate
          ? prev.map((r) => (r.id === next.id ? next : r))
          : [next, ...prev]
      );
      appendLocalAuditLog({
        actor: userEmail,
        action: isUpdate ? 'record_updated' : 'record_created',
        target: next.number || next.title,
        detail: `${next.type} ${(next.amount / 100).toFixed(2)} EUR`,
      });
    }
    setRecordModalTarget({open: false, record: null});
  };

  const handleCreateRecurring = async () => {
    const today = todayVilnius();
    const ym =
      year !== 'all' && /^\d{4}$/.test(year) && !today.startsWith(year)
        ? `${year}-01`
        : today.slice(0, 7);
    const {created, skipped} = buildMonthlyRecurringEntries(records, ym);
    if (created.length === 0) {
      appendLocalAuditLog({
        actor: userEmail,
        action: 'recurring_created',
        target: ym,
        detail: `Praleista (jau yra): ${skipped.join(', ')}`,
      });
      return;
    }
    if (cloudflareMode) {
      for (const entry of created) {
        await saveCloudflareRecord(entry, false);
      }
      await refreshCloudflare();
    } else {
      setRecords((prev) => [...created, ...prev]);
      appendLocalAuditLog({
        actor: userEmail,
        action: 'recurring_created',
        target: ym,
        detail: created.map((c) => c.number).join(', '),
      });
    }
  };

  const handleDeleteRecord = async (id: string) => {
    const target = records.find((r) => r.id === id);
    if (cloudflareMode) {
      await deleteCloudflareRecord(id);
      await refreshCloudflare();
      return;
    }
    setRecords((prev) => prev.filter((r) => r.id !== id));
    if (target) {
      appendLocalAuditLog({
        actor: userEmail,
        action: 'record_deleted',
        target: target.number || target.title,
        detail: `${target.type} ${(target.amount / 100).toFixed(2)} EUR`,
      });
    }
    await Promise.all([
      deleteRecordFile(id, 'file').catch(() => {}),
      deleteRecordFile(id, 'act').catch(() => {}),
      deleteRecordFile(id, 'other').catch(() => {}),
    ]);
  };

  const handleTogglePaid = async (id: string) => {
    const target = records.find((r) => r.id === id);
    if (!target) return;
    const updated: AccountingRecord = {
      ...target,
      paid: !target.paid,
      updated_at: new Date().toISOString(),
    };
    if (cloudflareMode) {
      await saveCloudflareRecord(updated, true, target.updated_at);
      await refreshCloudflare();
    } else {
      setRecords((prev) => prev.map((r) => (r.id === id ? updated : r)));
    }
  };

  const handleBulkMarkPaid = async (ids: string[]) => {
    if (cloudflareMode) {
      for (const id of ids) {
        const target = records.find((r) => r.id === id);
        if (target && !target.paid) {
          await saveCloudflareRecord(
            {...target, paid: true},
            true,
            target.updated_at
          );
        }
      }
      await refreshCloudflare();
      return;
    }
    const idSet = new Set(ids);
    const now = new Date().toISOString();
    setRecords((prev) =>
      prev.map((r) =>
        idSet.has(r.id) ? {...r, paid: true, updated_at: now} : r
      )
    );
  };

  const handleSetDocumentState = async (id: string, state: DocumentState) => {
    if (cloudflareMode) {
      await setCloudflareDocumentState(id, state);
      await refreshCloudflare();
      return;
    }
    setRecords((prev) =>
      prev.map((r) =>
        r.id === id
          ? {...r, document_state: state, updated_at: new Date().toISOString()}
          : r
      )
    );
  };

  const handleBankImport = async (
    items: Array<{row: BankCsvRow; targetId: string}>
  ) => {
    if (cloudflareMode) {
      for (const item of items) {
        await importBankRowToCloudflare(item.row, item.targetId);
      }
      await refreshCloudflare();
      return;
    }

    const now = new Date().toISOString();
    setRecords((prev) => {
      let next = [...prev];
      for (const {row, targetId} of items) {
        if (targetId !== 'new') {
          next = next.map((r) =>
            r.id === targetId
              ? {
                  ...r,
                  paid: true,
                  bank_data: true,
                  other_name:
                    r.other_name ||
                    `Luminor_${row.date}_${row.refdoc || row.ref}.json`,
                  updated_at: now,
                }
              : r
          );
        } else {
          next.unshift({
            id: `nb-bank-${crypto.randomUUID().slice(0, 8)}`,
            type: row.type || (row.direction === 'C' ? 'bank_in' : 'bank_out'),
            date: row.date,
            title: `${row.party}${row.purpose ? ` · ${row.purpose.slice(0, 56)}` : ''}`,
            number: row.refdoc || row.ref || '',
            amount: row.sum,
            vat: 0,
            paid: true,
            file_key: null,
            file_name: null,
            other_name: `Luminor_${row.date}.json`,
            bank_data: true,
            updated_at: now,
          });
        }
      }
      return next;
    });
  };

  const handleUpdateDocDetails = async (
    id: string,
    kind: 'file' | 'act',
    docDate: string,
    docNumber: string
  ) => {
    if (cloudflareMode) {
      await updateCloudflareDocDetails(id, kind, docDate, docNumber);
      await refreshCloudflare();
      return;
    }
    setRecords((prev) =>
      prev.map((r) => {
        if (r.id !== id) return r;
        if (kind === 'act') {
          return {
            ...r,
            act_document_date: docDate,
            act_document_number: docNumber,
            updated_at: new Date().toISOString(),
          };
        }
        return {
          ...r,
          file_document_date: docDate,
          file_document_number: docNumber,
          updated_at: new Date().toISOString(),
        };
      })
    );
  };

  const handleToggleEmployeeIssue = async (email: string) => {
    const normalized = email.trim().toLowerCase();
    const target = employees.find(
      (e) => e.email.trim().toLowerCase() === normalized
    );
    if (!target) return;
    const nextAllowed = !target.canIssue;
    if (cloudflareMode) {
      const perm = await setCloudflareEmployeePermission(
        target.email,
        nextAllowed
      );
      setEmployees((prev) =>
        prev.map((e) =>
          e.email.trim().toLowerCase() === normalized
            ? {...e, canIssue: perm.allowed, pauseReason: perm.reason}
            : e
        )
      );
      if (userEmail.trim().toLowerCase() === normalized) {
        setCurrentPermission(perm);
      }
      return;
    }
    const nextEmployees = employees.map((e) =>
      e.email.trim().toLowerCase() === normalized
        ? {
            ...e,
            canIssue: nextAllowed,
            pauseReason: nextAllowed ? null : 'director',
          }
        : e
    );
    try {
      localStorage.setItem(
        STORAGE_KEYS.employees,
        JSON.stringify(nextEmployees)
      );
    } catch {
      // ignore storage quota failure
    }
    setEmployees(nextEmployees);
  };

  const handleRestoreBackup = (
    imported: AccountingRecord[],
    mode: 'replace' | 'merge'
  ) => {
    if (mode === 'replace') {
      setRecords(imported);
    } else {
      setRecords((prev) => {
        const byId = new Map(prev.map((r) => [r.id, r]));
        for (const rec of imported) {
          byId.set(rec.id, rec);
        }
        return Array.from(byId.values()).sort((a, b) =>
          b.date.localeCompare(a.date)
        );
      });
    }
  };

  const handleOverviewFilter = (
    preset: 'all' | 'income' | 'expense' | 'receivable' | 'overdue'
  ) => {
    if (preset === 'all') {
      setTypeFilter('');
      setPaymentFilter('');
    } else if (preset === 'income') {
      setTypeFilter('income');
      setPaymentFilter('');
    } else if (preset === 'expense') {
      setTypeFilter('expense');
      setPaymentFilter('');
    } else if (preset === 'receivable') {
      setTypeFilter('income');
      setPaymentFilter('unpaid');
    } else if (preset === 'overdue') {
      setTypeFilter('');
      setPaymentFilter('overdue');
    }
    setActiveTab('journal');
  };

  const tabMeta = useMemo<Record<NavTab, {label: string; short: string}>>(
    () => ({
      ...BASE_TAB_META,
      taxes: {
        label:
          role === 'admin' ? 'Mokesčiai ir VMI' : 'Mokesčiai ir deklaracijos',
        short: 'Mokesčiai',
      },
      cabinet: {
        label: role === 'admin' ? 'Šefo kabinetas' : 'Darbo kabinetas',
        short: 'Kabinetas',
      },
    }),
    [role]
  );

  const navItems: Array<{
    id: NavTab;
    label: string;
    short: string;
    icon: React.ReactNode;
  }> = [
    {
      id: 'overview',
      label: tabMeta.overview.label,
      short: tabMeta.overview.short,
      icon: <LayoutDashboard className="h-4 w-4 shrink-0" aria-hidden="true" />,
    },
    {
      id: 'journal',
      label: tabMeta.journal.label,
      short: tabMeta.journal.short,
      icon: <ListOrdered className="h-4 w-4 shrink-0" aria-hidden="true" />,
    },
    {
      id: 'documents',
      label: tabMeta.documents.label,
      short: tabMeta.documents.short,
      icon: <FilePlus2 className="h-4 w-4 shrink-0" aria-hidden="true" />,
    },
    {
      id: 'taxes',
      label: tabMeta.taxes.label,
      short: tabMeta.taxes.short,
      icon: <Calculator className="h-4 w-4 shrink-0" aria-hidden="true" />,
    },
    {
      id: 'cabinet',
      label: tabMeta.cabinet.label,
      short: tabMeta.cabinet.short,
      icon: <Briefcase className="h-4 w-4 shrink-0" aria-hidden="true" />,
    },
  ];

  const docRows = useMemo(
    () =>
      periodRecords.filter(
        (r) =>
          ['income', 'act'].includes(r.type) ||
          r.file_key ||
          r.file_name ||
          r.act_name ||
          r.other_name ||
          r.bank_data
      ),
    [periodRecords]
  );

  const openPreview = useCallback(
    (
      record: AccountingRecord,
      kind: 'file' | 'act' | 'other' | 'bank',
      localFile?: File | null
    ) => {
      if (role !== 'admin') return;
      setPreviewTarget({record, kind, localFile: localFile || null});
    },
    [role]
  );

  if (!isAuthenticated) {
    if (!authBootstrapped) {
      return (
        <div className="min-h-[100dvh] bg-[#F6F8FB] dark:bg-[#070D17]" />
      );
    }
    return (
      <Suspense
        fallback={
          <div className="min-h-[100dvh] bg-[#F6F8FB] dark:bg-[#070D17]" />
        }
      >
        <AuthScreen
          initialShowIntro={showIntroOnAuth}
          darkMode={darkMode}
          hasCloudflareAuth={hasCloudflareAuth}
          onToggleTheme={() => setThemeMode(darkMode ? 'light' : 'dark')}
          onCloudflareAuthenticated={async () => {
            await refreshCloudflare(true);
          }}
          onLocalLogin={handleLocalLogin}
        />
      </Suspense>
    );
  }

  return (
    <div className="min-h-dvh bg-[#F6F8FB] text-slate-900 transition-colors duration-200 dark:bg-[#070D17] dark:text-slate-100">
      {/* Application Shell */}
      <div className="flex min-h-dvh">
        {/* Desktop Collapsible Left Sidebar */}
        {!isVertical && (
          <aside
            className={`no-print sticky top-0 flex h-dvh shrink-0 flex-col justify-between border-r border-slate-800/80 bg-[#0A192B] text-slate-100 transition-all duration-200 ${
              sidebarCollapsed ? 'w-[74px]' : 'w-[256px]'
            }`}
          >
            <div>
              {/* Brand Header */}
              <div className="flex items-center justify-between gap-2 border-b border-white/10 px-4 py-3.5">
                <button
                  type="button"
                  onClick={() => setActiveTab('overview')}
                  className="flex min-w-0 items-center gap-2.5 text-left"
                >
                  <img
                    src="/assets/aistudio/logo_69f86500_69f86500.jpg"
                    alt="NORDBUILD logotipas"
                    decoding="async"
                    className="h-9 w-9 shrink-0 rounded-lg border border-white/15 object-cover"
                  />
                  {!sidebarCollapsed && (
                    <div className="min-w-0">
                      <div className="truncate font-display text-sm font-bold tracking-tight text-white">
                        NORDBUILD
                      </div>
                      <div className="truncate text-[11px] text-slate-400">
                        Mažoji bendrija
                      </div>
                    </div>
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => setSidebarCollapsed((c) => !c)}
                  aria-label={
                    sidebarCollapsed
                      ? 'Išskleisti šoninį meniu'
                      : 'Sutraukti šoninį meniu'
                  }
                  className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-slate-400 hover:bg-white/10 hover:text-white"
                >
                  {sidebarCollapsed ? (
                    <ChevronRight className="h-4 w-4" aria-hidden="true" />
                  ) : (
                    <ChevronLeft className="h-4 w-4" aria-hidden="true" />
                  )}
                </button>
              </div>

              {/* Navigation */}
              <nav aria-label="Pagrindinė navigacija" className="space-y-1 p-3">
                {navItems.map((item) => {
                  const active = activeTab === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setActiveTab(item.id)}
                      title={item.label}
                      className={`flex min-h-[40px] w-full items-center ${
                        sidebarCollapsed
                          ? 'justify-center px-2'
                          : 'justify-start gap-3 px-3'
                      } whitespace-nowrap rounded-lg text-xs font-semibold transition-colors ${
                        active
                          ? 'bg-teal-700 text-white'
                          : 'text-slate-300 hover:bg-white/10 hover:text-white'
                      }`}
                    >
                      {item.icon}
                      {!sidebarCollapsed && (
                        <span className="truncate">{item.label}</span>
                      )}
                    </button>
                  );
                })}
              </nav>
            </div>

            {/* Sidebar Footer */}
            <div className="space-y-2 border-t border-white/10 p-3">
              <PWAInstallButton compact={sidebarCollapsed} variant="sidebar" />

              <button
                type="button"
                onClick={() => window.print()}
                title="PDF Ataskaita"
                className={`flex min-h-[38px] w-full items-center ${
                  sidebarCollapsed
                    ? 'justify-center px-2'
                    : 'justify-start gap-2.5 px-3'
                } whitespace-nowrap rounded-lg border border-white/15 bg-white/5 text-xs font-medium text-slate-200 transition-colors hover:bg-white/10 hover:text-white`}
              >
                <Printer className="h-4 w-4 shrink-0 text-slate-300" aria-hidden="true" />
                {!sidebarCollapsed && (
                  <span className="truncate">PDF Ataskaita</span>
                )}
              </button>

              {!sidebarCollapsed && (
                <button
                  type="button"
                  onClick={() => setActiveTab('cabinet')}
                  className="flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-xs transition-colors hover:bg-white/5"
                >
                  <div className="min-w-0">
                    <div className="truncate font-semibold text-white">
                      {accountDisplayName}
                    </div>
                    <div className="truncate text-[11px] text-slate-400">
                      {userEmail}
                    </div>
                  </div>
                  <span className="ml-2 shrink-0 font-mono text-[10px] font-semibold text-teal-300">
                    {role === 'admin' ? 'ADMIN' : 'VIEW'}
                  </span>
                </button>
              )}

              <button
                type="button"
                disabled={loggingOut}
                onClick={handleLogout}
                title="Atsijungti nuo paskyros"
                aria-label="Atsijungti nuo paskyros"
                className={`flex min-h-[38px] w-full items-center ${
                  sidebarCollapsed
                    ? 'justify-center px-2'
                    : 'justify-start gap-2.5 px-3'
                } whitespace-nowrap rounded-lg border border-white/15 bg-white/5 text-xs font-medium text-slate-200 transition-colors hover:border-red-400/40 hover:bg-red-500/15 hover:text-red-200 disabled:opacity-50`}
              >
                <LogOut className="h-4 w-4 shrink-0" aria-hidden="true" />
                {!sidebarCollapsed && (
                  <span className="truncate">
                    {loggingOut ? 'Atsijungiama…' : 'Atsijungti'}
                  </span>
                )}
              </button>
            </div>
          </aside>
        )}

        {/* Main Workspace Column */}
        <div className="flex min-w-0 flex-1 flex-col">
          {/* Desktop 3-Zone Top Bar */}
          {!isVertical ? (
            <header className="no-print sticky top-0 z-30 flex h-16 shrink-0 items-center justify-between gap-4 border-b border-slate-200 bg-white/95 px-6 backdrop-blur-xs dark:border-slate-800 dark:bg-slate-900/95">
              {/* Zone 1: Context Breadcrumb */}
              <div className="min-w-0">
                <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                  <span className="font-medium text-slate-700 dark:text-slate-300">
                    {COMPANY_INFO.name}
                  </span>
                  <span aria-hidden="true">/</span>
                  <span className="font-semibold text-slate-900 dark:text-white">
                    {tabMeta[activeTab].label}
                  </span>
                  <SyncStatusBadge cloudflareMode={cloudflareMode} />
                </div>
              </div>

              {/* Zone 3: Global Actions */}
              <div className="flex shrink-0 items-center gap-2">
                {role === 'admin' && (
                  <button
                    type="button"
                    onClick={() => setBankImportOpen(true)}
                    className="inline-flex min-h-[38px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700/70"
                  >
                    <Landmark className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Banko išrašas</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => setIssueModal({open: true, kind: 'invoice'})}
                  className="inline-flex min-h-[38px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg bg-teal-700 px-3.5 text-xs font-semibold text-white transition-colors hover:bg-teal-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-700"
                >
                  <Plus className="h-4 w-4" aria-hidden="true" />
                  <span>Išrašyti dokumentą</span>
                </button>

                <button
                  type="button"
                  onClick={() => setThemeMode(darkMode ? 'light' : 'dark')}
                  aria-label={
                    darkMode
                      ? 'Perjungti į šviesią temą'
                      : 'Perjungti į tamsią temą'
                  }
                  className="inline-flex min-h-[38px] min-w-[38px] shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                >
                  {darkMode ? (
                    <Sun className="h-4 w-4" aria-hidden="true" />
                  ) : (
                    <Moon className="h-4 w-4" aria-hidden="true" />
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => setActiveTab('cabinet')}
                  title={`Paskyra: ${accountDisplayName} (${userEmail})`}
                  aria-label={`Paskyra: ${accountDisplayName}`}
                  className={`inline-flex min-h-[38px] max-w-[160px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border px-3 text-xs font-semibold transition-colors ${
                    activeTab === 'cabinet'
                      ? 'border-teal-700 bg-teal-50 text-teal-800 dark:border-teal-500/60 dark:bg-teal-950/50 dark:text-teal-300'
                      : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700/70'
                  }`}
                >
                  <User className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span className="truncate">{accountDisplayName}</span>
                </button>

                <button
                  type="button"
                  disabled={loggingOut}
                  onClick={handleLogout}
                  title="Atsijungti nuo paskyros"
                  aria-label="Atsijungti nuo paskyros"
                  className="inline-flex min-h-[38px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 transition-colors hover:border-red-200 hover:bg-red-50 hover:text-red-700 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:border-red-900/60 dark:hover:bg-red-950/30 dark:hover:text-red-300"
                >
                  <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                  <span className="hidden lg:inline">
                    {loggingOut ? 'Atsijungiama…' : 'Atsijungti'}
                  </span>
                </button>
              </div>
            </header>
          ) : (
            /* Mobile Compact Top Header (<= 10% viewport height) */
            <header
              className={`no-print sticky top-0 z-30 flex min-h-14 shrink-0 items-center justify-between gap-2 border-b border-slate-200 bg-white/95 px-4 backdrop-blur-xs dark:border-slate-800 dark:bg-slate-900/95 ${
                isStandalone ? 'pt-[env(safe-area-inset-top)] pb-1.5' : ''
              }`}
            >
              <div className="flex min-w-0 items-center gap-2.5">
                <img
                  src="/assets/aistudio/logo_69f86500_69f86500.jpg"
                  alt="NORDBUILD"
                  decoding="async"
                  className="h-8 w-8 shrink-0 rounded-md object-cover"
                />
                <div className="min-w-0">
                  <div className="truncate font-display text-sm font-bold text-slate-900 dark:text-white">
                    {tabMeta[activeTab].short}
                  </div>
                  <div className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                    {COMPANY_INFO.name} · {periodLabel}
                  </div>
                </div>
              </div>

              <div className="flex shrink-0 items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setThemeMode(darkMode ? 'light' : 'dark')}
                  aria-label="Tema"
                  className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                >
                  {darkMode ? (
                    <Sun className="h-4 w-4" aria-hidden="true" />
                  ) : (
                    <Moon className="h-4 w-4" aria-hidden="true" />
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('cabinet')}
                  title={`Paskyra: ${accountDisplayName} (${userEmail})`}
                  aria-label={`Paskyra: ${accountDisplayName}`}
                  className={`inline-flex h-9 max-w-[116px] items-center gap-1.5 rounded-lg border px-2.5 text-xs font-semibold transition-colors ${
                    activeTab === 'cabinet'
                      ? 'border-teal-700 bg-teal-50 text-teal-800 dark:border-teal-500/60 dark:bg-teal-950/50 dark:text-teal-300'
                      : 'border-slate-200 bg-white text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200'
                  }`}
                >
                  <User className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span className="truncate">{accountDisplayName}</span>
                </button>
                <button
                  type="button"
                  disabled={loggingOut}
                  onClick={handleLogout}
                  title="Atsijungti nuo paskyros"
                  aria-label="Atsijungti nuo paskyros"
                  className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 hover:border-red-200 hover:bg-red-50 hover:text-red-700 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:text-red-300"
                >
                  <LogOut className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
            </header>
          )}

          {/* Optional Session/Sync Notice */}
          {bannerMsg && (
            <div
              role="status"
              className="flex items-center justify-between gap-3 border-b border-amber-200 bg-amber-50 px-6 py-2.5 text-xs font-medium text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/50 dark:text-amber-200"
            >
              <span>{bannerMsg}</span>
              <button
                type="button"
                onClick={() => setBannerMsg('')}
                aria-label="Uždaryti pranešimą"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          )}

          {/* Main Content Container */}
          <main
            className={`mx-auto w-full max-w-[1440px] flex-1 px-4 py-5 sm:px-6 md:pb-8 ${
              isStandalone ? 'pb-32' : 'pb-24'
            }`}
          >
            {activeTab === 'overview' && (
              <Suspense
                fallback={
                  <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500 dark:border-slate-800 dark:bg-slate-900">
                    Kraunama apžvalga…
                  </div>
                }
              >
                <OverviewSection
                  year={year}
                  availableYears={availableYears}
                  onYearChange={setYear}
                  periodLabel={periodLabel}
                  periodRecords={periodRecords}
                  role={role}
                  isVertical={isVertical}
                  onFilterJournal={handleOverviewFilter}
                  onPreviewDoc={openPreview}
                  onOpenMissing={() => setMissingModalOpen(true)}
                  onOpenBalance={() => setBalanceModalOpen(true)}
                  onOpenIssue={() => setIssueModal({open: true, kind: 'invoice'})}
                  onOpenDocuments={() => setActiveTab('documents')}
                />
              </Suspense>
            )}

            {activeTab === 'journal' && (
              <Suspense
                fallback={
                  <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500 dark:border-slate-800 dark:bg-slate-900">
                    Kraunamas žurnalas…
                  </div>
                }
              >
                <JournalSection
                  records={periodRecords}
                  year={year}
                  availableYears={availableYears}
                  yearRecords={yearRecords}
                  periodLabel={periodLabel}
                  role={role}
                  isVertical={isVertical}
                  typeFilter={typeFilter}
                  paymentFilter={paymentFilter}
                  searchQuery={searchQuery}
                  onTypeFilterChange={setTypeFilter}
                  onPaymentFilterChange={setPaymentFilter}
                  onSearchChange={setSearchQuery}
                  onResetFilters={() => {
                    setTypeFilter('');
                    setPaymentFilter('');
                    setSearchQuery('');
                  }}
                  onAddRecord={() =>
                    setRecordModalTarget({open: true, record: null})
                  }
                  onCreateRecurring={handleCreateRecurring}
                  onEditRecord={(rec) =>
                    setRecordModalTarget({open: true, record: rec})
                  }
                  onDeleteRecord={handleDeleteRecord}
                  onTogglePaid={handleTogglePaid}
                  onBulkMarkPaid={handleBulkMarkPaid}
                  onSetDocumentState={handleSetDocumentState}
                  onRefreshRecords={
                    cloudflareMode ? refreshCloudflare : undefined
                  }
                  isRefreshing={isRefreshing}
                  onPreviewDoc={openPreview}
                  onOpenMissing={() => setMissingModalOpen(true)}
                  onOpenIssue={() => setIssueModal({open: true, kind: 'invoice'})}
                  onOpenTax={() => setActiveTab('taxes')}
                />
              </Suspense>
            )}

            {activeTab === 'documents' && (
              <div className="space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="text-lg font-bold tracking-tight text-slate-900 dark:text-white">
                      Dokumentų studija ir Caverion šablonai
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      {COMPANY_INFO.clientName} · Sutartis{' '}
                      {COMPANY_INFO.contractNumber} ·{' '}
                      {COMPANY_INFO.projectTitle}
                    </p>
                  </div>

                  {role === 'admin' && (
                    <button
                      type="button"
                      onClick={() => setBankImportOpen(true)}
                      className="inline-flex min-h-[40px] shrink-0 items-center gap-2 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-3.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                    >
                      <Landmark className="h-4 w-4" aria-hidden="true" />
                      <span>Importuoti Luminor CSV</span>
                    </button>
                  )}
                </div>

                {/* Caverion Invoice & Act Templates */}
                <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                  <div className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
                    <div>
                      <div className="flex items-start justify-between gap-3">
                        <div>
                          <span className="font-mono text-xs font-semibold text-teal-700 dark:text-teal-400">
                            NBP-YYYY-XXX
                          </span>
                          <h3 className="mt-0.5 text-base font-bold text-slate-900 dark:text-white">
                            PVM / Sąskaitos faktūros šablonas
                          </h3>
                          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                            Automatinė eiliškumo numeracija ir Estijos atvirkštinio PVM nuostata.
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            setIssueModal({open: true, kind: 'invoice'})
                          }
                          className="inline-flex min-h-[38px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg bg-teal-700 px-3 text-xs font-semibold text-white hover:bg-teal-800"
                        >
                          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Išrašyti</span>
                        </button>
                      </div>
                      <div className="mt-4 overflow-hidden rounded-lg border border-slate-200 bg-slate-50 dark:border-slate-800 dark:bg-slate-950">
                        <img
                          src="/assets/aistudio/preview-invoice.webp"
                          alt="NORDBUILD sąskaitos faktūros šablonas"
                          loading="lazy"
                          decoding="async"
                          className="h-56 w-full object-cover object-top"
                        />
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
                    <div>
                      <div className="flex items-start justify-between gap-3">
                        <div>
                          <span className="font-mono text-xs font-semibold text-teal-700 dark:text-teal-400">
                            ADA-YYYY-MM-DD/X
                          </span>
                          <h3 className="mt-0.5 text-base font-bold text-slate-900 dark:text-white">
                            Atliktų darbų perdavimo-priėmimo aktas
                          </h3>
                          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                            Susiejamas su ataskaitinio mėnesio sąskaita ir suma žodžiais lietuviškai.
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            setIssueModal({open: true, kind: 'act'})
                          }
                          className="inline-flex min-h-[38px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg bg-[#0A192B] px-3 text-xs font-semibold text-white hover:bg-[#132C4A] dark:bg-teal-700 dark:hover:bg-teal-800"
                        >
                          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Išrašyti aktą</span>
                        </button>
                      </div>
                      <div className="mt-4 overflow-hidden rounded-lg border border-slate-200 bg-slate-50 dark:border-slate-800 dark:bg-slate-950">
                        <img
                          src="/assets/aistudio/preview-act.webp"
                          alt="NORDBUILD atliktų darbų akto šablonas"
                          loading="lazy"
                          decoding="async"
                          className="h-56 w-full object-cover object-top"
                        />
                      </div>
                    </div>
                  </div>
                </div>

                {/* Documents Archive List */}
                <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
                  <div className="flex items-center justify-between border-b border-slate-100 pb-3 dark:border-slate-800">
                    <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                      Išrašyti ir prisegti dokumentai ({docRows.length})
                    </h3>
                    <span className="text-xs text-slate-500 dark:text-slate-400">
                      {periodLabel}
                    </span>
                  </div>
                  <div className="mt-3 divide-y divide-slate-100 dark:divide-slate-800">
                    {docRows.map((row) => (
                      <div
                        key={row.id}
                        className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-1 last:pb-0"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="font-mono text-xs text-slate-500 dark:text-slate-400">
                            {row.date} · {TYPE_LABELS[row.type]}
                            {row.number ? ` · ${row.number}` : ''}
                          </div>
                          <div className="truncate text-sm font-semibold text-slate-900 dark:text-white">
                            {row.title}
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          {role === 'admin' &&
                            (row.file_key ||
                              row.file_name ||
                              row.type === 'income') && (
                              <button
                                type="button"
                                onClick={() => openPreview(row, 'file')}
                                className="min-h-[34px] rounded-lg border border-slate-200 px-3 text-xs font-medium text-teal-700 hover:bg-slate-50 dark:border-slate-700 dark:text-teal-400"
                              >
                                Peržiūrėti:{' '}
                                {fileLabelForType(row.type).toLowerCase()}
                              </button>
                            )}
                          {role === 'admin' &&
                            (row.act_name || row.type === 'act') && (
                              <button
                                type="button"
                                onClick={() => openPreview(row, 'act')}
                                className="min-h-[34px] rounded-lg border border-slate-200 px-3 text-xs font-medium text-teal-700 hover:bg-slate-50 dark:border-slate-700 dark:text-teal-400"
                              >
                                Peržiūrėti aktą
                              </button>
                            )}
                          {role === 'admin' &&
                            (row.other_name || row.bank_data) && (
                              <button
                                type="button"
                                onClick={() =>
                                  openPreview(
                                    row,
                                    row.other_name ? 'other' : 'bank'
                                  )
                                }
                                className="min-h-[34px] rounded-lg border border-slate-200 px-3 text-xs font-medium text-teal-700 hover:bg-slate-50 dark:border-slate-700 dark:text-teal-400"
                              >
                                Banko išrašas
                              </button>
                            )}
                          {role === 'admin' &&
                            ['income', 'act'].includes(row.type) &&
                            row.document_state !== 'signed' && (
                              <button
                                type="button"
                                onClick={() =>
                                  handleSetDocumentState(row.id, 'signed')
                                }
                                className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-emerald-300 bg-emerald-50 px-3 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 dark:border-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300"
                              >
                                <FileCheck2 className="h-3.5 w-3.5" aria-hidden="true" />
                                <span>Pažymėti pasirašytu</span>
                              </button>
                            )}
                        </div>
                      </div>
                    ))}
                  </div>
                </section>
              </div>
            )}

            {activeTab === 'taxes' && (
              <Suspense
                fallback={
                  <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500 dark:border-slate-800 dark:bg-slate-900">
                    Kraunama mokesčių skaičiuoklė…
                  </div>
                }
              >
                <TaxSection
                  year={year}
                  yearRecords={yearRecords}
                  forecast={forecast}
                  role={role}
                  isVertical={isVertical}
                  taxProfile={taxProfile}
                  onUpdateTaxProfile={setTaxProfile}
                />
              </Suspense>
            )}

            {activeTab === 'cabinet' && (
              <Suspense
                fallback={
                  <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500 dark:border-slate-800 dark:bg-slate-900">
                    Kraunamas kabinetas…
                  </div>
                }
              >
                <CabinetSection
                  records={records}
                  role={role}
                  userEmail={userEmail}
                  cloudflareMode={cloudflareMode}
                  employees={employees}
                  currentEmployee={currentEmployee}
                  themeMode={themeMode}
                  onThemeModeChange={setThemeMode}
                  onSwitchUser={(email, nextRole) => {
                    try {
                      sessionStorage.setItem(
                        STORAGE_KEYS.session,
                        JSON.stringify({email, role: nextRole})
                      );
                    } catch {
                      // ignore
                    }
                    setUserEmail(email);
                    setRole(nextRole);
                  }}
                  onToggleEmployeeIssue={handleToggleEmployeeIssue}
                  onRestoreBackup={handleRestoreBackup}
                  onResetDemoData={() => setRecords(SEED_RECORDS)}
                  onPrintReport={() => window.print()}
                  onLogout={handleLogout}
                  loggingOut={loggingOut}
                />
              </Suspense>
            )}
          </main>
        </div>
      </div>

      {/* Mobile Offline Indicator */}
      {isVertical && <SyncStatusBadge cloudflareMode={cloudflareMode} />}

      {/* Mobile Bottom Navigation Bar */}
      {isVertical && (
        <nav
          aria-label="Mobilioji navigacija"
          className={`no-print fixed inset-x-2.5 bottom-0.5 z-40 grid grid-cols-5 items-center rounded-2xl border border-slate-200/90 bg-white/95 px-2 pt-1.5 shadow-xl backdrop-blur-md dark:border-slate-800 dark:bg-slate-900/95 ${
            isStandalone
              ? 'pb-[max(0.5rem,calc(env(safe-area-inset-bottom)-0.65rem))]'
              : 'pb-[max(0.375rem,env(safe-area-inset-bottom))]'
          }`}
        >
          <button
            type="button"
            onClick={() => setActiveTab('overview')}
            className={`flex min-h-[44px] flex-col items-center justify-center gap-0.5 rounded-xl text-[11px] font-medium ${
              activeTab === 'overview'
                ? 'text-teal-700 dark:text-teal-400'
                : 'text-slate-500 dark:text-slate-400'
            }`}
          >
            <LayoutDashboard className="h-4 w-4" aria-hidden="true" />
            <span>Apžvalga</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('journal')}
            className={`flex min-h-[44px] flex-col items-center justify-center gap-0.5 rounded-xl text-[11px] font-medium ${
              activeTab === 'journal'
                ? 'text-teal-700 dark:text-teal-400'
                : 'text-slate-500 dark:text-slate-400'
            }`}
          >
            <ListOrdered className="h-4 w-4" aria-hidden="true" />
            <span>Žurnalas</span>
          </button>

          <button
            type="button"
            onClick={() =>
              role === 'admin'
                ? setRecordModalTarget({open: true, record: null})
                : setIssueModal({open: true, kind: 'invoice'})
            }
            className="mx-auto flex h-11 w-11 items-center justify-center rounded-xl bg-teal-700 text-white shadow-sm hover:bg-teal-800"
            aria-label={
              role === 'admin'
                ? 'Naujas įrašas į žurnalą'
                : 'Išrašyti dokumentą'
            }
            title={
              role === 'admin'
                ? 'Naujas įrašas į žurnalą'
                : 'Išrašyti dokumentą'
            }
          >
            <Plus className="h-5 w-5" aria-hidden="true" />
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('taxes')}
            className={`flex min-h-[44px] flex-col items-center justify-center gap-0.5 rounded-xl text-[11px] font-medium ${
              activeTab === 'taxes'
                ? 'text-teal-700 dark:text-teal-400'
                : 'text-slate-500 dark:text-slate-400'
            }`}
          >
            <Calculator className="h-4 w-4" aria-hidden="true" />
            <span>Mokesčiai</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('cabinet')}
            className={`flex min-h-[44px] flex-col items-center justify-center gap-0.5 rounded-xl text-[11px] font-medium ${
              activeTab === 'cabinet'
                ? 'text-teal-700 dark:text-teal-400'
                : 'text-slate-500 dark:text-slate-400'
            }`}
          >
            <Briefcase className="h-4 w-4" aria-hidden="true" />
            <span>Kabinetas</span>
          </button>
        </nav>
      )}

      {/* Lazy-Loaded Modals */}
      <Suspense fallback={null}>
        {recordModalTarget.open && (
          <RecordModal
            record={recordModalTarget.record}
            role={role}
            isVertical={isVertical}
            cloudflareMode={cloudflareMode}
            onClose={() => setRecordModalTarget({open: false, record: null})}
            onPreviewAttachment={openPreview}
            onSave={handleSaveRecord}
          />
        )}

        {issueModal.open && (
          <IssueDocumentModal
            records={records}
            role={role}
            currentEmployee={currentEmployee}
            isVertical={isVertical}
            cloudflareMode={cloudflareMode}
            initialKind={issueModal.kind}
            onClose={() => setIssueModal({open: false, kind: 'invoice'})}
            onIssueRecord={(rec) => setRecords((prev) => [rec, ...prev])}
            onCloudflareIssued={async () => {
              await refreshCloudflare(false);
            }}
          />
        )}

        {bankImportOpen && (
          <BankImportModal
            records={records}
            isVertical={isVertical}
            onClose={() => setBankImportOpen(false)}
            onImport={handleBankImport}
          />
        )}

        {balanceModalOpen && (
          <BalanceDetailsModal
            summary={summary}
            periodLabel={periodLabel}
            onClose={() => setBalanceModalOpen(false)}
          />
        )}

        {missingModalOpen && (
          <MissingDocsModal
            items={missingDocs}
            role={role}
            onClose={() => setMissingModalOpen(false)}
            onEditRecord={(rec) =>
              setRecordModalTarget({open: true, record: rec})
            }
          />
        )}

        {previewTarget && (
          <DocumentPreviewModal
            record={previewTarget.record}
            kind={previewTarget.kind}
            role={role}
            cloudflareMode={cloudflareMode}
            localFile={previewTarget.localFile}
            onClose={() => setPreviewTarget(null)}
            onUpdateDocDetails={handleUpdateDocDetails}
          />
        )}
      </Suspense>

      {/* Offline Status Toast */}
      <OfflineIndicator />

      {/* Clean Printable Accounting Report (only visible in print/PDF) */}
      <section id="print-report" className="hidden print:block print:p-6">
        <div className="mb-6 flex items-start justify-between border-b border-slate-300 pb-4">
          <div>
            <h1 className="text-xl font-bold text-slate-900">
              {COMPANY_INFO.name} · Apskaitos ataskaita ({periodLabel})
            </h1>
            <p className="text-xs text-slate-600">
              Sugeneruota {todayVilnius()}
            </p>
          </div>
          <div className="text-right font-sans text-xs text-slate-600 tabular-nums">
            <div>Pajamos (apmokėtos): {formatEur(summary.received)}</div>
            <div>Išlaidos ir atlygis: {formatEur(summary.expense)}</div>
            <div className="font-bold text-slate-900">
              Balansas: {formatEur(summary.balance)}
            </div>
          </div>
        </div>

        <table className="w-full border-collapse text-left text-xs">
          <thead>
            <tr className="border-b border-slate-300 font-semibold text-slate-700">
              <th className="py-2 pr-3">Data</th>
              <th className="py-2 pr-3">Tipas</th>
              <th className="py-2 pr-3">Numeris</th>
              <th className="py-2 pr-3">Partneris / Aprašymas</th>
              <th className="py-2 pr-3">Apmokėjimas</th>
              <th className="py-2 text-right">Suma</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200">
            {periodRecords.map((r) => (
              <tr key={r.id}>
                <td className="py-1.5 pr-3 font-mono">{r.date}</td>
                <td className="py-1.5 pr-3">{TYPE_LABELS[r.type]}</td>
                <td className="py-1.5 pr-3 font-mono">{r.number || '—'}</td>
                <td className="py-1.5 pr-3">{r.title}</td>
                <td className="py-1.5 pr-3">
                  {r.paid ? 'Apmokėta' : 'Neapmokėta'}
                </td>
                <td className="py-1.5 text-right font-sans tabular-nums">
                  {formatEur(r.amount)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </div>
  );
}
