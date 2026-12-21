import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { apiClient } from '../../api/client';
import type { BookDetail, ChapterPosition } from '../../types/books';

// 只同步段序、段内千分比和短指纹。章节编辑后在同文段中就近重定位，不上传正文。
function fingerprint(element: Element) {
  const value = (element.textContent || '').trim().replace(/\s+/g, ' ');
  let hash = 2166136261;
  for (let i = 0; i < value.length; i++) hash = Math.imul(hash ^ value.charCodeAt(i), 16777619);
  return (hash >>> 0).toString(16).padStart(8, '0');
}

export function useChapterPosition(book: BookDetail | null, owner: string | undefined, postId: string,
  scroller: RefObject<HTMLElement | null>, zen: boolean, resume: boolean) {
  const [note, setNote] = useState('');
  const restored = useRef(false);
  const queue = useRef<(value: ChapterPosition) => void>(() => {});
  const series = book?.id;
  const revision = book?.position_revision;
  const saved = book?.position;
  useEffect(() => {
    if (!owner || !series || revision === undefined) return;
    let version = revision;
    let timer = 0;
    let sending = false;
    let disposed = false;
    let stopped = false;
    let last = 0;
    let pending: ChapterPosition | undefined;
    const flush = async () => {
      window.clearTimeout(timer);
      timer = 0;
      if (stopped || sending || !pending) return;
      const next = pending;
      pending = undefined;
      sending = true;
      last = Date.now();
      try {
        const response = await apiClient.put('/books/' + series + '/position', {
          ...next, revision: version, owner_id: owner,
        });
        version = response.data.revision;
        if (!disposed) setNote('阅读进度已同步');
      } catch (err: any) {
        const status = err.response?.status;
        stopped = [404, 409, 401, 403].includes(status);
        if (!disposed) setNote(status === 409 ? '其他页面已更新进度，刷新后可继续同步' :
          status === 404 ? '本章已不可用，未同步进度' : '进度未同步，请检查网络后继续阅读');
      } finally {
        sending = false;
        if (pending && !stopped) {
          if (disposed) void flush();
          else timer = window.setTimeout(flush, 4000);
        }
      }
    };
    queue.current = value => {
      if (stopped) return;
      pending = value;
      if (sending || timer) return;
      timer = window.setTimeout(flush, Math.max(500, Math.min(4000, last + 4000 - Date.now())));
    };
    const hide = () => { if (document.hidden) void flush(); };
    document.addEventListener('visibilitychange', hide);
    return () => {
      disposed = true;
      queue.current = () => {};
      document.removeEventListener('visibilitychange', hide);
      void flush();
    };
  }, [owner, series, revision]);

  useLayoutEffect(() => {
    if (!owner || !series) return;
    const root = zen ? null : scroller.current;
    const body = (root ?? document).querySelector('.wb-article-prose');
    if (!body) return;
    const plain = body.querySelectorAll('[data-plain-line]');
    const nodes = Array.from(plain.length ? plain : body.children);
    if (!nodes.length) return;
    const top = () => root ? root.getBoundingClientRect().top + 12 : 84;
    const target = root ?? window;
    let timer = 0;
    let dirty = false;
    const checkpoint = () => {
      window.clearTimeout(timer);
      timer = 0;
      if (!dirty || !body.isConnected) return;
      dirty = false;
      const line = top();
      let lo = 0;
      let hi = nodes.length;
      while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        if (nodes[mid].getBoundingClientRect().bottom <= line) lo = mid + 1;
        else hi = mid;
      }
      const paragraph = Math.min(lo, nodes.length - 1);
      const rect = nodes[paragraph].getBoundingClientRect();
      if (!rect.height || nodes[0].getBoundingClientRect().top > line + 20) return;
      const fraction = Math.round(1000 * Math.max(0, Math.min(1, (line - rect.top) / rect.height)));
      queue.current({ post_id: postId, paragraph, fingerprint: fingerprint(nodes[paragraph]), fraction });
    };
    const onScroll = () => {
      dirty = true;
      if (!timer) timer = window.setTimeout(checkpoint, 180);
    };
    if (resume && !restored.current && saved?.post_id === postId) {
      restored.current = true;
      let index = Math.min(saved.paragraph, nodes.length - 1);
      let exact = fingerprint(nodes[index]) === saved.fingerprint;
      if (!exact) {
        for (let distance = 1; distance < nodes.length; distance++) {
          const near = [index - distance, index + distance].find(i => nodes[i] && fingerprint(nodes[i]) === saved.fingerprint);
          if (near !== undefined) { index = near; exact = true; break; }
        }
      }
      const rect = nodes[index].getBoundingClientRect();
      target.scrollBy({ top: rect.top - top() + rect.height * saved.fraction / 1000, behavior: 'instant' });
      if (!exact) setNote('章节内容已变化，已定位到相近段落');
    }
    const frame = requestAnimationFrame(() => target.addEventListener('scroll', onScroll, { passive: true }));
    return () => {
      cancelAnimationFrame(frame);
      target.removeEventListener('scroll', onScroll);
      checkpoint();
    };
  }, [owner, series, postId, scroller, zen, resume, saved]);
  return note;
}
