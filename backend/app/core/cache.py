# -*- coding: utf-8 -*-
"""
极客社区多级与旁路缓存工具 (Redis Cache-Aside Layer)
支持 JSON 自动序列化、TTL 弹性过期控制、通配符批量主动失效 (Wildcard Invalidation)
对热点 API (首页、热榜、全站看板、公约公告) 提供毫秒级内存缓存保护
"""

import asyncio
import json
from uuid import uuid4
from typing import Any, Optional
from app.core.database import get_redis


async def get_cached_json(key: str) -> Optional[Any]:
    """从 Redis 缓存获取并自动反序列化 JSON，若未命中或发生异常安全返回 None"""
    redis = get_redis()
    if not redis:
        return None
    try:
        val = await redis.get(key)
        if val:
            return json.loads(val)
    except Exception as e:
        # 缓存故障降级走数据库直查，保证高可用
        pass
    return None


async def set_cached_json(key: str, data: Any, ttl: int = 60) -> bool:
    """将数据序列化为 JSON 并存入 Redis，带自动过期时间 (默认 60 秒)"""
    redis = get_redis()
    if not redis:
        return False
    try:
        val = json.dumps(data, ensure_ascii=False)
        await redis.set(key, val, ex=ttl)
        return True
    except Exception:
        return False


async def delete_cached_key(key: str) -> bool:
    """删除指定的单个缓存键"""
    redis = get_redis()
    if not redis:
        return False
    try:
        await redis.delete(key)
        return True
    except Exception:
        return False


async def invalidate_cache_pattern(pattern: str) -> int:
    """
    根据通配符批量清理匹配的缓存键 (如 'cache:posts:*')
    常用于写操作 (发帖、点赞、删帖) 后的主动缓存失效
    """
    redis = get_redis()
    if not redis:
        return 0
    try:
        # 使用 SCAN 渐进式扫描代替 KEYS：KEYS 是 O(N) 阻塞命令，
        # 高频写路径（点赞/发帖）上会造成 Redis 全局延迟毛刺
        keys = []
        async for key in redis.scan_iter(match=pattern, count=200):
            keys.append(key)
            if len(keys) >= 500:
                break
        if keys:
            await redis.delete(*keys)
            return len(keys)
    except Exception:
        pass
    return 0


# Keep private/request-specific responses out of this public feed cache.
# Striped, in-process locks bound memory even if category/tag values are unique.
_feed_locks = [asyncio.Lock() for _ in range(64)]


def feed_lock(key):
    return _feed_locks[hash(key) % len(_feed_locks)]


async def feed_revision(sort_by):
    redis = get_redis()
    if redis is None:
        return None
    try:
        keys = ["generation:public-feed"]
        if sort_by in ("hot", "comments"):
            keys.append("generation:feed:" + sort_by)
        revisions = await redis.mget(keys)
        return ":".join(str(v or 0) for v in revisions)
    except Exception:
        return None


async def changed_counts(items):
    """Never mutate cached JSON in place in Redis. Read current counters in one SQL batch."""
    redis = get_redis()
    if not redis or not items:
        return []
    try:
        flags = await redis.mget(["changed:counts:" + str(item["id"]) for item in items])
        return [item["id"] for item, changed in zip(items, flags) if changed]
    except Exception:
        return [item["id"] for item in items]


async def invalidate_engagement(post_id, *, comment=False, news=False):
    """No keyspace walks. Only counter ordering, the touched post and dependent stats change."""
    redis = get_redis()
    if not redis:
        return
    try:
        version = uuid4().hex
        if not hasattr(redis, "pipeline"):
            await redis.set(f"changed:counts:{post_id}", "1", ex=90)
            await redis.set("generation:feed:hot", version, ex=120)
            if comment:
                await redis.set("generation:feed:comments", version, ex=120)
                await redis.delete("cache:stats:leaderboards:v3")
            if news:
                await redis.delete("cache:posts:latest-news:v1")
            await redis.delete("cache:stats:public:v2", "cache:stats:telemetry:v2")
            return
        pipe = redis.pipeline(transaction=False)
        pipe.set(f"changed:counts:{post_id}", "1", ex=90)
        pipe.set("generation:feed:hot", version, ex=120)
        if comment:
            pipe.set("generation:feed:comments", version, ex=120)
        if news:
            pipe.delete("cache:posts:latest-news:v1")
        await pipe.execute()
        # Coalesce bursts without extending an expiring key. Older Redis has no EXPIRE LT.
        stats = ["cache:stats:public:v2", "cache:stats:telemetry:v2"]
        if comment:
            stats.append("cache:stats:leaderboards:v3")
        try:
            pipe = redis.pipeline(transaction=False)
            for key in stats:
                pipe.expire(key, 3, lt=True)
            await pipe.execute()
        except Exception:
            await redis.delete(*stats)
    except Exception:
        pass  # Writes have already committed. Fall back to short TTLs during Redis outages.


async def invalidate_posts_cache():
    """Content and visibility changes invalidate immediately, including in-flight old fills."""
    await set_cached_json("generation:public-feed", uuid4().hex, ttl=120)
    await invalidate_cache_pattern("cache:posts:*")
    await invalidate_cache_pattern("cache:stats:*")


async def invalidate_rules_cache():
    """公约或表态签署变更时清空公约缓存"""
    await invalidate_cache_pattern("cache:rules:*")


async def invalidate_categories_cache():
    """分类变更时清空分类缓存"""
    await invalidate_cache_pattern("cache:categories:*")
