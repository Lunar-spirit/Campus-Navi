// storage.ts — autosave. The project (JSON) goes to localStorage; the plan image (too big for that)
// goes to IndexedDB, one per floor. Everything is wrapped so a blocked or full storage never breaks the Studio.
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

/** Each floor has its own plan image (key "plan:<floorId>"). */
const planKey = (floorId: string) => `plan:${floorId}`;

export async function savePlan(floorId: string, blob: Blob | null): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      if (blob) tx.objectStore(STORE).put(blob, planKey(floorId));
      else tx.objectStore(STORE).delete(planKey(floorId));
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    /* not saved: the plan has to be uploaded again next time */
  }
}

function get(db: IDBDatabase, key: string): Promise<Blob | null> {
  return new Promise((resolve) => {
    const req = db.transaction(STORE).objectStore(STORE).get(key);
    req.onsuccess = () => resolve((req.result as Blob | undefined) ?? null);
    req.onerror = () => resolve(null);
  });
}

/**
 * The floor's plan image. A plan saved by the one-floor Studio (key "plan") belongs to the floor
 * that was open then: pass adoptOld for that floor and it is moved to the floor's own key.
 */
export async function loadPlan(floorId: string, adoptOld = false): Promise<Blob | null> {
  try {
    const db = await openDb();
    const own = await get(db, planKey(floorId));
    if (own || !adoptOld) return own;
    const old = await get(db, 'plan');
    if (old) {
      await savePlan(floorId, old);
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).delete('plan');
    }
    return old;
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
