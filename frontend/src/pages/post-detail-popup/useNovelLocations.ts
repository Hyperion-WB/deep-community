import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import {
  captureParagraphBookmark, findChapterHits, jumpToNovelRange, locateParagraphBookmark,
  maxParagraphBookmarks, readParagraphBookmarks, restoreNovelAnchor, writeParagraphBookmarks,
  type ParagraphBookmark,
} from './novelLocations';

type Panel = 'search' | 'bookmarks' | null;
const highlightName = 'wb-novel-hit';

export function useNovelLocations(
  scroller: RefObject<HTMLElement | null>, key: string, chapterId: string,
  chapterTitle: string, content: string, entry: ParagraphBookmark | undefined,
  onChapter: (mark: ParagraphBookmark) => void,
) {
  const [panel, setPanel] = useState<Panel>(null);
  const [query, setQuery] = useState('');
  const [search, setSearch] = useState<({ query: string; content: string } & ReturnType<typeof findChapterHits>) | null>(null);
  const [hitIndex, setHitIndex] = useState(0);
  const [bookmarks, setBookmarks] = useState(() => readParagraphBookmarks(key));
  const [notice, setNotice] = useState('');
  const [jump, setJump] = useState<ParagraphBookmark>();
  const lastEntry = useRef<ParagraphBookmark>(undefined);
  const term = query.trim();
  const current = search?.query === term && search.content === content ? search : null;

  useEffect(() => {
    if (panel !== 'search' || !term) return;
    const delay = window.setTimeout(() => {
      if (!scroller.current) return;
      setHitIndex(0);
      setSearch({ query: term, content, ...findChapterHits(scroller.current, term) });
    }, 120);
    return () => window.clearTimeout(delay);
  }, [panel, term, scroller, content]);

  useLayoutEffect(() => {
    const hit = panel === 'search' ? current?.hits[hitIndex] : undefined;
    const root = scroller.current;
    if (!hit || !root || !root.contains(hit.node)) return;
    const highlights = typeof Highlight !== 'undefined' && typeof CSS !== 'undefined'
      ? CSS.highlights as (HighlightRegistry & Pick<Map<string, Highlight>, 'set' | 'delete'>) | undefined : undefined;
    if (highlights) highlights.set(highlightName, new Highlight(hit.range));
    else hit.node.classList.add('wb-novel-hit-fallback');
    jumpToNovelRange(root, hit);
    return () => {
      if (highlights) highlights.delete(highlightName);
      else hit.node.classList.remove('wb-novel-hit-fallback');
    };
  }, [panel, current, hitIndex, scroller]);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(''), 3800);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const move = (direction: number) => {
    const count = current?.hits.length ?? 0;
    if (count) setHitIndex(index => (index + direction + count) % count);
  };

  useEffect(() => {
    setBookmarks(readParagraphBookmarks(key));
    const sync = (event: StorageEvent) => {
      if (event.key === key || event.key === null) setBookmarks(readParagraphBookmarks(key));
    };
    window.addEventListener('storage', sync);
    return () => window.removeEventListener('storage', sync);
  }, [key]);

  useLayoutEffect(() => {
    const mark = jump ?? (entry !== lastEntry.current ? entry : undefined);
    const root = scroller.current;
    if (!mark || !root || mark.chapterId !== chapterId) return;
    lastEntry.current = entry;
    if (jump) setJump(undefined);
    const located = locateParagraphBookmark(root, mark);
    if (!located) {
      setNotice('当前正文没有可定位的段落');
      return;
    }
    restoreNovelAnchor(root, located);
    setNotice(located.exact ? '已跳到书签段落' : '正文已改动，已定位到附近段落');
    if (jump) root.focus({ preventScroll: true });
  }, [entry, jump, chapterId, scroller]);

  const save = () => {
    const root = scroller.current;
    if (!root) return;
    const mark = captureParagraphBookmark(root, chapterId, chapterTitle);
    if (!mark) { setNotice('暂时没有可保存的正文段落'); return; }
    const saved = readParagraphBookmarks(key);
    if (saved.some(item => item.chapterId === chapterId && item.index === mark.index && item.fingerprint === mark.fingerprint)) {
      setNotice('这一段已经保存');
      return;
    }
    if (saved.length >= maxParagraphBookmarks) { setNotice('书签已满，请先移除不需要的段落书签'); return; }
    const next = [mark, ...saved];
    if (!writeParagraphBookmarks(key, next)) { setNotice('浏览器无法保存书签，请检查存储设置'); return; }
    setBookmarks(next);
    setNotice('已保存当前段落');
  };

  const remove = (id: string) => {
    const next = readParagraphBookmarks(key).filter(mark => mark.id !== id);
    if (!writeParagraphBookmarks(key, next)) { setNotice('未能移除书签，请重试'); return; }
    setBookmarks(next);
    setNotice('已移除段落书签');
  };

  const openMark = (mark: ParagraphBookmark) => {
    setPanel(null);
    if (mark.chapterId === chapterId) setJump(mark);
    else onChapter(mark);
  };

  return {
    panel, setPanel, query, setQuery, term, current, hitIndex, move,
    notice, bookmarks, save, remove, openMark,
  };
}
