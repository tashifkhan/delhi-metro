import { readJson, writeJson } from './webStore';

/**
 * One JSON document per cache key, held in `localStorage`.
 *
 * Native keeps the same documents in SQLite (`offlineStoreRepository.ts`).
 * Both sides expose this shape so the services never branch on platform.
 */
export interface OfflineDocument<T> {
  payload: T;
  savedAt: number;
}

const PREFIX = 'dmrc:offline:';
const memory = new Map<string, OfflineDocument<unknown>>();

// Fires when another tab stores something, which may be newer than what this
// one remembers. The key is null when that tab cleared everything.
window.addEventListener('storage', ({ key }) => {
  if (key === null) memory.clear();
  else if (key.startsWith(PREFIX)) memory.delete(key.slice(PREFIX.length));
});

export const offlineStore = {
  async get<T>(key: string): Promise<OfflineDocument<T> | null> {
    const cached = memory.get(key) as OfflineDocument<T> | undefined;
    if (cached) return cached;

    const stored = readJson<OfflineDocument<T>>(PREFIX + key);
    if (!stored || typeof stored.savedAt !== 'number' || !('payload' in stored)) {
      return null;
    }
    memory.set(key, stored);
    return stored;
  },

  async put<T>(key: string, payload: T): Promise<number> {
    const document: OfflineDocument<T> = { payload, savedAt: Date.now() };
    memory.set(key, document);
    writeJson(PREFIX + key, document);
    return document.savedAt;
  },
};
