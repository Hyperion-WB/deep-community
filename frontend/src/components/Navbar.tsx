import { QuickChatMenu } from './QuickChat';
import { useCheckinStatus } from '../hooks/useCheckinStatus';
import { GlassLight } from './GlassLight';
import { useMotionProfile } from '../utils/motion';
import React, { useState, useEffect, useRef } from 'react';
import { motion } from 'framer-motion';
import {
  Compass,
  PenTool,
  MessageSquare,
  ShieldCheck,
  LogOut,
  User as UserIcon,
  Bell,
  CircleHelp,
  Newspaper,
  Lightbulb,
  Volume2,
  Sparkles,
  LayoutGrid,
  Calendar,
  Search,
  ScanLine,
  Ellipsis,
  X,
} from 'lucide-react';
import { ThemeCapsule } from './ThemeCapsule';
import { UserAvatar } from './UserAvatar';
import { OnlineAvatar } from './OnlineAvatar';
import { useScrollVisibility } from '../hooks/useScrollVisibility';
import type { UserProfile } from '../types';
import { usePortalMode } from '../utils/portalMode';
import { apiClient } from '../api/client';
import { QrScannerModal } from './QrScannerModal';

// Arrow keys only move focus; Enter/Space still activate through the existing navigation path.
function moveNavFocus(event: React.KeyboardEvent<HTMLElement>) {
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey ||
      !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
  const items = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>(':scope > button:enabled'));
  const index = items.indexOf(event.target as HTMLButtonElement);
  if (index < 0) return;
  event.preventDefault();
  const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1
    : (index + (event.key === 'ArrowRight' ? 1 : -1) + items.length) % items.length;
  items[next].focus({ preventScroll: true });
  const rail = event.currentTarget;
  const rect = items[next].getBoundingClientRect();
  const bounds = rail.getBoundingClientRect();
  if (rect.left < bounds.left) rail.scrollLeft += rect.left - bounds.left;
  else if (rect.right > bounds.right) rail.scrollLeft += rect.right - bounds.right;
}

interface Props {
  user: UserProfile | null;
  currentTab: string;
  onSelectTab: (tab: string, helpTopic?: string) => void;
  onPreloadTab?: (tab: string) => void;
  onOpenAuth: (pendingTab?: string) => void;
  onSelectUser: (username: string) => void;
  onSelectPost: (id: string) => void;
  onLogout: () => void;
  onQuickChat?: () => void;
  showQuickChatMenu?: boolean;
  onOpenNotifications?: () => void;
  unreadCount?: number;
  unreadChatCount?: number;
  hasAnnouncements?: boolean;
  /** 是否存在尚未确认的新公告（决定黑色小角标是否显示） */
  hasUnreadAnnouncement?: boolean;
  isAnnouncementCollapsed?: boolean;
  onToggleAnnouncement?: () => void;
}

export const Navbar: React.FC<Props> = ({
  user,
  currentTab,
  onSelectTab,
  onPreloadTab,
  onOpenAuth,
  onSelectUser,
  onLogout,
  onQuickChat,
  showQuickChatMenu,
  onSelectPost,
  onOpenNotifications,
  unreadCount = 0,
  unreadChatCount = 0,
  hasAnnouncements = false,
  hasUnreadAnnouncement = false,
  isAnnouncementCollapsed = false,
  onToggleAnnouncement,
}) => {
  const motionProfile = useMotionProfile();
  const [portalMode, changePortalMode] = usePortalMode();
  const checkin = useCheckinStatus(user?.id);
  const checkedIn = user ? checkin.display?.checked_today : false;
  const checkinLabel = checkedIn ? '已签到' : checkin.failed ? '待确认' : checkedIn === false ? '签到' : '同步中';
  const [proSearch, setProSearch] = useState(() => {
    try { return localStorage.getItem('wb_pro_search') || ''; } catch { return ''; }
  });

  const [proSearchOpen, setProSearchOpen] = useState(false);
  const [proSearchCompactOpen, setProSearchCompactOpen] = useState(false);
  const [proPosts, setProPosts] = useState<{ id: string; title: string }[]>([]);
  const [searchRetry, setSearchRetry] = useState(0);
  const [proUsers, setProUsers] = useState<{ username: string; nickname: string }[]>([]);
  const [proUsersStatus, setProUsersStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const userSearchQuery = Array.from(proSearch.trim()).slice(0, 40).join('');
  // 页面内「清除搜索」会广播该事件，导航栏输入框同步清空，避免两处状态不一致
  useEffect(() => {
    const handler = (event: Event) => setProSearch(String((event as CustomEvent<string>).detail || ''));
    window.addEventListener('geek:pro-search', handler);
    return () => window.removeEventListener('geek:pro-search', handler);
  }, []);

  useEffect(() => {
    setProUsers([]);
    setProPosts([]);
    setProUsersStatus('loading');
    if (!user || portalMode !== 'pro' || (!proSearchOpen && !proSearchCompactOpen) || !userSearchQuery) return;
    const request = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const { data } = await apiClient.get<{ users: typeof proUsers; posts: typeof proPosts }>('/search/suggest', {
          params: { q: userSearchQuery, limit: 8 }, signal: request.signal,
        });
        if (request.signal.aborted) return;
        setProUsers(data.users);
        setProPosts(data.posts || []);
        setProUsersStatus('ready');
      } catch {
        if (!request.signal.aborted) setProUsersStatus('error');
      }
    }, 220);
    return () => { window.clearTimeout(timer); request.abort(); };
  }, [user?.id, portalMode, proSearchOpen, proSearchCompactOpen, userSearchQuery, searchRetry]);
  const compactSearchTrigger = useRef<HTMLButtonElement>(null);
  const closeSuggest = () => {
    if (proSearchCompactOpen) compactSearchTrigger.current?.focus({ preventScroll: true });
    setProSearchOpen(false);
    setProSearchCompactOpen(false);
  };
  const suggestions = userSearchQuery && (
    <div className="wb-menu-panel wb-menu-below absolute inset-x-0 top-full z-50 mt-2 max-h-[60vh] overflow-y-auto rounded-xl border border-wb-border-subtle bg-wb-bg-surface p-2 text-xs shadow-lg xl:left-auto xl:w-80">
      {proUsersStatus === 'loading' ? <p role="status">正在搜索…</p> :
        proUsersStatus === 'error' ? <button type="button" className="p-2 underline" onClick={() => setSearchRetry(v => v + 1)}>搜索失败 · 重试</button> :
        <>
          <strong>帖子</strong>
          {!proPosts.length && <p className="p-2 text-wb-text-muted">未找到相关帖子</p>}
          {proPosts.map(post => <button key={post.id} className="block w-full truncate rounded-lg p-2 text-left hover:bg-wb-bg-subtle"
            onClick={() => { closeSuggest(); onSelectPost(post.id); }}>{post.title}</button>)}
          <strong>用户</strong>
          {!proUsers.length && <p className="p-2 text-wb-text-muted">未找到相关用户</p>}
          {proUsers.map(({username, nickname}) => <button key={username} className="block w-full truncate rounded-lg p-2 text-left hover:bg-wb-bg-subtle"
            onClick={() => { closeSuggest(); onSelectUser(username); }}>{nickname} · @{username}</button>)}
        </>}
    </div>
  );

  const isSuperAdmin = user?.role === 'super_admin' || user?.role === 'admin';
  const isAdmin = ['super_admin', 'admin', 'moderator', 'auditor'].includes(user?.role || '');

  // 桌面端导航列表
  const navItems = [
    { key: 'home', label: '发现', icon: Compass },
    { key: 'feedback', label: '反馈', icon: Lightbulb },
    { key: 'write', label: '写帖', icon: PenTool },
  ];

  if (isSuperAdmin) {
    navItems.push({ key: 'daily', label: '日报', icon: Newspaper });
  }

  navItems.push({ key: 'chat', label: '私聊', icon: MessageSquare });


  if (isAdmin) {
    navItems.push({ key: 'admin', label: '管理', icon: ShieldCheck });
  }

  // 移动端核心导航配置
  const mobileNavItems: {
    key: string;
    label: string;
    icon: any;
    requiresAuth: boolean;
    badge?: number;
  }[] = [
    { key: 'home', label: '发现', icon: Compass, requiresAuth: false },
    { key: 'feedback', label: '反馈', icon: Lightbulb, requiresAuth: false },
    { key: 'write', label: '写帖', icon: PenTool, requiresAuth: true },
    { key: 'chat', label: '私聊', icon: MessageSquare, requiresAuth: true, badge: unreadChatCount },
    {
      key: 'profile',
      label: user ? '我的' : '登录',
      icon: user ? null : UserIcon,
      requiresAuth: !user,
    },
  ];


  const activeMobileIndex = mobileNavItems.findIndex((item) => item.key === currentTab);
  const hasActiveMobile = activeMobileIndex !== -1;

  const scrolling = useScrollVisibility();
  const [dockKeyboard, setDockKeyboard] = useState(false);
  const navHidden = scrolling && !dockKeyboard;
  const [scanOpen, setScanOpen] = useState(false);
  // 滚动后加深投影：内容顶到导航下方时，靠一道柔和暗影把两者分开
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);
  // 文章读完（滚到底）时把底栏带回来，否则用户只能退出详情才能换频道
  const handleLogoClick = () => {

    onSelectTab('home');
  };
  const [atArticleEnd, setAtArticleEnd] = useState(false);
  useEffect(() => {
    const onEnd = (e: Event) => setAtArticleEnd(Boolean((e as CustomEvent).detail));
    window.addEventListener('geek:article-bottom', onEnd as EventListener);
    return () => window.removeEventListener('geek:article-bottom', onEnd as EventListener);
  }, []);
  useEffect(() => {
    setAtArticleEnd(false);
  }, [currentTab]);
  // 手机端聊天：专业版聊天区占满视口，底部 Dock 会压住输入栏，进入会话时隐藏
  const [chatInConversation, setChatInConversation] = useState(false);
  useEffect(() => {
    const handler = (e: Event) =>
      setChatInConversation(Boolean((e as CustomEvent<boolean>).detail));
    window.addEventListener('geek:chat-conversation-open', handler);
    return () => window.removeEventListener('geek:chat-conversation-open', handler);
  }, []);
  useEffect(() => {
    if (currentTab !== 'chat') setChatInConversation(false);
  }, [currentTab]);
  // 编辑器也必须保留底栏，否则页面内无法切换到其他频道；
  // 详情页只在读到底部时出现，其余时候让位给悬浮评论栏，避免两层叠加。
  const showDockBar = (currentTab !== '' || atArticleEnd)

    && !(currentTab === 'chat' && chatInConversation && portalMode === 'pro');
  const compactMenu = useRef<HTMLDetailsElement>(null);
  const selectCompactAction = (action: () => void) => {
    if (compactMenu.current) compactMenu.current.open = false;
    action();
  };


  return (
    <>
      {/* 顶部悬浮导航条 (全部使用统一规格胶囊组件，移动端自适应无挤压) */}
      <header data-navbar={portalMode} data-scrolled={scrolled} className={portalMode === 'pro'
        ? `sticky top-0 z-50 w-full bg-wb-bg-surface/95 dark:bg-zinc-900/95 backdrop-blur-md border-b border-wb-border-subtle transition-shadow duration-200 ${scrolled ? 'shadow-xs' : ''}`
        : 'sticky top-2 sm:top-3 z-50 max-w-6xl mx-auto px-2 sm:px-4 w-full'}>
        <div
          className={portalMode === 'pro'
            ? 'max-w-[1680px] mx-auto px-2.5 sm:px-6 h-14 flex min-w-0 items-center justify-between gap-1.5 xl:gap-4 w-full'
            : `wb-navigation flex items-center justify-between gap-1.5 sm:gap-2 px-2.5 sm:px-3.5 py-1.5 frost rounded-capsule max-w-full transition-shadow duration-300 ${
                scrolled
                  ? 'border border-wb-border-subtle shadow-[0_10px_30px_-14px_rgba(15,23,42,0.28)] dark:shadow-[0_12px_34px_-14px_rgba(0,0,0,0.7)]'
                  : 'border border-wb-border-subtle/60 shadow-none'
              }`}
        >
          {motionProfile.lively && <GlassLight />}
          {/* 极简 Logo */}
          <button
            type="button"
            onClick={handleLogoClick}
            aria-label="前往发现"
            title="发现"
            className="flex h-8 items-center gap-1.5 sm:gap-2 cursor-pointer select-none group shrink-0"
          >
            <img loading="lazy" decoding="async"
              src="/logo.svg"
              alt=""
              className="w-7 h-7 rounded-xl object-contain transition-transform duration-200 group-hover:scale-105"
            />
          </button>

          {/* 桌面端核心导航: 严格统一 h-9 胶囊 */}
          <nav aria-label="主导航" onKeyDown={moveNavFocus} className={portalMode === 'pro'
            ? 'wb-nav-scroll hidden lg:flex min-w-0 items-center gap-1 flex-1 px-0.5 justify-center [justify-content:safe_center] relative select-none'
            : 'hidden lg:flex items-center h-9 p-0.5 bg-wb-capsule-track rounded-capsule border border-wb-border-subtle relative select-none flex-shrink-0'}>
            {navItems.map((item) => {
              const Icon = item.icon;
              const isActive = currentTab === item.key;
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => {
                    // 仅「写帖 / 私聊」需要登录态；反馈等页面游客可浏览，与移动端 Dock 保持一致
                    if (!user && (item.key === 'write' || item.key === 'chat')) {
                      onOpenAuth(item.key);
                    } else {
                      onSelectTab(item.key);
                    }
                  }}
                  onMouseEnter={() => onPreloadTab?.(item.key)}
                  onFocus={() => onPreloadTab?.(item.key)}
                  title={item.label}
                  aria-label={item.label}
                  aria-current={isActive ? 'page' : undefined}
                  className={`relative z-10 ${portalMode === 'pro' ? 'h-8 px-2 rounded-md' : 'h-8 px-3 rounded-capsule'} text-xs font-medium transition-colors duration-200 flex items-center gap-1.5 select-none whitespace-nowrap flex-shrink-0 ${
                    isActive
                      ? (portalMode === 'pro' ? 'text-wb-bg-page font-bold' : 'text-wb-text-primary font-semibold')
                      : 'text-wb-text-secondary hover:text-wb-text-primary'
                  }`}
                >
                  {isActive && (
                    <motion.div
                      layoutId="navbar-pill-desktop"
                      transition={motionProfile.spring({ type: 'tween', duration: 0.22, ease: 'easeOut' })}
                      className={portalMode === 'pro'
                        ? 'wb-lens wb-lens-ink absolute inset-0 bg-wb-text-primary rounded-md shadow-xs -z-10'
                        : 'wb-lens absolute inset-0 bg-wb-capsule-thumb rounded-capsule shadow-capsule -z-10'}
                    />
                  )}
                  <div className="relative flex items-center justify-center flex-shrink-0">
                    <Icon className="w-3.5 h-3.5" />
                    {item.key === 'chat' && unreadChatCount > 0 && (
                      <span className="absolute -top-1 -right-1 flex h-2 w-2 pointer-events-none">
                        <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-wb-danger opacity-75" />
                        <span className="relative inline-flex rounded-full h-2 w-2 bg-wb-danger ring-2 ring-wb-bg-surface" />
                      </span>
                    )}
                  </div>
                  <span className="whitespace-nowrap">{item.label}</span>
                </button>
              );
            })}
          </nav>

          {/* 专业版：搜索集中到顶部通栏，输入实时驱动专业版首页信息流 */}
          {user && portalMode === 'pro' && (
            <>
            <button ref={compactSearchTrigger} type="button" aria-expanded={proSearchCompactOpen} aria-label="打开搜索" onClick={() => setProSearchCompactOpen(true)} className="wb-pressable flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-wb-border-subtle bg-wb-bg-subtle text-wb-text-secondary hover:text-wb-text-primary h-8 w-8 xl:hidden"><Search className="h-4 w-4"/></button>
            <div className="wb-search-rubber relative hidden items-center h-8 px-2.5 rounded-full bg-wb-bg-subtle border border-wb-border-subtle text-wb-text-muted xl:flex xl:w-[200px] xl:flex-none 2xl:w-[280px]"
              onFocus={() => setProSearchOpen(true)}
              onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setProSearchOpen(false); }}
              onKeyDown={(e) => {
                if (e.key === 'Escape' && proSearchOpen) {
                  e.stopPropagation();
                  setProSearchOpen(false);
                  e.currentTarget.querySelector('input')?.focus();
                }
              }}>
              <Search className="w-3.5 h-3.5 shrink-0" />
              <input
                value={proSearch}
                onChange={(e) => {
                  const v = e.target.value;
                  setProSearch(v);
                  setProSearchOpen(true);
                  try { localStorage.setItem('wb_pro_search', v); } catch { /* 忽略 */ }
                  window.dispatchEvent(new CustomEvent('geek:pro-search', { detail: v }));
                }}
                onKeyDown={(e) => {
                  if (e.nativeEvent.isComposing) { e.stopPropagation(); return; }
                  if (e.key === 'Escape' && !proSearchOpen) {
                    setProSearch('');
                    try { localStorage.removeItem('wb_pro_search'); } catch { /* 忽略 */ }
                    window.dispatchEvent(new CustomEvent('geek:pro-search', { detail: '' }));
                    (e.target as HTMLInputElement).blur();
                  }
                }}
                placeholder="搜索帖子、技术讨论与极客..."
                aria-label="专业版全站搜索"
                className="min-w-0 flex-1 ml-1.5 bg-transparent outline-none text-3xs text-wb-text-primary placeholder:text-wb-text-muted"
              />
              {proSearch && (
                <button
                  type="button"
                  aria-label="清除搜索"
                  title="清除搜索"
                  onClick={() => {
                    setProSearch('');
                    setProSearchOpen(false);
                    try { localStorage.removeItem('wb_pro_search'); } catch { /* 忽略 */ }
                    window.dispatchEvent(new CustomEvent('geek:pro-search', { detail: '' }));
                  }}
                  className="wb-icon-action shrink-0 rounded-full text-wb-text-muted transition-colors hover:text-wb-text-primary"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
              {proSearchOpen && suggestions}
            </div>
            {proSearchCompactOpen && <div className="wb-menu-below fixed inset-x-3 top-3 z-[140] flex items-center gap-2 rounded-2xl border border-wb-border-subtle bg-wb-bg-surface p-2 shadow-2xl xl:hidden"><Search className="ml-1 h-4 w-4 shrink-0 text-wb-text-muted"/><input autoFocus value={proSearch} onChange={(event) => { const value = event.target.value; setProSearch(value); setProSearchOpen(true); try { localStorage.setItem('wb_pro_search', value); } catch { /* 忽略 */ } window.dispatchEvent(new CustomEvent('geek:pro-search', { detail: value })); }} onKeyDown={(event) => { if (event.key === 'Escape') closeSuggest(); }} placeholder="搜索帖子、技术讨论与极客…" aria-label="专业版全站搜索" className="min-w-0 flex-1 bg-transparent py-2 text-sm text-wb-text-primary outline-none placeholder:text-wb-text-muted"/><button type="button" aria-label="关闭搜索" onClick={closeSuggest} className="rounded-lg px-2 py-2 text-xs text-wb-text-muted hover:bg-wb-bg-subtle">关闭</button>{suggestions}</div>}
            </>
          )}

          {/* 右侧交互区: 公告收纳球 + 主题切换 + 消息中心 + 用户头像 / 登录 (移动端自适应紧凑 w-8/w-9，绝不挤出屏幕) */}
          <div className="wb-nav-tools flex shrink-0 items-center gap-1 sm:gap-2">
            {/* 全站公告入口：收起时恒显示；有未确认的新公告时额外亮起黑色小角标 */}
            {hasAnnouncements && (isAnnouncementCollapsed || hasUnreadAnnouncement) && (
              <motion.button
                type="button"
                initial={{ scale: 0.6, opacity: 0 }}
                animate={{ scale: 1, opacity: 1 }}
                exit={{ scale: 0.6, opacity: 0 }}
                whileHover={{ scale: 1.08 }}
                whileTap={{ scale: 0.94 }}
                onClick={onToggleAnnouncement}
                title={
                  hasUnreadAnnouncement
                    ? '有新的社区公告 (点击查看)'
                    : '全站公告与更新日志 (点击展开)'
                }
                className="wb-pressable relative flex items-center justify-center w-8 h-8 h-8 w-8 rounded-capsule bg-wb-bg-subtle border border-wb-border-subtle text-wb-text-secondary hover:text-wb-text-primary transition-colors shrink-0 cursor-pointer"
              >
                <Volume2 className="w-3.5 h-3.5 text-wb-text-primary" />
                {hasUnreadAnnouncement && (
                  <span className="absolute top-1.5 right-1.5 sm:top-2 sm:right-2 flex h-2 w-2 pointer-events-none">
                    <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-wb-text-primary opacity-40" />
                    <span className="relative inline-flex rounded-full h-2 w-2 bg-wb-text-primary" />
                  </span>
                )}
              </motion.button>
            )}

            {/* 门户切换器：经典版 / 专业版，选择会保存到账号长期生效 */}
            <button
              type="button"
              onClick={() => changePortalMode(portalMode === 'pro' ? 'classic' : 'pro')}
              title={portalMode === 'pro' ? '当前：专业版门户 · 点击切换到经典版' : '当前：经典版 · 点击切换到专业版门户'}
              aria-label="切换门户界面"
              className="wb-pressable relative flex items-center justify-center w-8 h-8 h-8 w-8 rounded-capsule bg-wb-bg-subtle border border-wb-border-subtle text-wb-text-secondary hover:text-wb-text-primary transition-colors shrink-0"
            >
              {portalMode === 'pro'
                ? <Sparkles className="w-3.5 h-3.5" />
                : <LayoutGrid className="w-3.5 h-3.5" />}
            </button>

            {/* 专业版顶部签到：迁移包把签到放在通栏右侧，不再只藏在首页左栏 */}
            {portalMode === 'pro' && (
              <button
                type="button"
                onClick={() => onSelectTab('checkin')}
                title={checkin.failed ? '同步失败 · 进入签到页重试' : checkedIn ? '今日已签到 · 查看签到页与打卡日历' : '进入每日签到页'}
                aria-label={`每日签到 · ${checkinLabel}`}
                aria-busy={checkin.loading}
                className={`hidden sm:flex items-center gap-1.5 h-8 px-2.5 rounded-md text-2xs font-semibold transition-colors shrink-0 ${
                  checkedIn !== false || checkin.failed
                    ? 'bg-wb-bg-subtle border border-wb-border-subtle text-wb-text-muted hover:text-wb-text-primary'
                    : 'bg-wb-text-primary border border-transparent text-wb-bg-page hover:opacity-90'
                }`}
              >
                <Calendar className="w-3.5 h-3.5" />
                <span className="min-w-[3em]">{checkinLabel}</span>
              </button>
            )}

            <ThemeCapsule />
            <button type="button" title="帮助中心" aria-label="帮助中心" aria-current={currentTab === 'help' ? 'page' : undefined}
              onClick={() => onSelectTab('help', currentTab === 'chat' ? '聊天与群游戏' : undefined)} onMouseEnter={() => onPreloadTab?.('help')}
              className="wb-pressable grid size-8 shrink-0 place-items-center rounded-capsule border border-wb-border-subtle bg-wb-bg-subtle text-wb-text-secondary hover:text-wb-brand aria-[current=page]:text-wb-brand">
              <CircleHelp size={16} />
            </button>

            {/* 消息通知铃铛 */}
            {user && (
              <button
                type="button"
                onClick={onOpenNotifications}
                title="查看系统与互动消息" aria-label={unreadCount ? '通知，未读 ' + unreadCount + ' 条' : '查看系统与互动消息'}
                className="wb-pressable relative flex items-center justify-center w-8 h-8 h-8 w-8 rounded-capsule bg-wb-bg-subtle border border-wb-border-subtle text-wb-text-secondary hover:text-wb-text-primary transition-colors shrink-0"
              >
                <Bell className="w-3.5 h-3.5" />
                {unreadCount > 0 && (
                  <span className="absolute top-1.5 right-1.5 sm:top-2 sm:right-2 w-2 h-2 rounded-full bg-wb-danger ring-2 ring-wb-bg-surface animate-pulse" />
                )}
              </button>
            )}

            {user ? (
              <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => onSelectTab('profile')}
                  title="查看与修改个人档案"
                  className={`wb-pressable flex items-center justify-center sm:gap-2 h-8 w-8 sm:w-auto sm:px-2.5 rounded-capsule border transition-colors select-none ${
                    currentTab === 'profile'
                      ? 'bg-wb-capsule-track border-wb-border-strong text-wb-text-primary font-semibold'
                      : 'bg-wb-bg-subtle border-wb-border-subtle text-wb-text-secondary hover:text-wb-text-primary'
                  }`}
                >
                  {/* 自己正在使用站点，因此恒为在线；绿点让"当前登录态"更直观 */}
                  <OnlineAvatar online size={22} ringClassName="ring-wb-bg-page">
                    <UserAvatar username={user.username} avatarUrl={user.avatar_url} size={22} />
                  </OnlineAvatar>
                  <span className="hidden max-w-[80px] truncate text-xs font-medium min-[1120px]:inline">
                    {user.nickname || user.username}
                  </span>
                </button>

                {(showQuickChatMenu || onQuickChat) && <QuickChatMenu open={onQuickChat} />}
                <button
                  type="button"
                  onClick={onLogout}
                  title="退出登录"
                  aria-label="退出登录"
                  className="wb-pressable hidden items-center justify-center h-8 w-8 rounded-capsule bg-wb-bg-subtle border border-wb-border-subtle text-wb-text-muted hover:text-wb-danger hover:border-wb-danger/30 transition-colors shrink-0 lg:flex"
                >
                  <LogOut className="w-3.5 h-3.5" />
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => onOpenAuth()}
                className="wb-pressable flex items-center justify-center h-8 px-3 sm:px-4 text-xs font-semibold rounded-capsule bg-wb-text-primary text-wb-bg-page hover:opacity-90 shadow-sm"
              >
                登录
              </button>
            )}

            {user && (
              <details
                ref={compactMenu}
                className="wb-compact-menu relative shrink-0 lg:hidden"
                onBlur={(event) => {
                  if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false;
                }}
                onKeyDown={(event) => {
                  if (event.key !== 'Escape' || !event.currentTarget.open) return;
                  event.stopPropagation();
                  event.currentTarget.open = false;
                  event.currentTarget.querySelector('summary')?.focus();
                }}
              >
                <summary aria-label="更多站点操作" className="wb-pressable grid h-8 w-8 cursor-pointer list-none place-items-center rounded-capsule border border-wb-border-subtle bg-wb-bg-subtle text-wb-text-secondary h-8 w-8">
                  <Ellipsis className="h-4 w-4" />
                </summary>
                <div className="wb-menu-panel wb-menu-below absolute right-0 top-full z-50 mt-2 grid max-h-[min(22rem,65dvh)] w-44 gap-0.5 overflow-y-auto rounded-xl border border-wb-border-subtle bg-wb-bg-surface p-1.5 text-xs shadow-lg">
                  <button type="button" onClick={() => selectCompactAction(() => onSelectTab('checkin'))} className="flex min-h-9 items-center gap-2 rounded-lg px-2 text-left hover:bg-wb-bg-subtle">
                    <Calendar className="h-4 w-4 shrink-0" />每日签到
                  </button>
                  <button type="button" onClick={() => selectCompactAction(() => setScanOpen(true))} className="flex min-h-9 items-center gap-2 rounded-lg px-2 text-left hover:bg-wb-bg-subtle">
                    <ScanLine className="h-4 w-4 shrink-0" />扫一扫
                  </button>
                  {isSuperAdmin && (
                    <button type="button" onClick={() => selectCompactAction(() => onSelectTab('daily'))} className="flex min-h-9 items-center gap-2 rounded-lg px-2 text-left hover:bg-wb-bg-subtle">
                      <Newspaper className="h-4 w-4 shrink-0" />社区日报
                    </button>
                  )}
                  {isAdmin && (
                    <button type="button" onClick={() => selectCompactAction(() => onSelectTab('admin'))} className="flex min-h-9 items-center gap-2 rounded-lg px-2 text-left hover:bg-wb-bg-subtle">
                      <ShieldCheck className="h-4 w-4 shrink-0" />管理
                    </button>
                  )}
                  <button type="button" onClick={() => selectCompactAction(onLogout)} className="flex min-h-9 items-center gap-2 rounded-lg px-2 text-left text-wb-text-muted hover:bg-wb-bg-subtle hover:text-wb-danger">
                    <LogOut className="h-4 w-4 shrink-0" />退出登录
                  </button>
                </div>
              </details>
            )}
          </div>
        </div>
      </header>

      {/* 手机端灵动流体导航浮岛 (Mobile Dock - 纯绝对横向滑移，物理锁定于屏幕底部，杜绝跳动与位移) */}
            {showDockBar && (
<nav
        aria-label="站点导航"
        onKeyDown={moveNavFocus}
        onFocusCapture={event => setDockKeyboard(event.target.matches(':focus-visible'))}
        onBlurCapture={() => setDockKeyboard(false)}
        inert={navHidden}
        className="wb-site-dock fixed z-50 flex items-center justify-between overflow-hidden select-none rounded-capsule border border-wb-border-strong/30 p-1 frost shadow-[0_12px_32px_rgba(0,0,0,0.15)] transition-transform duration-300 ease-out dark:shadow-[0_16px_40px_rgba(0,0,0,0.6)] lg:hidden"
        style={{
          transform: navHidden ? 'translateY(calc(100% + var(--wb-dock-offset) + 1rem))' : 'translateY(0)',
        }}
      >
        {/* 单一纯横向滑动药丸滑块 (无需 layoutId，不受页面高度塌陷、滚动或重新挂载影响，100% 纯横向贴地平移) */}
        {hasActiveMobile && (
          <div className="absolute inset-1 pointer-events-none -z-0">
            <motion.div
              className="wb-lens h-full rounded-capsule bg-wb-bg-elevated shadow-sm border border-wb-border-strong/20"
              style={{ width: `${100 / mobileNavItems.length}%` }}
              initial={false}
              animate={{
                x: `${activeMobileIndex * 100}%`,
              }}
              transition={{
                x: motionProfile.spring({ type: 'spring', stiffness: 420, damping: 36 }),
              }}
            >
              {motionProfile.lively && <span key={currentTab} className="wb-glint" />}
            </motion.div>
          </div>
        )}

        {mobileNavItems.map((item) => {
          const isActive = currentTab === item.key;
          const Icon = item.icon;
          return (
            <button
              key={item.key}
              type="button"
              onClick={() => {
                if (item.requiresAuth && !user) {
                  onOpenAuth(item.key);
                } else {
                  // 手机端点「私聊」应进「私聊 + 群聊」列表，而不是上次打开的具体群聊
                  if (item.key === 'chat') {
                    window.dispatchEvent(new CustomEvent('geek:chat-show-list'));
                  }
                  onSelectTab(item.key);
                }
              }}
              aria-current={isActive ? 'page' : undefined}
              aria-label={item.badge ? item.label + '，未读 ' + item.badge + ' 条' : item.label}
              className="relative z-10 flex h-full min-w-0 flex-1 flex-col items-center justify-center rounded-capsule py-1 select-none transition-transform duration-100 active:scale-90"
            >
              <div className="relative flex items-center justify-center">
                {item.key === 'profile' && user ? (
                  <UserAvatar
                    username={user.username}
                    avatarUrl={user.avatar_url}
                    size={18}
                    className="mb-0.5"
                  />
                ) : Icon ? (
                  <Icon
                    className={`w-4 h-4 mb-0.5 transition-colors ${
                      isActive
                        ? 'text-wb-text-primary'
                        : 'text-wb-text-muted'
                    }`}
                  />
                ) : null}
                {item.badge && item.badge > 0 ? (
                  <span className="absolute -top-1 -right-1.5 flex h-2.5 w-2.5 pointer-events-none">
                    <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-wb-danger opacity-75" />
                    <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-wb-danger ring-2 ring-wb-bg-surface" />
                  </span>
                ) : null}
              </div>
              <span
                className={`text-3xs tracking-tight transition-colors ${
                  isActive
                    ? 'text-wb-text-primary font-bold'
                    : 'text-wb-text-muted'
                }`}
              >
                {item.label}
              </span>
            </button>
          );
        })}
      </nav>
      )}
      {scanOpen && <QrScannerModal onClose={() => setScanOpen(false)} />}
    </>
  );
};
