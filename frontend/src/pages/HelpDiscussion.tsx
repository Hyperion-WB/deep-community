import { useEffect, useState } from 'react';
import { CheckCircle2, MessageCircle, Send } from 'lucide-react';
import { apiClient, formatApiErrorDetail } from '../api/client';
import { useToast } from '../components/Toast';
import { useConfirm } from '../components/ConfirmModal';

type Message = { id: string; author?: string; created_at: string; body: string; can_delete: boolean };
type Question = Message & {
  line?: number; quote?: string; number?: number; can_accept: boolean; accepted_id?: string; answers: Message[];
};
type Props = {
  guideId?: string; number?: number; line?: number; quote?: string; clearLine?: () => void;
  focusQuestion?: boolean; onFocused?: () => void;
  canWrite: () => boolean;
};
const link = 'text-xs font-semibold text-wb-brand hover:underline disabled:opacity-50';
const action = 'inline-flex items-center gap-1 rounded-xl bg-wb-text-primary px-3 py-2 text-xs font-semibold text-wb-bg-page disabled:opacity-50';

export function HelpDiscussion({ guideId, number, line, quote, clearLine, canWrite, focusQuestion, onFocused }: Props) {
  const toast = useToast();
  const confirm = useConfirm();
  const [page, setPage] = useState(1);
  const [reload, setReload] = useState(0);
  const [result, setResult] = useState<{ items: Question[]; more: boolean }>();
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [body, setBody] = useState('');
  const [reply, setReply] = useState('');
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const path = '/help/questions';

  useEffect(() => {
    if (!focusQuestion) return;
    document.getElementById('help-discussion')?.scrollIntoView({ block: 'start' });
    document.querySelector<HTMLTextAreaElement>('#help-discussion textarea')?.focus({ preventScroll: true });
    onFocused?.();
  }, [focusQuestion, onFocused]);

  useEffect(() => {
    const abort = new AbortController();
    setFailed(false);
    apiClient.get(path, { params: { guide_id: guideId, page }, signal: abort.signal }).then(({ data }) => {
      if (abort.signal.aborted) return;
      if (!data.items.length && page > 1) setPage(page - 1);
      else setResult(data);
    }).catch(() => { if (!abort.signal.aborted) setFailed(true); });
    return () => abort.abort();
  }, [guideId, page, reload]);

  async function mutate(run: () => Promise<unknown>, done?: () => void) {
    if (busy || !canWrite()) return;
    setBusy(true);
    try {
      await run();
      done?.();
      setReload(n => n + 1);
    } catch (error: any) {
      toast.error(formatApiErrorDetail(error.response?.data?.detail));
    } finally { setBusy(false); }
  }

  function composer(id = '') {
    const value = id ? drafts[id] || '' : body;
    return <form className="my-3 rounded-2xl border border-wb-border-subtle bg-wb-bg-page p-3 focus-within:border-wb-brand"
      onSubmit={event => {
        event.preventDefault();
        if (!value.trim()) return;
        if (id) void mutate(() => apiClient.post(`${path}/${id}/answers`, { body: value }),
          () => { setReply(''); setDrafts(prev => ({ ...prev, [id]: '' })); });
        else void mutate(() => apiClient.post(path, { body, number, line }, { params: { guide_id: guideId } }),
          () => { setBody(''); clearLine?.(); setPage(1); });
      }}>
      {!id && line && <div className="mb-2 flex items-center justify-between text-xs text-wb-brand">
        <span className="truncate">第 {number} 版 · {quote}</span><button className="ml-2 shrink-0" type="button" onClick={clearLine}>取消引用</button>
      </div>}
      <textarea rows={2} maxLength={2000} disabled={busy} aria-label={id ? '写解答' : '写问题'}
        placeholder={id ? '分享你的解决方法…' : line ? '这段哪里有问题？建议怎样修改？' : '遇到了什么问题？可以补充操作步骤和预期结果…'}
        className="w-full resize-y bg-transparent text-sm outline-none" value={value}
        onChange={event => id ? setDrafts({ ...drafts, [id]: event.target.value }) : setBody(event.target.value)} />
      <div className="flex items-center justify-between">
        <span className="text-xs text-wb-text-muted">{value.length} / 2000</span>
        <button className={action} disabled={busy || !value.trim()}><Send size={14} />{id ? '发布解答' : line ? '提交纠错' : '公开提问'}</button>
      </div>
    </form>;
  }

  function message(item: Message, question: Question) {
    const answer = item.id !== question.id;
    const accepted = question.accepted_id === item.id;
    return <div key={item.id} className={answer ? 'mt-3 rounded-xl bg-wb-bg-subtle p-3' : ''}>
      <div className="flex flex-wrap items-center gap-2 text-xs text-wb-text-muted">
        <strong className="text-wb-text-secondary">@{item.author || '已注销'}</strong>
        {new Date(item.created_at).toLocaleDateString('zh-CN')}
        {(accepted || (!answer && question.accepted_id)) && <span className="inline-flex items-center gap-1 text-wb-brand"><CheckCircle2 size={14} />{answer ? '已采纳' : '已解决'}</span>}
        {answer && question.can_accept && !accepted && <button className={link} disabled={busy}
          onClick={() => void mutate(() => apiClient.put(`${path}/${question.id}/accept/${item.id}`))}>采纳解答</button>}
        {item.can_delete && <button disabled={busy} className="ml-auto hover:text-wb-danger" onClick={async () => {
          if (await confirm(answer ? '删除这条解答？' : '删除问题及其全部解答？'))
            void mutate(() => apiClient.delete(`${path}/${question.id}`, { params: { answer_id: answer ? item.id : undefined } }));
        }}>删除</button>}
      </div>
      <p className="mt-2 whitespace-pre-wrap break-words text-sm leading-6">{item.body}</p>
    </div>;
  }

  return <section id="help-discussion" className="mt-6 scroll-mt-24 border-t border-wb-border-subtle pt-5">
    <h2 className="flex items-center gap-2 font-bold"><MessageCircle size={18} className="text-wb-brand" />{guideId ? '提问与纠错' : '社区问答'}</h2>
    {composer()}
    {failed ? <button className={link} onClick={() => setReload(n => n + 1)}>问答加载失败，点击重试</button>
      : !result ? <p className="text-xs">正在加载问答…</p>
      : !result.items.length && <p className="text-xs text-wb-text-muted">还没有提问。正式会员可公开提问、解答，提问者可采纳答案。</p>}
    {result?.items.map(q => <article key={q.id} className="border-t border-wb-border-subtle py-4">
      {q.number && <div className="mb-3 break-words border-l-2 border-wb-brand pl-3 text-xs leading-5 text-wb-text-secondary">
        第 {q.number} 版 {q.quote && '· ' + q.quote}
        {q.line && number === q.number && <button className={link + ' ml-2'} onClick={() => {
          const target = document.getElementById('help-line-' + q.line);
          target?.scrollIntoView({ block: 'center' });
          target?.animate([{ backgroundColor: 'var(--wb-bg-subtle)' }, { backgroundColor: 'transparent' }], 1600);
        }}>定位原文</button>}
      </div>}
      {message(q, q)}
      {q.answers.map(a => message(a, q))}
      <button className={link + ' mt-3'} onClick={() => canWrite() && setReply(reply === q.id ? '' : q.id)}>
        {reply === q.id ? '收起' : '写解答'} · {q.answers.length} 条解答</button>
      {reply === q.id && composer(q.id)}
    </article>)}
    <div className="flex justify-between">
      {page > 1 && <button className={link} onClick={() => setPage(page - 1)}>上一页</button>}
      {result?.more && <button className={link} onClick={() => setPage(page + 1)}>下一页</button>}
    </div>
  </section>;
}
