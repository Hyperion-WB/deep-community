import { BookOpen } from 'lucide-react';
import { NotificationStack } from './NotificationStack';
import { PageStepper } from './PageStepper';
import { useMotionProfile } from '../utils/motion';
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { motion, AnimatePresence } from 'framer-motion';
import { Bell, Award, Gamepad2, MessageSquare, Heart, CheckCheck, X, ChevronRight, Sparkles, UserPlus, Trash2, Users } from 'lucide-react';
import { apiClient } from '../api/client';
import type { NotificationItem } from '../types';
import { applyReadSnapshot, needsNotificationRegroup } from '../utils/notificationRead';
import { useToast } from './Toast';
import { useConfirm } from './ConfirmModal';
import { formatChatTime } from '../utils/format';
import { PresenceLayer } from './PresenceLayer';
import { useDialogA11y } from '../hooks/useDialogA11y';
import { useOverlayViewport, usePhoneLayout } from '../hooks/useMobileOverlay';

interface Props {
  isOpen: boolean;
  onClose: () => void;
  onSelectPost?: (postId: string, commentId?: string | null, openComments?: boolean) => void;
  onSelectUser?: (username: string) => void;
  onSelectChat?: (username: string, groupId?: string) => void;
  onNotificationsChange?: (unreadCount: number) => void;
  selfUsername?: string;
  selfUserId?: string;
  /** 全局未读数（与 Navbar 同源），避免抽屉用列表自算造成两个数字对不上 */
  globalUnreadCount?: number;
}

const DEFAULT_NOTIFICATIONS: NotificationItem[] = [];
type ReadBatch = {
  owner?: string;
  revision: number;
  sequence: number;
  publishedCount?: { value: number; at: number };
  receipts: { item: NotificationItem; revision: number }[];
  pending: Map<string, Promise<void>>;
  timer: number | null;
  needsList: boolean;
};
const newReadBatch = (owner?: string): ReadBatch => ({
  owner, revision: 0, sequence: 0, receipts: [], pending: new Map(), timer: null, needsList: false,
});

export const NotificationDrawer: React.FC<Props> = ({
  isOpen,
  onClose,
  onSelectPost,
  onSelectUser,
  onSelectChat,
  onNotificationsChange,
  selfUsername,
  selfUserId,
  globalUnreadCount,
}) => {
  const motionProfile = useMotionProfile();
  const isPhone = usePhoneLayout();
  const [expanded, setExpanded] = useState<string>();
  const scroller = useRef<HTMLDivElement>(null);
  const anchor = useRef<{button: HTMLButtonElement; top: number; cards: Array<[HTMLElement, number]>} | null>(null);
  const overlaid = useRef(new Map<HTMLElement, Animation>());
  const stopTracks = () => {
    for (const animation of overlaid.current.values()) animation.cancel();
    overlaid.current.clear();
  };
  useLayoutEffect(() => {
    if (!isOpen || motionProfile.reduced) stopTracks();
    return stopTracks;
  }, [isOpen, motionProfile.reduced]);
  const switchStack = (id: string, button: HTMLButtonElement) => {
    const view = scroller.current;
    button.focus({ preventScroll: true });
    const rect = view?.getBoundingClientRect();
    const cards: Array<[HTMLElement, number]> = [];
    if (view && rect && !motionProfile.reduced && CSS.supports('translate', '0 1px')) {
      for (const card of view.querySelectorAll<HTMLElement>('[data-inbox-card]')) {
        const box = card.getBoundingClientRect();
        if (box.bottom >= rect.top - 64 && box.top <= rect.bottom + 64) cards.push([card, box.top]);
        if (cards.length >= 14) break;
      }
    }
    anchor.current = { button, top: button.getBoundingClientRect().top, cards };
    stopTracks();
    setExpanded(expanded === id ? undefined : id);
  };
  // Reserve the final detail area in one layout, then move visible siblings on the
  // compositor. No animated height, and slower requests cannot shift the card stack.
  useLayoutEffect(() => {
    const previous = anchor.current;
    anchor.current = null;
    const view = scroller.current;
    if (!previous || !view?.contains(previous.button)) return;
    view.scrollTop += previous.button.getBoundingClientRect().top - previous.top;
    const changes = previous.cards.flatMap(([card, top]) => {
      if (!view.contains(card)) return [];
      const delta = top - card.getBoundingClientRect().top;
      return Math.abs(delta) >= 1 ? [{ card, delta }] : [];
    });
    const duration = expanded ? (motionProfile.lively ? 340 : 300) : (motionProfile.lively ? 275 : 240);
    for (const { card, delta } of changes) {
      const animation = card.animate([{ translate: '0 ' + delta + 'px' }, { translate: '0 0px' }], {
        duration, easing: expanded ? 'cubic-bezier(.25,.8,.22,1)' : 'cubic-bezier(.3,.68,.24,1)',
      });
      overlaid.current.set(card, animation);
      animation.onfinish = () => { if (overlaid.current.get(card) === animation) overlaid.current.delete(card); };
    }
  }, [expanded, motionProfile.lively]);
  const [retryPage, setRetryPage] = useState<number>();
  const [fresh, setFresh] = useState(false);
  const listController = useRef<AbortController | null>(null);
  const trails = useRef(new Map<string, { page: number; cursors: string[]; offsets: number[] }>());
  const toast = useToast();
  const confirm = useConfirm();
  const [notifications, setNotifications] = useState<NotificationItem[]>(DEFAULT_NOTIFICATIONS);
  const [filterCategory, setFilterCategory] = useState<'all' | 'chat' | 'interactive' | 'social' | 'system'>('all');
  // 请求中的分类与已呈现的分类分开，失败时不把旧数据当作新结果。
  const [shownCategory, setShownCategory] = useState<string>();
  const [moving, setMoving] = useState(false);
  const loading = !shownCategory && !retryPage;
  const restore = useRef<{ request: number; top: number } | null>(null);
  const NOTIF_PAGE_SIZE = 20;
  const [notifPage, setNotifPage] = useState(1);
  const [hasMoreNotifs, setHasMoreNotifs] = useState(false);
  const [changing, setChanging] = useState(false);
  const listRequestRef = useRef(0);
  const previousUnreadCountRef = useRef(globalUnreadCount);
  const readBatch = useRef(newReadBatch(selfUserId));
  const live = useRef({ isOpen, selfUserId, globalUnreadCount,
    refreshList: () => {}, onNotificationsChange });
  useLayoutEffect(() => {
    const old = readBatch.current;
    if (old.owner === selfUserId) return;
    if (old.timer !== null) window.clearTimeout(old.timer);
    readBatch.current = newReadBatch(selfUserId);
    trails.current.clear();
    setNotifications([]);
    setShownCategory(undefined);
    setExpanded(undefined);
    setHasMoreNotifs(false);
    setNotifPage(1);
  }, [selfUserId]);
  useEffect(() => () => {
    const old = readBatch.current;
    if (old.timer !== null) window.clearTimeout(old.timer);
    readBatch.current = newReadBatch(old.owner);
  }, []);

  // 未读红点口径统一由服务端 unread-count 决定：
  // 列表接口有条数上限，用列表自算未读会把全局数字改小，与轮询值互相打架。
  const syncUnreadCount = async (refresh = false) => {
    const batch = readBatch.current;
    const revision = batch.revision;
    const sequence = ++batch.sequence;
    const previousGlobal = live.current.globalUnreadCount;
    try {
      const res = await apiClient.get('/users/me/notifications/unread-count', { params: refresh ? {refresh: 1} : undefined });
      if (batch !== readBatch.current || batch.owner !== live.current.selfUserId ||
          batch.revision !== revision || batch.sequence !== sequence ||
          live.current.globalUnreadCount !== previousGlobal) return;
      if (typeof res.data?.unread_count === 'number') {
        if (res.data.unread_count !== previousGlobal && live.current.onNotificationsChange) {
          batch.publishedCount = { value: res.data.unread_count, at: Date.now() };
        }
        live.current.onNotificationsChange?.(res.data.unread_count);
      }
    } catch {
      // App 的 websocket 与断线轮询负责兜底。不要用局部列表推算全局未读。
    }
  };
  const scheduleReadReconcile = (batch: ReadBatch, needsList = false) => {
    if (batch !== readBatch.current) return;
    batch.needsList ||= needsList;
    if (batch.timer !== null) return;
    batch.timer = window.setTimeout(() => {
      batch.timer = null;
      if (batch !== readBatch.current || batch.owner !== live.current.selfUserId || batch.pending.size) return;
      const refreshList = batch.needsList;
      batch.needsList = false;
      if (refreshList && live.current.isOpen) live.current.refreshList();
      void syncUnreadCount(true);
    }, 350);
  };

  // 前端 tab 与服务端分类的映射（服务端按 action_type 过滤）
  const categoryParam =
    filterCategory === 'interactive' ? 'interaction' : filterCategory === 'social' ? 'follow' : filterCategory;

  const stale = !!shownCategory && shownCategory !== categoryParam;
  const trail = () => {
    const entry = trails.current.get(categoryParam) || { page: 1, cursors: [], offsets: [] };
    trails.current.set(categoryParam, entry);
    return entry;
  };
  const fetchNotifications = async (silent = false, page = trail().page, refreshUnread = true) => {
    const request = ++listRequestRef.current;
    const batch = readBatch.current;
    const startRevision = batch.revision;
    listController.current?.abort();
    const task = new AbortController();
    listController.current = task;
    const history = trail();
    setMoving(!silent);
    setChanging(true);
    setRetryPage(undefined);
    try {
      const res = await apiClient.get('/users/me/notifications', {
        params: { paged: true, size: NOTIF_PAGE_SIZE, category: categoryParam, before_id: history.cursors[page - 2] },
        signal: task.signal,
      });
      if (batch !== readBatch.current || request !== listRequestRef.current || task.signal.aborted) return;
      const list: NotificationItem[] = res.data.items ?? res.data;
      if (!Array.isArray(list)) throw new Error('Invalid inbox page');
      if (!list.length && page > 1) {
        void fetchNotifications(false, 1, refreshUnread);
        return;
      }
      history.page = page;
      history.cursors.length = page - 1;
      if (list.length) history.cursors.push(list[list.length - 1].id);
      setHasMoreNotifs(res.data.has_more ?? res.headers?.['x-has-more'] === '1');
      setNotifPage(page);
      if (page === 1) setFresh(false);
      setShownCategory(categoryParam);
      // An earlier GET may finish after a successful read. Retain acknowledgements
      // made since it started but never mark a changed/new aggregate as read.
      setNotifications(batch.receipts.filter(receipt => receipt.revision > startRevision)
        .reduce((rows, receipt) => applyReadSnapshot(rows, receipt.item), list));
      batch.receipts = batch.receipts.filter(receipt => receipt.revision > startRevision);
      if (!silent) {
        setExpanded(undefined);
        restore.current = { request, top: history.offsets[page] || 0 };
      }
      if (refreshUnread && !batch.pending.size && batch.timer === null) void syncUnreadCount();
    } catch (err: any) {
      if (!task.signal.aborted && request === listRequestRef.current) {
        setRetryPage(err.response?.status === 409 ? 1 : page);
      }
    } finally {
      if (request === listRequestRef.current) {
        listController.current = null;
        setMoving(false); setChanging(false);
        if (batch.needsList) scheduleReadReconcile(batch, true);
      }
    }
  };
  // The deferred reconcile always operates on the current category/cursor and
  // account, never the category captured when a user clicked an earlier row.
  useLayoutEffect(() => {
    live.current = {
      isOpen, selfUserId, globalUnreadCount, onNotificationsChange,
      refreshList: () => {
        if (!listController.current) void fetchNotifications(true, trail().page, false);
        else readBatch.current.needsList = true;
      },
    };
  });
  // If a category/page request was active when the batch came due, let it
  // finish and then reconcile without aborting the user's selected page.
  useEffect(() => {
    const batch = readBatch.current;
    if (isOpen && !changing && batch.needsList) scheduleReadReconcile(batch, true);
  }, [isOpen, changing]);

  useLayoutEffect(() => {
    const saved = restore.current;
    if (!saved || !scroller.current || saved.request !== listRequestRef.current) return;
    scroller.current.scrollTop = saved.top;
    restore.current = null;
  }, [notifications]);

  useLayoutEffect(() => {
    previousUnreadCountRef.current = globalUnreadCount;
    setFresh(false);
    setRetryPage(undefined);
    if (!isOpen) {
      setNotifications([]);
      setHasMoreNotifs(false);
      setExpanded(undefined);
      setShownCategory(undefined);
      setMoving(false);
      setChanging(false);
      return;
    }
    if (!shownCategory) setNotifPage(trail().page);
    void fetchNotifications();
    return () => { listRequestRef.current++; listController.current?.abort(); listController.current = null; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, filterCategory, selfUserId]);

  useEffect(() => {
    const previous = previousUnreadCountRef.current;
    previousUnreadCountRef.current = globalUnreadCount;
    if (!isOpen || previous === undefined || globalUnreadCount === undefined || globalUnreadCount === previous) return;
    const batch = readBatch.current;
    const own = batch.publishedCount;
    batch.publishedCount = undefined;
    // A count we just published follows an acknowledged local mutation. Do
    // not immediately re-fetch the whole page for that same read.
    if (own?.value === globalUnreadCount && Date.now() - own.at < 2000) return;
    // Counts from another tab / websocket may rise OR fall. Refresh at the
    // top, or preserve the current reading position with a refresh hint.
    if (changing || stale || retryPage || notifPage !== 1 || expanded || (scroller.current?.scrollTop ?? 0) > 10) setFresh(true);
    else if (batch.pending.size || batch.timer !== null) scheduleReadReconcile(batch, true);
    else void fetchNotifications(true, 1, false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, globalUnreadCount]);

  const drawerRef = useDialogA11y(isOpen, () => {
    const opened = scroller.current?.querySelector<HTMLButtonElement>('.wb-inbox-stack [aria-expanded=true]');
    if (!opened) { onClose(); return; }
    if (expanded) switchStack(expanded, opened);
  }, 100);
  useOverlayViewport(isOpen, drawerRef);
  const markNotificationRead = (item: NotificationItem): Promise<void> => {
    const batch = readBatch.current;
    if (item.is_read) return Promise.resolve();
    const pendingKey = item.id + ((item.group_total || 1) > 1 ? ':group' : ':single');
    const existing = batch.pending.get(pendingKey);
    if (existing) return existing;
    const task = Promise.resolve().then(async () => {
      try {
        if ((item.group_total || 1) > 1) {
          await apiClient.put('/users/me/notifications/read-group', { anchor_id: item.id });
        } else {
          await apiClient.put('/users/me/notifications/' + item.id + '/read');
        }
        if (batch !== readBatch.current || batch.owner !== live.current.selfUserId) return;
        const revision = ++batch.revision;
        // Only after the server confirms. This avoids displaying a false read
        // on failed PUT, and a grouped detail row cannot zero the whole stack.
        setNotifications(rows => applyReadSnapshot(rows, item));
        if (listController.current) batch.receipts.push({ item, revision });
        batch.needsList ||= needsNotificationRegroup(item);
      } catch {
        if (batch === readBatch.current) {
          toast.error('通知未能标为已读，请重试');
          // A timeout is ambiguous; settle from the authoritative list.
          batch.needsList = true;
        }
      } finally {
        batch.pending.delete(pendingKey);
        scheduleReadReconcile(batch);
      }
    });
    batch.pending.set(pendingKey, task);
    return task;
  };

  const activeAction = useRef(false);
  const [actionPending, setActionPending] = useState(false);
  const runAction = async (action: () => Promise<void>) => {
    if (activeAction.current) return;
    activeAction.current = true;
    setActionPending(true);
    try { await action(); }
    finally {
      activeAction.current = false;
      setActionPending(false);
    }
  };

  const handleMarkAllRead = async () => {
    const ok = await confirm({
      title: '全部标为已读',
      description: '将把当前所有未读通知标记为已读，操作后无法恢复为未读状态。',
      confirmText: '全部已读',
      cancelText: '取消',
      danger: false,
    });
    if (!ok) return;
    try {
      await apiClient.put('/users/me/notifications/read');
      await fetchNotifications(true, trail().page, false);
      await syncUnreadCount();
      toast.success('已全部标记为已读');
    } catch {
      // 失败时保持本地状态不动，避免"清零→轮询跳回"的徽标闪烁与状态与服务端相反
      toast.error('标记已读失败，请稍后重试');
    }
  };

  const handleClearAll = async () => {
    const ok = await confirm({
      title: '清空所有通知',
      description: '确定要清空全部消息通知吗？此操作无法撤销。',
      confirmText: '确定清空',
      cancelText: '取消',
      danger: true,
    });
    if (!ok) return;
    try {
      await apiClient.delete('/users/me/notifications');
      listRequestRef.current++;
      listController.current?.abort();
      trails.current.clear();
      setNotifications([]);
      setExpanded(undefined);
      setNotifPage(1);
      setHasMoreNotifs(false);
      setChanging(false);
      setMoving(false);
      setFresh(false);
      setRetryPage(undefined);
      void syncUnreadCount(true);
      toast.info('已清空全部通知');
    } catch (err: any) {
      toast.error(err.response?.data?.detail || '清空通知失败');
    }
  };

  // 单条标为已读：不用点进详情，直接消掉这一条的红点
  const handleMarkReadItem = async (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    const item = notifications.find((n) => n.id === id);
    if (!item) return;
    await markNotificationRead(item);
  };

  const handleDeleteItem = async (id: string, e?: React.MouseEvent) => {
    e?.stopPropagation();
    const current = listRequestRef.current;
    try {
      await apiClient.delete(`/users/me/notifications/${id}`);
      if (current === listRequestRef.current) await fetchNotifications(true, trail().page, false);
      await syncUnreadCount();
      toast.info('通知已删除');
    } catch (err: any) {
      toast.error(err.response?.data?.detail || '删除通知失败');
    }
  };

  // 通知跳转目标分类：
  // - post: 帖子/评论类互动（target_id 为帖子 UUID）
  // - profile: 个人主页类（关注、等级变动、纯系统通告）
  // - chat / group: 会话与群聊
  // 此前 system/level_up 类通知的 target_id 可能是接收者自己的 UUID（如管理员提前转正），
  // 被当作帖子 ID 跳转导致 404；现统一归入个人主页跳转。
  const resolveNotificationNav = (item: NotificationItem): 'post' | 'profile' | 'chat' | 'group' | 'battle' | 'none' => {
    // 棋类对战邀请的 target_id 是对局 UUID，不是文章 ID。
    // 必须在这里拦住，否则会落到末尾兜底被当成帖子跳转，
    // 打开 /posts/<match_id> 得到「该文章已被删除」。

    if (item.action_type === 'ai_daily_digest') return 'none';
    if (item.action_type === 'game_invite') return 'battle';
    if (item.action_type === 'chat_message') return 'chat';
    if (['group_apply', 'group_apply_approved', 'group_apply_rejected', 'group_invite', 'group_owner_transferred', 'group_kicked'].includes(item.action_type)) return 'group';
    if (item.action_type === 'follow') return 'profile';
    if (['level_up', 'level_down', 'system'].includes(item.action_type)) return 'profile';
    // 互动类：仅当 target_id 不是自己的 UUID 时才视为帖子目标
    if (['book_chapter', 'comment', 'reply', 'like_post', 'like_comment', 'accepted_solution', 'essence_post', 'mention', 'food_comment', 'food_reply', 'food_like'].includes(item.action_type)) {
      if (item.target_id && item.target_id !== selfUserId) return 'post';
      return 'profile';
    }
    if (item.target_id && item.target_id !== selfUserId) return 'post';
    return 'profile';
  };

  const handleItemClick = async (item: NotificationItem) => {
    // 1. 若当前通知为未读，点击即刻转为已读并上报后端持久化，同步扣减全局未读徽标
    if (!item.is_read) {
      const reading = markNotificationRead(item);
      // 整页跳转会取消浏览器中的在途请求。其余站内切换无需等待。
      if (item.action_type === 'feedback_update' || item.action_type === 'game_invite') await reading;
    }

    // 2. 智能跳转对应关联目标
    const nav = resolveNotificationNav(item);

    if (item.action_type === 'feedback_update' && item.target_id) {
      onClose();
      window.location.assign(`/?tab=feedback&feedback=${encodeURIComponent(item.target_id)}`);
      return;
    }

    if (nav === 'none') return;
    if (nav === 'battle') {
      // 游戏大厅是独立页面，带对局 id 跳过去即可在「我的对局」里接受
      onClose();
      window.location.href = `/404?zone=versus&match=${item.target_id || ''}`;
    } else if (nav === 'group' && onSelectChat) {
      onSelectChat('', item.target_id || undefined);
      onClose();
    } else if (nav === 'chat' && onSelectChat) {
      onSelectChat(item.sender_username || '');
      onClose();
    } else if (nav === 'profile' && onSelectUser) {
      // 等级晋升/系统通告/关注 → 本人主页；follow 类优先查看关注者
      const target = item.action_type === 'follow' && item.sender_username
        ? item.sender_username
        : (selfUsername || '');
      if (target) {
        onSelectUser(target);
        onClose();
      }
    } else if (nav === 'post' && onSelectPost && item.target_id) {
      // 评论/回复/提及类通知一律打开评论区；即使历史通知没有 comment_id，
      // 也不至于点了之后什么都没发生。
      const commentRelated = ['comment', 'reply', 'mention', 'like_comment', 'accepted_solution'].includes(item.action_type);
      onSelectPost(item.target_id, item.comment_id, commentRelated);
      onClose();
    }
  };

  const filteredNotifications = notifications;
  const go = (page: number) => {
    if (changing || actionPending) return;
    if (scroller.current && shownCategory && !stale) trail().offsets[notifPage] = scroller.current.scrollTop;
    void fetchNotifications(false, page);
  };

  // 注意：不能再在 portal 外层 `if (!isOpen) return null`，
  // 否则 AnimatePresence 的退出动画永远不会执行（组件直接消失）。
  return createPortal(
    <AnimatePresence>
      {isOpen && (
      <PresenceLayer ref={drawerRef} tabIndex={-1}
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={motionProfile.mask}
        role="dialog"
          aria-modal="true"
          aria-label="消息与通知中心"
          data-phone-sheet={isPhone || undefined}
          className="wb-visual-overlay wb-inbox-overlay fixed inset-0 z-[100] flex justify-end bg-black/50"
        onClick={(e) => {
          if (e.target === e.currentTarget) onClose();
        }}
      >
        <motion.div
          {...(motionProfile.drawerMotion ?? (isPhone ? {
            initial: { y: '100%' }, animate: { y: 0 }, exit: { y: '100%' },
            transition: motionProfile.tween(0.34, 0.32),
          } : {
            initial: { x: '100%' }, animate: { x: 0 }, exit: { x: '100%' },
            transition: motionProfile.tween(0.34, 0.32),
          }))}
          className="wb-inbox-panel flex h-dvh min-h-0 w-full min-w-0 max-w-md flex-col overflow-hidden pb-[env(safe-area-inset-bottom,0px)] frost-panel will-change-transform"
        >
          {/* 抽屉头部 */}
          <div className="flex shrink-0 items-center justify-between gap-2 border-b border-wb-border-subtle p-3 sm:p-5">
            <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
              <Bell className="w-4 h-4 text-wb-text-primary" />
              <h2 className="font-bold text-sm text-wb-text-primary">消息与通知中心</h2>
              {!!globalUnreadCount && <span className="text-xs text-wb-text-muted tabular-nums">
                {globalUnreadCount} 条未读提醒
              </span>}
            </div>

            <div className="wb-inbox-actions flex items-center gap-1.5 shrink-0 [&>button]:min-h-11 sm:[&>button]:min-h-9" aria-busy={actionPending}>
              <button
                type="button"
                disabled={actionPending || changing || stale} aria-label="全部标为已读"
                onClick={() => void runAction(handleMarkAllRead)}
                title="全部标为已读"
                className="wb-pressable inline-flex items-center gap-1 text-2xs font-medium text-wb-text-secondary hover:text-wb-text-primary px-2 py-1 rounded-capsule bg-wb-bg-subtle whitespace-nowrap shrink-0"
              >
                <CheckCheck className="w-3.5 h-3.5 shrink-0" />
                <span className="whitespace-nowrap">已读</span>
              </button>

              <button
                type="button"
                disabled={actionPending || changing || stale} aria-label="清空全部通知"
                onClick={() => void runAction(handleClearAll)}
                title="一键清空全部通知"
                className="wb-pressable inline-flex items-center gap-1 text-2xs font-medium text-wb-danger hover:text-wb-danger px-2 py-1 rounded-capsule bg-wb-danger/10 hover:bg-wb-danger/15 transition-colors whitespace-nowrap shrink-0"
              >
                <Trash2 className="w-3.5 h-3.5 shrink-0" />
                <span className="whitespace-nowrap">清空</span>
              </button>

              <button
                type="button"
                onClick={onClose} aria-label="关闭消息与通知中心" data-initial-focus
                className="wb-icon-action text-wb-text-muted hover:text-wb-text-primary rounded-lg ml-1 shrink-0 min-w-11 sm:min-w-9"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* 分类筛选器 */}
          <div className="shrink-0 border-b border-wb-border-subtle/70 bg-wb-bg-surface/50 px-3 pb-2 pt-3 sm:px-4">
            <div
              className="relative flex items-center p-1 rounded-capsule bg-wb-bg-subtle border border-wb-border-subtle overflow-x-auto overflow-y-hidden no-scrollbar"
              style={{ overflowY: 'hidden', scrollbarWidth: 'none' }}
            >
              {[
                { key: 'all', label: '全部' },
                { key: 'chat', label: '私信' },
                { key: 'interactive', label: '互动' },
                { key: 'social', label: '关注' },
                { key: 'system', label: '系统' },

              ].map((tab) => {
                const isActive = filterCategory === tab.key;
                return (
                  <button
                    key={tab.key}
                    type="button"
                    aria-pressed={isActive}
                    disabled={actionPending}
                    onClick={() => setFilterCategory(tab.key as typeof filterCategory)}
                    className={`wb-inbox-category relative z-10 flex-1 min-w-[50px] min-h-11 sm:min-h-0 text-center py-1 text-xs font-medium rounded-capsule transition-colors duration-180 whitespace-nowrap shrink-0 ${
                      isActive
                        ? 'text-wb-bg-page font-semibold'
                        : 'text-wb-text-secondary hover:text-wb-text-primary'
                    }`}
                  >
                    {isActive && (
                      <motion.div
                        layoutId="notification-category-pill"
                        transition={motionProfile.spring({ type: 'spring', stiffness: 480, damping: 36 })}
                        className="wb-lens wb-lens-ink absolute inset-0 bg-wb-text-primary rounded-capsule shadow-sm -z-10"
                      />
                    )}
                    <span>{tab.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* 消息通知列表 */}
          {fresh && <button disabled={changing || actionPending} className="min-h-10 text-xs font-medium text-wb-brand" onClick={() => {
            trail().offsets[1] = 0; void fetchNotifications(false, 1);
          }}>通知有更新，回到最新</button>}
          <div ref={scroller} data-inbox-scroll aria-busy={moving} onScroll={e => {
            if (isOpen && !loading && !changing && !stale && shownCategory) trail().offsets[notifPage] = e.currentTarget.scrollTop;
          }} className="min-h-0 flex-1 space-y-2.5 overflow-y-auto overscroll-contain p-3 sm:p-4 [overflow-anchor:none]">
            {loading ? (
              <div className="space-y-2.5 py-1" aria-busy="true" aria-label="通知加载中">
                {[0, 1, 2, 3].map((i) => (
                  <div key={i} className="flex gap-2.5 rounded-xl border border-wb-border-subtle p-3">
                    <div className="wb-skel h-8 w-8 shrink-0 rounded-full" />
                    <div className="flex-1 space-y-1.5">
                      <div className="wb-skel h-3 w-2/3 rounded" />
                      <div className="wb-skel h-3 w-full rounded" />
                    </div>
                  </div>
                ))}
              </div>
            ) : shownCategory && (
              <div key={shownCategory + ':' + notifPage} inert={moving || stale}
                className="relative space-y-2.5">
                  <AnimatePresence initial={false} mode="popLayout">
                  {filteredNotifications.length > 0 ? (
                    filteredNotifications.map((item) => {
                      const count = item.group_total || 1;
                      const summary = count > 1 && item.action_type === "comment" ? "同一篇帖子收到 " + count + " 条评论" : null;
                      return (
                      <motion.div
                        layout={false}
                        data-inbox-card
                        exit={motionProfile.lively && filteredNotifications.length <= 40 ? { opacity: 0, x: 18, scale: 0.98 } : undefined}
                        transition={{ ...motionProfile.dismiss, layout: motionProfile.layout }}
                        key={item.id}
                        onClick={(event) => {
                          if ((item.group_total || 1) > 1) event.currentTarget.querySelector<HTMLButtonElement>('.wb-inbox-stack button[aria-expanded]')?.click();
                          else handleItemClick(item);
                        }}
                        data-stack={(item.group_total || 1) > 1 ? expanded === item.id ? 'open' : 'closed' : undefined}
                        className={`wb-notice-card p-3.5 rounded-2xl border transition-[background-color,border-color,opacity] cursor-pointer group relative ${
                          item.is_read
                            ? 'bg-wb-bg-surface border-wb-border-subtle hover:border-wb-border-strong opacity-80'
                            : 'bg-wb-bg-subtle/80 border-wb-text-primary/30 shadow-sm'
                        }`}
                      >
                        <div className="flex flex-wrap items-start gap-2 sm:gap-3">
                          {/* 类型专属单色矢量徽标 */}
                          <div className="p-2 rounded-xl bg-wb-bg-surface border border-wb-border-subtle text-wb-text-primary flex-shrink-0 mt-0.5">
                            {item.action_type === 'game_invite' && <Gamepad2 className="w-4 h-4 text-wb-brand" />}
                            {item.action_type === 'chat_message' && <MessageSquare className="w-4 h-4 text-wb-info" />}
                            {['group_apply', 'group_apply_approved', 'group_apply_rejected', 'group_invite', 'group_owner_transferred', 'group_kicked'].includes(item.action_type) && <Users className="w-4 h-4 text-wb-info" />}
                            {item.action_type === 'level_up' && <Award className="w-4 h-4" />}
                            {item.action_type === 'level_down' && <Sparkles className="w-4 h-4" />}
                            {['comment', 'reply', 'food_comment', 'food_reply'].includes(item.action_type) && <MessageSquare className="w-4 h-4" />}
                            {['like_post', 'food_like'].includes(item.action_type) && <Heart className="w-4 h-4" />}
                            {item.action_type === 'like_comment' && <Heart className="w-4 h-4" />}
                            {item.action_type === 'book_chapter' && <BookOpen className="w-4 h-4 text-wb-brand" />}
                            {item.action_type === 'accepted_solution' && <MessageSquare className="w-4 h-4" />}
                            {item.action_type === 'essence_post' && <Award className="w-4 h-4" />}
                            {item.action_type === 'follow' && <UserPlus className="w-4 h-4" />}
                            {['system', 'feedback_update'].includes(item.action_type) && <Sparkles className="w-4 h-4" />}

                            {item.action_type === 'ai_daily_digest' && <Sparkles className="w-4 h-4 text-wb-brand" />}
                          </div>

                          <div className="flex-1 basis-36 space-y-1 min-w-0 [overflow-wrap:anywhere]">
                            <div className="flex items-center justify-between">
                              <span className="text-2xs font-semibold text-wb-text-primary truncate">
                                {item.action_type === 'feedback_update' && '反馈进度'}
                                {item.action_type === 'game_invite' && '棋类对战邀请'}

                                {item.action_type === 'chat_message' && (item.sender_nickname ? `${item.sender_nickname} 发来私信` : `@${item.sender_username || '用户'} 发来私信`)}
                                {item.action_type === 'group_apply' && '群聊加入申请'}
                                {item.action_type === 'group_apply_approved' && '入群申请已批准'}
                                {item.action_type === 'group_apply_rejected' && '入群申请已拒绝'}
                                {item.action_type === 'group_invite' && '群聊邀请通知'}
                                {item.action_type === 'group_owner_transferred' && '群主身份变更'}
                                {item.action_type === 'group_kicked' && '群聊成员变更'}
                                {item.action_type === 'level_up' && '等级特权晋升'}
                                {item.action_type === 'level_down' && '等级调整通知'}
                                {item.action_type === 'comment' && '收到新的评论'}
                                {item.action_type === 'reply' && '收到楼层回复'}
                                {item.action_type === 'like_post' && '帖子点赞'}
                                {item.action_type === 'like_comment' && '评论点赞'}
                                {item.action_type === 'book_chapter' && '追更 · 新章节'}
                                {item.action_type === 'accepted_solution' && '解答被采纳'}
                                {item.action_type === 'essence_post' && '文章被设为精华'}
                                {item.action_type === 'follow' && '新增极客关注'}
                                {item.action_type === 'system' && '系统通告'}

                                {item.action_type === 'ai_daily_digest' && 'AI 回复日报'}
                              </span>
                              <span className="text-3xs text-wb-text-muted font-mono flex-shrink-0 ml-2">
                                {formatChatTime(item.created_at)}
                              </span>
                            </div>
                            {summary && <p className="text-sm font-semibold text-wb-text-primary [overflow-wrap:anywhere]">{summary}</p>}
                            <p className="text-xs text-wb-text-secondary leading-relaxed [overflow-wrap:anywhere]" data-group-summary={!!summary || undefined}>
                              {summary && <span className="text-wb-text-muted">最新 · </span>}{item.brief}
                            </p>
                            {resolveNotificationNav(item) !== 'none' && (
                              <button type="button" onClick={(e) => { e.stopPropagation(); handleItemClick(item); }}
                                className="min-h-11 sm:min-h-9 flex items-center gap-1 text-xs text-wb-text-primary font-medium">
                                <span>
                                  {item.action_type === 'game_invite'
                                    ? '前往摸鱼游乐场'


                                    : item.action_type === 'chat_message'
                                    ? '进入私聊对话'
                                    : ['group_apply', 'group_apply_approved', 'group_apply_rejected', 'group_invite', 'group_owner_transferred', 'group_kicked'].includes(item.action_type)
                                    ? '进入群聊频道'
                                    : item.action_type === 'follow'
                                    ? '查看极客空间'
                                    : ['level_up', 'level_down', 'system'].includes(item.action_type)
                                    ? '查看我的主页'
                                    : '查看关联内容'}
                                </span>
                                <ChevronRight className="w-3 h-3" />
                              </button>
                            )}
                          </div>

                          {/* 操作按钮组：放在同一个 flex 容器里右对齐。
                              以前两个按钮各自 absolute 定位（right-2.5 / right-9），
                              窄卡片下会与时间文字挤在一起、甚至互相重叠。 */}
                          <div className="flex max-w-full flex-wrap items-center gap-1 self-start ml-auto opacity-80 sm:opacity-0 sm:group-hover:opacity-100 focus-within:opacity-100 transition-opacity">
                            {item.action_type === 'game_invite' && item.target_id && (
                              <div className="flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
                                <button
                                  type="button"
                                  title="接受对战邀请"
                                  disabled={actionPending} onClick={(e) => {
                                    e.stopPropagation();
                                    void runAction(async () => {
                                      try {
                                        await apiClient.post(`/battles/${item.target_id}/accept`);
                                        await markNotificationRead(item);
                                        onClose();
                                        window.location.href = `/404?zone=versus&match=${item.target_id}`;
                                      } catch {
                                        // 已接受/过期的邀请仍可进大厅查看
                                        window.location.href = '/404?zone=versus';
                                      }
                                    });
                                  }}
                                  className="wb-icon-action rounded-lg text-wb-success hover:bg-wb-success/10 transition-colors text-3xs font-semibold"
                                >接受</button>
                                <button
                                  type="button"
                                  title="拒绝对战邀请"
                                  disabled={actionPending} onClick={(e) => {
                                    e.stopPropagation();
                                    void runAction(async () => {
                                      try {
                                        await apiClient.post(`/battles/${item.target_id}/decline`);
                                        await markNotificationRead(item);
                                        setNotifications((prev) => prev.filter((n) => n.id !== item.id));
                                      } catch { /* 容错 */ }
                                    });
                                  }}
                                  className="wb-icon-action rounded-lg text-wb-text-muted hover:text-wb-danger transition-colors text-3xs"
                                >拒绝</button>
                              </div>
                            )}
                            {!item.is_read && (
                              <button
                                type="button"
                                disabled={actionPending} onClick={(e) => { e.stopPropagation(); void runAction(() => handleMarkReadItem(item.id, e)); }}
                                title="标为已读" aria-label={(item.group_total || 1) > 1 ? '整组标为已读' : '标为已读'}
                                className="wb-icon-action rounded-lg text-wb-text-muted hover:text-wb-success hover:bg-wb-success/10 transition-colors"
                              >
                                <CheckCheck className="w-3.5 h-3.5" />
                              </button>
                            )}
                            {(item.group_total || 1) <= 1 && <button
                              type="button"
                              disabled={actionPending} onClick={(e) => { e.stopPropagation(); void runAction(() => handleDeleteItem(item.id, e)); }}
                              title="删除此通知"
                              className="wb-icon-action rounded-lg text-wb-text-muted hover:text-wb-danger hover:bg-wb-danger/10 transition-colors"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>}
                          </div>
                        </div>
                        {(item.group_total || 1) > 1 && <NotificationStack item={item} open={expanded === item.id}
                          key={item.id}
                          siblingOpen={!!expanded && expanded !== item.id}
                          busy={actionPending} toggle={button => switchStack(item.id, button)}
                          visit={handleItemClick} remove={id => void runAction(() => handleDeleteItem(id))} />}
                      </motion.div>
                      );
                    })
                  ) : (
                    <div key="empty" className="wb-empty py-16 text-center text-xs text-wb-text-muted space-y-2">
                      <Bell className="w-8 h-8 mx-auto text-wb-text-muted stroke-1 opacity-50" />
                      <p>暂无任何新的系统或互动消息</p>
                    </div>
                  )}

                  </AnimatePresence>

              </div>
            )}
          </div>
          {retryPage && <button type="button" className="min-h-10 shrink-0 text-xs text-wb-brand"
            onClick={e => {
              e.currentTarget.parentElement?.querySelector<HTMLButtonElement>('[aria-pressed=true]')?.focus({ preventScroll: true });
              go(retryPage);
            }}>加载失败，重试第 {retryPage} 页{stale && '（上方仍是原分类）'}</button>}
          {moving && shownCategory && (stale || (notifPage === 1 && !hasMoreNotifs)) &&
            <p role="status" className="shrink-0 py-1 text-center text-xs text-wb-text-muted">正在加载，暂时保留原列表…</p>}
          <PageStepper keepFocus blocked={stale} name="通知" page={notifPage} more={hasMoreNotifs} busy={changing || actionPending} onPage={go} />
        </motion.div>
      </PresenceLayer>
      )}
    </AnimatePresence>,
    document.body
  );
};
