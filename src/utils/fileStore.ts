const STORE_NAME = 'attachments';
const DB_NAME = 'nordbuild-files-v1';

export interface StoredRecordFile {
  key: string;
  filename: string;
  mimeType: string;
  blob: Blob;
  updatedAt: string;
}

function openFileDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, {keyPath: 'key'});
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export function guessMimeType(filename: string): string {
  const lower = filename.toLowerCase();
  if (lower.endsWith('.pdf')) return 'application/pdf';
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  return 'application/octet-stream';
}

export async function saveRecordFile(
  recordId: string,
  kind: 'file' | 'act' | 'other',
  data: Blob | Uint8Array,
  filename: string,
  mimeType?: string
): Promise<void> {
  const db = await openFileDb();
  const resolvedMime =
    mimeType ||
    (data instanceof Blob && data.type ? data.type : guessMimeType(filename));
  const blob =
    data instanceof Blob
      ? data
      : new Blob([new Uint8Array(data)], {type: resolvedMime});

  const payload: StoredRecordFile = {
    key: `${recordId}:${kind}`,
    filename,
    mimeType: resolvedMime,
    blob,
    updatedAt: new Date().toISOString(),
  };

  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put(payload);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error);
    };
  });
}

export async function getRecordFile(
  recordId: string,
  kind: 'file' | 'act' | 'other'
): Promise<StoredRecordFile | null> {
  const db = await openFileDb();
  return new Promise((resolve, reject) => {
    const req = db
      .transaction(STORE_NAME, 'readonly')
      .objectStore(STORE_NAME)
      .get(`${recordId}:${kind}`);
    req.onsuccess = () => {
      db.close();
      resolve((req.result as StoredRecordFile | undefined) || null);
    };
    req.onerror = () => {
      db.close();
      reject(req.error);
    };
  });
}

export async function deleteRecordFile(
  recordId: string,
  kind: 'file' | 'act' | 'other'
): Promise<void> {
  const db = await openFileDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).delete(`${recordId}:${kind}`);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error);
    };
  });
}
