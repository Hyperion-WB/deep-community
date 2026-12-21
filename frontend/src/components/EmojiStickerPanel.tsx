import { useConfirm } from './ConfirmModal';
import React, { startTransition, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowDown, ArrowUp, Check, ChevronDown, ChevronRight, GripVertical, ImagePlus, Loader2, Pencil, Plus, Settings2, Smile, Trash2, X } from 'lucide-react';
import { apiClient, formatApiErrorDetail, UPLOAD_TIMEOUT } from '../api/client';
import { useOverlayEscape } from '../hooks/useDialogA11y';
import { useToast } from './Toast';
import { EMOJI_CATEGORIES } from './EmojiPicker';
import { SafeImage } from './SafeImage';

interface StickerItem {
  id: string;
  url: string;
  thumb_url: string;
  is_animated: boolean;
}

interface Props {
  isOpen: boolean;
  onClose: () => void;
  /** 触发面板的按钮：面板贴着它弹出，而不是飘在屏幕中间 */
  anchor?: HTMLElement | null;
  /** 选中 emoji：插入到文本框 */
  onSelectEmoji: (emoji: string) => void;
  /** 选中自定义表情：作为一张图发送 */
  onSelectSticker: (url: string) => void;
}

type Tab = 'emoji' | 'sticker' | 'official';

type OfficialSeries = { id: string; name: string; items: StickerItem[] };
type OfficialCatalog = { series: OfficialSeries[]; can_manage: boolean };
const OFFICIAL_API = '/stickers/official';
const EDIT_BUTTON = 'shrink-0 p-1.5 rounded-lg text-wb-text-secondary hover:bg-wb-bg-subtle disabled:opacity-30';
const RECENT_LIMIT = 10;
const FOOTER_BUTTON = 'h-9 min-w-0 rounded-xl border border-wb-border-strong text-2xs text-wb-text-secondary hover:bg-wb-bg-subtle disabled:opacity-50';
type StickerSource = 'sticker' | 'official';
type StickerPrefs = {
  showRecent: boolean;
  recent: Record<StickerSource, string[]>;
  mineOrder: string[];
  seriesOrder: string[];
  closedSeries: string[];
};

function stickerPrefsKey() {
  let owner = 'guest';
  try {
    const payload = localStorage.getItem('access_token')?.split('.')[1];
    if (payload) {
      const { sub } = JSON.parse(atob(payload.replace(/-/g, '+').replace(/_/g, '/')));
      if (typeof sub === 'string' && sub) owner = sub;
    }
  } catch { /* 使用匿名偏好 */ }
  return `wb:stickerPrefs:v1:${owner}`;
}

function readStickerPrefs(key: string): StickerPrefs {
  let saved: Partial<StickerPrefs> | null = null;
  try { saved = JSON.parse(localStorage.getItem(key) || 'null'); } catch { /* 使用默认值 */ }
  const ids = (value: unknown): string[] => Array.isArray(value)
    ? [...new Set(value.filter((id): id is string => typeof id === 'string'))] : [];
  return {
    showRecent: saved?.showRecent !== false,
    recent: {
      sticker: ids(saved?.recent?.sticker).slice(0, RECENT_LIMIT),
      official: ids(saved?.recent?.official).slice(0, RECENT_LIMIT),
    },
    mineOrder: ids(saved?.mineOrder),
    seriesOrder: ids(saved?.seriesOrder),
    closedSeries: ids(saved?.closedSeries),
  };
}

function orderItems<T extends { id: string }>(items: T[], order: string[], newFirst = false): T[] {
  const byId = new Map(items.map((item) => [item.id, item]));
  const ordered = order.flatMap((id) => {
    const item = byId.get(id);
    byId.delete(id);
    return item ? [item] : [];
  });
  return newFirst ? [...byId.values(), ...ordered] : [...ordered, ...byId.values()];
}

function StickerSwitch({ label, caption, checked, onToggle }: { label: string; caption?: string; checked: boolean; onToggle: () => void }) {
  return (
    <button type="button" role="switch" aria-checked={checked} aria-label={label} title={label}
      onClick={onToggle} className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg px-1.5 py-1.5 text-2xs text-wb-text-secondary hover:bg-wb-bg-subtle">
      {caption}
      <span aria-hidden="true" className={`relative h-3 w-6 rounded-full border border-wb-border-strong ${checked ? 'bg-wb-text-primary' : 'bg-wb-bg-subtle'}`}>
        <span className={`absolute left-0 top-px h-2 w-2 rounded-full transition-transform ${checked ? 'translate-x-3 bg-wb-bg-page' : 'translate-x-0.5 bg-wb-text-muted'}`} />
      </span>
    </button>
  );
}

/**
 * 统一的表情面板：常用表情、我的表情、官方表情。
 *
 * 用 createPortal 挂到 body，fixed 定位——评论输入框很窄，
 * 之前 absolute 展开会被卡片裁掉一半；挂在 body 上也避免了两份评论输入区各渲染一个面板。
 */
export const EmojiStickerPanel: React.FC<Props> = (props) => {
  const prefsKey = stickerPrefsKey();
  return <StickerPanel key={prefsKey} {...props} prefsKey={prefsKey} />;
};

const StickerPanel: React.FC<Props & { prefsKey: string }> = ({
  isOpen,
  onClose,
  anchor,
  onSelectEmoji,
  onSelectSticker,
  prefsKey,
}) => {
  const toast = useToast();
  const panelRef = useRef<HTMLDivElement | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);

  // 贴着触发按钮定位：优先显示在按钮上方，空间不足则落到下方，
  // 并夹在视口内，避免在小屏上被裁掉
  const [pos, setPos] = useState<{ top: number; left: number; above: boolean; origin: number } | null>(null);

  const reposition = useCallback(() => {
    const width = panelRef.current?.offsetWidth || Math.min(window.innerWidth - 16, 416);

    // 没有锚点（例如评论输入区直接把面板挂在按钮上）时，
    // 回退到「视口下方居中」，保证面板一定可见，而不是跑到屏幕外
    if (!anchor) {
      const height = panelRef.current?.offsetHeight || 360;
      const left = Math.max(8, (window.innerWidth - width) / 2);
      const top = Math.max(8, window.innerHeight - height - 140);
      const origin = width / 2;
      setPos(prev => prev && prev.left === left && prev.top === top && prev.origin === origin && prev.above
        ? prev : { left, top, above: true, origin });
      return;
    }

    const rect = anchor.getBoundingClientRect();
    const height = panelRef.current?.offsetHeight || 360;
    const margin = 8;

    let left = rect.left;
    left = Math.min(Math.max(margin, left), Math.max(margin, window.innerWidth - width - margin));

    let top = rect.top - height - 10;
    if (top < margin) top = rect.bottom + 10;
    top = Math.min(Math.max(margin, top), Math.max(margin, window.innerHeight - height - margin));

    const above = top + height / 2 <= rect.top + rect.height / 2;
    const origin = Math.max(0, Math.min(width, rect.left + rect.width / 2 - left));
    setPos(prev => prev && prev.left === left && prev.top === top && prev.origin === origin && prev.above === above
      ? prev : { top, left, above, origin });
  }, [anchor]);

  useLayoutEffect(() => {
    if (!isOpen) return;
    reposition();
    let raf = 0;
    const schedule = () => {
      if (raf) return;
      raf = window.requestAnimationFrame(() => { raf = 0; reposition(); });
    };
    schedule();
    window.addEventListener('resize', schedule);
    window.addEventListener('scroll', schedule, { capture: true, passive: true });
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(schedule) : null;
    if (panelRef.current) observer?.observe(panelRef.current);
    return () => {
      window.cancelAnimationFrame(raf);
      observer?.disconnect();
      window.removeEventListener('resize', schedule);
      window.removeEventListener('scroll', schedule, true);
    };
  }, [isOpen, reposition]);

  const [everOpened, setEverOpened] = useState(false);
  const [tab, setTab] = useState<Tab>('emoji');
  const [prefs, setPrefs] = useState(() => readStickerPrefs(prefsKey));
  const prefsRef = useRef(prefs);
  const [expanded, setExpanded] = useState<string[]>([]);
  const [manageMine, setManageMine] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const dragId = useRef<string | null>(null);
  const [items, setItems] = useState<StickerItem[]>([]);
  const mine = orderItems(items, prefs.mineOrder, true);

  const updatePrefs = (update: (current: StickerPrefs) => StickerPrefs) => {
    const next = update(prefsRef.current);
    prefsRef.current = next;
    setPrefs(next);
    try { localStorage.setItem(prefsKey, JSON.stringify(next)); } catch { /* 保留本次会话的偏好 */ }
  };

  useEffect(() => {
    if (isOpen) {
      const next = readStickerPrefs(prefsKey);
      prefsRef.current = next;
      setPrefs(next);
    } else {
      setExpanded([]);
      setManageMine(false);
      setSelected([]);
      setConfirmDelete(false);
      dragId.current = null;
    }
  }, [isOpen, prefsKey]);

  const selectSticker = (item: StickerItem, source: StickerSource) => {
    updatePrefs((current) => ({
      ...current,
      recent: { ...current.recent, [source]: [item.id, ...current.recent[source].filter((id) => id !== item.id)].slice(0, RECENT_LIMIT) },
    }));
    onSelectSticker(item.url);
    onClose();
  };

  const moveMine = (id: string, to: number) => {
    const ids = mine.map((item) => item.id);
    const from = ids.indexOf(id);
    if (deleting || from < 0 || to < 0 || to >= ids.length || to === from) return;
    ids.splice(from, 1);
    ids.splice(to, 0, id);
    updatePrefs((current) => ({ ...current, mineOrder: ids }));
  };
  const [used, setUsed] = useState(0);
  const [limit, setLimit] = useState(60);
  const [loading, setLoading] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [preview, setPreview] = useState<{ item: StickerItem; left: number; top: number; size: number } | null>(null);

  const showPreview = (item: StickerItem, target: HTMLElement) => {
    const rect = target.getBoundingClientRect();
    const gap = 8;
    const size = Math.min(144, window.innerWidth - 2 * gap, window.innerHeight - 2 * gap);
    const preferredTop = rect.top >= size + 2 * gap ? rect.top - size - gap : rect.bottom + gap;
    setPreview({
      item, size,
      left: Math.max(gap, Math.min(rect.left + (rect.width - size) / 2, window.innerWidth - size - gap)),
      top: Math.max(gap, Math.min(preferredTop, window.innerHeight - size - gap)),
    });
  };

  useLayoutEffect(() => {
    setPreview(null);
    if (!isOpen) return;
    const clearPreview = () => setPreview(null);
    window.addEventListener('resize', clearPreview);
    window.addEventListener('scroll', clearPreview, true);
    return () => {
      window.removeEventListener('resize', clearPreview);
      window.removeEventListener('scroll', clearPreview, true);
    };
  }, [isOpen, tab]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiClient.get('/stickers/mine');
      startTransition(() => {
        setItems(Array.isArray(res.data?.items) ? res.data.items : []);
        setUsed(res.data?.used ?? 0);
        setLimit(res.data?.limit ?? 60);
      });
    } catch {
      /* 未登录时静默 */
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    // 网络请求不依赖动画结束。
    if (!items.length) void load();
  }, [isOpen, load, items.length]);

  const [catalog, setCatalog] = useState<OfficialCatalog | null>(null);
  const [officialLoading, setOfficialLoading] = useState(false);
  const [officialError, setOfficialError] = useState(false);
  const confirm = useConfirm();
  const [manage, setManage] = useState(false);
  const [officialDeleteMode, setOfficialDeleteMode] = useState(false);
  const [officialSelected, setOfficialSelected] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [editId, setEditId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [uploadErrors, setUploadErrors] = useState<{ filename: string | null; message: string }[]>([]);

  const loadOfficial = useCallback(async () => {
    setOfficialLoading(true);
    setOfficialError(false);
    try {
      const { data } = await apiClient.get<OfficialCatalog>(OFFICIAL_API);
      setCatalog(data);
      if (!data.can_manage) setManage(false);
    } catch {
      setOfficialError(true);
    } finally {
      setOfficialLoading(false);
    }
  }, []);

  useEffect(() => {
    if (isOpen && tab === 'official') void loadOfficial();
  }, [isOpen, tab, loadOfficial]);

  const mutateOfficial = async (action: () => Promise<void>) => {
    setBusy(true);
    try {
      await action();
      await loadOfficial();
    } catch (err: any) {
      toast.error(formatApiErrorDetail(err?.response?.data?.detail));
      if (err?.response?.status === 409 || err?.response?.status === 403) await loadOfficial();
    } finally {
      setBusy(false);
    }
  };

  const saveSeries = (event: React.FormEvent) => {
    event.preventDefault();
    if (busy || !name.trim() || editId === null) return;
    const payload = { name: name.trim() };
    void mutateOfficial(async () => {
      if (editId) await apiClient.patch(`${OFFICIAL_API}/series/${editId}`, payload);
      else await apiClient.post(`${OFFICIAL_API}/series`, payload);
      setEditId(null);
      setName('');
    });
  };

  const moveSeries = (index: number, step: number) => {
    const ids = catalog?.series.map((series) => series.id);
    const target = index + step;
    if (busy || !ids || target < 0 || target >= ids.length) return;
    [ids[index], ids[target]] = [ids[target], ids[index]];
    void mutateOfficial(async () => {
      await apiClient.put(`${OFFICIAL_API}/series/order`, { ids });
    });
  };

  const uploadOfficial = (id: string, files: File[]) => {
    if (busy || !files.length) return;
    setUploadErrors([]);
    if (files.length > 20 || files.reduce((size, file) => size + file.size, 0) > 24 * 1024 * 1024) {
      toast.error('每批最多上传 20 张图片，总大小不能超过 24 MB');
      return;
    }
    const body = new FormData();
    files.forEach((file) => body.append('files', file));
    void mutateOfficial(async () => {
      const { data } = await apiClient.post<{ uploaded: number; errors: typeof uploadErrors }>(
        `${OFFICIAL_API}/series/${id}/upload`, body,
        { headers: { 'Content-Type': 'multipart/form-data' }, timeout: UPLOAD_TIMEOUT },
      );
      setUploadErrors(data.errors);
      if (data.uploaded) toast.success(`已上传 ${data.uploaded} 张官方表情`);
    });
  };

  const deleteOfficialSelected = () => {
    if (!officialSelected.length || busy) return;
    const ids = [...officialSelected];
    void mutateOfficial(async () => {
      await apiClient.delete(`${OFFICIAL_API}/stickers`, { data: { ids } });
      setOfficialSelected([]);
      setOfficialDeleteMode(false);
      toast.success(`已删除 ${ids.length} 张官方表情`);
    });
  };

  // 切页签、列表加载完成都会改变面板高度，需要重新贴合按钮
  useEffect(() => {
    if (!isOpen) return;
    const observer = new ResizeObserver(reposition);
    if (panelRef.current) observer.observe(panelRef.current);
    return () => observer.disconnect();
  }, [isOpen, reposition]);

  useOverlayEscape(isOpen, () => {
    onClose();
    anchor?.focus({ preventScroll: true });
  }, 130);

  useEffect(() => {
    if (!isOpen) return;
    const onDown = (event: MouseEvent) => {
      if (panelRef.current && !panelRef.current.contains(event.target as Node)) {
        // 点的是触发按钮：交给按钮自己切换开合，否则 mousedown 先关、click 又开，按钮就永远关不掉面板
        if (anchor?.contains(event.target as Node)) return;
        onClose();
      }
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [isOpen, onClose, anchor]);

  const handleUpload = async (file: File) => {
    const fd = new FormData();
    fd.append('file', file);
    setUploading(true);
    try {
      await apiClient.post('/stickers/upload', fd, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
      toast.success('已加入我的表情');
      await load();
    } catch (err: any) {
      toast.error(err?.response?.data?.detail || '上传失败');
    } finally {
      setUploading(false);
    }
  };

  const handleDelete = async () => {
    if (deleting || !selected.length) return;
    setDeleting(true);
    setConfirmDelete(false);
    const removed = new Set<string>();
    // 顺序请求复用现有接口，避免批量并发触发限流。
    for (const id of selected) {
      try {
        await apiClient.delete(`/stickers/${encodeURIComponent(id)}`);
        removed.add(id);
      } catch (error: unknown) {
        const status = (error as { response?: { status?: number } })?.response?.status;
        if (status === 404) removed.add(id);
        if (status === 429 || status === 401 || status === 403) break;
      }
    }
    setItems((prev) => prev.filter((item) => !removed.has(item.id)));
    setUsed((prev) => Math.max(0, prev - removed.size));
    setSelected((prev) => prev.filter((id) => !removed.has(id)));
    if (removed.size) updatePrefs((current) => ({
      ...current,
      mineOrder: current.mineOrder.filter((id) => !removed.has(id)),
      recent: { ...current.recent, sticker: current.recent.sticker.filter((id) => !removed.has(id)) },
    }));
    if (removed.size === selected.length) toast.success(`已删除 ${removed.size} 个表情`);
    else toast.error(`已移除 ${removed.size} 个，${selected.length - removed.size} 个未删除，可重试`);
    setDeleting(false);
  };

  useEffect(() => {
    if (isOpen) setEverOpened(true);
  }, [isOpen]);

  // 首次打开后保持挂载：再次打开不重新解码整页表情，展开动画更稳。
  if (!isOpen && !everOpened) return null;

  const editingOfficial = Boolean(catalog?.can_manage && manage);
  const series = editingOfficial ? (catalog?.series ?? [])
    : orderItems(catalog?.series.filter((group) => group.items.length) ?? [], prefs.seriesOrder);
  const movePersonalSeries = (index: number, step: number) => {
    const ids = series.map((group) => group.id);
    const to = index + step;
    if (to < 0 || to >= ids.length) return;
    [ids[index], ids[to]] = [ids[to], ids[index]];
    updatePrefs((current) => ({ ...current, seriesOrder: ids }));
  };
  const stickerButton = (item: StickerItem, source: StickerSource, label: string) => (
    <button key={item.id} type="button" aria-label={label} onClick={() => selectSticker(item, source)}
      onMouseEnter={(event) => showPreview(item, event.currentTarget)} onMouseLeave={() => setPreview(null)}
      onFocus={(event) => { if (event.currentTarget.matches(':focus-visible')) showPreview(item, event.currentTarget); }}
      onBlur={() => setPreview(null)}
      className="aspect-square min-w-0 rounded-lg p-1 hover:bg-wb-bg-subtle transition-colors">
      <SafeImage src={item.thumb_url || item.url} fallbackSrc={item.url} compatiblePreview alt="" loading="lazy" className="h-full w-full object-contain" />
    </button>
  );
  const recentSection = (source: StickerSource, available: StickerItem[]) => {
    if (!prefs.showRecent) return null;
    const byId = new Map(available.map((item) => [item.id, item]));
    const recent = prefs.recent[source].flatMap((id) => {
      const item = byId.get(id);
      return item ? [item] : [];
    });
    if (!recent.length) return null;
    return (
      <section aria-label="最近使用" className="mb-3 space-y-1.5 border-b border-wb-border-subtle pb-2">
        <h3 className="text-xs font-semibold text-wb-text-secondary">最近使用</h3>
        <div className="grid grid-cols-6 gap-1.5">
          {recent.map((item, index) => stickerButton(item, source, `最近使用的表情${index + 1}`))}
        </div>
      </section>
    );
  };

  // data-overlay 标记为浮层：文章页有一个 window 级滚轮接管（PostDetailPopup），
  // 只对 data-overlay / role=dialog 内的元素放行，否则滚轮会被拿去滚正文
  const content = (
    <div
      ref={panelRef}
      data-overlay="1"
      aria-hidden={!isOpen}
      inert={!isOpen}
      data-above={pos?.above}
      style={{
        ...(pos ? { top: pos.top, left: pos.left } : { top: -9999, left: -9999 }),
        display: isOpen ? 'flex' : 'none',
        transformOrigin: pos ? pos.origin + 'px ' + (pos.above ? 'bottom' : 'top') : undefined,
      }}
      className="wb-emoji-morph wb-emoji-menu fixed z-[130] flex h-[23rem] max-h-[calc(100dvh-1rem)] w-[min(calc(100vw-1rem),26rem)] flex-col rounded-2xl frost border border-wb-border-strong shadow-2xl overflow-hidden"
    >
      <div className="flex shrink-0 items-center justify-between px-2 sm:px-3 pt-2.5 pb-0">
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setTab('emoji')}
            className={`px-3 py-1.5 rounded-capsule text-xs font-semibold transition-colors ${
              tab === 'emoji'
                ? 'bg-wb-text-primary text-wb-bg-page'
                : 'text-wb-text-secondary hover:text-wb-text-primary hover:bg-wb-bg-subtle'
            }`}
          >
            常用表情
          </button>
          <button
            type="button"
            onClick={() => setTab('sticker')}
            className={`px-3 py-1.5 rounded-capsule text-xs font-semibold transition-colors ${
              tab === 'sticker'
                ? 'bg-wb-text-primary text-wb-bg-page'
                : 'text-wb-text-secondary hover:text-wb-text-primary hover:bg-wb-bg-subtle'
            }`}
          >
            我的表情
          </button>
        </div>
        <div className="flex shrink-0 items-center">
          {tab !== 'emoji' && <StickerSwitch label="显示最近使用" caption="最近" checked={prefs.showRecent}
            onToggle={() => updatePrefs((current) => ({ ...current, showRecent: !current.showRecent }))} />}
          <button type="button" aria-label="关闭表情面板" onClick={onClose}
            className="p-1.5 rounded-full text-wb-text-muted hover:text-wb-text-primary hover:bg-wb-bg-subtle">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      <div key={tab} className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-3 [scrollbar-gutter:stable]">
        {tab === 'emoji' ? (
          <div className="space-y-3">
            {EMOJI_CATEGORIES.map((cat) => (
              <div key={cat.name} className="space-y-1.5">
                <p className="text-3xs text-wb-text-muted font-semibold">{cat.name}</p>
                <div className="grid grid-cols-9 gap-1">
                  {cat.emojis.map((emoji, idx) => (
                    <button
                      key={`${cat.name}-${idx}`}
                      type="button"
                      onClick={() => onSelectEmoji(emoji)}
                      className="h-8 rounded-lg text-lg leading-none hover:bg-wb-bg-subtle transition-colors flex items-center justify-center"
                    >
                      {emoji}
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>
        ) : tab === 'official' ? (
          <div className="space-y-3">
            {officialLoading && !catalog ? (
              <div className="py-10 flex items-center justify-center gap-2 text-2xs text-wb-text-muted">
                <Loader2 className="w-3.5 h-3.5 animate-spin" /> 加载中…
              </div>
            ) : officialError ? (
              <div className="py-8 text-center text-xs text-wb-text-muted">
                加载官方表情失败
                <button type="button" onClick={() => void loadOfficial()} className="ml-2 underline">重试</button>
              </div>
            ) : catalog && (
              <>
                {!editingOfficial && recentSection('official', series.filter((group) => !prefs.closedSeries.includes(group.id) || expanded.includes(group.id)).flatMap((group) => group.items))}
                {catalog.can_manage && (
                  <div className="flex items-center justify-end gap-1">
                    {busy && <Loader2 aria-label="处理中" className="w-4 h-4 animate-spin" />}
                    <button
                      type="button" aria-label="管理官方表情" title="管理官方表情" aria-pressed={manage}
                      onClick={() => { setManage(!manage); setEditId(null); setUploadErrors([]); setOfficialDeleteMode(false); setOfficialSelected([]); }}
                      className={`${EDIT_BUTTON} ${manage ? 'bg-wb-bg-subtle' : ''}`}
                    >
                      <Settings2 className="w-4 h-4" />
                    </button>
                    {manage && (
                      <button
                        type="button" aria-label="新建系列" title="新建系列" disabled={busy}
                        onClick={() => { setEditId(''); setName(''); }} className={EDIT_BUTTON}
                      >
                        <Plus className="w-4 h-4" />
                      </button>
                    )}
                    {manage && (
                      <button type="button" aria-label="批量删除官方表情" title="批量删除" aria-pressed={officialDeleteMode}
                        onClick={() => { setOfficialDeleteMode((value) => !value); setOfficialSelected([]); }}
                        className={`${EDIT_BUTTON} ${officialDeleteMode ? 'bg-wb-danger/10 text-wb-danger' : ''}`}>
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                    {manage && officialDeleteMode && officialSelected.length > 0 && (
                      <button type="button" disabled={busy} onClick={deleteOfficialSelected}
                        className="ml-auto rounded-lg bg-wb-danger px-2 py-1 text-2xs font-bold text-white disabled:opacity-50">
                        删除所选 ({officialSelected.length})
                      </button>
                    )}
                  </div>
                )}
                {catalog.can_manage && manage && editId !== null && (
                  <form onSubmit={saveSeries} className="flex items-center gap-1">
                    <input
                      autoFocus value={name} maxLength={60} onChange={(event) => setName(event.target.value)}
                      placeholder="系列名称" aria-label="系列名称"
                      className="min-w-0 flex-1 rounded-lg border border-wb-border-strong bg-wb-bg-subtle px-2 py-1 text-xs"
                    />
                    <button type="submit" aria-label="保存" title="保存" disabled={busy || !name.trim()} className={EDIT_BUTTON}>
                      <Check className="w-4 h-4" />
                    </button>
                    <button type="button" aria-label="取消" title="取消" onClick={() => setEditId(null)} className={EDIT_BUTTON}>
                      <X className="w-4 h-4" />
                    </button>
                  </form>
                )}
                {manage && uploadErrors.length > 0 && (
                  <ul role="status" className="space-y-1 break-words text-xs text-wb-danger">
                    {uploadErrors.map(({ filename, message }, index) => (
                      <li key={index}>{filename || '图片'}：{message}</li>
                    ))}
                  </ul>
                )}
                {!catalog.series.some((series) => series.items.length || (catalog.can_manage && manage)) && (
                  <p className="py-10 text-center text-xs text-wb-text-muted">暂无官方表情</p>
                )}
                {series.map((group, index) => {
                  const editing = editingOfficial;
                  const closed = prefs.closedSeries.includes(group.id);
                  const visible = editing || !closed || expanded.includes(group.id);
                  return (
                    <section key={group.id} className="space-y-1.5">
                      <div className="flex items-center gap-1">
                        <h3 className="min-w-0 flex-1 break-words text-xs font-semibold text-wb-text-secondary">{group.name}</h3>
                        {!editing && closed && (
                          <button type="button" aria-expanded={visible} aria-label={`${visible ? '收起' : '展开'}${group.name}`} title={visible ? '收起' : '临时展开'}
                            className={`${EDIT_BUTTON} flex items-center text-2xs`} onClick={() => setExpanded((prev) => visible ? prev.filter((id) => id !== group.id) : [...prev, group.id])}>
                            {visible ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
                            {visible ? '收起' : '展开'}
                          </button>
                        )}
                        {!editing && (
                          <>
                            <button type="button" aria-label={`向上移动${group.name}`} title="向上移动" className={EDIT_BUTTON}
                              disabled={index === 0} onClick={() => movePersonalSeries(index, -1)}><ArrowUp className="h-3.5 w-3.5" /></button>
                            <button type="button" aria-label={`向下移动${group.name}`} title="向下移动" className={EDIT_BUTTON}
                              disabled={index === series.length - 1} onClick={() => movePersonalSeries(index, 1)}><ArrowDown className="h-3.5 w-3.5" /></button>
                            <StickerSwitch label={`${closed ? '开启' : '关闭'}${group.name}`} checked={!closed} onToggle={() => {
                              setExpanded((prev) => prev.filter((id) => id !== group.id));
                              updatePrefs((current) => ({ ...current, closedSeries: closed ? current.closedSeries.filter((id) => id !== group.id) : [...current.closedSeries, group.id] }));
                            }} />
                          </>
                        )}
                        {editing && (
                          <>
                            <button type="button" aria-label="改名" title="改名" disabled={busy} className={EDIT_BUTTON}
                              onClick={() => { setEditId(group.id); setName(group.name); }}>
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                            <button type="button" aria-label="上移系列" title="上移系列" className={EDIT_BUTTON}
                              disabled={busy || index === 0} onClick={() => moveSeries(index, -1)}>
                              <ArrowUp className="w-3.5 h-3.5" />
                            </button>
                            <button type="button" aria-label="下移系列" title="下移系列" className={EDIT_BUTTON}
                              disabled={busy || index === catalog.series.length - 1} onClick={() => moveSeries(index, 1)}>
                              <ArrowDown className="w-3.5 h-3.5" />
                            </button>
                            <button type="button" aria-label={`删除系列${group.name}`} title="删除整个系列" disabled={busy} className={EDIT_BUTTON}
                              onClick={() => {
                                void confirm({ title: '删除表情系列', description: `删除「${group.name}」系列及其中所有表情？`, confirmText: '删除', danger: true }).then((ok) => {
                                  if (!ok) return;
                                  void mutateOfficial(async () => {
                                    await apiClient.delete(`${OFFICIAL_API}/series/${group.id}`);
                                    toast.success(`已删除系列「${group.name}」`);
                                  });
                                });
                              }}>
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                            <label title="批量上传表情" className={`relative ${EDIT_BUTTON} ${busy ? 'opacity-30' : 'cursor-pointer focus-within:ring-1'}`}>
                              <ImagePlus className="w-3.5 h-3.5" />
                              <input
                                type="file" aria-label={`批量上传表情至${group.name}`} multiple disabled={busy}
                                accept="image/gif,image/png,image/jpeg,image/webp" className="sr-only"
                                onChange={(event) => {
                                  const files = Array.from(event.currentTarget.files ?? []);
                                  event.currentTarget.value = '';
                                  uploadOfficial(group.id, files);
                                }}
                              />
                            </label>
                          </>
                        )}
                      </div>
                      {visible && <div className="grid grid-cols-6 gap-1.5">
                        {group.items.map((item, index) => {
                          if (!(catalog.can_manage && manage && officialDeleteMode)) {
                            return stickerButton(item, 'official', `${group.name}表情${index + 1}`);
                          }
                          const selected = officialSelected.includes(item.id);
                          return <button key={item.id} type="button" aria-pressed={selected}
                            aria-label={`${selected ? '取消选择' : '选择删除'}${group.name}表情${index + 1}`}
                            onClick={() => setOfficialSelected((prev) => selected ? prev.filter((id) => id !== item.id) : [...prev, item.id])}
                            className={`relative aspect-square min-w-0 rounded-lg p-1 transition-colors ${selected ? 'ring-2 ring-wb-danger bg-wb-danger/10' : 'hover:bg-wb-bg-subtle'}`}>
                            <SafeImage src={item.thumb_url || item.url} fallbackSrc={item.url} compatiblePreview alt="" loading="lazy" className="h-full w-full object-contain" />
                            <span className={`absolute right-0.5 top-0.5 flex h-4 w-4 items-center justify-center rounded-full text-[10px] font-bold ${selected ? 'bg-wb-danger text-white' : 'bg-wb-bg-surface/90 text-wb-text-muted border border-wb-border-subtle'}`}>{selected ? '✓' : ''}</span>
                          </button>;
                        })}
                      </div>}
                    </section>
                  );
                })}
              </>
            )}
          </div>
        ) : loading ? (
          <div className="py-10 flex items-center justify-center gap-2 text-2xs text-wb-text-muted">
            <Loader2 className="w-3.5 h-3.5 animate-spin" /> 加载中…
          </div>
        ) : items.length === 0 ? (
          <div className="py-10 text-center space-y-1">
            <Smile className="w-7 h-7 mx-auto text-wb-text-muted stroke-1" />
            <p className="text-2xs text-wb-text-muted">还没有表情</p>
            <p className="text-3xs text-wb-text-muted">点下方按钮上传，支持 GIF 动图</p>
          </div>
        ) : (
          <>
            {!manageMine && recentSection('sticker', mine)}
            <div className={`grid gap-1.5 ${manageMine ? 'grid-cols-4' : 'grid-cols-6'}`}>
              {mine.map((item, index) => !manageMine ? stickerButton(item, 'sticker', `我的表情${index + 1}`) : (
                <div key={item.id} className="min-w-0 rounded-lg border border-wb-border-subtle"
                  onDragOver={(event) => { if (dragId.current) { event.preventDefault(); event.dataTransfer.dropEffect = 'move'; } }}
                  onDrop={(event) => {
                    if (!dragId.current) return;
                    event.preventDefault();
                    moveMine(dragId.current, index);
                    dragId.current = null;
                  }}>
                  <label className="relative block aspect-square cursor-pointer p-1.5">
                    <input type="checkbox" aria-label={`选择我的表情${index + 1}`} checked={selected.includes(item.id)} disabled={deleting || confirmDelete}
                      className="absolute right-1.5 top-1.5 h-4 w-4 accent-current" onChange={(event) => {
                        const checked = event.currentTarget.checked;
                        setSelected((prev) => checked ? [...prev, item.id] : prev.filter((id) => id !== item.id));
                      }} />
                    <SafeImage src={item.thumb_url || item.url} fallbackSrc={item.url} compatiblePreview alt="" loading="lazy" draggable={false} className="h-full w-full object-contain" />
                  </label>
                  <div className="flex items-center justify-center border-t border-wb-border-subtle">
                    <span draggable={!deleting && !confirmDelete} title="拖动排序" className="flex cursor-grab items-center p-1 text-wb-text-muted active:cursor-grabbing"
                      onDragStart={(event) => {
                        dragId.current = item.id;
                        event.dataTransfer.effectAllowed = 'move';
                        event.dataTransfer.setData('text/plain', item.id);
                      }} onDragEnd={() => { dragId.current = null; }}>
                      <GripVertical className="h-3.5 w-3.5" />
                    </span>
                    <button type="button" aria-label={`前移我的表情${index + 1}`} title="前移" className={EDIT_BUTTON}
                      disabled={deleting || confirmDelete || index === 0} onClick={() => moveMine(item.id, index - 1)}><ArrowUp className="h-3 w-3" /></button>
                    <button type="button" aria-label={`后移我的表情${index + 1}`} title="后移" className={EDIT_BUTTON}
                      disabled={deleting || confirmDelete || index === mine.length - 1} onClick={() => moveMine(item.id, index + 1)}><ArrowDown className="h-3 w-3" /></button>
                  </div>
                </div>
              ))}
            </div>
          </>
        )}
      </div>

      {tab === 'sticker' && (
        <div className="shrink-0 px-3 pb-3">
          {manageMine ? (
            <div className="flex items-center justify-end gap-2">
              {confirmDelete && <span role="status" className="mr-auto text-2xs text-wb-text-secondary">删除 {selected.length} 个表情？</span>}
              <button type="button" className={`${FOOTER_BUTTON} px-3`} disabled={deleting}
                onClick={() => {
                  if (confirmDelete) setConfirmDelete(false);
                  else { setManageMine(false); setSelected([]); }
                }}>{confirmDelete ? '取消' : '完成'}</button>
              <button type="button" disabled={deleting || !selected.length}
                onClick={() => confirmDelete ? void handleDelete() : setConfirmDelete(true)}
                className={`${FOOTER_BUTTON} inline-flex items-center gap-1 px-3 text-wb-danger`}>
                {deleting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5" />}
                {deleting ? '删除中…' : confirmDelete ? '确认删除' : `删除所选 (${selected.length})`}
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-[minmax(0,4fr)_minmax(0,1fr)] gap-2">
              <button type="button" disabled={uploading || deleting || used >= limit} onClick={() => fileRef.current?.click()}
                className={`${FOOTER_BUTTON} inline-flex items-center justify-center gap-1.5 border-dashed`}>
                {uploading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ImagePlus className="w-3.5 h-3.5" />}
                {uploading ? '正在压缩并上传…' : `上传表情（${used}/${limit}）`}
              </button>
              <button type="button" disabled={loading || uploading || deleting || !items.length} aria-label="管理我的表情"
                className={FOOTER_BUTTON} onClick={() => { setPreview(null); setManageMine(true); }}>管理</button>
            </div>
          )}
        </div>
      )}

      <input
        ref={fileRef}
        type="file"
        accept="image/gif,image/png,image/jpeg,image/webp"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file) handleUpload(file);
        }}
      />
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(
    <>
      {content}
      {preview && (
        <div
          aria-hidden="true"
          className="pointer-events-none fixed z-[131] flex items-center justify-center rounded-xl border border-wb-border-strong bg-wb-bg-page p-2 shadow-xl"
          style={{ top: preview.top, left: preview.left, width: preview.size, height: preview.size }}
        >
          <SafeImage
            key={preview.item.id}
            src={preview.item.url}
            fallbackSrc={preview.item.thumb_url}
            compatiblePreview alt="" loading="eager" className="w-full h-full object-contain"
          />
        </div>
      )}
    </>,
    document.body,
  ) : content;
};
