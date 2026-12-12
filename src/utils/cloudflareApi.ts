import type {
  AccountingRecord,
  BankCsvRow,
  DocumentState,
  UserRole,
} from '../types/accounting';
import {
  decryptVaultBytesIfNeeded,
  detectMimeTypeFromBytes,
  VaultLockedError,
} from './vaultCrypto';

export {VaultLockedError};

export class CloudflareAuthError extends Error {
  constructor(message = 'Sesija pasibaigė. Prisijunkite iš naujo.') {
    super(message);
    this.name = 'CloudflareAuthError';
  }
}

export class CloudflareNotFoundError extends Error {
  constructor(message = 'Failas nerastas.') {
    super(message);
    this.name = 'CloudflareNotFoundError';
  }
}

export interface BootstrapPayload {
  user: {email: string; role: UserRole};
  records: AccountingRecord[];
  permission?: {allowed: boolean; reason: string | null};
  users?: Array<{
    email: string;
    canIssue: boolean;
    pauseReason: string | null;
  }>;
}

function normalizeRecord(raw: Record<string, unknown>): AccountingRecord {
  return {
    ...(raw as unknown as AccountingRecord),
    paid: Boolean(raw.paid),
    bank_data: Boolean(raw.bank_data),
    document_state: (typeof raw.document_state === 'string'
      ? raw.document_state
      : '') as DocumentState,
  };
}

async function readErrorText(res: Response, fallback: string): Promise<string> {
  if ((res.headers.get('content-type') || '').includes('application/json')) {
    try {
      const data = (await res.json()) as {error?: string};
      if (data?.error) return data.error;
    } catch {
      // ignore json parse failure
    }
  }
  return `${fallback} (${res.status})`;
}

async function apiFetch(url: string, init: RequestInit = {}): Promise<Response> {
  const res = await fetch(url, {
    credentials: 'same-origin',
    cache: 'no-store',
    ...init,
  });
  if (res.status === 401) {
    throw new CloudflareAuthError();
  }
  return res;
}

export async function fetchBootstrap(): Promise<BootstrapPayload | null> {
  let res: Response;
  try {
    res = await fetch('/api/bootstrap', {
      credentials: 'same-origin',
      cache: 'no-store',
    });
  } catch {
    return null;
  }
  if (res.status === 401) throw new CloudflareAuthError();
  const ctype = res.headers.get('content-type') || '';
  if (!res.ok || !ctype.includes('application/json')) {
    return null;
  }
  const data = (await res.json()) as {
    user?: {email?: string; role?: string};
    records?: Record<string, unknown>[];
    permission?: {allowed?: boolean; reason?: string | null};
    users?: Array<{
      email: string;
      documentPermission?: {allowed?: boolean; reason?: string | null};
    }>;
  };
  if (!data?.user?.email || !Array.isArray(data.records)) {
    return null;
  }
  return {
    user: {
      email: data.user.email,
      role: data.user.role === 'admin' ? 'admin' : 'viewer',
    },
    records: data.records.map(normalizeRecord),
    permission: data.permission
      ? {
          allowed: Boolean(data.permission.allowed),
          reason: data.permission.reason || null,
        }
      : undefined,
    users: Array.isArray(data.users)
      ? data.users.map((u) => ({
          email: u.email,
          canIssue: Boolean(u.documentPermission?.allowed),
          pauseReason: u.documentPermission?.reason || null,
        }))
      : undefined,
  };
}

export async function saveCloudflareRecord(
  record: AccountingRecord,
  isUpdate: boolean,
  expectedUpdatedAt?: string
): Promise<{
  id: string;
  updated_at: string;
  document_state: string | null;
}> {
  const res = await apiFetch(
    isUpdate ? `/api/records/${encodeURIComponent(record.id)}` : '/api/records',
    {
      method: isUpdate ? 'PUT' : 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({
        request_id: crypto.randomUUID(),
        type: record.type,
        date: record.date,
        due_date: record.due_date || '',
        title: record.title,
        number: record.number,
        amount: record.amount,
        vat: record.vat,
        paid: record.paid ? 1 : 0,
        document_state: record.document_state || null,
        expected_updated_at:
          (isUpdate && (expectedUpdatedAt || record.updated_at)) || undefined,
      }),
    }
  );
  if (!res.ok) throw new Error(await readErrorText(res, 'Nepavyko išsaugoti įrašo'));
  const json = (await res.json()) as {
    id?: string;
    updated_at?: string;
    document_state?: string | null;
  };
  return {
    id: json.id || record.id,
    updated_at: json.updated_at || record.updated_at || new Date().toISOString(),
    document_state: json.document_state ?? null,
  };
}

export async function deleteCloudflareRecord(id: string): Promise<void> {
  const res = await apiFetch(`/api/records/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
  if (!res.ok) throw new Error(await readErrorText(res, 'Nepavyko ištrinti įrašo'));
}

export async function setCloudflareDocumentState(
  id: string,
  state: DocumentState
): Promise<void> {
  const res = await apiFetch(`/api/state/${encodeURIComponent(id)}`, {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({state: state || null}),
  });
  if (!res.ok) {
    throw new Error(await readErrorText(res, 'Nepavyko pakeisti dokumento būsenos'));
  }
}

export async function uploadCloudflareAttachment(
  id: string,
  kind: 'file' | 'act' | 'other',
  file: File,
  expectedUpdatedAt?: string,
  docDate?: string,
  docNumber?: string
): Promise<{updated_at?: string}> {
  const form = new FormData();
  form.append('file', file);
  if (expectedUpdatedAt) form.set('expected_updated_at', expectedUpdatedAt);
  if (docDate) form.set('document_date', docDate);
  if (docNumber) form.set('document_number', docNumber);
  const res = await apiFetch(
    `/api/records/${encodeURIComponent(id)}/${encodeURIComponent(kind)}`,
    {
      method: 'POST',
      body: form,
    }
  );
  if (!res.ok) throw new Error(await readErrorText(res, 'Nepavyko įkelti priedo'));
  return (await res.json()) as {updated_at?: string};
}

export async function deleteCloudflareAttachment(
  id: string,
  kind: 'file' | 'act' | 'other',
  expectedUpdatedAt?: string
): Promise<{updated_at?: string; document_state?: string}> {
  const headers: Record<string, string> = {};
  if (expectedUpdatedAt) headers['X-Record-Version'] = expectedUpdatedAt;
  const res = await apiFetch(
    `/api/records/${encodeURIComponent(id)}/${encodeURIComponent(kind)}`,
    {
      method: 'DELETE',
      headers,
    }
  );
  if (!res.ok) throw new Error(await readErrorText(res, 'Nepavyko pašalinti priedo'));
  return (await res.json()) as {updated_at?: string; document_state?: string};
}

export async function fetchCloudflareAttachment(
  id: string,
  kind: 'file' | 'act' | 'other' | 'bank'
): Promise<{
  blob: Blob;
  filename: string;
  mimeType: string;
  isEncryptedVault: boolean;
}> {
  const res = await apiFetch(
    `/api/records/${encodeURIComponent(id)}/${encodeURIComponent(kind)}`
  );
  if (res.status === 404) {
    throw new CloudflareNotFoundError(await readErrorText(res, 'Failas nerastas'));
  }
  if (!res.ok) {
    throw new Error(await readErrorText(res, 'Nepavyko atsisiųsti failo'));
  }
  const disp = res.headers.get('content-disposition') || '';
  const match = disp.match(/filename\*=UTF-8''([^;]+)/i);
  let filename = match
    ? decodeURIComponent(match[1])
    : kind === 'bank'
      ? 'banko-duomenys.json'
      : `${kind}.pdf`;
  const rawBytes = new Uint8Array(await res.arrayBuffer());
  const {bytes: plainBytes, wasEncrypted} = await decryptVaultBytesIfNeeded(rawBytes);

  const detected = detectMimeTypeFromBytes(plainBytes, filename);
  if (detected.ext && !filename.toLowerCase().endsWith(`.${detected.ext}`)) {
    if (/\.[a-z0-9]{1,8}$/i.test(filename)) {
      if (detected.ext !== 'jpg' || !/\.jpe?g$/i.test(filename)) {
        filename = filename.replace(/\.[a-z0-9]{1,8}$/i, `.${detected.ext}`);
      }
    } else {
      filename = `${filename}.${detected.ext}`;
    }
  }

  const mimeType =
    detected.mimeType !== 'application/octet-stream'
      ? detected.mimeType
      : res.headers.get('content-type') || 'application/octet-stream';

  const safeCopy = new Uint8Array(plainBytes.byteLength);
  safeCopy.set(plainBytes);

  return {
    blob: new Blob([safeCopy], {type: mimeType}),
    filename,
    mimeType,
    isEncryptedVault: wasEncrypted,
  };
}

export async function updateCloudflareDocDetails(
  id: string,
  kind: 'file' | 'act',
  date: string,
  number: string
): Promise<void> {
  const res = await apiFetch(
    `/api/document-details/${encodeURIComponent(id)}/${encodeURIComponent(kind)}`,
    {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({date, number}),
  });
  if (!res.ok) {
    throw new Error(await readErrorText(res, 'Nepavyko atnaujinti dokumento duomenų'));
  }
}

export async function fetchCloudflareIssueDefault(
  kind: 'invoice' | 'act',
  date: string
): Promise<{seq: number; amount?: number}> {
  const res = await apiFetch(
    `/api/issue-default?kind=${encodeURIComponent(kind)}&date=${encodeURIComponent(date)}`
  );
  if (!res.ok) {
    throw new Error(await readErrorText(res, 'Nepavyko gauti dokumento numerio'));
  }
  return (await res.json()) as {seq: number; amount?: number};
}

export async function issueCloudflareDocument(params: {
  kind: 'invoice' | 'act';
  date: string;
  amount: number;
  sequence: number;
  periodFrom: string;
  periodTo: string;
  invoiceId?: string | null;
}): Promise<void> {
  const res = await apiFetch('/api/issue-number', {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({
      token: crypto.randomUUID(),
      kind: params.kind,
      date: params.date,
      amount: params.amount,
      sequence: params.sequence,
      periodFrom: params.periodFrom,
      periodTo: params.periodTo,
      invoiceId: params.invoiceId || undefined,
    }),
  });
  if (!res.ok) throw new Error(await readErrorText(res, 'Nepavyko išrašyti dokumento'));
}

export async function importBankRowToCloudflare(
  row: BankCsvRow,
  targetId: string
): Promise<{skipped: boolean; reconciled: boolean}> {
  const raw = {
    ...row.raw,
    'Operacijos eilutė (identifikatorius)':
      row.raw?.['Operacijos eilutė (identifikatorius)'] || row.ref,
  };
  const res = await apiFetch('/api/bank-import', {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({
      record: {
        type: row.type || (row.direction === 'C' ? 'bank_in' : 'bank_out'),
        date: row.date,
        title: `${row.party}${row.purpose ? ` · ${row.purpose.slice(0, 60)}` : ''}`,
        number: row.refdoc || row.ref || '',
        amount: row.sum,
        vat: 0,
        paid: true,
      },
      raw,
      targetId: targetId === 'new' ? null : targetId,
      confirmNew: targetId === 'new',
    }),
  });
  if (!res.ok) {
    const msg = await readErrorText(res, 'Nepavyko importuoti banko operacijos');
    if (msg.includes('jau importuota')) return {skipped: true, reconciled: false};
    throw new Error(msg);
  }
  const data = (await res.json()) as {reconciled?: boolean};
  return {skipped: false, reconciled: Boolean(data.reconciled)};
}

export async function setCloudflareEmployeePermission(
  email: string,
  allowed: boolean
): Promise<{allowed: boolean; reason: string | null}> {
  const res = await apiFetch('/auth/document-permission', {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({email, allowed}),
  });
  if (!res.ok) {
    throw new Error(await readErrorText(res, 'Nepavyko pakeisti darbuotojo leidimo'));
  }
  const data = (await res.json()) as {
    permission?: {allowed?: boolean; reason?: string | null};
  };
  return {
    allowed:
      typeof data.permission?.allowed === 'boolean'
        ? data.permission.allowed
        : allowed,
    reason: data.permission?.reason || null,
  };
}

export async function logoutCloudflare(): Promise<void> {
  const res = await fetch('/auth/logout', {
    method: 'POST',
    credentials: 'same-origin',
    cache: 'no-store',
    headers: {'Content-Type': 'application/json'},
    body: '{}',
  });
  if (!res.ok) throw new Error(await readErrorText(res, 'Nepavyko atsijungti'));
}

export type CloudflareLoginResult =
  | {status: 'ok'}
  | {status: 'totp_required'; challenge: string}
  | {status: 'no_backend'};

export async function loginCloudflare(
  email: string,
  password: string
): Promise<CloudflareLoginResult> {
  let res: Response;
  try {
    res = await fetch('/auth/login', {
      method: 'POST',
      credentials: 'same-origin',
      cache: 'no-store',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({email, password}),
    });
  } catch {
    return {status: 'no_backend'};
  }

  const ctype = res.headers.get('content-type') || '';
  if (res.status === 404 || !ctype.includes('application/json')) {
    return {status: 'no_backend'};
  }

  const data = (await res.json()) as {
    ok?: boolean;
    totp_required?: boolean;
    challenge?: string;
    error?: string;
  };
  if (!res.ok) {
    throw new Error(data.error || 'Neteisingas el. paštas arba slaptažodis.');
  }
  if (data.totp_required && data.challenge) {
    return {status: 'totp_required', challenge: data.challenge};
  }
  return {status: 'ok'};
}

export async function verifyTotpCloudflare(
  challenge: string,
  code: string
): Promise<void> {
  const res = await fetch('/auth/totp/verify', {
    method: 'POST',
    credentials: 'same-origin',
    cache: 'no-store',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({challenge, code}),
  });
  if (!res.ok) {
    throw new Error(await readErrorText(res, 'Neteisingas patvirtinimo kodas'));
  }
}

export async function forgotPasswordCloudflare(
  email: string
): Promise<{noBackend?: boolean; message: string}> {
  let res: Response;
  try {
    res = await fetch('/auth/forgot', {
      method: 'POST',
      credentials: 'same-origin',
      cache: 'no-store',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({email}),
    });
  } catch {
    return {
      noBackend: true,
      message: 'Vietinėje versijoje slaptažodžio keitimas nereikalingas.',
    };
  }
  const ctype = res.headers.get('content-type') || '';
  if (res.status === 404 || !ctype.includes('application/json')) {
    return {
      noBackend: true,
      message: 'Vietinėje versijoje slaptažodžio keitimas nereikalingas.',
    };
  }
  const data = (await res.json()) as {message?: string; error?: string};
  if (!res.ok) {
    throw new Error(data.error || 'Nepavyko išsiųsti atkūrimo nuorodos.');
  }
  return {
    message:
      data.message ||
      'Jeigu paskyra yra registruota, netrukus gausite atkūrimo laišką.',
  };
}

