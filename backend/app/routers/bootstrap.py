"""首屏聚合接口：把首页/导航首屏需要的十几个轻量 GET 合并为一次请求。

各子项直接复用既有路由处理函数（自带 Redis 缓存与字段口径，避免逻辑双份维护），
并逐项兜底：某一项失败只缺该字段，前端对缺失字段回退旧接口，互不影响。
"""
import inspect
from typing import Any, Optional

from fastapi import APIRouter, Depends, Query, Response
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.user import User
from app.routers.deps import get_current_user_optional, get_db

router = APIRouter(prefix="/bootstrap", tags=["首屏聚合"])


@router.get("")
async def get_bootstrap(
    response: Response,
    muted: str = Query("", max_length=2000),
    db: AsyncSession = Depends(get_db),
    user: Optional[User] = Depends(get_current_user_optional),
):
    """一次请求带回首屏所需的公开与个人轻量数据。

    `muted` 与 /chat/unread-count 同义：本地免打扰会话/群 id（逗号分隔），
    这些会话的未读不计入红点。游客请求只返回公开字段。
    """
    from app.routers import achievements, admin, chat as chat_router, friend_links, meta, posts
    from app.routers import users as users_router

    result: dict[str, Any] = {}

    async def safe(key: str, value) -> None:
        try:
            result[key] = await value if inspect.isawaitable(value) else value
        except Exception as exc:
            # 单项失败只缺该字段，不拖垮整个聚合响应；保留日志便于定位
            print(f"[bootstrap] {key} failed: {exc}")

    # AsyncSession 非并发安全，这里串行执行即可：
    # 各项要么命中 Redis 缓存（categories/统计/榜单类），要么是轻量单查询
    await safe("meta", meta.public_meta())
    await safe("categories", posts.list_categories(db))
    await safe("stats_public", posts.get_public_community_stats(db))
    await safe("latest_news", posts.get_latest_news(db))
    await safe("links", friend_links.list_public_links(db))
    await safe("season_theme", achievements.get_season_theme(response))
    await safe("announcements", admin.get_active_announcements(db))
    if user is not None:
        await safe("festival", achievements.festival_today(user=user, db=db))
        await safe("unread", chat_router.get_total_unread_count(muted=muted, user=user, db=db))
        await safe("unread_notifications", users_router.get_unread_notifications_count(user=user, db=db))
    return result
