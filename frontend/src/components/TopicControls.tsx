import { useEffect, useState } from 'react';
import { apiClient } from '../api/client';

export type TopicSource = { topic: string | null; revision: number };
export const initialTopics: TopicSource = { topic: null, revision: 0 };

type Props = { tags: string[] } | { selection: TopicSource; onChange: (value: TopicSource) => void };
export function TopicControls(props: Props) {
  const [topics, setTopics] = useState<string[]>([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const req = new AbortController();
    setBusy(true);
    setError('');
    apiClient.get<{topics: string[]}>('/posts/feed/topics', { signal: req.signal })
      .then(({data}) => { if (!req.signal.aborted) setTopics(data.topics); })
      .catch(() => { if (!req.signal.aborted) setError('话题加载失败'); })
      .finally(() => { if (!req.signal.aborted) setBusy(false); });
    return () => req.abort();
  }, [retry]);
  const has = (tag: string) => topics.some(t => t.toLowerCase() === tag.toLowerCase());
  const change = async (tag: string, followed: boolean) => {
    if (busy || !tag.trim()) return;
    setBusy(true);
    setError('');
    try {
      const { data } = await apiClient.put<{topics: string[]}>('/posts/feed/topics', { topic: tag, followed });
      setTopics(data.topics);
      setInput('');
      if ('selection' in props) props.onChange({ topic: '', revision: props.selection.revision + 1 });
    } catch (e: any) {
      const message = e.response?.data?.detail;
      setError(typeof message === 'string' ? message : '未能更新，请重试');
    } finally { setBusy(false); }
  };
  const notice = error && <button type="button" className="text-xs underline" onClick={() => setRetry(v => v + 1)}>{error} · 刷新</button>;
  const button = 'wb-control wb-control-sm wb-control-capsule rounded-full border border-wb-border-subtle px-3 py-2 text-xs aria-pressed:bg-wb-text-primary aria-pressed:text-wb-bg-page';
  if ('tags' in props) return <>
    {props.tags.map(tag => <button type="button" className={button} key={tag} aria-pressed={has(tag)}
      disabled={busy} onClick={() => void change(tag, !has(tag))}>#{tag} · {has(tag) ? '已关注' : '+ 关注'}</button>)}
    {notice}
  </>;
  const selected = props.selection.topic;
  const choose = (topic: string | null) => props.onChange({ ...props.selection, topic });
  return <section aria-label="关注来源" className="flex w-full flex-wrap items-center gap-2 rounded-xl border border-wb-border-subtle p-3 text-xs">
    <button className={button} aria-pressed={selected === null} onClick={() => choose(null)}>创作者</button>
    <button className={button} aria-pressed={selected !== null} onClick={() => choose('')}>话题 · {topics.length}</button>
    {selected !== null && <>
      <form className="flex items-center gap-2" onSubmit={e => {e.preventDefault(); void change(input, true);}}>
        <input value={input} maxLength={50} className="w-32 rounded-lg bg-wb-bg-subtle p-2" aria-label="关注话题" placeholder="输入话题名" onChange={e => setInput(e.target.value)} />
        <button disabled={!input.trim() || busy} className="font-semibold disabled:opacity-40">+ 关注</button>
      </form>
      <span className="text-wb-text-muted">只在关注动态显示，不发推送。</span>
      <div className="flex w-full items-center gap-2 overflow-x-auto whitespace-nowrap">
        <button className={button} aria-pressed={!selected} onClick={() => choose('')}>全部话题</button>
        {topics.map(tag => <button key={tag} className={button} aria-pressed={selected === tag} onClick={() => choose(tag)}>#{tag}</button>)}
      </div>
      {selected && <button className="underline" disabled={busy} onClick={() => void change(selected, false)}>取消关注 #{selected}</button>}
    </>}
    {notice}
  </section>;
}
