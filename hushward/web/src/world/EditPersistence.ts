// Player edits survive chunk unloading (VoxelStore.edited, in memory) and page reloads (IndexedDB),
// the web counterpart of Godot's VoxelStreamSQLite edits file ("save & continue").
import type { VoxelStore } from './VoxelStore';

const DB = 'hushward';
const STORE = 'chunks';

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE);
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

export class EditPersistence {
  private db: Promise<IDBDatabase> | null = null;
  private timer = 0;
  saving = false;
  /** set by stop(): a restart is wiping this save, so nothing may be written back */
  private stopped = false;

  constructor(private store: VoxelStore, public saveId: string) {}

  private getDb(): Promise<IDBDatabase> {
    if (!this.db) this.db = openDb();
    return this.db;
  }

  /** Load every edited chunk of this save into the store (call before streaming starts). */
  async load(): Promise<number> {
    if (typeof indexedDB === 'undefined') return 0;
    const db = await this.getDb();
    const prefix = this.saveId + '|';
    const range = IDBKeyRange.bound(prefix, prefix + '\uffff');
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, 'readonly');
      const req = tx.objectStore(STORE).openCursor(range);
      let n = 0;
      req.onsuccess = () => {
        const c = req.result;
        if (!c) return resolve(n);
        const [cx, cy, cz] = String(c.key).slice(prefix.length).split(',').map(Number);
        const data = new Int16Array(c.value as ArrayBuffer);
        this.store.markEdited(cx, cy, cz, data);
        this.store.unsaved.delete(`${cx},${cy},${cz}`);
        n++;
        c.continue();
      };
      req.onerror = () => reject(req.error);
    });
  }

  /** Write the edited chunks changed since the last save (a few KB each; async, off the frame). */
  async flush(): Promise<void> {
    if (this.stopped || this.saving || this.store.unsaved.size === 0 || typeof indexedDB === 'undefined') return;
    this.saving = true;
    try {
      const db = await this.getDb();
      const keys = [...this.store.unsaved];
      this.store.unsaved.clear();
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE, 'readwrite');
        const os = tx.objectStore(STORE);
        for (const k of keys) {
          const d = this.store.edited.get(k);
          if (d) os.put(d.slice().buffer, this.saveId + '|' + k);
        }
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    } finally {
      this.saving = false;
    }
  }

  /** Save every `seconds` while there are changes, and when the page is hidden. */
  autoSave(seconds = 3): void {
    clearInterval(this.timer);
    this.timer = window.setInterval(() => void this.flush(), seconds * 1000);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') void this.flush();
    });
  }

  /** Stop saving for good (restart): no timer, no flush on hide, in-memory edits dropped from the queue. */
  stop(): void {
    this.stopped = true;
    clearInterval(this.timer);
    this.store.unsaved.clear();
  }

  /** Erase this save's edits (new run / game over). */
  async clear(): Promise<void> {
    if (typeof indexedDB === 'undefined') return;
    const db = await this.getDb();
    const prefix = this.saveId + '|';
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).delete(IDBKeyRange.bound(prefix, prefix + '\uffff'));
      tx.oncomplete = () => resolve();
    });
  }
}
