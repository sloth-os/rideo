import type { SoundDesign } from '@rideo/shared';
import { create } from 'zustand';
import { api } from '../../lib/api';

/**
 * Sound designs work offline (docs/design/sound-design.md#offline): every change goes into the browser first
 * (IndexedDB `rideo-sounds`), and is saved to the project a second after the last change. A save that cannot reach the
 * studio leaves the draft in the browser, unsaved, and is tried again on the next `online` event, reconnect or every
 * 15 s. The Sound lab's scope (`lab`) is only ever kept in the browser.
 */

export const LAB = 'lab';
const DB = 'rideo-sounds';
const STORE = 'drafts';
const SAVE_AFTER_MS = 1000;
const RETRY_MS = 15_000;

/** `local`: kept only in the browser (the lab); `offline`: waiting for the studio; `error`: refused by it. */
export type SaveState = 'saved' | 'pending' | 'saving' | 'offline' | 'error' | 'local';

export interface DraftRecord {
  key: string;
  scope: string;
  id: string;
  design: SoundDesign;
  /** Not on the server yet (made in this tab, maybe offline). */
  isNew: boolean;
  changedAt: number;
}

let opening: Promise<IDBDatabase> | null = null;
function db(): Promise<IDBDatabase> {
  if (!opening)
    opening = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: 'key' });
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  return opening;
}
async function tx<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const d = await db();
  return new Promise((resolve, reject) => {
    const req = fn(d.transaction(STORE, mode).objectStore(STORE));
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
const idbPut = (rec: DraftRecord) => tx('readwrite', (s) => s.put(rec)).catch(() => undefined);
const idbDelete = (key: string) => tx('readwrite', (s) => s.delete(key)).catch(() => undefined);
const idbAll = () =>
  tx<DraftRecord[]>('readonly', (s) => s.getAll() as IDBRequest<DraftRecord[]>).catch(() => []);

const keyOf = (scope: string, id: string) => `${scope}/${id}`;

/** An error from the studio, or a request that never got there (offline, refused connection). */
function unreachable(err: unknown): boolean {
  const status = (err as { status?: number } | null)?.status;
  return !status || (typeof navigator !== 'undefined' && navigator.onLine === false);
}

interface SoundsState {
  drafts: Record<string, DraftRecord>;
  status: Record<string, { state: SaveState; error?: string }>;
  loaded: Record<string, boolean>;
  /** Reads a scope's drafts from the browser (and sends a project's unsaved ones). */
  load(scope: string): Promise<void>;
  /** A change: kept in the browser at once, saved to the project soon. */
  edit(scope: string, design: SoundDesign, opts?: { isNew?: boolean }): void;
  /** Forgets a draft (the lab's delete). */
  discard(scope: string, id: string): void;
  /** Saves a project's waiting drafts now (before a bounce, on reconnect). */
  flush(scope?: string): Promise<void>;
}

const timers = new Map<string, ReturnType<typeof setTimeout>>();

export const useSoundDrafts = create<SoundsState>((set, get) => {
  const setStatus = (key: string, state: SaveState, error?: string) =>
    set((s) => ({ status: { ...s.status, [key]: { state, ...(error ? { error } : {}) } } }));

  const save = async (key: string): Promise<void> => {
    const d = get().drafts[key];
    if (!d || d.scope === LAB) return;
    setStatus(key, 'saving');
    try {
      if (d.isNew) {
        try {
          await api.createSound(d.scope, { id: d.id, design: d.design });
        } catch (err) {
          // made before, by an earlier try whose answer was lost: a replace
          if ((err as { status?: number }).status === 422) await api.updateSound(d.scope, d.id, d.design);
          else throw err;
        }
      } else await api.updateSound(d.scope, d.id, d.design);
      const cur = get().drafts[key];
      if (cur && cur.changedAt === d.changedAt) {
        set((s) => {
          const drafts = { ...s.drafts };
          delete drafts[key];
          return { drafts };
        });
        await idbDelete(key);
        setStatus(key, 'saved');
      } else if (cur) {
        // changed while it was saved: the newer draft is no longer new
        const next = { ...cur, isNew: false };
        set((s) => ({ drafts: { ...s.drafts, [key]: next } }));
        void idbPut(next);
        schedule(key);
      }
    } catch (err) {
      if (unreachable(err)) setStatus(key, 'offline');
      else if ((err as { status?: number }).status === 404 && !d.isNew) {
        // deleted elsewhere, or never saved: create it
        const next = { ...d, isNew: true };
        set((s) => ({ drafts: { ...s.drafts, [key]: next } }));
        void idbPut(next);
        schedule(key, 0);
      } else setStatus(key, 'error', (err as Error).message);
    }
  };

  const schedule = (key: string, ms = SAVE_AFTER_MS) => {
    clearTimeout(timers.get(key));
    if (get().drafts[key]?.scope === LAB) return;
    setStatus(key, 'pending');
    timers.set(
      key,
      setTimeout(() => {
        timers.delete(key);
        void save(key);
      }, ms),
    );
  };

  if (typeof window !== 'undefined') {
    window.addEventListener('online', () => void get().flush());
    setInterval(() => {
      if (Object.values(get().status).some((s) => s.state === 'offline')) void get().flush();
    }, RETRY_MS);
  }

  return {
    drafts: {},
    status: {},
    loaded: {},
    async load(scope) {
      if (get().loaded[scope]) return;
      const all = (await idbAll()).filter((r) => r.scope === scope);
      set((s) => ({
        loaded: { ...s.loaded, [scope]: true },
        drafts: { ...s.drafts, ...Object.fromEntries(all.map((r) => [r.key, r])) },
        status: {
          ...s.status,
          ...Object.fromEntries(
            all.map((r) => [r.key, { state: scope === LAB ? 'local' : 'offline' } as const]),
          ),
        },
      }));
      if (scope !== LAB) for (const r of all) schedule(r.key, 0);
    },
    edit(scope, design, opts = {}) {
      const key = keyOf(scope, design.id);
      const prev = get().drafts[key];
      const rec: DraftRecord = {
        key,
        scope,
        id: design.id,
        design: { ...design, updatedAt: new Date().toISOString() },
        isNew: opts.isNew ?? prev?.isNew ?? false,
        changedAt: Date.now(),
      };
      set((s) => ({ drafts: { ...s.drafts, [key]: rec } }));
      void idbPut(rec);
      if (scope === LAB) setStatus(key, 'local');
      else schedule(key);
    },
    discard(scope, id) {
      const key = keyOf(scope, id);
      clearTimeout(timers.get(key));
      set((s) => {
        const drafts = { ...s.drafts };
        delete drafts[key];
        return { drafts };
      });
      void idbDelete(key);
    },
    async flush(scope) {
      const keys = Object.values(get().drafts)
        .filter((d) => d.scope !== LAB && (!scope || d.scope === scope))
        .map((d) => d.key);
      for (const key of keys) {
        clearTimeout(timers.get(key));
        await save(key);
      }
    },
  };
});

/** A draft's design over the server's: the draft's content, the server's bounce and reviews. */
export function shown(
  server: SoundDesign | undefined,
  draft: DraftRecord | undefined,
): SoundDesign | undefined {
  if (!draft) return server;
  if (!server) return draft.design;
  const { name, intent, durationSec, seed, layers, master } = draft.design;
  return { ...server, name, intent, durationSec, seed, layers, master };
}

export const draftKey = keyOf;
