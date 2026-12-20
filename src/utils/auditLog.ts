export interface AuditLogEntry {
  id: string;
  actor: string;
  action: string;
  target: string;
  detail?: string;
  createdAt: string;
}

const STORAGE_KEY = 'nb-v14-audit-log';
const MAX_LOCAL_ENTRIES = 120;

export function loadLocalAuditLog(): AuditLogEntry[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function appendLocalAuditLog(
  entry: Omit<AuditLogEntry, 'id' | 'createdAt'>
): AuditLogEntry[] {
  const next: AuditLogEntry = {
    ...entry,
    id:
      typeof crypto !== 'undefined' && crypto.randomUUID
        ? crypto.randomUUID()
        : `aud-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    createdAt: new Date().toISOString(),
  };
  const updated = [next, ...loadLocalAuditLog()].slice(0, MAX_LOCAL_ENTRIES);
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(updated));
  } catch {
    // Ignore storage quota failures
  }
  return updated;
}

export async function fetchAuditLog(
  cloudflareMode: boolean
): Promise<AuditLogEntry[]> {
  if (!cloudflareMode) return loadLocalAuditLog();
  try {
    const res = await fetch('/api/audit-log', {
      credentials: 'same-origin',
      cache: 'no-store',
    });
    if (!res.ok) return loadLocalAuditLog();
    const data = await res.json();
    const list = Array.isArray(data?.entries) ? data.entries : [];
    return list.map((row: Record<string, unknown>) => ({
      id: String(row.id ?? ''),
      actor: String(row.actor ?? ''),
      action: String(row.action ?? ''),
      target: String(row.target ?? ''),
      detail: row.detail ? String(row.detail) : undefined,
      createdAt: String(row.created_at ?? row.createdAt ?? ''),
    }));
  } catch {
    return loadLocalAuditLog();
  }
}
