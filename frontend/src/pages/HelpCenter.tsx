import { CustomDropdown } from '../components/CustomDropdown';
import { useMotionProfile } from '../utils/motion';
import { lazy, Suspense, useEffect, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { ArrowLeft, BookOpen, ChevronRight, CircleHelp, FileText, Folder, Plus, Search } from 'lucide-react';
import ReactMarkdown from 'react-markdown';
import { MarkdownImage } from '../components/MarkdownImage';
import remarkGfm from 'remark-gfm';
import remarkBreaks from 'remark-breaks';
import { remarkRichTypography } from '../utils/richMarkdown';
import { precompressImage, validateUploadFile } from '../utils/imageCompress';
import { HelpDiscussion } from './HelpDiscussion';
import { apiClient, formatApiErrorDetail, UPLOAD_TIMEOUT } from '../api/client';
import { Modal } from '../components/Modal';
import { useConfirm } from '../components/ConfirmModal';
import { useToast } from '../components/Toast';
import type { UserProfile } from '../types';

const RichTextEditor = lazy(() => import('../components/RichTextEditor'));
type HelpFolder = { id: string; parent_id?: string; title: string; status: string; can_review: boolean; can_manage: boolean };
type GuideSummary = { id: string; folder_id: string; title: string; author?: string; updated_at: string; published: boolean; pending: boolean; can_manage?: boolean };
type Version = { number: number; title: string; body: string; status: string };
type Guide = {
  id: string; folder_id: string; published?: Version; latest?: Version; can_edit: boolean; can_save_draft: boolean; can_review: boolean;
  reported_stale: boolean; stale_reports: number;
  history: { number: number; created_at: string }[];
};
type Catalog = { folders: HelpFolder[]; guides: GuideSummary[] };
type Location = { folder: string; guide: string; topic: string };
type Form = { kind: 'folder' | 'category' | 'guide'; id?: string; folder?: string; adminBase?: number; writeNext?: boolean; title: string; body: string };
const button = 'wb-control wb-pressable inline-flex items-center justify-center gap-1.5 rounded-xl border border-wb-border-subtle px-3 py-2 text-xs font-semibold hover:bg-wb-bg-subtle disabled:opacity-50';
const primary = 'wb-control wb-pressable inline-flex items-center justify-center gap-1.5 rounded-xl bg-wb-text-primary px-3 py-2 text-xs font-semibold text-wb-bg-page disabled:opacity-50';
const surface = 'rounded-3xl border border-wb-border-subtle bg-wb-bg-surface shadow-card';
const statuses: Record<string, string> = { draft: '草稿', pending: '待审核', rejected: '已退回', published: '已发布', superseded: '已替换' };

function readLocation(): Location {
  const query = new URLSearchParams(window.location.search);
  return { folder: query.get('folder') || '', guide: query.get('guide') || '', topic: query.get('topic') || '' };
}

function readHelpView() {
  const saved = window.history.state?.deepCommunityHelpView;
  return { query: typeof saved?.query === 'string' ? saved.query : '', showAll: saved?.showAll === true };
}

export function HelpCenter({ user, onRequireAuth, onBack }: { user: UserProfile | null; onRequireAuth: () => void; onBack?: () => void }) {
  const toast = useToast();
  const confirm = useConfirm();
  const superAdmin = user?.role === 'super_admin';
  const motionProfile = useMotionProfile();
  const reducedMotion = useReducedMotion();
  const [location, setLocation] = useState(readLocation);
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [guide, setGuide] = useState<Guide | null>(null);
  const [catalogError, setCatalogError] = useState('');
  const [guideError, setGuideError] = useState('');
  const [query, setQuery] = useState(() => readHelpView().query);
  const [focusQuestion, setFocusQuestion] = useState(false);
  const [showAll, setShowAll] = useState(() => readHelpView().showAll);
  const [uploads, setUploads] = useState(0);
  const [line, setLine] = useState<number>();
  const [showAdd, setShowAdd] = useState(false);
  const [form, setForm] = useState<Form | null>(null);
  const [saving, setSaving] = useState(false);
  const [revision, setRevision] = useState(0);
  const [previewDraft, setPreviewDraft] = useState(false);

  useEffect(() => {
    const update = () => {
      setLocation(readLocation());
      const view = readHelpView();
      setQuery(view.query);
      setShowAll(view.showAll);
    };
    window.addEventListener('popstate', update);
    return () => window.removeEventListener('popstate', update);
  }, []);

  useEffect(() => {
    const abort = new AbortController();
    setCatalogError('');

    apiClient.get<Catalog>('/help/catalog', { signal: abort.signal }).then(({ data }) => {
      if (!abort.signal.aborted) setCatalog(data);
    }).catch(() => { if (!abort.signal.aborted) setCatalogError('目录加载失败，请重试。'); });
    return () => abort.abort();
  }, [user?.id, user?.role, revision]);

  useEffect(() => {
    const abort = new AbortController();
    setGuide(null);
    setLine(undefined);
    setGuideError('');
    setPreviewDraft(false);
    if (location.guide) {
      apiClient.get<Guide>(`/help/guides/${location.guide}`, { signal: abort.signal }).then(({ data }) => {
        if (!abort.signal.aborted) setGuide(data);
      }).catch((error) => { if (!abort.signal.aborted) setGuideError(error.response?.data?.detail || '教程加载失败。'); });
    }
    return () => abort.abort();
  }, [location.guide, revision, user?.id, user?.role]);

  useEffect(() => {
    setCatalog(null);
    setForm(null);
    setShowAdd(false);
  }, [user?.id]);

  const folders = catalog?.folders ?? [];
  const guides = catalog?.guides ?? [];
  const currentGuide = guides.find((item) => item.id === location.guide);
  const folderId = guide?.folder_id || currentGuide?.folder_id || location.folder ||
    folders.find((item) => !item.parent_id && item.title === location.topic)?.id;
  const folder = folders.find((item) => item.id === folderId);
  const root = folder?.parent_id ? folders.find((item) => item.id === folder.parent_id) : null;
  const folderRows = folders.filter((item) => folder ? item.parent_id === folder.id : !item.parent_id);
  const needle = query.trim().toLocaleLowerCase();
  const searchFolders = needle ? folders.filter((item) => item.title.toLocaleLowerCase().includes(needle)) : [];
  const guideRows = needle ? guides.filter((item) => item.title.toLocaleLowerCase().includes(needle) ||
    folders.find((row) => row.id === item.folder_id)?.title.toLocaleLowerCase().includes(needle))
    : folderId ? guides.filter((item) => item.folder_id === folderId) : guides;
  const limitRecent = !needle && !folderId && !showAll && guideRows.length > 8;
  const version = previewDraft ? guide?.latest : guide?.published ?? guide?.latest;
  const visibleGuide = Boolean(location.guide);

  function saveHelpView(nextQuery: string, nextShowAll: boolean) {
    setQuery(nextQuery);
    setShowAll(nextShowAll);
    window.history.replaceState({ ...window.history.state, deepCommunityHelpView: { query: nextQuery, showAll: nextShowAll } }, '');
  }

  function open(folder = '', guide = '', all = false) {
    const url = new URL(window.location.href);
    url.searchParams.set('tab', 'help');
    url.searchParams.delete('topic');
    if (folder) url.searchParams.set('folder', folder); else url.searchParams.delete('folder');
    if (guide) url.searchParams.set('guide', guide); else url.searchParams.delete('guide');
    window.history.pushState({ ...window.history.state, deepCommunityHelpView: { query: '', showAll: all } }, '', url);
    setLocation({ folder, guide, topic: '' });
    setQuery('');
    setShowAll(all);
  }

  const reload = () => setRevision((value) => value + 1);
  const showError = (error: any) => toast.error(formatApiErrorDetail(error.response?.data?.detail));

  function start(kind: Form['kind']) {
    if (!user) return onRequireAuth();
    setShowAdd(false);
    if (kind === 'guide' && !folders.length && superAdmin) {
      setForm({ kind: 'folder', writeNext: true, title: '', body: '' });
      return;
    }
    const target = folder ?? folders.find(item => item.status === 'published') ?? folders[0];
    setForm({ kind, folder: target?.id, title: '', body: '' });
  }

  async function save(submit: boolean) {
    if (!form || uploads || saving || !form.title.trim()) return;
    setSaving(true);
    try {
      const payload = { title: form.title, body: form.body, folder_id: form.folder, base_number: form.adminBase, submit };
      const { data } = form.kind === 'guide'
        ? form.id ? await apiClient.put(`/help/guides/${form.id}`, payload) : await apiClient.post('/help/guides', payload)
        : await apiClient.post('/help/folders', { title: form.title, parent_id: form.kind === 'category' ? form.folder : null });
      toast.success(data.status === 'pending' ? '已提交审核' : data.status === 'draft' ? '草稿已保存' : '已发布');
      if (form.kind === 'guide') open(form.folder, data.id);
      else open(data.id);
      setForm(form.writeNext && data.status === 'published'
        ? { kind: 'guide', folder: data.id, title: '', body: '' } : null);
      reload();
    } catch (error) { showError(error); }
    finally { setSaving(false); }
  }

  async function removeGuide(guideId: string, title: string) {
    if (!(await confirm({ title: '删除教程', description: `确定删除教程「${title}」？删除后不可恢复。`, confirmText: '删除', danger: true }))) return;
    setSaving(true);
    try {
      await apiClient.delete(`/help/guides/${guideId}`);
      toast.success('教程已删除');
      setRevision((value) => value + 1);
      if (location.guide === guideId) open(location.folder);
    } catch (error) { showError(error); } finally { setSaving(false); }
  }

  async function review(path: string, approve: boolean) {
    if (saving) return;
    setSaving(true);
    try {
      await apiClient.post(path, { approve });
      toast.success(approve ? '已发布' : '已退回');
      reload();
    } catch (error) { showError(error); }
    finally { setSaving(false); }
  }

  async function reportStale(item: Guide, number: number) {
    if (!user) return onRequireAuth();
    try {
      await apiClient.post(`/help/guides/${item.id}/versions/${number}/stale`);
      toast.success('已标记，专栏维护者可以看到');
      reload();
    } catch (error) { showError(error); }
  }

  const uploadImage = async (file: File) => {
    const invalid = validateUploadFile(file);
    if (invalid) { toast.error(invalid); return; }
    try {
      setUploads(n => n + 1);
      const data = new FormData();
      data.append('file', await precompressImage(file, 1600));
      const result = await apiClient.post('/posts/upload-image', data, {
        headers: { 'Content-Type': 'multipart/form-data' }, timeout: UPLOAD_TIMEOUT,
      });
      return result.data.url as string;
    } catch (error) { showError(error); return undefined; }
    finally { setUploads(n => n - 1); }
  };

  function canWrite() {
    if (!user) { onRequireAuth(); return false; }
    if (user.status !== 'active' && !(superAdmin && user.status === 'probation')) { toast.error('成为正式会员后即可参与共创'); return false; }
    return true;
  }

  function discuss(sourceLine?: number) {
    if (sourceLine && !canWrite()) return;
    setLine(sourceLine);
    document.getElementById('help-discussion')?.scrollIntoView({ block: 'start' });
    document.querySelector<HTMLTextAreaElement>('#help-discussion textarea')?.focus({ preventScroll: true });
  }

  const isPublic = version && guide?.id === location.guide && guide.published?.number === version.number;
  const folderById = new Map(folders.map(item => [item.id, item]));
  const totals = new Map<string, number>();
  for (const row of guides) {
    const parent = folderById.get(row.folder_id)?.parent_id;
    totals.set(row.folder_id, (totals.get(row.folder_id) ?? 0) + 1);
    if (parent) totals.set(parent, (totals.get(parent) ?? 0) + 1);
  }
  const count = (item: HelpFolder) => totals.get(item.id) ?? 0;

  return (
    <div className="wb-page-anim mx-auto w-full max-w-6xl px-3 py-5 sm:px-6">
      <header className={`${surface} mb-5 flex flex-wrap items-center justify-between gap-4 bg-gradient-to-br from-wb-brand/10 via-transparent to-transparent p-5 sm:p-7`}>
        <div className="flex min-w-0 flex-wrap items-center gap-3">
          {onBack && <button type="button" onClick={onBack} aria-label="返回主页" className={`${button} shrink-0`}><ArrowLeft size={15} />返回</button>}
          <span className="grid size-11 shrink-0 place-items-center rounded-2xl bg-wb-brand/10 text-wb-brand"><CircleHelp size={23} /></span>
          <div><h1 className="text-2xl font-bold tracking-tight text-wb-text-primary">帮助中心</h1><p className="text-xs text-wb-text-secondary">查教程、提问题，一起完善社区指南</p></div>
        </div>
        <div className="flex flex-wrap gap-2">
          <button className={button} disabled={visibleGuide && !needle && !version && !guideError} onClick={() => {
            if (!canWrite()) return;
            if (needle || (!isPublic && (folderId || visibleGuide))) {
              open();
              setFocusQuestion(true);
            } else discuss();
          }}>我要提问</button>
          {superAdmin && <button className={primary} disabled={!catalog} onClick={() => canWrite() && start('guide')}>
            <FileText size={15} />写教程
          </button>}
          <button type="button" className={superAdmin ? button : primary} onClick={() => canWrite() && setShowAdd(true)}><Plus size={16} />参与共创</button>
        </div>
        <label className="flex w-full items-center gap-2 rounded-2xl border border-wb-border-subtle bg-wb-bg-page px-4 py-3 focus-within:border-wb-brand">
          <Search size={15} className="text-wb-text-muted" />
          <input className="min-w-0 flex-1 bg-transparent text-sm outline-none" placeholder="搜索专栏或教程" aria-label="搜索专栏或教程"
            value={query} onChange={(event) => saveHelpView(event.target.value, showAll)} />
          {query && <button className="text-xs text-wb-brand" onClick={() => saveHelpView('', showAll)}>清空</button>}
        </label>
      </header>

      <nav aria-label="教程所在位置" className={`mb-3 flex-wrap items-center gap-2 break-all px-1 text-xs text-wb-text-secondary ${folder || version || needle ? 'flex' : 'hidden'}`}>
        <button type="button" onClick={() => open()} className="hover:text-wb-brand">全部专栏</button>
        {root && <><ChevronRight size={12} /><button type="button" onClick={() => open(root.id)} className="hover:text-wb-brand">{root.title}</button></>}
        {folder && <><ChevronRight size={12} /><button type="button" onClick={() => open(folder.id)} className="hover:text-wb-brand">{folder.title}</button></>}
        {version && <><ChevronRight size={12} /><span className="font-semibold text-wb-text-primary">{version.title}</span></>}
      </nav>

      <div className="grid gap-4 md:grid-cols-[15rem_minmax(0,1fr)]">
        <aside className={`${surface} h-fit max-h-64 overflow-y-auto p-3 md:max-h-none ${visibleGuide && !needle ? 'hidden md:block' : ''}`}>
          <h2 className="px-2 py-1 text-xs font-semibold text-wb-text-muted">{needle ? '匹配的专栏' : '专栏目录'}</h2>
          <button className="flex w-full items-center gap-2 rounded-xl p-2 text-sm font-semibold hover:bg-wb-bg-subtle" onClick={() => open('', '', true)}>
            <BookOpen size={15} />全部教程<span className="ml-auto text-xs">{guides.length}</span>
          </button>
          {(needle ? searchFolders : folders.filter((item) => !item.parent_id)).map((item) => (
            <button type="button" key={item.id} onClick={() => open(item.id)}
              className={`flex w-full min-w-0 items-center gap-2 rounded-xl p-2 text-left text-sm ${(root?.id || folder?.id) === item.id ? 'bg-wb-brand/10 font-semibold text-wb-brand' : 'hover:bg-wb-bg-subtle'}`}>
              <Folder size={15} className="shrink-0" /><span className="truncate">{item.title}</span>
              {item.status === 'published' && <span className="ml-auto text-xs text-wb-text-muted">{count(item)}</span>}
              {item.status === 'pending' && <span className="ml-auto shrink-0 text-2xs text-wb-text-muted">待超级管理员审核</span>}
            </button>
          ))}
          {catalogError && <button type="button" className={button} onClick={reload}>{catalogError}</button>}
          {!catalog && !catalogError && <p className="p-2 text-xs text-wb-text-muted">正在加载目录…</p>}
          <div className="mt-3 hidden rounded-2xl bg-wb-brand/5 md:block p-3 text-xs leading-5 text-wb-text-secondary">
            <strong className="text-wb-brand">共创指南</strong>
            <p className="mt-1">正式会员可提问、解答或投稿。教程由专栏维护者或站务审核，作者和超级管理员可修订正文。</p>
          </div>
        </aside>

        <AnimatePresence mode="wait" initial={false}>
          <motion.section key={needle ? 'search' : location.guide || folderId || 'root'} initial={reducedMotion ? false : { opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }} exit={reducedMotion ? undefined : { opacity: 0 }} transition={motionProfile.menu}
            className={`${surface} min-w-0 p-4 sm:p-6`}>
            {visibleGuide && !needle ? (
              <>
                {guideError && <p role="alert" className="text-sm">{guideError} <button className={button} onClick={reload}>重试</button></p>}
                {!version && !guideError && <p role="status" className="text-sm text-wb-text-muted">正在加载教程…</p>}
                {version && guide && <>
                  <div className="mb-4 flex flex-wrap items-start justify-between gap-3 border-b border-wb-border-subtle pb-4">
                    <div><h2 className="break-words text-xl font-bold">{version.title}</h2>
                      <p className="mt-1 text-xs text-wb-text-secondary">{statuses[version.status]}{currentGuide?.author && ` · @${currentGuide.author}`}
                        {currentGuide && ` · 更新于 ${new Date(currentGuide.updated_at).toLocaleDateString('zh-CN')}`}</p></div>
                    <div className="flex flex-wrap gap-2">
                      {guide.latest && guide.published && guide.latest.number !== guide.published.number &&
                        <button type="button" className={button} onClick={() => setPreviewDraft((value) => !value)}>{previewDraft ? '看已发布版本' : '查看最新稿件'}</button>}
                      {guide.can_edit && <button type="button" className={button} onClick={() => {
                        if (!canWrite()) return;
                        const edit = guide.can_save_draft && guide.latest?.status !== 'published' ? guide.latest ?? version : version;
                        setForm({ kind: 'guide', id: guide.id, folder: guide.folder_id, title: edit.title, body: edit.body,
                          adminBase: guide.can_save_draft ? undefined : edit.number });
                      }}>编辑教程</button>}
                      <button type="button" className={button} onClick={() => void navigator.clipboard.writeText(window.location.href).then(() => toast.success('链接已复制')).catch(showError)}>复制链接</button>
                    </div>
                  </div>
                  {guide.can_review && version.status === 'pending' && <div className="mb-3 flex gap-2">
                    <button className={primary} disabled={saving} onClick={() => void review(`/help/guides/${guide.id}/versions/${version.number}/review`, true)}>批准发布</button>
                    <button className={button} disabled={saving} onClick={() => void review(`/help/guides/${guide.id}/versions/${version.number}/review`, false)}>退回</button>
                  </div>}
                  <div data-image-gallery className="wb-article-prose wb-rich-typography prose max-w-none break-words dark:prose-invert">
                    <ReactMarkdown remarkPlugins={[remarkGfm, remarkBreaks, remarkRichTypography]} components={{
                      p: ({ node, children }) => {
                        const start = node?.position?.start.line;
                        return <p id={start ? 'help-line-' + start : undefined} className={start && line === start ? 'rounded-lg bg-wb-brand/10' : ''}>
                          {children}
                          {isPublic && start && <button type="button" aria-label={`纠错，第 ${start} 行`}
                            className="ml-2 inline-flex rounded-md bg-wb-brand/5 px-1.5 align-middle text-xs text-wb-brand hover:bg-wb-brand/15"
                            onClick={() => discuss(start)}>纠错</button>}
                        </p>;
                      },
                      img: MarkdownImage }}>{version.body}</ReactMarkdown>
                  </div>
                  {guide.published?.number === version.number && <div className="mt-4 flex items-center gap-2">
                    <button type="button" className={button} disabled={guide.reported_stale}
                      onClick={() => void reportStale(guide, version.number)}>{guide.reported_stale ? '已标记内容过时' : '标记内容过时'}</button>
                    {guide.stale_reports > 0 && <span className="text-xs text-wb-text-muted">{guide.stale_reports} 人反馈内容过时</span>}
                  </div>}
                  {isPublic && <HelpDiscussion key={guide.id + version.number + user?.id} guideId={guide.id}
                    number={version.number} line={line} quote={line ? version.body.split('\n')[line - 1]?.slice(0, 240) : undefined} clearLine={() => setLine(undefined)} canWrite={canWrite} />}
                  {guide.history.length > 1 && <details className="mt-5 rounded-xl border border-wb-border-subtle p-3 text-xs">
                    <summary className="cursor-pointer">发布历史</summary>
                    {guide.history.map((item) => <div key={item.number} className="flex items-center justify-between gap-2 py-1.5">
                      <span>第 {item.number} 版 · {new Date(item.created_at).toLocaleDateString('zh-CN')}</span>
                      {item.number !== guide.published?.number && <button type="button" className={button} disabled={saving}
                        onClick={() => void review(`/help/guides/${guide.id}/versions/${item.number}/review`, true)}>恢复此版</button>}
                    </div>)}
                  </details>}
                </>}
              </>
            ) : (
              <>
                <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                  <h2 className="break-words text-lg font-bold">{needle ? '搜索结果' : folder?.title || (showAll ? '全部教程' : '最近更新')}</h2>
                  {folder && !needle && !superAdmin && <button className={primary} onClick={() => canWrite() && start('guide')}><Plus size={14} />写教程</button>}
                </div>
                {folder?.can_review && !needle && <div className="mb-3 flex gap-2">
                  <button className={primary} disabled={saving} onClick={() => void review(`/help/folders/${folder.id}/review`, true)}>批准专栏</button>
                  <button className={button} disabled={saving} onClick={() => void review(`/help/folders/${folder.id}/review`, false)}>退回</button>
                </div>}
                <div className="flex flex-wrap gap-2">
                  {(needle ? searchFolders : folder ? folderRows : []).map(item =>
                    <button key={item.id} onClick={() => open(item.id)} className={button}>
                      <Folder size={14} />{item.title} · {count(item)}
                    </button>)}
                </div>
                <div className="divide-y divide-wb-border-subtle">
                  {(limitRecent ? guideRows.slice(0, 8) : guideRows).map(item => <div key={item.id} className="flex items-center gap-2 py-1">
                    <button onClick={() => open(item.folder_id, item.id)}
                      className="group flex min-w-0 flex-1 items-center gap-3 rounded-xl px-2 py-3 text-left hover:bg-wb-bg-subtle">
                      <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-wb-brand/10 text-wb-brand"><FileText size={18} /></span>
                      <span className="min-w-0 flex-1">
                        <strong className="block break-words text-sm group-hover:text-wb-brand">{item.title}</strong>
                        <span className="mt-1 block truncate text-xs text-wb-text-muted">
                          {folderById.get(item.folder_id)?.title} · @{item.author || '已注销'} · {new Date(item.updated_at).toLocaleDateString('zh-CN')}
                        </span>
                      </span>
                      {item.pending ? <span className="shrink-0 text-xs text-wb-warn">待审核</span>
                        : !item.published && <span className="shrink-0 text-xs text-wb-text-muted">未发布</span>}
                      <ChevronRight size={15} className="shrink-0 text-wb-text-muted" />
                    </button>
                    {item.can_manage && (item.published || item.pending) && <button disabled={saving} onClick={() => void removeGuide(item.id, item.title)} className="text-xs text-wb-text-muted hover:text-wb-danger">删除</button>}
                  </div>)}
                </div>
                {limitRecent && <button className={button + ' mt-2 w-full'} onClick={() => saveHelpView(query, true)}>查看全部 {guideRows.length} 篇教程</button>}
                {catalog && !guideRows.length && <div className="flex items-center gap-2 py-5 text-sm text-wb-text-muted">
                  <BookOpen size={17} />{needle ? '没有匹配的教程' : '还没有教程，欢迎分享你的使用经验。'}</div>}
                {!needle && !folder && <HelpDiscussion key={user?.id} canWrite={canWrite}
                  focusQuestion={focusQuestion} onFocused={() => setFocusQuestion(false)} />}
              </>
            )}
          </motion.section>
        </AnimatePresence>
      </div>

      <Modal open={showAdd} onClose={() => setShowAdd(false)} labelledBy="help-add">
        <div className="space-y-3 p-5"><h2 id="help-add" className="font-bold">添加到帮助中心</h2>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={button} onClick={() => start('folder')}>新建专栏</button>
            {folder?.can_manage && !folder.parent_id && <button type="button" className={button} onClick={() => start('category')}>新建子分类</button>}
            {folders.length > 0 && <button type="button" className={primary} onClick={() => start('guide')}>写教程</button>}
          </div>
          <p className="text-xs text-wb-text-muted">新专栏需超级管理员审核。普通投稿审核通过后公开，草稿仅作者可见。</p>
        </div>
      </Modal>
      <Modal open={Boolean(form)} onClose={() => { if (!saving && !uploads) setForm(null); }} labelledBy="help-form" widthClass="max-w-3xl">
        {form && <div className="max-h-[80dvh] space-y-3 overflow-y-auto p-5">
          <h2 id="help-form" className="font-bold">{form.kind === 'guide' ? (form.id ? '编辑教程' : '新增教程') : form.kind === 'category' ? '新建子分类' : '新建专栏'}</h2>
          {form.writeNext && <p className="text-sm text-wb-text-secondary">帮助中心还没有专栏。先给专栏取名，创建后会自动进入教程编辑器。</p>}
          {form.adminBase && <p className="text-sm text-wb-text-secondary">正在修订第 {form.adminBase} 版。提交后保留原作者署名和私人草稿。</p>}
          {form.kind === 'guide' && !form.id && <CustomDropdown ariaLabel="投稿专栏" value={form.folder ?? ''} disabled={!folders.length}
            onChange={folder => setForm({ ...form, folder })} options={folders.map(f => {
              const parent = f.parent_id && folders.find(item => item.id === f.parent_id);
              return { value: f.id, label: (parent ? parent.title + ' / ' : '') + f.title };
            })} />}
          <input aria-label="标题" placeholder="输入标题" className="w-full rounded-xl border border-wb-border-subtle bg-wb-bg-page px-3 py-2 text-sm"
            value={form.title} maxLength={form.kind === 'guide' ? 100 : 80} onChange={(event) => setForm({ ...form, title: event.target.value })} />
          {form.kind === 'guide' && <Suspense fallback={<p role="status">正在加载编辑器…</p>}>
            <RichTextEditor value={form.body} onChange={(value) => setForm((prev) => prev ? { ...prev, body: value } : prev)} uploadImage={uploadImage} />
          </Suspense>}
          <div className="flex flex-wrap justify-end gap-2">
            <button className={button} type="button" disabled={saving || uploads > 0} onClick={() => setForm(null)}>关闭</button>
            {form.kind === 'guide' && !form.adminBase && <button className={button} type="button" disabled={saving || uploads > 0 || !form.title.trim()} onClick={() => void save(false)}>保存草稿</button>}
            <button className={primary} type="button" disabled={saving || uploads > 0 || !form.title.trim() || (form.kind === 'guide' && !form.body.trim())} onClick={() => void save(true)}>
              {uploads ? '正在上传图片…' : saving ? '提交中…' : form.writeNext ? '创建专栏并写教程'
                : superAdmin && form.kind === 'guide' && folders.find(f => f.id === form.folder)?.status === 'published' ? '发布教程' : '提交'}</button>
          </div>
        </div>}
      </Modal>
    </div>
  );
}
