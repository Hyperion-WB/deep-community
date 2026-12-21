import { BookCoverField } from '../components/BookCoverField';
import { useMotionProfile } from '../utils/motion';
import { useDisclosureMotion, usePanelChange } from '../hooks/useInteractionMotion';
import React, { lazy, Suspense, useDeferredValue, useState, useEffect, useRef, useMemo } from 'react';
import ReactMarkdown from 'react-markdown';
import { MarkdownImage } from '../components/MarkdownImage';
import remarkGfm from 'remark-gfm';
import { mdTableComponents } from '../utils/mdComponents';
import remarkBreaks from 'remark-breaks';
import { remarkRichTypography } from '../utils/richMarkdown';
import { Image as ImageIcon, Images, ChevronLeft, ChevronRight, ChevronDown, X, Send, BarChart2, Plus, Trash2, Tag, MessageSquare, ShieldCheck, Bold, Italic, Heading2, Quote, Code, List, CheckSquare, Link as LinkIcon, Table as TableIcon, Eye, Edit3, Columns2, RotateCcw, Sparkles, Newspaper, FolderOpen, Save, Clock, FileText } from 'lucide-react';
import { apiClient, authSnapshot, sameAuthSession, UPLOAD_TIMEOUT } from '../api/client';
import { createDraftBackup, draftQueueFor } from '../utils/editorBackup';
import type { PostDeclaration, UserProfile } from '../types';
import { chapterTitle, type BookDraft, type BookSummary } from '../types/books';
import { CustomDropdown, type DropdownOption } from '../components/CustomDropdown';
import { CodeBlock } from '../components/CodeBlock';
import { useToast } from '../components/Toast';
import { useConfirm } from '../components/ConfirmModal';
import { DraftManagerModal, type DraftItem } from '../components/DraftManagerModal';
import { NovelBatchModal } from '../components/NovelBatchModal';
import { EmojiToolbarButton } from '../components/EmojiToolbarButton';
import { extractTitleFromContent, getTodayDateString } from '../utils/format';
import { stripRichTypography } from '../utils/richMarkdown';
import { precompressImage, validateUploadFile } from '../utils/imageCompress';
interface Props {
  user: UserProfile | null;
  onSuccess: (postId: string, bookId?: string) => void;
  onRequireAuth: () => void;
  initialMode?: 'post' | 'daily';
  initialDraftId?: string | null;
  initialBook?: string | null;
  onClearInitialDraftId?: () => void;
}

const RichTextEditor = lazy(() => import('../components/RichTextEditor'));

const editorViews = [
  { id: 'edit', label: '编辑', Icon: Edit3 },
  { id: 'preview', label: '预览', Icon: Eye },
  { id: 'split', label: '分栏', Icon: Columns2 },
] as const;
const editorOrder = editorViews.map(view => view.id);

const articleTemplates = [
  { label: '技术分享', description: '背景、实现和总结', markdown: '## 背景\n\n介绍问题与目标。\n\n## 实现思路\n\n记录关键步骤与示例。\n\n## 总结\n\n补充收获与相关资源。' },
  { label: '问题求助', description: '现象、复现和已尝试的方法', markdown: '## 问题描述\n\n描述现象和预期结果。\n\n## 复现步骤\n\n1. 说明运行环境。\n2. 列出复现步骤。\n\n## 已尝试的方法\n\n- 补充排查过程。' },
  { label: '项目复盘', description: '目标、取舍、结果和改进', markdown: '## 项目目标\n\n说明背景与预期成果。\n\n## 关键决策\n\n记录方案、取舍与遇到的问题。\n\n## 结果与改进\n\n补充验证结果和下一步行动。' },
  { label: '开源项目介绍', description: '用途、快速上手与贡献方式', markdown: '## 项目简介\n\n说明项目适用的场景。\n\n## 快速上手\n\n补充安装步骤和一个最小示例。\n\n## 参与贡献\n\n分享仓库地址、文档和待办事项。' },
  { label: '工具实测', description: '使用场景、对比和结论', markdown: '## 使用场景\n\n说明要解决的需求和测试环境。\n\n## 实测过程\n\n记录测试步骤、结果和限制。\n\n## 使用建议\n\n补充适用人群及选择依据。' },
  { label: '经验手记', description: '经历、发现与可复用做法', markdown: '## 事情的起因\n\n记录这次经历和当时的困惑。\n\n## 实践与发现\n\n分享尝试过的方法与获得的反馈。\n\n## 可以复用的做法\n\n整理下次可以直接采用的经验。' },
];

const dailyTemplate = { label: '社区日报', description: '要闻、开源动态和阅读推荐', markdown: '## 今日要闻\n\n- **要闻标题**：简要说明与来源。\n\n## 开源动态\n\n- **项目名称**：更新亮点与项目链接。\n\n## 推荐阅读\n\n- 补充文章及推荐理由。' };

function readDeclaration(value: unknown): PostDeclaration {
  return value === 'original' || value === 'repost' || value === 'ai_assisted' ? value : '';
}

function readDraftMarkdown(content: string, format?: string) {
  return format === 'plain' ? content.replace(/[!"#$%&'()*+,\-./:;<=>?@[\]\\^_`{|}~]/g, '\\$&') : content;
}

const editorTabs = 'inline-flex flex-wrap gap-0.5 rounded-xl border border-wb-border-subtle bg-wb-bg-subtle p-0.5';
const editorTab = 'wb-control wb-control-sm inline-flex min-h-8 items-center gap-1.5 whitespace-nowrap rounded-lg px-2.5 text-xs font-medium text-wb-text-secondary transition-colors hover:text-wb-text-primary aria-pressed:bg-wb-bg-elevated aria-pressed:text-wb-text-primary aria-pressed:shadow-sm';
const bookField = 'w-full rounded-lg border border-wb-border-subtle bg-wb-bg-elevated px-3 py-2 text-sm text-wb-text-primary';

function blankBook(bookId?: string | null): BookDraft {
  return {
    kind: bookId && bookId !== 'new' ? 'chapter' : 'short',
    book_id: bookId && bookId !== 'new' ? bookId : undefined,
    title: '', description: '', source_type: '', source_note: '', source_ack: false,
    request_id: globalThis.crypto?.randomUUID?.(),
  };
}

const previewComponents = {
  img: MarkdownImage,
  ...mdTableComponents,
  pre({ children, ...props }: React.ComponentProps<'pre'>) {
    if (React.isValidElement<{ className?: string; children?: React.ReactNode }>(children)) {
      const language = children.props.className?.match(/language-([^\s]+)/)?.[1];
      return <CodeBlock language={language || 'text'} value={String(children.props.children).replace(/\n$/, '')} />;
    }
    return <pre {...props}>{children}</pre>;
  },
};

const MarkdownPreview = React.memo(function MarkdownPreview({ title, markdown }: { title: string; markdown: string }) {
  return (
    <div className="wb-author-pane-body overflow-auto px-4 py-5 md:px-6" tabIndex={0} aria-label="Markdown 预览内容">
      {title.trim() && <h2 className="mb-5 border-b border-wb-border-subtle pb-3 text-xl font-bold text-wb-text-primary">{title}</h2>}
      {markdown.trim() ? (
        <div className="wb-article-prose wb-rich-typography prose max-w-none">
          <ReactMarkdown remarkPlugins={[remarkGfm, remarkBreaks, remarkRichTypography]} components={previewComponents}>{markdown}</ReactMarkdown>
        </div>
      ) : <p className="py-12 text-center text-sm text-wb-text-muted">写下正文后，排版会显示在这里。</p>}
    </div>
  );
});

export const Editor: React.FC<Props> = ({
  user,
  onSuccess,
  onRequireAuth,
  initialMode = 'post',
  initialDraftId,
  initialBook,
  onClearInitialDraftId,
}) => {
  const toast = useToast();
  const confirm = useConfirm();
  const isSuperAdmin = user?.role === 'super_admin' || user?.role === 'admin';
  const effectiveMode = initialMode === 'daily' && isSuperAdmin ? 'daily' : 'post';
  const draftKey = (name: string) => `draft_${initialBook ? `book_${initialBook}_` : effectiveMode === 'daily' ? 'daily_' : ''}${name}_${user?.id || 'anon'}`;
  const draftListKey = `geek_community_drafts_v2:${user?.id || 'anon'}`;
  const [localBackupFailed, setLocalBackupFailed] = useState(false);
  const [localBackupTime, setLocalBackupTime] = useState<string | null>(null);
  const editorMountedRef = useRef(true);
  const backupRef = useRef<ReturnType<typeof createDraftBackup> | null>(null);
  if (!backupRef.current) backupRef.current = createDraftBackup({
    setItem: (key, value) => localStorage.setItem(key, value),
    removeItem: key => localStorage.removeItem(key),
  }, ok => {
    // 草稿箱更新器也可能触发写入。状态更新延至提交之后，避免在 React render 阶段重入。
    queueMicrotask(() => {
      if (!editorMountedRef.current) return;
      setLocalBackupFailed(!ok);
      if (ok) setLocalBackupTime(new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }));
    });
  });
  const backup = backupRef.current;
  const writeLocal = (key: string, value: string | null, immediate = false) => {
    backup.schedule({ [key]: value });
    return immediate ? backup.flush() : true;
  };
  const readLocal = (key: string) => {
    try { return localStorage.getItem(key); } catch { return null; }
  };
  useEffect(() => {
    editorMountedRef.current = true;
    const flush = () => { backup.flush(); };
    const hidden = () => { if (document.hidden) flush(); };
    window.addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', hidden);
    return () => {
      editorMountedRef.current = false;
      flush();
      window.removeEventListener('pagehide', flush);
      document.removeEventListener('visibilitychange', hidden);
    };
  }, [backup]);
  const [title, setTitle] = useState('');
  const [contentMd, setContentMd] = useState('');
  const charCount = useMemo(() => stripRichTypography(contentMd).length, [contentMd]);
  const previewMarkdown = useDeferredValue(contentMd);
  const previewTitle = useDeferredValue(title);
  const insertMenuRef = useRef<HTMLDetailsElement>(null);
  const [categoryId, setCategoryId] = useState<number>(effectiveMode === 'daily' ? 2 : 1);
  const [serverCategories, setServerCategories] = useState<{ id: number; slug: string; name: string; description?: string; icon?: string }[]>([]);
  const shareCategoryId = serverCategories.find(category => category.slug === 'share')?.id;
  const isShareCategory = shareCategoryId != null && Number(shareCategoryId) === Number(categoryId);
  const [linkedBookId, setLinkedBookId] = useState<string | null>(() => initialDraftId ? null : readLocal(draftKey('linked_book')));
  const isNewBookEntry = isShareCategory && !linkedBookId;
  const restoreLinkedBook = (id?: string | null) => {
    setLinkedBookId(id || null);
    writeLocal(draftKey('linked_book'), id || null);
  };
  const [postType, setPostType] = useState<'post' | 'news'>(effectiveMode === 'daily' ? 'news' : 'post');
  const [declaration, setDeclaration] = useState<PostDeclaration>('');
  const updateDeclaration = (value: unknown) => {
    const next = readDeclaration(value);
    setDeclaration(next);
    writeLocal(draftKey('declaration'), next || null);
  };
  const [commentPolicy, setCommentPolicy] = useState('open');
  // 定时发布：后端现已支持 status=scheduled + scheduled_at，前端补齐入口
  const [scheduleEnabled, setScheduleEnabled] = useState(false);
  const [scheduledAt, setScheduledAt] = useState('');

  // 云端有投票配置时优先使用；旧草稿仍可读取用户隔离的本地快照。
  const editorSettingsKey = (draftId?: string | null) =>
    `geek_editor_settings_${user?.id || 'guest'}_${draftId || 'current'}`;
  const applyEditorSettings = (v: any) => {
    if (!v || typeof v !== 'object') return;
    if (typeof v.commentPolicy === 'string') setCommentPolicy(v.commentPolicy);
    if (typeof v.scheduleEnabled === 'boolean') setScheduleEnabled(v.scheduleEnabled);
    if (typeof v.scheduledAt === 'string') setScheduledAt(v.scheduledAt);
    if (typeof v.enablePoll === 'boolean') setEnablePoll(v.enablePoll);
    if (typeof v.pollTitle === 'string') setPollTitle(v.pollTitle);
    if (Array.isArray(v.pollOptions)) setPollOptions(v.pollOptions);
    if (typeof v.pollIsMultiple === 'boolean') setPollIsMultiple(v.pollIsMultiple);
    if (typeof v.pollMaxChoices === 'number') setPollMaxChoices(v.pollMaxChoices);
    if (typeof v.pollDays === 'number') setPollDays(v.pollDays);
  };
  const [tags, setTags] = useState<string[]>([]);
  const [tagInput, setTagInput] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const submittingRef = useRef(false);
  useEffect(() => {
    submittingRef.current = submitting;
  }, [submitting]);
  const [viewMode, setViewMode] = useState<typeof editorViews[number]['id']>('split');
  const paneMotion = usePanelChange<HTMLDivElement>(viewMode, editorOrder);
  // 好文分享：原创 / 转载 + 来源 + 承诺书
  const [book, setBook] = useState<BookDraft>(() => {
    if (!initialDraftId) {
      try {
        const saved = localStorage.getItem(draftKey('book'));
        if (saved) return JSON.parse(saved) as BookDraft;
      } catch {}
    }
    return blankBook(initialBook);
  });
  const { source_type: sourceType, source_note: sourceNote, source_ack: sourceAck } = book;
  const setSourceType = (value: BookDraft['source_type']) => setBook(previous => ({ ...previous, source_type: value, source_ack: false }));
  const setSourceNote = (value: string) => setBook(previous => ({ ...previous, source_note: value }));
  const setSourceAck = (value: boolean) => setBook(previous => ({ ...previous, source_ack: value }));
  const [myBooks, setMyBooks] = useState<BookSummary[]>([]);
  const [bookListStatus, setBookListStatus] = useState<'loading' | 'loaded' | 'error'>('loading');
  const chosenBook = myBooks.find(item => item.id === book.book_id);
  const [coverUploading, setCoverUploading] = useState(false);
  const [bookListAttempt, retryBookList] = useState(0);
  useEffect(() => {
    if (!isNewBookEntry || book.kind !== 'chapter' || !user?.id) return;
    const controller = new AbortController();
    setBookListStatus('loading');
    apiClient.get<BookSummary[]>('/books/mine', { signal: controller.signal }).then(response => {
      setMyBooks(response.data);
      setBookListStatus('loaded');
    }).catch(() => {
      if (!controller.signal.aborted) setBookListStatus('error');
    });
    return () => controller.abort();
  }, [isNewBookEntry, book.kind, user?.id, bookListAttempt]);

  useEffect(() => {
    if (isNewBookEntry) writeLocal(draftKey('book'), JSON.stringify(book));
  }, [book, isNewBookEntry]);
  const [editorMode, setEditorMode] = useState<'markdown' | 'rich'>(
    () => readLocal('wb_editor_format') === 'rich' ? 'rich' : 'markdown'
  );
  const switchEditorMode = (mode: typeof editorMode) => {
    setEditorMode(mode);
    writeLocal('wb_editor_format', mode, true);
  };
  const [lastSavedTime, setLastSavedTime] = useState<string | null>(null);

  // 服务端分类动态加载
  useEffect(() => {
    apiClient.get('/posts/categories').then((res) => {
      if (Array.isArray(res.data) && res.data.length > 0) {
        setServerCategories(res.data);
      }
    }).catch(() => {});
  }, []);

  useEffect(() => {
    if (initialBook && shareCategoryId && !initialDraftId) setCategoryId(shareCategoryId);
  }, [initialBook, shareCategoryId, initialDraftId]);

  // 多草稿箱管理
  const [isDraftModalOpen, setIsDraftModalOpen] = useState(false);
  const [batchOpen, setBatchOpen] = useState(false);
  const batchTarget = book.kind === 'short' ? { kind: 'short' as const }
    : book.kind === 'chapter' && chosenBook && !chosenBook.completed
      ? { kind: 'chapter' as const, bookId: chosenBook.id, bookTitle: chosenBook.title } : null;

  // 持久化 currentDraftId：从 localStorage 恢复，避免页面切换后丢失导致重复创建草稿
  const [currentDraftId, setCurrentDraftIdRaw] = useState<string | null>(() => {
    if (initialDraftId) return initialDraftId;
    try {
      return localStorage.getItem(draftKey('cloud_id')) || null;
    } catch {
      return null;
    }
  });
  const currentDraftIdRef = useRef<string | null>(currentDraftId);
  // 自动保存代次：每次内容变更 +1，发布成功后也 +1；响应回来时若代次已变则丢弃
  const autosaveGenerationRef = useRef(0);
  const serial = draftQueueFor(draftKey('cloud_queue'));
  const draftSessionRef = useRef(readLocal(draftKey('session')) || globalThis.crypto?.randomUUID?.() || Math.random().toString(36));
  const persistDraftSession = () => {
    // 明确的新建/换稿会生成新代次，普通页面返回保持代次不变。
    draftSessionRef.current = globalThis.crypto?.randomUUID?.() || Math.random().toString(36);
    writeLocal(draftKey('session'), draftSessionRef.current, true);
  };
  useEffect(() => {
    if (!readLocal(draftKey('session'))) writeLocal(draftKey('session'), draftSessionRef.current, true);
  }, []);
  const pendingCloudRef = useRef<(() => Promise<boolean>) | null>(null);
  const cloudTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const explicitCloudRef = useRef(false);
  const cloudStatusRef = useRef<'saved' | 'syncing' | 'idle' | 'error'>('idle');
  const [cloudRetry, setCloudRetry] = useState(0);
  const cancelCloudPending = () => {
    autosaveGenerationRef.current++;
    if (cloudTimerRef.current !== undefined) clearTimeout(cloudTimerRef.current);
    cloudTimerRef.current = undefined;
    pendingCloudRef.current = null;
  };
  const flushCloudPending = async () => {
    if (cloudTimerRef.current !== undefined) clearTimeout(cloudTimerRef.current);
    cloudTimerRef.current = undefined;
    const pending = pendingCloudRef.current;
    pendingCloudRef.current = null;
    if (pending) await pending();
    await serial.drain();
    return cloudStatusRef.current === 'saved' || cloudStatusRef.current === 'idle';
  };


  // 跨标签页草稿同步：另一个标签保存/删除草稿时，本页列表跟随更新，避免后写覆盖先写
  useEffect(() => {
    const onStorageSync = (e: StorageEvent) => {
      if (e.key !== draftListKey || !e.newValue) return;
      try {
        const list = JSON.parse(e.newValue);
        if (Array.isArray(list)) {
          setMultiDrafts(list);
          toast.info('已同步其他标签页的草稿变更');
        }
      } catch {}
    };
    window.addEventListener('storage', onStorageSync);
    return () => window.removeEventListener('storage', onStorageSync);
  }, []);
  const inlineUploadingRef = useRef(0);
  const [inlineUploading, setInlineUploading] = useState(0);
  const documentRevision = useRef(0);

  // 统一的 setCurrentDraftId 包装器：同步更新 ref + localStorage
  const setCurrentDraftId = (id: string | null) => {
    currentDraftIdRef.current = id;
    setCurrentDraftIdRaw(id);
    writeLocal(draftKey('cloud_id'), id, true);
  };

  const [multiDrafts, setMultiDrafts] = useState<DraftItem[]>(() => {
    try {
      const stored = readLocal(draftListKey);
      if (stored) return JSON.parse(stored);
      // 旧缓存未标记账号。只可恢复被本账号专属 cloud_id 明确引用的草稿。
      const provenId = readLocal(draftKey('cloud_id'));
      const legacy = JSON.parse(readLocal('geek_community_drafts_v1') || '[]');
      return provenId && Array.isArray(legacy) ? legacy.filter((item: DraftItem) => item.id === provenId) : [];
    } catch {
      return [];
    }
  });

  // 仅写入 localStorage，不再额外 setState（避免在 setMultiDrafts 回调中双重 setState 反模式）
  const persistDraftsToStorage = (items: DraftItem[]) => {
    writeLocal(draftListKey, JSON.stringify(items), true);
  };

  // 直接设置 multiDrafts 并持久化（用于非 setMultiDrafts 回调的场景）
  const saveMultiDrafts = (items: DraftItem[]) => {
    setMultiDrafts(items);
    persistDraftsToStorage(items);
  };

  // 自动从服务端同步草稿（以服务端云端草稿为唯一真值，合并未同步的本地离线草稿）
  const fetchCloudDrafts = async () => {
    if (!user) return;
    const scope = authSnapshot();
    try {
      const res = await apiClient.get('/posts/drafts');
      if (editorMountedRef.current && sameAuthSession(scope) && Array.isArray(res.data)) {
        const cloudItems: DraftItem[] = res.data.map((item: any) => ({
          id: item.id,
          title: item.title,
          contentMd: readDraftMarkdown(item.content_md || '', item.content_type),
          categoryId: item.category_id || 1,
          postType: item.post_type || 'post',
          declaration: readDeclaration(item.declaration),
          tags: item.tags || [],
          imageUrls: item.image_urls || [],
          book: item.book,
          poll: item.poll_draft,
          linkedBookId: item.book_id,
          updatedAt: item.updated_at
            ? new Date(item.updated_at).toLocaleDateString() + ' ' + new Date(item.updated_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
            : '刚刚',
          charCount: item.char_count ?? stripRichTypography(item.content_md || '').length,
          source: 'cloud',
        }));

        setMultiDrafts((prev) => {
          // 仅保留未在服务端建立 UUID 的本地离线草稿
          const localOnly = prev.filter(
            (p) => !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(p.id)
          );
          const merged = [...cloudItems, ...localOnly];
          persistDraftsToStorage(merged);
          return merged;
        });
      }
    } catch {}
  };

  useEffect(() => {
    fetchCloudDrafts();
  }, [user?.id]);

  // 在原草稿基础上保存修改（安全同步对应草稿，绝不覆盖其他草稿）
  const handleUpdateCurrentDraft = async () => {

    if (!title.trim() && !contentMd.trim() && !hasPollText) {
      toast.warning('请先输入标题或正文再保存');
      return;
    }
    if (explicitCloudRef.current || submittingRef.current) return;
    if (!currentDraftIdRef.current) {
      await flushCloudPending();
      if (!currentDraftIdRef.current) { void handleSaveCurrentAsNewDraft(); return; }
    }
    explicitCloudRef.current = true;
    cancelCloudPending();
    const revision = documentRevision.current;
    const generation = autosaveGenerationRef.current;
    const scope = authSnapshot();
    const nowStr = new Date().toLocaleDateString() + ' ' + new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    try {
      await serial.run(async () => {
      if (revision !== documentRevision.current || !sameAuthSession(scope)) return;
      const activeDraftId = currentDraftIdRef.current;
      const isUuid = activeDraftId && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(activeDraftId);
      const res = await apiClient.post('/posts/draft/save', {
        poll_draft: pollDraft,
        draft_id: isUuid ? activeDraftId : undefined,
        title: title.trim() || '未命名草稿',
        content_md: contentMd.trim(),
        content_type: 'markdown',
        category_id: categoryId,
        post_type: postType,
        declaration,
        tags,
        // 相册一并存进草稿，避免「上传图 → 存草稿 → 发布」丢图
        image_urls: albumImagesRef.current,
        book: isNewBookEntry ? book : null,
      });

      if (!editorMountedRef.current || revision !== documentRevision.current || !sameAuthSession(scope)) return;
      const actualId = res.data?.draft_id || activeDraftId;
      if (!actualId) throw new Error('未取得云端草稿编号');
      setCurrentDraftId(actualId);

      const updatedItem: DraftItem = {
        poll: pollDraft,
        id: actualId,
        title: title.trim() || '未命名草稿',
        contentMd: contentMd.trim(),
        categoryId,
        postType,
        declaration,
        tags,
        imageUrls: albumImagesRef.current,
        book: isNewBookEntry ? book : null,
        linkedBookId,
        updatedAt: nowStr,
        charCount,
        source: 'cloud',
      };

      setMultiDrafts((prev) => {
        const idx = prev.findIndex((d) => d.id === activeDraftId || d.id === actualId);
        let updated: DraftItem[];
        if (idx !== -1) {
          updated = [...prev];
          updated[idx] = updatedItem;
        } else {
          updated = [updatedItem, ...prev];
        }
        persistDraftsToStorage(updated);
        return updated;
      });

      setLastSavedTime(new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }));
      toast.success('已在原草稿基础上保存更新！');
      setIsDraftModalOpen(false);
      if (generation === autosaveGenerationRef.current) setCloudSyncStatus('saved');
      });
    } catch {
      if (!sameAuthSession(scope)) return;
      if (generation === autosaveGenerationRef.current) setCloudSyncStatus('error');
      toast.error('保存草稿失败，请稍后重试');
    } finally {
      explicitCloudRef.current = false;
    }
  };

  // 另存为全新独立草稿（后端生成新 UUID，彻底杜绝串改与复制冲突）
  const handleSaveCurrentAsNewDraft = async () => {
    if (!title.trim() && !contentMd.trim() && !hasPollText) {
      toast.warning('请先输入标题或正文再保存');
      return;
    }
    if (explicitCloudRef.current || submittingRef.current) return;
    explicitCloudRef.current = true;
    cancelCloudPending();
    const revision = documentRevision.current;
    const generation = autosaveGenerationRef.current;
    const scope = authSnapshot();
    const nowStr = new Date().toLocaleDateString() + ' ' + new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

    try {
      await serial.run(async () => {
      if (revision !== documentRevision.current || !sameAuthSession(scope)) return;
      // 传递 draft_id=undefined，指示后端创建独立新草稿
      const res = await apiClient.post('/posts/draft/save', {
        poll_draft: pollDraft,
        title: title.trim() || '未命名草稿',
        content_md: contentMd.trim(),
        content_type: 'markdown',
        category_id: categoryId,
        post_type: postType,
        declaration,
        tags,
        // 相册一并存进草稿，避免「上传图 → 存草稿 → 发布」丢图
        image_urls: albumImagesRef.current,
        book: isShareCategory ? { ...book, request_id: undefined } : null,
      });

      if (!editorMountedRef.current || revision !== documentRevision.current || !sameAuthSession(scope)) return;
      const serverDraftId = res.data?.draft_id;
      if (typeof serverDraftId !== 'string' || !serverDraftId) throw new Error('未取得云端草稿编号');
      setCurrentDraftId(serverDraftId);
      restoreLinkedBook();

      const newDraft: DraftItem = {
        poll: pollDraft,
        id: serverDraftId,
        title: title.trim() || '未命名草稿',
        contentMd: contentMd.trim(),
        categoryId,
        postType,
        declaration,
        tags,
        imageUrls: albumImagesRef.current,
        book: isShareCategory ? { ...book, request_id: undefined } : null,
        updatedAt: nowStr,
        charCount,
        source: 'cloud',
      };

      setMultiDrafts((prev) => {
        const updated = [newDraft, ...prev.filter((d) => d.id !== serverDraftId)];
        persistDraftsToStorage(updated);
        return updated;
      });

      setLastSavedTime(new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }));
      toast.success('已成功保存为新草稿！');
      setIsDraftModalOpen(false);
      if (generation === autosaveGenerationRef.current) setCloudSyncStatus('saved');
      });
    } catch {
      if (!editorMountedRef.current || revision !== documentRevision.current || !sameAuthSession(scope)) return;
      setCloudSyncStatus('error');
      const localId = Date.now().toString();
      const fallbackDraft: DraftItem = {
        poll: pollDraft,
        id: localId,
        title: title.trim() || '未命名草稿',
        contentMd: contentMd.trim(),
        categoryId,
        postType,
        declaration,
        tags,
        imageUrls: albumImagesRef.current,
        book: isShareCategory ? { ...book, request_id: globalThis.crypto?.randomUUID?.() } : null,
        updatedAt: nowStr,
        charCount,
        source: 'local',
      };
      setCurrentDraftId(localId);
      restoreLinkedBook();
      setMultiDrafts((prev) => {
        const updated = [fallbackDraft, ...prev];
        persistDraftsToStorage(updated);
        return updated;
      });
      toast.warning('云端同步失败，已尝试暂存至本地草稿箱');
      setIsDraftModalOpen(false);
    } finally {
      explicitCloudRef.current = false;
    }
  };

  const handleLoadDraft = async (draft: DraftItem) => {
    if (explicitCloudRef.current || submittingRef.current) return;
    const localOK = backup.flush();
    const cloudOK = await flushCloudPending();
    if ((!cloudOK && user) || (!localOK && !user)) {
      toast.warning('当前草稿尚未保存成功，请重试后再切换');
      return;
    }
    cancelCloudPending();
    documentRevision.current += 1;
    persistDraftSession();
    setCurrentDraftId(draft.id);
    restorePoll();
    setAlbumImages(draft.imageUrls || []);
    setBook(draft.book || blankBook());
    restoreLinkedBook(draft.linkedBookId);
    setTitle(draft.title);
    setContentMd(draft.contentMd);
    setCategoryId(draft.categoryId);
    setPostType(draft.postType);
    updateDeclaration(draft.declaration);
    setTags(draft.tags || []);
    setUserEditedTitle(true);
    try {
      const raw = localStorage.getItem(editorSettingsKey(draft.id));
      if (raw) applyEditorSettings(JSON.parse(raw));
    } catch {}
    if (draft.poll) restorePoll(draft.poll);
    backup.schedule({ [draftKey('title')]: draft.title, [draftKey('content')]: draft.contentMd,
      [draftKey('category')]: String(draft.categoryId) });
    backup.flush();
    setLastSavedTime(new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }));
    setIsDraftModalOpen(false);
    toast.success(`已载入草稿：《${draft.title || '未命名草稿'}》`);
  };

  const handleStartNewBlank = async () => {
    if (explicitCloudRef.current || submittingRef.current) return;
    const localOK = backup.flush();
    const cloudOK = await flushCloudPending();
    if ((!cloudOK && user) || (!localOK && !user)) {
      toast.warning('当前草稿尚未保存成功，请重试后再新建');
      return;
    }
    cancelCloudPending();
    restorePoll();
    documentRevision.current += 1;
    persistDraftSession();
    setCurrentDraftId(null);
    setTitle('');
    setContentMd('');
    setBook(blankBook(initialBook));
    setAlbumImages([]);
    restorePoll();
    setScheduleEnabled(false);
    setScheduledAt('');
    restoreLinkedBook();
    writeLocal(draftKey('book'), null, true);
    updateDeclaration('');
    setTags([]);
    setUserEditedTitle(false);
    writeLocal(draftKey('title'), null, true);
    writeLocal(draftKey('content'), null, true);
    writeLocal(draftKey('category'), null, true);
    setLastSavedTime(null);
    setLocalBackupTime(null);
    setCloudSyncStatus('idle');
    toast.info('已开启新空白文章创作');
  };

  useEffect(() => {
    if (initialDraftId) {
      const controller = new AbortController();
      const revision = documentRevision.current;
      const scope = authSnapshot();
      const loadInitialDraft = async () => {
        try {
          const res = await apiClient.get(`/posts/${initialDraftId}`, { signal: controller.signal });
          if (res.data && !controller.signal.aborted && revision === documentRevision.current && sameAuthSession(scope)) {
            cancelCloudPending();
            const d = res.data;
            documentRevision.current += 1;
    persistDraftSession();
            setCurrentDraftId(initialDraftId);
            restorePoll();
            setTitle(d.title || '');
            const markdown = readDraftMarkdown(d.content_md || '', d.content_type);
            setContentMd(markdown);
            setAlbumImages(d.image_urls || []);
            setBook(d.book_draft || blankBook());
            restoreLinkedBook(d.book_id);
            if (d.category_id) setCategoryId(d.category_id);
            if (d.post_type) setPostType(d.post_type);
            updateDeclaration(d.declaration);
            if (Array.isArray(d.tags)) setTags(d.tags);
            setUserEditedTitle(true);
            applyEditorSettings({
              commentPolicy: d.comment_policy,
              scheduleEnabled: Boolean(d.scheduled_at),
              scheduledAt: d.scheduled_at ? String(d.scheduled_at).slice(0, 16) : '',
            });
            try {
              const raw = localStorage.getItem(editorSettingsKey(initialDraftId));
              if (raw) applyEditorSettings(JSON.parse(raw));
            } catch {}
            if (d.poll_draft) restorePoll(d.poll_draft);
            backup.schedule({ [draftKey('title')]: d.title || '', [draftKey('content')]: markdown,
              [draftKey('category')]: d.category_id ? String(d.category_id) : null });
            backup.flush();
            setLastSavedTime(new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }));
            toast.success(`已载入草稿：《${d.title || '未命名草稿'}》`);
            onClearInitialDraftId?.();
          }
        } catch {
          if (controller.signal.aborted || revision !== documentRevision.current || !sameAuthSession(scope)) return;
          const localDraft = multiDrafts.find((item) => item.id === initialDraftId);
          if (localDraft) {
            await handleLoadDraft(localDraft);
            onClearInitialDraftId?.();
          }
        }
      };
      loadInitialDraft();
      return () => controller.abort();
    }
  }, [initialDraftId]);

  const handleDeleteDraft = async (id: string) => {
    // 草稿会同步删除云端数据，误触无法恢复，先二次确认
    const target = multiDrafts.find((d) => d.id === id);
    const ok = await confirm({
      title: '删除草稿',
      description: `确定删除草稿《${target?.title?.trim() || '未命名草稿'}》吗？云端草稿会一并删除，此操作不可撤销。`,
      confirmText: '确定删除',
      cancelText: '取消',
      danger: true,
    });
    if (!ok || explicitCloudRef.current || submittingRef.current) return;
    explicitCloudRef.current = true;
    cancelCloudPending();
    await serial.drain();
    try {
    setMultiDrafts((prev) => {
      const updated = prev.filter((d) => d.id !== id);
      persistDraftsToStorage(updated);
      return updated;
    });
    const removingCurrent = currentDraftId === id || currentDraftIdRef.current === id;
    if (removingCurrent) {
      documentRevision.current += 1;
    persistDraftSession();
      setCurrentDraftId(null);
      restoreLinkedBook();
      restorePoll();
      setTitle('');
      setContentMd('');
      setBook(blankBook(initialBook));
    setAlbumImages([]);
    restorePoll();
    setScheduleEnabled(false);
    setScheduledAt('');
      updateDeclaration('');
      setTags([]);
      setUserEditedTitle(false);
      for (const name of ['title', 'content', 'category', 'book', 'meta']) writeLocal(draftKey(name), null);
      backup.flush();
      setCloudSyncStatus('idle');
      setLastSavedTime(null);
      setLocalBackupTime(null);
    }
    if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
      try {
        await apiClient.delete(`/posts/${id}?action=delete`);
      } catch (err) {
        console.warn('Delete cloud draft error:', err);
      }
    }
    toast.info('草稿已移除');
    } finally {
      explicitCloudRef.current = false;
      if (currentDraftIdRef.current) setCloudRetry(n => n + 1);
    }
  };

  const handleClearAllDrafts = async () => {
    const ok = await confirm({
      title: '清空草稿箱',
      description: `确定清空全部 ${multiDrafts.length} 份草稿吗？云端草稿会一并删除，此操作不可撤销。`,
      confirmText: '全部清空',
      cancelText: '取消',
      danger: true,
    });
    if (!ok || explicitCloudRef.current || submittingRef.current) return;
    explicitCloudRef.current = true;
    cancelCloudPending();
    await serial.drain();
    try {
    const draftsToDelete = [...multiDrafts];
    const activeId = currentDraftIdRef.current;
    if (activeId && !draftsToDelete.some(d => d.id === activeId)) {
      // 可能刚刚由在途自动保存创建；仍属于本次清空目标。
      draftsToDelete.push({ id: activeId } as DraftItem);
    }
    documentRevision.current += 1;
    persistDraftSession();
    setTitle('');
    setContentMd('');
    setBook(blankBook(initialBook));
    setAlbumImages([]);
    restorePoll();
    setScheduleEnabled(false);
    setScheduledAt('');
    restorePoll();
    updateDeclaration('');
    setTags([]);
    setUserEditedTitle(false);
    for (const name of ['title', 'content', 'category', 'book', 'meta']) writeLocal(draftKey(name), null);
    backup.flush();
    setCloudSyncStatus('idle');
    setLastSavedTime(null);
    setLocalBackupTime(null);
    saveMultiDrafts([]);
    setCurrentDraftId(null);
    restoreLinkedBook();
    toast.info('草稿箱已全部清空');
    for (const d of draftsToDelete) {
      if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(d.id)) {
        try {
          await apiClient.delete(`/posts/${d.id}?action=delete`);
        } catch {}
      }
    }
    } finally { explicitCloudRef.current = false; }
  };

  // 附加投票
  const [enablePoll, setEnablePoll] = useState(false);
  const pollSection = useRef<HTMLDivElement>(null);
  const measurePoll = useDisclosureMotion(enablePoll);
  const [pollTitle, setPollTitle] = useState('');
  const [pollOptions, setPollOptions] = useState<string[]>(['', '']);
  const { lively: animatePollRows } = useMotionProfile();
  const pollRowPrefix = React.useId();
  const optionInputs = useRef<(HTMLInputElement | null)[]>([]);
  const pendingOption = useRef<{ index: number; added: boolean } | null>(null);
  const changeOptionCount = (remove?: number) => {
    if (remove === undefined && pollOptions.length < 8) {
      pendingOption.current = { index: pollOptions.length, added: true };
      setPollOptions([...pollOptions, '']);
    } else if (remove !== undefined && pollOptions.length > 2) {
      pendingOption.current = { index: Math.min(remove, pollOptions.length - 2), added: false };
      setPollOptions(pollOptions.filter((_, i) => i !== remove));
    }
  };
  React.useLayoutEffect(() => {
    const target = pendingOption.current;
    pendingOption.current = null;
    if (!target || !enablePoll) return;
    const field = optionInputs.current[target.index];
    if (!field) return;
    field.focus({ preventScroll: true });
    field.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
    if (!animatePollRows) return;
    const animations = optionInputs.current.slice(target.index).map(input => input?.parentElement?.animate?.([
      { opacity: target.added ? .55 : .85, translate: target.added ? '0 -5px' : '0 5px' },
      { opacity: 1, translate: 'none' },
    ], { duration: 150, easing: 'ease-out' }));
    return () => animations.forEach(animation => animation?.cancel());
  }, [pollOptions.length, enablePoll, animatePollRows]);
  const [pollIsMultiple, setPollIsMultiple] = useState(false);
  const [pollMaxChoices, setPollMaxChoices] = useState(2);
  const [pollDays, setPollDays] = useState(7);
  const pollDraft = { enabled: enablePoll, title: pollTitle, options: pollOptions, is_multiple: pollIsMultiple,
    max_choices: Math.min(8, Math.max(1, pollMaxChoices)), duration_days: pollDays };
  const hasPollText = enablePoll && Boolean(pollTitle.trim() || pollOptions.some(option => option.trim()));
  function restorePoll(value?: DraftItem['poll']) {
    setEnablePoll(value?.enabled ?? false);
    setPollTitle(value?.title ?? '');
    setPollOptions(value?.options ?? ['', '']);
    setPollIsMultiple(value?.is_multiple ?? false);
    setPollMaxChoices(value?.max_choices ?? 2);
    setPollDays(value?.duration_days ?? 7);
  }

  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  // 记录用户是否主动填写/编辑过标题 (若用户未填写，则正文变动时自动智能提取)
  const [userEditedTitle, setUserEditedTitle] = useState(false);

  // 本地自动备份草稿 (localStorage)
  useEffect(() => {
    if (initialDraftId) return;
    if (effectiveMode === 'daily') setTags(['每日早报', '前沿架构', '开源快讯']);

    const savedTitle = readLocal(draftKey('title'));
    const savedContent = readLocal(draftKey('content'));
    const savedCategory = readLocal(draftKey('category'));
    setDeclaration(readDeclaration(readLocal(draftKey('declaration'))));
    if (savedTitle) {
      setTitle(savedTitle);
      setUserEditedTitle(true);
    }
    if (savedContent) setContentMd(savedContent);
    if (savedCategory) setCategoryId(Number(savedCategory));
    if (savedTitle || savedContent) {
      setLastSavedTime(new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }));
    }
  }, [effectiveMode, user?.id]);

  const saveToLocal = (t: string, c: string, cat?: number, explicitUserTitle?: boolean) => {
    let resolvedTitle = t;
    if (explicitUserTitle !== undefined) {
      setUserEditedTitle(explicitUserTitle);
    } else if (!userEditedTitle || !resolvedTitle.trim()) {
      // 用户未手动指定标题时，从正文内容智能提取真实标题！
      const auto = extractTitleFromContent(c, effectiveMode === 'daily');
      if (auto) {
        resolvedTitle = auto;
      }
    }
    setTitle(resolvedTitle);
    setContentMd(c);
    backup.schedule({ [draftKey('title')]: resolvedTitle, [draftKey('content')]: c,
      ...(cat ? { [draftKey('category')]: String(cat) } : {}) });
  };

  const handleClearDraft = async () => {
    const ok = await confirm({
      title: '清空草稿',
      description: '确定要清空当前草稿内容吗？此操作不可撤销。',
      confirmText: '清空',
      danger: true,
    });
    if (ok && !explicitCloudRef.current && !submittingRef.current) {
      cancelCloudPending();
      await serial.drain();
      documentRevision.current += 1;
    persistDraftSession();
      // 必须先清除 currentDraftId，否则自动云同步会以旧 ID 将空内容覆盖回服务端
      setCurrentDraftId(null);
      setTitle('');
      setContentMd('');
      setBook(blankBook(initialBook));
    setAlbumImages([]);
    restorePoll();
    setScheduleEnabled(false);
    setScheduledAt('');
      restoreLinkedBook();
      updateDeclaration('');
      setTags([]);
      setUserEditedTitle(false);
      writeLocal(draftKey('title'), null, true);
      writeLocal(draftKey('content'), null, true);
      writeLocal(draftKey('category'), null, true);
      writeLocal(draftKey('book'), null, true);
      setLastSavedTime(null);
      setLocalBackupTime(null);
      setCloudSyncStatus('idle');
    }
  };

  const insertMarkdown = (prefix: string, suffix: string = '', placeholder: string = '') => {
    const textarea = textareaRef.current;
    if (!textarea) return;

    const start = textarea.selectionStart;
    const end = textarea.selectionEnd;
    const selected = contentMd.substring(start, end) || placeholder;
    const replacement = `${prefix}${selected}${suffix}`;

    const newContent = contentMd.substring(0, start) + replacement + contentMd.substring(end);
    saveToLocal(title, newContent, categoryId);

    setTimeout(() => {
      textarea.focus();
      textarea.setSelectionRange(start + prefix.length, start + prefix.length + selected.length);
    }, 10);
  };

  const insertArticleBlock = (markdown: string) => {
    if (insertMenuRef.current) insertMenuRef.current.open = false;
    const textarea = editorMode === 'markdown' && viewMode !== 'preview' ? textareaRef.current : null;
    if (!textarea) {
      saveToLocal(title, `${contentMd.trimEnd()}${contentMd.trim() ? '\n\n' : ''}${markdown}`, categoryId);
      if (editorMode === 'markdown') setViewMode('edit');
      return;
    }
    const nextLine = contentMd.indexOf('\n', textarea.selectionEnd);
    const position = nextLine === -1 ? contentMd.length : nextLine;
    const before = contentMd.slice(0, position);
    const after = contentMd.slice(position);
    const prefix = before ? '\n\n' : '';
    const suffix = after && !after.startsWith('\n\n') ? '\n' : '';
    saveToLocal(title, before + prefix + markdown + suffix + after, categoryId);
    requestAnimationFrame(() => {
      const end = position + prefix.length + markdown.length;
      textarea.focus();
      textarea.setSelectionRange(end, end);
    });
  };

  // 九宫格相册：最多 10 张，可排序（朋友圈式发图）
  const [albumImages, setAlbumImages] = useState<string[]>([]);
  // ref 同步：自动保存/发布走的是异步回调，闭包里的 albumImages 可能是旧值
  const albumImagesRef = useRef<string[]>([]);
  useEffect(() => {
    albumImagesRef.current = albumImages;
  }, [albumImages]);
  const [albumUploading, setAlbumUploading] = useState(false);
  // 九宫格周配额（相册 >=2 张的帖子每周最多 3 次，周一重置）：后端强校验，这里只做提前提示
  const [albumQuota, setAlbumQuota] = useState<{ used: number; limit: number; remaining: number } | null>(null);
  useEffect(() => {
    let alive = true;
    apiClient.get('/posts/album-quota')
      .then((r) => { if (alive) setAlbumQuota(r.data); })
      .catch(() => {});
    return () => { alive = false; };
  }, []);
  // 上传队列：每张图先在本地出预览并显示"压缩/上传"状态，完成后替换成服务器地址
  type AlbumTask = { id: string; file: File; preview: string; status: 'compress' | 'upload' | 'error'; percent?: number };
  const [albumTasks, setAlbumTasks] = useState<AlbumTask[]>([]);
  const albumFailed = albumTasks.filter(task => task.status === 'error').length;
  const ALBUM_LIMIT = 10;

  // 多选上传到相册（批量、带队列与进度，不插入正文）
  const uploadAlbumFiles = async (picked: File[]) => {
    const used = albumImages.length + albumTasks.length;
    const room = ALBUM_LIMIT - used;
    if (room <= 0) {
      toast.error(`最多添加 ${ALBUM_LIMIT} 张图片`);
      return;
    }
    const list = picked.slice(0, room);
    if (picked.length > room) toast.info(`最多 ${ALBUM_LIMIT} 张，已自动保留前 ${room} 张`);

    // 本地先卡大小：大 GIF 传到一半被 413/超时打断，体感就是「卡住」
    const valid = list.filter((file) => {
      const invalid = validateUploadFile(file);
      if (invalid) toast.error(`${file.name}：${invalid}`);
      return !invalid;
    });
    if (!valid.length) return;

    const tasks = valid.map((file) => ({
      id: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
      file,
      preview: URL.createObjectURL(file),
      status: 'compress' as const,
    }));
    setAlbumTasks((prev) => [...prev, ...tasks]);
    setAlbumUploading(true);

    for (const task of tasks) {
      await uploadOneTask(task);
    }

    setAlbumUploading(false);
  };

  // 单张上传（首次上传与「重试」共用一份逻辑）
  const uploadOneTask = async (task: AlbumTask) => {
    try {
      setAlbumTasks((prev) =>
        prev.map((x) => (x.id === task.id ? { ...x, status: 'compress' } : x))
      );
      const compressed = await precompressImage(task.file, 1600);
      setAlbumTasks((prev) =>
        prev.map((x) => (x.id === task.id ? { ...x, status: 'upload' } : x))
      );
      const formData = new FormData();
      formData.append('file', compressed);
      const res = await apiClient.post('/posts/upload-image', formData, {
        headers: { 'Content-Type': 'multipart/form-data' },
        timeout: UPLOAD_TIMEOUT,
        onUploadProgress: (e) => {
          if (!e.total) return;
          const percent = Math.min(99, Math.round((e.loaded / e.total) * 100));
          setAlbumTasks((prev) =>
            prev.map((x) => (x.id === task.id ? { ...x, percent } : x))
          );
        },
      });
      if (res.data?.url) setAlbumImages((prev) => [...prev, res.data.url]);
      setAlbumTasks((prev) => prev.filter((x) => x.id !== task.id));
      URL.revokeObjectURL(task.preview);
    } catch (err: any) {
      setAlbumTasks((prev) =>
        prev.map((x) => (x.id === task.id ? { ...x, status: 'error' } : x))
      );
      toast.error(err?.response?.data?.detail || '图片上传失败');
    }
  };

  // 失败重试：失败的任务此前会永久占位、也一直计入 10 张名额
  const retryAlbumTask = async (id: string) => {
    const task = albumTasks.find((x) => x.id === id);
    if (!task) return;
    setAlbumUploading(true);
    await uploadOneTask(task);
    setAlbumUploading(false);
  };

  // 移除失败占位：同时释放本地预览的 object URL，避免内存泄漏
  const removeAlbumTask = (id: string) => {
    setAlbumTasks((prev) => {
      const target = prev.find((x) => x.id === id);
      if (target) URL.revokeObjectURL(target.preview);
      return prev.filter((x) => x.id !== id);
    });
  };

  const moveAlbumImage = (from: number, to: number) => {
    setAlbumImages((prev) => {
      if (to < 0 || to >= prev.length) return prev;
      const next = [...prev];
      const [item] = next.splice(from, 1);
      next.splice(to, 0, item);
      return next;
    });
  };

  const uploadInlineImage = async (file: File): Promise<string | undefined> => {
    if (!file.type.startsWith('image/')) return;
    const invalid = validateUploadFile(file);
    if (invalid) {
      toast.error(invalid);
      return;
    }
    const revision = documentRevision.current;
    setInlineUploading(++inlineUploadingRef.current);
    try {
      const formData = new FormData();
      formData.append('file', await precompressImage(file, 1600));
      const res = await apiClient.post('/posts/upload-image', formData, {
        headers: { 'Content-Type': 'multipart/form-data' },
        timeout: UPLOAD_TIMEOUT,
      });
      if (documentRevision.current === revision) return res.data.url;
    } catch (err: any) {
      toast.error(err.response?.data?.detail || '图片上传失败');
    } finally {
      setInlineUploading(--inlineUploadingRef.current);
    }
  };

  const insertUploadedMarkdown = useRef<(url: string) => void>(() => {});
  insertUploadedMarkdown.current = (url) => {
    const textarea = textareaRef.current;
    if (!textarea) return;
    const { value, selectionEnd } = textarea;
    const snippet = `\n![图片](${url})\n`;
    saveToLocal(title, value.slice(0, selectionEnd) + snippet + value.slice(selectionEnd), categoryId);
    requestAnimationFrame(() => textarea.setSelectionRange(selectionEnd + snippet.length, selectionEnd + snippet.length));
    toast.success('图片已插入');
  };

  const uploadAndInsertFile = async (file: File) => {
    const url = await uploadInlineImage(file);
    if (url) insertUploadedMarkdown.current(url);
  };

  // 截屏剪贴板粘贴直接上传
  const handlePaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const items = e.clipboardData?.items;
    if (items) {
      for (let i = 0; i < items.length; i++) {
        if (items[i].type.startsWith('image/')) {
          const file = items[i].getAsFile();
          if (file) {
            e.preventDefault();
            uploadAndInsertFile(file);
            return;
          }
        }
      }
    }
  };

  // 拖拽图片直接上传
  const handleDrop = (e: React.DragEvent<HTMLTextAreaElement>) => {
    e.preventDefault();
    const files = e.dataTransfer?.files;
    if (files && files.length > 0) {
      for (let i = 0; i < files.length; i++) {
        if (files[i].type.startsWith('image/')) {
          uploadAndInsertFile(files[i]);
          return;
        }
      }
    }
  };

  const handleUploadImage = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (!e.target.files || e.target.files.length === 0) return;
    const file = e.target.files[0];
    try {
      await uploadAndInsertFile(file);
    } finally {
      // 清空 input：否则再次选择同一张图不会触发 change 事件（看起来像卡死）
      e.target.value = '';
    }
  };

  // 附件及发布设置也写入本地恢复快照；离线时不会只留下正文却丢失投票或相册。
  const [metaHydrated, setMetaHydrated] = useState(false);
  useEffect(() => {
    if (!initialDraftId) {
      try {
        const snapshot = JSON.parse(readLocal(draftKey('meta')) || 'null');
        if (snapshot && typeof snapshot === 'object') {
          if (Array.isArray(snapshot.tags)) setTags(snapshot.tags);
          if (Array.isArray(snapshot.albumImages)) setAlbumImages(snapshot.albumImages);
          if (snapshot.postType === 'post' || snapshot.postType === 'news') setPostType(snapshot.postType);
          applyEditorSettings(snapshot);
        }
      } catch {}
    }
    setMetaHydrated(true);
  }, []);
  useEffect(() => {
    if (!metaHydrated || initialDraftId) return;
    writeLocal(draftKey('meta'), JSON.stringify({
      tags, albumImages, postType, commentPolicy, scheduleEnabled, scheduledAt,
      enablePoll, pollTitle, pollOptions, pollIsMultiple, pollMaxChoices, pollDays,
    }));
  }, [metaHydrated, initialDraftId, tags, albumImages, postType, commentPolicy, scheduleEnabled, scheduledAt,
    enablePoll, pollTitle, pollOptions, pollIsMultiple, pollMaxChoices, pollDays]);

  // 服务端草稿双重自动保存反馈 (防丢失，消除作者焦虑)
  const [cloudSyncStatus, rawSetCloudSyncStatus] = useState<'saved' | 'syncing' | 'idle' | 'error'>('idle');
  const setCloudSyncStatus = (status: typeof cloudSyncStatus) => {
    cloudStatusRef.current = status;
    if (editorMountedRef.current) rawSetCloudSyncStatus(status);
  };
  useEffect(() => {
    cancelCloudPending();
    if (!user || submittingRef.current || initialDraftId || (initialBook && !shareCategoryId) ||
        (!title.trim() && !contentMd.trim() && !hasPollText && !(isShareCategory && (book.title.trim() || book.description.trim() || book.cover_image)))) {
      setCloudSyncStatus('idle');
      return;
    }
    setCloudSyncStatus('syncing');
    // 代次标记：发布成功后自增，使发布前发出的在途保存响应被丢弃，避免产生"幽灵草稿"
    const generation = autosaveGenerationRef.current;
    const revision = documentRevision.current;
    const session = draftSessionRef.current;
    const scope = authSnapshot();
    const run = () => serial.run(async () => {
      if (!editorMountedRef.current || submittingRef.current || generation !== autosaveGenerationRef.current ||
          revision !== documentRevision.current || !sameAuthSession(scope) ||
          (readLocal(draftKey('session')) && readLocal(draftKey('session')) !== session)) return false;
      try {
        const activeDraftId = readLocal(draftKey('cloud_id')) || currentDraftIdRef.current;
        const isUuid = activeDraftId && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(activeDraftId);

        const res = await apiClient.post('/posts/draft/save', {
          poll_draft: pollDraft,
          draft_id: isUuid ? activeDraftId : undefined,
          title: title.trim() || '未命名草稿',
          content_md: contentMd.trim(),
          content_type: 'markdown',
          category_id: categoryId,
          post_type: postType,
          declaration,
          tags: tags,
          image_urls: albumImagesRef.current,
          book: isNewBookEntry ? book : null,
          comment_policy: commentPolicy,
          scheduled_at: !isShareCategory && scheduleEnabled && scheduledAt
            ? new Date(scheduledAt).toISOString()
            : null,
        });
        if (revision !== documentRevision.current || !sameAuthSession(scope) ||
            (readLocal(draftKey('session')) && readLocal(draftKey('session')) !== session)) return false;
        if (!editorMountedRef.current) {
          // 页切走时已发送的请求可能刚创建草稿。仅当本账号、同一文档代次
          // 且仍是请求前的草稿槽位时补写返回 ID；下一次挂载的串行保存会复用它。
          const id = res.data?.draft_id;
          if (typeof id === 'string' && id && readLocal(draftKey('session')) === session &&
              readLocal(draftKey('cloud_id')) === activeDraftId) {
            try { localStorage.setItem(draftKey('cloud_id'), id); } catch {}
          }
          return false;
        }
        // 同一文档的首次创建仍需接受服务器 ID，即使用户已输入更新内容。
        // 串行队列的下一次保存使用这个 ID，避免重复创建草稿。
        // 设置也写一份本地快照（含投票配置），刷新/切换草稿后可恢复
        try {
          localStorage.setItem(
            editorSettingsKey(res.data?.draft_id || activeDraftId),
            JSON.stringify({
              commentPolicy, scheduleEnabled, scheduledAt,
              enablePoll, pollTitle, pollOptions, pollIsMultiple, pollMaxChoices, pollDays,
            })
          );
        } catch {}

        const authoritativeId = res.data?.draft_id;
        if (typeof authoritativeId !== 'string' || !authoritativeId) throw new Error('未取得云端草稿编号');
        if (authoritativeId) {
          // 如果之前的 ID 不是这个（首次同步或本地草稿升级为云端），统一更新
          if (currentDraftIdRef.current !== authoritativeId) {
            setCurrentDraftId(authoritativeId);
          }

          const nowStr = new Date().toLocaleDateString() + ' ' + new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
          const updatedDraftItem: DraftItem = {
            poll: pollDraft,
            id: authoritativeId,
            title: title.trim() || '未命名草稿',
            contentMd: contentMd.trim(),
            categoryId,
            postType,
            declaration,
            tags,
            imageUrls: albumImagesRef.current,
            book: isNewBookEntry ? book : null,
            linkedBookId,
            updatedAt: nowStr,
            charCount,
            source: 'cloud',
          };

          setMultiDrafts((prev) => {
            // 同时匹配旧本地 ID 和新云端 ID，避免本地→云端升级时产生重复
            const idx = prev.findIndex((d) => d.id === authoritativeId || (activeDraftId && d.id === activeDraftId));
            let next: DraftItem[];
            if (idx !== -1) {
              next = [...prev];
              next[idx] = updatedDraftItem;
            } else {
              next = [updatedDraftItem, ...prev];
            }
            persistDraftsToStorage(next);
            return next;
          });
        }

        if (generation === autosaveGenerationRef.current) {
          setCloudSyncStatus('saved');
          setLastSavedTime(new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }));
        }
        return true;
      } catch {
        if (editorMountedRef.current && revision === documentRevision.current && generation === autosaveGenerationRef.current && sameAuthSession(scope)) {
          setCloudSyncStatus('error');
        }
        return false;
      }
    });
    pendingCloudRef.current = run;
    cloudTimerRef.current = setTimeout(() => {
      cloudTimerRef.current = undefined;
      if (pendingCloudRef.current !== run) return;
      pendingCloudRef.current = null;
      void run();
    }, 2500);
    return () => {
      if (pendingCloudRef.current === run) {
        if (cloudTimerRef.current !== undefined) clearTimeout(cloudTimerRef.current);
        cloudTimerRef.current = undefined;
        pendingCloudRef.current = null;
      }
    };
  }, [
    title, contentMd, categoryId, tags, user?.id, postType, declaration, albumImages, initialDraftId, submitting, cloudRetry,
    commentPolicy, scheduleEnabled, scheduledAt, isShareCategory, isNewBookEntry, book, linkedBookId, shareCategoryId, initialBook,
    enablePoll, pollTitle, pollOptions, pollIsMultiple, pollMaxChoices, pollDays,
  ]);

  // 关闭/刷新页面前的未保存提醒：仅在"有内容且最后一轮云端同步未完成"时提示，避免骚扰
  useEffect(() => {
    const handler = (e: BeforeUnloadEvent) => {
      if (submittingRef.current) return;
      if (!title.trim() && !contentMd.trim()) return;
      backup.flush();
      if (cloudStatusRef.current === 'saved') return;
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [title, contentMd, cloudSyncStatus, backup]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submittingRef.current) return;
    if (initialBook && !shareCategoryId) { toast.warning('正在加载好文分享板块'); return; }
    if (isNewBookEntry) {
      if (coverUploading) { toast.warning('请等封面上传完成'); return; }
      if (!title.trim()) { toast.warning(book.kind === 'short' ? '请填写作品名' : '请填写章节标题'); return; }
      if (book.kind === 'short' && title.trim().length > 100) { toast.warning('作品名最多 100 字'); return; }
      if (book.kind === 'long' && !book.title.trim()) { toast.warning('请填写书名'); return; }
      if (book.kind === 'chapter' && (!chosenBook || chosenBook.completed)) {
        toast.warning('请选择一本连载中的长篇作品');
        return;
      }
      if (!sourceType) { toast.warning('好文分享需选择「原创」或「转载」'); return; }
      if (sourceType === 'repost' && sourceNote.trim().length < 2) { toast.warning('转载必须注明文章来源'); return; }
      if (!sourceAck) { toast.warning('请先勾选「我已知晓」承诺书'); return; }
    }
    if (!user) return onRequireAuth();
    if (user.status === 'probation') {
      toast.warning(`您当前处于见习观察期（还需活跃 ${Math.max(1, 5 - (user.active_days || 0))} 天自动转正），暂不可公开发布文章。您的草稿已妥善保存至草稿箱～`);
      return;
    }
    if (!contentMd.trim()) {
      toast.warning('请填写文章正文内容');
      return;
    }

    let finalTitle = title.trim();
    if (!finalTitle) {
      finalTitle = extractTitleFromContent(contentMd, effectiveMode === 'daily');
    }
    if (!finalTitle) {
      finalTitle = effectiveMode === 'daily' ? `【极客早报 · ${getTodayDateString()}】今日技术要闻` : '极客技术前沿讨论';
    }

    if (enablePoll) {
      if (!pollTitle.trim()) {
        toast.warning('请填写投票主题');
        return;
      }
      const validOpts = pollOptions.filter((o) => o.trim().length > 0);
      if (validOpts.length < 2) {
        toast.warning('投票至少需要填写 2 个有效选项');
        return;
      }
    }

    // 定时发布校验：必须选择时间且至少晚于当前 1 分钟（校验必须先于提交锁，避免提前 return 时锁死）
    let publishStatus: 'published' | 'scheduled' = 'published';
    let scheduledIso: string | undefined;
    if (scheduleEnabled && !isShareCategory) {
      if (!scheduledAt) {
        toast.warning('请选择定时发布的时间');
        return;
      }
      const ts = new Date(scheduledAt).getTime();
      if (!Number.isFinite(ts) || ts < Date.now() + 60_000) {
        toast.warning('定时发布时间需晚于当前时间 1 分钟以上');
        return;
      }
      publishStatus = 'scheduled';
      scheduledIso = new Date(ts).toISOString();
    }

    if (explicitCloudRef.current) return;
    submittingRef.current = true;
    setSubmitting(true);
    cancelCloudPending();
    backup.flush();
    try {
      // 正在上传的图片也算名额：否则「先点发布、上传才完成」会导致丢图并突破 10 张上限
      if (albumTasks.length > 0) {
        toast.warning(albumFailed ? `有 ${albumFailed} 张相册图上传失败，请重试或移除后再发布`
          : `还有 ${albumTasks.length} 张图片正在上传，请上传完成后再发布`);
        setSubmitting(false);
        return;
      }
      if (inlineUploadingRef.current > 0) {
        toast.warning(`正文还有 ${inlineUploadingRef.current} 张插图正在上传，请稍候`);
        setSubmitting(false);
        return;
      }

      // 正文里的插图 + 相册，合计不能超过 10 张
      const inlineImageCount = (contentMd.match(/!\[[^\]]*\]\([^)]+\)/g) || []).length;
      if (inlineImageCount + albumImages.length > ALBUM_LIMIT) {
        toast.error(`正文插图 ${inlineImageCount} 张 + 相册 ${albumImages.length} 张，合计不能超过 ${ALBUM_LIMIT} 张`);
        setSubmitting(false);
        return;
      }

      const postPayload: any = {
        title: finalTitle,
        content_md: contentMd.trim(),
        content_type: 'markdown',
        category_id: categoryId,
        post_type: postType,
        declaration,
        comment_policy: commentPolicy,
        tags: tags,
        status: publishStatus,
        ...(scheduledIso ? { scheduled_at: scheduledIso } : {}),
        // 无条件携带：空数组代表「相册已清空」，条件展开会让后端保留旧图
        image_urls: albumImagesRef.current,
        ...(isShareCategory ? {
          source_type: sourceType || undefined,
          source_note: sourceNote.trim() || undefined,
          source_ack: sourceAck,
        } : {}),
      };

      const validOptions = enablePoll && pollTitle.trim() ? pollOptions.filter((o) => o.trim().length > 0) : [];
      const effMaxChoices = pollIsMultiple
        ? Math.min(Math.max(pollMaxChoices, 2), Math.max(validOptions.length, 2))
        : 1;
      if (enablePoll && pollTitle.trim() && validOptions.length >= 2) {
        postPayload.poll = {
          title: pollTitle.trim(),
          options: validOptions.map((o) => o.trim()),
          is_multiple: pollIsMultiple,
          max_choices: effMaxChoices,
          duration_days: pollDays,
        };
      }

      // 先等已发送的自动保存完成，并采用它返回的草稿编号；发布后不会再产生幽灵草稿。
      await serial.drain();
      let newPostId: string;
      let publishedBookId: string | undefined;
      const activeDraftId = readLocal(draftKey('cloud_id')) || currentDraftIdRef.current;
      const isCloudDraft = activeDraftId && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(activeDraftId);

      if (isNewBookEntry) {
        const res = await apiClient.post('/posts', {
          ...postPayload,
          post_type: 'post',
          book: { ...book, cover_image: book.kind === 'chapter' ? undefined : book.cover_image },
          draft_id: isCloudDraft ? activeDraftId : undefined,
        });
        newPostId = res.data.id;
        publishedBookId = res.data.book_id;
      } else if (isCloudDraft) {
        try {
          const res = await apiClient.put(`/posts/${activeDraftId}`, {
            title: finalTitle,
            content_md: contentMd.trim(),
            content_type: 'markdown',
            category_id: categoryId,
            tags: tags,
            comment_policy: commentPolicy,
            post_type: postType,
            declaration,
            status: publishStatus,
            ...(scheduledIso ? { scheduled_at: scheduledIso } : {}),
            image_urls: albumImagesRef.current,
            poll: postPayload.poll,
          });
          newPostId = res.data.id;
          publishedBookId = res.data.book_id;
        } catch (updateErr: any) {
          if (updateErr.response?.status === 404) {
            const res = await apiClient.post('/posts', postPayload);
            newPostId = res.data.id;
          } else {
            throw updateErr;
          }
        }
      } else {
        const res = await apiClient.post('/posts', postPayload);
        newPostId = res.data.id;
      }

      // 若当前关联了草稿箱中的特定草稿，发布后将其移出草稿箱（使用最新的 state 避免闭包快照过期）
      // 发布成功：让所有在途的自动保存响应失效，避免把刚发布的内容又写回草稿箱
      cancelCloudPending();
      persistDraftSession();

      const draftIdToRemove = readLocal(draftKey('cloud_id')) || currentDraftIdRef.current;
      setMultiDrafts((prev) => {
        const filtered = prev.filter(
          (d) => d.id !== draftIdToRemove && d.id !== newPostId
        );
        persistDraftsToStorage(filtered);
        return filtered;
      });
      setCurrentDraftId(null);

      // 清空本地草稿缓存与编辑状态，防止新建文章时覆盖旧文章
      writeLocal(draftKey('title'), null, true);
      writeLocal(draftKey('content'), null, true);
      writeLocal(draftKey('category'), null, true);
      writeLocal(draftKey('book'), null, true);
      writeLocal(draftKey('meta'), null, true);
      restoreLinkedBook();
      setTitle('');
      setContentMd('');
      setAlbumImages([]);
      setTags([]);
      updateDeclaration('');
      setTagInput('');
      restorePoll();
      setLastSavedTime(null);
      setLocalBackupTime(null);
      setCloudSyncStatus('idle');
      setUserEditedTitle(false);

      if (publishStatus === 'scheduled') {
        toast.success(`已设置定时发布，将于 ${new Date(scheduledIso as string).toLocaleString()} 自动上线`);
      } else {
        toast.success(postType === 'news' ? '极客早报发布成功！' : '文章发布成功！');
      }
      setScheduleEnabled(false);
      setScheduledAt('');
      onSuccess(newPostId, publishedBookId);
    } catch (err: any) {
      toast.error(err.response?.data?.detail || err.message || '发布失败');
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
      setCloudRetry(n => n + 1);
    }
  };

  // 分类选项 (与首页板块分类及后端核心数据 100% 对齐)
  const categoryOptions: DropdownOption[] = useMemo(() => {
    let list: DropdownOption[] = [];
    if (serverCategories.length > 0) {
      list = serverCategories
        .filter((c) => isSuperAdmin || c.slug !== 'news')
        .map((c) => ({
          value: c.id,
          label: c.name,
          description: c.description || '',
          badge: c.slug ? c.slug.slice(0, 1).toUpperCase() + c.slug.slice(1) : undefined,
        }));
    } else {
      list = [
        { value: 1, label: '科技前沿', description: '尖端算力、AI 与系统架构', badge: 'Tech' },
        { value: 3, label: '后端架构', description: '微服务与高并发性能调优', badge: 'Backend' },
        { value: 4, label: '设计美学', description: '黑白钛金属极简工业美学', badge: 'Design' },
        { value: 5, label: '极客日常', description: '硬件 Homelab 与极客工作流', badge: 'Geek' },
        { value: 6, label: '综合交流', description: '极客茶水间与闲聊讨论', badge: 'General' },
      ];
    }
    // 确保下拉选项中必定包含“综合交流”
    const hasGeneral = list.some((c) => c.label === '综合交流' || c.badge?.toLowerCase() === 'general');
    if (!hasGeneral) {
      list.push({
        value: 6,
        label: '综合交流',
        description: '极客茶水间与闲聊讨论',
        badge: 'General',
      });
    }
    if (isSuperAdmin && !list.some((c) => c.badge === 'News')) {
      list.splice(1, 0, {
        value: 2,
        label: '新闻早报',
        description: '每日社区精选与行业早报 (首页置顶)',
        badge: 'News',
      });
    }
    return list;
  }, [serverCategories, isSuperAdmin]);

  // 评论权限选项
  // 当前选中板块是否为「问答广场」（slug = qa）
  const isQaCategory = useMemo(() => {
    const hit = (serverCategories || []).find((c: any) => Number(c.id) === Number(categoryId));
    return hit?.slug === 'qa';
  }, [serverCategories, categoryId]);
  const [qaQuota, setQaQuota] = useState<any>(null);
  useEffect(() => {
    if (!isQaCategory) { setQaQuota(null); return; }
    apiClient.get('/qa/config')
      .then((r) => setQaQuota(r.data))
      .catch(() => setQaQuota(null));
  }, [isQaCategory]);

  const commentOptions: DropdownOption[] = [
    { value: 'open', label: '全员开放评论', description: '开放全站注册会员自由交流跟帖' },
    { value: 'member_only', label: '仅正式会员允许评论', description: '仅限 Lv.1 及以上正式会员，屏蔽见习期' },
    { value: 'closed', label: '关闭评论区', description: '纯展示只读模式，禁止任何跟帖' },
  ];

  // 专栏类型 (管理员)
  const postTypeOptions: DropdownOption[] = [
    { value: 'post', label: '普通技术交流贴', description: '标准社区话题讨论与经验分享' },
    { value: 'news', label: '官方每日早报专栏', description: '发布到每日早报专栏，首页常驻置顶' },
  ];

  const estimatedMinutes = Math.max(1, Math.ceil(charCount / 350));


  return (
    <div className="wb-layout-page max-w-7xl">
      <form onSubmit={handleSubmit} className="grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-4 sm:gap-5 xl:grid-cols-[minmax(0,1fr)_clamp(16rem,23vw,19rem)]">

        {/* 见习期提醒横幅 */}
        {user?.status === 'probation' && (
          <div className="flex flex-col justify-between gap-3 rounded-2xl border border-wb-warn/20 bg-wb-warn/10 p-3.5 text-xs text-wb-warn sm:flex-row sm:items-center xl:col-span-full">
            <div className="flex items-center gap-2">
              <Clock className="w-4 h-4 shrink-0 text-wb-warn" />
              <span>
                您当前处于见习观察期（已活跃 {user.active_days || 1} / 5 天，还需 {Math.max(1, 5 - (user.active_days || 1))} 天自动晋升正式会员）。见习期间支持撰写并保存草稿，公开发布文章特权将在转正后解锁。
              </span>
            </div>
            <span className="shrink-0 font-medium px-2 py-0.5 rounded-capsule bg-wb-warn/20 text-wb-warn dark:text-wb-warn text-2xs font-mono">
              见习考核中
            </span>
          </div>
        )}

        <header className="flex flex-col justify-between gap-4 rounded-2xl border border-wb-border-subtle bg-wb-bg-surface p-4 shadow-sm sm:p-5 xl:col-span-full xl:flex-row xl:items-center">
          <div className="min-w-0 space-y-2">
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="flex min-w-0 items-center gap-2 text-xl font-semibold tracking-tight text-wb-text-primary sm:text-2xl">
                {postType === 'news' ? <Newspaper className="h-5 w-5 shrink-0 text-wb-brand" /> : <Edit3 className="h-5 w-5 shrink-0 text-wb-brand" />}
                {postType === 'news' ? '编辑社区日报' : '撰写文章'}
              </h1>

              {/* 当前关联草稿状态标识：置于标题旁，彻底消除与右侧操作按钮的挤压与重叠错位 */}
              {currentDraftId && (
                <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-capsule bg-wb-brand/10 text-xs text-wb-brand border border-wb-brand/30 font-medium shrink-0">
                  <span className="w-1.5 h-1.5 rounded-full bg-wb-brand animate-pulse" />
                  <span className="whitespace-nowrap">编辑草稿中</span>
                  <button
                    type="button"
                    onClick={handleStartNewBlank}
                    className="ml-1 text-2xs underline opacity-80 hover:opacity-100 whitespace-nowrap"
                    title="脱离当前草稿，开始全新空白写作"
                  >
                    [新建空白]
                  </button>
                </div>
              )}
            </div>

            <div className="flex items-center gap-2 sm:gap-3 text-xs text-wb-text-muted font-mono flex-wrap">
              <span className="whitespace-nowrap">{charCount} 字符</span>
              {(() => {
                // 字数口径与后端保持一致
                const lucky = [666, 888, 999];
                if (lucky.includes(charCount)) {
                  return <span className="whitespace-nowrap text-wb-warn font-semibold">字数渡劫 ✓</span>;
                }
                const near = lucky.find((n) => Math.abs(charCount - n) <= 12);
                if (near) {
                  return (
                    <span className="whitespace-nowrap text-wb-text-muted">
                      距 {near} 字还差 {Math.abs(near - charCount)} 字符
                    </span>
                  );
                }
                return null;
              })()}
              <span role="status" className="inline-flex">
              {cloudSyncStatus === 'syncing' ? (
                <span className="inline-flex items-center gap-1.5 text-wb-warn">
                  <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-wb-warn" />
                  云端同步中…
                </span>
              ) : cloudSyncStatus === 'saved' ? (
                <span className="wb-confirm inline-flex items-center gap-1.5 font-medium text-wb-success">
                  <span className="h-1.5 w-1.5 rounded-full bg-wb-success" />
                  云端草稿已保存 {lastSavedTime}
                </span>
              ) : cloudSyncStatus === 'error' ? (
                <button type="button" onClick={() => setCloudRetry(n => n + 1)}
                  className="wb-control wb-control-sm text-wb-warn">云端同步失败 · 重试</button>
              ) : localBackupTime || lastSavedTime ? (
                <span className="inline-flex items-center gap-1.5 text-wb-text-secondary">
                  <span className="h-1.5 w-1.5 rounded-full bg-wb-text-muted" />
                  本地草稿已备份 {localBackupTime || lastSavedTime}
                </span>
              ) : null}
              </span>
              {localBackupFailed && <button type="button" onClick={() => backup.flush()} className="wb-control wb-control-sm text-wb-warn" role="alert">本地备份失败 · 重试</button>}
            </div>
          </div>

          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <a href="#article-publish-settings" className="order-last inline-flex min-h-8 items-center rounded-capsule border border-wb-border-subtle px-3 text-xs font-medium text-wb-text-secondary hover:bg-wb-bg-subtle xl:hidden">
              发布设置
            </a>
            {/* 快速保存草稿 */}
            <button
              type="button"
              onClick={handleUpdateCurrentDraft}
              disabled={!title.trim() && !contentMd.trim()}
              title={currentDraftId ? '保存并覆盖当前原草稿' : '保存为新草稿'}
              className="wb-pressable inline-flex items-center gap-1.5 px-3 py-1.5 rounded-capsule bg-wb-bg-subtle text-xs text-wb-text-secondary hover:text-wb-text-primary border border-wb-border-subtle transition-colors whitespace-nowrap shrink-0 disabled:opacity-40"
            >
              <Save className="w-3.5 h-3.5 shrink-0" />
              <span className="whitespace-nowrap">{currentDraftId ? '覆盖保存' : '存为草稿'}</span>
            </button>

            {/* 草稿箱管理 */}
            <button
              type="button"
              onClick={() => setIsDraftModalOpen(true)}
              title="查看与管理多篇草稿"
              className="wb-pressable relative inline-flex items-center gap-1.5 px-3 py-1.5 rounded-capsule bg-wb-bg-subtle text-xs text-wb-text-secondary hover:text-wb-text-primary border border-wb-border-subtle transition-colors whitespace-nowrap shrink-0"
            >
              <FolderOpen className="w-3.5 h-3.5 shrink-0" />
              <span className="whitespace-nowrap">草稿箱</span>
              {multiDrafts.length > 0 && (
                <span className="px-1.5 py-0.2 text-3xs font-bold rounded-full bg-wb-brand/10 text-wb-text-primary shrink-0">
                  {multiDrafts.length}
                </span>
              )}
            </button>

            {/* 清空草稿 */}
            {(title || contentMd) && (
              <button
                type="button"
                onClick={handleClearDraft}
                title="清空当前草稿"
                className="wb-pressable inline-flex items-center gap-1 px-2.5 py-1.5 rounded-capsule bg-wb-bg-subtle text-xs text-wb-text-muted hover:text-wb-danger transition-colors whitespace-nowrap shrink-0"
              >
                <RotateCcw className="w-3.5 h-3.5 shrink-0" />
                <span className="whitespace-nowrap hidden sm:inline">清空</span>
              </button>
            )}

            {/* 定时发布（管理员专属能力） */}
            {!isShareCategory && ['super_admin', 'admin'].includes(user?.role || '') && (
            <div className="flex min-w-0 flex-wrap items-center gap-1.5">
              <label className="inline-flex items-center gap-1 text-2xs text-wb-text-secondary select-none cursor-pointer whitespace-nowrap">
                <input
                  type="checkbox"
                  checked={scheduleEnabled}
                  onChange={(e) => setScheduleEnabled(e.target.checked)}
                  className="w-3 h-3 accent-current"
                />
                <span>定时发布</span>
              </label>
              {scheduleEnabled && (
                <input
                  type="datetime-local"
                  value={scheduledAt}
                  min={new Date(Date.now() + 60_000).toISOString().slice(0, 16)}
                  onChange={(e) => setScheduledAt(e.target.value)}
                  className="h-8 px-2 rounded-lg bg-wb-bg-subtle border border-wb-border-subtle text-2xs text-wb-text-primary focus:outline-none focus:border-wb-border-strong"
                />
              )}
            </div>
            )}

            {albumFailed > 0 && <button type="button" onClick={() => {
              document.getElementById('editor-album-upload-failure')?.focus({ preventScroll: true });
              document.getElementById('editor-album-upload-failure')?.scrollIntoView({ block: 'center' });
            }} className="min-h-9 rounded-lg px-2 text-xs font-medium text-red-600" title="跳到失败的相册图片">
              {albumFailed} 张图片失败 · 去处理
            </button>}
            {/* 发布 / 定时发布 */}
            <button
              type="submit"
              aria-busy={submitting || coverUploading || inlineUploading > 0 || albumTasks.length > albumFailed}
              disabled={submitting || coverUploading || inlineUploading > 0 || albumTasks.length > 0}
              className="wb-pressable inline-flex items-center gap-1.5 px-5 py-1.5 rounded-capsule bg-wb-text-primary text-wb-bg-page text-xs font-semibold hover:opacity-90 disabled:opacity-50 shadow-sm whitespace-nowrap shrink-0"
            >
              {submitting || coverUploading || inlineUploading > 0 || albumTasks.length > albumFailed
                ? <span aria-hidden="true" className="w-3.5 h-3.5 shrink-0 rounded-full border-2 border-current border-t-transparent animate-spin" />
                : <Send className="w-3.5 h-3.5 shrink-0" />}
              <span className="whitespace-nowrap">
                {coverUploading || inlineUploading > 0 ? '图片上传中…' : albumTasks.length > 0
                  ? albumFailed && albumFailed === albumTasks.length ? '有图片待处理' : `图片上传中 ${albumImages.length}/${albumImages.length + albumTasks.length - albumFailed}`
                  : submitting
                  ? '提交中...'
                  : scheduleEnabled && !isShareCategory
                  ? '定时发布'
                  : '立即发布'}
              </span>
            </button>
          </div>
        </header>

        <section className="min-w-0 space-y-4 rounded-2xl border border-wb-border-subtle bg-wb-bg-surface p-4 shadow-sm sm:p-6" aria-label="文章内容">
        {isNewBookEntry && <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-wb-border-subtle bg-wb-bg-subtle px-3 py-2">
          <div className="min-w-0">
            <p className="text-sm font-semibold text-wb-text-primary">连续录入小说稿件</p>
            <p className="text-xs text-wb-text-secondary">{batchTarget?.kind === 'chapter'
              ? '拆成独立章节草稿，不会覆盖正在编辑的章节。'
              : batchTarget?.kind === 'short' ? '支持多篇短篇，先拆分预览，再存草稿。'
              : book.kind === 'long' ? '创建长篇后，可在「继续连载」里一次录入多章。' : '先选一本连载中的作品，再批量录入。'}</p>
          </div>
          <button type="button" disabled={!batchTarget} className="min-h-10 rounded-lg border border-wb-border-subtle px-3 text-sm font-medium hover:bg-wb-bg-elevated disabled:opacity-50"
            onClick={() => { if (!user) onRequireAuth(); else setBatchOpen(true); }}>批量粘贴</button>
        </div>}
        <div>
          <label htmlFor="article-editor-title" className="text-xs font-semibold text-wb-text-secondary">
            {linkedBookId ? '作品或章节标题' : isShareCategory ? (book.kind === 'short' ? '作品名' : '章节标题') : '文章标题'}
          </label>
          <input
            id="article-editor-title"
            type="text"
            value={title}
            onChange={(e) => saveToLocal(e.target.value, contentMd, categoryId, e.target.value.trim().length > 0)}
            placeholder={isShareCategory ? (book.kind === 'short' ? '输入作品名' : '输入章节标题') : effectiveMode === 'daily' ? '输入日报主标题' : '输入文章标题'}
            className="mt-1 w-full border-b border-wb-border-subtle bg-transparent py-2 text-2xl font-semibold tracking-tight text-wb-text-primary placeholder:text-wb-text-muted focus:border-wb-border-strong focus:outline-none sm:text-3xl"
          />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-wb-text-muted">
          <span>{userEditedTitle ? '已设置自定义标题' : '留空时从正文提取标题'}</span>
          <button
            type="button"
            onClick={() => {
              const auto = extractTitleFromContent(contentMd, effectiveMode === 'daily');
              if (auto) {
                saveToLocal(auto, contentMd, categoryId, true);
                toast.info('已从正文提取标题');
              } else {
                toast.info('正文中未检测到小标题或核心条目，请在正文输入内容');
              }
            }}
            className="text-wb-text-muted hover:text-wb-text-primary text-2xs inline-flex items-center gap-1 transition-colors px-2 py-0.5 rounded-md hover:bg-wb-bg-subtle border border-wb-border-subtle"
          >
            <Sparkles className="w-3 h-3 text-wb-warn" />
            <span>从正文重新提取标题</span>
          </button>
        </div>

        {/* 技术话题标签选择器 (Tags Picker) */}
        <div className="space-y-2 py-1">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-xs text-wb-text-muted font-medium flex items-center gap-1">
              <Tag className="w-3.5 h-3.5" />
              <span>话题标签:</span>
            </span>

            {/* 当前已选标签 */}
            {tags.map((t) => (
              <span
                key={t}
                className="inline-flex items-center gap-1 text-xs font-mono px-2.5 py-0.5 rounded-capsule bg-wb-text-primary text-wb-bg-page font-semibold shadow-sm"
              >
                #{t}
                <button
                  type="button"
                  onClick={() => setTags((prev) => prev.filter((item) => item !== t))}
                  className="hover:opacity-75 text-3xs ml-0.5"
                  title="移除标签"
                >
                  ✕
                </button>
              </span>
            ))}

            {/* 输入自定义标签 */}
            <div className="inline-flex items-center gap-1">
              <input
                type="text"
                value={tagInput}
                onChange={(e) => setTagInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    const val = tagInput.trim().replace(/^#/, '');
                    if (val && !tags.includes(val) && tags.length < 5) {
                      setTags((prev) => [...prev, val]);
                      setTagInput('');
                    }
                  }
                }}
                placeholder="回车添加标签..."
                className="h-7 w-28 px-2 text-xs bg-wb-bg-subtle border border-wb-border-subtle rounded-capsule text-wb-text-primary placeholder:text-wb-text-muted focus:outline-none focus:border-wb-border-strong font-mono"
              />
            </div>
          </div>

          {/* 常用预设快捷标签 */}
          <div className="flex items-center gap-1.5 flex-wrap text-2xs">
            <span className="text-wb-text-muted">推荐标签:</span>
            {['AI', 'Rust', 'Go', '架构设计', '性能调优', '前端', '云原生', 'Docker', 'Linux', 'Python'].map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => {
                  if (!tags.includes(preset) && tags.length < 5) {
                    setTags((prev) => [...prev, preset]);
                  }
                }}
                disabled={tags.includes(preset)}
                className={`px-2 py-0.5 rounded-md font-mono transition-colors ${
                  tags.includes(preset)
                    ? 'bg-wb-bg-subtle/40 text-wb-text-muted cursor-not-allowed'
                    : 'bg-wb-bg-subtle hover:bg-wb-border-subtle text-wb-text-secondary hover:text-wb-text-primary border border-wb-border-subtle'
                }`}
              >
                +{preset}
              </button>
            ))}
          </div>
        </div>

        <section className="rounded-2xl border border-wb-border-subtle bg-wb-bg-elevated shadow-sm" aria-label="正文编辑器"
          onKeyDown={(event) => {
            if ((event.ctrlKey || event.metaKey) && event.key === 'Enter' && !event.nativeEvent.isComposing) {
              event.preventDefault();
              void handleSubmit(event);
            }
          }}>
          <div className="relative flex flex-wrap items-center justify-between gap-2 rounded-t-2xl border-b border-wb-border-subtle bg-wb-bg-surface px-3 py-2.5">
            <div className={editorTabs} role="group" aria-label="编辑模式">
              <button type="button" className={editorTab} aria-pressed={editorMode === 'markdown'} disabled={inlineUploading > 0} onClick={() => switchEditorMode('markdown')}>
                <Code className="h-3.5 w-3.5" /> Markdown
              </button>
              <button type="button" className={editorTab} aria-pressed={editorMode === 'rich'} disabled={inlineUploading > 0} onClick={() => switchEditorMode('rich')}>
                <FileText className="h-3.5 w-3.5" /> 富文本
              </button>
            </div>
            <details ref={insertMenuRef} className="sm:relative" onBlur={(event) => {
              if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false;
            }} onKeyDown={(event) => {
              if (event.key === 'Escape' && event.currentTarget.open) {
                event.currentTarget.open = false;
                event.currentTarget.querySelector('summary')?.focus();
              }
            }}>
              <summary className="flex min-h-9 cursor-pointer list-none items-center gap-1.5 rounded-lg border border-wb-border-subtle bg-wb-bg-elevated px-2.5 text-xs font-medium text-wb-text-primary hover:bg-wb-bg-subtle [&::-webkit-details-marker]:hidden">
                <FileText className="h-3.5 w-3.5" /> 写作模板 <ChevronDown className="h-3 w-3" />
              </summary>
              <div className="wb-menu-panel wb-menu-below absolute end-3 top-full z-20 mt-1 max-h-[60vh] w-60 max-w-[calc(100%_-_1.5rem)] overflow-y-auto rounded-xl border border-wb-border-subtle bg-wb-bg-elevated p-1.5 shadow-lg sm:end-0 sm:max-w-none">
                {(isSuperAdmin && postType === 'news' ? [dailyTemplate, ...articleTemplates] : articleTemplates).map(({ label, description, markdown }) => (
                  <button type="button" key={label} className="block w-full rounded-lg px-2.5 py-2 text-left text-xs hover:bg-wb-bg-subtle"
                    onClick={() => insertArticleBlock(markdown)}>
                    <span className="font-medium text-wb-text-primary">{label}</span>
                    <span className="mt-0.5 block text-wb-text-muted">{description}</span>
                  </button>
                ))}
              </div>
            </details>
            {editorMode === 'markdown' && <div className={editorTabs} role="group" aria-label="Markdown 视图">
              {editorViews.map(({ id, label, Icon }) => (
                <button key={id} type="button" className={editorTab} aria-pressed={viewMode === id} onClick={() => setViewMode(id)}>
                  <Icon className="h-3.5 w-3.5" /> {label}
                </button>
              ))}
            </div>}
          </div>
          {editorMode === 'rich' ? (
            <Suspense fallback={<p className="wb-author-pane-body p-6 text-sm text-wb-text-muted" role="status">正在载入富文本编辑器…</p>}>
              <RichTextEditor key={documentRevision.current} value={contentMd} onChange={(markdown) => saveToLocal(title, markdown, categoryId)} uploadImage={uploadInlineImage} />
            </Suspense>
          ) : (
            <>
              {viewMode !== 'preview' && (
                <div className="wb-author-toolbar relative" role="group" aria-label="Markdown 工具">
                  <button
                    type="button"
                    onClick={() => insertMarkdown('**', '**', '加粗文本')}
                    title="粗体"
                    className="wb-author-tool"
                  >
                    <Bold className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => insertMarkdown('*', '*', '斜体文本')}
                    title="斜体"
                    className="wb-author-tool"
                  >
                    <Italic className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => insertMarkdown('\n## ', '', '二级标题')}
                    title="标题"
                    className="wb-author-tool"
                  >
                    <Heading2 className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => insertMarkdown('\n> ', '', '引用文案')}
                    title="引用"
                    className="wb-author-tool"
                  >
                    <Quote className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => insertMarkdown('`', '`', 'code')}
                    title="行内代码"
                    className="wb-author-tool"
                  >
                    <Code className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => insertMarkdown('\n```python\n# 示例代码\n', '\n```\n', '')}
                    title="代码块"
                    className="wb-author-tool font-mono text-xs"
                  >
                    {'```'}
                  </button>
                  <span className="wb-author-tool-divider" />
                  <button
                    type="button"
                    onClick={() => insertMarkdown('\n- ', '', '列表项')}
                    title="无序列表"
                    className="wb-author-tool"
                  >
                    <List className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => insertMarkdown('\n- [ ] ', '', '待办任务')}
                    title="任务清单"
                    className="wb-author-tool"
                  >
                    <CheckSquare className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => insertMarkdown('[', '](https://example.com)', '链接描述')}
                    title="超链接"
                    className="wb-author-tool"
                  >
                    <LinkIcon className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      insertMarkdown(
                        '\n| 模块 | 说明 | 内存 |\n|---|---|---|\n| FastAPI | 核心 API 服务 | ~180MB |\n| SQLite | 本地轻量化存储 | 零内存 |\n'
                      )
                    }
                    title="表格"
                    className="wb-author-tool"
                  >
                    <TableIcon className="w-3.5 h-3.5" />
                  </button>
                  <span className="wb-author-tool-divider" />
                  <label className="cursor-pointer text-xs">
                    <ImageIcon className="w-3.5 h-3.5" />
                    <span>插图</span>
                    <input type="file" accept="image/*" onChange={handleUploadImage} className="hidden" />
                  </label>
                  <EmojiToolbarButton onInsert={(text) => insertMarkdown(text)} />
                </div>
              )}
              <div ref={paneMotion} className="wb-author-panes" data-view={viewMode}>
                <div className="wb-author-pane min-w-0" hidden={viewMode === 'preview'}>
                  <div className="border-b border-wb-border-subtle px-4 py-2 text-xs font-medium text-wb-text-secondary">Markdown 源码</div>
                  <textarea
                    ref={textareaRef}
                    value={contentMd}
                    aria-label="Markdown 正文"
                    spellCheck={false}
                    onChange={(e) => saveToLocal(title, e.target.value, categoryId)}
                    onKeyDown={(e) => {
                      if ((!e.ctrlKey && !e.metaKey) || e.nativeEvent.isComposing) return;
                      const shortcut = e.key.toLowerCase();
                      if (shortcut === 'b') { e.preventDefault(); insertMarkdown('**', '**', '加粗文本'); }
                      if (shortcut === 'i') { e.preventDefault(); insertMarkdown('*', '*', '斜体文本'); }
                      if (shortcut === 'k') { e.preventDefault(); insertMarkdown('[', '](https://)', '链接描述'); }
                    }}
                    onPaste={handlePaste}
                    onDrop={handleDrop}
                    onDragOver={(e) => { if (e.dataTransfer.types.includes('Files')) e.preventDefault(); }}
                    placeholder="从这里开始写作，或插入一个模板…"
                    className="wb-author-pane-body block w-full resize-none bg-transparent px-4 py-5 font-mono text-base leading-7 text-wb-text-primary outline-none placeholder:text-wb-text-muted focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-wb-border-strong md:px-6 md:text-sm"
                  />
                </div>
                {viewMode !== 'edit' && (
                  <div className="wb-author-pane min-w-0 bg-wb-bg-surface">
                    <div className="border-b border-wb-border-subtle px-4 py-2 text-xs font-medium text-wb-text-secondary">实时预览</div>
                    <MarkdownPreview title={previewTitle} markdown={previewMarkdown} />
                  </div>
                )}
              </div>
            </>
          )}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-b-2xl border-t border-wb-border-subtle bg-wb-bg-surface px-4 py-2.5 text-xs text-wb-text-muted">
            <span role="status">{inlineUploading ? '正在上传正文图片…' : `${charCount} 字符 · 预计阅读 ${estimatedMinutes} 分钟`}</span>
            <span className="hidden sm:inline"><kbd className="font-mono">Ctrl / ⌘ + Enter</kbd> 快捷发布</span>
          </div>
        </section>
        </section>

        <aside className="min-w-0 space-y-4 rounded-2xl border border-wb-border-subtle bg-wb-bg-surface p-4 shadow-sm sm:p-5" aria-labelledby="article-publish-settings">
          <h2 id="article-publish-settings" className="scroll-mt-20 text-base font-semibold text-wb-text-primary">发布设置</h2>
          <div className="space-y-2">
            {/* 九宫格相册：最多 10 张，可拖动排序（朋友圈式发图） */}
            <div>
              <div className="mb-2 flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
                <span className="flex min-w-0 flex-wrap items-center gap-1.5 text-xs font-semibold text-wb-text-primary">
                  <Images className="w-3.5 h-3.5 text-wb-brand" />
                  图片相册
                  <span className="text-3xs font-normal text-wb-text-muted">
                    {albumImages.length + albumTasks.length}/{ALBUM_LIMIT}
                  </span>
                  {albumQuota && (
                    <span
                      className={`text-3xs font-mono px-1.5 py-0.5 rounded-md border ${
                        albumQuota.remaining <= 0
                          ? 'text-wb-danger border-wb-danger/30 bg-wb-danger/10'
                          : 'text-wb-text-muted border-wb-border-subtle bg-wb-bg-subtle'
                      }`}
                      title="九宫格帖子（相册 ≥2 张）每人每周 3 次，每周一自动重置"
                    >
                      九宫格 {albumQuota.used}/{albumQuota.limit}
                    </span>
                  )}
                  {albumUploading && (
                    <span className="inline-flex items-center gap-1 text-3xs text-wb-brand font-mono">
                      <span className="w-3 h-3 border-2 border-wb-brand border-t-transparent rounded-full animate-spin" />
                      压缩上传 {albumImages.length}/{albumImages.length + albumTasks.length}
                    </span>
                  )}
                </span>
                {albumImages.length >= 2 && (
                  <button
                    type="button"
                    onClick={() => toast.success('已整理为九宫格，发布后会按此顺序展示')}
                    className="text-2xs font-semibold text-wb-brand hover:underline"
                  >
                    一键设置九宫格
                  </button>
                )}
              </div>

              <div className="grid grid-cols-3 gap-2 sm:grid-cols-5 xl:grid-cols-3">
                {albumImages.map((url, idx) => (
                  <div
                    key={`${url}-${idx}`}
                    draggable
                    onDragStart={(e) => e.dataTransfer.setData('text/plain', String(idx))}
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={(e) => {
                      e.preventDefault();
                      const from = Number(e.dataTransfer.getData('text/plain'));
                      if (!Number.isNaN(from)) moveAlbumImage(from, idx);
                    }}
                    className="relative aspect-square rounded-xl overflow-hidden border border-wb-border-subtle group cursor-move"
                  >
                    <img loading="lazy" decoding="async" src={url} alt="" className="w-full h-full object-cover" />
                    <span className="absolute left-1 top-1 px-1.5 py-0.5 rounded-md bg-black/55 text-white text-3xs font-mono">
                      {idx + 1}
                    </span>
                    <button
                      type="button"
                      onClick={() => setAlbumImages((prev) => prev.filter((_, i) => i !== idx))}
                      className="absolute right-1 top-1 w-5 h-5 rounded-full bg-black/55 text-white flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity"
                      title="移除这张"
                    >
                      <X className="w-3 h-3" />
                    </button>
                    <div className="absolute inset-x-0 bottom-0 flex justify-between px-1 pb-1 opacity-0 group-hover:opacity-100 transition-opacity">
                      <button
                        type="button"
                        onClick={() => moveAlbumImage(idx, idx - 1)}
                        className="w-5 h-5 rounded-full bg-black/55 text-white flex items-center justify-center"
                        title="前移"
                      >
                        <ChevronLeft className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => moveAlbumImage(idx, idx + 1)}
                        className="w-5 h-5 rounded-full bg-black/55 text-white flex items-center justify-center"
                        title="后移"
                      >
                        <ChevronRight className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                ))}

                {albumFailed > 0 && <p className="col-span-full text-xs text-red-600" tabIndex={-1} id="editor-album-upload-failure">
                  请重试或移除下方失败的图片，再继续发布。
                </p>}
                {/* 上传中的占位：先出本地预览，再显示压缩/上传状态 */}
                {albumTasks.map((task) => (
                  <div
                    key={task.id}
                    className="relative aspect-square rounded-xl overflow-hidden border border-dashed border-wb-border-strong"
                  >
                    <img loading="lazy" decoding="async" src={task.preview} alt="" className="w-full h-full object-cover opacity-35" />
                    {task.status === 'error' ? (
                      <div className="absolute inset-0 flex flex-col items-center justify-center gap-1.5 bg-black/65">
                        <span className="text-3xs text-white font-semibold">上传失败</span>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => retryAlbumTask(task.id)}
                            className="px-1.5 py-0.5 rounded-md bg-white/90 text-wb-text-primary text-3xs font-semibold"
                          >
                            重试
                          </button>
                          <button
                            type="button"
                            onClick={() => removeAlbumTask(task.id)}
                            className="px-1.5 py-0.5 rounded-md bg-black/60 text-white text-3xs font-semibold border border-white/30"
                          >
                            移除
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="absolute inset-0 flex flex-col items-center justify-center gap-1 bg-black/35">
                        <span className="w-5 h-5 border-2 border-white/85 border-t-transparent rounded-full animate-spin" />
                        <span className="text-3xs text-white font-mono">
                          {task.status === 'compress' ? '压缩中' : `上传中 ${task.percent ?? 0}%`}
                        </span>
                      </div>
                    )}
                  </div>
                ))}

                {albumImages.length + albumTasks.length < ALBUM_LIMIT && (
                  <label
                    className={`aspect-square rounded-xl border-2 border-dashed border-wb-border-subtle flex flex-col items-center justify-center gap-1 cursor-pointer hover:border-wb-border-strong transition-colors ${
                      albumImages.length + albumTasks.length >= ALBUM_LIMIT ? 'opacity-60 pointer-events-none' : ''
                    }`}
                    title="添加图片（可多选，最多 10 张）"
                  >
                    {albumUploading ? (
                      <span className="w-4 h-4 border-2 border-wb-text-muted border-t-transparent rounded-full animate-spin" />
                    ) : (
                      <Plus className="w-4 h-4 text-wb-text-muted" />
                    )}
                    <span className="text-3xs text-wb-text-muted">
                      {albumUploading ? '上传中' : '添加'}
                    </span>
                    <input
                      type="file"
                      accept="image/*"
                      multiple
                      className="hidden"
                      onChange={(e) => {
                        // 必须先复制成数组：清空 value 会把 FileList 一起清掉，
                        // 这就是之前"点了没反应"的原因
                        const picked = Array.from(e.target.files || []);
                        e.target.value = '';
                        if (picked.length) uploadAlbumFiles(picked);
                      }}
                    />
                  </label>
                )}
              </div>

              <p className="text-3xs text-wb-text-muted mt-1.5">
                拖动图片可调整顺序 · 发布后按九宫格展示（1 张大图，2–4 张两列，5 张以上三列）
              </p>
            </div>

        </div>

        {/* 进阶配置栏 (统一采用符合黑白钛灰工业主题的 CustomDropdown) */}
        <div className="grid grid-cols-1 gap-4 border-t border-wb-border-subtle pt-4 text-xs sm:grid-cols-2 xl:grid-cols-1">
          {/* 1. 所属板块分类 (与首页分类严格对齐) */}
          <CustomDropdown
            label="所属板块分类"
            value={categoryId}
            disabled={Boolean(linkedBookId)}
            onChange={(val) => {
              setCategoryId(val);
              saveToLocal(title, contentMd, val);
            }}
            options={categoryOptions}
            icon={<Tag className="w-3.5 h-3.5" />}
          />

          {linkedBookId && <p className="col-span-full">重新发布后，正文会回到原作品。</p>}
          {isNewBookEntry && (
            <div className="col-span-full space-y-3 rounded-2xl border border-wb-border-subtle bg-wb-bg-subtle/60 p-3">
              <fieldset className="space-y-2">
                <legend className="text-xs font-semibold text-wb-text-primary">作品类型</legend>
                <div className="flex gap-2">
                  {(['short', 'long'] as const).map(kind => (
                    <button key={kind} type="button" className={editorTab}
                      aria-pressed={kind === 'short' ? book.kind === 'short' : book.kind !== 'short'}
                      onClick={() => setBook(previous => ({ ...previous, kind }))}>
                      {kind === 'short' ? '短篇' : '长篇'}
                    </button>
                  ))}
                </div>
              </fieldset>
              {book.kind !== 'short' && (
                <label className="block space-y-1">
                  <span>长篇发布方式</span>
                  <CustomDropdown ariaLabel="长篇发布方式" value={book.kind}
                    onChange={kind => setBook(previous => ({ ...previous, kind }))}
                    options={[{ value: 'long', label: '创建新作品' }, { value: 'chapter', label: '继续连载' }]} />
                </label>
              )}
              {book.kind === 'chapter' ? (
                <div className="space-y-2">
                  <label className="block space-y-1">
                    <span>选择要续写的作品</span>
                    <CustomDropdown ariaLabel="选择要续写的作品" value={book.book_id || ''} disabled={bookListStatus !== 'loaded'}
                      onChange={id => setBook(previous => ({ ...previous, book_id: id || undefined }))}
                      options={[{ value: '', label: bookListStatus === 'loading' ? '正在加载作品…' : '选择长篇作品' },
                        ...myBooks.map(item => ({ value: item.id, label: item.title + (item.completed ? '（已完结）' : ''), disabled: item.completed }))]} />
                  </label>
                  {bookListStatus === 'error' && <button type="button" onClick={() => retryBookList(value => value + 1)}>加载失败，点击重试</button>}
                  {bookListStatus === 'loaded' && !myBooks.some(item => !item.completed) && <p>你还没有连载中的长篇，可以先创建一本。</p>}
                  {chosenBook && <p>{chosenBook.completed ? '请先到作品页恢复连载。' : chapterTitle(chosenBook.next_chapter, title.trim() || '待填写标题')}</p>}
                </div>
              ) : (
                <>
                  {book.kind === 'long' && <label className="block space-y-1">
                    <span>书名</span>
                    <input className={bookField} maxLength={100} value={book.title}
                      onChange={event => setBook(previous => ({ ...previous, title: event.target.value }))} />
                  </label>}
                  <label className="block space-y-1">
                    <span>作品简介（可选）</span>
                    <textarea className={bookField} rows={3} maxLength={500} value={book.description}
                      onChange={event => setBook(previous => ({ ...previous, description: event.target.value }))} />
                  </label>
                  <BookCoverField key={documentRevision.current} value={book.cover_image}
                    disabled={submitting} onBusyChange={setCoverUploading}
                    onCommit={(url, signal) => {
                      if (!signal.aborted) setBook(previous => ({ ...previous, cover_image: url }));
                    }} />
                </>
              )}
            </div>
          )}

          <CustomDropdown
            label="文章说明"
            value={declaration}
            onChange={updateDeclaration}
            options={[
              { value: '', label: '不添加说明' },
              { value: 'original', label: '原创' },
              { value: 'repost', label: '转载' },
              { value: 'ai_assisted', label: 'AI 辅助' },
            ]}
            icon={<FileText aria-hidden="true" className="h-3.5 w-3.5" />}
          />

          {/* 问答广场：悬赏与名额说明（仅该板块显示，写帖流程与其它板块完全一致） */}
          {isQaCategory && (
            <div className="col-span-full p-3 rounded-2xl bg-wb-warn/10 border border-wb-warn/25 space-y-1.5">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-2xs font-bold text-wb-text-primary">问答广场 · 悬赏提问</span>
                <span className="text-3xs px-2 py-0.5 rounded-capsule bg-wb-warn/20 text-wb-warn font-semibold">
                  系统悬赏 {qaQuota?.bounty ?? 10} 经验
                </span>
              </div>
              <p className="text-3xs text-wb-text-secondary leading-relaxed">
                悬赏由系统经验池发放，<b>不消耗你的经验</b>。发布后进入 7 天采纳期，
                可勾选 1~{qaQuota?.max_accepted ?? 5} 个回答平分悬赏（除不尽向下取整，零头归系统积分池）；
                超时未采纳自动标记「已过期」并原路退回。你不能回答自己的问题，每位用户对同一问题只能回答一次。
              </p>
              <p className="text-3xs text-wb-text-muted">
                今日提问名额：{qaQuota?.quota?.unlimited ? '管理员不限次数'
                  : `${qaQuota?.quota?.used ?? 0} / ${qaQuota?.quota?.limit ?? 1}（剩余 ${qaQuota?.quota?.remaining ?? 1}）`}
                {qaQuota?.quota?.exchange_cost ? ` · 可用 ${qaQuota.quota.exchange_cost} 经验兑换额外次数` : ''}
              </p>
            </div>
          )}

          {/* 好文分享：文章来源与承诺书（仅该板块显示） */}
          {isNewBookEntry && (
            <div className="col-span-full p-3 rounded-2xl bg-wb-bg-subtle/60 border border-wb-border-subtle space-y-3">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <span className="text-2xs font-semibold text-wb-text-primary">文章来源</span>
                <div className="inline-flex items-center p-0.5 rounded-capsule bg-wb-bg-surface border border-wb-border-subtle">
                  {([['original', '原创'], ['repost', '转载']] as const).map(([k, label]) => (
                    <button key={k} type="button" onClick={() => setSourceType(k)}
                      className={`wb-pressable px-3 py-1 rounded-capsule text-2xs transition-all ${
                        sourceType === k ? 'bg-wb-text-primary text-wb-bg-page font-semibold' : 'text-wb-text-secondary hover:text-wb-text-primary'
                      }`}>{label}</button>
                  ))}
                </div>
              </div>
              {sourceType === 'repost' && (
                <input
                  value={sourceNote}
                  onChange={(e) => setSourceNote(e.target.value.slice(0, 500))}
                  placeholder="请注明文章来源（链接或出处），必填"
                  maxLength={500}
                  className="w-full h-9 px-3 rounded-xl bg-wb-bg-surface border border-wb-border-subtle text-2xs text-wb-text-primary focus:outline-none focus:border-wb-border-strong"
                />
              )}
              {sourceType && (
                <label className="flex items-start gap-2 cursor-pointer select-none">
                  <input type="checkbox" checked={sourceAck} onChange={(e) => setSourceAck(e.target.checked)}
                    className="mt-0.5 w-3.5 h-3.5 accent-current" />
                  <span className="text-3xs leading-relaxed text-wb-text-secondary">
                    我已知晓：本文内容由我自行发布并承担全部责任，因转载/引用引发的版权或法律问题与本站无关。
                  </span>
                </label>
              )}
              {sourceType && !sourceAck && (
                <p className="text-3xs text-wb-warn">需勾选「我已知晓」承诺书后才能发布</p>
              )}
            </div>
          )}

          {/* 2. 评论区权限策略 */}
          <CustomDropdown
            label="评论区权限"
            value={commentPolicy}
            onChange={(val) => setCommentPolicy(val)}
            options={commentOptions}
            icon={<MessageSquare className="w-3.5 h-3.5" />}
          />

          {/* 3. 专栏分类 (仅管理员可选早报) */}
          {isSuperAdmin && (
            <CustomDropdown
              label="内容专栏类型"
              value={postType}
              onChange={(val) => setPostType(val)}
              options={postTypeOptions}
              icon={<ShieldCheck className="w-3.5 h-3.5" />}
            />
          )}
        </div>

        {/* 附加投票控制 */}
        <div ref={pollSection} className="pt-2 border-t border-wb-border-subtle space-y-3">
          <label className="flex items-center gap-2 cursor-pointer select-none text-xs font-semibold text-wb-text-secondary">
            <input
              type="checkbox"
              checked={enablePoll}
              onChange={(e) => {
                measurePoll(pollSection.current);
                setEnablePoll(e.target.checked);
              }}
              className="rounded border-wb-border-strong text-wb-text-primary focus:ring-0"
            />
            <BarChart2 className="w-4 h-4 text-wb-text-muted" />
            <span>发起附加投票</span>
          </label>

          {enablePoll && (
            <div className="p-4 rounded-2xl bg-wb-bg-subtle border border-wb-border-subtle space-y-3 animate-fade-in text-xs">
              <label className="block text-xs">发布后投票时长（天）
                <input type="number" min={1} max={365} className="ml-2 w-20 rounded border p-1 bg-wb-bg-page" value={pollDays}
                  onChange={ev => setPollDays(Math.min(365, Math.max(1, Math.trunc(Number(ev.target.value) || 1))))} />
              </label>
              {scheduleEnabled && !isShareCategory && scheduledAt && <p className="text-xs text-wb-text-secondary">
                预计 {new Date(scheduledAt).toLocaleString()} 开放，{new Date(new Date(scheduledAt).getTime() + pollDays * 86400000).toLocaleString()} 截止。以实际发布时间为准。
              </p>}
              <input
                type="text"
                value={pollTitle}
                maxLength={200}
                onChange={(e) => setPollTitle(e.target.value)}
                placeholder="投票主题 (如: 下个版本最期待什么功能？)"
                className="w-full px-3 py-2 bg-wb-bg-surface border border-wb-border-subtle rounded-xl text-wb-text-primary focus:outline-none"
              />
              <label className="flex items-center gap-2 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={pollIsMultiple}
                  onChange={(e) => setPollIsMultiple(e.target.checked)}
                  className="rounded border-wb-border-strong text-wb-text-primary focus:ring-0"
                />
                <span className="text-wb-text-secondary">允许多选</span>
                {pollIsMultiple && (
                  <span className="inline-flex items-center gap-1 ml-2">
                    <span className="text-wb-text-muted">最多可选</span>
                    <input
                      type="number"
                      min={2}
                      max={8}
                      value={pollMaxChoices}
                      onChange={(e) => setPollMaxChoices(parseInt(e.target.value, 10) || 2)}
                      className="w-14 px-2 py-0.5 bg-wb-bg-surface border border-wb-border-subtle rounded-lg text-wb-text-primary focus:outline-none"
                    />
                    <span className="text-wb-text-muted">项</span>
                  </span>
                )}
              </label>
              <div className="space-y-2">
                {pollOptions.map((opt, idx) => (
                  <div key={idx} className="flex items-center gap-2">
                    <input
                      type="text"
                      ref={node => { optionInputs.current[idx] = node; }}
                      id={pollRowPrefix + '-option-' + idx}
                      aria-label={'投票选项 ' + (idx + 1)}
                      value={opt}
                      maxLength={100}
                      onChange={(e) => {
                        const next = [...pollOptions];
                        next[idx] = e.target.value;
                        setPollOptions(next);
                      }}
                      placeholder={`选项 ${idx + 1}`}
                      className="min-w-0 flex-1 px-3 py-1.5 bg-wb-bg-surface border border-wb-border-subtle rounded-xl text-wb-text-primary focus:border-wb-brand focus:outline-none"
                    />
                    {pollOptions.length > 2 && (
                      <button
                        type="button"
                        aria-label={'删除选项 ' + (idx + 1)}
                        onClick={() => changeOptionCount(idx)}
                        className="wb-icon-action shrink-0 rounded-lg text-wb-text-muted hover:text-wb-danger"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                ))}
              </div>

              {pollOptions.length < 8 && (
                <button
                  type="button"
                  onClick={() => changeOptionCount()}
                  className="inline-flex items-center gap-1 text-2xs font-medium text-wb-text-secondary hover:text-wb-text-primary"
                >
                  <Plus className="w-3 h-3" /> 添加更多选项
                </button>
              )}
            </div>
          )}
        </div>
        </aside>
      </form>

      {batchOpen && batchTarget && user?.id && shareCategoryId && (
        <NovelBatchModal key={user.id + ':' + (batchTarget.kind === 'chapter' ? batchTarget.bookId : 'short')}
          owner={user.id} target={batchTarget} categoryId={shareCategoryId}
          onSaved={() => { void fetchCloudDrafts(); }}
          onClose={() => setBatchOpen(false)}
        />
      )}
      {/* 创作者多草稿箱工作台弹窗 */}
      <DraftManagerModal
        isOpen={isDraftModalOpen}
        onClose={() => setIsDraftModalOpen(false)}
        drafts={multiDrafts}
        currentDraftId={currentDraftId}
        onLoadDraft={handleLoadDraft}
        onDeleteDraft={handleDeleteDraft}
        onClearAllDrafts={handleClearAllDrafts}
        onUpdateCurrentDraft={handleUpdateCurrentDraft}
        onSaveCurrentAsNewDraft={handleSaveCurrentAsNewDraft}
        canSaveCurrent={Boolean(title.trim() || contentMd.trim() || hasPollText)}
      />
    </div>
  );
};
