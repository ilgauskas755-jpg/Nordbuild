import {COMPANY_INFO} from '../data/seedData';
import type {UserRole} from '../types/accounting';

export interface PasskeySummary {
  id: string;
  createdAt: number;
  lastUsedAt: number;
}

export interface PasskeyStatus {
  backend: boolean;
  registered: boolean;
  deviceHasPasskey: boolean;
  passwordHidden: boolean;
  count: number;
}

interface LocalPasskeyRecord {
  id: string;
  email: string;
  rpId: string;
  publicJwk: JsonWebKey;
  signCount: number;
  createdAt: number;
  lastUsedAt: number;
}

const LOCAL_PASSKEY_STORAGE_KEY = 'nb-v14-local-passkeys';
const LOCAL_PASSKEY_HIDE_KEY = 'nb-v14-local-passkey-hide-password';
const PASSKEY_STATUS_CACHE_KEY = 'nb-v14-passkey-status-cache';
const DEVICE_PASSKEY_HOST_KEY = 'nb-v14-device-passkey-host';
const enc = new TextEncoder();
const dec = new TextDecoder('utf-8', {fatal: true});

function hasDevicePasskeyForHost(): boolean {
  try {
    if (typeof window === 'undefined') return false;
    const raw = localStorage.getItem(DEVICE_PASSKEY_HOST_KEY);
    if (!raw) return false;
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) && parsed.includes(window.location.hostname);
  } catch {
    return false;
  }
}

function markDevicePasskeyForHost(present: boolean): void {
  try {
    if (typeof window === 'undefined') return;
    const host = window.location.hostname;
    const raw = localStorage.getItem(DEVICE_PASSKEY_HOST_KEY);
    const parsed = raw ? (JSON.parse(raw) as unknown) : [];
    const hosts = Array.isArray(parsed)
      ? parsed.filter((h): h is string => typeof h === 'string')
      : [];
    const next = present
      ? Array.from(new Set([...hosts, host]))
      : hosts.filter((h) => h !== host);
    localStorage.setItem(DEVICE_PASSKEY_HOST_KEY, JSON.stringify(next));
  } catch {
    // ignore storage quota errors
  }
}

function writePasskeyStatusCache(status: PasskeyStatus): void {
  try {
    localStorage.setItem(PASSKEY_STATUS_CACHE_KEY, JSON.stringify(status));
  } catch {
    // ignore storage quota errors
  }
}

export function getCachedPasskeyStatus(): PasskeyStatus | null {
  try {
    const raw = localStorage.getItem(PASSKEY_STATUS_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PasskeyStatus>;
    if (typeof parsed !== 'object' || parsed === null) return null;
    const registered = Boolean(parsed.registered);
    const deviceHasPasskey = registered && hasDevicePasskeyForHost();
    return {
      backend: Boolean(parsed.backend),
      registered,
      deviceHasPasskey,
      passwordHidden: registered && Boolean(parsed.passwordHidden),
      count: typeof parsed.count === 'number' ? parsed.count : registered ? 1 : 0,
    };
  } catch {
    return null;
  }
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

export function pkBase64UrlEncode(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 8192) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export function pkBase64UrlDecode(value: string, maxBytes = 32768): Uint8Array {
  if (
    typeof value !== 'string' ||
    !value ||
    value.length > (maxBytes * 4) / 3 + 8 ||
    !/^[A-Za-z0-9_-]+$/.test(value) ||
    value.length % 4 === 1
  ) {
    throw new Error('Neteisingas prieigos rakto formatas.');
  }
  const padded =
    value.replace(/-/g, '+').replace(/_/g, '/') +
    '='.repeat((4 - (value.length % 4)) % 4);
  const raw = atob(padded);
  const bytes = Uint8Array.from(raw, (c) => c.charCodeAt(0));
  if (bytes.length > maxBytes || pkBase64UrlEncode(bytes) !== value) {
    throw new Error('Neteisingas prieigos rakto kodavimas.');
  }
  return bytes;
}

function pkEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

function readUint32(bytes: Uint8Array, offset: number): number {
  return (
    (bytes[offset] * 0x1000000 +
      (bytes[offset + 1] << 16) +
      (bytes[offset + 2] << 8) +
      bytes[offset + 3]) >>>
    0
  );
}

// Strict, size-limited CBOR reader matching cloudflare/_worker.js
function decodeCbor(
  bytes: Uint8Array,
  offset = 0,
  depth = 0
): {value: unknown; end: number} {
  if (depth > 12 || offset >= bytes.length) {
    throw new Error('Netinkami prieigos rakto CBOR duomenys.');
  }
  let p = offset;
  const first = bytes[p++];
  const major = first >> 5;
  const additional = first & 31;
  let len = additional;

  if (additional >= 24) {
    if (additional === 24) {
      if (p + 1 > bytes.length) throw new Error('Netinkami CBOR duomenys.');
      len = bytes[p++];
    } else if (additional === 25) {
      if (p + 2 > bytes.length) throw new Error('Netinkami CBOR duomenys.');
      len = (bytes[p++] << 8) | bytes[p++];
    } else if (additional === 26) {
      if (p + 4 > bytes.length) throw new Error('Netinkami CBOR duomenys.');
      len = readUint32(bytes, p);
      p += 4;
    } else {
      throw new Error('Nepalaikomas CBOR ilgis.');
    }
  }

  if (len > 32768) throw new Error('Viršytas CBOR duomenų limitas.');
  if (major === 0 || major === 1) {
    return {value: major === 0 ? len : -1 - len, end: p};
  }
  if (major === 2 || major === 3) {
    if (p + len > bytes.length) throw new Error('Netinkami CBOR duomenys.');
    const raw = bytes.slice(p, p + len);
    return {
      value: major === 2 ? raw : dec.decode(raw),
      end: p + len,
    };
  }
  if (major === 4) {
    if (len > 128) throw new Error('Netinkamas CBOR masyvas.');
    const list: unknown[] = [];
    for (let i = 0; i < len; i++) {
      const next = decodeCbor(bytes, p, depth + 1);
      list.push(next.value);
      p = next.end;
    }
    return {value: list, end: p};
  }
  if (major === 5) {
    if (len > 128) throw new Error('Netinkamas CBOR žemėlapis.');
    const map = new Map<unknown, unknown>();
    for (let i = 0; i < len; i++) {
      const key = decodeCbor(bytes, p, depth + 1);
      p = key.end;
      const val = decodeCbor(bytes, p, depth + 1);
      p = val.end;
      if (map.has(key.value)) throw new Error('Pasikartojantis CBOR laukas.');
      map.set(key.value, val.value);
    }
    return {value: map, end: p};
  }
  if (major === 7 && additional === 20) return {value: false, end: p};
  if (major === 7 && additional === 21) return {value: true, end: p};
  if (major === 7 && additional === 22) return {value: null, end: p};
  throw new Error('Nepalaikoma CBOR reikšmė.');
}

function extractCoseP256Jwk(cose: unknown): JsonWebKey {
  if (
    !(cose instanceof Map) ||
    cose.get(1) !== 2 ||
    cose.get(3) !== -7 ||
    cose.get(-1) !== 1
  ) {
    throw new Error('Palaikomi tik ES256 (P-256) prieigos raktai.');
  }
  const x = cose.get(-2);
  const y = cose.get(-3);
  if (
    !(x instanceof Uint8Array) ||
    !(y instanceof Uint8Array) ||
    x.length !== 32 ||
    y.length !== 32
  ) {
    throw new Error('Netinkamas prieigos rakto viešasis raktas.');
  }
  return {
    kty: 'EC',
    crv: 'P-256',
    x: pkBase64UrlEncode(x),
    y: pkBase64UrlEncode(y),
  };
}

function derSignatureToRaw(der: Uint8Array): Uint8Array {
  let at = 0;
  if (der[at++] !== 0x30) throw new Error('Netinkamas parašas.');
  let length = der[at++];
  if (length === 0x81) {
    length = der[at++];
    if (length < 128) throw new Error('Netinkamas DER parašo ilgis.');
  }
  if (length !== der.length - at) throw new Error('Netinkamas parašo ilgis.');

  const out = new Uint8Array(64);
  for (let i = 0; i < 2; i++) {
    if (der[at++] !== 2) throw new Error('Netinkamas ECDSA parašas.');
    const n = der[at++];
    if (n < 1 || n > 33 || at + n > der.length) {
      throw new Error('Netinkamas parašo skaičius.');
    }
    let chunk = der.slice(at, at + n);
    at += n;
    if (chunk[0] === 0 && chunk.length > 1) {
      if (!(chunk[1] & 0x80)) throw new Error('Nekanoninis parašas.');
      chunk = chunk.slice(1);
    } else if (chunk[0] & 0x80) {
      throw new Error('Neigiamas parašas.');
    }
    if (chunk.length > 32) throw new Error('Per ilgas parašo skaičius.');
    out.set(chunk, 32 * i + 32 - chunk.length);
  }
  if (at !== der.length) throw new Error('Netinkamas parašas.');
  return out;
}

function verifyClientDataJson(
  clientDataBytes: Uint8Array,
  expectedType: 'webauthn.create' | 'webauthn.get',
  expectedChallenge: string,
  expectedOrigin: string
): Uint8Array {
  const parsed = JSON.parse(dec.decode(clientDataBytes)) as {
    type?: string;
    challenge?: string;
    origin?: string;
    crossOrigin?: boolean;
    topOrigin?: string;
  };
  if (
    !parsed ||
    parsed.type !== expectedType ||
    parsed.challenge !== expectedChallenge ||
    parsed.origin !== expectedOrigin ||
    parsed.crossOrigin === true ||
    (parsed.topOrigin && parsed.topOrigin !== expectedOrigin)
  ) {
    throw new Error('Nesutampa Face ID / Passkey patvirtinimo užklausa arba svetainė.');
  }
  return clientDataBytes;
}

async function verifyAuthenticatorData(
  authData: Uint8Array,
  rpId: string,
  attested: boolean
): Promise<{flags: number; count: number}> {
  if (authData.length < (attested ? 55 : 37)) {
    throw new Error('Netinkami autentifikatoriaus duomenys.');
  }
  const rpHash = new Uint8Array(
    await crypto.subtle.digest('SHA-256', enc.encode(rpId))
  );
  if (!pkEqual(authData.slice(0, 32), rpHash)) {
    throw new Error('Prieigos raktas sukurtas kitai svetainei.');
  }
  const flags = authData[32];
  // Bit 0 (0x01) = User Present (UP), Bit 2 (0x04) = User Verified (UV / Face ID)
  if (!(flags & 0x01) || !(flags & 0x04)) {
    throw new Error(
      'Face ID / biometrinė patikra neįvykdyta (reikalingas naudotojo patvirtinimas).'
    );
  }
  if (attested && !(flags & 0x40)) {
    throw new Error('Trūksta naujo rakto duomenų.');
  }
  if (!attested && flags & 0x40) {
    throw new Error('Netikėti rakto registracijos duomenys.');
  }
  return {flags, count: readUint32(authData, 33)};
}

async function verifyEcdsaSignature(
  jwk: JsonWebKey,
  authenticatorData: Uint8Array,
  clientDataJson: Uint8Array,
  signature: Uint8Array
): Promise<void> {
  const key = await crypto.subtle.importKey(
    'jwk',
    jwk,
    {name: 'ECDSA', namedCurve: 'P-256'},
    false,
    ['verify']
  );
  const clientHash = new Uint8Array(
    await crypto.subtle.digest('SHA-256', toArrayBuffer(clientDataJson))
  );
  const signed = new Uint8Array(authenticatorData.length + clientHash.length);
  signed.set(authenticatorData);
  signed.set(clientHash, authenticatorData.length);
  const ok = await crypto.subtle.verify(
    {name: 'ECDSA', hash: 'SHA-256'},
    key,
    toArrayBuffer(derSignatureToRaw(signature)),
    toArrayBuffer(signed)
  );
  if (!ok) {
    throw new Error('Nepavyko patvirtinti Face ID / Passkey kriptografinio parašo.');
  }
}

function loadLocalPasskeys(): LocalPasskeyRecord[] {
  try {
    const raw = localStorage.getItem(LOCAL_PASSKEY_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is LocalPasskeyRecord =>
        Boolean(item) &&
        typeof item === 'object' &&
        typeof (item as LocalPasskeyRecord).id === 'string' &&
        typeof (item as LocalPasskeyRecord).email === 'string' &&
        typeof (item as LocalPasskeyRecord).rpId === 'string' &&
        Boolean((item as LocalPasskeyRecord).publicJwk)
    );
  } catch {
    return [];
  }
}

function saveLocalPasskeys(items: LocalPasskeyRecord[]): void {
  localStorage.setItem(LOCAL_PASSKEY_STORAGE_KEY, JSON.stringify(items));
}

function resolveLocalPasskeyRole(email: string): UserRole {
  return email.trim().toLowerCase() === COMPANY_INFO.adminEmail.toLowerCase()
    ? 'admin'
    : 'viewer';
}

function getLocalPasskeysForEmail(email: string): LocalPasskeyRecord[] {
  const rpId = window.location.hostname;
  const target = email.trim().toLowerCase();
  return loadLocalPasskeys().filter(
    (k) => k.email.trim().toLowerCase() === target && k.rpId === rpId
  );
}

function getAllLocalPasskeysForHost(): LocalPasskeyRecord[] {
  const rpId = window.location.hostname;
  return loadLocalPasskeys().filter((k) => k.rpId === rpId);
}

function getLocalAdminPasskeys(): LocalPasskeyRecord[] {
  return getLocalPasskeysForEmail(COMPANY_INFO.adminEmail);
}

function assertWebAuthnAvailable(): void {
  if (
    typeof window === 'undefined' ||
    !window.isSecureContext ||
    !window.PublicKeyCredential ||
    !navigator.credentials?.get ||
    !navigator.credentials?.create
  ) {
    throw new Error(
      'Ši naršyklė arba neapsaugotas ryšys nepalaiko Face ID / Passkey patikros.'
    );
  }
}

function mapWebAuthnError(err: unknown): Error {
  if (err instanceof Error) {
    const msg = err.message || '';
    if (err.name === 'NotAllowedError') {
      if (
        /permissions-policy|publickey-credentials|not enabled in this document|sandbox/i.test(
          msg
        )
      ) {
        return new Error(
          'Įterptame lange (iframe) naršyklė blokuoja Face ID / Passkey. Atidarykite programėlę atskirame naršyklės lange arba prisijunkite slaptažodžiu.'
        );
      }
      return new Error(
        'Face ID / Passkey patikra atšaukta arba šiame įrenginyje nėra išsaugoto paskyros rakto.'
      );
    }
    if (err.name === 'SecurityError') {
      return new Error(
        'Face ID / Passkey saugumo klaida: patikrinkite svetainės adresą arba atidarykite atskirame lange.'
      );
    }
    if (err.name === 'InvalidStateError') {
      return new Error('Šis Face ID / Passkey raktas jau yra sukurtas šiame įrenginyje.');
    }
    return err;
  }
  return new Error('Face ID / Passkey patikra nepavyko.');
}

function serializeRegistrationCredential(cred: PublicKeyCredential) {
  const response = cred.response as AuthenticatorAttestationResponse;
  return {
    id: cred.id,
    rawId: pkBase64UrlEncode(new Uint8Array(cred.rawId)),
    type: cred.type,
    response: {
      clientDataJSON: pkBase64UrlEncode(new Uint8Array(response.clientDataJSON)),
      attestationObject: pkBase64UrlEncode(new Uint8Array(response.attestationObject)),
    },
  };
}

function serializeAssertionCredential(cred: PublicKeyCredential) {
  const response = cred.response as AuthenticatorAssertionResponse;
  return {
    id: cred.id,
    rawId: pkBase64UrlEncode(new Uint8Array(cred.rawId)),
    type: cred.type,
    response: {
      clientDataJSON: pkBase64UrlEncode(new Uint8Array(response.clientDataJSON)),
      authenticatorData: pkBase64UrlEncode(new Uint8Array(response.authenticatorData)),
      signature: pkBase64UrlEncode(new Uint8Array(response.signature)),
      userHandle: response.userHandle
        ? pkBase64UrlEncode(new Uint8Array(response.userHandle))
        : null,
    },
  };
}

async function readApiError(res: Response, fallback: string): Promise<string> {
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

export async function fetchPasskeyStatus(): Promise<PasskeyStatus> {
  try {
    const res = await fetch('/auth/passkey/status', {
      credentials: 'same-origin',
      cache: 'no-store',
    });
    const ctype = res.headers.get('content-type') || '';
    if (res.ok && ctype.includes('application/json')) {
      const data = (await res.json()) as {
        registered?: boolean;
        passwordHidden?: boolean;
      };
      const registered = Boolean(data.registered);
      if (!registered) {
        markDevicePasskeyForHost(false);
      }
      const status: PasskeyStatus = {
        backend: true,
        registered,
        deviceHasPasskey: registered && hasDevicePasskeyForHost(),
        passwordHidden: registered && Boolean(data.passwordHidden),
        count: registered ? 1 : 0,
      };
      writePasskeyStatusCache(status);
      return status;
    }
  } catch {
    // fall back to local passkey store
  }

  const localAllKeys = getAllLocalPasskeysForHost();
  const localAdminKeys = getLocalAdminPasskeys();
  let hidePref = false;
  try {
    hidePref = localStorage.getItem(LOCAL_PASSKEY_HIDE_KEY) === '1';
  } catch {
    hidePref = false;
  }
  const registered = localAllKeys.length > 0;
  markDevicePasskeyForHost(registered);
  const status: PasskeyStatus = {
    backend: false,
    registered,
    deviceHasPasskey: registered,
    passwordHidden: localAdminKeys.length > 0 && hidePref,
    count: localAllKeys.length,
  };
  writePasskeyStatusCache(status);
  return status;
}

export async function listUserPasskeys(
  cloudflareMode: boolean,
  userEmail: string = COMPANY_INFO.adminEmail
): Promise<{keys: PasskeySummary[]; passwordHidden: boolean}> {
  if (cloudflareMode) {
    const res = await fetch('/auth/passkey/list', {
      credentials: 'same-origin',
      cache: 'no-store',
    });
    if (!res.ok) {
      throw new Error(await readApiError(res, 'Nepavyko gauti Face ID raktų sąrašo'));
    }
    const data = (await res.json()) as {
      keys?: PasskeySummary[];
      passwordHidden?: boolean;
    };
    const keys = Array.isArray(data.keys) ? data.keys : [];
    const passwordHidden = keys.length > 0 && Boolean(data.passwordHidden);
    const cached = getCachedPasskeyStatus();
    if (keys.length === 0) {
      markDevicePasskeyForHost(false);
    }
    if (resolveLocalPasskeyRole(userEmail) === 'admin') {
      const registered = keys.length > 0 || Boolean(cached?.registered);
      writePasskeyStatusCache({
        backend: true,
        registered,
        deviceHasPasskey: registered && hasDevicePasskeyForHost(),
        passwordHidden,
        count: keys.length,
      });
    }
    return {keys, passwordHidden};
  }

  const localKeys = getLocalPasskeysForEmail(userEmail).sort(
    (a, b) => b.createdAt - a.createdAt
  );
  const localAllKeys = getAllLocalPasskeysForHost();
  const localAdminKeys = getLocalAdminPasskeys();
  let hidePref = false;
  try {
    hidePref = localStorage.getItem(LOCAL_PASSKEY_HIDE_KEY) === '1';
  } catch {
    hidePref = false;
  }
  const registered = localAllKeys.length > 0;
  markDevicePasskeyForHost(registered);
  const passwordHidden = localAdminKeys.length > 0 && hidePref;
  writePasskeyStatusCache({
    backend: false,
    registered,
    deviceHasPasskey: registered,
    passwordHidden,
    count: localAllKeys.length,
  });
  return {
    keys: localKeys.map((k) => ({
      id: k.id,
      createdAt: k.createdAt,
      lastUsedAt: k.lastUsedAt,
    })),
    passwordHidden,
  };
}

export async function registerUserPasskey(
  cloudflareMode: boolean,
  userEmail: string = COMPANY_INFO.adminEmail,
  accountPassword?: string
): Promise<void> {
  assertWebAuthnAvailable();

  if (cloudflareMode) {
    const optRes = await fetch('/auth/passkey/register/options', {
      method: 'POST',
      credentials: 'same-origin',
      cache: 'no-store',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({password: accountPassword || ''}),
    });
    if (!optRes.ok) {
      throw new Error(await readApiError(optRes, 'Nepavyko pradėti Face ID registracijos'));
    }
    const opts = (await optRes.json()) as {
      requestId: string;
      publicKey: {
        challenge: string;
        rp: PublicKeyCredentialRpEntity;
        user: {id: string; name: string; displayName: string};
        pubKeyCredParams: PublicKeyCredentialParameters[];
        timeout: number;
        attestation?: AttestationConveyancePreference;
        authenticatorSelection?: AuthenticatorSelectionCriteria;
        excludeCredentials?: Array<{type: 'public-key'; id: string}>;
      };
    };

    let created: Credential | null = null;
    try {
      created = await navigator.credentials.create({
        publicKey: {
          challenge: toArrayBuffer(pkBase64UrlDecode(opts.publicKey.challenge)),
          rp: opts.publicKey.rp,
          user: {
            id: toArrayBuffer(pkBase64UrlDecode(opts.publicKey.user.id)),
            name: opts.publicKey.user.name,
            displayName: opts.publicKey.user.displayName,
          },
          pubKeyCredParams: opts.publicKey.pubKeyCredParams,
          timeout: opts.publicKey.timeout,
          attestation: opts.publicKey.attestation || 'none',
          authenticatorSelection: opts.publicKey.authenticatorSelection,
          excludeCredentials: (opts.publicKey.excludeCredentials || []).map((c) => ({
            type: 'public-key',
            id: toArrayBuffer(pkBase64UrlDecode(c.id)),
          })),
        },
      });
    } catch (err) {
      throw mapWebAuthnError(err);
    }

    if (!created || !(created instanceof PublicKeyCredential)) {
      throw new Error('Face ID / Passkey sukūrimas atšauktas.');
    }

    const verifyRes = await fetch('/auth/passkey/register/verify', {
      method: 'POST',
      credentials: 'same-origin',
      cache: 'no-store',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({
        requestId: opts.requestId,
        credential: serializeRegistrationCredential(created),
      }),
    });
    if (!verifyRes.ok) {
      throw new Error(
        await readApiError(verifyRes, 'Nepavyko užregistruoti Face ID rakto')
      );
    }
    markDevicePasskeyForHost(true);
    const cached = getCachedPasskeyStatus();
    writePasskeyStatusCache({
      backend: true,
      registered: true,
      deviceHasPasskey: true,
      passwordHidden: Boolean(cached?.passwordHidden),
      count: (cached?.count || 0) + 1,
    });
    return;
  }

  // Local / standalone mode: create real ES256 resident passkey bound strictly to targetEmail & hostname
  const targetEmail = userEmail.trim().toLowerCase() || COMPANY_INFO.adminEmail.toLowerCase();
  const resolvedRole = resolveLocalPasskeyRole(targetEmail);
  const existing = getLocalPasskeysForEmail(targetEmail);
  if (existing.length >= 5) {
    throw new Error('Galima turėti iki 5 prieigos raktų.');
  }

  const host = window.location.hostname;
  const origin = window.location.origin;
  const challengeBytes = crypto.getRandomValues(new Uint8Array(32));
  const challengeB64 = pkBase64UrlEncode(challengeBytes);
  const userIdPrefix =
    resolvedRole === 'admin' ? 'NordBuild admin passkey:' : 'NordBuild passkey:';
  const userIdBytes = new Uint8Array(
    await crypto.subtle.digest('SHA-256', enc.encode(`${userIdPrefix}${targetEmail}`))
  );

  let created: Credential | null = null;
  try {
    created = await navigator.credentials.create({
      publicKey: {
        challenge: toArrayBuffer(challengeBytes),
        rp: {id: host, name: 'NORDBUILD apskaita'},
        user: {
          id: toArrayBuffer(userIdBytes),
          name: targetEmail,
          displayName:
            resolvedRole === 'admin'
              ? 'Šefo kabinetas'
              : `Darbuotojas · ${targetEmail}`,
        },
        pubKeyCredParams: [{type: 'public-key', alg: -7}],
        timeout: 60000,
        attestation: 'none',
        authenticatorSelection: {
          residentKey: 'required',
          requireResidentKey: true,
          userVerification: 'required',
        },
        excludeCredentials: existing.map((k) => ({
          type: 'public-key',
          id: toArrayBuffer(pkBase64UrlDecode(k.id)),
        })),
      },
    });
  } catch (err) {
    throw mapWebAuthnError(err);
  }

  if (!created || !(created instanceof PublicKeyCredential)) {
    throw new Error('Face ID / Passkey sukūrimas atšauktas.');
  }

  const response = created.response as AuthenticatorAttestationResponse;
  const rawId = new Uint8Array(created.rawId);
  if (created.id && !pkEqual(pkBase64UrlDecode(created.id, 1024), rawId)) {
    throw new Error('Nesutampa sukurto rakto identifikatorius.');
  }

  verifyClientDataJson(
    new Uint8Array(response.clientDataJSON),
    'webauthn.create',
    challengeB64,
    origin
  );

  const attestationBytes = new Uint8Array(response.attestationObject);
  const decoded = decodeCbor(attestationBytes);
  if (decoded.end !== attestationBytes.length || !(decoded.value instanceof Map)) {
    throw new Error('Netinkami sukurto rakto duomenys.');
  }
  const authData = decoded.value.get('authData');
  if (!(authData instanceof Uint8Array)) {
    throw new Error('Netinkami autentifikatoriaus duomenys.');
  }
  const parsed = await verifyAuthenticatorData(authData, host, true);
  const credIdLen = (authData[53] << 8) | authData[54];
  if (
    credIdLen < 16 ||
    credIdLen > 1024 ||
    authData.length < 55 + credIdLen ||
    !pkEqual(rawId, authData.slice(55, 55 + credIdLen))
  ) {
    throw new Error('Netinkamas sukurto rakto ID.');
  }
  const cose = decodeCbor(authData, 55 + credIdLen);
  if (parsed.flags & 0x80) {
    const ext = decodeCbor(authData, cose.end);
    if (ext.end !== authData.length || !(ext.value instanceof Map)) {
      throw new Error('Netinkami rakto plėtiniai.');
    }
  } else if (cose.end !== authData.length) {
    throw new Error('Netinkamas rakto ilgis.');
  }
  if (parsed.flags & 0x10 && !(parsed.flags & 0x08)) {
    throw new Error('Netinkamos rakto būsenos žymės.');
  }

  const publicJwk = extractCoseP256Jwk(cose.value);
  await crypto.subtle.importKey(
    'jwk',
    publicJwk,
    {name: 'ECDSA', namedCurve: 'P-256'},
    false,
    ['verify']
  );

  const credentialId = pkBase64UrlEncode(rawId);
  const all = loadLocalPasskeys().filter((k) => k.id !== credentialId);
  all.push({
    id: credentialId,
    email: targetEmail,
    rpId: host,
    publicJwk,
    signCount: parsed.count,
    createdAt: Date.now(),
    lastUsedAt: 0,
  });
  saveLocalPasskeys(all);
  markDevicePasskeyForHost(true);
}

export async function revokeUserPasskey(
  cloudflareMode: boolean,
  userEmail: string,
  id: string,
  accountPassword?: string
): Promise<void> {
  if (cloudflareMode) {
    const res = await fetch('/auth/passkey/revoke', {
      method: 'POST',
      credentials: 'same-origin',
      cache: 'no-store',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({id, password: accountPassword || ''}),
    });
    if (!res.ok) {
      throw new Error(await readApiError(res, 'Nepavyko pašalinti Face ID rakto'));
    }
    return;
  }

  const target = userEmail.trim().toLowerCase();
  const next = loadLocalPasskeys().filter(
    (k) => !(k.id === id && k.email.trim().toLowerCase() === target)
  );
  saveLocalPasskeys(next);
  const adminRemaining = getLocalAdminPasskeys();
  const hostRemaining = getAllLocalPasskeysForHost();
  if (adminRemaining.length === 0) {
    try {
      localStorage.removeItem(LOCAL_PASSKEY_HIDE_KEY);
    } catch {
      // ignore
    }
  }
  const registered = hostRemaining.length > 0;
  markDevicePasskeyForHost(registered);
  writePasskeyStatusCache({
    backend: false,
    registered,
    deviceHasPasskey: registered,
    passwordHidden:
      adminRemaining.length > 0 &&
      (() => {
        try {
          return localStorage.getItem(LOCAL_PASSKEY_HIDE_KEY) === '1';
        } catch {
          return false;
        }
      })(),
    count: hostRemaining.length,
  });
}

export async function setPasskeyPasswordVisibility(
  hidden: boolean,
  cloudflareMode = true
): Promise<boolean> {
  if (cloudflareMode) {
    const res = await fetch('/auth/passkey/password-visibility', {
      method: 'POST',
      credentials: 'same-origin',
      cache: 'no-store',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({hidden}),
    });
    if (!res.ok) {
      throw new Error(
        await readApiError(res, 'Nepavyko pakeisti slaptažodžio rodymo nustatymo')
      );
    }
    const data = (await res.json()) as {passwordHidden?: boolean};
    const nextHidden = Boolean(data.passwordHidden);
    const cached = getCachedPasskeyStatus();
    writePasskeyStatusCache({
      backend: true,
      registered: true,
      deviceHasPasskey: hasDevicePasskeyForHost(),
      passwordHidden: nextHidden,
      count: cached?.count || 1,
    });
    return nextHidden;
  }

  const localKeys = getLocalAdminPasskeys();
  if (hidden && localKeys.length === 0) {
    throw new Error('Pirmiausia sukurkite Face ID prieigos raktą.');
  }
  try {
    localStorage.setItem(LOCAL_PASSKEY_HIDE_KEY, hidden ? '1' : '0');
  } catch {
    // ignore storage failure
  }
  const registered = localKeys.length > 0;
  markDevicePasskeyForHost(registered);
  writePasskeyStatusCache({
    backend: false,
    registered,
    deviceHasPasskey: registered,
    passwordHidden: registered && hidden,
    count: localKeys.length,
  });
  return hidden;
}

export async function authenticateWithPasskey(): Promise<
  {mode: 'cloudflare'} | {mode: 'local'; email: string; role: UserRole}
> {
  assertWebAuthnAvailable();

  // 1. Check if Cloudflare Passkey backend exists
  let optRes: Response | null = null;
  try {
    optRes = await fetch('/auth/passkey/login/options', {
      method: 'POST',
      credentials: 'same-origin',
      cache: 'no-store',
      headers: {'Content-Type': 'application/json'},
      body: '{}',
    });
  } catch {
    optRes = null;
  }

  const ctype = optRes?.headers.get('content-type') || '';
  const hasPasskeyBackend =
    Boolean(optRes && optRes.status !== 404 && ctype.includes('application/json')) ||
    Boolean(optRes && optRes.status === 404 && ctype.includes('application/json'));

  if (hasPasskeyBackend && optRes) {
    if (!optRes.ok) {
      throw new Error(
        await readApiError(
          optRes,
          'Pirmiausia prisijunkite slaptažodžiu ir kabinete sukurkite Face ID raktą'
        )
      );
    }
    const opts = (await optRes.json()) as {
      requestId?: string;
      publicKey?: {
        challenge: string;
        rpId: string;
        allowCredentials?: Array<{type: 'public-key'; id: string}>;
        userVerification?: UserVerificationRequirement;
        timeout?: number;
      };
    };
    if (!opts.requestId || !opts.publicKey?.challenge) {
      throw new Error(
        'Paskyrai nesukurtas Face ID / Passkey raktas.'
      );
    }

    const allowCreds = Array.isArray(opts.publicKey.allowCredentials)
      ? opts.publicKey.allowCredentials.map((c) => ({
          type: 'public-key' as const,
          id: toArrayBuffer(pkBase64UrlDecode(c.id)),
        }))
      : undefined;

    let assertion: Credential | null = null;
    try {
      assertion = await navigator.credentials.get({
        publicKey: {
          challenge: toArrayBuffer(pkBase64UrlDecode(opts.publicKey.challenge)),
          rpId: opts.publicKey.rpId,
          ...(allowCreds && allowCreds.length > 0
            ? {allowCredentials: allowCreds}
            : {}),
          userVerification: 'required',
          timeout: opts.publicKey.timeout || 60000,
        },
      });
    } catch (err) {
      throw mapWebAuthnError(err);
    }

    if (!assertion || !(assertion instanceof PublicKeyCredential)) {
      throw new Error('Face ID / Passkey patikra atšaukta.');
    }

    const verifyRes = await fetch('/auth/passkey/login/verify', {
      method: 'POST',
      credentials: 'same-origin',
      cache: 'no-store',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({
        requestId: opts.requestId,
        credential: serializeAssertionCredential(assertion),
      }),
    });
    if (!verifyRes.ok) {
      throw new Error(
        await readApiError(
          verifyRes,
          'Face ID patikra nepavyko. Bandykite dar kartą arba prisijunkite slaptažodžiu'
        )
      );
    }
    markDevicePasskeyForHost(true);
    return {mode: 'cloudflare'};
  }

  // 2. Local / standalone mode: strictly require a registered passkey + real biometric signature verification
  const host = window.location.hostname;
  const origin = window.location.origin;
  const localKeys = getAllLocalPasskeysForHost();
  if (localKeys.length === 0) {
    throw new Error(
      'Šiame įrenginyje / svetainėje nėra sukurto Face ID / Passkey rakto. Pirmiausia prisijunkite slaptažodžiu ir sukurkite raktą kabinete.'
    );
  }

  const challengeBytes = crypto.getRandomValues(new Uint8Array(32));
  const challengeB64 = pkBase64UrlEncode(challengeBytes);

  let assertion: Credential | null = null;
  try {
    assertion = await navigator.credentials.get({
      publicKey: {
        challenge: toArrayBuffer(challengeBytes),
        rpId: host,
        allowCredentials: localKeys.map((k) => ({
          type: 'public-key',
          id: toArrayBuffer(pkBase64UrlDecode(k.id)),
        })),
        userVerification: 'required',
        timeout: 60000,
      },
    });
  } catch (err) {
    throw mapWebAuthnError(err);
  }

  if (!assertion || !(assertion instanceof PublicKeyCredential)) {
    throw new Error('Face ID / Passkey patikra atšaukta.');
  }

  const rawId = new Uint8Array(assertion.rawId);
  const credentialId = assertion.id || pkBase64UrlEncode(rawId);
  if (assertion.id && !pkEqual(pkBase64UrlDecode(assertion.id, 1024), rawId)) {
    throw new Error('Nesutampa prieigos rakto ID.');
  }

  const matchedKey = localKeys.find((k) => k.id === credentialId);
  if (!matchedKey) {
    throw new Error('Šis Face ID / Passkey raktas nepriklauso registruotai paskyrai.');
  }

  const matchedEmail = matchedKey.email.trim().toLowerCase();
  const resolvedRole = resolveLocalPasskeyRole(matchedEmail);

  const response = assertion.response as AuthenticatorAssertionResponse;
  const clientData = verifyClientDataJson(
    new Uint8Array(response.clientDataJSON),
    'webauthn.get',
    challengeB64,
    origin
  );
  const authData = new Uint8Array(response.authenticatorData);
  const signature = new Uint8Array(response.signature);
  const verified = await verifyAuthenticatorData(authData, host, false);

  if (verified.flags & 0x10 && !(verified.flags & 0x08)) {
    throw new Error('Netinkama rakto būsena.');
  }
  if (verified.flags & 0x80) {
    const ext = decodeCbor(authData, 37);
    if (ext.end !== authData.length || !(ext.value instanceof Map)) {
      throw new Error('Netinkami rakto plėtiniai.');
    }
  } else if (authData.length !== 37) {
    throw new Error('Netinkamas patvirtinimo ilgis.');
  }

  if (response.userHandle && response.userHandle.byteLength > 0) {
    const actualHandle = new Uint8Array(response.userHandle);
    const expectedPrimary = new Uint8Array(
      await crypto.subtle.digest(
        'SHA-256',
        enc.encode(`NordBuild passkey:${matchedEmail}`)
      )
    );
    const expectedAdmin =
      resolvedRole === 'admin'
        ? new Uint8Array(
            await crypto.subtle.digest(
              'SHA-256',
              enc.encode(`NordBuild admin passkey:${matchedEmail}`)
            )
          )
        : null;
    if (
      !pkEqual(actualHandle, expectedPrimary) &&
      !(expectedAdmin && pkEqual(actualHandle, expectedAdmin))
    ) {
      throw new Error('Šis Face ID raktas priklauso kitai paskyrai.');
    }
  }

  if (
    (verified.count !== 0 || matchedKey.signCount !== 0) &&
    verified.count <= matchedKey.signCount
  ) {
    throw new Error('Patvirtinimas jau panaudotas.');
  }

  await verifyEcdsaSignature(
    matchedKey.publicJwk,
    authData,
    clientData,
    signature
  );

  const updatedAll = loadLocalPasskeys().map((k) =>
    k.id === matchedKey.id
      ? {...k, signCount: verified.count, lastUsedAt: Date.now()}
      : k
  );
  saveLocalPasskeys(updatedAll);
  markDevicePasskeyForHost(true);

  return {mode: 'local', email: matchedKey.email, role: resolvedRole};
}
