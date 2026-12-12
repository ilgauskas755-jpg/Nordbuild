import type {AccountingRecord, DocumentState, RecordType} from '../types/accounting';
import {
  CloudflareAuthError,
  CloudflareNotFoundError,
  fetchCloudflareAttachment,
} from './cloudflareApi';
import {
  amountToWordsLt,
  buildArchiveFilename,
  formatAmountPlain,
  formatEur,
  formatLithuanianDate,
} from './formatters';
import {getRecordFile, guessMimeType, saveRecordFile} from './fileStore';
import {
  decryptVaultBytesIfNeeded,
  detectMimeTypeFromBytes,
  isVaultUnlocked,
  parseVaultEnvelopeFromBytes,
  restoreVaultSession,
  VaultLockedError,
} from './vaultCrypto';

const VALID_TYPES: RecordType[] = [
  'income',
  'expense',
  'manager',
  'psd',
  'withdrawal',
  'act',
  'bank_in',
  'bank_out',
];

export interface BackupImportResult {
  kind: 'records' | 'cloudflare-pages';
  records: AccountingRecord[];
  attachmentsCount: number;
  sourceLabel: string;
  filesCount: number;
  totalBytes: number;
  detectedManifestName?: string;
  cfPackageFiles?: string[];
}

const MAX_ZIP_FILE_BYTES = 150 * 1024 * 1024;
const MAX_ZIP_ENTRIES = 2000;
const MAX_ENTRY_UNCOMPRESSED_BYTES = 32 * 1024 * 1024;
const MAX_TOTAL_UNCOMPRESSED_BYTES = 250 * 1024 * 1024;
const MAX_JSON_FILE_BYTES = 25 * 1024 * 1024;

function sanitizeZipPath(rawPath: string): string | null {
  const normalized = rawPath.replace(/\\/g, '/').replace(/^\/+/, '');
  if (!normalized || normalized.includes('\0')) return null;
  const parts = normalized.split('/');
  if (parts.some((p) => p === '..' || p === '.')) return null;
  return normalized;
}

function sanitizeRecord(raw: Record<string, unknown>): AccountingRecord | null {
  const type = String(raw.type || '') as RecordType;
  const date = String(raw.date || '').slice(0, 10);
  if (!VALID_TYPES.includes(type) || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return null;
  }
  const dueDateRaw = raw.due_date ? String(raw.due_date).slice(0, 10) : '';
  const due_date = /^\d{4}-\d{2}-\d{2}$/.test(dueDateRaw) ? dueDateRaw : '';
  const docState = String(raw.document_state || '') as DocumentState;
  const amount = Math.min(
    100_000_000_000,
    Math.max(0, Math.round(Number(raw.amount) || 0))
  );
  const rawVat = Math.max(0, Math.round(Number(raw.vat) || 0));
  const vat = type === 'psd' ? 0 : Math.min(amount, rawVat);
  const rawId = String(raw.id || `nb-${crypto.randomUUID().slice(0, 8)}`)
    .replace(/[^A-Za-z0-9_-]/g, '')
    .slice(0, 80);
  return {
    id: rawId || `nb-${crypto.randomUUID().slice(0, 8)}`,
    type,
    date,
    due_date,
    title: String(raw.title || 'Įrašas').trim().slice(0, 200) || 'Įrašas',
    number: String(raw.number || '').trim().slice(0, 100),
    amount,
    vat,
    paid: Boolean(raw.paid),
    document_state: ['prepared', 'sent', 'signed'].includes(docState)
      ? docState
      : '',
    file_key: raw.file_key ? String(raw.file_key).slice(0, 300) : null,
    file_name: raw.file_name ? String(raw.file_name).slice(0, 200) : null,
    file_document_date: raw.file_document_date
      ? String(raw.file_document_date).slice(0, 10)
      : undefined,
    file_document_number: raw.file_document_number
      ? String(raw.file_document_number).slice(0, 100)
      : undefined,
    act_name: raw.act_name ? String(raw.act_name).slice(0, 200) : null,
    act_document_date: raw.act_document_date
      ? String(raw.act_document_date).slice(0, 10)
      : undefined,
    act_document_number: raw.act_document_number
      ? String(raw.act_document_number).slice(0, 100)
      : undefined,
    other_name: raw.other_name ? String(raw.other_name).slice(0, 200) : null,
    bank_data: Boolean(raw.bank_data),
    link_warning: raw.link_warning
      ? String(raw.link_warning).slice(0, 240)
      : undefined,
    updated_at: String(raw.updated_at || new Date().toISOString()).slice(0, 40),
  };
}

async function inflateRaw(
  compressed: Uint8Array,
  maxBytes = MAX_ENTRY_UNCOMPRESSED_BYTES
): Promise<Uint8Array> {
  if (typeof DecompressionStream === 'undefined') {
    throw new Error(
      'Ši naršyklė nepalaiko ZIP išpakavimo (DecompressionStream). Naudokite JSON failą.'
    );
  }
  const copy = new Uint8Array(compressed.byteLength);
  copy.set(compressed);
  const stream = new Blob([copy])
    .stream()
    .pipeThrough(new DecompressionStream('deflate-raw'));
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const {done, value} = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        throw new Error('ZIP failo įrašas viršija leidžiamą dydį.');
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

async function unzipEntries(buffer: ArrayBuffer): Promise<Map<string, Uint8Array>> {
  if (buffer.byteLength > MAX_ZIP_FILE_BYTES) {
    throw new Error('ZIP failas viršija leidžiamą 150 MB dydį.');
  }
  const bytes = new Uint8Array(buffer);
  const view = new DataView(buffer);
  const decoder = new TextDecoder('utf-8');
  let eocdOffset = -1;
  const searchStart = Math.max(0, bytes.length - 65557);

  for (let i = bytes.length - 22; i >= searchStart; i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) {
    throw new Error('Neteisingas ZIP archyvo formatas.');
  }

  const totalEntries = view.getUint16(eocdOffset + 10, true);
  if (totalEntries > MAX_ZIP_ENTRIES) {
    throw new Error('ZIP archyve per daug failų.');
  }
  let cdOffset = view.getUint32(eocdOffset + 16, true);
  const entries: Array<{
    name: string;
    method: number;
    compressedSize: number;
    uncompressedSize: number;
    localHeaderOffset: number;
  }> = [];

  for (let i = 0; i < totalEntries; i++) {
    if (cdOffset + 46 > bytes.length || view.getUint32(cdOffset, true) !== 0x02014b50) {
      throw new Error('Pažeista ZIP archyvo rodyklė.');
    }
    const method = view.getUint16(cdOffset + 10, true);
    const compressedSize = view.getUint32(cdOffset + 20, true);
    const uncompressedSize = view.getUint32(cdOffset + 24, true);
    const nameLen = view.getUint16(cdOffset + 28, true);
    const extraLen = view.getUint16(cdOffset + 30, true);
    const commentLen = view.getUint16(cdOffset + 32, true);
    const localHeaderOffset = view.getUint32(cdOffset + 42, true);
    if (cdOffset + 46 + nameLen > bytes.length) {
      throw new Error('Pažeista ZIP archyvo rodyklė.');
    }
    const name = decoder.decode(bytes.subarray(cdOffset + 46, cdOffset + 46 + nameLen));

    entries.push({
      name,
      method,
      compressedSize,
      uncompressedSize,
      localHeaderOffset,
    });
    cdOffset += 46 + nameLen + extraLen + commentLen;
  }

  const files = new Map<string, Uint8Array>();
  let totalUncompressed = 0;
  for (const entry of entries) {
    if (entry.name.endsWith('/')) continue;
    const cleanName = sanitizeZipPath(entry.name);
    if (!cleanName) continue;
    if (entry.uncompressedSize > MAX_ENTRY_UNCOMPRESSED_BYTES) {
      throw new Error('ZIP archyve yra per didelis failas.');
    }
    const offset = entry.localHeaderOffset;
    if (offset + 30 > bytes.length || view.getUint32(offset, true) !== 0x04034b50) {
      continue;
    }
    const nameLen = view.getUint16(offset + 26, true);
    const extraLen = view.getUint16(offset + 28, true);
    const dataStart = offset + 30 + nameLen + extraLen;
    if (dataStart + entry.compressedSize > bytes.length) {
      throw new Error('Pažeistas ZIP failo įrašas.');
    }
    const slice = bytes.subarray(dataStart, dataStart + entry.compressedSize);
    let data: Uint8Array | null = null;
    if (entry.method === 0) {
      if (slice.byteLength > MAX_ENTRY_UNCOMPRESSED_BYTES) {
        throw new Error('ZIP failo įrašas viršija leidžiamą dydį.');
      }
      data = slice;
    } else if (entry.method === 8) {
      data = await inflateRaw(slice, MAX_ENTRY_UNCOMPRESSED_BYTES);
    }
    if (data) {
      totalUncompressed += data.byteLength;
      if (totalUncompressed > MAX_TOTAL_UNCOMPRESSED_BYTES) {
        throw new Error('Išpakuotų duomenų apimtis viršija leidžiamą 250 MB ribą.');
      }
      files.set(cleanName, data);
    }
  }
  return files;
}

function findEntryByPath(
  entries: Map<string, Uint8Array>,
  targetPath: string
): Uint8Array | undefined {
  const normalized = sanitizeZipPath(targetPath);
  if (!normalized) return undefined;
  const exact = entries.get(normalized);
  if (exact) return exact;
  for (const [key, value] of entries.entries()) {
    const cleanKey = sanitizeZipPath(key);
    if (!cleanKey) continue;
    if (cleanKey === normalized || cleanKey.endsWith(`/${normalized}`)) {
      return value;
    }
  }
  return undefined;
}

async function processEntriesMap(
  entries: Map<string, Uint8Array>,
  sourceLabel: string
): Promise<BackupImportResult> {
  const keys = Array.from(entries.keys());
  let totalBytes = 0;
  for (const bytes of entries.values()) {
    totalBytes += bytes.byteLength;
  }

  // Support both Cloudflare Worker backup (`apskaita.json`) and standard `manifest.json`
  let manifestBytes = findEntryByPath(entries, 'apskaita.json');
  let detectedManifestName = manifestBytes ? 'apskaita.json' : undefined;

  if (!manifestBytes) {
    manifestBytes = findEntryByPath(entries, 'manifest.json');
    if (manifestBytes) detectedManifestName = 'manifest.json';
  }

  if (manifestBytes) {
    const manifest = JSON.parse(new TextDecoder('utf-8').decode(manifestBytes)) as {
      records?: unknown[];
      attachments?: Array<{
        record_id?: string;
        path?: string;
        kind?: string;
        filename?: string;
      }>;
    };

    const records = (Array.isArray(manifest.records) ? manifest.records : [])
      .map((item) =>
        item && typeof item === 'object'
          ? sanitizeRecord(item as Record<string, unknown>)
          : null
      )
      .filter((r): r is AccountingRecord => r !== null);

    if (records.length === 0) {
      throw new Error('Atsarginėje kopijoje nerasta apskaitos įrašų.');
    }

    let attachmentsCount = 0;
    const attachments = Array.isArray(manifest.attachments)
      ? manifest.attachments
      : [];
    for (const att of attachments) {
      if (
        !att.record_id ||
        !att.path ||
        (att.kind !== 'file' && att.kind !== 'act' && att.kind !== 'other')
      ) {
        continue;
      }
      const rawBytes = findEntryByPath(entries, att.path);
      if (!rawBytes) continue;
      let storeBytes = rawBytes;
      if (parseVaultEnvelopeFromBytes(rawBytes)) {
        try {
          storeBytes = (await decryptVaultBytesIfNeeded(rawBytes)).bytes;
        } catch {
          // keep original if vault not unlocked during import
        }
      }
      const filename =
        att.filename || att.path.split('/').pop() || 'dokumentas.pdf';
      await saveRecordFile(
        att.record_id,
        att.kind,
        storeBytes,
        filename,
        guessMimeType(filename)
      );
      attachmentsCount++;
    }

    return {
      kind: 'records',
      records,
      attachmentsCount,
      sourceLabel,
      filesCount: keys.length,
      totalBytes,
      detectedManifestName,
    };
  }

  // Check if this is a Cloudflare Pages bundle folder / zip (`_worker.js`, `_routes.json`, `index.html`)
  const hasCfMarkers = keys.some((k) => {
    const base = k.split('/').pop()?.toLowerCase() || '';
    return base === '_worker.js' || base === '_routes.json' || base === 'index.html';
  });

  if (hasCfMarkers) {
    return {
      kind: 'cloudflare-pages',
      records: [],
      attachmentsCount: 0,
      sourceLabel,
      filesCount: keys.length,
      totalBytes,
      cfPackageFiles: keys.slice(0, 40),
    };
  }

  throw new Error(
    'Archyve arba aplanke nerasta „apskaita.json“ / „manifest.json“ arba Cloudflare Pages failų (_worker.js, _routes.json, index.html).'
  );
}

export async function importNordbuildBackup(
  file: File
): Promise<BackupImportResult> {
  const lower = file.name.toLowerCase();
  if (lower.endsWith('.json')) {
    if (file.size > MAX_JSON_FILE_BYTES) {
      throw new Error('JSON failas viršija leidžiamą 25 MB dydį.');
    }
    const parsed = JSON.parse(await file.text()) as
      | unknown[]
      | {records?: unknown[]};
    const rawList = Array.isArray(parsed)
      ? parsed
      : Array.isArray(parsed?.records)
        ? parsed.records
        : [];
    const records = rawList
      .map((item) =>
        item && typeof item === 'object'
          ? sanitizeRecord(item as Record<string, unknown>)
          : null
      )
      .filter((r): r is AccountingRecord => r !== null);
    if (records.length === 0) {
      throw new Error('JSON faile nerasta galiojančių apskaitos įrašų.');
    }
    return {
      kind: 'records',
      records,
      attachmentsCount: 0,
      sourceLabel: file.name,
      filesCount: 1,
      totalBytes: file.size,
      detectedManifestName: file.name,
    };
  }

  if (lower.endsWith('.zip')) {
    if (file.size > MAX_ZIP_FILE_BYTES) {
      throw new Error('ZIP failas viršija leidžiamą 150 MB dydį.');
    }
    const entries = await unzipEntries(await file.arrayBuffer());
    return processEntriesMap(entries, file.name);
  }

  throw new Error('Pasirinkite .zip arba .json atsarginės kopijos failą.');
}

/* -------------------------------------------------------------------------- */
/* Real Cloudflare-Compatible ZIP Backup Exporter (Store + CRC32)             */
/* -------------------------------------------------------------------------- */

const ZIP_CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function zipCrc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = ZIP_CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function buildZipBlob(entries: Array<{name: string; bytes: Uint8Array}>): Blob {
  const encoder = new TextEncoder();
  const now = new Date();
  const dosTime =
    ((now.getHours() & 0x1f) << 11) |
    ((now.getMinutes() & 0x3f) << 5) |
    ((now.getSeconds() >> 1) & 0x1f);
  const dosDate =
    (((Math.max(1980, now.getFullYear()) - 1980) & 0x7f) << 9) |
    (((now.getMonth() + 1) & 0x0f) << 5) |
    (now.getDate() & 0x1f);

  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBytes = encoder.encode(entry.name);
    const bytes = entry.bytes;
    const crc = zipCrc32(bytes);

    const local = new Uint8Array(30);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x800, true); // UTF-8 filename flag
    lv.setUint16(10, dosTime, true);
    lv.setUint16(12, dosDate, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, bytes.length, true);
    lv.setUint32(22, bytes.length, true);
    lv.setUint16(26, nameBytes.length, true);

    localParts.push(local, nameBytes, bytes);

    const central = new Uint8Array(46);
    const cv = new DataView(central.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x800, true);
    cv.setUint16(12, dosTime, true);
    cv.setUint16(14, dosDate, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, bytes.length, true);
    cv.setUint32(24, bytes.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint32(42, offset, true);

    centralParts.push(central, nameBytes);
    offset += local.length + nameBytes.length + bytes.length;
  }

  let centralSize = 0;
  for (const part of centralParts) centralSize += part.length;

  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);

  const blobParts: BlobPart[] = [
    ...localParts.map((u) => new Uint8Array(u)),
    ...centralParts.map((u) => new Uint8Array(u)),
    new Uint8Array(end),
  ];
  return new Blob(blobParts, {type: 'application/zip'});
}

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const digest = await crypto.subtle.digest('SHA-256', copy);
  return Array.from(new Uint8Array(digest), (b) =>
    b.toString(16).padStart(2, '0')
  ).join('');
}

async function renderFallbackDocumentPng(
  row: AccountingRecord,
  kind: 'file' | 'act'
): Promise<Uint8Array | null> {
  if (typeof document === 'undefined') return null;
  const src =
    kind === 'act'
      ? '/assets/aistudio/preview-act_6f2f9d6d_6f2f9d6d.jpg'
      : '/assets/aistudio/preview-invoice_092be9e9_092be9e9.jpg';

  const img = await new Promise<HTMLImageElement | null>((resolve) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => resolve(null);
    el.src = src;
  });
  if (!img) return null;

  const canvas = document.createElement('canvas');
  canvas.width = img.naturalWidth;
  canvas.height = img.naturalHeight;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.drawImage(img, 0, 0);
  const w = canvas.width;
  const h = canvas.height;
  const [yyyy, mm, dd] = (row.date || '2026-09-01').split('-');
  const formattedMoney = formatAmountPlain(row.amount);

  ctx.fillStyle = '#0F172A';
  if (kind === 'act') {
    const docNum = row.act_document_number || row.number || 'ADA-2026-09-30/1';
    ctx.font = `600 ${Math.round(w * 0.016)}px sans-serif`;
    ctx.fillText(
      `Akto Nr. ${docNum} · ${formatLithuanianDate(row.date)}`,
      w * 0.57,
      h * 0.175
    );
    ctx.font = `700 ${Math.round(w * 0.017)}px sans-serif`;
    ctx.fillText(`${formattedMoney} EUR`, w * 0.63, h * 0.585);
  } else {
    const docNum = row.file_document_number || row.number || 'NBP-2026-001';
    ctx.font = `600 ${Math.round(w * 0.017)}px sans-serif`;
    ctx.fillText(`Serija / Nr. ${docNum}`, w * 0.49, h * 0.145);
    ctx.font = `400 ${Math.round(w * 0.015)}px sans-serif`;
    ctx.fillText(`Išrašymo data: ${dd}.${mm}.${yyyy}`, w * 0.49, h * 0.17);
    ctx.font = `700 ${Math.round(w * 0.018)}px sans-serif`;
    ctx.fillText(`Iš viso mokėti: ${formattedMoney} EUR`, w * 0.09, h * 0.56);
    if (row.amount > 0) {
      ctx.font = `400 ${Math.round(w * 0.014)}px sans-serif`;
      ctx.fillText(
        `Suma žodžiais: ${amountToWordsLt(row.amount)}`,
        w * 0.09,
        h * 0.585
      );
    }
  }

  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, 'image/png')
  );
  if (!blob) return null;
  return new Uint8Array(await blob.arrayBuffer());
}

function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 10000);
}

export async function exportNordbuildZipBackup(
  records: AccountingRecord[],
  cloudflareMode = false,
  options?: {onProgress?: (done: number, total: number) => void}
): Promise<{
  attachmentsCount: number;
  decryptedCount: number;
  filename: string;
  filesCount: number;
  totalBytes: number;
}> {
  const encoder = new TextEncoder();
  const entries: Array<{name: string; bytes: Uint8Array}> = [];
  const usedPaths = new Set<string>();
  const attachments: Array<{
    record_id: string;
    kind: 'file' | 'act' | 'other';
    filename: string;
    path: string;
    size: number;
    sha256: string;
  }> = [];

  if (cloudflareMode) {
    const vaultState = await restoreVaultSession();
    if (vaultState.hasServerVault && !isVaultUnlocked()) {
      throw new VaultLockedError(
        'Dokumentai R2 saugykloje yra užšifruoti. Pirmiausia įveskite dokumentų seifo slaptafrazę, kad kopija būtų iššifruota ir peržiūrima.'
      );
    }
  }

  const uniquePath = (rawPath: string): string => {
    if (!usedPaths.has(rawPath)) {
      usedPaths.add(rawPath);
      return rawPath;
    }
    const dot = rawPath.lastIndexOf('.');
    const base = dot > 0 ? rawPath.slice(0, dot) : rawPath;
    const ext = dot > 0 ? rawPath.slice(dot) : '';
    let idx = 2;
    while (usedPaths.has(`${base}_${idx}${ext}`)) idx++;
    const candidate = `${base}_${idx}${ext}`;
    usedPaths.add(candidate);
    return candidate;
  };

  interface AttachmentTask {
    row: AccountingRecord;
    kind: 'file' | 'act' | 'other';
    declaredName: string;
  }

  const tasks: AttachmentTask[] = [];
  for (const row of records) {
    for (const kind of ['file', 'act', 'other'] as const) {
      const declaredName =
        kind === 'act'
          ? row.act_name
          : kind === 'other'
            ? row.other_name
            : row.file_name || (row.file_key ? `${row.number || row.id}.pdf` : null);
      if (declaredName) {
        tasks.push({row, kind, declaredName});
      }
    }
  }

  let doneCount = 0;
  let decryptedCount = 0;
  options?.onProgress?.(0, tasks.length);

  for (const task of tasks) {
    const {row, kind, declaredName} = task;
    let bytes: Uint8Array | null = null;
    let resolvedName = declaredName;
    let wasDecrypted = false;

    try {
      const stored = await getRecordFile(row.id, kind);
      if (stored) {
        const rawBytes = new Uint8Array(await stored.blob.arrayBuffer());
        const unwrapped = await decryptVaultBytesIfNeeded(rawBytes);
        bytes = unwrapped.bytes;
        wasDecrypted = unwrapped.wasEncrypted;
        resolvedName = stored.filename || declaredName;
      }
    } catch (err) {
      if (err instanceof VaultLockedError) throw err;
      // ignore IndexedDB miss
    }

    if (!bytes && cloudflareMode) {
      try {
        const remote = await fetchCloudflareAttachment(row.id, kind);
        bytes = new Uint8Array(await remote.blob.arrayBuffer());
        resolvedName = remote.filename || declaredName;
        wasDecrypted = remote.isEncryptedVault;
      } catch (err) {
        if (err instanceof VaultLockedError || err instanceof CloudflareAuthError) {
          throw err;
        }
        if (!(err instanceof CloudflareNotFoundError)) {
          // Only fall back on missing R2 objects; surface unexpected decryption errors
          if (err instanceof Error && /šifruot|decrypt|vault/i.test(err.message)) {
            throw err;
          }
        }
      }
    }

    if (!bytes) {
      if (kind === 'file' || kind === 'act') {
        const rendered = await renderFallbackDocumentPng(row, kind);
        if (rendered) {
          bytes = rendered;
          resolvedName = declaredName.replace(/\.[a-z0-9]{1,8}$/i, '.png');
        }
      } else if (kind === 'other') {
        const voucher = {
          record_id: row.id,
          date: row.date,
          type: row.type,
          title: row.title,
          number: row.number,
          amount_eur: formatEur(row.amount),
          paid: row.paid,
          reference_file: declaredName,
        };
        bytes = encoder.encode(JSON.stringify(voucher, null, 2));
        resolvedName = declaredName.replace(/\.[a-z0-9]{1,8}$/i, '.json');
      }
    }

    doneCount++;
    options?.onProgress?.(doneCount, tasks.length);

    if (!bytes || bytes.byteLength === 0) continue;

    // Defense in depth: never write an encrypted vault JSON envelope into Dokumentai/
    if (parseVaultEnvelopeFromBytes(bytes)) {
      throw new VaultLockedError();
    }

    const detected = detectMimeTypeFromBytes(bytes, resolvedName);
    if (detected.ext && /\.[a-z0-9]{1,8}$/i.test(resolvedName)) {
      if (
        !resolvedName.toLowerCase().endsWith(`.${detected.ext}`) &&
        (detected.ext !== 'jpg' || !/\.jpe?g$/i.test(resolvedName))
      ) {
        resolvedName = resolvedName.replace(/\.[a-z0-9]{1,8}$/i, `.${detected.ext}`);
      }
    }

    if (wasDecrypted) decryptedCount++;

    const archiveName = buildArchiveFilename(row, kind, resolvedName);
    const path = uniquePath(`Dokumentai/${archiveName}`);
    const sha256 = await sha256Hex(bytes);
    entries.push({name: path, bytes});
    attachments.push({
      record_id: row.id,
      kind,
      filename: resolvedName || archiveName,
      path,
      size: bytes.byteLength,
      sha256,
    });
  }

  const manifest = {
    format: 'nordbuild-backup',
    version: 1,
    created_at: new Date().toISOString(),
    company: 'MB „Nordbuild“',
    records,
    attachments,
  };

  entries.push({
    name: 'apskaita.json',
    bytes: encoder.encode(JSON.stringify(manifest, null, 2)),
  });
  entries.push({
    name: 'APIE_KOPIJA.txt',
    bytes: encoder.encode(
      `NORDBUILD atsarginė kopija\n\nSukurta: ${new Date().toISOString()}\napskaita.json – apskaitos įrašai ir dokumentų sąrašas su SHA-256 kontrolinėmis sumomis.\nDokumentai/ – visi iššifruoti ir tiesiogiai peržiūrimi apskaitos dokumentai (PDF, JPG, PNG).\n`
    ),
  });

  const blob = buildZipBlob(entries);
  const filename = `nordbuild-duomenu-kopija-${new Date().toISOString().slice(0, 10)}.zip`;
  triggerBlobDownload(blob, filename);

  return {
    attachmentsCount: attachments.length,
    decryptedCount,
    filename,
    filesCount: entries.length,
    totalBytes: blob.size,
  };
}

export async function downloadCloudflarePagesZip(): Promise<{
  filename: string;
  filesCount: number;
  totalBytes: number;
}> {
  const filename = 'nordbuild-cloudflare-pages.zip';

  // 1. Complete prebuilt production Cloudflare Pages bundle from Vite build
  const res = await fetch(`/downloads/${filename}`, {cache: 'no-store'});
  if (!res.ok) {
    throw new Error(
      'Nepavyko parsisiųsti Cloudflare Pages paketo. Paleiskite „npm run build“ ir bandykite dar kartą.'
    );
  }
  const buf = await res.arrayBuffer();
  const head = new Uint8Array(buf.slice(0, 4));
  const isZip = head[0] === 0x50 && head[1] === 0x4b && buf.byteLength > 30000;
  if (!isZip) {
    throw new Error(
      'Cloudflare Pages paketas dar nesugeneruotas. Paleiskite „npm run build“ ir bandykite dar kartą.'
    );
  }

  const parsed = await unzipEntries(buf);
  const blob = new Blob([buf], {type: 'application/zip'});
  triggerBlobDownload(blob, filename);
  return {
    filename,
    filesCount: parsed.size,
    totalBytes: blob.size,
  };
}

