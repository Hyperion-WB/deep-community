import { apiClient, authOwner, authSnapshot } from '../api/client';

/**
 * Small in-flight/TTL cache. Most endpoints are public, but bootstrap also
 * contains account-specific unread counts and festival data. A newly signed-in
 * account must never reuse a guest or previous account's cached result.
 */
type Entry = { at: number; expiresAt: number; promise: Promise<any> };
const store = new Map<string, Entry>();
const MAX_ENTRIES = 96;

export function sharedGet<T = any>(
  url: string,
  ttl = 30_000,
  params?: Record<string, unknown>,
): Promise<T> {
  const session = authSnapshot();
  const scope = JSON.stringify([authOwner(session.token), session.logoutStamp]);
  const base = params ? `${url}?${JSON.stringify(params)}` : url;
  const key = base + '::viewer=' + scope;
  const now = Date.now();
  const hit = store.get(key);
  if (hit && now < hit.expiresAt && now - hit.at < ttl) {
    // Keep the most recently used result near the end for bounded eviction.
    store.delete(key);
    store.set(key, hit);
    return hit.promise as Promise<T>;
  }
  for (const [cachedKey, entry] of store) if (entry.expiresAt <= now) store.delete(cachedKey);
  if (store.size >= MAX_ENTRIES) {
    const oldest = store.keys().next().value;
    if (oldest !== undefined) store.delete(oldest);
  }
  const promise = apiClient.get<T>(url, { params }).then(res => res.data);
  store.set(key, { at: now, expiresAt: now + Math.max(0, ttl), promise });
  promise.catch(() => {
    if (store.get(key)?.promise === promise) store.delete(key);
  });
  return promise;
}

export function clearSharedGet(prefix?: string): void {
  if (!prefix) {
    store.clear();
    return;
  }
  for (const key of [...store.keys()]) {
    if (key.startsWith(prefix)) store.delete(key);
  }
}
