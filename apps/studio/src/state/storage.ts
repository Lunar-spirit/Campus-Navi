// storage.ts — autosave. The project (JSON) goes to localStorage; the plan image (too big for that)
// goes to IndexedDB. Everything is wrapped so a blocked or full storage never breaks the Studio.
import { StudioDocSchema, type StudioDoc } from '@campus-nav/core';

const DOC_KEY = 'campus-studio:doc';
const DB = 'campus-studio';
const STORE = 'files';

export function loadDoc(): StudioDoc | null {
  try {
    const raw = localStorage.getItem(DOC_KEY);
    if (!raw) return null;
    const parsed = StudioDocSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export function saveDoc(doc: StudioDoc): boolean {
  try {
    localStorage.setItem(DOC_KEY, JSON.stringify(doc));
    return true;
  } catch {
    return false;
  }
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function savePlan(blob: Blob | null): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      if (blob) tx.objectStore(STORE).put(blob, 'plan');
      else tx.objectStore(STORE).delete('plan');
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    /* not saved: the plan has to be uploaded again next time */
  }
}

export async function loadPlan(): Promise<Blob | null> {
  try {
    const db = await openDb();
    return await new Promise((resolve) => {
      const req = db.transaction(STORE).objectStore(STORE).get('plan');
      req.onsuccess = () => resolve((req.result as Blob | undefined) ?? null);
      req.onerror = () => resolve(null);
    });
  } catch {
    return null;
  }
}

/** Saves a file to the user's downloads. */
export function download(name: string, data: unknown): void {
  const blob = new Blob([JSON.stringify(data, null, 2) + '\n'], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
