import { BookCoverField } from '../components/BookCoverField';
import { CustomDropdown } from '../components/CustomDropdown';
import { useEffect, useRef, useState } from 'react';
import { DiscoverySearch } from '../components/DiscoverySearch';
import { ArrowLeft, BookOpen, PenLine, LayoutGrid, List } from 'lucide-react';
import { apiClient, formatApiErrorDetail } from '../api/client';
import { BookCover } from '../components/BookCover';
import { useToast } from '../components/Toast';
import type { UserProfile } from '../types';
import type { BookDetail, BookSummary } from '../types/books';
import { BookChapterList } from '../components/BookChapterList';

type Filter = 'all' | 'long' | 'short' | 'ongoing' | 'completed' | 'following' | 'history';
type HistoryItem = Pick<BookSummary, 'id' | 'title' | 'author_id' | 'author_username' | 'author_nickname'> & {
  created_at: string;
  comment_count: number;
};
type Page<T> = { items: T[]; has_more: boolean };
interface Props {
  bookId: string | null;
  user: UserProfile | null;
  onOpenBook: (bookId?: string) => void;
  onRead: (postId: string) => void;
  onResume: (postId: string) => void;
  onWrite: (bookId?: string) => void;
  onHome?: () => void;
  onBack?: () => void;
  backLabel?: string;
  embedded?: boolean;
}

const filters: { id: Filter; label: string }[] = [
  { id: 'all', label: '全部作品' }, { id: 'following', label: '我的追更' }, { id: 'long', label: '长篇' },
  { id: 'short', label: '短篇' }, { id: 'ongoing', label: '连载中' }, { id: 'completed', label: '已完结' }, { id: 'history', label: '历史好文' },
];
const action = 'wb-control wb-pressable inline-flex min-h-10 items-center justify-center gap-2 rounded-xl border border-wb-border-subtle px-2 text-sm font-medium sm:px-3 hover:bg-wb-bg-subtle disabled:opacity-50';
const primary = `${action} bg-wb-text-primary text-wb-bg-page hover:bg-wb-text-secondary`;
const statusLabel = (book: BookSummary) => book.kind === 'short' ? '短篇' : book.completed ? '已完结' : '连载中';
const dateLabel = (date: string) => new Date(date).toLocaleDateString('zh-CN');

export function Bookshelf(props: Props) {
  return props.bookId ? <WorkPage {...props} bookId={props.bookId} key={props.bookId + ':' + props.user?.id} /> : <ShelfPage {...props} key={props.user?.id || 'guest'} />;
}

// One-shot, memory-only navigation state. It never crosses users or browser tabs.
type ReturnShelf = { embedded: boolean; owner?: string; filter: Filter; query: string; sort: string; page: number; list: boolean; y: number };
let returnShelf: ReturnShelf | undefined;

function ShelfPage({ user, onOpenBook, onRead, onWrite, onHome, embedded }: Props) {
  const [saved] = useState(() => returnShelf?.owner === user?.id && returnShelf?.embedded === !!embedded ? returnShelf : undefined);
  const restore = useRef(saved);
  const remember = () => { returnShelf = {embedded: !!embedded, owner: user?.id, filter, query, sort, page, list, y: window.scrollY}; };
  const openBook = (bookId: string) => {remember();onOpenBook(bookId);};
  const openArticle = (postId: string) => {remember();onRead(postId);};
  const [filter, setFilter] = useState<Filter>(saved?.filter ?? 'all');
  const [query, setQuery] = useState(saved?.query ?? '');
  const [sort, setSort] = useState(saved?.sort ?? 'recent');
  const [list, setList] = useState(saved?.list ?? false);
  const [page, setPage] = useState(saved?.page ?? 1);
  const [books, setBooks] = useState<Page<BookSummary>>();
  const [history, setHistory] = useState<Page<HistoryItem>>();
  const [error, setError] = useState(false);
  const [revision, refresh] = useState(0);
  const [collecting, setCollecting] = useState<HistoryItem>();

  useEffect(() => {
    const controller = new AbortController();
    setError(false);
    setBooks(undefined);
    setHistory(undefined);
    if (filter === 'history') {
      apiClient.get<Page<HistoryItem>>('/books/history', { params: { page, q: query, sort }, signal: controller.signal })
        .then(response => setHistory(response.data))
        .catch(() => { if (!controller.signal.aborted) setError(true); });
    } else {
      apiClient.get<Page<BookSummary>>(filter === 'following' ? '/books/following' : '/books', {
        params: { kind: filter === 'following' ? undefined : filter, page, q: query, sort }, signal: controller.signal,
      })
        .then(response => setBooks(response.data))
        .catch(() => { if (!controller.signal.aborted) setError(true); });
    }
    return () => controller.abort();
  }, [filter, page, revision, query, sort]);

  const results = filter === 'history' ? history : books;
  useEffect(() => {
    if (returnShelf?.embedded === !!embedded) returnShelf = undefined;
    if (!results || !restore.current) return;
    const target = restore.current;
    const frame = requestAnimationFrame(() => {
      if (target.filter === filter && target.page === page && target.query === query) {
        window.scrollTo({ top: target.y, behavior: 'instant' });
      }
      restore.current = undefined;
    });
    return () => cancelAnimationFrame(frame);
  }, [results, filter, page, query]);
  return (
    <section className={embedded ? 'discovery-enter min-w-0 space-y-4' : 'wb-page-anim mx-auto max-w-6xl space-y-5 px-4 py-7 sm:px-8 sm:py-10'}>
      <header className="flex flex-wrap items-center justify-between gap-4 rounded-3xl border border-wb-border-subtle bg-wb-bg-surface bg-gradient-to-br from-wb-brand/10 to-transparent p-5 shadow-card sm:p-6">
        <div className="flex min-w-0 items-center gap-3">
          {onHome && <button type="button" aria-label="返回发现页" className={`${action} shrink-0`} onClick={onHome}><ArrowLeft className="h-4 w-4" aria-hidden />返回</button>}
          <span className="grid size-11 shrink-0 place-items-center rounded-2xl bg-wb-brand/10 text-wb-brand"><BookOpen className="h-6 w-6" aria-hidden /></span>
          <div className="min-w-0">
            <h1 className="truncate text-xl font-bold sm:text-2xl">好文分享</h1>
            <p className="mt-0.5 text-xs text-wb-text-secondary">长篇连载与短篇作品的书架</p>
          </div>
        </div>
        <button type="button" className={primary} onClick={() => onWrite()}><PenLine className="h-4 w-4" aria-hidden />写作品</button>
        <div className="flex w-full flex-col gap-3 sm:flex-row">
          <DiscoverySearch initialValue={query} placeholder="搜索作品名或作者" onSearch={value => {
            setQuery(value); setPage(1); setCollecting(undefined);
          }} />
          <div className="wb-action-row flex-1">
            <CustomDropdown ariaLabel="作品排序" className="flex-1 min-w-[8rem]" value={sort} onChange={value => {
              setSort(value); setPage(1); setCollecting(undefined);
            }} options={[{ value: 'recent', label: '最近更新' }, filter === 'history'
              ? { value: 'comments', label: '评论最多' } : { value: 'chapters', label: '章节最多' }]} />
            {filter !== 'history' && <div role="group" aria-label="切换视图" className="flex gap-1">
              <button aria-label="封面视图" aria-pressed={!list} className={`${list ? action : primary} wb-control-icon`} onClick={() => setList(false)}><LayoutGrid size={17} /></button>
              <button aria-label="列表视图" aria-pressed={list} className={`${list ? primary : action} wb-control-icon`} onClick={() => setList(true)}><List size={17} /></button>
            </div>}
          </div>
        </div>
      </header>
      <nav aria-label="作品筛选" className="grid grid-cols-3 gap-2 border-b border-wb-border-subtle pb-4 sm:flex sm:flex-wrap">
        {filters.filter(item => item.id !== 'following' || user).map(item => (
          <button key={item.id} type="button" aria-pressed={filter === item.id} className={filter === item.id ? primary : action}
            onClick={() => { if ((filter === 'history') !== (item.id === 'history')) setSort('recent');
              setFilter(item.id); setPage(1); setCollecting(undefined); }}>{item.label}</button>
        ))}
      </nav>
      {error && <button type="button" className={action} onClick={() => refresh(value => value + 1)}>加载失败，点击重试</button>}
      {!error && !results && <p role="status" className="text-wb-text-muted">正在加载…</p>}
      {results?.items.length === 0 && <p className="py-10 text-center text-wb-text-muted">{query ? '没有找到匹配的作品，请尝试其他关键词或分类' : filter === 'following' ? '在长篇作品页点击「追更」，新章节发布时会收到站内通知。' : filter === 'history' ? '暂无历史好文' : '这个分类还没有作品'}</p>}
      {books && (
        <ul key={String(list)} className={list ? 'space-y-3' : embedded
          ? 'grid grid-cols-2 gap-4 sm:grid-cols-3 xl:grid-cols-4'
          : 'grid grid-cols-2 gap-x-4 gap-y-7 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6'}>
          {books.items.map((book, index) => (
            <li key={book.id} className="discovery-enter min-w-0" style={{ animationDelay: `${Math.min(index, 6) * 30}ms` }}>
              <button type="button" className={list ? 'discovery-entry group flex w-full items-center gap-4 rounded-2xl border border-wb-border-subtle bg-wb-bg-surface p-3 text-left' : 'group block w-full text-left'}
                onClick={() => book.kind === 'short' && book.latest_post_id ? openArticle(book.latest_post_id) : openBook(book.id)}>
                <div className={list ? 'discovery-cover w-20 shrink-0 rounded-lg' : 'discovery-cover shelf-volume rounded-lg'}><BookCover book={book} /></div>
                <div className={list ? 'min-w-0 flex-1' : 'mt-3'}>
                <h2 className="line-clamp-2 break-words text-sm font-semibold group-hover:underline sm:text-base">{book.title}</h2>
                <p className="mt-1 truncate text-xs text-wb-text-secondary">{book.author_nickname || book.author_username}</p>
                <p className="mt-1 text-xs text-wb-text-muted">
                  {statusLabel(book)}{book.kind === 'long' ? ` · ${book.chapter_count} 章` : ''}
                </p>
                {book.kind === 'long' && book.latest_title && <p className="mt-1 truncate text-xs text-wb-text-secondary">最新 · {book.latest_title}</p>}
                {list && book.description && <p className="mt-2 line-clamp-2 break-words text-sm text-wb-text-secondary">{book.description}</p>}
                {book.updated_at && <p className="mt-1 text-xs text-wb-text-muted">{dateLabel(book.updated_at)}</p>}
                </div>
              </button>
              {user?.id === book.author_id && book.kind === 'short' && <button type="button"
                className="mt-1 min-h-9 rounded-lg px-2 text-xs font-medium text-wb-text-secondary hover:bg-wb-bg-subtle hover:text-wb-text-primary"
                onClick={() => openBook(book.id)}>管理作品<span className="sr-only">《{book.title}》</span></button>}
            </li>
          ))}
        </ul>
      )}
      {history && (
        <ul className="discovery-enter divide-y divide-wb-border-subtle">
          {history.items.map(item => (
            <li key={item.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
              <div className="min-w-0">
                <button type="button" className="break-words text-left font-medium hover:underline" onClick={() => openArticle(item.id)}>{item.title}</button>
                <p className="mt-1 text-xs text-wb-text-muted">{item.author_nickname || item.author_username} · {dateLabel(item.created_at)} · {item.comment_count} 条评论</p>
              </div>
              {user?.id === item.author_id && <button type="button" className={action} onClick={() => setCollecting(item)}>收录到书架</button>}
            </li>
          ))}
        </ul>
      )}
      {collecting && <ShelveShare key={collecting.id} item={collecting} onCancel={() => setCollecting(undefined)}
        onDone={id => { setCollecting(undefined); openBook(id); }} />}
      {results && (page > 1 || results.has_more) && (
        <nav aria-label="书架分页" className="flex items-center justify-center gap-3">
          <button type="button" className={action} disabled={page === 1} onClick={() => setPage(value => value - 1)}>上一页</button>
          <span className="text-sm">第 {page} 页</span>
          <button type="button" className={action} disabled={!results.has_more} onClick={() => setPage(value => value + 1)}>下一页</button>
        </nav>
      )}
    </section>
  );
}

function ShelveShare({ item, onDone, onCancel }: { item: HistoryItem; onDone: (id: string) => void; onCancel: () => void }) {
  const [kind, setKind] = useState<'short' | 'chapter'>('short');
  const [bookId, setBookId] = useState('');
  const [books, setBooks] = useState<BookSummary[]>();
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const toast = useToast();

  useEffect(() => {
    if (kind !== 'chapter') return;
    const controller = new AbortController();
    apiClient.get<BookSummary[]>('/books/mine', { signal: controller.signal })
      .then(response => { setBooks(response.data.filter(book => !book.completed)); setFailed(false); })
      .catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [kind]);

  return (
    <form className="space-y-3 rounded-2xl border border-wb-border-subtle bg-wb-bg-surface p-4" onSubmit={async event => {
      event.preventDefault();
      setBusy(true);
      try {
        const { data } = await apiClient.post<{ id: string }>(`/books/history/${item.id}`, { kind, book_id: bookId || undefined });
        onDone(data.id);
      } catch (error: any) {
        toast.error(error.response?.data?.detail || '收录失败');
      } finally {
        setBusy(false);
      }
    }}>
      <h2 className="font-semibold">收录《{item.title}》</h2>
      <label className="flex flex-wrap items-center gap-2 text-sm">
        收录方式
        <CustomDropdown size="sm" ariaLabel="收录方式" value={kind} onChange={setKind}
          options={[{ value: 'short', label: '作为短篇' }, { value: 'chapter', label: '加入现有长篇' }]} />
      </label>
      {kind === 'chapter' && <label className="flex flex-wrap items-center gap-2 text-sm">
        选择作品
        <CustomDropdown size="sm" ariaLabel="选择作品" value={bookId} onChange={setBookId}
          disabled={!books?.length || failed} placeholder={failed ? '作品加载失败' : !books ? '正在加载作品…' : '暂无连载中作品'}
          options={books?.length ? [{ value: '', label: '请选择' }, ...books.map(book => ({ value: book.id, label: book.title }))] : []} />
      </label>}
      <div className="flex gap-2">
        <button type="submit" className={primary} disabled={busy || (kind === 'chapter' && !bookId)}>确认收录</button>
        <button type="button" className={action} onClick={onCancel} disabled={busy}>取消</button>
      </div>
    </form>
  );
}

function WorkPage({ bookId, user, onOpenBook, onRead, onResume, onWrite, onBack, backLabel }: Props & { bookId: string }) {
  const [book, setBook] = useState<BookDetail>();
  const [error, setError] = useState<string>();
  const [bookmarksOnly, setBookmarksOnly] = useState(false);
  const [coverBusy, setCoverBusy] = useState(false);
  const [busy, setBusy] = useState(false);
  const [revision, refresh] = useState(0);
  const toast = useToast();
  useEffect(() => {
    const controller = new AbortController();
    setError(undefined);
    apiClient.get<BookDetail>(`/books/${bookId}`, { params: { window_size: 40 }, signal: controller.signal })
      .then(response => setBook(response.data))
      .catch(err => {
        if (!controller.signal.aborted) setError(err.response?.data?.detail || '作品加载失败');
      });
    return () => controller.abort();
  }, [bookId, revision, user?.id]);

  const update = async (change: { completed?: boolean; cover_image?: string | null }, signal?: AbortSignal) => {
    await apiClient.patch(`/books/${bookId}`, change, {signal});
    if (!signal?.aborted) setBook(previous => previous && { ...previous, ...change });
  };

  const updateCompletion = async (completed: boolean) => {
    setBusy(true);
    try {await update({completed});}
    catch (error: any) {
      toast.error(error.response?.data?.detail ? formatApiErrorDetail(error.response.data.detail) : '作品更新失败');
    } finally {setBusy(false);}
  };

  const copyLink = async () => {
    const url = new URL(window.location.pathname, window.location.origin);
    url.searchParams.set('tab','books');
    url.searchParams.set('book',bookId);
    try {
      await navigator.clipboard.writeText(url.href);
      toast.success('作品链接已复制');
    } catch {
      toast.error('无法复制，请从地址栏复制作品链接');
    }
  };

  const updatingFollow = useRef(false);
  const toggleFollow = async () => {
    if (!book || !user || updatingFollow.current) return;
    updatingFollow.current = true;
    setBusy(true);
    try {
      const { data } = await apiClient.request<{ following: boolean }>({
        method: book.following ? 'DELETE' : 'PUT', url: '/books/' + bookId + '/follow',
      });
      setBook(current => current && { ...current, following: data.following });
      toast.success(data.following ? '已追更，新章节仅通过站内通知提醒' : '已取消追更，书签和收藏不受影响');
    } catch (err: any) {
      toast.error(err.response?.data?.detail || '操作未确认，请重试');
    } finally {
      updatingFollow.current = false;
      setBusy(false);
    }
  };

  const firstBookmark = book?.first_bookmark_id ?? book?.bookmark_ids?.[0];
  const resume = book?.position?.number != null ? {id:book.position.post_id, number:book.position.number} : book?.chapters.find(chapter => chapter.id === book.position?.post_id);
  return (
    <section className="wb-page-anim mx-auto max-w-4xl space-y-6 px-4 py-7 sm:px-8">
      <button type="button" className={action} onClick={onBack ?? (() => onOpenBook())}><ArrowLeft className="h-4 w-4" aria-hidden />{backLabel || "返回书架"}</button>
      {error && <div role="alert">{error} <button type="button" className={action} onClick={() => refresh(value => value + 1)}>重试</button></div>}
      {!book && !error && <p role="status">正在加载作品…</p>}
      {book && (
        <>
          <header className="grid grid-cols-[minmax(0,6rem)_1fr] gap-5 rounded-2xl border border-wb-border-subtle bg-wb-bg-surface p-4 sm:grid-cols-[10rem_1fr] sm:p-6">
            <BookCover book={book} />
            <div className="min-w-0 space-y-3">
              <p className="text-xs text-wb-text-muted">{statusLabel(book)}{book.kind === 'long' ? ` · ${book.chapter_count} 章` : ''}</p>
              <h1 className="break-words text-2xl font-bold sm:text-3xl">{book.title}</h1>
              <p className="text-sm text-wb-text-secondary [overflow-wrap:anywhere]">{book.author_nickname || book.author_username}</p>
              {book.description && <p className="whitespace-pre-wrap break-words text-sm leading-relaxed">{book.description}</p>}
              <div className="wb-action-row">
                {user && resume && book.position && <button type="button" className={primary}
                  onClick={() => onResume(resume.id)}>继续阅读 · 第 {resume.number} 章 · 第 {book.position.paragraph + 1} 段</button>}
                {book.chapters[0] && <button type="button" className={resume ? action : primary} onClick={() => onRead(book.chapters[0].id)}>开始阅读</button>}
                {book.kind === 'long' && book.latest_post_id && book.latest_post_id !== book.chapters[0]?.id && book.latest_post_id !== resume?.id &&
                  <button type="button" className={action} onClick={() => onRead(book.latest_post_id!)}>读最新章</button>}
                <button type="button" className={action} onClick={() => void copyLink()}>复制链接</button>
                {user && user.id !== book.author_id && book.kind === 'long' &&
                  <button type="button" className={action} aria-pressed={!!book.following} disabled={busy} aria-busy={busy}
                    onClick={() => void toggleFollow()}>{book.following ? '取消追更' : '追更'}</button>}
                {firstBookmark && <button type="button" className={action} onClick={() => onRead(firstBookmark)}>从书签继续</button>}
                {user?.id === book.author_id && book.kind === 'long' && !book.completed &&
                  <button type="button" className={action} onClick={() => onWrite(book.id)}>写下一章</button>}
              </div>
              {user && user.id !== book.author_id && book.kind === 'long' &&
                <p className="text-xs text-wb-text-muted">追更后仅在站内通知新章节，不影响收藏和书签。</p>}
            </div>
          </header>
          {user?.id === book.author_id && (
            <div className="wb-action-row" aria-label="作品管理">
              {book.kind === 'long' && <button type="button" className={action} disabled={busy || coverBusy}
                onClick={() => void updateCompletion(!book.completed)}>{book.completed ? '恢复连载' : '标为已完结'}</button>}
              <BookCoverField value={book.cover_image} disabled={busy}
                onBusyChange={setCoverBusy} onCommit={(value, signal) => update({cover_image:value},signal)} />
            </div>
          )}
          {book.kind === 'long' && (
            <section className="rounded-2xl border border-wb-border-subtle bg-wb-bg-surface p-4 sm:p-6">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-lg font-semibold">章节目录</h2>
                {user && (firstBookmark || bookmarksOnly) && <button type="button" aria-pressed={bookmarksOnly}
                  className={bookmarksOnly ? primary : action} onClick={() => setBookmarksOnly(value => !value)}>只看书签</button>}
              </div>
              <BookChapterList key={String(bookmarksOnly)} book={book} onRead={onRead} bookmarksOnly={bookmarksOnly} />
            </section>
          )}
        </>
      )}
    </section>
  );
}
