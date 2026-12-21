import { useEffect, useRef, useState } from 'react';
import { apiClient } from '../api/client';
import { DiscoverySearch } from './DiscoverySearch';
import { CustomDropdown } from './CustomDropdown';
import { Bookmark } from 'lucide-react';
import { chapterTitle, type BookDetail } from '../types/books';

interface Props {
  book: BookDetail;
  currentId?: string;
  bookmarksOnly?: boolean;
  onRead: (postId: string) => void;
}

export function BookChapterList({ book, currentId, bookmarksOnly, onRead }: Props) {
  const size = 40;
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [anchor, setAnchor] = useState(currentId);
  const [retry, setRetry] = useState(0);
  const [failed, setFailed] = useState(false);
  const controls = useRef<HTMLDivElement>(null);
  const chapterList = useRef<HTMLOListElement>(null);
  const [jumpCount, setJumpCount] = useState(0);
  const [result, setResult] = useState<{
    chapters: BookDetail['chapters']; bookmark_ids: string[]; page: number; total: number;
  }>();
  // The first shelf page is already present in the detail response. Old servers
  // may return the whole catalogue; even then render only the current slice.
  const legacy = !book.window_size;
  const firstPage = !legacy && !search && !bookmarksOnly && !currentId && !anchor && page === 1;
  useEffect(() => {
    setFailed(false);
    setResult(undefined);
    if (legacy || firstPage) return;
    const controller = new AbortController();
    apiClient.get('/books/' + book.id + '/chapters', { signal: controller.signal,
      params: { page, size, q: search, around: anchor, bookmarks_only: !!bookmarksOnly } })
      .then(({ data }) => { if (!controller.signal.aborted) setResult(data); })
      .catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [book.id, book.bookmark_ids, page, search, anchor, bookmarksOnly, retry, firstPage, legacy]);
  const bookmarks = new Set(result?.bookmark_ids ?? book.bookmark_ids);
  const local = legacy ? book.chapters.filter(chapter => (!bookmarksOnly || bookmarks.has(chapter.id)) &&
    (!search || chapter.title.toLowerCase().includes(search.toLowerCase()) || chapter.number === Number(search.replace(/[第章 ]/g,'')))) : [];
  const localIndex = anchor ? local.findIndex(chapter => chapter.id === anchor) : -1;
  const active = legacy && localIndex >= 0 ? Math.floor(localIndex / size) + 1 : firstPage ? 1 : result?.page ?? page;
  const total = legacy ? local.length : firstPage ? book.chapter_count ?? book.chapters.length : result?.total ?? 0;
  // Work detail already has a small window around the chapter. Show it while
  // the actual catalogue page arrives, not as if it were the complete list.
  const showSeed = !legacy && !result && !firstPage && !search && !bookmarksOnly && !!anchor &&
    book.chapters.some(chapter => chapter.id === anchor);
  const chapters = legacy ? local.slice((active - 1) * size, active * size) :
    firstPage || showSeed ? book.chapters : result?.chapters;
  const pages = Math.ceil(total / size);
  const switchPage = (next: number) => {
    setAnchor(undefined);
    setPage(next);
    controls.current?.scrollIntoView({ block: 'nearest', behavior: 'instant' });
  };
  const jump = currentId ?? book.position?.post_id;
  useEffect(() => {
    if (!anchor || (!legacy && !result)) return;
    const target = chapterList.current?.querySelector<HTMLElement>('[aria-current="location"]');
    if (target) {
      target.scrollIntoView({block:'nearest', behavior:'instant'});
      if (jumpCount) target.focus({preventScroll:true});
    }
  }, [anchor, jumpCount, result, legacy]);
  return <div className="min-w-0 space-y-2">
    <div ref={controls} className="flex min-w-0 flex-col gap-2">
      <DiscoverySearch key={anchor || 'search'} placeholder="搜索章名或章号" initialValue={search} onSearch={term => {
        setSearch(term); setPage(1); setAnchor(undefined);
      }} />
      <div className="wb-action-row text-xs">
        {jump && !bookmarksOnly && <button type="button" className="min-h-10 px-2 text-wb-brand"
          onClick={() => { setSearch(''); setPage(1); setAnchor(jump); setJumpCount(count => count + 1); }}>{currentId ? '定位当前章' : '定位上次阅读'}</button>}
        {pages > 1 && <>
          <button className="min-h-10 px-2 disabled:opacity-50" type="button" disabled={active <= 1} onClick={() => switchPage(active - 1)}>上一组</button>
          <CustomDropdown ariaLabel="目录范围" value={active} onChange={value => switchPage(Number(value))}
            options={Array.from({ length: pages }, (_, i) => ({ value: i + 1,
              label: String(i * size + 1) + '–' + Math.min((i + 1) * size, total) + ' 项' }))} />
          <button className="min-h-10 px-2 disabled:opacity-50" type="button" disabled={active >= pages} onClick={() => switchPage(active + 1)}>下一组</button>
        </>}
      </div>
    </div>
    {failed && <button type="button" className="min-h-10 text-sm" onClick={() => setRetry(v => v + 1)}>目录加载失败，重试</button>}
    {!failed && showSeed && <p role="status" className="px-2 text-xs text-wb-text-muted">先显示当前章附近，正在读取完整目录…</p>}
    {!chapters ? (!failed && <p role="status">正在读取目录…</p>) : !chapters.length ?
        <p role="status" className="px-2 py-4 text-sm text-wb-text-muted">{search ? '没有匹配的章节' : bookmarksOnly ? '暂无书签' : '暂无可读章节'}</p> :
    <ol ref={chapterList} className="divide-y divide-wb-border-subtle">
      {chapters.map(chapter => {
        const current = (currentId ?? anchor) === chapter.id;
        return (
          <li key={chapter.id}>
            <button type="button" onClick={() => onRead(chapter.id)} aria-current={current ? 'location' : undefined}
              className="flex w-full items-center justify-between gap-3 rounded-lg px-2 py-3 text-left hover:bg-wb-bg-subtle aria-[current=location]:bg-wb-brand/10">
              <span className="min-w-0 break-words">{chapterTitle(chapter.number, chapter.title)}</span>
              <span className="flex shrink-0 flex-wrap justify-end gap-2 text-xs text-wb-text-muted">
                {current && <span>{currentId ? '正在阅读' : '上次阅读'}</span>}
                {bookmarks.has(chapter.id) && <span className="inline-flex items-center gap-1 text-wb-brand">
                  <Bookmark className="h-3.5 w-3.5 fill-current" aria-hidden />书签
                </span>}
                {!currentId && <span>{chapter.comment_count} 条评论</span>}
              </span>
            </button>
          </li>
        );
      })}
    </ol>}
  </div>;
}
