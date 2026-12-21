/**
 * 页面级本地缓存（内存 + sessionStorage）：
 * - 再次进入页面先渲染上次内容，再后台请求校准（stale-while-revalidate）
 * - sessionStorage 让刷新后也能秒开；按 key 区分筛选条件
 * - 读写失败（隐私模式/配额满）一律静默降级，不影响正常请求
 */
const PREFIX = 'geek_page_cache:';
const memory = new Map<string, { at: number; data: any }>();

export interface PageCacheEntry<T> {
  data: T;
  at: number;
  /** 距今小于 ttl 视为新鲜，可用于跳过重复请求 */
  fresh: boolean;
}

export const readPageCache = <T,>(key: string, ttl = 60_000, persist = false): PageCacheEntry<T> | null => {
  const hit = memory.get(key);
  if (hit) return { ...hit, fresh: Date.now() - hit.at < ttl };
  if (!persist) return null;
  try {
    const raw = sessionStorage.getItem(PREFIX + key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { at: number; data: T };
    if (!parsed || typeof parsed.at !== 'number') return null;
    memory.set(key, parsed);
    return { ...parsed, fresh: Date.now() - parsed.at < ttl };
  } catch {
    return null;
  }
};

export const writePageCache = <T,>(key: string, data: T, persist = false): void => {
  const entry = { at: Date.now(), data };
  memory.set(key, entry);
  if (!persist) return;
  try {
    sessionStorage.setItem(PREFIX + key, JSON.stringify(entry));
  } catch {
    /* 超配额或隐私模式：只保留内存缓存 */
  }
};

export const dropPageCache = (keyPrefix: string): void => {
  for (const key of [...memory.keys()]) {
    if (key.startsWith(keyPrefix)) memory.delete(key);
  }
  try {
    for (let i = sessionStorage.length - 1; i >= 0; i -= 1) {
      const key = sessionStorage.key(i) || '';
      if (key.startsWith(PREFIX + keyPrefix)) sessionStorage.removeItem(key);
    }
  } catch {
    /* ignore */
  }
};
