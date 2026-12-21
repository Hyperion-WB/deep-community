import { useTrafficView } from './hooks/useTrafficView';
import { cheer } from './components/desktop-pet/events';
import { validUndercoverNotice, type UndercoverMatchNotice } from './hooks/useUndercoverMatch';
import type { ParagraphBookmark } from './pages/post-detail-popup/novelLocations';
import { shelfSource, shelfReturnLabel, type ShelfSource } from './utils/bookNavigation';
import { FirstSteps } from './components/FirstSteps';
import { quietNow } from './utils/notificationPrefs';
import { animateSwitch } from './hooks/useInteractionMotion';
import { motionScroll, useMotionProfile } from './utils/motion';
import React, { useState, useEffect, useRef } from 'react';
import { createPortal, flushSync } from 'react-dom';
import { motion } from 'framer-motion';
import { QuickChatLauncher, useQuickChat } from './components/QuickChat';
import { Navbar } from './components/Navbar';
import { ModuleBoundary } from './components/ModuleBoundary';
import { AnnouncementTicker, type AnnouncementItem } from './components/AnnouncementTicker';
import { AnnouncementModal } from './components/AnnouncementModal';
import { AuthModal } from './components/AuthModal';
import { QrLoginPage } from './components/QrLoginPage';
import { FloatingBackToTop } from './components/FloatingBackToTop';
import { NotificationDrawer } from './components/NotificationDrawer';
import { BackgroundTextureLayer } from './components/BackgroundTextureLayer';
import { ForcePasswordChangeModal } from './components/ForcePasswordChangeModal';
import { ExternalLinkModal } from './components/ExternalLinkModal';
import { Home } from './pages/Home';
import { Links } from './pages/Links';
import { ToastProvider, useToast } from './components/Toast';
import { ConfirmProvider } from './components/ConfirmModal';
import { apiClient, authSnapshot, authOwner, sameAuthSession, broadcastLogout } from './api/client';
import { GuestGate } from './components/GuestGate';
import { GameCommandBar } from './components/GameCommandBar';
import type { UserProfile } from './types';
import { syncMutedFromCloud } from './utils/muted';
import { usePortalMode, syncPortalFromCloud } from './utils/portalMode';
import { initCdn } from './utils/cdn';
import { fetchBootstrap } from './utils/bootstrap';
import { clearSharedGet } from './utils/sharedGet';
import { CollectionModalHost } from './components/CollectionModalHost';
import { FestivalCelebration, type FestivalPayload } from './components/FestivalCelebration';

const DesktopPet = React.lazy(() => import('./components/desktop-pet'));
const NotFoundGame = React.lazy(() =>
  import('./components/NotFoundGame').then((module) => ({ default: module.NotFoundGame }))
);
const desktopPetQuery = '(min-width: 768px) and (hover: hover) and (pointer: fine)';

// A phone/tablet or the native mobile WebView must not mount the pet even
// when desktop-site mode, a mouse or a wide landscape viewport is used.
function supportsDesktopPet(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  const nav = window.navigator as Navigator & { userAgentData?: { mobile?: boolean; platform?: string } };
  const handheld = nav.userAgentData?.mobile === true || /Android|iOS/i.test(nav.userAgentData?.platform ?? '') ||
    /Android|iPhone|iPad|iPod|Mobile|HarmonyOS|HUAWEI/i.test(nav.userAgent) ||
    (nav.maxTouchPoints > 1 && (nav.platform === 'MacIntel' || /Linux/i.test(nav.platform)));
  return !handheld && window.matchMedia(desktopPetQuery).matches;
}

const desktopPetOptInKey = (userId: string) => `dcpet:manual-opt-in:v2:${userId}`;

function readDesktopPetOptIn(userId: string) {
  try { return window.localStorage.getItem(desktopPetOptInKey(userId)) === '1'; } catch { return false; }
}

// 路由级按需懒加载 (Code Splitting)，避免首页首包臃肿
const PostDetailPopup = React.lazy(() =>
  import('./pages/post-detail-popup').then((m) => ({ default: m.PostDetailPopup }))
);
const Editor = React.lazy(() => import('./pages/Editor').then((m) => ({ default: m.Editor })));
const Bookshelf = React.lazy(() => import('./pages/Bookshelf').then(m => ({ default: m.Bookshelf })));
// 专业版门户按需加载，经典版用户完全不承担这部分体积
const ProHome = React.lazy(() => import('./pages/ProHome').then((m) => ({ default: m.ProHome })));
const Chat = React.lazy(() => import('./pages/Chat').then((m) => ({ default: m.Chat })));
const Profile = React.lazy(() => import('./pages/Profile').then((m) => ({ default: m.Profile })));
const Admin = React.lazy(() => import('./pages/Admin').then((m) => ({ default: m.Admin })));
const HelpCenter = React.lazy(() => import('./pages/HelpCenter').then((m) => ({ default: m.HelpCenter })));
const Feedback = React.lazy(() => import('./pages/Feedback').then((m) => ({ default: m.Feedback })));
const Checkin = React.lazy(() => import('./pages/Checkin').then((m) => ({ default: m.Checkin })));
const HabitCheckin = React.lazy(() => import('./pages/HabitCheckin').then((m) => ({ default: m.HabitCheckin })));
const CommunityRules = React.lazy(() => import('./pages/CommunityRules').then((m) => ({ default: m.CommunityRules })));
const LegalDisclaimer = React.lazy(() => import('./pages/LegalDisclaimer').then((m) => ({ default: m.LegalDisclaimer })));

const PageFallback: React.FC<{ tab?: string }> = ({ tab = 'default' }) => {
  if (tab === 'chat') {
    return (
      <div className="mx-auto grid w-full max-w-[1200px] gap-4 p-4 md:grid-cols-[260px_1fr]" aria-busy="true" aria-label="聊天加载中">
        <div className="space-y-2 rounded-2xl border border-wb-border-subtle bg-wb-bg-surface p-3">
          {[0, 1, 2, 3, 4].map((i) => <div key={i} className="wb-skel h-11 rounded-xl" />)}
        </div>
        <div className="space-y-4 rounded-2xl border border-wb-border-subtle bg-wb-bg-surface p-4">
          <div className="wb-skel h-8 w-48 rounded-lg" />
          <div className="wb-skel ml-auto h-16 w-2/3 rounded-2xl" />
          <div className="wb-skel h-20 w-3/4 rounded-2xl" />
          <div className="wb-skel ml-auto h-14 w-1/2 rounded-2xl" />
        </div>
      </div>
    );
  }
  if (tab === 'write' || tab === 'daily') {
    return (
      <div className="wb-page-skeleton" aria-busy="true" aria-label="编辑器加载中">
        <div className="wb-skel h-9 w-40 rounded-lg" />
        <div className="wb-skel h-10 w-full rounded-xl" />
        <div className="wb-skel h-[46vh] w-full rounded-2xl" />
      </div>
    );
  }
  if (tab === 'feedback') {
    return (
      <div className="wb-page-skeleton" aria-busy="true" aria-label="反馈加载中">
        <div className="wb-skel h-24 w-full rounded-2xl" />
        <div className="flex gap-2">
          <div className="wb-skel h-8 w-20 rounded-full" />
          <div className="wb-skel h-8 w-20 rounded-full" />
          <div className="wb-skel h-8 w-20 rounded-full" />
        </div>
        {[0, 1, 2].map((i) => <div key={i} className="wb-skel h-28 w-full rounded-2xl" />)}
      </div>
    );
  }
  if (tab === 'profile') {
    return (
      <div className="wb-page-skeleton" aria-busy="true" aria-label="个人主页加载中">
        <div className="flex items-center gap-3">
          <div className="wb-skel h-16 w-16 rounded-full" />
          <div className="flex-1 space-y-2">
            <div className="wb-skel h-5 w-40 rounded" />
            <div className="wb-skel h-3 w-64 rounded" />
          </div>
        </div>
        <div className="wb-skel h-10 w-full rounded-xl" />
        <div className="wb-skel h-40 w-full rounded-2xl" />
      </div>
    );
  }
  return (
    <div className="wb-page-skeleton" aria-busy="true" aria-label="模块加载中">
      <div className="wb-skel wb-skel-title" />
      <div className="wb-skel wb-skel-line" />
      <div className="wb-skel wb-skel-card" />
      <div className="wb-skel wb-skel-card short" />
      <span className="wb-skel-note">正在加载模块…</span>
    </div>
  );
};

// 可写入 URL 的页签白名单：刷新后仍停留在原页面
const VALID_TABS = ['home', 'feedback', 'help', 'books', 'write', 'daily', 'chat', 'profile', 'admin', 'rules', 'legal', 'links', 'checkin', 'habit'];


// 只在文章进出时截取快照。普通切页使用 CSS，避免长列表重复绘制。
let activePostTransition: ViewTransition | undefined;
const runViewTransition = (direction: 'open' | 'close', update: () => void) => {
  const root = document.documentElement;
  if (!document.startViewTransition || root.dataset.lowEnd === 'true' ||
      root.dataset.motion === 'off' || root.dataset.motion === 'soft' ||
      window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    update();
    return;
  }
  activePostTransition?.skipTransition();
  root.dataset.postTransition = direction;
  const transition = document.startViewTransition(() => flushSync(update));
  activePostTransition = transition;
  const clear = () => {
    if (activePostTransition !== transition) return;
    activePostTransition = undefined;
    delete root.dataset.postTransition;
  };
  void transition.finished.then(clear, clear);
};


export const AppContent: React.FC = () => {
  const { lively } = useMotionProfile();
  const [qrLoginToken] = useState(() => new URLSearchParams(window.location.search).get('qr_login'));
  const [user, setUser] = useState<UserProfile | null>(null);
  // 身份校验完成后才允许渲染游客门禁，避免已登录用户闪一下弹窗
  const [authChecked, setAuthChecked] = useState(false);
  const [desktopPetSupported, setDesktopPetSupported] = useState(supportsDesktopPet);
  const [desktopPetChoices, setDesktopPetChoices] = useState<Record<string, boolean>>({});
  const desktopPetUserId = authChecked && user ? user.id : null;
  const desktopPetEnabled = desktopPetUserId !== null &&
    (desktopPetChoices[desktopPetUserId] ?? readDesktopPetOptIn(desktopPetUserId));
  const canEnableDesktopPet = desktopPetSupported && Boolean(user);
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const query = window.matchMedia(desktopPetQuery);
    const update = () => setDesktopPetSupported(supportsDesktopPet());
    query.addEventListener('change', update);
    update();
    return () => query.removeEventListener('change', update);
  }, []);
  const changeDesktopPetPreference = (enabled: boolean) => {
    if (desktopPetUserId === null || (enabled && !canEnableDesktopPet)) return;
    const userId = desktopPetUserId;
    try { window.localStorage.setItem(desktopPetOptInKey(userId), enabled ? '1' : '0'); } catch { /* storage disabled */ }
    setDesktopPetChoices(choices => ({ ...choices, [userId]: enabled }));
  };
  // 门户界面：默认经典版，登录后以服务端偏好为准，切换会长期保存
  const [portalMode] = usePortalMode();
  const [currentTab, setCurrentTab] = useState<string>(() => {
    try {
      const tab = new URLSearchParams(window.location.search).get('tab') || '';
      if (VALID_TABS.includes(tab)) return tab;
    } catch {}
    return 'home';
  });

  const [editingDraftId, setEditingDraftId] = useState<string | null>(null);
  const [shelfBookId, setShelfBookId] = useState(() => new URLSearchParams(window.location.search).get('book'));
  const [bookWrite, setBookWrite] = useState(() => new URLSearchParams(window.location.search).get('bookWrite'));

  // 评论深链：通知中心点击、分享链接都写成 ?post=...&comment=...
  // 从 URL 初始化，刷新后依然能定位到那条评论
  // 通知中心每次点击都递增，保证重复点同一条评论也能重新定位
  const [commentFocusSeq, setCommentFocusSeq] = useState(0);
  // 一次性令牌：通知中心点评论类通知时设置，文章页消费后清空。
  // 用令牌而不是递增序号，是因为从首页点通知时文章页是「新挂载」的，
  // 组件内的 ref 会直接用新值初始化，导致「序号没变化」而无法触发开抽屉。
  const [commentsAutoOpenToken, setCommentsAutoOpenToken] = useState<number | null>(null);
  const [targetCommentId, setTargetCommentId] = useState<string | null>(() => {
    try {
      return new URLSearchParams(window.location.search).get('comment') || null;
    } catch {
      return null;
    }
  });
  // 支持 URL 参数深度链接（新开网页多看、直接访问文章）
  const [selectedPostId, setSelectedPostId] = useState<string | null>(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      return params.get('post') || null;
    } catch {
      return null;
    }
  });

  // 记录首页滚动位置，防止返回时刷新到最开始的位置
  const homeScrollYRef = useRef<number>(0);
  React.useLayoutEffect(() => {
    if (selectedPostId || currentTab !== 'home') return;
    const remember = () => { homeScrollYRef.current = Math.max(0, window.scrollY); };
    window.addEventListener('scroll', remember, { passive: true });
    return () => window.removeEventListener('scroll', remember);
  }, [currentTab, selectedPostId]);

  // 当前页签写入 URL：用 replace 而不是 push，避免返回键被页签切换污染
  useEffect(() => {
    try {
      const url = new URL(window.location.href);
      if (currentTab && currentTab !== 'home') url.searchParams.set('tab', currentTab);
      else url.searchParams.delete('tab');
      if (currentTab !== 'books') {
        url.searchParams.delete('book');
        setShelfBookId(null);
      }
      if (currentTab !== 'write') {
        url.searchParams.delete('bookWrite');
        setBookWrite(null);
      }
      if (url.toString() !== window.location.href) {
        window.history.replaceState({ ...window.history.state, tab: currentTab }, '', url.toString());
      }
    } catch {}
  }, [currentTab]);

  const navigateBooks = (tab: 'books' | 'write', bookId?: string, postId?: string, enterFromShelf = false) => {
    if (enterFromShelf && currentTab === 'home' && !selectedPostId) homeScrollYRef.current = window.scrollY;
    const previousSource = shelfSource(window.history.state);
    const origin: ShelfSource | undefined = enterFromShelf ? (currentTab === 'books' ? 'books' : 'home') : previousSource;
    const replace = Boolean(previousSource && !enterFromShelf && tab === 'books' && !postId && selectedPostId);
    const url = new URL(window.location.href);
    for (const param of ['post', 'comment', 'book', 'bookWrite']) url.searchParams.delete(param);
    url.searchParams.set('tab', tab);
    if (tab === 'write') url.searchParams.set('bookWrite', bookId || 'new');
    else if (bookId) url.searchParams.set('book', bookId);
    if (postId) url.searchParams.set('post', postId);
    if (url.toString() !== window.location.href) {
      const state = tab === 'books' && bookId && origin ? { wbShelfSource:origin } : {};
      if (replace) window.history.replaceState(state, '', url.toString());
      else window.history.pushState(state, '', url.toString());
    }
    setShelfBookId(tab === 'books' ? bookId || null : null);
    setBookWrite(tab === 'write' ? bookId || 'new' : null);
    setEditingDraftId(null);
    setTargetCommentId(null);
    setCommentsAutoOpenToken(null);
    setSelectedPostId(postId || null);
    setCurrentTab(tab);
    window.scrollTo({ top: 0, behavior: 'instant' });
  };

  const shelfBackPending = useRef(false);
  const returnFromShelf = () => {
    if (shelfSource(window.history.state)) {
      if (shelfBackPending.current) return;
      shelfBackPending.current = true;
      window.setTimeout(() => { shelfBackPending.current = false; }, 350);
      window.history.back();
      return;
    }
    // Direct or shared link: return safely inside the site without adding a
    // second copy of the destination to history.
    const url = new URL(window.location.href);
    for (const param of ['post', 'comment', 'book', 'bookWrite', 'tab']) url.searchParams.delete(param);
    window.history.replaceState({}, '', url);
    setSelectedPostId(null);
    setTargetCommentId(null);
    setShelfBookId(null);
    setBookWrite(null);
    setCurrentTab('home');
    requestAnimationFrame(() => window.scrollTo({top:homeScrollYRef.current,behavior:'instant'}));
  };

  // 返回保留挂载的列表时只播放阅读器退出，避免列表和卡片再次入场。
  const mainRef = useRef<HTMLElement>(null);
  const lastPost = useRef(selectedPostId);
  const lastTab = useRef(currentTab);
  const lastShelf = useRef(shelfBookId);
  const historyIndex = () => (window as Window & { navigation?: { currentEntry?: { index?: number } } }).navigation?.currentEntry?.index;
  const lastHistoryIndex = useRef(historyIndex());
  const traversal = useRef<number | undefined>(undefined);
  React.useLayoutEffect(() => {
    const returning = !!lastPost.current && !selectedPostId && lastTab.current === currentTab;
    mainRef.current?.toggleAttribute('data-resumed', returning);
    lastPost.current = selectedPostId;
  }, [selectedPostId, currentTab]);
  React.useLayoutEffect(() => {
    const order = ['home', 'feedback', 'write', 'daily', 'chat', 'admin', 'help', 'profile', 'books', 'checkin', 'habit', 'links', 'rules', 'legal'];
    const from = order.indexOf(lastTab.current);
    const to = order.indexOf(currentTab);
    const depth = currentTab === 'books' && lastTab.current === 'books' && shelfBookId !== lastShelf.current
      ? (shelfBookId ? 1 : -1) : 0;
    const direction = traversal.current ?? (depth || to - from);
    traversal.current = undefined;
    lastHistoryIndex.current = historyIndex();
    lastShelf.current = shelfBookId;
    document.documentElement.dataset.navDir = (lively ? direction < 0 : to >= 0 && to < from) ? 'back' : 'forward';
    lastTab.current = currentTab;
    if (!lively || (from === to && !depth) || selectedPostId || activePostTransition ||
        document.documentElement.dataset.lowEnd === 'true' || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const visiblePage = Array.from(mainRef.current?.children ?? []).find(
      (child): child is HTMLElement => child instanceof HTMLElement &&
        child.matches('.wb-route, .wb-chat-tab-enter') && child.style.display !== 'none',
    );
    return animateSwitch(visiblePage ?? null, direction, 'x', true);
  }, [currentTab, lively, selectedPostId, shelfBookId]);

  const [resumeChapter, setResumeChapter] = useState<string>();
  const [novelChapter, setNovelChapter] = useState<{ postId: string; bookmark?: ParagraphBookmark }>();
  const handleSelectPost = (postId: string, commentId?: string | null, openComments = false, resume = false, bookReading = false, keepNovel = false, bookmark?: ParagraphBookmark) => {
    const previousSource = shelfSource(window.history.state);
    const changeChapter = bookReading && Boolean(selectedPostId || (currentTab === 'books' && shelfBookId));
    const source: ShelfSource | undefined = bookReading ? previousSource ||
      (!changeChapter ? (currentTab === 'books' ? 'books' : 'home') : undefined) : undefined;
    if (!selectedPostId && currentTab === 'home') {
      homeScrollYRef.current = window.scrollY;
    }
    const sourceCard = Array.from(document.querySelectorAll<HTMLElement>(`article[data-post-id="${CSS.escape(postId)}"]`))
      .find(card => card.getClientRects().length > 0);
    if (lively && !selectedPostId) {
      const rect = sourceCard?.getBoundingClientRect();
      const origin = rect?.width
        ? `${Math.max(0, Math.min(innerWidth, rect.left + rect.width / 2))}px ${Math.max(0, Math.min(innerHeight, rect.top + rect.height / 2))}px`
        : '50% 50%';
      document.documentElement.style.setProperty('--wb-post-origin', origin);
    }
    const sourceTitle = sourceCard?.querySelector('h1, h2, h3') as HTMLElement | null;
    if (sourceTitle && !lively) {
      sourceTitle.style.viewTransitionName = 'post-title';
      window.setTimeout(() => { sourceTitle.style.viewTransitionName = ''; }, 800);
    }
    runViewTransition('open', () => {
    setResumeChapter(resume ? postId : undefined);
    setNovelChapter(keepNovel ? { postId, bookmark } : undefined);
    setSelectedPostId(postId);
    setTargetCommentId(commentId || null);
    if (commentId) setCommentFocusSeq((n) => n + 1);
    if (openComments) setCommentsAutoOpenToken(Date.now());
    try {
      const url = new URL(window.location.href);
      url.searchParams.set('post', postId);
      if (commentId && !openComments) url.searchParams.set('comment', commentId);
      else url.searchParams.delete('comment');
      const state = { postId, commentId, ...(source ? { wbShelfSource:source } : changeChapter && currentTab === 'books' ? { wbDirectBookReading:true } : {}) };
      if (changeChapter) window.history.replaceState(state, '', url.toString());
      else window.history.pushState(state, '', url.toString());
    } catch {}
    window.scrollTo({ top: 0, behavior: 'instant' });
    });
  };

  const readFromShelf = (postId: string, resume = false) => handleSelectPost(postId, null, false, resume, true);
  const handleBackFromPost = () => {
    setNovelChapter(undefined);
    if (shelfSource(window.history.state) || window.history.state?.wbDirectBookReading || currentTab === 'books') {
      returnFromShelf();
      return;
    }
    runViewTransition('close', () => {
    setSelectedPostId(null);
    setTargetCommentId(null);
    try {
      const url = new URL(window.location.href);
      url.searchParams.delete('post');
      url.searchParams.delete('comment');
      // 页内返回用 replace：再 push 一条会让浏览器返回键把用户弹回文章
      window.history.replaceState({}, '', url.toString());
    } catch {}
    requestAnimationFrame(() => {
      window.scrollTo({ top: currentTab === 'books' ? 0 : homeScrollYRef.current || 0, behavior: 'instant' });
    });
    });
  };

  const preloadTab = (tab: string) => {
    switch (tab) {
      case 'write':
      case 'daily': void import('./pages/Editor'); break;
      case 'books': void import('./pages/Bookshelf'); break;
      case 'help': void import('./pages/HelpCenter'); break;
      case 'feedback': void import('./pages/Feedback'); break;
      case 'chat': void import('./pages/Chat'); break;
      case 'profile': void import('./pages/Profile'); break;
      case 'admin': void import('./pages/Admin'); break;
      case 'checkin': void import('./pages/Checkin'); break;
      case 'habit': void import('./pages/HabitCheckin'); break;


      case 'rules': void import('./pages/CommunityRules'); break;
      case 'legal': void import('./pages/LegalDisclaimer'); break;
      default: break;
    }
  };

  const handleGoRules = () => {
    setSelectedPostId(null);
    setCurrentTab('rules');
    try {
      const url = new URL(window.location.href);
      url.searchParams.set('tab', 'rules');
      url.searchParams.delete('post');
      window.history.pushState({ tab: 'rules' }, '', url.toString());
    } catch {}
    window.scrollTo({ top: 0, behavior: 'instant' });
  };

  const handleGoLegal = () => {
    setSelectedPostId(null);
    setCurrentTab('legal');
    try {
      const url = new URL(window.location.href);
      url.searchParams.set('tab', 'legal');
      url.searchParams.delete('post');
      window.history.pushState({ tab: 'legal' }, '', url.toString());
    } catch {}
    window.scrollTo({ top: 0, behavior: 'instant' });
  };

  const handleBackFromRules = () => {
    setCurrentTab('home');
    try {
      const url = new URL(window.location.href);
      url.searchParams.delete('tab');
      window.history.replaceState({}, '', url.toString());
    } catch {}
    requestAnimationFrame(() => {
      window.scrollTo({ top: homeScrollYRef.current || 0, behavior: 'instant' });
    });
  };

  const toast = useToast();
  const [festival, setFestival] = useState<FestivalPayload | null>(null);
  useEffect(() => {
    // Gitee 绑定回调：清掉 fragment 并提示，避免刷新后重复弹
    if (window.location.hash.startsWith('#gitee_bound=1')) {
      toast.success('Gitee 账号绑定成功');
      try { window.history.replaceState({}, '', window.location.pathname + window.location.search); } catch {}
    }
  }, []);

  useEffect(() => {
    void initCdn();
  }, []);

  useEffect(() => {
    const applyHistory = (event: PopStateEvent) => {
      try {
        const params = new URLSearchParams(window.location.search);
        const postId = params.get('post');
        const tab = params.get('tab');
        setShelfBookId(tab === 'books' ? params.get('book') : null);
        setBookWrite(tab === 'write' ? params.get('bookWrite') : null);
        const cid = params.get('comment') || (typeof event.state?.commentId === 'string' ? event.state.commentId : null);
        setTargetCommentId(cid);
        // 前进/后退到带评论的链接时，抽屉内部靠 focusSeq 变化才会重新滚动定位
        if (cid) {
          setCommentFocusSeq((n) => n + 1);
          setCommentsAutoOpenToken((n) => (n ?? 0) + 1);
        }
        if (postId) {
          setSelectedPostId(postId);
        } else {
          setSelectedPostId(null);
          // 返回/前进到任意合法 tab 都要同步页面状态，否则 URL 与内容脱节
          const validTabs = new Set([
            'home', 'chat', 'write', 'profile', 'admin', 'rules', 'legal',
            'feedback', 'help', 'links', 'checkin', 'habit', 'search', 'notifications', 'books', 'daily',
          ]);
          if (tab === 'rules') {
            setCurrentTab('rules');
          } else if (!tab) {
            setCurrentTab('home');
          } else if (validTabs.has(tab)) {
            setCurrentTab(tab);

          }
          requestAnimationFrame(() => {
            const home = !tab || tab === 'home';
            if (mainRef.current?.dataset.view === (tab || 'home')) {
              window.scrollTo({ top: home ? homeScrollYRef.current : 0, behavior: 'instant' });
            }
          });
        }
        if (postId) setCurrentTab(tab && VALID_TABS.includes(tab) ? tab : 'home');
      } catch {}
    };
    const handlePopState = (event: PopStateEvent) => {
      shelfBackPending.current = false;
      const next = historyIndex();
      const previous = lastHistoryIndex.current;
      if (next !== undefined && previous !== undefined && next !== previous) {
        traversal.current = next - previous;
        // Same-tab pops may not trigger a React render. Do not leak their direction.
        requestAnimationFrame(() => { traversal.current = undefined; });
      }
      const wasReading = mainRef.current?.dataset.view === 'article';
      const reading = Boolean(new URLSearchParams(location.search).get('post'));
      if (reading === wasReading) return applyHistory(event);
      if (reading) document.documentElement.style.setProperty('--wb-post-origin', '50% 50%');
      runViewTransition(reading ? 'open' : 'close', () => applyHistory(event));
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  const [selectedUsername, setSelectedUsername] = useState<string | null>(null);
  const [initialChatPeer, setInitialChatPeer] = useState<{ id: string; username: string } | null>(null);
  const [initialGroupId, setInitialGroupId] = useState<string | null>(null);
  const [undercoverMatchNotice, setUndercoverMatchNotice] = useState<{ account: string; notice: UndercoverMatchNotice } | null>(null);
  // 桌面通知点击后要打开的私聊会话
  const [initialConvId, setInitialConvId] = useState<string | null>(null);
  const [authModalOpen, setAuthModalOpen] = useState<boolean>(false);


  // 最新登录态快照：异步回调（如登出事件）里读它，避免闭包拿到旧值
  const userRef = useRef<UserProfile | null>(null);
  const userFetchSequence = useRef(0);

  // 登录态同步 + 兜底关窗：刷新时可能先弹登录框、随后自动登录，
  // 只要 user 有值就强制把弹窗收掉
  useEffect(() => {
    userRef.current = user;
    if (user) setAuthModalOpen(false);
  }, [user]);
  // 游客点「写帖 / 私聊」时记录目标页，登录成功后直接送达，免去再点一次
  const [pendingTab, setPendingTab] = useState<string | null>(null);
  const [notificationsOpen, setNotificationsOpen] = useState<boolean>(false);
  const [unreadCount, setUnreadCount] = useState<number>(0);
  const [unreadChatCount, setUnreadChatCount] = useState<number>(0);
  const unreadSocketOpen = useRef(false);
  const [siteSocket, setSiteSocket] = useState<WebSocket | null>(null);
  const fullChat = !selectedPostId && currentTab === 'chat';
  const quick = useQuickChat(authChecked && user ? user.id : null, fullChat);
  const showLauncher = quick.available && !quick.open && quick.mode !== 'hidden';
  // 聊天页常驻：第一次进入后保持挂载，切到别的 tab 只是隐藏。
  // 否则每次切回都会卸载重挂 → 重建 WebSocket + 全量重拉会话/群/消息，弱机明显卡顿。
  const [chatMounted, setChatMounted] = useState<boolean>(false);

  useEffect(() => {
    if (currentTab === 'chat' || quick.open) setChatMounted(true);
  }, [currentTab, quick.open]);
  const [oauthError, setOauthError] = useState<string>('');

  // 多标签页未读同步：任一标签页更新未读数时，通过 BroadcastChannel 广播到其他标签页，
  // 消除此前最长 20 秒的轮询滞后
  const broadcastUnread = (notifUnread: number | null, chatUnread: number | null) => {
    try {
      if (typeof BroadcastChannel !== 'undefined') {
        if (!broadcastUnreadRef.current) {
          broadcastUnreadRef.current = new BroadcastChannel('unread_sync');
        }
        const account = authOwner(authSnapshot().token);
        if (account) broadcastUnreadRef.current.postMessage({ notifUnread, chatUnread, account, src: tabIdRef.current });
      }
    } catch {}
  };
  const broadcastUnreadRef = useRef<BroadcastChannel | null>(null);
  const tabIdRef = useRef(Math.random().toString(36).slice(2));

  useEffect(() => {
    if (typeof BroadcastChannel === 'undefined') return;
    const ch = new BroadcastChannel('unread_sync');
    ch.onmessage = (e) => {
      const data = e.data || {};
      const { notifUnread, chatUnread } = data;
      // 忽略本标签自己发的广播（同源双实例会自收），避免旧值回跳
      if (!data || data.src === tabIdRef.current || !data.account || data.account !== authOwner(authSnapshot().token)) return;
      if (typeof notifUnread === 'number') setUnreadCount(notifUnread);
      if (typeof chatUnread === 'number') setUnreadChatCount(chatUnread);
    };
    return () => ch.close();
  }, []);
  const [announcements, setAnnouncements] = useState<AnnouncementItem[]>([]);
  const [isAnnouncementCollapsed, setIsAnnouncementCollapsed] = useState<boolean>(false);
  const [announcementModalOpen, setAnnouncementModalOpen] = useState<boolean>(false);
  // 已确认（看过 / 主动收起）的最大公告 id：只有出现更大的 id 才算「有新公告」，
  // 不再按“每天”重置，避免用户确认过之后第二天又被弹一次
  const [ackedAnnouncementId, setAckedAnnouncementId] = useState<number>(() => {
    try {
      return (
        parseInt(
          localStorage.getItem('geek_announcement_acked_id') ||
            // 兼容旧版本记录：老用户此前的“收起/已读”状态继续生效，升级后不会被重复弹窗
            localStorage.getItem('geek_announcement_dismiss_latest_id') ||
            '0',
          10
        ) || 0
      );
    } catch {
      return 0;
    }
  });
  const ackedAnnouncementIdRef = useRef<number>(ackedAnnouncementId);
  useEffect(() => {
    ackedAnnouncementIdRef.current = ackedAnnouncementId;
  }, [ackedAnnouncementId]);

  const latestAnnouncementId =
    announcements.length > 0 ? Math.max(...announcements.map((a) => a.id)) : 0;
  const hasUnreadAnnouncement = latestAnnouncementId > ackedAnnouncementId;

  const fetchAnnouncements = async () => {
    try {
      // 首屏聚合接口优先：与 categories/统计/友链等同一次请求带回
      const boot = await fetchBootstrap();
      const list = Array.isArray(boot.announcements) ? boot.announcements : null;
      if (list) {
        if (list.length > 0) {
          setAnnouncements(list as AnnouncementItem[]);
        } else {
          const singleRes = await apiClient.get('/admin/announcement/current');
          if (singleRes.data && singleRes.data.content) {
            setAnnouncements([singleRes.data]);
          } else {
            setAnnouncements([]);
          }
        }
        return;
      }
      // 聚合接口缺字段时回退旧接口
      const res = await apiClient.get('/admin/announcements/active');
      if (res.data && Array.isArray(res.data) && res.data.length > 0) {
        setAnnouncements(res.data);
      } else {
        const singleRes = await apiClient.get('/admin/announcement/current');
        if (singleRes.data && singleRes.data.content) {
          setAnnouncements([singleRes.data]);
        } else {
          setAnnouncements([]);
        }
      }
    } catch {
      setAnnouncements([]);
    }
  };

  useEffect(() => {
    fetchAnnouncements();
    const handleRefresh = () => {
      // 公告后台刚被编辑过，绕过聚合接口的 30s 共享缓存拿最新数据
      clearSharedGet('/bootstrap');
      fetchAnnouncements();
    };
    window.addEventListener('announcement_updated', handleRefresh);
    return () => window.removeEventListener('announcement_updated', handleRefresh);
  }, []);

  // 核心生命周期：用户确认/收起后长期保持收起；只有出现「更大 id 的新公告」才重新展开
  // 只在公告 id 变化时触发，手动展开不会被这里立刻收回
  useEffect(() => {
    if (latestAnnouncementId === 0) return;
    setIsAnnouncementCollapsed(latestAnnouncementId <= ackedAnnouncementIdRef.current);
  }, [latestAnnouncementId]);

  // 确认公告：收起横幅并清掉角标（记录已确认的最大 id）
  const acknowledgeAnnouncements = () => {
    setIsAnnouncementCollapsed(true);
    if (latestAnnouncementId > 0) {
      setAckedAnnouncementId(latestAnnouncementId);
      try {
        localStorage.setItem('geek_announcement_acked_id', String(latestAnnouncementId));
        // 旧键同步写入，兼容回滚到旧版本时的判断逻辑
        localStorage.setItem('geek_announcement_dismiss_latest_id', String(latestAnnouncementId));
        localStorage.setItem('geek_announcement_dismiss_date', new Date().toISOString().slice(0, 10));
      } catch {}
    }
  };

  // 首页横幅右上角「收起」
  const handleCollapseAnnouncement = () => {
    acknowledgeAnnouncements();
  };

  // 弹窗底部「我知道了」：与收起行为一致，只是顺带关掉弹窗
  const handleAcknowledgeAnnouncement = () => {
    acknowledgeAnnouncements();
    setAnnouncementModalOpen(false);
  };

  const handleToggleAnnouncement = () => {
    if (selectedPostId || currentTab !== 'home') {
      // 在文章阅读或非首页时，直接弹窗展示公告与更新历史，避免跳走中断当前浏览
      setAnnouncementModalOpen(true);
    } else {
      // 首页点开：展开横幅即视为已查看，角标随之消失，但横幅保持展开到用户主动收起
      setIsAnnouncementCollapsed(false);
      if (latestAnnouncementId > 0 && latestAnnouncementId > ackedAnnouncementId) {
        setAckedAnnouncementId(latestAnnouncementId);
        try {
          localStorage.setItem('geek_announcement_acked_id', String(latestAnnouncementId));
        } catch {}
      }
    }
  };

  const fetchCurrentUser = async (): Promise<boolean> => {
    const scope = authSnapshot();
    const sequence = ++userFetchSequence.current;
    if (!scope.token) {
      userRef.current = null;
      setUser(null);
      return false;
    }
    try {
      const res = await apiClient.get('/auth/me');
      if (sequence !== userFetchSequence.current || !sameAuthSession(scope)) return false;
      if (res.data && res.data.id && String(res.data.id) === authOwner(scope.token)) {
        userRef.current = res.data;
        setUser(res.data);
      // 账号级偏好同步到本地，Home 点击文章时无需再等接口
      try { localStorage.setItem('wb_open_post_in_new_tab', String(Boolean((res.data as any).open_post_in_new_tab))); } catch {}
        // 入站必读：每位用户仅在首次登录时自动展示一次（浏览器维度记住），
        // 之后仅通过导航主动点击进入，不再自动弹出
        try {
          if (!localStorage.getItem('geek_rules_seen_v1')) {
            localStorage.setItem('geek_rules_seen_v1', '1');
            // 带 ?post= / ?comment= / ?tab= 的分享链接是有明确目标的，
            // 不能被「首次登录看规则」覆盖，否则返回时会落到规则页。
            const params = new URLSearchParams(window.location.search);
            const hasDeepLink = Boolean(params.get('post') || params.get('comment') || params.get('tab'));
            if (!hasDeepLink) setCurrentTab('rules');
          }
        } catch {}
        return true;
      } else {
        userRef.current = null;
        setUser(null);
        return false;
      }
    } catch (err: any) {
      // 仅真实凭证失效才清除。续签失败时拦截器会发 auth:expired；
      // 旧请求和网络抖动不能清除后续登录或已更新的令牌。
      if (sequence === userFetchSequence.current && sameAuthSession(scope) &&
          scope.token === authSnapshot().token && err?.response?.status === 401) {
        localStorage.removeItem('access_token');
        userRef.current = null;
        setUser(null);
        setAuthModalOpen(true);
      }
      return false;
    }
  };

  // 本地免打扰设置随请求带上，服务端据此把这些会话/群的未读排除在红点之外
  const readMutedIds = () => {
    try {
      const groups = JSON.parse(localStorage.getItem('geek_chat_muted_groups') || '[]');
      const convs = JSON.parse(localStorage.getItem('geek_chat_muted_convs') || '[]');
      return [...(Array.isArray(groups) ? groups : []), ...(Array.isArray(convs) ? convs : [])].join(',');
    } catch {
      return '';
    }
  };

  const fetchUnreadChatCount = async (fresh = false) => {
    const token = localStorage.getItem('access_token');
    if (!token) {
      setUnreadChatCount(0);
      return;
    }
    try {
      const muted = readMutedIds();
      const params = { ...(muted ? { muted } : {}), ...(fresh ? { refresh: 1 } : {}) };
      const res = await apiClient.get('/chat/unread-count', { params });
      if (typeof res.data?.unread_count === 'number') {
        setUnreadChatCount(res.data.unread_count);
        broadcastUnread(null, res.data.unread_count);
      }
    } catch {}
  };

  // 所有来源（App WS / Chat WS / 轮询 / 广播）都汇聚到这一个「重取服务端未读数」入口，
  // 避免本地 +1、服务端 GET、BroadcastChannel 三套口径互相覆盖导致红点抖动
  const unreadRefreshTimer = useRef<number | null>(null);
  const refreshChatUnreadThrottled = () => {
    if (unreadRefreshTimer.current !== null) return;
    unreadRefreshTimer.current = window.setTimeout(() => {
      unreadRefreshTimer.current = null;
      void fetchUnreadChatCount(true);
    }, 600);
  };

  const notificationRefreshTimer = useRef<number | null>(null);
  const refreshNotificationsThrottled = () => {
    if (notificationRefreshTimer.current !== null) return;
    notificationRefreshTimer.current = window.setTimeout(() => {
      notificationRefreshTimer.current = null;
      void fetchUnreadNotificationsCount(true);
    }, 400);
  };
  const fetchUnreadNotificationsCount = async (fresh = false) => {
    const token = localStorage.getItem('access_token');
    if (!token) {
      setUnreadCount(0);
      return;
    }
    try {
      const res = await apiClient.get('/users/me/notifications/unread-count', fresh ? { params: { refresh: 1 } } : undefined);
      if (typeof res.data?.unread_count === 'number') {
        setUnreadCount(res.data.unread_count);
        broadcastUnread(res.data.unread_count, null);
      }
    } catch {}
  };

  useEffect(() => {
    // GitHub OAuth 回调：后端以 URL fragment (#) 回传令牌（不进服务器日志），
    // 此处落库后立即清除 hash，再拉取用户信息完成登录
    try {
      const hash = window.location.hash;
      // GitHub / Gitee 共用同一套回调约定：令牌放在 fragment，错误放在 *_error
      if (/#(github|gitee)_auth=1/.test(hash)) {
        const params = new URLSearchParams(hash.replace(/^#/, ''));
        const at = params.get('access_token');
        // refresh token 已改由后端 Set-Cookie（HttpOnly）下发，fragment 里只有 access token
        if (at) {
          localStorage.setItem('access_token', at);
        }
        window.history.replaceState(null, '', window.location.pathname + window.location.search);
      } else if (/#(github|gitee)_error=/.test(hash)) {
        const params = new URLSearchParams(hash.replace(/^#/, ''));
        const err = params.get('github_error') || params.get('gitee_error');
        if (err) {
          setOauthError(decodeURIComponent(err));
        }
        window.history.replaceState(null, '', window.location.pathname + window.location.search);
      }
    } catch {}

    void fetchCurrentUser().finally(() => setAuthChecked(true));
  }, []);

  // 拦截器已明确区分真实凭证失效与网络抖动；不再盲目发第二个刷新请求。
  // 以共享 token 为准，不能用尚未重绘的旧 userRef 来判断登录成功。
  useEffect(() => {
    const handleAuthExpired = (event: Event) => {
      const reason = (event as CustomEvent).detail?.reason;
      if (authSnapshot().token) {
        void fetchCurrentUser();
        return;
      }
      userFetchSequence.current++;
      userRef.current = null;
      setUser(null);
      setNotificationsOpen(false);
      setChatMounted(false);
      setUnreadCount(0);
      setUnreadChatCount(0);
      clearSharedGet();
      setAuthModalOpen(reason !== 'logout');
    };
    window.addEventListener('auth:expired', handleAuthExpired);
    return () => window.removeEventListener('auth:expired', handleAuthExpired);
  }, []);

  useEffect(() => {
    if (user) {
      const scope = authSnapshot();
      void syncMutedFromCloud();
      // 账号级默认界面：换设备 / 重新登录后仍按服务端保存的选择展示
      void syncPortalFromCloud();
      // 首屏的节日彩蛋 + 两处未读数走 /bootstrap 聚合（与公告/分类等共用同一次请求）；
      // 聚合失败或字段缺失时回退旧接口
      fetchBootstrap(readMutedIds())
        .then(async (boot) => {
          if (!sameAuthSession(scope)) return;
          if (typeof boot.unread?.unread_count === 'number') {
            setUnreadChatCount(boot.unread.unread_count);
            broadcastUnread(null, boot.unread.unread_count);
          }
          if (typeof boot.unread_notifications?.unread_count === 'number') {
            setUnreadCount(boot.unread_notifications.unread_count);
            broadcastUnread(boot.unread_notifications.unread_count, null);
          }
          if (boot.festival) {
            if (boot.festival.active && boot.festival.first_visit) setFestival(boot.festival as any);
            return;
          }
          // 聚合响应里缺节日字段（如缓存里是游客版）→ 单独兜底
          const res = await apiClient.get('/achievements/festival');
          if (sameAuthSession(scope) && res.data?.active && res.data?.first_visit) setFestival(res.data);
        })
        .catch(() => {
          if (!sameAuthSession(scope)) return;
          apiClient.get('/achievements/festival')
            .then((res) => {
              if (res.data?.active && res.data?.first_visit) setFestival(res.data);
            })
            .catch(() => undefined);
          fetchUnreadChatCount();
          fetchUnreadNotificationsCount();
        });
      // 只有实时连接断开时，定时请求才作为兜底。
      let unreadTimer: number | null = null;
      const refreshUnread = (fresh: boolean) => {
        if (fresh) {
          void fetchUnreadChatCount(true);
          void fetchUnreadNotificationsCount(true);
        } else {
          void fetchUnreadChatCount();
          void fetchUnreadNotificationsCount();
        }
      };
      const scheduleUnread = () => {
        if (unreadTimer !== null) window.clearTimeout(unreadTimer);
        unreadTimer = window.setTimeout(() => {
          if (!unreadSocketOpen.current) refreshUnread(false);
          scheduleUnread();
        }, document.hidden ? 90000 : 30000);
      };
      const onUnreadVisibility = () => {
        if (!document.hidden) refreshUnread(true);
        scheduleUnread();
      };
      document.addEventListener('visibilitychange', onUnreadVisibility);
      scheduleUnread();
      return () => {
        if (unreadTimer !== null) window.clearTimeout(unreadTimer);
        document.removeEventListener('visibilitychange', onUnreadVisibility);
      };
    } else {
      setUnreadChatCount(0);
      setUnreadCount(0);
    }
  // Refresh account-scoped data and polling only when the account changes,
  // not when its profile object is replaced for a check-in or preference.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id]);

  useTrafficView(authChecked && user && notificationsOpen ? '/view/notifications' : null);
  useTrafficView(authChecked && user && quick.open && !fullChat ? '/view/chat/quick' : null);

  // 只统计实际呈现的页面。文章/用户/书籍 ID 仅用于本机判断切页，不上传。
  const trafficPage = !authChecked ? null
    : qrLoginToken !== null ? '/view/qr-login'
    : !user && (selectedPostId || !['rules', 'legal', 'help'].includes(currentTab)) ? '/view/login'
    : selectedPostId ? '/view/article'
    : currentTab === 'books' && shelfBookId ? '/view/book-detail'
    : `/${currentTab || 'home'}`;
  const trafficInstance = (trafficPage === '/view/article' ? selectedPostId : trafficPage === '/profile' ? selectedUsername
    : trafficPage === '/view/book-detail' ? shelfBookId : null) || '';
  useTrafficView(trafficPage, trafficInstance);

  // 多标签同步：只读取当前共享存储，迟到的 storage 事件不能恢复旧账号。
  // 同一账号刷新 token 不重拉全页；真正切换账号时立即清理用户私有页面与缓存。
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key !== 'access_token' && e.key !== 'wb_auth_logout_stamp' && e.key !== null) return;
      const token = authSnapshot().token;
      const owner = authOwner(token);
      const previous = userRef.current;
      if (token && previous && previous.id === owner) return;
      userFetchSequence.current++;
      userRef.current = null;
      setUser(null);
      setUnreadCount(0);
      setUnreadChatCount(0);
      setNotificationsOpen(false);
      setChatMounted(false);
      setInitialChatPeer(null);
      setInitialGroupId(null);
      setInitialConvId(null);
      setUndercoverMatchNotice(null);
      setSelectedUsername(null);
      setEditingDraftId(null);
      setPendingTab(null);
      clearSharedGet();
      if (!token) {
        setSelectedPostId(null);
        setTargetCommentId(null);
        return;
      }
      void fetchCurrentUser();
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  useEffect(() => {
    if (!user?.notification_prefs?.quiet) return;
    let quiet = quietNow(user.notification_prefs);
    const timer = window.setInterval(() => {
      const current = quietNow(user.notification_prefs);
      if (current !== quiet) {
        quiet = current;
        void fetchUnreadNotificationsCount(true);
      }
    }, 30000);
    return () => window.clearInterval(timer);
  }, [user?.id, user?.notification_prefs]);

  // 桌面通知：页面在后台时弹系统通知，点击回到站点并跳到对应聊天
  const pushDesktopNotice = React.useCallback(
    (title: string, body: string, onClick: () => void) => {
      try {
        if (quietNow(userRef.current?.notification_prefs)) return;
        if (typeof Notification === 'undefined') return;
        if (Notification.permission !== 'granted') return;
        // 前台浏览时只亮红点，不弹系统通知，避免打扰
        if (document.visibilityState === 'visible') return;
        const notice = new Notification(title, {
          body,
          icon: '/notify-icon.png',
          tag: 'deepcommunity-chat',
        });
        notice.onclick = () => {
          try {
            window.focus();
          } catch {}
          onClick();
          notice.close();
        };
      } catch {}
    },
    []
  );

  // 首次交互时申请通知权限（浏览器要求必须在用户手势内调用）
  useEffect(() => {
    if (typeof Notification === 'undefined') return;
    if (Notification.permission !== 'default') return;
    const ask = () => {
      void Notification.requestPermission();
      document.removeEventListener('click', ask, true);
    };
    document.addEventListener('click', ask, true);
    return () => document.removeEventListener('click', ask, true);
  }, []);

  // 通知实时通道：复用聊天用的 WS 端点，只处理 notification 帧。
  // 这样评论、@、点赞等提醒能立刻亮红点，不必等 20 秒轮询。
  useEffect(() => {
    if (!user) return;

    let closed = false;
    let ws: WebSocket | null = null;
    let retry = 0;
    let reconnectTimer: number | null = null;
    let pingTimer: number | null = null;
    // 最近一次收到服务端任何帧的时间：用于识别「半开连接」
    let lastSeen = Date.now();

    const scheduleReconnect = () => {
      if (closed) return;
      retry += 1;
      // 长期断网时降为低频兜底，既有上限也不会无限打后端
      const base = retry > 10 ? 60000 : Math.min(1000 * Math.pow(1.5, retry), 30000);
      const delay = Math.round(base * (0.8 + Math.random() * 0.4));
      reconnectTimer = window.setTimeout(connect, delay);
    };

    const connect = () => {
      if (closed) return;
      // 已有连接时直接复用：online / focus / visibility 都会触发补连，必须幂等
      if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) return;
      // 关键：每次重连都重新读 token。401 自动续签 / 其他标签广播后，
      // localStorage 里的 access_token 已经换了，闭包里的旧值会被服务端拒绝
      const token = localStorage.getItem('access_token');
      if (!token) {
        scheduleReconnect();
        return;
      }
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      let socket: WebSocket;
      try {
        socket = new WebSocket(`${protocol}//${window.location.host}/api/chat/ws`, ['access_token', token]);
      } catch {
        scheduleReconnect();
        return;
      }
      // 持有本次连接的局部引用：旧连接迟到的 close 事件不能误伤新连接
      ws = socket;
      socket.onopen = () => {
        if (ws !== socket) return;
        if (closed) return;
        setSiteSocket(socket);
        unreadSocketOpen.current = true;
        if (retry > 0) {
          refreshChatUnreadThrottled();
          void fetchUnreadNotificationsCount(true);
        }
        retry = 0;
        lastSeen = Date.now();
        if (pingTimer) window.clearInterval(pingTimer);
        try {
          socket.send(JSON.stringify({ type: 'ping' }));
        } catch {}
        pingTimer = window.setInterval(() => {
          if (ws !== socket || socket.readyState !== WebSocket.OPEN) return;
          try {
            socket.send(JSON.stringify({ type: 'ping' }));
          } catch {}
          // 90 秒没有任何回帧才判定半开并重连，避免通知通道静默失联
          if (Date.now() - lastSeen > 90000) {
            try {
              socket.close();
            } catch {}
          }
        }, 25000);
      };
      socket.onmessage = (ev) => {
        lastSeen = Date.now();
        try {
          const data = JSON.parse(ev.data);
          if (data?.type === 'game_invite') {
            // 棋类对战邀请：刷新通知红点（邀请卡片在通知抽屉里，404 页不挂这条 WS）
            refreshNotificationsThrottled();
          } else if (data?.type === 'game_state' || data?.type === 'game_end') {
            // 对局状态由 404 页自己轮询，这里只保持连接活跃
          } else if (data?.type === 'notification') {
            refreshNotificationsThrottled();
          } else if (data?.type === 'undercover_match_updated' || data?.type === 'undercover_match_notice') {
            if (data.type === 'undercover_match_notice' && validUndercoverNotice(data)) {
              setUndercoverMatchNotice({ account: user.id, notice: data });
              setChatMounted(true);
            }
            window.dispatchEvent(new CustomEvent('geek:undercover-match', { detail: data }));
          } else if (data?.type === 'mention' || data?.type === 'mention_all') {
            // 群聊被 @ / @全体成员：只有该群没设免打扰才弹桌面提醒（免打扰存在本地，服务端不知道）
            const isMentionAll = data.type === 'mention_all';
            let muted: string[] = [];
            try {
              muted = JSON.parse(localStorage.getItem('geek_chat_muted_groups') || '[]');
            } catch {}
            // 未读数无论是否免打扰都要刷新
            refreshChatUnreadThrottled();
            if (!muted.includes(data.room_id) && userRef.current?.notification_prefs?.mentions !== false) {
              if (!quietNow(userRef.current?.notification_prefs)) cheer('群里有人 @ 你，去看看吧。', 'MAIL');
              pushDesktopNotice(
                isMentionAll
                  ? `${data.room_name || '群聊'} · ${data.sender || '管理员'} @全体成员`
                  : `${data.room_name || '群聊'} · ${data.sender || '有人'} @了你`,
                isMentionAll ? '群里有 @全体成员 的新消息' : data.snippet || '你被提及了',
                () => {
                  setCurrentTab('chat');
                  setInitialGroupId(data.room_id);
                }
              );
            }
          } else if (data?.type === 'group_msg' && data.sender_id !== user.id) {
            refreshChatUnreadThrottled();
          } else if (data?.type === 'group_recall' || data?.type === 'group_closed' || data?.type === 'group_kicked') {
            refreshChatUnreadThrottled();
          } else if (data?.type === 'new_msg') {
            // 私聊新消息：同样尊重会话级的免打扰设置
            let muted: string[] = [];
            try {
              muted = JSON.parse(localStorage.getItem('geek_chat_muted_convs') || '[]');
            } catch {}
            if (!data.conversation_id || !muted.includes(data.conversation_id)) {
              refreshChatUnreadThrottled();
              pushDesktopNotice(
                '收到一条私聊消息',
                data.content || '点此查看',
                () => {
                  setCurrentTab('chat');
                  if (data.conversation_id) setInitialConvId(data.conversation_id);
                }
              );
            }
          }
        } catch {}
      };
      socket.onclose = async (ev) => {
        // 已被新连接替换的旧 socket：迟到的 close 不能清掉新连接、也不能再触发重连
        if (ws !== socket) return;
        ws = null;
        setSiteSocket(null);
        unreadSocketOpen.current = false;
        if (pingTimer) {
          clearInterval(pingTimer);
          pingTimer = null;
        }
        if (closed) return;
        // 账号被拒：不再重连
        if (ev?.code === 4003) return;
        // 令牌失效：先触发一次 HTTP 请求让拦截器自动续签并写回 localStorage，再重连
        if (ev?.code === 4001) {
          try {
            await apiClient.get('/auth/me');
          } catch {}
        }
        if (closed) return;
        scheduleReconnect();
      };
      socket.onerror = () => {
        // 状态统一交给 onclose 处理，避免 error + close 双事件重复重连
        try {
          socket.close();
        } catch {}
      };
    };

    // 后台也保持通知连接（否则切走期间收不到提醒）；
    // 回到前台 / 网络恢复 / 窗口聚焦时立即补连，connect 内部有重复连接保护
    const ensureConnected = () => {
      if (closed) return;
      retry = 0;
      connect();
    };
    const onVisibility = () => {
      if (!document.hidden) ensureConnected();
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('online', ensureConnected);
    window.addEventListener('focus', ensureConnected);

    connect();
    return () => {
      closed = true;
      setSiteSocket(null);
      unreadSocketOpen.current = false;
      if (unreadRefreshTimer.current !== null) {
        window.clearTimeout(unreadRefreshTimer.current);
        unreadRefreshTimer.current = null;
      }
      if (notificationRefreshTimer.current !== null) {
        window.clearTimeout(notificationRefreshTimer.current);
        notificationRefreshTimer.current = null;
      }
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('online', ensureConnected);
      window.removeEventListener('focus', ensureConnected);
      if (reconnectTimer) clearTimeout(reconnectTimer);
      if (pingTimer) clearInterval(pingTimer);
      const socket = ws;
      ws = null;
      if (socket) {
        try {
          socket.close();
        } catch {}
      }
    };
    // Keep the notification socket alive through ordinary profile updates;
    // handlers read current notification preferences through userRef.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id]);

  const handleLogout = () => {
    // 通知后端吊销当前设备会话：refresh token 在 HttpOnly Cookie 里，由浏览器自动携带，
    // 后端顺手返回 Set-Cookie 清除它
    apiClient.post('/auth/logout', {}, { withCredentials: true }).catch(() => {});
    // 同步其他标签页一起退出，同时使旧的在途续签/请求响应失效。
    broadcastLogout();
    localStorage.removeItem('refresh_token');
    userFetchSequence.current++;
    userRef.current = null;
    clearSharedGet();
    setAuthModalOpen(false);
    setNotificationsOpen(false);
    setUser(null);
    setCurrentTab('home');
    // 退出登录后不应继续停在文章详情（游客态又看得到）
    setSelectedPostId(null);
    setTargetCommentId(null);
    // 常驻聊天组件必须卸载：否则它仍以隐藏状态挂载，
    // user 变 null 会触发 onRequireAuth → 刚登出就弹登录框，且保留上个账号数据
    homeScrollYRef.current = 0;
    setChatMounted(false);
    setUndercoverMatchNotice(null);
    setInitialChatPeer(null);
    setInitialGroupId(null);
    setInitialConvId(null);
    setSelectedUsername(null);
    setPendingTab(null);
    setEditingDraftId(null);
    setCommentsAutoOpenToken(null);
    try {
      const url = new URL(window.location.href);
      url.searchParams.delete('post');
      url.searchParams.delete('comment');
      window.history.replaceState({}, '', url.toString());
    } catch {}
  };

  const handleOpenAuth = (targetTab?: string) => {
    if (targetTab) setPendingTab(targetTab);
    setAuthModalOpen(true);
  };

  const handleAuthSuccess = async () => {
    // 必须等 user 就绪再切页：Chat/Editor 挂载时若 user 仍为 null 会再次弹登录框
    const ok = await fetchCurrentUser();
    if (!ok || !pendingTab) return;
    setSelectedPostId(null);
    setCurrentTab(pendingTab);
    setPendingTab(null);
  };

  // 离开文章视图时统一清理 ?post=，避免地址栏与实际页面不一致（刷新又跳回旧文章）
  const clearPostQueryParam = () => {
    try {
      const url = new URL(window.location.href);
      if (url.searchParams.has('post') || url.searchParams.has('comment')) {
        url.searchParams.delete('post');
        url.searchParams.delete('comment');
        window.history.replaceState({}, '', url.toString());
      }
    } catch {}
  };

  const handleSelectUser = (username: string) => {
    clearPostQueryParam();
    setSelectedUsername(username);
    setSelectedPostId(null);
    setCurrentTab('profile');
    window.scrollTo({ top: 0, behavior: 'instant' });
  };

  const handleStartChat = (targetUserId: string, targetUsername: string, groupId?: string) => {
    if (groupId) {
      setInitialGroupId(groupId);
      setInitialChatPeer(null);
    } else {
      setInitialChatPeer({ id: targetUserId, username: targetUsername });
      setInitialGroupId(null);
    }
    clearPostQueryParam();
    setSelectedPostId(null);
    setCurrentTab('chat');
    window.scrollTo({ top: 0, behavior: 'instant' });
  };

  const pageKey = selectedPostId
    ? `post-${selectedPostId}`
    : currentTab === 'profile' && selectedUsername
    ? `profile-${selectedUsername}`
    : currentTab;

  const goToTab = (tab: string, helpTopic?: string) => {
    if (tab === 'pet' && !supportsDesktopPet()) tab = 'profile';
    if (currentTab === 'home' && !selectedPostId) {
      if (tab === 'home') {
        window.scrollTo({ top: 0, behavior: motionScroll() });
        return; // Re-tapping Discover must not create duplicate history entries.
      }
      homeScrollYRef.current = window.scrollY;
    }
    setSelectedPostId(null);
    setTargetCommentId(null);
    try {
      const url = new URL(window.location.href);
      url.searchParams.delete('post');
      url.searchParams.delete('comment');



      url.searchParams.delete('book');
      url.searchParams.delete('bookWrite');
      for (const param of ['folder', 'guide', 'topic']) url.searchParams.delete(param);
      if (tab === 'help' && helpTopic) url.searchParams.set('topic', helpTopic);
      // 切页签压一条站内历史：浏览器后退 / 鼠标侧键回到上一个页签，
      // 而不是直接离开站点。URL 里同步写好目标 tab，popstate 才能恢复。
      url.searchParams.set('tab', tab);
      window.history.pushState({ tab }, '', url.toString());
    } catch {}
    if (tab === 'profile') {
      setSelectedUsername(null);
    }
    setShelfBookId(null);
    setBookWrite(null);
    setCurrentTab(tab);

    if (tab === 'home') {
      const top = homeScrollYRef.current;
      requestAnimationFrame(() => {
        if (mainRef.current?.dataset.view === 'home') window.scrollTo({ top, behavior: 'instant' });
      });
    } else {
      window.scrollTo({ top: 0, behavior: 'instant' });
    }
  };

  const publicInfo = !selectedPostId && ['rules', 'legal', 'help'].includes(currentTab);

  const signedIn = authChecked && Boolean(user);
  if (qrLoginToken !== null) return <QrLoginPage token={qrLoginToken} authChecked={authChecked} />;

  const homePanels = {
    books: <ModuleBoundary name="书架"><Bookshelf embedded bookId={null} user={user} onRead={readFromShelf} onResume={id => readFromShelf(id,true)}
      onOpenBook={id => navigateBooks('books', id, undefined, true)} onWrite={id => navigateBooks('write', id)} /></ModuleBoundary>,
    habit: <ModuleBoundary name="习惯打卡"><HabitCheckin user={user} onRequireAuth={() => setAuthModalOpen(true)}
      onGoCheckin={() => { setCurrentTab('checkin'); window.scrollTo(0, 0); }} /></ModuleBoundary>,
  };

  return (
    // 背景交由 body 绘制，根容器透明，这样「背景质感」才能真正透出来
    // 注意：这里必须用 overflow-x-clip，不能用 overflow-x-hidden。
    // hidden 会把这一层变成滚动容器，导致内部所有 position: sticky（文章页左侧目录）失效，
    // 表现为「目录随页面一起滚走，必须回到顶部才能再次跳转」；clip 只裁剪不创建滚动容器。

    <div data-portal={portalMode} className="wb-site-shell flex w-full max-w-full flex-col overflow-x-clip bg-transparent text-wb-text-primary antialiased">





      {/* 背景动效层（仅「闪光弹」质感时渲染） */}
      <BackgroundTextureLayer />

      {/* 统一顶层悬浮导航栏 */}
      <div key={`${currentTab}-${selectedPostId || 'none'}`} className="wb-page-progress" aria-hidden="true" />
      <Navbar
        user={user}
        onSelectPost={handleSelectPost}
        onSelectUser={handleSelectUser}
        currentTab={selectedPostId ? '' : currentTab}
        onPreloadTab={preloadTab}
        onSelectTab={goToTab}
        onOpenAuth={handleOpenAuth}
        onLogout={handleLogout}
        onQuickChat={quick.available ? () => quick.change('panel') : undefined}
        showQuickChatMenu={quick.showMenu}
        onOpenNotifications={() => setNotificationsOpen(true)}
        unreadCount={unreadCount}
        unreadChatCount={unreadChatCount}
        hasAnnouncements={announcements.length > 0}
        hasUnreadAnnouncement={hasUnreadAnnouncement}
        isAnnouncementCollapsed={isAnnouncementCollapsed}
        onToggleAnnouncement={handleToggleAnnouncement}
      />

      {/* 全站悬浮滚动公告栏 (仅在首页信息流展示，未收起时展开) */}
      {!selectedPostId && currentTab === 'home' && announcements.length > 0 && !isAnnouncementCollapsed && (
        <AnnouncementTicker
          announcements={announcements}
          isCollapsed={isAnnouncementCollapsed}
          isAdmin={['super_admin', 'admin'].includes(user?.role || '')}
          onOpenAdmin={() => setCurrentTab('admin')}
          onCollapse={handleCollapseAnnouncement}
          onOpenModal={() => setAnnouncementModalOpen(true)}
          onAcknowledge={handleAcknowledgeAnnouncement}
        />
      )}

      {/* 全站公告详情与更新历史弹窗 */}
      <AnnouncementModal
        isOpen={announcementModalOpen}
        onClose={() => setAnnouncementModalOpen(false)}
        onAcknowledge={handleAcknowledgeAnnouncement}
        activeAnnouncements={announcements}
        user={user}
        onRequireAuth={() => setAuthModalOpen(true)}
      />

      {/* GitHub OAuth 回调错误横幅 */}
      {oauthError && (
        <div className="max-w-4xl mx-auto px-4 pt-3">
          <div className="p-3 rounded-2xl bg-wb-danger/10 border border-wb-danger/30 text-xs text-wb-danger dark:text-wb-danger flex items-center justify-between gap-3">
            <span>GitHub 登录失败：{oauthError}</span>
            <button onClick={() => setOauthError('')} className="font-semibold underline shrink-0">知道了</button>
          </div>
        </div>
      )}

      {/* 核心主视口: 极简丝滑无缝过渡 */}
      <main ref={mainRef} data-view={selectedPostId ? 'article' : currentTab} className="wb-site-main flex-1">
        {authChecked && !user && !publicInfo && (
          <GuestGate
            onGoHelp={() => goToTab('help')}
            onOpenAuth={() => setAuthModalOpen(true)}
            authOpen={authModalOpen}
            onGoRules={handleGoRules}
            onGoLegal={handleGoLegal}
          />
        )}
        {signedIn && selectedPostId ? (
          <motion.div
            key={`post-${selectedPostId}`}
            initial={lively ? false : { opacity: 0, scale: 0.997 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ duration: 0.26, ease: [0.22, 0.8, 0.24, 1] }}
            className="w-full"
          >
            <ModuleBoundary name="文章详情" onBack={handleBackFromPost}><React.Suspense fallback={<PageFallback tab={selectedPostId ? 'article' : currentTab} />}>
              {/* 文章详情固定使用弹窗版式：右侧胶囊操作栏 + 评论侧边抽屉 */}
              <PostDetailPopup
                resume={resumeChapter === selectedPostId}
                continueNovel={novelChapter?.postId === selectedPostId}
                novelEntryBookmark={novelChapter?.postId === selectedPostId ? novelChapter.bookmark : undefined}
                postId={selectedPostId}
                targetCommentId={targetCommentId}
                commentFocusSeq={commentFocusSeq}
                commentsAutoOpenToken={commentsAutoOpenToken}
                onConsumeAutoOpen={() => setCommentsAutoOpenToken(null)}
                user={user}
                onSelectPost={handleSelectPost}
                onReadChapter={(id, keepNovel, bookmark) => handleSelectPost(id, null, false, false, true, keepNovel, bookmark)}
                onBack={handleBackFromPost}
                onRequireAuth={() => setAuthModalOpen(true)}
                onSelectUser={handleSelectUser}
                onOpenBook={id => navigateBooks('books', id)}
              />
            </React.Suspense></ModuleBoundary>
          </motion.div>
        ) : null}

        {signedIn && user?.onboarding_pending && !user.must_change_password && currentTab === 'home' && !selectedPostId &&
          <FirstSteps key={user.id} user={user} go={goToTab} onDismiss={() =>
            setUser(current => current?.id === user.id ? { ...current, onboarding_pending: false } : current)} />}
        {/* 经典版首页：保持持久挂载，返回时无白屏，滚动距离与列表状态不丢 */}
        {signedIn && <div className="wb-route" style={{ display: !selectedPostId && currentTab === 'home' && portalMode === 'classic' ? 'block' : 'none' }}>
          <ModuleBoundary name="经典版首页" key={user?.id || "guest"}>
          <Home
            isActive={!selectedPostId && currentTab === 'home' && portalMode === 'classic'}
            onSelectPost={handleSelectPost}
            user={user}
            onRequireAuth={() => setAuthModalOpen(true)}
            onGoWrite={() => setCurrentTab('write')}
            panels={homePanels}
            onGoWriteDaily={() => setCurrentTab('daily')}
            onGoAdmin={() => setCurrentTab('admin')}
            onRefreshUser={fetchCurrentUser}
            onSelectUser={handleSelectUser}
            onGoRules={handleGoRules}
            onGoLegal={handleGoLegal}
            onOpenLinks={() => setCurrentTab('links')}
          />
          </ModuleBoundary>
        </div>}

        {/* 专业版门户：与经典版并存，偏好切换即时生效。
            常驻挂载（display 切换）：进文章详情 / 切到其它 tab 只隐藏不卸载，
            返回时列表、分页位置与滚动位置全部保留，不需要重新刷新主页。 */}
        {signedIn && portalMode === 'pro' && (
        <div className="wb-route"
          style={{
            display: currentTab === 'home' && !selectedPostId
              && !(authChecked && !user) ? 'block' : 'none',
          }}
        >
          <ModuleBoundary name="专业版首页" key={user?.id || "guest"}><React.Suspense fallback={<PageFallback tab={selectedPostId ? 'article' : currentTab} />}>
            <ProHome
              user={user}
              isAdmin={user?.role === 'super_admin' || user?.role === 'admin'}
              isActive={currentTab === 'home' && !selectedPostId}
              onSelectPost={handleSelectPost}
              onSelectUser={handleSelectUser}
              onRequireAuth={() => setAuthModalOpen(true)}
              onGoWrite={() => setCurrentTab('write')}
              panels={homePanels}
              onGoWriteDaily={() => setCurrentTab('daily')}
              onGoCheckin={() => void fetchCurrentUser()}
              onGoRules={handleGoRules}
              onGoLegal={handleGoLegal}
              onOpenLinks={() => setCurrentTab('links')}
              onGoFeedback={() => setCurrentTab('feedback')}
            />
          </React.Suspense></ModuleBoundary>
        </div>
        )}

        {/* 保留聊天草稿；离开时释放聊天视图和连接，由站点通知维持未读更新。 */}
        {signedIn && (chatMounted || currentTab === 'chat' || quick.open) && (
          <div
            className={`w-full ${!selectedPostId && currentTab === 'chat' ? 'wb-chat-tab-enter' : ''}`}
            style={{ display: !selectedPostId && currentTab === 'chat' ? 'block' : 'none' }}
          >
            <ModuleBoundary name="聊天" key={user?.id || "guest"} active={fullChat || quick.open} floating={!fullChat} onBack={() => fullChat ? goToTab("home") : quick.change("hidden")}><React.Suspense fallback={<PageFallback tab={selectedPostId ? 'article' : currentTab} />}>
              <Chat
                onCardModeChange={(id, mode) => setUser(current => current?.id === id
                  ? { ...current, compact_chat_cards: mode === 'compact', plain_chat_cards: mode === 'plain' } : current)}
                user={user}
                key={user?.id}
                isActive={fullChat}
                quick={quick.open ? {
                  socket: siteSocket,
                  close: () => quick.change('hidden'),
                  minimize: () => quick.change('ball'),
                  maximize: () => goToTab('chat'),
                } : undefined}
                onRequireAuth={() => setAuthModalOpen(true)}
                initialPeer={initialChatPeer}
                onClearInitialPeer={() => setInitialChatPeer(null)}
                initialGroupId={initialGroupId}
                onClearInitialGroupId={() => setInitialGroupId(null)}
                onShowFullChat={() => goToTab('chat')}
                incomingMatchNotice={undercoverMatchNotice?.account === user?.id ? undercoverMatchNotice?.notice : undefined}
                initialConvId={initialConvId}
                onClearInitialConvId={() => setInitialConvId(null)}
                onSelectUser={handleSelectUser}
                onUnreadChange={() => refreshChatUnreadThrottled()}
                onOpenPost={(postId) => handleSelectPost(postId)}
              />
            </React.Suspense></ModuleBoundary>
          </div>
        )}

        {(signedIn || publicInfo) && !selectedPostId && currentTab !== 'home' && currentTab !== 'chat' && (
          <motion.div
            key={pageKey}
            initial={lively ? false : { opacity: 0.88 }}
            animate={{ opacity: 1 }}
            transition={{ duration: 0.1, ease: 'easeOut' }}
            className="wb-route w-full"
          >
            <ModuleBoundary name={currentTab === "write" || currentTab === "daily" ? "编辑器" : currentTab === "books" ? "书架" : "当前页面"} onBack={() => goToTab("home")}><React.Suspense fallback={<PageFallback tab={selectedPostId ? 'article' : currentTab} />}>
              {currentTab === 'books' && <Bookshelf
                bookId={shelfBookId}
                user={user}
                onOpenBook={id => navigateBooks('books', id, undefined, true)}
                onRead={readFromShelf} onResume={id => readFromShelf(id,true)}
                onWrite={id => navigateBooks('write', id)}
                onBack={returnFromShelf}
                backLabel={shelfReturnLabel(shelfSource(window.history.state))}
                onHome={returnFromShelf}
              />}
              {(currentTab === 'write' || currentTab === 'daily') && (
                <Editor
                  key={`${user?.id || 'guest'}:${currentTab}:${bookWrite || 'editor'}`}
                  user={user}
                  initialMode={currentTab === 'daily' ? 'daily' : 'post'}
                  initialDraftId={editingDraftId}
                  initialBook={bookWrite}
                  onClearInitialDraftId={() => setEditingDraftId(null)}
                  onSuccess={(newId, bookId) => {
                    cheer('发布成功！给你点个赞。','LIKE');
                    setEditingDraftId(null);
                    if (bookId) navigateBooks('books', bookId, newId);
                    else handleSelectPost(newId);
                  }}
                  onRequireAuth={() => setAuthModalOpen(true)}
                />
              )}
              {currentTab === 'profile' && (
                <Profile
                  user={user}
                  desktopPetPreference={desktopPetUserId !== null && desktopPetSupported ? {
                    open:()=>changeDesktopPetPreference(true),
                    enabled: desktopPetEnabled,
                    canEnable: canEnableDesktopPet && Boolean(user),
                    onChange: changeDesktopPetPreference,
                  } : undefined}
                  targetUsername={selectedUsername}
                  onBack={() => {
                    setSelectedUsername(null);
                    setCurrentTab('home');
                  }}
                  onRefresh={fetchCurrentUser}
                  onUserUpdated={(u) => {
                    setUser(u);
                    if (u.notification_prefs !== user?.notification_prefs) void fetchUnreadNotificationsCount(true);
                  }}
                  onSelectPost={handleSelectPost}
                  onGoWrite={() => {
                    setEditingDraftId(null);
                    setCurrentTab('write');
                  }}
                  onEditDraft={(draftId) => {
                    setEditingDraftId(draftId);
                    setCurrentTab('write');
                  }}
                  onStartChat={handleStartChat}
                  onRequireAuth={() => setAuthModalOpen(true)}
                  onSelectUser={handleSelectUser}
                />
              )}
              {currentTab === 'help' && <HelpCenter user={user} onRequireAuth={() => handleOpenAuth('help')} onBack={() => {
                setCurrentTab('home');
                try {
                  const url = new URL(window.location.href);
                  url.searchParams.delete('folder');
                  url.searchParams.delete('guide');
                  url.searchParams.delete('topic');
                  url.searchParams.set('tab', 'home');
                  window.history.pushState({ tab: 'home' }, '', url.toString());
                } catch {}
                window.scrollTo({ top: 0, behavior: 'instant' });
              }} />}
              {currentTab === 'feedback' && (
                <Feedback
                  key={user?.id || 'guest'}
                  user={user}
                  onRequireAuth={() => setAuthModalOpen(true)}
                  onSelectUser={handleSelectUser}
                />
              )}
              {currentTab === 'checkin' && (
                <Checkin
                  onGoHabit={() => { setCurrentTab('habit'); window.scrollTo(0, 0); }}
                  user={user}
                  onBack={() => setCurrentTab('home')}
                  onRequireAuth={() => setAuthModalOpen(true)}
                  onSelectUser={handleSelectUser}
                />
              )}
              {currentTab === 'habit' && authChecked && user && (
                <HabitCheckin
                  onGoCheckin={() => { setCurrentTab('checkin'); window.scrollTo(0, 0); }}
                  user={user}
                  onBack={() => setCurrentTab('home')}
                  onRequireAuth={() => setAuthModalOpen(true)}
                />
              )}
              {currentTab === 'admin' && (
                <Admin user={user} onSelectUser={handleSelectUser} />
              )}
              {currentTab === 'links' && (
                <Links
                  user={user}
                  onBack={() => setCurrentTab('home')}
                  onRequireAuth={() => setAuthModalOpen(true)}
                />
              )}
              {currentTab === 'rules' && (
                <CommunityRules
                  user={user}
                  onBack={handleBackFromRules}
                  onRequireAuth={() => setAuthModalOpen(true)}
                  onSelectUser={handleSelectUser}
                  onGoLegal={handleGoLegal}
                />
              )}
              {currentTab === 'legal' && (
                <LegalDisclaimer onBack={handleBackFromRules} onGoRules={handleGoRules} canEdit={user?.role === 'super_admin'} />
              )}
            </React.Suspense></ModuleBoundary>
          </motion.div>
        )}
      </main>

      {/* 一键返回顶部悬浮按钮 */}
      <>
        {showLauncher && <QuickChatLauncher unread={unreadChatCount} ball={quick.mode === 'ball'} open={() => quick.change('panel')} />}
        <FloatingBackToTop quickChat={quick.open ? 'panel' : showLauncher ? 'launch' : undefined} />
      </>
      {desktopPetUserId !== null && canEnableDesktopPet && desktopPetEnabled && createPortal(
        <div className="dcpet-root-host">
          <ModuleBoundary name="桌宠" floating backLabel="关闭桌宠" onBack={() => changeDesktopPetPreference(false)}>
          <React.Suspense fallback={null}>
            <DesktopPet
              key={desktopPetUserId}
              userId={desktopPetUserId}



              onDisable={() => {
                changeDesktopPetPreference(false);
                toast.success('桌宠已关闭，可在个人主页的「偏好与隐私」中重新开启。');
              }}
            />
          </React.Suspense>
          </ModuleBoundary>
        </div>,
        document.body,
      )}

      {/* 登录/注册通行证弹窗 */}
      <AuthModal
        isOpen={authModalOpen}
        onClose={() => {
          setAuthModalOpen(false);
          // 主动关闭则丢弃未完成的跳转意图，避免下次登录被"意外"带到他页
          setPendingTab(null);
        }}
        onSuccess={handleAuthSuccess}
      />

      {/* 首次登录（仍使用初始口令）强制改密 */}
      <ForcePasswordChangeModal
        open={Boolean(user?.must_change_password)}
        onSuccess={() => {
          localStorage.removeItem('access_token');
          localStorage.removeItem('refresh_token');
          setUser(null);
          setAuthModalOpen(true);
        }}
      />

      {/* 节日限定勋章庆祝（当天首次进入触发一次） */}
      <FestivalCelebration data={festival} onClose={() => setFestival(null)} />

      {/* 消息与通知中心抽屉 */}
      <ModuleBoundary name="通知中心" key={user?.id || "guest"} active={notificationsOpen} floating onBack={() => setNotificationsOpen(false)}>
      <NotificationDrawer
        key={user?.id || 'guest'}
        isOpen={notificationsOpen}
        onClose={() => setNotificationsOpen(false)}
        onSelectPost={(id, commentId, openComments) => {
          handleSelectPost(id, commentId, openComments);
          setNotificationsOpen(false);
        }}
        onSelectUser={handleSelectUser}
        onSelectChat={(username, groupId) => {
          setNotificationsOpen(false);
          handleStartChat('', username, groupId);
        }}
        onNotificationsChange={(cnt) => { setUnreadCount(cnt); broadcastUnread(cnt, null); }}
        globalUnreadCount={unreadCount}
        selfUsername={user?.username}
        selfUserId={user?.id}
      />
      </ModuleBoundary>

      {/* 站外安全跳转拦截与确认模态框 */}
      <ExternalLinkModal />
    </div>

  );
};

export const App: React.FC = () => {
  // 游戏入口改为「明确的命令上下文」：只有显式打开命令条并回车才跳转。
  // 放在 App 顶层保证任意页面都能唤起；正文里写 404 / game 不会误触发。
  const [cmdOpen, setCmdOpen] = useState(false);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = document.activeElement as HTMLElement | null;
      const tag = el?.tagName;
      const inField = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el?.isContentEditable;
      // Ctrl/⌘ + K：任何位置都能打开命令条
      if ((e.ctrlKey || e.metaKey) && (e.key === 'k' || e.key === 'K')) {
        e.preventDefault();
        setCmdOpen((v) => !v);
        return;
      }
      // 非输入态按 / 进入命令模式；输入框里的 "/" 是正常打字，不拦截
      if (!inField && !e.ctrlKey && !e.metaKey && !e.altKey && e.key === '/') {
        e.preventDefault();
        setCmdOpen(true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // 游戏大厅的正式入口固定为 https://站点/404（nginx 的 try_files 会把它回落到 index.html，
  // 地址栏仍保留 /404）。其它未知路径也继续渲染游戏页，进入后由 NotFoundGame
  // 把地址栏规范成 /404，避免"随便输个错路径才能进游戏"。
  const path = window.location.pathname;
  if (path !== '/' && path !== '/index.html') {
    return <React.Suspense fallback={<PageFallback />}><NotFoundGame /></React.Suspense>;
  }
  return (
    <ToastProvider>
      <ConfirmProvider>
        <AppContent />
        <CollectionModalHost />
        <GameCommandBar open={cmdOpen} onClose={() => setCmdOpen(false)} />
      </ConfirmProvider>
    </ToastProvider>
  );
};

export default App;
