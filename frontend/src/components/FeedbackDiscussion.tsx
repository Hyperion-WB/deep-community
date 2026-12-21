import { useEffect, useRef, useState } from 'react';
import { apiClient } from '../api/client';
import { formatEast8Date } from '../utils/format';

export type Priority = 'high' | 'medium' | 'low';
export const priorityOptions = [
  ['high', '高 · 迫切需要'],
  ['medium', '中 · 需要，短期影响小'],
  ['low', '低 · 可选优化'],
] as const;

const button = 'rounded-lg border border-wb-border-subtle px-2.5 py-1.5 text-xs font-semibold text-wb-text-primary hover:bg-wb-bg-subtle disabled:opacity-50';
const input = 'min-w-0 rounded-lg border border-wb-border-subtle bg-wb-bg-page p-2 text-sm text-wb-text-primary focus-visible:outline focus-visible:outline-wb-brand';

function errorText(error: unknown) {
  const detail = (error as { response?: { data?: { detail?: unknown } } })?.response?.data?.detail;
  return typeof detail === 'string' ? detail : '操作失败，请重试';
}

interface CommentItem { id: string; content: string; username: string; nickname?: string; created_at: string }
interface CommentPage { items: CommentItem[]; has_more: boolean }

export function FeedbackDiscussion({ id, loggedIn, onRequireAuth }: { id: string; loggedIn: boolean; onRequireAuth: () => void }) {
  const [opened, setOpened] = useState(false);
  const [items, setItems] = useState<CommentItem[]>([]);
  const [value, setValue] = useState('');
  const [error, setError] = useState('');
  const [page, setPage] = useState(1);
  const [more, setMore] = useState(false);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);
  const [requestPage, setRequestPage] = useState(1);
  const [attempt, setAttempt] = useState(0);
  const sending = useRef(false);
  const endpoint = `/feedbacks/${id}/comments`;
  useEffect(() => {
    if (!opened) return;
    const controller = new AbortController();
    setLoading(true);
    setError('');
    apiClient.get<CommentPage>(endpoint, { signal: controller.signal, params: { page: requestPage } })
      .then(({ data }) => {
        if (controller.signal.aborted) return;
        setItems(previous => {
          const seen = new Set(previous.map(item => item.id));
          return requestPage === 1 ? data.items : [...previous, ...data.items.filter(item => !seen.has(item.id))]
            .sort((left, right) => Date.parse(left.created_at) - Date.parse(right.created_at) || left.id.localeCompare(right.id));
        });
        setPage(requestPage);
        setMore(data.has_more);
      }).catch(error => { if (!controller.signal.aborted) setError(errorText(error)); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [endpoint, opened, requestPage, attempt]);

  const post = async () => {
    if (!loggedIn) { onRequireAuth(); return; }
    if (!value.trim() || sending.current || loading) return;
    sending.current = true;
    setBusy(true);
    setError('');
    try {
      const { data } = await apiClient.post<CommentItem>(endpoint, { content: value.trim() });
      setItems(items => [...items, data]);
      setValue('');
    } catch (error) {
      setError(errorText(error));
    } finally {
      sending.current = false;
      setBusy(false);
    }
  };

  return <details className="rounded-xl border border-wb-border-subtle px-3 py-2.5" onToggle={event => { if (event.currentTarget.open) setOpened(true); }}>
    <summary className="cursor-pointer text-sm font-semibold text-wb-text-primary">讨论{items.length ? `（已加载 ${items.length} 条）` : ''}</summary>
    {opened && <div className="mt-3 space-y-3">
      {items.map(item => <article key={item.id} className="border-b border-wb-border-subtle pb-2">
        <p className="text-xs font-semibold text-wb-text-secondary">{item.nickname || item.username} · {formatEast8Date(item.created_at)}</p>
        <p className="whitespace-pre-wrap break-words text-sm text-wb-text-primary [overflow-wrap:anywhere]">{item.content}</p>
      </article>)}
      {loading && <p role="status" className="text-xs text-wb-text-secondary">正在加载讨论…</p>}
      {!loading && !error && !items.length && <p className="text-xs text-wb-text-secondary">还没有讨论。</p>}
      {error && <p role="alert" className="text-xs text-wb-danger">{error} <button type="button" className={button} onClick={() => setAttempt(count => count + 1)}>刷新评论</button></p>}
      {more && <button type="button" className={button} disabled={loading || busy} onClick={() => setRequestPage(page + 1)}>加载更多评论</button>}
      {loggedIn ? <form className="space-y-2" onSubmit={event => { event.preventDefault(); void post(); }}>
        <textarea className={`${input} w-full`} aria-label="评论内容" rows={2} maxLength={2000} value={value} onChange={event => setValue(event.target.value)} />
        <button type="submit" className={button} disabled={busy || loading || !value.trim()}>{busy ? '发送中…' : '发表评论'}</button>
      </form> : <button type="button" className={button} onClick={onRequireAuth}>登录后发表评论</button>}
    </div>}
  </details>;
}

export function FeedbackDuplicate({ id, column, duplicate, onChange }: { id: string; column: string; duplicate?: string | null; onChange: (value: string | null) => void }) {
  const [query, setQuery] = useState('');
  const [matches, setMatches] = useState<{ id: string; title: string }[]>([]);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const lock = useRef(false);

  const search = async () => {
    if (lock.current || !query.trim()) return;
    lock.current = true;
    setBusy(true);
    setNotice('');
    try {
      const { data } = await apiClient.get<{ id: string; title: string }[]>('/feedbacks', {
        params: { feedback_type: 'feature', category: column, status: 'all', q: query.trim(), size: 15 },
      });
      const found = data.filter(item => item.id !== id);
      setMatches(found);
      if (!found.length) setNotice('本专栏没有找到其他匹配建议。');
    } catch (error) { setNotice(errorText(error)); }
    finally { lock.current = false; setBusy(false); }
  };

  const choose = async (target_id: string | null) => {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setNotice('');
    try {
      const { data } = await apiClient.put<{ duplicate_of: string | null }>(`/feedbacks/${id}/duplicate`, { target_id });
      onChange(data.duplicate_of);
      setNotice(data.duplicate_of ? '已关联，后续站长答复将同步给关联建议的作者。' : '已取消重复标记。');
    } catch (error) { setNotice(errorText(error)); }
    finally { lock.current = false; setBusy(false); }
  };

  return <details className="rounded-xl border border-wb-border-subtle px-3 py-2">
    <summary className="cursor-pointer text-xs font-semibold text-wb-text-secondary">管理重复建议</summary>
    <form className="mt-2 flex flex-wrap gap-2" onSubmit={event => { event.preventDefault(); void search(); }}>
      <input className={input} aria-label="查找同专栏建议" placeholder="输入标题关键词" value={query} onChange={event => setQuery(event.target.value)} />
      <button type="submit" className={button} disabled={busy || !query.trim()}>查找</button>
      {duplicate && <button className={button} type="button" disabled={busy} onClick={() => void choose(null)}>取消标记</button>}
    </form>
    {!!matches.length && <ul className="mt-2 space-y-1">
      {matches.map(item => <li key={item.id} className="flex flex-wrap items-center justify-between gap-2 text-sm"><span className="break-words [overflow-wrap:anywhere]">{item.title}</span><button className={button} type="button" disabled={busy} onClick={() => void choose(item.id)}>标记为重复</button></li>)}
    </ul>}
    {notice && <p role="status" className="mt-2 text-xs text-wb-text-secondary">{notice}</p>}
  </details>;
}
