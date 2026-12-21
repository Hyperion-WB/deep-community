import { cheer } from '../components/desktop-pet/events';
import { useCheckinStatus } from '../hooks/useCheckinStatus';
import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { ArrowLeft, CalendarCheck, Check, Flame, Globe2, Heart, ImagePlus, Lock, MessageCircle, Plus, RefreshCw, Target, Trophy, X } from 'lucide-react';
import { apiClient, UPLOAD_TIMEOUT } from '../api/client';
import { HabitCalendar } from '../components/HabitCalendar';
import { useConfirm } from '../components/ConfirmModal';
import { ViewSwitch } from '../components/ViewSwitch';
import { DiscoverySearch } from '../components/DiscoverySearch';

import { UserAvatar } from '../components/UserAvatar';
import { CustomDropdown } from '../components/CustomDropdown';
import { ImageLightbox } from '../components/ImageLightbox';
import { formatEast8Date } from '../utils/format';
import type { UserProfile } from '../types';

type GoalEntry = {goalEntry?:{id:string}; onGoalOpened?:()=>void};
interface Props extends GoalEntry {
  user: UserProfile | null;
  onBack?: () => void;
  onRequireAuth: () => void;
  onGoCheckin: () => void;
}
interface Person { id: string; username: string; nickname: string | null; avatar_url: string | null }
type Visibility = 'public' | 'private';
type Frequency = 'daily' | 'weekdays' | 'weekly';
interface GoalDraft { title: string; description: string; visibility: Visibility; frequency: Frequency; weekly_target: number }
interface Goal extends GoalDraft {
  archived: boolean; due_today: boolean; week_count: number; week_quota: number;
  id: string; owner: Person; current_streak: number; longest_streak: number;
  checked_in_today: boolean; is_following: boolean;
}
interface Entry {
  id: string; goal: Goal; created_at: string; checkin_date: string; is_makeup: boolean; is_public: boolean; content: string; has_image: boolean;
  liked: boolean; like_count: number; comment_count: number;
}
interface Comment { id: string; author: Person; content: string; created_at: string; can_delete: boolean }
interface Rank { rank: number; goal: Goal }
const views = [['mine', '我的打卡', Target], ['square', '打卡广场', Globe2], ['leaderboard', '连续榜', Trophy]] as const;
type View = typeof views[number][0];

const BASE = '/habits';
const PAGE_SIZE = 20;
const card = 'min-w-0 rounded-xl border border-wb-border-subtle bg-wb-bg-surface p-3 sm:p-4';
const button = 'wb-control inline-flex min-h-10 items-center justify-center gap-1.5 rounded-lg px-3 text-sm font-semibold transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-wb-brand disabled:cursor-not-allowed disabled:opacity-50';
const secondary = `${button} border border-wb-border-subtle text-wb-text-secondary hover:bg-wb-bg-subtle`;
const primary = `${button} bg-wb-brand/15 text-wb-brand hover:bg-wb-brand/25`;
const field = 'block w-full min-w-0 rounded-lg border border-wb-border-strong bg-wb-bg-elevated px-3 py-2 text-sm text-wb-text-primary placeholder:text-wb-text-muted focus:border-wb-brand focus:outline-none';
const muted = 'text-sm text-wb-text-muted';
const quickReplies = ['继续加油！', '坚持得真棒！', '一起打卡！'];

function errorText(error: unknown, fallback: string) {
  const detail = (error as { response?: { data?: { detail?: unknown } } } | null)?.response?.data?.detail;
  return typeof detail === 'string' && detail.trim() ? detail : fallback;
}

function Notice({ children, retry }: { children: ReactNode; retry?: () => void }) {
  return <div role={retry ? 'alert' : 'status'} className="flex flex-wrap items-center justify-center gap-2 rounded-xl border border-dashed border-wb-border-strong p-5 text-center text-sm text-wb-text-muted">
    {children}{retry && <button className={secondary} type="button" onClick={retry}>重试</button>}
  </div>;
}

function ErrorLine({ message }: { message: string }) {
  return message ? <p role="alert" className="break-words text-sm text-wb-danger">{message}</p> : null;
}

type PageCursor = { before_at: string; before_id: string };
type ListMode = 'page' | 'cursor' | 'all';

// 同时只保留一页详情，额外的一条仅用于判断是否还有下一页。
// 广场、关注和个人历史用 (created_at,id) 继续查询，记录原始时间精度，不转换成 JS Date。
function useList<T extends { id: string } | Rank>(url: string, mode: ListMode = 'page') {
  const [items, setItems] = useState<T[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [page, setPage] = useState(0);
  const [more, setMore] = useState(false);
  const request = useRef<AbortController | null>(null);
  const pending = useRef(0);
  const cursors = useRef<PageCursor[]>([]);
  const startRef = useRef<HTMLDivElement>(null);
  const load = useCallback(async (target = 0, move = false) => {
    if (target < 0 || (mode === 'cursor' && target && !cursors.current[target - 1])) return;
    if (request.current && pending.current === target && move) return;
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    pending.current = target;
    setLoading(true);
    setError('');
    try {
      const { data } = await apiClient.get<T[]>(url, {
        signal: controller.signal,
        params: mode === 'all' ? undefined : {
          limit: PAGE_SIZE + 1,
          ...(mode === 'cursor' ? cursors.current[target - 1] : { offset: target * PAGE_SIZE }),
        },
      });
      if (controller.signal.aborted) return;
      const slice = mode === 'all' ? data : data.slice(0, PAGE_SIZE);
      if (mode === 'cursor') {
        cursors.current.length = target;
        const tail = slice.at(-1);
        if (tail && 'id' in tail && 'created_at' in tail && typeof tail.created_at === 'string') {
          cursors.current.push({ before_at: tail.created_at, before_id: tail.id });
        }
      }
      const key = (item: T) => 'id' in item ? item.id : item.goal.owner.id;
      setItems(Array.from(new Map(slice.map(item => [key(item), item] as const)).values()));
      setPage(target);
      setMore(mode !== 'all' && data.length > PAGE_SIZE);
      if (move) requestAnimationFrame(() => {
        const start = startRef.current;
        if (!start || controller.signal.aborted) return;
        start.focus({ preventScroll: true });
        start.scrollIntoView({ block: 'start', behavior: 'instant' });
      });
    } catch (error) {
      if (!controller.signal.aborted) setError(errorText(error, '加载失败，请重试。'));
    } finally {
      if (!controller.signal.aborted) {
        request.current = null;
        setLoading(false);
      }
    }
  }, [url, mode]);
  useEffect(() => {
    setItems([]);
    setPage(0);
    setMore(false);
    cursors.current = [];
    void load();
    return () => request.current?.abort();
  }, [load]);
  return { items, setItems, loading, error, more, load, page, startRef,
    previous: () => load(page - 1, true), loadMore: () => load(page + 1, true), retry: () => load(pending.current, true) };
}

type ListStatusProps = {
  loading: boolean; error: string; more: boolean; empty: boolean; emptyText: string;
  page: number; retry: () => void; previous: () => void; next: () => void;
};
function ListStatus({ loading, error, more, empty, emptyText, page, retry, previous, next }: ListStatusProps) {
  return <>
    {loading ? <Notice>加载中…</Notice> : error ? <Notice retry={retry}>{error}</Notice> :
      empty ? <Notice>{page ? '本页已无记录，请回到上一页。' : emptyText}</Notice> : null}
    {(page > 0 || more) && <nav aria-label="记录分页" className="flex flex-wrap items-center justify-center gap-2 py-2">
      <button className={secondary} type="button" disabled={loading || !page} onClick={previous}>上一页</button>
      <span aria-live="polite" className="px-1 text-xs tabular-nums text-wb-text-muted">第 {page + 1} 页</span>
      <button className={secondary} type="button" disabled={loading || !more} onClick={next}>下一页</button>
    </nav>}
  </>;
}

export function HabitCheckin({ goalEntry, onGoalOpened, user, onBack, onRequireAuth, onGoCheckin }: Props) {
  return <section aria-labelledby="habit-title" className={onBack ? "wb-layout-page max-w-5xl" : "min-w-0"}>
    <header className="flex items-center gap-3 border-b border-wb-border-subtle pb-4">
      {onBack && <button className={`${secondary} shrink-0 px-2`} type="button" aria-label="返回" title="返回" onClick={onBack}><ArrowLeft size={18} /></button>}
      <CalendarCheck size={22} className="shrink-0 text-wb-brand" aria-hidden="true" />
      <h1 id="habit-title" className="min-w-0 text-xl font-bold text-wb-text-primary sm:text-2xl">自律打卡</h1>
    </header>
    {user ? <HabitViews goalEntry={goalEntry} onGoalOpened={onGoalOpened} key={user.id} viewerId={user.id} onGoCheckin={onGoCheckin} /> :
      <div className="mt-5"><Notice>登录后创建目标、记录进度并参与打卡广场 <button className={primary} type="button" onClick={onRequireAuth}>登录</button></Notice></div>}
  </section>;
}

function HabitViews({ goalEntry,onGoalOpened,viewerId, onGoCheckin }: GoalEntry & { viewerId: string; onGoCheckin: () => void }) {
  const [view, setView] = useState<View>('mine');
  useEffect(()=>{if (goalEntry) setView('mine');},[goalEntry]);
  return <>
    <div className="mb-5 mt-4">
      <ViewSwitch compact label="打卡视图" selected={views.findIndex(([id]) => id === view)}
        onSelect={index => setView(views[index][0])}
        options={views.map(([id, label, Icon]) => <span key={id} className="inline-flex items-center gap-1">
          <Icon size={15} aria-hidden="true" className="hidden shrink-0 min-[360px]:block" />{label}
        </span>)} />
    </div>
    <div hidden={view !== 'mine'} className={view === 'mine' ? 'discovery-enter' : undefined}>
      <MyHabits goalEntry={goalEntry} onGoalOpened={onGoalOpened} activeView={view === 'mine'} viewerId={viewerId} onGoCheckin={onGoCheckin} />
    </div>
    {view === 'square' && <Square viewerId={viewerId} />}
    {view === 'leaderboard' && <div className="discovery-enter"><Leaderboard viewerId={viewerId} /></div>}
  </>;
}

function Square({ viewerId }: { viewerId: string }) {
  const [scope, setScope] = useState<'public' | 'following'>('public');
  const [query, setQuery] = useState('');
  const [today, setToday] = useState(false);
  const [images, setImages] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const filters = new URLSearchParams();
  if (query) filters.set('q', query);
  if (today) filters.set('today_only', 'true');
  if (images) filters.set('with_image', 'true');
  return <div className="space-y-4">
    <div className="discovery-enter space-y-4 rounded-3xl border border-wb-border-subtle bg-wb-bg-surface bg-gradient-to-br from-wb-brand/10 to-transparent p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-lg font-bold text-wb-text-primary"><Globe2 size={20} className="text-wb-brand" />打卡广场</h2>
        <button className={secondary} type="button" onClick={() => setRefresh(n => n + 1)}><RefreshCw size={15} />刷新</button>
      </div>
      <DiscoverySearch placeholder="搜索目标、打卡内容或成员" onSearch={setQuery} />
      <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap" role="group" aria-label="广场筛选">
        <button className={scope === 'public' ? primary : secondary} type="button" aria-pressed={scope === 'public'} onClick={() => setScope('public')}>全部动态</button>
        <button className={scope === 'following' ? primary : secondary} type="button" aria-pressed={scope === 'following'} onClick={() => setScope('following')}>我关注的</button>
        <button type="button" className={today ? primary : secondary} aria-pressed={today} onClick={() => setToday(!today)}><CalendarCheck size={15} />只看今天</button>
        <button type="button" className={images ? primary : secondary} aria-pressed={images} onClick={() => setImages(!images)}><ImagePlus size={15} />有图</button>
      </div>
    </div>
    <EntryList key={scope + filters.toString() + refresh} scope={scope} viewerId={viewerId} filters={filters.toString()} />
  </div>;
}

function EntryList({ scope, viewerId, goalId, filters }: { scope: 'public' | 'following' | 'mine'; viewerId: string; goalId?: string; filters?: string }) {
  const params = new URLSearchParams(filters);
  params.set('scope', scope);
  if (goalId) params.set('goal_id', goalId);
  const entries = useList<Entry>(`${BASE}/feed?${params}`, 'cursor');
  const { setItems } = entries;
  const follow = useFollow();
  const updateFollow = (id: string, following: boolean) => {
    if (scope === 'following' && !following) {
      setItems(items => items.filter(item => item.goal.id !== id));
      void entries.load();
      return;
    }
    setItems(items => items.map(item => item.goal.id === id ? { ...item, goal: { ...item.goal, is_following: following } } : item));
  };
  const updateEntry = (id: string, patch: Partial<Entry>) => setItems(items => items.map(item => item.id === id ? { ...item, ...patch } : item));
  return <div className="min-w-0 space-y-3">
    <div ref={entries.startRef} tabIndex={-1} className="scroll-mt-24 text-xs text-wb-text-muted">
      {scope === 'mine' ? '我的记录' : '最新动态'} · 每页最多 {PAGE_SIZE} 条
    </div>
    <ErrorLine message={follow.error} />
    <div className="grid min-w-0 items-start gap-3 lg:grid-cols-2">
    {entries.items.map(entry => <EntryCard editable={scope === 'mine'} key={entry.id} entry={entry} viewerId={viewerId} followBusy={!!follow.pending[entry.goal.id]} onFollow={() => void follow.toggle(entry.goal, updateFollow)} onChange={patch => updateEntry(entry.id, patch)} />)}
    </div>
    <ListStatus {...entries} empty={entries.items.length === 0 && !entries.more} emptyText={filters ? '没有匹配的打卡，试试更换关键词或取消筛选。' : scope === 'following' ? '关注的目标暂无公开动态。' : scope === 'mine' ? (goalId ? '这个目标还没有打卡记录。' : '还没有打卡记录。') : '还没有公开打卡。'} retry={entries.retry} next={entries.loadMore} />
  </div>;
}

function Identity({ person }: { person: Person }) {
  return <div className="flex min-w-0 max-w-full flex-1 items-center gap-2 text-wb-text-primary">
    <UserAvatar size="sm" username={person.username} avatarUrl={person.avatar_url} className="shrink-0" />
    <span className="truncate text-sm font-semibold" title={person.nickname || person.username}>{person.nickname || person.username}</span>
  </div>;
}

function useFollow() {
  const [pending, setPending] = useState<Record<string, boolean>>({});
  const locks = useRef(new Set<string>());
  const [error, setError] = useState('');
  const toggle = async (goal: Goal, onChange: (id: string, following: boolean) => void) => {
    if (locks.current.has(goal.id)) return;
    locks.current.add(goal.id);
    setPending(previous => ({ ...previous, [goal.id]: true }));
    setError('');
    try {
      const { data } = await apiClient.request<{ is_following: boolean }>({ method: goal.is_following ? 'DELETE' : 'PUT', url: `${BASE}/goals/${goal.id}/follow` });
      onChange(goal.id, data.is_following);
    } catch (error) {
      setError(errorText(error, '关注操作失败，请重试。'));
    } finally {
      locks.current.delete(goal.id);
      setPending(previous => ({ ...previous, [goal.id]: false }));
    }
  };
  return { pending, error, toggle };
}

function FollowButton({ goal, disabled, onClick }: { goal: Goal; disabled: boolean; onClick: () => void }) {
  return <button className={`${secondary} shrink-0`} type="button" aria-pressed={goal.is_following} aria-label={goal.is_following ? `取消关注 ${goal.title}` : `关注 ${goal.title}`} disabled={disabled} aria-busy={disabled} onClick={onClick}>
    {goal.is_following ? <Check size={15} /> : <Plus size={15} />}{goal.is_following ? '已关注' : '关注目标'}
  </button>;
}

function EntryCard({ editable, entry, viewerId, followBusy, onFollow, onChange }: { editable: boolean; entry: Entry; viewerId: string; followBusy: boolean; onFollow: () => void; onChange: (patch: Partial<Entry>) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [expanded, setExpanded] = useState(false);
  const [commentOpen, setCommentOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const [imageVersion, setImageVersion] = useState(0);
  const [celebrate, setCelebrate] = useState(false);
  const path = `${BASE}/checkins/${entry.id}`;
  const likePending = useRef(false);
  const doLike = async () => {
    if (likePending.current) return;
    likePending.current = true;
    setBusy(true);
    setError('');
    try {
      const { data } = await apiClient.request<Pick<Entry, 'liked' | 'like_count'>>({ method: entry.liked ? 'DELETE' : 'PUT', url: `${path}/like` });
      setCelebrate(data.liked);
      onChange(data);
    } catch (error) {
      setError(errorText(error, '点赞操作失败，请重试。'));
    } finally {
      likePending.current = false;
      setBusy(false);
    }
  };
  return <article className={`${card} discovery-entry discovery-enter space-y-3`}>
    <header className="flex min-w-0 flex-wrap items-center justify-between gap-2">
      <Identity person={entry.goal.owner} />
      {viewerId !== entry.goal.owner.id && <FollowButton goal={entry.goal} disabled={followBusy} onClick={onFollow} />}
    </header>
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
      <h3 className="min-w-0 break-words text-base font-bold text-wb-text-primary [overflow-wrap:anywhere]">{entry.goal.title}</h3>
      {entry.goal.current_streak > 0 && <span className="inline-flex items-center gap-1 rounded-full bg-wb-brand/10 px-2 py-1 text-xs font-semibold text-wb-brand">
        <Flame size={13} />当前连续 {entry.goal.current_streak} 天
      </span>}
      {entry.is_makeup && <span className="rounded-lg bg-wb-bg-subtle px-2 py-1 text-xs text-wb-text-secondary">补卡 · 仅自己可见</span>}
      <time className={muted} dateTime={entry.checkin_date}>{entry.checkin_date}</time>
    </div>
    {entry.content && <div className="min-w-0">
      <p className={'whitespace-pre-wrap break-words text-sm leading-relaxed text-wb-text-secondary [overflow-wrap:anywhere] ' +
        (!expanded && (entry.content.length > 120 || entry.content.split('\n').length > 5) ? 'line-clamp-5' : '')}>{entry.content}</p>
      {(entry.content.length > 120 || entry.content.split('\n').length > 5) &&
        <button type="button" aria-expanded={expanded} className="min-h-9 text-xs font-semibold text-wb-brand"
          onClick={() => setExpanded(!expanded)}>{expanded ? '收起正文' : '展开全文'}</button>}
    </div>}
    {entry.has_image && <HabitImage key={imageVersion} path={`${path}/image`} />}
    <div className="flex flex-wrap gap-2">
      {editable && entry.goal.owner.id === viewerId && <button type="button" className={secondary}
        aria-expanded={editing} disabled={editing} onClick={() => setEditing(true)}>编辑打卡</button>}
      <button className={entry.liked ? primary : secondary} type="button" disabled={busy} aria-busy={busy} aria-pressed={entry.liked} onClick={() => void doLike()}><Heart size={16} className={entry.liked ? (celebrate ? 'fill-current discovery-liked' : 'fill-current') : undefined} /> 赞 {entry.like_count}</button>
      <button className={secondary} type="button" aria-expanded={commentOpen} aria-controls={`habit-comments-${entry.id}`} onClick={() => setCommentOpen(open => !open)}><MessageCircle size={16} /> 评论 {entry.comment_count}</button>
    </div>
    <ErrorLine message={error} />
    {editing && <CheckinForm goal={entry.goal} entry={entry} onCancel={() => setEditing(false)}
      onSaved={updated => {
        onChange({ content: updated.content, has_image: updated.has_image });
        setImageVersion(n => n + 1);
        setEditing(false);
      }} />}
    {commentOpen && <div className="discovery-enter" id={`habit-comments-${entry.id}`}><Comments path={`${path}/comments`} onCount={delta => onChange({ comment_count: Math.max(0, entry.comment_count + delta) })} /></div>}
  </article>;
}

function HabitImage({ path }: { path: string }) {
  const frame = useRef<HTMLDivElement>(null);
  const [requested, setRequested] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [src, setSrc] = useState('');
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const node = frame.current;
    if (!node || typeof IntersectionObserver === 'undefined') { setRequested(true); return; }
    const observer = new IntersectionObserver(items => {
      if (items.some(item => item.isIntersecting)) { setRequested(true); observer.disconnect(); }
    }, { rootMargin: '160px' });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    if (!requested) return;
    const controller = new AbortController();
    let objectUrl: string | undefined;
    setFailed(false);
    setSrc('');
    apiClient.get<Blob>(path, { responseType: 'blob', signal: controller.signal }).then(({ data }) => {
      if (!controller.signal.aborted) {
        objectUrl = URL.createObjectURL(data);
        setSrc(objectUrl);
      }
    }).catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => {
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [path, requested, attempt]);
  return <div ref={frame} className="min-h-10">
    {failed ? <Notice retry={() => setAttempt(value => value + 1)}>图片加载失败</Notice> : src ?
      <button type="button" className="block max-w-full overflow-hidden rounded-lg bg-wb-bg-subtle focus-visible:outline focus-visible:outline-2 focus-visible:outline-wb-brand" aria-label="查看打卡图片" onClick={() => setOpen(true)}>
        <img src={src} alt="打卡图片" className="max-h-72 max-w-full object-contain" onError={() => { setOpen(false); setFailed(true); }} />
      </button> : <span className={muted}>图片加载中…</span>}
    {open && <ImageLightbox src={src} alt="打卡图片" onClose={() => setOpen(false)} />}
  </div>;
}

function Comments({ path, onCount }: { path: string; onCount: (delta: number) => void }) {
  const comments = useList<Comment>(path);
  const mutation = useRef(false);
  const [content, setContent] = useState('');
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState<string | null>(null);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [error, setError] = useState('');
  const onSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!content.trim() || saving || deleting || mutation.current || comments.loading) return;
    mutation.current = true;
    setSaving(true); setError('');
    try {
      const { data } = await apiClient.post<Comment>(path, { content: content.trim() });
      if (!comments.more && !comments.loading && comments.items.length < PAGE_SIZE) comments.setItems(items => [...items, data]);
      else void comments.load(comments.page + (!comments.more && comments.items.length === PAGE_SIZE ? 1 : 0));
      onCount(1);
      setContent('');
    } catch (error) { setError(errorText(error, '评论发送失败。')); }
    finally { mutation.current = false; setSaving(false); }
  };
  const remove = async (id: string) => {
    if (mutation.current || comments.loading) return;
    mutation.current = true;
    setDeleting(id); setError('');
    try {
      await apiClient.delete(`${path}/${id}`);
      onCount(-1);
      setConfirmId(null);
      void comments.load(!comments.more && comments.items.length === 1 ? Math.max(0, comments.page - 1) : comments.page);
    } catch (error) { setError(errorText(error, '删除评论失败。')); }
    finally { mutation.current = false; setDeleting(null); }
  };
  return <div className="space-y-3 border-t border-wb-border-subtle pt-3">
    <div ref={comments.startRef} tabIndex={-1} className="scroll-mt-24 text-xs font-medium text-wb-text-muted">评论区</div>
    {comments.items.map(comment => <div key={comment.id} className="space-y-1.5 border-b border-wb-border-subtle pb-2">
      <div className="flex flex-wrap items-center justify-between gap-1">
        <Identity person={comment.author} /><time className="text-xs text-wb-text-muted" dateTime={comment.created_at}>{formatEast8Date(comment.created_at)}</time>
      </div>
      <p className="whitespace-pre-wrap break-words text-sm text-wb-text-secondary [overflow-wrap:anywhere]">{comment.content}</p>
      {comment.can_delete && <div className="flex flex-wrap items-center gap-1">
        {confirmId === comment.id ? <><span className={muted}>删除这条评论？</span><button type="button" className={`${secondary} text-wb-danger`} disabled={!!deleting || saving} onClick={() => void remove(comment.id)}>确认删除</button><button type="button" className={secondary} disabled={!!deleting} onClick={() => setConfirmId(null)}>取消</button></> :
          <button type="button" className={`${button} px-0 text-wb-text-muted hover:text-wb-danger`} onClick={() => setConfirmId(comment.id)}>删除</button>}
      </div>}
    </div>)}
    <ListStatus {...comments} loading={comments.loading || !!deleting || saving} empty={!comments.items.length} emptyText="还没有评论。" retry={comments.retry} next={comments.loadMore} />
    <form onSubmit={onSubmit} className="space-y-2">
      <label className={muted}>评论<textarea className={`${field} mt-1`} rows={2} maxLength={500} value={content} disabled={saving} onChange={event => setContent(event.target.value)} /></label>
      <div className="flex flex-wrap gap-2">
        {quickReplies.map(text => <button type="button" className={secondary} key={text} disabled={saving || `${content}${text}`.length + (content ? 1 : 0) > 500} onClick={() => setContent(previous => previous ? `${previous}\n${text}` : text)}>{text}</button>)}
      </div>
      <ErrorLine message={error} />
      <button type="submit" className={primary} disabled={saving || !!deleting || comments.loading || !content.trim()} aria-busy={saving}>{saving ? '发送中…' : '发送评论'}</button>
    </form>
  </div>;
}

function Leaderboard({ viewerId }: { viewerId: string }) {
  const list = useList<Rank>(`${BASE}/leaderboard`);
  const follow = useFollow();
  const updateFollow = (id: string, following: boolean) => list.setItems(items => items.map(item => item.goal.id === id ? { ...item, goal: { ...item.goal, is_following: following } } : item));
  return <div className="space-y-3">
    <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-wb-border-subtle pb-3">
      <h2 className="text-lg font-bold text-wb-text-primary">连续榜</h2><span className={muted}>每人仅统计连续天数最多的公开目标</span>
    </div>
    <div ref={list.startRef} tabIndex={-1} className="scroll-mt-24 text-xs text-wb-text-muted">按连续天数排名 · 每页最多 {PAGE_SIZE} 人</div>
    <ol className="min-w-0 divide-y divide-wb-border-subtle rounded-2xl border border-wb-border-subtle bg-wb-bg-surface px-3 sm:px-4">
      {list.items.map(({ rank, goal }) => <li key={goal.id} className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2 py-3 sm:gap-3">
        <span aria-label={`第 ${rank} 名`} className={`grid min-h-8 min-w-8 shrink-0 place-items-center rounded-lg px-1 text-sm font-bold tabular-nums ${rank <= 3 ? 'bg-wb-brand/10 text-wb-brand' : 'text-wb-text-muted'}`}>{rank}</span>
        <div className="min-w-0"><Identity person={goal.owner} /><p title={goal.title} className="mt-1 line-clamp-2 break-words text-xs text-wb-text-muted [overflow-wrap:anywhere]">{goal.title}</p></div>
        <div className="flex flex-col items-end gap-1 sm:flex-row sm:items-center sm:gap-4">
          <span className="shrink-0 text-sm font-semibold tabular-nums text-wb-brand"><Flame size={15} className="mr-1 inline" aria-hidden="true" />{goal.current_streak} 天</span>
          {viewerId !== goal.owner.id && <FollowButton goal={goal} disabled={!!follow.pending[goal.id]} onClick={() => void follow.toggle(goal, updateFollow)} />}
        </div>
      </li>)}
    </ol>
    <ErrorLine message={follow.error} />
    <ListStatus {...list} empty={!list.items.length} emptyText="还没有符合上榜条件的公开目标。" retry={list.retry} next={list.loadMore} />
  </div>;
}

function MyHabits({ goalEntry,onGoalOpened,activeView, viewerId, onGoCheckin }: GoalEntry & { activeView: boolean; viewerId: string; onGoCheckin: () => void }) {
  const siteChecked = useCheckinStatus(viewerId).data?.checked_today ?? null;
  const goals = useList<Goal>(`${BASE}/goals`, 'all');
  const [editing, setEditing] = useState<Goal | 'new' | null>(null);
  const [makeup, setMakeup] = useState(false);
  const [checking, setChecking] = useState<Goal | null>(null);
  const confirm = useConfirm();
  const [archiving, setArchiving] = useState(false);
  const [archiveError, setArchiveError] = useState('');
  const [historyVersion, setHistoryVersion] = useState(0);
  const [detail, setDetail] = useState<'calendar' | 'records' | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  const [historyGoal, setHistoryGoal] = useState('');
  const [notice, setNotice] = useState('');
  const actionRef = useRef<HTMLButtonElement | null>(null);
  const summaryRef = useRef<HTMLHeadingElement>(null);
  const updateGoal = (goal: Goal) => goals.setItems(items => items.some(item => item.id === goal.id) ? items.map(item => item.id === goal.id ? goal : item) : [goal, ...items]);
  const active = goals.items.filter(goal => !goal.archived);
  const archived = goals.items.filter(goal => goal.archived);
  const pending = active.filter(goal => !goal.checked_in_today && goal.due_today !== false);
  const flexible = active.filter(goal => !goal.checked_in_today && goal.due_today === false);
  const completed = active.filter(goal => goal.checked_in_today);
  const scheduled = pending.length + completed.length;
  const [goalFilter, setGoalFilter] = useState('全部');
  const groups = [
    { label: '待打卡', items: pending },
    { label: '自由安排', items: flexible },
    { label: '已完成', items: completed },
  ];
  const filter = active.length > 1 ? goalFilter : '全部';
  const formOpen = Boolean(editing || checking || archiving);
  useEffect(()=>{
    if (!activeView || !goalEntry || goals.loading) return;
    const goal=goals.items.find(g=>g.id===goalEntry.id);
    if (!formOpen && goal && !goal.archived && !goal.checked_in_today) {
      setGoalFilter('全部');
      setMakeup(false);
      setChecking(goal);
      requestAnimationFrame(()=>document.getElementById('habit-'+goal.id)?.scrollIntoView({block:'center'}));
    }
    onGoalOpened?.();
  },[activeView,goalEntry,goals.loading,goals.items,formOpen,onGoalOpened]);
  const toggleArchive = async (goal: Goal) => {
    if (formOpen) return;
    if (!goal.archived && !await confirm({
      title: `归档「${goal.title}」？`,
      description: '历史记录和原有可见性会保留，目标将退出今日行动和连续榜，之后可恢复。',
      confirmText: '确认归档',
    })) return;
    setArchiving(true);
    setArchiveError('');
    setNotice('');
    try {
      const { data } = await apiClient.patch<Goal>(`${BASE}/goals/${goal.id}`, { archived: !goal.archived });
      window.dispatchEvent(new Event('dcpet:habits'));
      updateGoal(data);
      setHistoryVersion(n => n + 1);
      setNotice(data.archived ? '目标已归档，可在已归档目标中恢复。' : '目标已恢复。');
    } catch (error) { setArchiveError(errorText(error, '更新归档状态失败，请重试。')); }
    finally { setArchiving(false); }
  };
  const closeForm = (focusSummary = false) => {
    setEditing(null);
    setChecking(null);
    setMakeup(false);
    requestAnimationFrame(() => {
      if (focusSummary) {
        summaryRef.current?.focus({ preventScroll: true });
        summaryRef.current?.scrollIntoView({ block: 'nearest' });
      } else {
        actionRef.current?.focus();
      }
    });
  };
  const saveGoal = (goal: Goal) => {
    updateGoal(goal);
    closeForm();
    setHistoryVersion(value => value + 1);
    setGoalFilter('全部');
    setNotice(editing === 'new' ? '目标已创建。' : '目标已更新。');
  };
  const saveCheckin = (entry: Entry) => {
    void goals.load();
    closeForm(true);
    if (!entry.is_makeup) cheer('今天的目标又完成一个，给你鼓掌！','CLAP');
    setNotice(entry.is_makeup ? `已补记 ${entry.checkin_date}，个人连续天数已更新。` : `「${entry.goal.title}」打卡成功，已连续 ${entry.goal.current_streak} 天。`);
    setHistoryVersion(value => value + 1);
  };
  const syncDuplicate = () => {
    closeForm(true);
    setNotice('此目标今日已打卡。');
    void goals.load();
    setHistoryVersion(value => value + 1);
  };

  return <div className="space-y-6">
    <section aria-label="社区签到" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-wb-border-subtle bg-wb-bg-surface p-3 sm:p-4">
      <div>
        <p className="flex flex-wrap items-center gap-2 text-sm font-bold text-wb-text-primary">
          <CalendarCheck size={16} className="text-wb-brand" aria-hidden="true" />
          社区签到
          {siteChecked !== null && <span className={siteChecked ? 'text-xs text-wb-success' : 'text-xs text-wb-text-secondary'}>{siteChecked ? '今日已签到' : '今日待签到'}</span>}
        </p>
        <p className="mt-1 text-xs text-wb-text-secondary">每天首次完成自律打卡，可得 1 点签到任务积分。</p>
      </div>
      <button type="button" className={secondary} onClick={onGoCheckin}>{siteChecked === false ? '去签到' : '查看签到与积分'}</button>
    </section>
    <section className="space-y-4" aria-labelledby="habit-goals-title">
      <div className="space-y-4 rounded-2xl border border-wb-border-subtle bg-gradient-to-br from-wb-brand/10 to-wb-bg-surface p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 id="habit-goals-title" ref={summaryRef} tabIndex={-1} className="scroll-mt-20 text-lg font-bold text-wb-text-primary">今日行动</h2>
            {!goals.loading && !goals.error && active.length > 0 && <p className="mt-1 text-sm text-wb-text-secondary">
              {pending.length ? `还有 ${pending.length} 项待打卡` : scheduled ? '今日目标全部达成' : '今天可自由安排'}
            </p>}
          </div>
          <button type="button" className={primary} disabled={formOpen || goals.loading} onClick={event => { actionRef.current = event.currentTarget; setNotice(''); setEditing('new'); }}><Plus size={16} /> 新建目标</button>
        </div>
        {scheduled > 0 && <div className="grid gap-1.5">
          <p className="text-sm font-semibold tabular-nums text-wb-text-primary">已完成 {completed.length} / {scheduled} 项</p>
          <progress aria-label="今日打卡进度" className="h-2 w-full overflow-hidden rounded-full bg-wb-bg-subtle [&::-moz-progress-bar]:rounded-full [&::-moz-progress-bar]:bg-wb-brand [&::-webkit-progress-bar]:rounded-full [&::-webkit-progress-bar]:bg-wb-bg-subtle [&::-webkit-progress-value]:rounded-full [&::-webkit-progress-value]:bg-wb-brand" max={scheduled} value={completed.length} />
        </div>}
        <p role="status" className={notice ? 'break-words text-sm font-semibold text-wb-success' : 'sr-only'}>{notice}</p>
      </div>

      <ErrorLine message={archiveError} />
      {editing === 'new' && <GoalForm onCancel={() => closeForm()} onSaved={saveGoal} />}
      {active.length > 1 && <div role="group" aria-label="筛选今日目标" className="flex flex-wrap gap-2">
        {[{ label: '全部', items: active }, ...groups].map(({ label, items }) =>
          <button key={label} type="button" disabled={formOpen} aria-pressed={filter === label}
            onClick={() => setGoalFilter(label)} className={filter === label ? primary : secondary}>
            {label} {items.length}
          </button>)}
      </div>}
      {groups.some(group => group.label === filter && !group.items.length) &&
        <Notice>{filter === '待打卡' ? '今天没有待打卡的目标了。' : `暂无「${filter}」目标。`}</Notice>}
      {groups.map(({ label, items }) => (filter === '全部' || filter === label) && items.length > 0 && <div key={label} className="discovery-enter space-y-2">
        <h3 className="text-sm font-semibold text-wb-text-secondary">{label}</h3>
        <div className="grid items-start gap-3 sm:grid-cols-2">
          {items.map(goal => {
            const editingThis = typeof editing === 'object' && editing?.id === goal.id;
            const checkingThis = checking?.id === goal.id;
            return <article id={'habit-'+goal.id} className={`${card} space-y-3 rounded-2xl ${editingThis || checkingThis ? 'border-wb-brand/40 sm:col-span-2' : ''}`} key={goal.id}>
              <div className="space-y-2">
                <div className="flex flex-wrap items-start gap-x-2 gap-y-1">
                  <h4 className="min-w-0 break-words font-bold text-wb-text-primary [overflow-wrap:anywhere]">{goal.title}</h4>
                  <span className="inline-flex items-center gap-1 rounded-full bg-wb-bg-subtle px-2 py-0.5 text-xs text-wb-text-secondary">{goal.visibility === 'public' ? <Globe2 size={13} /> : <Lock size={13} />}{goal.visibility === 'public' ? '公开' : '私密'}</span>
                </div>
                <p className="text-xs font-medium text-wb-brand">
                  {goal.frequency === 'weekly'
                    ? `每周 ${goal.weekly_target} 次 · 本周已打卡 ${goal.week_count} / ${goal.week_quota} 次${goal.week_count >= goal.week_quota ? ' · 已达标' : ''}`
                    : goal.frequency === 'weekdays' ? '仅工作日 · 周一至周五' : '每天打卡'}
                </p>
                {goal.description && <p className="whitespace-pre-wrap break-words text-sm text-wb-text-secondary [overflow-wrap:anywhere]">{goal.description}</p>}
                <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs tabular-nums"><span className="font-semibold text-wb-brand"><Flame size={14} className="mr-1 inline" aria-hidden="true" />连续 {goal.current_streak} 天</span><span className="text-wb-text-secondary">最长 {goal.longest_streak} 天</span></div>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-wb-border-subtle pt-2">
                {goal.checked_in_today ? <span className="inline-flex items-center gap-1 text-sm font-semibold text-wb-success"><Check size={16} aria-hidden="true" /> 已打卡</span> :
                  <button type="button" className={primary} disabled={formOpen} aria-expanded={checkingThis && !makeup} onClick={event => { actionRef.current = event.currentTarget; setNotice(''); setChecking(goal); }}><CalendarCheck size={16} /> 今日打卡</button>}
                <button type="button" className={secondary} disabled={formOpen} aria-expanded={checkingThis && makeup}
                  onClick={event => { actionRef.current = event.currentTarget; setNotice(''); setMakeup(true); setChecking(goal); }}>补卡</button>
                <button type="button" className={secondary} disabled={formOpen} onClick={() => void toggleArchive(goal)}>归档</button>
                <button type="button" className={secondary} disabled={formOpen} aria-expanded={editingThis} onClick={event => { actionRef.current = event.currentTarget; setNotice(''); setEditing(goal); }}>编辑目标</button>
              </div>
              {checkingThis && <CheckinForm goal={goal} makeup={makeup} onCancel={() => closeForm()} onSaved={saveCheckin} onDuplicate={syncDuplicate} />}
              {editingThis && <GoalForm goal={goal} onCancel={() => closeForm()} onSaved={saveGoal} />}
            </article>;
          })}
        </div>
      </div>)}
      <ListStatus {...goals} empty={!goals.items.length} emptyText="新建一个目标，开始第一次打卡。" retry={goals.retry} next={goals.loadMore} />
    </section>
    {archived.length > 0 && <details className={card} onToggle={event => setShowArchived(event.currentTarget.open)}>
      <summary className="cursor-pointer font-semibold">已归档目标 · {archived.length}</summary>
      {showArchived && archived.map(goal => <div key={goal.id} className="mt-3 flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0 break-words text-sm [overflow-wrap:anywhere]">{goal.title} · 最长 {goal.longest_streak} 天</div>
        <div className="flex flex-wrap gap-2">
          <button className={secondary} type="button" onClick={() => {
            setHistoryGoal(goal.id);
            setDetail('records');
            document.getElementById('habit-history-title')?.scrollIntoView({ block: 'center' });
          }}>查看记录</button>
          <button className={primary} type="button" disabled={formOpen} onClick={() => void toggleArchive(goal)}>恢复目标</button>
        </div>
      </div>)}
    </details>}

    <section className="space-y-3 border-t border-wb-border-subtle pt-5" aria-labelledby="habit-history-title">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="habit-history-title" className="text-lg font-bold text-wb-text-primary">打卡回顾</h2>
        <div className="flex flex-wrap gap-2" role="group" aria-label="打卡回顾">
          <button type="button" className={detail === 'calendar' ? primary : secondary} aria-expanded={detail === 'calendar'}
            onClick={() => setDetail(detail === 'calendar' ? null : 'calendar')}>月度日历</button>
          <button type="button" className={detail === 'records' ? primary : secondary} aria-expanded={detail === 'records'}
            onClick={() => setDetail(detail === 'records' ? null : 'records')}>我的打卡记录</button>
        </div>
        {detail === 'records' && goals.items.length > 1 && <CustomDropdown ariaLabel="按目标筛选打卡记录" className="w-auto max-w-full sm:max-w-64" value={historyGoal} onChange={(value: string) => setHistoryGoal(value)}
          options={[{ value: '', label: '全部目标' }, ...goals.items.map(goal => ({ value: goal.id, label: goal.title }))]} />}
      </div>
      {activeView && detail === 'calendar' && <HabitCalendar revision={historyVersion} />}
      {activeView && detail === 'records' && <EntryList key={`${historyGoal}:${historyVersion}`} scope="mine" viewerId={viewerId} goalId={historyGoal} />}
    </section>
  </div>;
}

function GoalForm({ goal, onCancel, onSaved }: { goal?: Goal; onCancel: () => void; onSaved: (goal: Goal) => void }) {
  const titleRef = useRef<HTMLInputElement>(null);
  useEffect(() => { titleRef.current?.focus(); }, []);
  const [draft, setDraft] = useState<GoalDraft>(() => goal ? { title: goal.title, description: goal.description, visibility: goal.visibility,
    frequency: goal.frequency ?? 'daily', weekly_target: goal.weekly_target ?? 3
  } : { title: '', description: '', visibility: 'private', frequency: 'daily', weekly_target: 3 });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!draft.title.trim() || busy) return;
    setBusy(true); setError('');
    try {
      const payload = { ...draft, title: draft.title.trim(), description: draft.description.trim() };
      const { data } = goal ? await apiClient.patch<Goal>(`${BASE}/goals/${goal.id}`, payload) : await apiClient.post<Goal>(`${BASE}/goals`, payload);
      window.dispatchEvent(new Event('dcpet:habits'));
      onSaved(data);
    } catch (error) { setError(errorText(error, '保存目标失败。')); }
    finally { setBusy(false); }
  };
  return <form className={`${card} space-y-3`} onSubmit={submit}>
    <h3 className="font-bold text-wb-text-primary">{goal ? '编辑目标' : '新建目标'}</h3>
    <label className={muted}>目标名称 <input ref={titleRef} className={`${field} mt-1`} maxLength={60} required value={draft.title} onChange={event => setDraft({ ...draft, title: event.target.value })} disabled={busy} /></label>
    <label className={muted}>目标描述（选填） <textarea className={`${field} mt-1`} maxLength={300} rows={2} value={draft.description} onChange={event => setDraft({ ...draft, description: event.target.value })} disabled={busy} /></label>
    <fieldset disabled={busy} className="text-sm text-wb-text-secondary">
      <legend className="mb-1">打卡频率</legend>
      <div className="flex flex-wrap gap-2">
        {([['daily', '每天'], ['weekdays', '仅工作日'], ['weekly', '每周任选']] as const).map(([value, label]) =>
          <button type="button" key={value} aria-pressed={draft.frequency === value}
            className={draft.frequency === value ? primary : secondary} onClick={() => setDraft({ ...draft, frequency: value })}>{label}</button>)}
      </div>
      {draft.frequency === 'weekly' && <label className="mt-2 block">每周打卡天数
        <CustomDropdown ariaLabel="每周打卡天数" value={draft.weekly_target} onChange={weekly_target => setDraft({ ...draft, weekly_target })}
          options={[1, 2, 3, 4, 5, 6, 7].map(n => ({ value: n, label: '每周 ' + n + ' 次' }))} />
      </label>}
      <p className="mt-2 text-xs leading-5 text-wb-text-muted">
        {draft.frequency === 'weekdays' ? '周一至周五打卡，周末可休息。' : draft.frequency === 'weekly'
          ? '周一至周日任选日期，每天最多一次。首周按剩余可打卡天数封顶。' : '每天完成一次。'}
        调整从今天起生效。连续榜仍按实际连续打卡天数计算。
      </p>
    </fieldset>
    <fieldset disabled={busy} className="text-sm text-wb-text-secondary">
      <legend className="mb-1">可见性</legend>
      <div className="flex flex-wrap gap-4">
        <label className="inline-flex min-h-8 items-center gap-1.5"><input type="radio" name="habit-visibility" checked={draft.visibility === 'private'} onChange={() => setDraft({ ...draft, visibility: 'private' })} /> 私密</label>
        <label className="inline-flex min-h-8 items-center gap-1.5"><input type="radio" name="habit-visibility" checked={draft.visibility === 'public'} onChange={() => setDraft({ ...draft, visibility: 'public' })} /> 公开</label>
      </div>
      <p className={muted}>{draft.visibility === 'public' ? '公开打卡会出现在广场和连续榜；此前私密的记录不会公开。' : '设为私密会隐藏该目标的所有打卡。'}</p>
    </fieldset>
    <ErrorLine message={error} />
    <div className="flex flex-wrap gap-2"><button type="submit" className={primary} disabled={busy || !draft.title.trim()}>{busy ? '保存中…' : '保存目标'}</button><button type="button" className={secondary} disabled={busy} onClick={onCancel}>取消</button></div>
  </form>;
}

const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
function CheckinForm({ goal, entry, makeup, onCancel, onSaved, onDuplicate }: {
  goal: Goal; entry?: Entry; makeup?: boolean; onCancel: () => void;
  onSaved: (entry: Entry) => void; onDuplicate?: () => void;
}) {
  const titleId = 'checkin-' + (entry?.id ?? goal.id);
  const [content, setContent] = useState(entry?.content ?? '');
  const [removeImage, setRemoveImage] = useState(false);
  const [days, setDays] = useState<string[]>();
  const [day, setDay] = useState('');
  useEffect(() => {
    if (!makeup) return;
    const controller = new AbortController();
    apiClient.get<string[]>(`${BASE}/goals/${goal.id}/makeup-days`, { signal: controller.signal })
      .then(({ data }) => {
        if (controller.signal.aborted) return;
        setDays(data);
        setDay(data[0] ?? '');
      }).catch(() => { if (!controller.signal.aborted) setError('补卡日期加载失败，请重新打开。'); });
    return () => controller.abort();
  }, [goal.id, makeup]);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const formRef = useRef<HTMLFormElement>(null);
  useEffect(() => {
    formRef.current?.focus({ preventScroll: true });
    formRef.current?.scrollIntoView({ block: 'nearest' });
  }, []);
  useEffect(() => {
    if (!file) { setPreview(''); return; }
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);
  const chooseFile = (selected: File | undefined) => {
    if (!selected) return;
    setError('');
    if ((selected.type && !IMAGE_TYPES.includes(selected.type)) || (!selected.type && !/\.(jpe?g|png|webp|gif)$/i.test(selected.name))) { setError('请选择 JPG、PNG、WebP 或 GIF 图片。'); return; }
    if (selected.size > 5 * 1024 * 1024) { setError('图片不能超过 5 MiB。'); return; }
    setFile(selected);
    setRemoveImage(false);
  };
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;
    setBusy(true); setError('');
    try {
      const body = new FormData();
      body.append('content', content.trim());
      if (file) body.append('image', file);
      const config = { timeout: UPLOAD_TIMEOUT, headers: { 'Content-Type': 'multipart/form-data' } };
      if (entry) {
        if (removeImage) body.append('remove_image', 'true');
        if (!content.trim()) body.append('clear_content', 'true');
        const { data } = await apiClient.patch<Pick<Entry, 'content' | 'has_image'>>(`${BASE}/checkins/${entry.id}`, body, config);
        onSaved({ ...entry, ...data });
      } else {
        if (makeup) body.append('makeup_date', day);
        const { data } = await apiClient.post<Entry>(`${BASE}/goals/${goal.id}/checkins`, body, config);
        window.dispatchEvent(new Event('dcpet:habits'));
        onSaved(data);
      }
    } catch (error) {
      if (!makeup && onDuplicate && (error as { response?: { status?: number } } | null)?.response?.status === 409) onDuplicate();
      else setError(errorText(error, '打卡失败，请重试。'));
    } finally { setBusy(false); }
  };
  return <form className="space-y-3 rounded-xl border border-wb-border-subtle bg-wb-bg-subtle/50 p-3 sm:p-4" onSubmit={submit} ref={formRef} tabIndex={-1} aria-labelledby={titleId}>
    <h5 id={titleId} className="break-words font-bold text-wb-text-primary [overflow-wrap:anywhere]">
      {entry ? `编辑打卡 · ${entry.checkin_date}` : makeup ? '补记打卡' : '记录这次打卡'}
    </h5>
    {makeup ? <>
      <p className={muted}>可补记过去 7 天内、目标创建以来的空缺日期。补卡仅自己可见，计入个人连续天数，不计入连续榜和每日任务。</p>
      {days?.length ? <label className={muted}>补卡日期
        <CustomDropdown ariaLabel="补卡日期" value={day} disabled={busy} onChange={setDay}
          options={days.map(date => ({ value: date, label: date }))} />
      </label> : <p role="status" className={muted}>{days ? '没有可补卡的日期。' : !error && '正在查询空缺日期…'}</p>}
    </> : <p className={muted}>{goal.visibility === 'public' && (!entry || entry.is_public) ? '这条打卡将公开。' : '这条打卡仅自己可见。'}</p>}
    {(!makeup || day) && <>
    <label className={muted}>打卡内容（选填） <textarea className={`${field} mt-1`} rows={3} maxLength={500} value={content} disabled={busy} onChange={event => setContent(event.target.value)} /></label>
    <p className="text-right text-xs tabular-nums text-wb-text-secondary">{content.length} / 500</p>
    <div className="flex flex-wrap items-center gap-2">
      <label className={`${secondary} relative cursor-pointer focus-within:outline focus-within:outline-2 focus-within:outline-wb-brand`}><ImagePlus size={16} /> {file || (entry?.has_image && !removeImage) ? '更换图片' : '添加图片'}
        <input type="file" className="sr-only" accept={IMAGE_TYPES.join(',')} disabled={busy} onChange={event => { chooseFile(event.target.files?.[0]); event.target.value = ''; }} />
      </label>
      <span className={muted}>最多 1 张、5 MiB；动图只保留首帧</span>
    </div>
    {entry?.has_image && !file && <button type="button" className={secondary} disabled={busy}
      onClick={() => setRemoveImage(!removeImage)}>{removeImage ? '已选移除原图，点击撤销' : '移除原图'}</button>}
    {file && <div className="flex flex-wrap items-start gap-2">
      {preview && <img src={preview} alt="待上传图片预览" className="max-h-32 max-w-full rounded-lg object-contain" />}
      <button type="button" className={secondary} title="移除图片" aria-label="移除图片" disabled={busy} onClick={() => setFile(null)}><X size={16} /></button>
    </div>}
    </>}
    <ErrorLine message={error} />
    <div className="flex flex-wrap gap-2"><button type="submit" className={primary} disabled={busy || (makeup && !day)}>{busy ? '提交中…' : entry ? '保存修改' : makeup ? '确认补卡' : '确认打卡'}</button><button type="button" className={secondary} disabled={busy} onClick={onCancel}>取消</button></div>
  </form>;
}
