export interface VaultWrap {
  salt: string;
  iv: string;
  data: string;
}

export interface VaultConfig {
  version: number;
  publicKey: JsonWebKey;
  passwordWrap: VaultWrap;
  recoveryWrap?: VaultWrap;
}

export interface VaultEnvelope {
  format: 'nordbuild-vault';
  version: 1;
  iv: string;
  key: string;
  data: string;
}

export interface VaultStateSnapshot {
  unlocked: boolean;
  hasServerVault: boolean | null;
  fingerprint: string;
  expiresAt: number;
}

export class VaultLockedError extends Error {
  constructor(
    message = 'Dokumentai yra užšifruoti seife. Pirmiausia įveskite seifo slaptafrazę, kad galėtumėte peržiūrėti arba atsisiųsti dokumentus.'
  ) {
    super(message);
    this.name = 'VaultLockedError';
  }
}

const VAULT_AAD = new TextEncoder().encode('nordbuild-document-vault:1');
const SESSION_STORAGE_KEY = 'nordbuild-vault-session-v1';
const VAULT_SESSION_TTL_MS = 15 * 60 * 1000;

const enc = new TextEncoder();
const dec = new TextDecoder();

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

function bytesToBase64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 8192) {
    s += String.fromCharCode(...bytes.subarray(i, i + 8192));
  }
  return btoa(s);
}

function base64ToBytes(b64: string): Uint8Array {
  return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
}

export function isValidVaultEnvelope(e: unknown): e is VaultEnvelope {
  if (!e || typeof e !== 'object') return false;
  const candidate = e as Partial<VaultEnvelope>;
  if (
    candidate.format !== 'nordbuild-vault' ||
    candidate.version !== 1 ||
    typeof candidate.iv !== 'string' ||
    typeof candidate.key !== 'string' ||
    typeof candidate.data !== 'string'
  ) {
    return false;
  }
  try {
    return (
      base64ToBytes(candidate.iv).length === 12 &&
      base64ToBytes(candidate.key).length === 384 &&
      base64ToBytes(candidate.data).length >= 16
    );
  } catch {
    return false;
  }
}

export function parseVaultEnvelopeFromBytes(
  bytes: Uint8Array
): VaultEnvelope | null {
  if (bytes.byteLength < 32 || bytes.byteLength > 24 * 1024 * 1024) {
    return null;
  }
  const head = dec.decode(bytes.subarray(0, Math.min(256, bytes.byteLength))).trimStart();
  if (!head.startsWith('{') || !head.includes('nordbuild-vault')) {
    return null;
  }
  try {
    const parsed = JSON.parse(dec.decode(bytes)) as unknown;
    return isValidVaultEnvelope(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

async function deriveWrappingKey(
  secret: string,
  salt: Uint8Array,
  uses: KeyUsage[]
): Promise<CryptoKey> {
  const material = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    'PBKDF2',
    false,
    ['deriveKey']
  );
  return crypto.subtle.deriveKey(
    {name: 'PBKDF2', hash: 'SHA-256', salt: toArrayBuffer(salt), iterations: 600000},
    material,
    {name: 'AES-GCM', length: 256},
    false,
    uses
  );
}

async function wrapJsonData(data: unknown, secret: string): Promise<VaultWrap> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveWrappingKey(secret, salt, ['encrypt']);
  const cipher = await crypto.subtle.encrypt(
    {name: 'AES-GCM', iv: toArrayBuffer(iv)},
    key,
    enc.encode(JSON.stringify(data))
  );
  return {
    salt: bytesToBase64(salt),
    iv: bytesToBase64(iv),
    data: bytesToBase64(new Uint8Array(cipher)),
  };
}

async function unwrapJsonData<T = JsonWebKey>(
  wrapObj: VaultWrap,
  secret: string
): Promise<T> {
  const salt = base64ToBytes(wrapObj.salt);
  const iv = base64ToBytes(wrapObj.iv);
  const cipher = base64ToBytes(wrapObj.data);
  const key = await deriveWrappingKey(secret, salt, ['decrypt']);
  const raw = await crypto.subtle.decrypt(
    {name: 'AES-GCM', iv: toArrayBuffer(iv)},
    key,
    toArrayBuffer(cipher)
  );
  return JSON.parse(dec.decode(raw)) as T;
}

async function importPrivateKeyJwk(jwk: JsonWebKey): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    'jwk',
    jwk,
    {name: 'RSA-OAEP', hash: 'SHA-256'},
    false,
    ['decrypt']
  );
}

export async function openVaultEnvelope(
  envelope: VaultEnvelope,
  privateKey: CryptoKey
): Promise<Uint8Array> {
  if (!isValidVaultEnvelope(envelope)) {
    throw new Error('Netinkamas šifruoto dokumento formatas.');
  }
  const rawAesKey = await crypto.subtle.decrypt(
    {name: 'RSA-OAEP'},
    privateKey,
    toArrayBuffer(base64ToBytes(envelope.key))
  );
  const aesKey = await crypto.subtle.importKey(
    'raw',
    rawAesKey,
    'AES-GCM',
    false,
    ['decrypt']
  );
  const plain = await crypto.subtle.decrypt(
    {
      name: 'AES-GCM',
      iv: toArrayBuffer(base64ToBytes(envelope.iv)),
      additionalData: VAULT_AAD,
    },
    aesKey,
    toArrayBuffer(base64ToBytes(envelope.data))
  );
  return new Uint8Array(plain);
}

async function computeFingerprint(source: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', enc.encode(source));
  return Array.from(new Uint8Array(digest))
    .slice(0, 6)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
    .toUpperCase();
}

/* -------------------------------------------------------------------------- */
/* In-Memory & 15-Minute Tab Session Vault State                              */
/* -------------------------------------------------------------------------- */

let activePrivateKey: CryptoKey | null = null;
let activeHasServerVault: boolean | null = null;
let activeFingerprint = '';
let activeExpiresAt = 0;

const listeners = new Set<() => void>();

function notifyListeners(): void {
  for (const listener of listeners) {
    try {
      listener();
    } catch {
      // ignore listener errors
    }
  }
}

export function subscribeVaultState(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getVaultStateSnapshot(): VaultStateSnapshot {
  const alive =
    activeExpiresAt > Date.now() &&
    (activePrivateKey !== null || activeHasServerVault === false);
  if (!alive && activeExpiresAt !== 0) {
    activePrivateKey = null;
    activeFingerprint = '';
    activeExpiresAt = 0;
  }
  return {
    unlocked: alive,
    hasServerVault: activeHasServerVault,
    fingerprint: alive ? activeFingerprint : '',
    expiresAt: alive ? activeExpiresAt : 0,
  };
}

export function isVaultUnlocked(): boolean {
  return getVaultStateSnapshot().unlocked;
}

export function lockVault(): void {
  activePrivateKey = null;
  activeFingerprint = '';
  activeExpiresAt = 0;
  try {
    sessionStorage.removeItem(SESSION_STORAGE_KEY);
  } catch {
    // ignore storage errors
  }
  notifyListeners();
}

export async function fetchVaultConfig(): Promise<{
  available: boolean;
  config: VaultConfig | null;
}> {
  try {
    const res = await fetch('/api/vault/config', {
      credentials: 'same-origin',
      cache: 'no-store',
    });
    const ctype = res.headers.get('content-type') || '';
    if (!res.ok || !ctype.includes('application/json')) {
      return {available: false, config: null};
    }
    const data = (await res.json()) as {config?: VaultConfig | null};
    const cfg = data?.config ?? null;
    activeHasServerVault = Boolean(cfg);
    return {available: true, config: cfg};
  } catch {
    return {available: false, config: null};
  }
}

async function fetchVaultSessionSecret(): Promise<string | null> {
  try {
    const res = await fetch('/api/vault/session', {
      credentials: 'same-origin',
      cache: 'no-store',
    });
    const ctype = res.headers.get('content-type') || '';
    if (!res.ok || !ctype.includes('application/json')) return null;
    const data = (await res.json()) as {secret?: string};
    return typeof data?.secret === 'string' && data.secret.length >= 16
      ? data.secret
      : null;
  } catch {
    return null;
  }
}

export async function restoreVaultSession(): Promise<VaultStateSnapshot> {
  const current = getVaultStateSnapshot();
  if (current.unlocked && activePrivateKey) {
    return current;
  }

  const {available, config} = await fetchVaultConfig();
  if (!available) {
    activeHasServerVault = false;
    notifyListeners();
    return getVaultStateSnapshot();
  }
  if (!config) {
    activeHasServerVault = false;
    notifyListeners();
    return getVaultStateSnapshot();
  }

  activeHasServerVault = true;
  try {
    const raw = sessionStorage.getItem(SESSION_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as {
        wrap?: VaultWrap;
        fingerprint?: string;
        expiresAt?: number;
      };
      if (
        parsed?.wrap &&
        typeof parsed.expiresAt === 'number' &&
        parsed.expiresAt > Date.now()
      ) {
        const sessionSecret = await fetchVaultSessionSecret();
        if (sessionSecret) {
          const jwk = await unwrapJsonData<JsonWebKey>(parsed.wrap, sessionSecret);
          activePrivateKey = await importPrivateKeyJwk(jwk);
          activeFingerprint =
            parsed.fingerprint ||
            (await computeFingerprint(config.publicKey?.n || JSON.stringify(jwk)));
          activeExpiresAt = parsed.expiresAt;
          notifyListeners();
          return getVaultStateSnapshot();
        }
      }
      sessionStorage.removeItem(SESSION_STORAGE_KEY);
    }
  } catch {
    try {
      sessionStorage.removeItem(SESSION_STORAGE_KEY);
    } catch {
      // ignore
    }
  }

  notifyListeners();
  return getVaultStateSnapshot();
}

export async function unlockVault(
  passphrase: string
): Promise<VaultStateSnapshot> {
  const rawPass = passphrase;
  const trimmedPass = passphrase.trim();
  if (trimmedPass.length < 4) {
    throw new Error('Įveskite seifo slaptafrazę arba atkūrimo raktą.');
  }

  const {available, config} = await fetchVaultConfig();
  if (available && config) {
    activeHasServerVault = true;
    let jwk: JsonWebKey | null = null;
    const candidates = [
      {wrap: config.passwordWrap, secret: rawPass},
      ...(trimmedPass !== rawPass
        ? [{wrap: config.passwordWrap, secret: trimmedPass}]
        : []),
      ...(config.recoveryWrap
        ? [
            {wrap: config.recoveryWrap, secret: trimmedPass},
            {wrap: config.recoveryWrap, secret: trimmedPass.toUpperCase()},
          ]
        : []),
    ];

    for (const candidate of candidates) {
      if (!candidate.wrap) continue;
      try {
        jwk = await unwrapJsonData<JsonWebKey>(candidate.wrap, candidate.secret);
        break;
      } catch {
        // try next candidate
      }
    }

    if (!jwk) {
      throw new Error('Neteisinga seifo slaptafrazė arba atkūrimo raktas.');
    }

    const privateKey = await importPrivateKeyJwk(jwk);
    const fingerprint = await computeFingerprint(
      config.publicKey?.n || JSON.stringify(jwk)
    );
    const expiresAt = Date.now() + VAULT_SESSION_TTL_MS;

    activePrivateKey = privateKey;
    activeFingerprint = fingerprint;
    activeExpiresAt = expiresAt;

    // Persist wrapped key in sessionStorage for 15 minutes
    try {
      const sessionSecret = await fetchVaultSessionSecret();
      if (sessionSecret) {
        const wrap = await wrapJsonData(jwk, sessionSecret);
        sessionStorage.setItem(
          SESSION_STORAGE_KEY,
          JSON.stringify({wrap, fingerprint, expiresAt})
        );
      }
    } catch {
      // in-memory unlock remains valid even if sessionStorage fails
    }

    notifyListeners();
    return getVaultStateSnapshot();
  }

  // Local demo / non-vault fallback verification
  if (trimmedPass.length < 6) {
    throw new Error('Slaptafrazė turi būti bent 6 simbolių ilgio.');
  }
  activeHasServerVault = false;
  const baseKey = await crypto.subtle.importKey(
    'raw',
    enc.encode(rawPass),
    'PBKDF2',
    false,
    ['deriveKey']
  );
  const aesKey = await crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: enc.encode('nordbuild-vault-salt'),
      iterations: 100000,
      hash: 'SHA-256',
    },
    baseKey,
    {name: 'AES-GCM', length: 256},
    true,
    ['encrypt', 'decrypt']
  );
  const exported = await crypto.subtle.exportKey('raw', aesKey);
  const digest = await crypto.subtle.digest('SHA-256', exported);
  activeFingerprint = Array.from(new Uint8Array(digest))
    .slice(0, 6)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
    .toUpperCase();
  activeExpiresAt = Date.now() + VAULT_SESSION_TTL_MS;
  notifyListeners();
  return getVaultStateSnapshot();
}

export async function decryptVaultBytesIfNeeded(
  bytes: Uint8Array
): Promise<{bytes: Uint8Array; wasEncrypted: boolean}> {
  const envelope = parseVaultEnvelopeFromBytes(bytes);
  if (!envelope) {
    return {bytes, wasEncrypted: false};
  }

  if (!activePrivateKey || activeExpiresAt <= Date.now()) {
    await restoreVaultSession();
  }
  if (!activePrivateKey || activeExpiresAt <= Date.now()) {
    throw new VaultLockedError();
  }

  const decrypted = await openVaultEnvelope(envelope, activePrivateKey);
  return {bytes: decrypted, wasEncrypted: true};
}

export function detectMimeTypeFromBytes(
  bytes: Uint8Array,
  fallbackFilename?: string
): {mimeType: string; ext: string | null} {
  const pdfLimit = Math.min(bytes.length - 5, 512);
  for (let i = 0; i <= pdfLimit; i++) {
    if (
      bytes[i] === 0x25 &&
      bytes[i + 1] === 0x50 &&
      bytes[i + 2] === 0x44 &&
      bytes[i + 3] === 0x46 &&
      bytes[i + 4] === 0x2d
    ) {
      return {mimeType: 'application/pdf', ext: 'pdf'};
    }
  }
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return {mimeType: 'image/png', ext: 'png'};
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return {mimeType: 'image/jpeg', ext: 'jpg'};
  }
  const lower = (fallbackFilename || '').toLowerCase();
  if (lower.endsWith('.pdf')) return {mimeType: 'application/pdf', ext: 'pdf'};
  if (lower.endsWith('.png')) return {mimeType: 'image/png', ext: 'png'};
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) {
    return {mimeType: 'image/jpeg', ext: 'jpg'};
  }
  if (lower.endsWith('.json')) {
    return {mimeType: 'application/json', ext: 'json'};
  }
  const head = dec
    .decode(bytes.subarray(0, Math.min(64, bytes.byteLength)))
    .trimStart();
  if (head.startsWith('{') || head.startsWith('[')) {
    try {
      JSON.parse(dec.decode(bytes));
      return {mimeType: 'application/json', ext: 'json'};
    } catch {
      // not valid json
    }
  }
  return {mimeType: 'application/octet-stream', ext: null};
}
