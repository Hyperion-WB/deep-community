import { useEffect, useLayoutEffect, useState, type RefObject } from 'react';
import { captureNovelCheckpoint, locateParagraphBookmark, restoreNovelAnchor } from './novelLocations';
import { checkpointKey, parseCheckpoints, recordCheckpoint } from './novelProgress';

export function useNovelCheckpoint(scroller: RefObject<HTMLElement | null>, owner: string, book: string, chapterId: string) {
  const key = checkpointKey(owner, book);
  const read = () => {
    try { return parseCheckpoints(localStorage.getItem(key), Date.now()); } catch { return []; }
  };
  const [entry, setEntry] = useState(() => ({ key, chapterId, mark: read().find(row => row.chapterId === chapterId) }));
  const [notice, setNotice] = useState('');
  const saved = entry.key === key && entry.chapterId === chapterId ? entry.mark : undefined;
  useLayoutEffect(() => {
    const root = scroller.current;
    if (!root) return;
    const getRecords = () => {
      try { return parseCheckpoints(localStorage.getItem(key), Date.now()); } catch { return []; }
    };
    setEntry({ key, chapterId, mark: getRecords().find(row => row.chapterId === chapterId) });
    setNotice('');
    let timer = 0;
    let dirty = false;
    let lastTop = root.scrollTop;
    const flush = () => {
      window.clearTimeout(timer);
      timer = 0;
      if (!dirty || !root.isConnected || !root.clientHeight) return;
      dirty = false;
      const progress = captureNovelCheckpoint(root);
      if (!progress) return;
      const updated = { ...progress, chapterId, updatedAt: Date.now() };
      try { localStorage.setItem(key, JSON.stringify(recordCheckpoint(getRecords(), updated))); } catch { /* storage is optional */ }
    };
    const scroll = () => {
      if (Math.abs(lastTop - root.scrollTop) < 8) return;
      lastTop = root.scrollTop;
      dirty = true;
      if (!timer) timer = window.setTimeout(flush, 360);
    };
    const visibility = () => { if (document.hidden) flush(); };
    root.addEventListener('scroll', scroll, { passive: true });
    window.addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', visibility);
    return () => {
      root.removeEventListener('scroll', scroll);
      window.removeEventListener('pagehide', flush);
      document.removeEventListener('visibilitychange', visibility);
      flush();
    };
  }, [chapterId, key, scroller]);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(''), 3200);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const restore = () => {
    const root = scroller.current;
    if (!root || !saved) return;
    const anchor = locateParagraphBookmark(root, saved);
    if (!anchor) return;
    restoreNovelAnchor(root, anchor);
    setNotice(anchor.exact ? '已回到上次读的位置' : '章节有改动，已回到附近的段落');
  };
  return { saved, restore, notice };
}
