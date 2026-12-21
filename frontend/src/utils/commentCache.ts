import { apiClient } from '../api/client';

/**
 * 评论首屏短缓存：
 * - 帖子打开时预取第一页，评论区抽屉打开时直接复用，避免「点开评论区还要等 1 秒」
 * - 只缓存第一页，TTL 30 秒；发评论/删除评论时通过 refreshToken 绕过并覆盖
 * - 按浏览器当前登录用户缓存，is_liked 不会串号
 */
export type CachedComments = {
  at: number;
  items: any[];
  hasMore: boolean;
  total: number;
};

const TTL = 30_000;
const store = new Map<string, CachedComments>();
const keyOf = (postId: string, page: number, size: number) => `${postId}:${page}:${size}`;

export function readCommentCache(postId: string, page = 1, size = 20): CachedComments | null {
  const key = keyOf(postId, page, size);
  const hit = store.get(key);
  if (!hit) return null;
  if (Date.now() - hit.at > TTL) {
    store.delete(key);
    return null;
  }
  return hit;
}

export function writeCommentCache(
  postId: string,
  page: number,
  size: number,
  items: any[],
  hasMore: boolean,
  total: number,
): void {
  store.set(keyOf(postId, page, size), { at: Date.now(), items, hasMore, total });
}

export function invalidateCommentCache(postId?: string): void {
  if (!postId) {
    store.clear();
    inFlight.clear();
    return;
  }
  for (const key of store.keys()) {
    if (key.startsWith(`${postId}:`)) store.delete(key);
  }
  for (const key of inFlight.keys()) {
    if (key.startsWith(`${postId}:`)) inFlight.delete(key);
  }
}

const inFlight = new Map<string, Promise<CachedComments | null>>();

export function prefetchComments(postId: string, page = 1, size = 20): Promise<CachedComments | null> {
  const cached = readCommentCache(postId, page, size);
  if (cached) return Promise.resolve(cached);
  const key = keyOf(postId, page, size);
  const pending = inFlight.get(key);
  if (pending) return pending;

  const request = apiClient.get(`/comments/post/${postId}`, { params: { page, size } })
    .then(({ data, headers }) => {
      if (!Array.isArray(data)) return null;
      const hasMore = headers['x-comments-has-more'] !== undefined
        ? headers['x-comments-has-more'] === '1' : data.length >= size;
      const headerTotal = Number(headers['x-comments-total'] || 0);
      const total = Number.isFinite(headerTotal) ? headerTotal : 0;
      if (inFlight.get(key) === request) writeCommentCache(postId, page, size, data, hasMore, total);
      return { at: Date.now(), items: data, hasMore, total };
    })
    .catch(() => null)
    .finally(() => { if (inFlight.get(key) === request) inFlight.delete(key); });
  inFlight.set(key, request);
  return request;
}
