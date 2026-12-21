import { initialTopics, TopicControls } from '../components/TopicControls';
import { AnimatedCount } from '../components/AnimatedCount';
import { useFeedArrival } from '../hooks/useInteractionMotion';
import { motionScroll, useMotionProfile } from '../utils/motion';
import { useHomeSections, type HomePanels } from '../components/HomeSections';
import React, { useCallback, useEffect, useState, useRef } from 'react';
import { createPortal } from 'react-dom';
import { DailyNewsBar } from '../components/DailyNewsBar';
import { motion } from 'framer-motion';
import {
  Heart,
  Eye,
  Check,
  Pin,
  ChevronRight,
  Bookmark,
  Share2,
  Shield,
  Layout,
  MessageSquare,
  FileText,
} from 'lucide-react';
import { apiClient } from '../api/client';
import { sharedGet } from '../utils/sharedGet';
import { fetchBootstrap } from '../utils/bootstrap';
import { LazyMount } from '../components/LazyMount';
import { FeedRail } from '../components/FeedRail';
import { CustomDropdown } from '../components/CustomDropdown';
import { SeriesPanel } from '../components/SeriesPanel';
import { thumbUrl, thumbSrcSet } from '../utils/thumb';
import type { PostSimple, UserProfile } from '../types';
import { LevelBadge } from '../components/LevelBadge';
import { UserAvatar } from '../components/UserAvatar';
import { SafeImage } from '../components/SafeImage';
import { PostCardSkeleton } from '../components/Skeleton';
import { useToast } from '../components/Toast';
import { FriendLinksCard } from '../components/FriendLinksCard';
import { DiscoveryPagination } from '../components/DiscoveryPagination';
import { formatEast8Date, getSmartDailyTitle } from '../utils/format';
import { bookFeedUpdate } from '../types/books';

export interface ProHomeProps {
  user: UserProfile | null;
  isAdmin?: boolean;
  onSelectPost: (postId: string) => void;
  onSelectUser?: (username: string) => void;
  onRequireAuth?: () => void;
  onGoWrite?: () => void;
  onGoCheckin?: () => void;
  onGoRules?: () => void;
  onGoLegal?: () => void;
  onOpenLinks?: () => void;
  onGoWriteDaily?: () => void;
  panels: HomePanels;
  onGoFeedback?: () => void;
  isActive?: boolean;
}


/**
 * 深度极客社区 · 全新专业版首页 (ProHome)
 * 特点：
 * 1. 宽屏三栏专业控制台布局 (桌面端左工作台+中流+右监控面板)；
 * 2. 独家高密度纯文本信息流 (Dense Mode) 与专业极客卡片流自由切换；
 * 3. 真实友情链接动态同步，支持深情友链徽章；
 * 4. 顶部通栏搜索 + 分页/无限流单键切换；
 * 5. 全面适配移动端自适应流式排版，底部零遮挡。
 */
export const ProHome: React.FC<ProHomeProps> = ({
  user,
  isAdmin = false,
  onSelectPost,
  onRequireAuth,
  onGoRules,
  onGoLegal,
  onOpenLinks,
  onGoWriteDaily,
  panels,
  onGoFeedback,
  isActive = true,
}) => {
  const motionProfile = useMotionProfile();
  const toast = useToast();

  // 核心数据状态
  const [posts, setPosts] = useState<PostSimple[]>([]);
  const [newsPost, setNewsPost] = useState<PostSimple | null>(null);
  const [categories, setCategories] = useState<string[]>([
    '全部',
    '科技前沿',
    '后端架构',
    '前端全栈',
    'AI探索',
    '极客日常',
  ]);
  const [shareCategory, setShareCategory] = useState('好文分享');
  const sections = useHomeSections(categories, shareCategory, panels);
  const { category: selectedCategory, select: setSelectedCategory } = sections;
  const [filter, setFilter] = useState<'latest' | 'hot' | 'discuss'>('latest');
  const [streamTab, setStreamTab] = useState<'all' | 'following'>('all');
  useEffect(() => {
    if (!user || !isActive) return;
    const openTopics = () => {
      setStreamTab('following');
      setTopics(current => ({ topic: '', revision: current.revision + 1 }));
      requestAnimationFrame(() => document.querySelector<HTMLInputElement>('input[aria-label="关注话题"]')?.focus());
    };
    window.addEventListener('community:open-topics', openTopics);
    return () => window.removeEventListener('community:open-topics', openTopics);
  }, [isActive, user?.id]);
  const [topics, setTopics] = useState(initialTopics);
  const [feedViewMode, setFeedViewMode] = useState<'card' | 'dense'>(() => {
    try {
      return (localStorage.getItem('wb_pro_feed_view_mode') as 'card' | 'dense') || 'card';
    } catch {
      return 'card';
    }
  });

  const [searchQuery, setSearchQuery] = useState(() => {
    try { return localStorage.getItem('wb_pro_search') || ''; } catch { return ''; }
  });
  // 输入防抖：此前每敲一个字就发一次 /posts，中文输入法下请求量翻倍
  const [debouncedSearch, setDebouncedSearch] = useState(() => {
    try { return (localStorage.getItem('wb_pro_search') || '').trim(); } catch { return ''; }
  });
  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(searchQuery.trim()), 350);
    return () => clearTimeout(timer);
  }, [searchQuery]);

  const clearSearch = () => {
    setSearchQuery('');
    try { localStorage.removeItem('wb_pro_search'); } catch { /* 忽略 */ }
    window.dispatchEvent(new CustomEvent('geek:pro-search', { detail: '' }));
  };


  // 分页与滚动状态
  const [currentPage, setCurrentPage] = useState(1);
  const [displayTotal, setDisplayTotal] = useState<number | null>(null);
  const [displaySettingsOpen, setDisplaySettingsOpen] = useState(false);
  const displaySettingsBtnRef = useRef<HTMLButtonElement>(null);
  const displaySettingsPanelRef = useRef<HTMLDivElement>(null);
  const [displaySettingsPos, setDisplaySettingsPos] = useState<{ top: number; right: number } | null>(null);

  useEffect(() => {
    if (!displaySettingsOpen) return;
    const update = () => {
      const rect = displaySettingsBtnRef.current?.getBoundingClientRect();
      if (!rect) return;
      setDisplaySettingsPos({
        top: rect.bottom + 8,
        right: Math.max(8, window.innerWidth - rect.right),
      });
    };
    const onPointerDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (displaySettingsPanelRef.current?.contains(target) || displaySettingsBtnRef.current?.contains(target)) return;
      setDisplaySettingsOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === 'Escape') setDisplaySettingsOpen(false); };
    update();
    window.addEventListener('resize', update);
    window.addEventListener('scroll', update, true);
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('resize', update);
      window.removeEventListener('scroll', update, true);
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [displaySettingsOpen]);

  const [isFetchingPosts, setIsFetchingPosts] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(true);
  // 分页 / 无限流：与经典版「首页无限滚动」开关共用同一偏好键
  const [infinite, setInfinite] = useState<boolean>(() => {
    try {
      const v = localStorage.getItem('geek_home_infinite_scroll');
      return v === null ? true : v === 'true';
    } catch { return true; }
  });
  const PAGE_SIZE_INFINITE = 15;   // 无限流：小步追加，滚动更顺
  const PAGE_SIZE_PAGED = 30;      // 分页：一页多显示一些，避免每页只有十几条
  const pageSize = infinite ? PAGE_SIZE_INFINITE : PAGE_SIZE_PAGED;
  const paginationTotal = displayTotal ?? 0;
  const paginationPages = Math.max(1, Math.ceil(paginationTotal / PAGE_SIZE_PAGED));

  // 设置页「首页无限滚动」开关与经典版共用偏好键，这里同步外部变更
  useEffect(() => {
    const handler = (e: Event) => {
      const v = (e as CustomEvent<boolean>).detail;
      setInfinite(typeof v === 'boolean' ? v : true);
    };
    window.addEventListener('geek_infinite_scroll_change', handler);
    return () => window.removeEventListener('geek_infinite_scroll_change', handler);
  }, []);

  // 签到状态

  const bottomSentinelRef = useRef<HTMLDivElement | null>(null);

  // 切换流模式（卡片 vs 单行信息流）
  const toggleFeedViewMode = (mode: 'card' | 'dense') => {
    setFeedViewMode(mode);
    try {
      localStorage.setItem('wb_pro_feed_view_mode', mode);
    } catch {}
  };

  // 搜索框已集中到顶部通栏，这里只接收输入事件
  useEffect(() => {
    const handler = (e: Event) => {
      const query = String((e as CustomEvent<string>).detail || '');
      setSearchQuery(query);
      if (query.trim()) {
        setStreamTab('all');
        if (sections.inPanel) setSelectedCategory('全部');
      }
    };
    window.addEventListener('geek:pro-search', handler);
    return () => window.removeEventListener('geek:pro-search', handler);
  }, [sections.inPanel]);

  // 搜索彩蛋：专业版入口此前没有上报，摸鱼 / 摆烂类关键词在这里补齐
  useEffect(() => {

  }, [searchQuery]);

  // 加载全站分类
  useEffect(() => {
    let alive = true;
    const applyCategories = (list: any[]) => {
      if (!alive || !Array.isArray(list)) return;
      const catNames: string[] = [];
      list.forEach((c: any) => {
        if (c.slug !== 'news' && c.name !== '新闻早报') catNames.push(c.name);
      });
      setCategories(Array.from(new Set(['全部', ...catNames, '极客日常'])));
      setShareCategory(list.find(category => category.slug === 'share')?.name || '好文分享');
    };
    // 首屏聚合接口优先；缺字段或失败时回退独立接口
    fetchBootstrap()
      .catch(() => null)
      .then((boot) => {
        if (Array.isArray(boot?.categories) && boot.categories.length) {
          applyCategories(boot.categories);
          return;
        }
        return apiClient.get('/posts/categories').then((res) => applyCategories(res.data));
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  // 加载每日早报
  useEffect(() => {
    let alive = true;
    const fallback = () =>
      sharedGet<any>('/posts/latest-news', 30_000).then((data) => {
        if (alive && data && data.id) setNewsPost(data);
      });
    // 首屏聚合接口优先；缺字段或失败时回退独立接口
    fetchBootstrap()
      .then((boot) => {
        if (!alive) return;
        if (boot.latest_news !== undefined) {
          const news = boot.latest_news as any;
          if (news && news.id) setNewsPost(news);
          return;
        }
        return fallback();
      })
      .catch(fallback);
    return () => {
      alive = false;
    };
  }, []);

  const postsRequest = useRef<AbortController | null>(null);
  const pendingPage = useRef<number | null>(null);
  const [failedPage, setFailedPage] = useState<{ page: number; append: boolean } | null>(null);
  const following = streamTab === 'following' && Boolean(user);
  const viewerId = user?.id;
  const nextCursor = useRef<string | undefined>(undefined);
  const loadedFeed = useRef<((page: number, append?: boolean) => Promise<void>) | null>(null);
  const fetchPosts = useCallback(async (page: number, append = false) => {
    if (append && pendingPage.current !== null) return;
    postsRequest.current?.abort();
    const request = new AbortController();
    postsRequest.current = request;
    pendingPage.current = page;
    setIsFetchingPosts(true);
    setLoadingMore(append);
    setFailedPage(null);

    try {
      const params = following ? { page, size: pageSize, source: topics.topic === null ? "authors" : "topics", topic: topics.topic || undefined } : {
        page, size: pageSize, compact: infinite || undefined,
        cursor: append && infinite ? nextCursor.current : undefined,
        sort_by: filter === 'discuss' ? 'comments' : filter,
        category: selectedCategory === '全部' ? undefined : selectedCategory,
        q: debouncedSearch || undefined,
      };
      const res = await apiClient.get(following ? '/posts/feed/following' : '/posts', { params, signal: request.signal });
      if (request.signal.aborted) return;
      const items: PostSimple[] = Array.isArray(res.data) ? res.data : (res.data?.items || []);
      const total = Number(res.headers?.['x-total-count']);
      const hasTotal = Number.isFinite(total) && total >= 0;
      if (following && !append && items.length === 0 && page > 1) {
        setHasMore(false);
        return;
      }
      setCurrentPage(page);
      setDisplayTotal(hasTotal ? total : null);
      nextCursor.current = res.headers?.['x-next-cursor'];
      const more = res.headers?.['x-has-more'];
      setHasMore(items.length > 0 && (more != null ? more === '1' : hasTotal ? page * pageSize < total : items.length >= pageSize));
      setPosts(previous => {
        if (!append) return items;
        const seen = new Set(previous.map(post => post.id));
        return [...previous, ...items.filter(post => !seen.has(post.id))];
      });
    } catch {
      if (!request.signal.aborted) setFailedPage({ page, append });
    } finally {
      if (!request.signal.aborted) {
        pendingPage.current = null;
        setIsFetchingPosts(false);
        setLoadingMore(false);
      }
    }
  }, [following, viewerId, pageSize, filter, selectedCategory, debouncedSearch, topics, infinite]);

  useEffect(() => () => {
    postsRequest.current?.abort();
    pendingPage.current = null;
    loadedFeed.current = null;
  }, []);

  useEffect(() => {
    if (!isActive || loadedFeed.current === fetchPosts) return;
    loadedFeed.current = fetchPosts;
    setCurrentPage(1);
    setPosts([]);
    setDisplayTotal(null);
    setHasMore(false);
    void fetchPosts(1);
  }, [fetchPosts, isActive]);

  useEffect(() => {
    const sentinel = bottomSentinelRef.current;
    if (!isActive || !infinite || !hasMore || isFetchingPosts || failedPage || !sentinel || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) void fetchPosts(currentPage + 1, true);
    }, { rootMargin: '200px' });
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [sections.inPanel, isActive, infinite, hasMore, isFetchingPosts, failedPage, currentPage, fetchPosts]);

  // 分页 / 无限流：单个按钮点击切换（不再是两段开关）
  const arrival = useFeedArrival(isActive && !sections.inPanel, isFetchingPosts && !posts.length, posts.length > 0);
  const toggleInfinite = () => {
    const next = !infinite;
    setInfinite(next);
    try { localStorage.setItem('geek_home_infinite_scroll', String(next)); } catch { /* 忽略 */ }
    window.dispatchEvent(new CustomEvent('geek_infinite_scroll_change', { detail: next }));
  };

  // 点赞操作
  const handleQuickLike = async (e: React.MouseEvent, post: PostSimple) => {
    e.stopPropagation();
    if (!user) {
      onRequireAuth?.();
      return;
    }
    try {
      const res = await apiClient.post(`/posts/${post.id}/like`);
      const updatedLikeCount = res.data?.like_count ?? (post.like_count || 0) + 1;
      setPosts((prev) =>
        prev.map((p) => (p.id === post.id ? { ...p, like_count: updatedLikeCount } : p))
      );
      toast.success('点赞成功');
    } catch {
      toast.error('点赞失败');
    }
  };

  // 收藏操作
  const handleToggleCollect = async (e: React.MouseEvent, post: PostSimple) => {
    e.stopPropagation();
    if (!user) {
      onRequireAuth?.();
      return;
    }
    const willCollect = !post.is_collected;
    try {
      if (willCollect) {
        await apiClient.post(`/posts/${post.id}/collect`);
        toast.success('已加入个人收藏');
      } else {
        await apiClient.delete(`/posts/${post.id}/collect`);
        toast.info('已取消收藏');
      }
      setPosts((prev) =>
        prev.map((p) => (p.id === post.id ? { ...p, is_collected: willCollect } : p))
      );
    } catch {
      toast.error('操作失败');
    }
  };

  // 分享操作
  const handleShare = (e: React.MouseEvent, post: PostSimple) => {
    e.stopPropagation();
    const url = `${window.location.origin}?post=${post.id}`;
    if (navigator.clipboard) {
      navigator.clipboard.writeText(url).then(() => toast.success('链接已复制到剪贴板'));
    } else {
      toast.info(url);
    }
  };


  return (
    <div className="wb-layout-page grid max-w-[1488px] grid-cols-[minmax(0,1fr)] items-start gap-4 lg:grid-cols-[clamp(10rem,16vw,12rem)_minmax(0,1fr)] lg:gap-5 xl:grid-cols-[clamp(11rem,15vw,13rem)_minmax(0,1fr)_clamp(13rem,19vw,18rem)]">
      <FeedRail label="分区" className="hidden space-y-4 lg:block">
        <section className="space-y-1.5 rounded-2xl border border-wb-border-subtle bg-wb-bg-surface p-2.5">
          <h2 className="px-3 pb-1 pt-2 text-xs font-semibold text-wb-text-secondary">分区</h2>
          {sections.names.map((cat) => {
            const isActive = !following && sections.selected === cat;
            return (
              <button
                key={cat}
                type="button"
                onClick={() => {
                  setStreamTab('all'); setSelectedCategory(cat);
                }}
                aria-pressed={isActive}
                className={`wb-category-btn flex min-h-9 w-full items-center justify-between rounded-lg px-3 py-1.5 text-left text-xs font-medium transition-colors ${
                  isActive
                    ? 'bg-wb-brand/10 font-semibold text-wb-brand'
                    : 'text-wb-text-secondary hover:bg-wb-bg-subtle hover:text-wb-text-primary'
                }`}
              >
                <span>{cat}</span>
                {isActive && <ChevronRight className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />}
              </button>
            );
          })}
        </section>


        {/* 友情链接 */}
        <LazyMount minHeight={80}>
          <FriendLinksCard variant="sidebar" onOpenAll={onOpenLinks} />
        </LazyMount>

        <section className="space-y-2 rounded-2xl border border-wb-border-subtle bg-wb-bg-surface p-3">
          <h2 className="flex items-center gap-2 px-2 pt-1 text-xs font-semibold text-wb-text-secondary">
            <Shield className="h-3.5 w-3.5" aria-hidden="true" />
            极客自治公约
          </h2>
          <div className="space-y-1">
            <button
              type="button"
              onClick={onGoRules}
              className="flex min-h-9 w-full items-center justify-between gap-2 rounded-lg px-2 text-left text-xs text-wb-text-secondary hover:bg-wb-bg-subtle hover:text-wb-text-primary"
            >
              入站必读规范
              <ChevronRight className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={onGoLegal}
              className="flex min-h-9 w-full items-center justify-between gap-2 rounded-lg px-2 text-left text-xs text-wb-text-secondary hover:bg-wb-bg-subtle hover:text-wb-text-primary"
            >
              免责与开源声明
              <ChevronRight className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            </button>
          </div>
        </section>
      </FeedRail>

      <section aria-label={sections.inPanel ? sections.selected : undefined} aria-labelledby={sections.inPanel ? undefined : "pro-feed-heading"} className="min-w-0 space-y-4">
        {(!sections.inPanel || sections.sharing) && <header className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-1">
          <div className="min-w-0">
            <h1 id="pro-feed-heading" className="text-2xl font-bold tracking-tight text-wb-text-primary sm:text-3xl">{sections.sharing && !following ? '好文分享' : !following && searchQuery.trim() ? '搜索结果' : '社区动态'}</h1>
            <p className="mt-1 text-xs text-wb-text-secondary" aria-live="polite">
              {sections.sharing && !following && sections.inPanel ? '作品书架' : !following && searchQuery.trim() ? (
                <>
                  搜索“{searchQuery.trim()}”{displayTotal !== null && <> · 共 {displayTotal} 篇</>}
                  <button
                    type="button"
                    onClick={clearSearch}
                    className="ml-2 font-semibold text-wb-brand hover:underline"
                  >
                    清除
                  </button>
                </>
              ) : (
                <>{following ? topics.topic === null ? '关注的创作者' : '关注的话题' : selectedCategory === '全部' ? '全部分区' : selectedCategory}{displayTotal !== null && <> · 共 {displayTotal} 篇</>}</>
              )}
            </p>
          </div>
          {onGoFeedback && (
            <button type="button" onClick={onGoFeedback} className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-wb-border-subtle bg-wb-bg-surface px-3 text-xs font-semibold text-wb-text-secondary hover:text-wb-text-primary md:hidden">
              <MessageSquare className="h-4 w-4" aria-hidden="true" />
              反馈建议
            </button>
          )}
        </header>}

        <DailyNewsBar post={newsPost} onRead={onSelectPost} onWrite={isAdmin ? onGoWriteDaily : undefined} />

        <div role="group" aria-label="分区" className="lg:hidden">
          <div className="flex flex-wrap items-center gap-1.5">
            {sections.names.map((cat) => {
              const isActive = !following && sections.selected === cat;
              return (
                <button
                  key={cat}
                  type="button"
                  onClick={() => {
                    setStreamTab('all'); setSelectedCategory(cat);
                  }}
                  aria-pressed={isActive}
                  className={`min-h-9 shrink-0 whitespace-nowrap rounded-lg border px-2.5 text-xs font-medium transition-colors ${
                    isActive
                      ? 'border-wb-brand/20 bg-wb-brand/10 font-semibold text-wb-brand'
                      : 'border-wb-border-subtle bg-wb-bg-surface text-wb-text-secondary hover:bg-wb-bg-subtle'
                  }`}
                >
                  {cat}
                </button>
              );
            })}
          </div>
        </div>

        {!following && sections.tabs}
        {sections.content ?? <div className={`space-y-4 ${sections.sharing ? 'discovery-enter' : ''}`}>
        <div className="wb-feed-filters flex flex-wrap items-center gap-2 rounded-2xl border border-wb-border-subtle bg-wb-bg-surface p-2.5 sm:p-3">
          <div role="group" aria-label="动态来源" data-control-size="md" className="wb-segment-control relative flex shrink-0 items-center rounded-xl border border-wb-border-subtle bg-wb-bg-subtle p-0.5">
            {([
              { key: 'all', label: '全部发现' },
              { key: 'following', label: '关注动态' },
            ] as const).map((tab) => (
              <button key={tab.key} type="button"
                onClick={() => {
                  if (tab.key === 'following' && !user) { onRequireAuth?.(); return; }
                  setStreamTab(tab.key);
                }}
                aria-pressed={streamTab === tab.key}
                className={`relative z-10 min-h-9 whitespace-nowrap rounded-lg px-2.5 text-xs font-semibold transition-colors ${
                  streamTab === tab.key ? 'text-wb-text-primary' : 'text-wb-text-muted hover:text-wb-text-secondary'}`}
              >
                {streamTab === tab.key && (
                  <motion.div layoutId="pro-stream-indicator"
                    transition={motionProfile.spring({ type: 'spring', stiffness: 500, damping: 35 })}
                    className="wb-lens absolute inset-0 bg-wb-bg-surface rounded-md shadow-xs border border-wb-border-subtle/60 -z-10" />
                )}
                {tab.label}
              </button>
            ))}
          </div>

          {following && isActive && <TopicControls selection={topics} onChange={setTopics} />}
          {!following && <div role="group" aria-label="动态排序" data-control-size="md" className="wb-segment-control relative flex shrink-0 items-center rounded-xl border border-wb-border-subtle bg-wb-bg-subtle p-0.5">
            {([
              { key: 'latest', label: '最新发布' },
              { key: 'hot', label: '热门互动' },
              { key: 'discuss', label: '热议讨论' },
            ] as const).map((tab) => (
              <button key={tab.key} type="button" onClick={() => setFilter(tab.key)} aria-pressed={filter === tab.key}
                className={`relative z-10 min-h-9 whitespace-nowrap rounded-lg px-2.5 text-xs font-semibold transition-colors ${
                  filter === tab.key ? 'text-wb-text-primary' : 'text-wb-text-muted hover:text-wb-text-secondary'}`}
              >
                {filter === tab.key && (
                  <motion.div layoutId="pro-filter-indicator"
                    transition={motionProfile.spring({ type: 'spring', stiffness: 500, damping: 35 })}
                    className="wb-lens absolute inset-0 bg-wb-bg-surface rounded-md shadow-xs border border-wb-border-subtle/60 -z-10" />
                )}
                {tab.label}
              </button>
            ))}
          </div>}

          <button ref={displaySettingsBtnRef} type="button" aria-expanded={displaySettingsOpen}
            onClick={() => setDisplaySettingsOpen((value) => !value)}
            className="wb-control ml-auto flex items-center gap-1.5 rounded-lg border border-wb-border-subtle px-2.5 text-xs font-semibold text-wb-text-secondary hover:bg-wb-bg-subtle focus-visible:outline focus-visible:outline-wb-brand">
            <Layout size={14} aria-hidden="true" /> 显示设置
          </button>
          {displaySettingsOpen && createPortal(
            <div ref={displaySettingsPanelRef} role="dialog" aria-label="显示设置"
              className="fixed z-[200] grid w-52 gap-3 rounded-xl border border-wb-border-subtle bg-wb-bg-elevated p-3 text-xs text-wb-text-secondary shadow-2xl"
              style={{ top: displaySettingsPos?.top ?? 0, right: displaySettingsPos?.right ?? 8 }}>
              <label className="grid gap-1.5">浏览方式
                <CustomDropdown ariaLabel="浏览方式" value={infinite ? 'infinite' : 'paged'} onChange={() => toggleInfinite()}
                  options={[{ value: 'infinite', label: '无限滚动' }, { value: 'paged', label: '分页' }]} />
              </label>
              <label className="grid gap-1.5">帖子布局
                <CustomDropdown ariaLabel="帖子布局" value={feedViewMode} onChange={(value) => toggleFeedViewMode(value === 'dense' ? 'dense' : 'card')}
                  options={[{ value: 'card', label: '卡片' }, { value: 'dense', label: '信息流' }]} />
              </label>
            </div>,
            document.body,
          )}
        </div>

        {/* 3. 信息流列表展示 */}
        <div ref={arrival}
          className={`space-y-3 min-h-[480px] transition-opacity duration-150 ${
            isFetchingPosts && !loadingMore && !(motionProfile.lively && !posts.length) ? 'opacity-65' : 'opacity-100'
          }`}
        >
          {posts.length > 0 ? (
            <>
              {posts.map((post) =>
                feedViewMode === 'dense' || post.is_pinned ? (
                  /* 极客纯文本单行信息流 (Dense Row) */
                  <article
                    key={post.id}
                    data-post-id={post.id} onClick={() => onSelectPost(post.id)}
                    className={`${infinite && posts.length > 60 ? "wb-pro-feed-dense " : ""}group flex min-h-12 w-full cursor-pointer items-center justify-between gap-2 rounded-xl border border-wb-border-subtle bg-wb-bg-surface px-3 py-2 text-xs transition-colors hover:border-wb-border-strong hover:bg-wb-bg-subtle/80 sm:px-4`}
                  >
                    <div className="flex min-w-0 flex-1 items-center gap-2">
                      {post.is_pinned && (
                        <span className="inline-flex items-center gap-0.5 text-3xs px-1.5 py-0.2 rounded bg-red-50 dark:bg-red-950/40 text-red-600 dark:text-red-400 font-semibold shrink-0">
                          <Pin className="w-2.5 h-2.5" />
                          <span>置顶</span>
                        </span>
                      )}
                      <span className="hidden max-w-24 shrink-0 truncate rounded bg-wb-bg-subtle px-1.5 py-0.5 text-xs text-wb-text-muted sm:inline">
                        {post.category_name || '综合'}
                      </span>
                      <h2 className="min-w-0 text-sm font-semibold text-wb-text-primary group-hover:text-wb-brand">
                        <button type="button" onClick={(e) => { e.stopPropagation(); onSelectPost(post.id); }} className="block max-w-full truncate text-left group-hover:underline">
                          {getSmartDailyTitle(post.title, post.id)}
                        </button>
                      </h2>
                      {post.book && <span className="hidden truncate text-xs text-wb-text-secondary md:block" title={bookFeedUpdate(post.book)}>{bookFeedUpdate(post.book)}</span>}
                    </div>
                    <div className="flex shrink-0 items-center gap-2 text-xs tabular-nums text-wb-text-muted sm:gap-3">
                      <span className="hidden max-w-24 truncate lg:inline">
                        @{post.author_nickname || post.author_username}
                      </span>
                      <time dateTime={post.created_at} className="hidden sm:inline">{formatEast8Date(post.created_at)}</time>
                      <span className="text-wb-text-secondary flex items-center gap-1">
                        <Eye className="w-3 h-3 text-wb-text-muted" />
                        <span>{post.view_count || 0}</span>
                      </span>
                      <span className="text-wb-text-secondary flex items-center gap-1">
                        <MessageSquare className="w-3 h-3 text-wb-text-muted" />
                        <span>{post.comment_count || 0}</span>
                      </span>
                    </div>
                  </article>
                ) : (
                  /* 专业卡片流 (Pro Card) */
                  <article
                    key={post.id}
                    data-post-id={post.id} onClick={() => onSelectPost(post.id)}
                    className={`${infinite && posts.length > 60 ? "cv-auto " : ""}group w-full min-w-0 cursor-pointer space-y-3 rounded-2xl border border-wb-border-subtle bg-wb-bg-surface p-3 transition-colors hover:border-wb-border-strong sm:p-4`}
                  >
                    <div className="flex items-start justify-between gap-3 sm:gap-4">
                      <div className="min-w-0 flex-1 space-y-2">
                        {/* 作者元信息 */}
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-wb-text-muted">
                          <UserAvatar
                            avatarUrl={post.author_avatar}
                            username={post.author_nickname || post.author_username}
                            size="xs"
                          />
                          <span className="max-w-full truncate font-medium text-wb-text-primary">
                            {post.author_nickname || post.author_username}
                          </span>
                          {post.author_level ? <LevelBadge level={post.author_level} /> : null}
                          <time dateTime={post.created_at} className="tabular-nums">{formatEast8Date(post.created_at)}</time>
                          {post.is_pinned && (
                            <span className="text-red-500 font-sans font-bold flex items-center gap-0.5">
                              <Pin className="w-3 h-3" /> 置顶
                            </span>
                          )}
                        </div>

                        {/* 标题 */}
                        <h2 className="text-base font-semibold leading-snug text-wb-text-primary transition-colors group-hover:text-wb-brand sm:text-lg">
                          <button type="button" onClick={(e) => { e.stopPropagation(); onSelectPost(post.id); }} className="line-clamp-2 max-w-full break-words text-left">
                            {getSmartDailyTitle(post.title, post.id)}
                          </button>
                        </h2>
                        {post.book && <p className="truncate text-xs text-wb-text-secondary">{bookFeedUpdate(post.book)}</p>}

                        {/* 摘要正文 */}
                        {post.summary && (
                          <p className="text-xs text-wb-text-secondary line-clamp-2 leading-relaxed [overflow-wrap:anywhere]">
                            {post.summary.replace(/(?:&(?:amp;)?(?:nbsp|#0*160|#x0*a0|ensp|emsp|thinsp);|[\s\u200b\u2060\ufeff])+/gi, ' ').trim()}
                          </p>
                        )}
                      </div>

                      {/* 封面缩略图 */}
                      {post.cover_image && (
                        <div className="h-14 w-16 shrink-0 overflow-hidden rounded-lg border border-wb-border-subtle bg-wb-bg-subtle sm:h-20 sm:w-28">
                          <SafeImage
                            src={thumbUrl(post.cover_image, 200)}
                            fallbackSrc={post.cover_image}
                            srcSet={thumbSrcSet(post.cover_image)}
                            alt=""
                            className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                            loading="lazy"
                          />
                        </div>
                      )}
                    </div>

                    {/* 卡片底部操作栏 */}
                    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-t border-wb-border-subtle/40 pt-2 text-3xs text-wb-text-muted">
                      <div className="flex min-w-0 flex-wrap items-center gap-2">
                        <span className="font-mono flex items-center gap-1">
                          <Eye className="w-3 h-3" />
                          <span>{post.view_count || 0}</span>
                        </span>
                        {post.category_name && (
                          <span className="px-1.5 py-0.2 rounded bg-wb-bg-subtle text-wb-text-muted font-mono">
                            {post.category_name}
                          </span>
                        )}
                        <button
                          type="button"
                          onClick={(e) => handleToggleCollect(e, post)}
                          aria-pressed={!!post.is_collected}
                          title={post.is_collected ? '已收藏' : '收藏'}
                          aria-label={post.is_collected ? "取消收藏" : "收藏"}
                          className={`wb-control wb-control-sm wb-control-icon rounded-lg transition-colors ${
                            post.is_collected
                              ? 'text-amber-500'
                              : 'hover:text-wb-text-primary hover:bg-wb-bg-subtle'
                          }`}
                        >
                          <Bookmark
                            className={`w-3.5 h-3.5 ${post.is_collected ? 'fill-current' : ''}`}
                          />
                        </button>
                      </div>

                      <div className="wb-action-row wb-action-row--compact flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
                        <button
                          type="button"
                          onClick={(e) => handleQuickLike(e, post)}
                          title="点赞"
                          aria-label="点赞"
                          className="wb-control flex items-center gap-1 px-2 rounded-lg hover:text-red-500 transition-colors"
                        >
                          <Heart key={post.like_count} className="wb-quick-like w-3.5 h-3.5" />
                          <span className="font-mono"><AnimatedCount value={post.like_count || 0} /></span>
                        </button>
                        <button
                          type="button"
                          data-post-id={post.id} onClick={() => onSelectPost(post.id)}
                          title="评论"
                          aria-label="查看评论"
                          className="wb-control flex items-center gap-1 px-2 rounded-lg hover:text-blue-500 transition-colors"
                        >
                          <MessageSquare className="w-3.5 h-3.5" />
                          <span className="font-mono"><AnimatedCount value={post.comment_count || 0} /></span>
                        </button>
                        <button
                          type="button"
                          onClick={(e) => handleShare(e, post)}
                          title="分享链接"
                          aria-label="分享链接"
                          className="wb-control wb-control-icon hover:text-wb-text-primary hover:bg-wb-bg-subtle rounded-lg transition-colors"
                        >
                          <Share2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  </article>
                )
              )}

              {/* 无限流：滚动哨兵 + 到底提示 */}
              {infinite && <div ref={bottomSentinelRef} className="h-4" />}
              {infinite && loadingMore && (
                <div role="status" className="py-4 text-center text-xs text-wb-text-secondary">
                  正在同步更多极客帖子...
                </div>
              )}
              {infinite && hasMore && !isFetchingPosts && !failedPage && (
                <div className="flex justify-center">
                  <button type="button" onClick={() => void fetchPosts(currentPage + 1, true)} className="rounded-lg border border-wb-border-subtle px-3 py-2 text-sm text-wb-text-primary hover:bg-wb-bg-subtle">加载更多</button>
                </div>
              )}
              {infinite && !hasMore && posts.length > 0 && (
                <div className="py-6 text-center text-xs text-wb-text-muted font-mono border-t border-wb-border-subtle/50 flex items-center justify-center gap-1.5">
                  <Check className="w-3.5 h-3.5 text-wb-success" />
                  <span>已显示全部帖子{displayTotal !== null && <> · 共 {displayTotal} 篇</>}</span>
                </div>
              )}

              {!infinite && following && (
                <div className="wb-action-row justify-center text-sm text-wb-text-secondary">
                  <button type="button" disabled={isFetchingPosts || currentPage === 1} onClick={() => void fetchPosts(currentPage - 1)} className="rounded-lg border border-wb-border-subtle px-3 py-2 disabled:opacity-40">上一页</button>
                  <span>第 {currentPage} 页</span>
                  <button type="button" disabled={isFetchingPosts || !hasMore} onClick={() => void fetchPosts(currentPage + 1)} className="rounded-lg border border-wb-border-subtle px-3 py-2 disabled:opacity-40">下一页</button>
                </div>
              )}
              {!infinite && streamTab === 'all' && posts.length > 0 && (
                <DiscoveryPagination page={currentPage} totalPages={paginationPages} totalPosts={paginationTotal}
                  busy={isFetchingPosts} onPageChange={(page) => {
                    void fetchPosts(page, false);
                    window.scrollTo({ top: 0, behavior: motionScroll() });
                  }} />
              )}
            </>
          ) : isFetchingPosts ? (
            <div className="space-y-3 wb-feed-placeholder" role="status" aria-label="正在加载帖子" data-dense={feedViewMode === 'dense'}>
              {[1, 2, 3, 4].map((n) => (
                <PostCardSkeleton key={n} />
              ))}
            </div>
          ) : failedPage ? null : (
            <div className="p-12 rounded-xl bg-wb-bg-surface border border-wb-border-subtle text-center space-y-2">
              <FileText className="w-8 h-8 text-wb-text-muted mx-auto stroke-1" />
              <p className="text-xs text-wb-text-muted">
                {following ? topics.topic === null ? '你关注的创作者暂无动态' : '暂时没有相关新帖，试试关注其他话题。' : debouncedSearch ? `没有找到与“${debouncedSearch}”相关的帖子` : '当前分区暂无帖子，快来抢先发布吧'}
              </p>
              {!following && debouncedSearch && (
                <button type="button" onClick={clearSearch} className="mt-1 rounded-lg border border-wb-border-subtle bg-wb-bg-subtle px-3 py-1.5 text-xs font-semibold text-wb-text-secondary hover:text-wb-text-primary">
                  清除搜索
                </button>
              )}
            </div>
          )}
          {failedPage && (
            <div role="status" className="flex flex-wrap items-center justify-center gap-2 rounded-xl border border-wb-border-subtle bg-wb-bg-surface p-4 text-sm text-wb-text-secondary">
              {failedPage.append ? '加载更多帖子失败' : '帖子加载失败'}
              <button type="button" onClick={() => void fetchPosts(failedPage.page, failedPage.append)} className="rounded-lg bg-wb-bg-subtle px-3 py-2 font-semibold text-wb-text-primary">重试</button>
            </div>
          )}
        </div>
        </div>}
      </section>

      <FeedRail label="个人资料与专栏" className="hidden min-w-0 space-y-4 xl:block">
        {/* 个人身份卡片 */}
        {user ? (
          <div className="bg-wb-bg-surface rounded-xl border border-wb-border-subtle p-3.5 shadow-2xs space-y-3">
            <div className="flex items-center gap-3">
              <UserAvatar avatarUrl={user.avatar_url} username={user.username} size="md" />
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5">
                  <span className="text-xs font-bold text-wb-text-primary truncate">
                    {user.nickname || user.username}
                  </span>
                  <LevelBadge level={user.level || 1} />
                </div>
                <p className="text-3xs text-wb-text-muted truncate mt-0.5">
                  {user.bio || '极客探索者 · 终身学习'}
                </p>
              </div>
            </div>
            <div className="grid grid-cols-3 gap-1 pt-2 border-t border-wb-border-subtle/60 text-center text-3xs font-mono">
              <div className="p-1.5 rounded-lg bg-wb-bg-subtle/40">
                <div className="text-wb-text-primary font-bold">{user.experience || 0}</div>
                <div className="text-wb-text-muted text-[9px]">经验值</div>
              </div>
              <div className="p-1.5 rounded-lg bg-wb-bg-subtle/40">
                <div className="text-wb-text-primary font-bold">{user.following_count || 0}</div>
                <div className="text-wb-text-muted text-[9px]">关注</div>
              </div>
              <div className="p-1.5 rounded-lg bg-wb-bg-subtle/40">
                <div className="text-wb-text-primary font-bold">{user.followers_count || 0}</div>
                <div className="text-wb-text-muted text-[9px]">粉丝</div>
              </div>
            </div>
          </div>
        ) : (
          <div className="bg-wb-bg-surface rounded-xl border border-wb-border-subtle p-4 shadow-2xs text-center space-y-2.5">
            <h3 className="text-xs font-bold text-wb-text-primary">加入深度极客社区</h3>
            <p className="text-3xs text-wb-text-muted leading-relaxed">
              登录通行证，与海量全栈工程师交流技术架构，记录技术日常。
            </p>
            <button
              type="button"
              onClick={onRequireAuth}
              className="w-full py-1.5 rounded-lg bg-wb-text-primary text-wb-bg-page text-xs font-semibold hover:opacity-90 transition-opacity"
            >
              立即登录 / 注册
            </button>
          </div>
        )}


        {/* 专栏：经典版有的折叠 / 倒序 / 拖拽排序，专业版同样提供 */}
        <LazyMount>
          <SeriesPanel onSelectPost={onSelectPost} viewer={user} />
        </LazyMount>
      </FeedRail>

    </div>
  );
};

export default ProHome;
