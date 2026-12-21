import { useEffect, useRef, useState } from 'react';
import { apiClient, formatApiErrorDetail } from '../api/client';
import { Modal } from './Modal';
import {
  batchDraftPayload, manuscriptError, novelBatchKey, novelBatchLimit, readNovelBatch, saveNovelBatch, sourceLimit,
  splitNovelPaste, type NovelBatch, type NovelBatchTarget, type QueuedManuscript,
} from '../utils/novelBatchDrafts';

type Props = {
  owner: string; target: NovelBatchTarget; categoryId: number;
  onSaved: () => void; onClose: () => void;
};

const field = 'w-full min-w-0 rounded-lg border border-wb-border-subtle bg-wb-bg-page p-2 text-wb-text-primary';
const action = 'wb-control wb-control-lg min-h-11 rounded-lg border border-wb-border-subtle px-3 text-sm font-medium hover:bg-wb-bg-subtle disabled:opacity-50';
const primary = 'wb-control wb-control-lg min-h-11 rounded-lg bg-wb-text-primary px-3 text-sm font-semibold text-wb-bg-page disabled:opacity-50';

export function NovelBatchModal({ owner, target, categoryId, onClose, onSaved }: Props) {
  const scope = novelBatchKey(owner, target);
  const [batch, setBatch] = useState<NovelBatch>(() => {
    try { return readNovelBatch(localStorage.getItem(scope)); } catch { return { raw: '', rows: [] }; }
  });
  const [active, setActive] = useState<string | undefined>();
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [storageFailed, setStorageFailed] = useState(false);
  const busyRef = useRef(false);
  const dirty = useRef(false);
  const snapshot = useRef(batch);
  const controller = useRef<AbortController | null>(null);
  const selection = batch.rows.find(row => row.id === active) ?? batch.rows.find(row => !row.saved) ?? batch.rows[0];
  const savedCount = batch.rows.filter(row => row.saved).length;
  const attempted = batch.rows.some(row => row.attempted || row.saved);
  const pending = batch.rows.length - savedCount;
  const activeIndex = batch.rows.findIndex(row => row.id === selection?.id);

  const persist = (value: NovelBatch) => {
    localStorage.setItem(scope, JSON.stringify(value));
  };
  const update = (value: NovelBatch) => {
    snapshot.current = value;
    dirty.current = true;
    setBatch(value);
  };
  const edit = (row: QueuedManuscript, patch: Partial<QueuedManuscript>) => {
    if (busyRef.current || row.attempted || row.saved) return;
    update({ ...batch, rows: batch.rows.map(item => item.id === row.id ? { ...item, ...patch } : item) });
  };

  useEffect(() => {
    if (!dirty.current || busyRef.current) return;
    const timer = window.setTimeout(() => {
      try { localStorage.setItem(scope, JSON.stringify(snapshot.current)); dirty.current = false; setStorageFailed(false); }
      catch { setStorageFailed(true); }
    }, 280);
    return () => window.clearTimeout(timer);
  }, [batch, scope]);

  useEffect(() => {
    const flush = () => {
      if (!dirty.current) return;
      try { localStorage.setItem(scope, JSON.stringify(snapshot.current)); dirty.current = false; } catch { /* browser may deny storage */ }
    };
    window.addEventListener('pagehide', flush);
    return () => {
      controller.current?.abort();
      window.removeEventListener('pagehide', flush);
      flush();
    };
  }, [scope]);

  const close = () => {
    if (busyRef.current) return;
    if (dirty.current) {
      try { persist(snapshot.current); dirty.current = false; }
      catch { setStorageFailed(true); setError('本机存储不可用，关闭将丢失未保存内容，请先复制稿件。'); return; }
    }
    onClose();
  };
  const split = () => {
    if (attempted || busyRef.current) return;
    const parsed = splitNovelPaste(batch.raw);
    setNotice(parsed.notice || '');
    setError('');
    if (!parsed.rows.length) return;
    if (!globalThis.crypto?.randomUUID) { setError('当前浏览器无法创建可靠编号，请用网站的 HTTPS 地址打开。'); return; }
    const rows = parsed.rows.map(item => ({ ...item, id: globalThis.crypto.randomUUID() }));
    update({ ...batch, rows, needsPreview: false });
    setActive(rows[0].id);
  };
  const move = (direction: -1 | 1) => {
    if (attempted || busyRef.current || activeIndex < 0) return;
    const next = activeIndex + direction;
    if (next < 0 || next >= batch.rows.length) return;
    const rows = [...batch.rows];
    [rows[activeIndex], rows[next]] = [rows[next], rows[activeIndex]];
    update({ ...batch, rows });
  };
  const save = async () => {
    if (busyRef.current || !pending || batch.needsPreview) return;
    const invalid = batch.rows.find(row => !row.saved && manuscriptError(row));
    if (invalid) { setActive(invalid.id); setError(manuscriptError(invalid)); return; }
    const starting = snapshot.current;
    let token: string | null = null;
    try { token = localStorage.getItem('access_token'); persist(starting); }
    catch { setStorageFailed(true); setError('无法在本机保留重试编号，未向服务器提交。请先复制备份。'); return; }
    if (!token) { setError('登录已过期，请重新登录。'); return; }
    setError('');
    setNotice('');
    busyRef.current = true;
    setBusy(true);
    const abort = new AbortController();
    controller.current = abort;
    let anySaved = false;
    try {
      await saveNovelBatch(starting, state => {
        // Persist before sending the next item. A timeout reuses exactly the same UUID.
        persist(state);
        dirty.current = false;
        const count = state.rows.filter(row => row.saved).length;
        if (count > savedCount) anySaved = true;
        if (!abort.signal.aborted) update(state);
      }, async row => {
        const result = await apiClient.post<{ draft_id?: string }>('/posts/draft/save', batchDraftPayload(row, categoryId, target),
          { signal: abort.signal });
        return result.data?.draft_id ?? '';
      }, () => !abort.signal.aborted && localStorage.getItem('access_token') === token);
      if (!abort.signal.aborted) setNotice('全部已存入草稿箱，未发布。请按预览顺序打开并发布。');
    } catch (err) {
      if (!abort.signal.aborted) {
        const detail = (err as {response?:{data?:{detail?:unknown}}}).response?.data?.detail;
        setError(detail ? formatApiErrorDetail(detail) : err instanceof Error && /[\u4e00-\u9fff]/u.test(err.message)
          ? err.message : '保存中断。已保存的不会重建，重试会沿用原编号。');
      }
    } finally {
      controller.current = null;
      busyRef.current = false;
      if (!abort.signal.aborted) {
        setBusy(false);
        if (anySaved) onSaved();
      }
    }
  };

  return <Modal open onClose={close} ariaLabel="批量粘贴小说" widthClass="max-w-3xl" phoneSheet maskClosable={false}>
    <div className="space-y-4 p-4 sm:p-5">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0"><h2 className="text-lg font-semibold">批量粘贴小说</h2>
          <p className="text-sm text-wb-text-secondary">{target.kind === 'chapter' ? '续写《' + target.bookTitle + '》' : '录入多篇短篇'} · 只存草稿，不发布</p>
        </div>
        <button className={action} type="button" disabled={busy} onClick={close}>关闭</button>
      </header>
      <label className="block space-y-1 text-sm">
        <span>粘贴原稿</span>
        <textarea data-initial-focus className={field} rows={batch.rows.length ? 3 : 7} maxLength={sourceLimit} disabled={busy || attempted}
          value={batch.raw} onChange={event => update({ ...batch, raw: event.target.value, needsPreview: batch.rows.length > 0 })}
          placeholder={target.kind === 'chapter' ? '第一章 出发\n正文……\n第二章 夜雨\n正文……' : '第一篇正文……\n===\n第二篇正文……'} />
      </label>
      <p className="text-xs text-wb-text-secondary">支持「第一章」「第 2 章」等标题，也可用单独一行 === 分隔。最多 16 篇；可先检查或修改每篇。</p>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={action} disabled={busy || attempted || !batch.raw.trim()} onClick={split}>{batch.rows.length ? '用原稿重新拆分预览' : '拆分预览'}</button>
        <button type="button" className={action} disabled={busy || attempted || batch.rows.length >= novelBatchLimit}
          onClick={() => {
            if (!globalThis.crypto?.randomUUID) { setError('请使用 HTTPS 地址打开。'); return; }
            const id = globalThis.crypto.randomUUID();
            update({ ...batch, rows: [...batch.rows, { id, title: '', body: '' }] }); setActive(id);
          }}>手动加一篇</button>
        {batch.rows.length > 0 && !pending && <button type="button" className={action} disabled={busy}
          onClick={() => { update({raw:'',rows:[]}); setActive(undefined); setNotice(''); setError(''); }}>录入下一批</button>}
      </div>
      {selection && <div className="grid min-w-0 gap-3 sm:grid-cols-[minmax(9rem,1fr)_minmax(0,2fr)]">
        <ol className="max-h-44 min-w-0 overflow-auto rounded-lg border border-wb-border-subtle sm:max-h-72" aria-label="拆分预览">
          {batch.rows.map((row, idx) => <li key={row.id} className="border-b border-wb-border-subtle last:border-0">
            <button type="button" aria-pressed={selection.id === row.id}
              className="min-h-11 w-full break-words px-2 py-1 text-left text-sm aria-pressed:bg-wb-brand/10"
              onClick={() => setActive(row.id)}>
              {idx + 1}. {row.title || '待填标题'}<span className="block text-xs text-wb-text-secondary">{row.saved ? '已存草稿' : row.attempted ? '待确认保存' : manuscriptError(row) || '待保存'}</span>
            </button>
          </li>)}
        </ol>
        <div className="min-w-0 space-y-2">
          <label className="block space-y-1 text-xs"><span>标题</span>
            <input className={field} value={selection.title} disabled={busy || selection.saved || !!selection.attempted}
              onChange={event => edit(selection, { title: event.target.value })} />
          </label>
          <label className="block space-y-1 text-xs"><span>正文预览（可直接修改）</span>
            <textarea className={field} rows={6} value={selection.body} disabled={busy || selection.saved || !!selection.attempted}
              onChange={event => edit(selection, { body: event.target.value })} />
          </label>
          {!attempted && <div className="flex flex-wrap gap-2">
            <button type="button" className={action} disabled={activeIndex <= 0} onClick={() => move(-1)}>上移</button>
            <button type="button" className={action} disabled={activeIndex >= batch.rows.length - 1} onClick={() => move(1)}>下移</button>
            <button type="button" className={action} onClick={() => {
              const rest = batch.rows.filter(row => row.id !== selection.id); setActive(rest[0]?.id); update({...batch, rows: rest});
            }}>移除此篇</button>
          </div>}
        </div>
      </div>}
      {batch.needsPreview && <p role="status" className="text-sm text-wb-text-primary">原稿已改变。请重新拆分并核对，避免把旧预览存入草稿箱。</p>}
      {storageFailed && <div className="space-y-1"><p role="status" className="text-sm text-wb-text-primary">暂时不能写入本机存储，请先复制备份，不要刷新页面。</p>
        <button type="button" className={action} onClick={() => {
          try { persist(snapshot.current); dirty.current = false; setStorageFailed(false); setError(''); } catch { setStorageFailed(true); }
        }}>重新检查本机存储</button></div>}
      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
      {notice && <p role="status" className="text-sm text-wb-text-secondary">{notice}</p>}
      <footer className="sticky bottom-0 flex flex-wrap items-center justify-between gap-2 border-t border-wb-border-subtle bg-wb-bg-surface pt-3">
        <span className="text-sm text-wb-text-secondary">{batch.rows.length} 篇 · 已存 {savedCount} 篇</span>
        <button type="button" className={primary} disabled={!pending || busy || storageFailed || batch.needsPreview}
          onClick={() => { void save(); }}>{busy ? '正在逐篇保存…' : attempted ? '重试剩余草稿' : '存入草稿箱'}</button>
      </footer>
    </div>
  </Modal>;
}
