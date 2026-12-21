import { sharedGet } from './sharedGet';

/**
 * 首屏聚合数据（GET /bootstrap）：
 * 后端一次带回首页/导航首屏所需的公开与个人轻量数据，
 * 各子项复用既有接口处理函数（含各自的 Redis 缓存），字段缺失时前端回退旧接口。
 */
export interface BootstrapData {
  meta?: { cdn_domain?: string | null; cdn_enabled?: boolean };
  categories?: unknown[];
  stats_public?: Record<string, any>;
  latest_news?: Record<string, any> | null;
  links?: unknown[];
  season_theme?: { code: string | null; next_midnight: string };
  festival?: Record<string, any>;
  announcements?: Record<string, any>[];
  unread?: { unread_count?: number };
  unread_notifications?: { unread_count?: number };
}

/** sharedGet 的 in-flight 去重保证多个组件同时取只发一次请求 */
export const fetchBootstrap = (muted = ''): Promise<BootstrapData> =>
  sharedGet<BootstrapData>(
    muted ? `/bootstrap?muted=${encodeURIComponent(muted)}` : '/bootstrap',
    30_000,
  );
