import asyncio
import json
import random
import re
import time
import uuid
from uuid import UUID, uuid4
from datetime import datetime, timezone, timedelta, date
from typing import Annotated, List, Optional, Any, Union, Literal
from fastapi import APIRouter, Depends, HTTPException, Request, Response, WebSocket, WebSocketDisconnect, Query
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select, or_, and_, desc, delete, func, update, true, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import joinedload, selectinload
from app.core.database import get_db, AsyncSessionLocal, get_redis
from app.core.cache import get_cached_json, set_cached_json
from app.core.security import decode_token
from app.models.chat import (
    Conversation,
    Message,
    GroupRoom,
    GroupMessage,
    GroupMember,
    GroupJoinRequest,
    GroupAuditLog,
    GroupAnnouncement,
    GroupAnnouncementRead,
    GroupCheckin,
    GroupSpecialBadge,
)
from app.models.user import User, Follow, UserBlock
from app.models.post import Post
from app.models.game_platform import BattleMatch, BattleSpectatorSession
from app.core.timezone import SITE_TZ, utc_now
from app.models.system import Notification
from app.schemas.interaction import (
    ConversationResponse,
    MessageResponse,
    MessageCreateRequest,
    GroupRoomCreateRequest,
    GroupRoomUpdateRequest,
    GroupRoomResponse,
    GroupJoinApplyRequest,
    GroupJoinRequestResponse,
    GroupMemberResponse,
    GroupInviteRequest,
    GroupKickRequest,
    GroupMemberRoleRequest,
    GroupTransferOwnerRequest,
    GroupMessageResponse,
    GroupAnnouncementCreateRequest,
    GroupAnnouncementResponse,
    MentionAllQuotaResponse,
    GroupMuteRequest,
    GroupSpecialBadgeRequest,
    GroupWearBadgeRequest,
    GroupCheckinConfigRequest,
    GroupBadgeRequest,
    GroupBadgeModeRequest,
)
from app.routers.deps import get_current_user, get_current_active_user
from app.services.ws_manager import ws_manager
from app.services.sensitive_service import sensitive_filter
from app.services.image_quota import is_image_message, is_sticker_content

router = APIRouter(prefix="/chat", tags=["实时私信"])

# 单条消息最大长度 (HTTP 与 WebSocket 两条通道保持完全一致)
MAX_MESSAGE_LEN = 5000

# 群活动（接龙/投票/求签/飞花令）的机器人卡片消息：
# 只作为「聊天记录里的卡片」存在，不计入未读数、也不进会话列表预览，
# 否则一个人接一次龙就等于全群一个红点，人多时刷屏。
ACTIVITY_MSG_TYPES = ("chain", "poll", "fortune", "feihua")
# 群聊消息分页默认大小，前端据此判断是否还有更早历史
GROUP_PAGE_SIZE = 50

_GROUP_PREVIEW_LABELS = {
    "chain": "成语接龙", "feihua": "飞花令", "poll": "群投票", "fortune": "每日求签",
    "fortune_card": "签文分享", "post_share": "文章分享", "dice": "掷骰子", "checkin": "群签到",
}


def _group_card_preview(kind: str, content: str, limit: int) -> str:
    # Resolve the type before truncation. Never persist a fragment of a card payload as a reply.
    label = "[" + _GROUP_PREVIEW_LABELS[kind] + "]"
    raw = (content or "").strip()
    detail = ""
    if raw.startswith(("{", "[")):
        try:
            data = json.loads(raw)
        except ValueError:
            return label[:limit]
        if isinstance(data, dict):
            if kind == "dice":
                points = data.get("points")
                if type(points) is int and 1 <= points <= 6:
                    detail = f"{points} 点"
            else:
                for key in ("title", "label", "headline", "name", "user_word", "word", "text"):
                    value = data.get(key)
                    if isinstance(value, str) and value.strip() and not value.lstrip().startswith(("{", "[")):
                        detail = value
                        break
    elif kind in {"checkin", "fortune", "poll"}:
        detail = raw
    return (label + " " + " ".join(detail.split())).strip()[:limit]


def _preview_text(content: str, limit: int = 50, *, msg_type: str | None = None) -> str:
    """会话列表预览：先把图片/表情地址折叠成占位词，再截断。

    之前直接 clean_content[:50]，图片 URL 被截成半截 /uploads/2026/... 路径，
    前端正则（要求以扩展名结尾）匹配不上，列表里就露出了一串存储路径。
    """
    if msg_type in _GROUP_PREVIEW_LABELS:
        return _group_card_preview(msg_type, content, limit)
    import re as _re
    c = (content or "").strip()
    if not c:
        return ""

    # 结构化群互动消息（接龙/骰子/投票）：必须在截断前解析，
    # 否则列表里会露出一串 {"kind": "accept", "user": ... 的半截 JSON，
    # 用户不点进群就完全不知道接到哪儿了
    if c.startswith("{"):
        try:
            obj = json.loads(c)
            if isinstance(obj, dict):
                who = obj.get("user")
                word = obj.get("user_word") or obj.get("word")
                if who and word:
                    mark = "✕" if obj.get("kind") == "wrong" else "✓"
                    return f"{mark} {who} 接「{word}」"[:limit]
                if isinstance(obj.get("points"), int):
                    return f"🎲 {obj['points']}"
                if obj.get("text"):
                    return str(obj["text"])[:limit]
        except Exception:
            # 上游已经截断过的 JSON：用正则把关键字段抠出来
            um = _re.search(r'"user"\s*:\s*"([^"]{1,20})"', c)
            wm = _re.search(r'"user_word"\s*:\s*"([^"]{1,10})"', c)
            if um and wm:
                return f"✓ {um.group(1)} 接「{wm.group(1)}」"[:limit]
            tm = _re.search(r'"text"\s*:\s*"([^"]{1,30})', c)
            if tm:
                return tm.group(1)[:limit]
            return "[群互动消息]"

    pattern = r"(?:https?://[^\s/]+)?/uploads/[\w/.\-]+\.(?:webp|gif|png|jpe?g)(?:\?[^\s]*)?"

    def _label(m):
        return "[表情]" if "/stickers/" in m.group(0) else "[图片]"

    c = _re.sub(pattern, _label, c, flags=_re.I)
    # 兜底：即便 URL 被更早的逻辑截断过，也不把存储路径露出去
    if "/uploads/" in c:
        c = _re.sub(r"(?:https?://[^\s/]+)?/uploads/\S*", _label, c, flags=_re.I)
    return c[:limit]


def format_utc_iso(dt: Optional[datetime]) -> str:
    """确保输出包含明确的 UTC 时区标识 (Z 或 +00:00)，彻底解决前后端 8 小时时差"""
    if dt is None:
        return ""
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.isoformat()


def _as_utc(dt: Any) -> Optional[datetime]:
    """将数据库可能返回的各种时区格式（带/不带时区、ISO字符串）统一转为带 UTC 时区对象，避免比较时抛 TypeError"""
    if dt is None:
        return None
    if isinstance(dt, str):
        try:
            dt = datetime.fromisoformat(dt.replace("Z", "+00:00"))
        except Exception:
            try:
                dt = datetime.strptime(dt, "%Y-%m-%d %H:%M:%S.%f")
            except Exception:
                try:
                    dt = datetime.strptime(dt, "%Y-%m-%d %H:%M:%S")
                except Exception:
                    return None
    if hasattr(dt, "tzinfo"):
        return dt if dt.tzinfo is not None else dt.replace(tzinfo=timezone.utc)
    return None


_seq_lock = asyncio.Lock()
_last_seq = 0

# 本站图片/表情的存储地址（可能带域名前缀）：引用块里必须折叠，绝不外泄路径
_IMAGE_PATH_RE = re.compile(
    r"(?:https?://[^\s/]+)?/uploads/[\w/.\-]+\.(?:webp|gif|png|jpe?g)(?:\?\S*)?",
    re.I,
)


def _reply_snippet_of(content: str) -> str:
    """引用块内容快照：只保留文字，图片/表情地址折叠成占位词。

    直接把 `/uploads/xxx.webp` 存进快照，会在引用块里把存储路径暴露给所有人。
    「文字 + 图片」的消息只保留文字，并追加 `[图片]` / `[表情]` 标识。
    """
    c = (content or "").strip()
    if not c:
        return ""
    urls = _IMAGE_PATH_RE.findall(c)
    if not urls:
        return c[:120].replace("\n", " ")
    text = _IMAGE_PATH_RE.sub(" ", c).replace("\\n", " ").replace("\n", " ")
    text = re.sub(r"\s+", " ", text).strip()
    labels: List[str] = []
    if any("/uploads/stickers/" not in u for u in urls):
        labels.append("[图片]")
    if any("/uploads/stickers/" in u for u in urls):
        labels.append("[表情]")
    label = " ".join(labels)
    return (f"{text} {label}" if text else label)[:120]


async def _group_reply_snapshot(db, room_id, reply_id):
    """按群消息 id 生成引用快照，返回 (reply_to_id, reply_sender, reply_snippet)。

    存快照而不是只存 id：原消息被撤回后，引用块仍然能显示"谁说了什么"，
    否则会出现一排空引用。跨群引用一律丢弃（返回空），防止引用串群。
    """
    if not reply_id:
        return None, "", ""
    row = (await db.execute(
        select(GroupMessage, User)
        .join(User, User.id == GroupMessage.sender_id)
        .where(GroupMessage.id == reply_id, GroupMessage.room_id == room_id)
    )).first()
    if not row:
        return None, "", ""
    origin, sender = row
    snippet = (_preview_text(origin.content, msg_type=origin.msg_type)
               if origin.msg_type in _GROUP_PREVIEW_LABELS else _reply_snippet_of(origin.content))
    return origin.id, (sender.nickname or sender.username), snippet


async def _direct_reply_snapshot(db, conversation_id, reply_id):
    if not reply_id:
        return None, "", ""
    row = (await db.execute(
        select(Message, User)
        .join(User, User.id == Message.sender_id)
        .where(Message.id == reply_id, Message.conversation_id == conversation_id)
    )).first()
    if not row:
        return None, "", ""
    origin, sender = row
    return origin.id, (sender.nickname or sender.username), _reply_snippet_of(origin.content)


# 每个群：1 位群主 + 最多 10 位管理员
GROUP_ADMIN_LIMIT = 10

STICKER_RATE_LIMIT = 5          # 每分钟最多 5 个自定义表情
STICKER_RATE_WINDOW = 60        # 秒

# @全体成员：仅群主/管理员可用，每人每天 10 次（按北京时间自然日结算）
MENTION_ALL_TOKEN = "@全体成员"
MENTION_ALL_DAILY_LIMIT = 10
_BEIJING_TZ = timezone(timedelta(hours=8))


# ---- 群聊独立等级 / 经验 / 铭牌 ----
GROUP_LEVEL_MAX = 50
GROUP_HUMAN_LEVEL_MAX = GROUP_LEVEL_MAX - 1
# 升级所需经验：1→2 100、2→3 150、3→4 200、4→5 200，此后每级固定 200
GROUP_LEVEL_STEPS = [100, 150] + [200] * 60
GROUP_DAILY_MSG_CAP = 20        # 每日计分发言条数
GROUP_DAILY_EXP_CAP = 80        # 每日群经验上限（聊天 + 接龙共享）
CHECKIN_EXP_PER_TIME = 10       # 每次打卡固定经验
CHECKIN_DAILY_EXP_CAP = 10      # 每天打卡经验上限（打满 3 次也只有 10 分）
GROUP_BADGE_NAMES = [
    "刚来蹭网", "潜水观光", "偶尔冒泡", "水群新兵", "稳定出没",
    "话题搭子", "吃瓜选手", "消息机器", "群聊常客", "活跃选手",
    "话题发动机", "楼王预备役", "抬杠大师", "爆料观察员", "气氛支柱",
    "常驻原住民", "群里老面孔", "传说路人", "群内传说", "星火巡游",
    "晴海报信", "茶楼说书", "竹间知音", "月下领航", "云台执笔",
    "熔金旅人", "青岚守望", "夜航观星", "飞花掌柜", "长街拾光",
    "霓光织手", "深海听潮", "绛雪来客", "山门领路", "层云放歌",
    "琥珀见证", "松风信使", "长夜点灯", "赤霞奏鸣", "镜湖浮影",
    "苍穹引路", "玫瑰星轨", "银湾归帆", "极光漫游", "曙光织梦",
    "云外踏歌", "余晖收藏", "流光见证", "天幕点星", "次元锚点",
]


def group_level_of(exp: int) -> int:
    """按阶梯阈值算群等级：100 / 150 / 200 / 200 / 200…"""
    left = max(0, int(exp or 0))
    lvl = 1
    while lvl < GROUP_HUMAN_LEVEL_MAX:
        need = GROUP_LEVEL_STEPS[min(lvl - 1, len(GROUP_LEVEL_STEPS) - 1)]
        if left < need:
            break
        left -= need
        lvl += 1
    return lvl


def group_level_progress(exp: int, *, is_bot: bool = False) -> dict:
    """当前等级、本级已得经验、升下一级所需经验，供前端展示进度。"""
    if is_bot:
        return {"level": GROUP_LEVEL_MAX, "in_level": 0, "need": 0, "total": int(exp or 0)}
    left = max(0, int(exp or 0))
    lvl = 1
    while lvl < GROUP_HUMAN_LEVEL_MAX:
        need = GROUP_LEVEL_STEPS[min(lvl - 1, len(GROUP_LEVEL_STEPS) - 1)]
        if left < need:
            break
        left -= need
        lvl += 1
    need = GROUP_LEVEL_STEPS[min(lvl - 1, len(GROUP_LEVEL_STEPS) - 1)] if lvl < GROUP_HUMAN_LEVEL_MAX else 0
    return {"level": lvl, "in_level": left, "need": need, "total": int(exp or 0)}


def group_badge_of(member: Optional[GroupMember], *, is_bot: bool = False) -> tuple:
    """返回 (配色用的等级 id, 展示文字)。

    规则（v2）：
    - 等级铭牌只由 group_exp 推出的 group_level 决定，任何管理员都不能指定；
    - 佩戴了已授予的特殊名牌时，文字用特殊名牌名，配色仍按当前群等级。
    """
    if not member:
        return 1, GROUP_BADGE_NAMES[0]
    lvl = GROUP_LEVEL_MAX if is_bot else group_level_of(getattr(member, "group_exp", 0))
    special = (getattr(member, "special_badge_name", None) or "").strip()
    if special:
        return lvl, special[:32]
    return lvl, GROUP_BADGE_NAMES[lvl - 1]


def _group_today() -> date:
    return datetime.now(_BEIJING_TZ).date()


def _sync_group_level(member: Optional[GroupMember]) -> tuple[int, bool]:
    """按 group_exp 归一化 group_level。

    历史数据里存在「exp 已够升级、level 列还是旧值」的行（阈值调整/早期写入遗留），
    所以等级一律以 exp 推导为准；这里顺手修正存储值，返回 (等级, 是否升级)。
    """
    if not member:
        return 1, False
    lvl = group_level_of(getattr(member, "group_exp", 0))
    before = int(getattr(member, "group_level", 1) or 1)
    if lvl != before:
        member.group_level = lvl
    return lvl, lvl > before


async def _award_group_exp_db(db: AsyncSession, member: Optional[GroupMember], content: str = "") -> dict:
    """群聊经验：每日发言条数 + 互动次数(@) + 互动热度(长内容)，线性累积但每日封顶。"""
    if not member:
        return {"gain": 0, "group_exp": 0, "group_level": 1, "level_up": False, "daily_left": 0}
    today = _group_today()
    if getattr(member, "today_exp_date", None) != today:
        member.today_exp_date = today
        member.today_msg_count = 0
        member.today_exp_gained = 0

    gain = 0
    # 1) 每日发言条数（前 20 条每条 2 EXP）
    if (getattr(member, "today_msg_count", 0) or 0) < GROUP_DAILY_MSG_CAP:
        member.today_msg_count = (getattr(member, "today_msg_count", 0) or 0) + 1
        gain += 2
    # 2) 互动次数（@ 他人）
    if "@" in (content or ""):
        member.interaction_count = (getattr(member, "interaction_count", 0) or 0) + 1
        gain += 1
    # 3) 互动热度（长内容 / 群内热闹程度）
    heat = min(3, len(content or "") // 50)
    if heat:
        member.heat_score = (getattr(member, "heat_score", 0) or 0) + heat
        gain += heat

    left = max(0, GROUP_DAILY_EXP_CAP - (getattr(member, "today_exp_gained", 0) or 0))
    gain = min(gain, left)
    if gain <= 0:
        lvl, _ = _sync_group_level(member)
        return {
            "gain": 0,
            "group_exp": int(getattr(member, "group_exp", 0) or 0),
            "group_level": lvl,
            "level_up": False,
            "daily_left": 0,
            "capped": True,
        }
    member.today_exp_gained = (getattr(member, "today_exp_gained", 0) or 0) + gain
    member.group_exp = (getattr(member, "group_exp", 0) or 0) + gain
    lvl, level_up = _sync_group_level(member)
    return {
        "gain": gain,
        "group_exp": int(member.group_exp or 0),
        "group_level": lvl,
        "level_up": level_up,
        "daily_left": max(0, GROUP_DAILY_EXP_CAP - int(member.today_exp_gained or 0)),
        "capped": False,
    }


def _group_now_hm() -> str:
    """当前北京时间 HH:MM，用于打卡时间段判定。"""
    return datetime.now(_BEIJING_TZ).strftime("%H:%M")


def _match_checkin_slot(slots, hm: str):
    """返回 (命中的时间段名, 是否在允许打卡的时段内)。

    slots 为空表示该群未配置时段 → 全天不限（兼容旧群）。
    支持跨午夜（如 22:00-02:00）。
    """
    if not slots:
        return "", True
    for item in slots:
        if not isinstance(item, dict):
            continue
        name = str(item.get("name") or "").strip()[:16]
        start = str(item.get("start") or "").strip()
        end = str(item.get("end") or "").strip()
        if not start or not end:
            continue
        if start <= end:
            if start <= hm <= end:
                return name, True
        else:  # 跨午夜
            if hm >= start or hm <= end:
                return name, True
    return "", False


async def _award_group_exp_flat_db(db: AsyncSession, member: Optional[GroupMember], amount: int) -> dict:
    """按固定值发群经验（接龙 / 飞花令 / 求签等），同样受每日经验上限约束。

    返回值带上本次实得经验、发完后的等级与今日剩余额度：
    游戏结算时前端据此提示「+5 群经验」或「今日群经验已满」，而不是静默无反馈。
    """
    if not member or amount <= 0:
        return {"gain": 0, "group_exp": 0, "group_level": 1, "level_up": False, "daily_left": 0}
    today = _group_today()
    if getattr(member, "today_exp_date", None) != today:
        member.today_exp_date = today
        member.today_msg_count = 0
        member.today_exp_gained = 0
    left = max(0, GROUP_DAILY_EXP_CAP - (getattr(member, "today_exp_gained", 0) or 0))
    gain = min(int(amount), left)
    if gain <= 0:
        lvl, _ = _sync_group_level(member)
        return {
            "gain": 0,
            "group_exp": int(getattr(member, "group_exp", 0) or 0),
            "group_level": lvl,
            "level_up": False,
            "daily_left": 0,
            "capped": True,
        }
    member.today_exp_gained = (getattr(member, "today_exp_gained", 0) or 0) + gain
    member.group_exp = (getattr(member, "group_exp", 0) or 0) + gain
    lvl, level_up = _sync_group_level(member)
    return {
        "gain": gain,
        "group_exp": int(member.group_exp or 0),
        "group_level": lvl,
        "level_up": level_up,
        "daily_left": max(0, GROUP_DAILY_EXP_CAP - int(member.today_exp_gained or 0)),
        "capped": False,
    }


_GM_STATS_PREFIX = "cache:gmstats:"
_GM_STATS_TTL = 7 * 24 * 3600

_GM_APPLY_LUA = """
local d = redis.call('HGET', KEYS[1], 'date')
if d ~= ARGV[1] then
  redis.call('DEL', KEYS[1])
  redis.call('HSET', KEYS[1], 'date', ARGV[1])
end
local earned = math.max(tonumber(redis.call('GET', KEYS[2]) or '0'), tonumber(ARGV[7]))
local gain = math.min(tonumber(ARGV[2]), math.max(0, tonumber(ARGV[8]) - earned))
redis.call('HINCRBY', KEYS[1], 'exp', gain)
redis.call('HINCRBY', KEYS[1], 'msgs', ARGV[3])
redis.call('HINCRBY', KEYS[1], 'earned', gain)
redis.call('HINCRBY', KEYS[1], 'inter', ARGV[4])
redis.call('HINCRBY', KEYS[1], 'heat', ARGV[5])
redis.call('EXPIRE', KEYS[1], ARGV[6])
redis.call('SET', KEYS[2], earned + gain, 'EX', ARGV[6])
return {gain, earned + gain}
"""

_GM_DRAIN_LUA = """
local v = redis.call('HGETALL', KEYS[1])
redis.call('DEL', KEYS[1])
return v
"""


def _gm_stats_key(member_id) -> str:
    return f"{_GM_STATS_PREFIX}{member_id}"


async def _read_gm_pending(member_id) -> dict:
    redis = get_redis()
    if not redis:
        return {}
    try:
        raw = await redis.hgetall(_gm_stats_key(member_id))
    except Exception:
        return {}
    if not raw:
        return {}
    out = {"date": raw.get("date", "")}
    for field in ("exp", "msgs", "earned", "inter", "heat"):
        try:
            out[field] = int(raw.get(field, 0) or 0)
        except Exception:
            out[field] = 0
    return out


async def _add_gm_pending(member_id, today: str, *, exp, earned, msgs=0, inter=0, heat=0) -> tuple[int, int] | None:
    redis = get_redis()
    if not redis:
        return None
    try:
        # 单日计数独立于缓冲哈希，定时落库期间仍然能原子校验额度。
        gain, total = await redis.eval(
            _GM_APPLY_LUA, 2, _gm_stats_key(member_id), f"cache:gmquota:{member_id}:{today}",
            today, int(exp), int(msgs), int(inter), int(heat), _GM_STATS_TTL, int(earned), GROUP_DAILY_EXP_CAP,
        )
        return int(gain), int(total)
    except Exception:
        return None


async def award_group_exp(db: AsyncSession, member: Optional[GroupMember], content: str = "") -> dict:
    """群聊经验：写入 Redis 缓冲，由定时任务每 30 秒批量落库。

    过去每条群消息都会 UPDATE group_members 一次（252 行的表累计 114 万次更新，
    触发 4000+ 次 autovacuum）。现在单条消息只做一次 Redis HINCRBY，
    读取时用「DB 值 + 未落库缓冲」计算当前经验/等级，展示最多滞后 30 秒。
    """
    if not member:
        return {"gain": 0, "group_exp": 0, "group_level": 1, "level_up": False, "daily_left": 0}
    today = _group_today()
    today_str = str(today)
    pending = await _read_gm_pending(member.id)
    same_day = pending.get("date") == today_str
    db_msgs = (getattr(member, "today_msg_count", 0) or 0) if getattr(member, "today_exp_date", None) == today else 0
    db_earned = (getattr(member, "today_exp_gained", 0) or 0) if getattr(member, "today_exp_date", None) == today else 0
    base_exp = int(getattr(member, "group_exp", 0) or 0)
    p_msgs = pending.get("msgs", 0) if same_day else 0
    p_earned = pending.get("earned", 0) if same_day else 0
    p_exp = pending.get("exp", 0) if same_day else 0

    msgs = db_msgs + p_msgs
    earned = db_earned + p_earned
    effective_exp = base_exp + p_exp

    gain = 0
    add_msgs = 0
    add_inter = 0
    add_heat = 0
    if msgs < GROUP_DAILY_MSG_CAP:
        add_msgs = 1
        gain += 2
    if "@" in (content or ""):
        add_inter = 1
        gain += 1
    heat = min(3, len(content or "") // 50)
    if heat:
        add_heat = heat
        gain += heat

    recorded = await _add_gm_pending(
        member.id, today_str, exp=gain, earned=earned, msgs=add_msgs, inter=add_inter, heat=add_heat,
    )
    if recorded is None:
        # Redis 不可用时退回原来的逐条写库，保证经验不丢
        return await _award_group_exp_db(db, member, content)

    gain, total_today = recorded
    level_before = group_level_of(effective_exp)
    level_after = group_level_of(effective_exp + gain)
    return {
        "gain": gain,
        "group_exp": effective_exp + gain,
        "group_level": level_after,
        "level_up": level_after > level_before,
        "daily_left": max(0, GROUP_DAILY_EXP_CAP - total_today),
        "capped": gain == 0 and total_today >= GROUP_DAILY_EXP_CAP,
    }


async def award_group_exp_flat(db: AsyncSession, member: Optional[GroupMember], amount: int) -> dict:
    """固定群经验（接龙/飞花令/求签）：同样走 Redis 缓冲，受每日上限约束。"""
    if not member or amount <= 0:
        return {"gain": 0, "group_exp": 0, "group_level": 1, "level_up": False, "daily_left": 0}
    today = _group_today()
    today_str = str(today)
    pending = await _read_gm_pending(member.id)
    same_day = pending.get("date") == today_str
    db_earned = (getattr(member, "today_exp_gained", 0) or 0) if getattr(member, "today_exp_date", None) == today else 0
    base_exp = int(getattr(member, "group_exp", 0) or 0)
    p_earned = pending.get("earned", 0) if same_day else 0
    p_exp = pending.get("exp", 0) if same_day else 0
    effective_exp = base_exp + p_exp
    earned = db_earned + p_earned
    recorded = await _add_gm_pending(member.id, today_str, exp=amount, earned=earned)
    if recorded is None:
        return await _award_group_exp_flat_db(db, member, amount)
    gain, total_today = recorded
    level_before = group_level_of(effective_exp)
    level_after = group_level_of(effective_exp + gain)
    return {
        "gain": gain,
        "group_exp": effective_exp + gain,
        "group_level": level_after,
        "level_up": level_after > level_before,
        "daily_left": max(0, GROUP_DAILY_EXP_CAP - total_today),
        "capped": gain == 0 and total_today >= GROUP_DAILY_EXP_CAP,
    }


async def flush_group_stats(limit: int = 300) -> int:
    """把 Redis 里累计的群经验/计数批量写回 group_members（每 30 秒一次）。"""
    redis = get_redis()
    if not redis:
        return 0
    keys = []
    try:
        async for key in redis.scan_iter(match=f"{_GM_STATS_PREFIX}*", count=limit):
            keys.append(key)
            if len(keys) >= limit:
                break
    except Exception:
        return 0
    if not keys:
        return 0

    applied = 0
    async with AsyncSessionLocal() as db:
        for key in keys:
            try:
                raw = await redis.eval(_GM_DRAIN_LUA, 1, key)
            except Exception:
                continue
            if not raw:
                continue
            data = dict(zip(raw[::2], raw[1::2]))
            try:
                member_id = UUID(key.rsplit(":", 1)[-1])
            except (ValueError, TypeError):
                continue
            member = await db.get(GroupMember, member_id)
            if not member:
                continue
            today = _group_today()
            date = data.get("date", "")
            today_str = str(today)
            exp = int(data.get("exp", 0) or 0)
            inter = int(data.get("inter", 0) or 0)
            heat = int(data.get("heat", 0) or 0)
            if date == today_str:
                msgs = int(data.get("msgs", 0) or 0)
                earned = int(data.get("earned", 0) or 0)
                if getattr(member, "today_exp_date", None) == today:
                    member.today_msg_count = (member.today_msg_count or 0) + msgs
                    member.today_exp_gained = (member.today_exp_gained or 0) + earned
                else:
                    member.today_exp_date = today
                    member.today_msg_count = msgs
                    member.today_exp_gained = earned
            else:
                member.today_exp_date = today
                member.today_msg_count = 0
                member.today_exp_gained = 0
            member.group_exp = (member.group_exp or 0) + exp
            member.interaction_count = (member.interaction_count or 0) + inter
            member.heat_score = (member.heat_score or 0) + heat
            member.group_level = group_level_of(member.group_exp)
            applied += 1
        await db.commit()
    return applied


async def maybe_group_checkin(db: AsyncSession, room: GroupRoom,
                              member: Optional[GroupMember], content: str) -> tuple:
    """命中群签到语时记账，返回 (msg_type, 本次经验, 第几次, 未计入原因)。

    规则：
    - 每天最多 3 次，且必须落在群配置的打卡时间段内（未配置则不限时段）
    - 每个时间段每天只能打一次
    - 每次固定 10 经验，但每天打卡经验上限 10 分（后续打卡只记次数、不加分）
    """
    text = (getattr(room, "checkin_text", "") or "").strip()
    if not text or not member or (content or "").strip() != text:
        return "text", 0, 0, ""

    today = _group_today()
    slots = list(getattr(room, "checkin_slots", None) or [])
    slot_name, in_slot = _match_checkin_slot(slots, _group_now_hm())
    if not in_slot:
        return "text", 0, 0, "不在打卡时间段内"

    rows = (await db.execute(
        select(GroupCheckin).where(
            GroupCheckin.room_id == room.id,
            GroupCheckin.user_id == member.user_id,
            GroupCheckin.checkin_date == today,
        )
    )).scalars().all()
    used = len(rows)

    # 同一时间段每天只能打卡一次
    if slot_name and any((r.slot_name or "") == slot_name for r in rows):
        return "text", 0, used, f"「{slot_name}」今天已经打过卡了"

    if used >= 3:
        return "text", 0, used, "今天的打卡次数已经用完了"

    # 每天打卡经验上限 10 分：后续打卡只记次数
    today_exp = sum(int(r.exp or 0) for r in rows)
    requested = max(0, min(CHECKIN_EXP_PER_TIME, CHECKIN_DAILY_EXP_CAP - today_exp))
    reward = await award_group_exp_flat(db, member, requested) if requested else {}
    bonus = int(reward.get("gain", 0))

    db.add(GroupCheckin(
        id=uuid4(), room_id=room.id, user_id=member.user_id,
        checkin_date=today, occurrence=used + 1, slot_name=slot_name, exp=bonus,
    ))
    return "checkin", bonus, used + 1, ""


async def _check_group_mute(room: GroupRoom, user: User, member: Optional[GroupMember]) -> Optional[str]:
    """HTTP / WS 双通道共用的禁言校验；群主/管理员/站长豁免，过期自动解除。"""
    if not member or not getattr(member, "muted_until", None):
        return None
    until = _as_utc(member.muted_until)
    if until and until > datetime.now(timezone.utc):
        if _is_group_manager(room, user, member) or _is_site_admin(user):
            return None
        return f"你已被禁言，至 {until.astimezone(_BEIJING_TZ).strftime('%m-%d %H:%M')} 解除"
    member.muted_until = None
    member.mute_reason = None
    return None


def _is_group_manager(room: GroupRoom, user: User, member: Optional[GroupMember]) -> bool:
    """群主 / 群管理员 / 站内管理员 拥有公告管理权限。"""
    if _is_site_admin(user):
        return True
    if room.creator_id == user.id:
        return True
    return bool(member and member.role in ("owner", "admin"))


async def _mention_all_used_today(db: AsyncSession, user_id) -> int:
    now_local = datetime.now(_BEIJING_TZ)
    day_start = now_local.replace(hour=0, minute=0, second=0, microsecond=0).astimezone(timezone.utc)
    return int(
        (await db.execute(
            select(func.count(GroupMessage.id)).where(
                GroupMessage.sender_id == user_id,
                GroupMessage.is_mention_all.is_(True),
                GroupMessage.created_at >= day_start,
            )
        )).scalar() or 0
    )


async def _check_mention_all(
    db: AsyncSession,
    room: GroupRoom,
    user: User,
    member: Optional[GroupMember],
    content: str,
):
    """校验 @全体成员 权限与当日额度。

    返回 (是否 @全体成员, 错误码, 错误说明)；HTTP 与 WebSocket 两条通道共用。
    """
    if MENTION_ALL_TOKEN not in (content or ""):
        return False, None, None
    if not _is_group_manager(room, user, member):
        return False, 403, "只有群主或管理员可以使用 @全体成员"
    used = await _mention_all_used_today(db, user.id)
    if used >= MENTION_ALL_DAILY_LIMIT:
        return False, 429, f"今天的 @全体成员 已用 {used}/{MENTION_ALL_DAILY_LIMIT} 次，明天再来吧"
    return True, None, None


async def notify_group_mention_all(db: AsyncSession, room: GroupRoom, sender: User, msg_id, sender_name: str):
    """@全体成员：给群内每个成员单独推一帧，未打开该群也能收到提醒。"""
    try:
        rows = (await db.execute(
            select(GroupMember.user_id).where(GroupMember.room_id == room.id)
        )).scalars().all()
    except Exception:
        return
    payload = {
        "type": "mention_all",
        "room_id": str(room.id),
        "room_name": room.name,
        "msg_id": str(msg_id),
        "sender": sender_name,
    }
    for uid in rows:
        if str(uid) == str(sender.id):
            continue
        try:
            await ws_manager.send_personal_message(payload, str(uid))
        except Exception:
            pass


async def _count_group_admins(db, room_id) -> int:
    """统计群内管理员数量（不含群主）。"""
    return int(
        (await db.execute(
            select(func.count(GroupMember.id)).where(
                GroupMember.room_id == room_id,
                GroupMember.role == "admin",
            )
        )).scalar() or 0
    )


async def _sticker_rate_ok(user_id) -> bool:
    """自定义表情包发送频率限制：防止有人用表情刷屏。"""
    try:
        from app.core.database import get_redis

        redis = get_redis()
        if not redis:
            return True
        import time as _time

        # 滑动窗口：固定窗口在临界点前后 2 秒内可以发两倍额度。
        # 用 ZSET 记录每次发送时间，只统计最近 STICKER_RATE_WINDOW 秒。
        now = _time.time()
        key = f"stickerrl:z:{user_id}"
        pipe = redis.pipeline()
        pipe.zremrangebyscore(key, 0, now - STICKER_RATE_WINDOW)
        pipe.zadd(key, {f"{now:.6f}": now})
        pipe.zcard(key)
        pipe.expire(key, STICKER_RATE_WINDOW + 5)
        results = await pipe.execute()
        used = int(results[2] or 0)
        return used <= STICKER_RATE_LIMIT
    except Exception:
        return True


async def next_seq_id() -> int:
    """
    生成进程内单调递增的消息序列号。

    messages.seq_id / group_messages.seq_id 均非主键，数据库不会自动赋值，
    因此统一由应用层生成；取「微秒时间戳」与「上一次值 +1」的较大者，
    既保证单调性（稳定排序/去重），又保证重启后不会回退。
    当前部署为单 worker (见 Dockerfile)，不涉及多进程冲突。
    """
    global _last_seq
    async with _seq_lock:
        seq = max(_last_seq + 1, int(time.time() * 1_000_000))
        _last_seq = seq
        return seq


def _is_site_admin(user: User) -> bool:
    return user.role in ("super_admin", "admin")


def _not_deleted_for(conv_model, user_id: UUID):
    """会话过滤条件：只返回「未被当前用户软删除」的会话"""
    return or_(
        and_(conv_model.user_small_id == user_id, conv_model.user_small_deleted_at.is_(None)),
        and_(conv_model.user_big_id == user_id, conv_model.user_big_deleted_at.is_(None)),
    )


def _deleted_flag_for(conv: Conversation, user_id: UUID):
    """返回当前用户在该会话上的软删除字段名"""
    return "user_small_deleted_at" if conv.user_small_id == user_id else "user_big_deleted_at"


def _cleared_flag_for(conv: Conversation, user_id: UUID):
    """返回当前用户在该会话上的"已清空历史"字段名"""
    return "user_small_cleared_at" if conv.user_small_id == user_id else "user_big_cleared_at"


def _message_visible_for(conv_model, user_id: UUID):
    """消息可见性条件：只返回当前用户"清空聊天记录"之后产生的消息。

    从未清空过时条件恒真；需要与 Conversation 表 join 后使用。
    """
    return or_(
        and_(
            conv_model.user_small_id == user_id,
            or_(
                conv_model.user_small_cleared_at.is_(None),
                Message.created_at > conv_model.user_small_cleared_at
            )
        ),
        and_(
            conv_model.user_big_id == user_id,
            or_(
                conv_model.user_big_cleared_at.is_(None),
                Message.created_at > conv_model.user_big_cleared_at
            )
        ),
    )


async def get_group_member(db: AsyncSession, room_id: UUID, user_id: UUID) -> Optional[GroupMember]:
    member = (await db.execute(
        select(GroupMember).where(GroupMember.room_id == room_id, GroupMember.user_id == user_id)
    )).scalar_one_or_none()
    if not member:
        # 兜底校验：如果是群创建者，只读自愈识别群主成员，杜绝群主发言报无权限
        room = (await db.execute(select(GroupRoom).where(GroupRoom.id == room_id))).scalar_one_or_none()
        if room and room.creator_id == user_id:
            # 历史群缺成员行：就地自愈落库，避免后续给游离对象赋 last_read_at（永不生效）
            healed = GroupMember(room_id=room_id, user_id=user_id, role="owner")
            db.add(healed)
            try:
                await db.flush()
                return healed
            except Exception:
                await db.rollback()
                return (await db.execute(
                    select(GroupMember).where(
                        GroupMember.room_id == room_id, GroupMember.user_id == user_id
                    )
                )).scalar_one_or_none()
    return member


async def get_group_member_ids(db: AsyncSession, room_id: UUID) -> List[str]:
    rows = (await db.execute(select(GroupMember.user_id).where(GroupMember.room_id == room_id))).scalars().all()
    creator_res = (await db.execute(select(GroupRoom.creator_id).where(GroupRoom.id == room_id))).scalar_one_or_none()
    uids = set(str(uid) for uid in rows)
    if creator_res:
        uids.add(str(creator_res))
    return list(uids)


async def push_group_event(db: AsyncSession, room_id: UUID, is_public: bool, payload: dict, extra_target_id: Optional[str] = None):
    """群聊事件定向推送：群成员 ∪（公开群）正在浏览该频道的订阅者 ∪ 额外接收方。

    私密群必须以「当前成员」为准：订阅集合是内存历史态，成员被踢/退群/群解散后
    若仍按订阅推送，已无权的人会继续收到消息正文。公开群内容本就公开，仍保留订阅者。
    """
    targets = set(await get_group_member_ids(db, room_id))
    if is_public:
        targets |= ws_manager.room_subscribers(str(room_id))
    if extra_target_id:
        targets.add(str(extra_target_id))
    await ws_manager.send_to_users(payload, targets)


async def log_group_penetration(
    db: AsyncSession,
    room: GroupRoom,
    operator: User,
    action: str,
    target_user_id: Optional[UUID] = None,
    detail: str = "",
    client_ip: str = ""
) -> bool:
    """记录站长对「自己并未加入的私密群」的穿透操作。

    普通群内管理动作不落这条日志（避免噪音），只有管理员绕过成员身份直接读写
    他人私密群数据时才留痕，用于事后追溯。返回是否真的写入了审计记录。
    """
    if room.is_public or not _is_site_admin(operator):
        return False
    if await get_group_member(db, room.id, operator.id):
        return False

    db.add(GroupAuditLog(
        room_id=room.id,
        room_name=room.name or "",
        operator_id=operator.id,
        action=action,
        target_user_id=target_user_id,
        detail=(detail or "")[:255],
        client_ip=(client_ip or "")[:64]
    ))
    return True


async def notify_group_members_changed(db: AsyncSession, room_id: UUID, is_public: bool, reason: str):
    """群成员数量/构成发生变化时通知客户端刷新（用于成员数、成员名单同步）"""
    await push_group_event(db, room_id, is_public, {
        "type": "group_members_changed",
        "room_id": str(room_id),
        "reason": reason
    })


@router.get("/unread-count")
async def get_total_unread_count(
    muted: str = Query("", max_length=2000),
    refresh: int = Query(0),
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db)
):
    """获取当前用户私聊 + 群聊总未读消息数 (用于导航栏红点提示)。

    `muted` 是前端本地保存的免打扰会话/群 id（逗号分隔）；
    这些会话的未读不计入红点，避免「静音了照样亮红点」。
    """
    muted_ids = []
    for raw in (muted or "").split(","):
        raw = raw.strip()
        if not raw:
            continue
        try:
            muted_ids.append(UUID(raw))
        except (ValueError, TypeError):
            continue

    # 未读数被导航栏、聊天页、通知抽屉多处轮询；5 秒缓存足够，
    # 能挡掉同一用户短时间内重复的 count 查询。
    cache_key = f"cache:chat:unread:{user.id}"
    if not muted_ids and not refresh:
        cached = await get_cached_json(cache_key)
        if cached is not None:
            return {"unread_count": int(cached)}

    query = (
        select(func.count(Message.id))
        .join(Conversation, Message.conversation_id == Conversation.id)
        .where(
            _not_deleted_for(Conversation, user.id),
            _message_visible_for(Conversation, user.id),
            Message.sender_id != user.id,
            Message.is_read == False,
            ~Message.conversation_id.in_(muted_ids) if muted_ids else true(),
        )
    )
    private_cnt = (await db.execute(query)).scalar() or 0

    # 群聊未读：按成员房间逐个子查询，避免把全表 group_messages 扫一遍。
    # 之前的 JOIN + count 会走 Seq Scan（实测 5.8 万行约 100ms），
    # 改成相关子查询后可命中 (room_id, created_at) 索引（约 4ms）。
    muted_clause = "AND m.room_id <> ALL(CAST(:muted AS uuid[]))" if muted_ids else ""
    group_cnt = await db.scalar(text(f"""
        SELECT COALESCE(SUM(c), 0) FROM (
            SELECT (
                SELECT count(*)
                FROM group_messages gm
                WHERE gm.room_id = m.room_id
                  AND gm.sender_id <> m.user_id
                  AND gm.msg_type NOT IN ('chain', 'poll', 'fortune', 'feihua')
                  AND gm.created_at > COALESCE(m.last_read_at, m.joined_at)
            ) AS c
            FROM group_members m
            WHERE m.user_id = :uid
            {muted_clause}
        ) s
    """), {"uid": user.id, "muted": muted_ids}) or 0

    total_unread = private_cnt + group_cnt
    if not muted_ids:
        await set_cached_json(cache_key, total_unread, ttl=5)
    return {"unread_count": total_unread}

@router.get("/conversations", response_model=List[ConversationResponse])
async def list_conversations(user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    query = select(Conversation).where(
        _not_deleted_for(Conversation, user.id)
    ).order_by(Conversation.last_message_at.desc())
    res = await db.execute(query)
    conversations = res.scalars().all()

    # 获取当前用户的拉黑与被拉黑关系
    my_blocks_q = select(UserBlock.blocked_id).where(UserBlock.blocker_id == user.id)
    my_blocked_ids = set((await db.execute(my_blocks_q)).scalars().all())

    blocked_me_q = select(UserBlock.blocker_id).where(UserBlock.blocked_id == user.id)
    blocked_me_ids = set((await db.execute(blocked_me_q)).scalars().all())

    # 统计每个会话的未读消息数
    conv_ids = [c.id for c in conversations]
    unread_counts_map = {}
    if conv_ids:
        unread_q = (
            select(Message.conversation_id, func.count(Message.id))
            .where(
                Message.conversation_id.in_(conv_ids),
                Message.sender_id != user.id,
                Message.is_read == False
            )
            .group_by(Message.conversation_id)
        )
        unread_res = await db.execute(unread_q)
        for cid, cnt in unread_res.all():
            unread_counts_map[cid] = cnt

    # 批量查询对端用户资料，避免逐个会话查询造成 N+1
    peer_ids = list({
        conv.user_big_id if conv.user_small_id == user.id else conv.user_small_id
        for conv in conversations
    })
    peers_map = {}
    if peer_ids:
        peer_rows = (await db.execute(select(User).where(User.id.in_(peer_ids)))).scalars().all()
        peers_map = {p.id: p for p in peer_rows}

    result = []
    for conv in conversations:
        peer_id = conv.user_big_id if conv.user_small_id == user.id else conv.user_small_id
        peer = peers_map.get(peer_id)

        # 本人清空过聊天记录且清空后再无新消息时，列表不应再展示旧消息预览
        my_cleared = _as_utc(getattr(conv, _cleared_flag_for(conv, user.id)))
        last_at = _as_utc(conv.last_message_at)
        preview_hidden = bool(my_cleared and last_at and last_at <= my_cleared)

        result.append(ConversationResponse(
            id=conv.id,
            peer_user_id=peer_id,
            peer_username=peer.username if peer else "未知用户",
            peer_nickname=peer.nickname if peer else None,
            peer_avatar=peer.avatar_url if peer else None,
            last_message_preview="" if preview_hidden else (conv.last_message_preview or ""),
            last_message_at=conv.last_message_at,
            unread_count=unread_counts_map.get(conv.id, 0),
            is_blocked=peer_id in my_blocked_ids,
            is_blocked_by_peer=peer_id in blocked_me_ids
        ))
    return result

@router.post("/conversations")
async def get_or_create_conversation(
    target_user_id: UUID,
    user: User = Depends(get_current_active_user), # 见习会员不可主动发起
    db: AsyncSession = Depends(get_db)
):
    if target_user_id == user.id:
        raise HTTPException(status_code=400, detail="不可与自己建立私聊")

    # 1. 检查黑名单关系拦截
    block_check = await db.execute(
        select(UserBlock).where(
            or_(
                and_(UserBlock.blocker_id == user.id, UserBlock.blocked_id == target_user_id),
                and_(UserBlock.blocker_id == target_user_id, UserBlock.blocked_id == user.id)
            )
        )
    )
    if block_check.scalar_one_or_none():
        raise HTTPException(status_code=403, detail="由于黑名单限制或隐私防护，无法与该用户发起私聊")

    # 2. 检查目标用户是否存在及其免打扰模式
    t_query = select(User).where(User.id == target_user_id)
    target_user = (await db.execute(t_query)).scalar_one_or_none()
    if not target_user:
        raise HTTPException(status_code=404, detail="目标用户不存在")

    # 封禁/注销用户不可作为私信接收方（对方无法回应但通知照发的单面骚扰面）
    if target_user.status in ("banned", "deactivated", "deleting"):
        raise HTTPException(status_code=403, detail="该账号状态异常，无法发起私聊")

    if target_user.dnd_enabled and user.role not in ["super_admin", "admin"]:
        f_check = await db.execute(
            select(Follow).where(Follow.follower_id == target_user_id, Follow.following_id == user.id)
        )
        if not f_check.scalar_one_or_none():
            raise HTTPException(status_code=403, detail="对方已开启免打扰模式，仅接收已关注极客的私信")

    u_small = min(user.id, target_user_id)
    u_big = max(user.id, target_user_id)

    query = select(Conversation).where(Conversation.user_small_id == u_small, Conversation.user_big_id == u_big)
    conv = (await db.execute(query)).scalar_one_or_none()

    if not conv:
        conv = Conversation(user_small_id=u_small, user_big_id=u_big)
        db.add(conv)
        try:
            await db.commit()
        except IntegrityError:
            # 并发同时创建同一对会话时，唯一约束会拒绝后到的插入，此处回滚并复用已有会话
            await db.rollback()
            conv = (await db.execute(query)).scalar_one_or_none()
            if not conv:
                raise HTTPException(status_code=500, detail="会话创建失败，请重试")
    else:
        # 主动发起会话即恢复双方视图（任一方此前删除过该会话都能重新看到）
        if conv.user_small_deleted_at or conv.user_big_deleted_at:
            conv.user_small_deleted_at = None
            conv.user_big_deleted_at = None
            await db.commit()

    return {"conversation_id": conv.id}

@router.get("/{conv_id}/messages", response_model=List[MessageResponse])
async def get_messages(
    conv_id: UUID,
    page: int = Query(1, ge=1),
    size: int = Query(30, ge=1, le=100),
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
    mark_read: bool = True,
    before_message_id: Optional[UUID] = None,
):
    conv_q = select(Conversation).where(Conversation.id == conv_id)
    conv = (await db.execute(conv_q)).scalar_one_or_none()
    if not conv or (conv.user_small_id != user.id and conv.user_big_id != user.id):
        raise HTTPException(status_code=403, detail="无权查看该会话")

    # 已被本人删除的会话不再返回历史（对方的历史不受影响）
    if getattr(conv, _deleted_flag_for(conv, user.id)):
        return []

    offset = (page - 1) * size
    # created_at + seq_id 双重排序，避免同一时刻批量写入时的分页抖动/重复
    m_query = select(Message).where(Message.conversation_id == conv_id)
    # 本人执行过"清空聊天记录"时，只返回清空时间点之后的消息（对方记录不受影响）
    my_cleared_at = getattr(conv, _cleared_flag_for(conv, user.id))
    if my_cleared_at:
        m_query = m_query.where(Message.created_at > my_cleared_at)
    if before_message_id is not None:
        anchor = await db.scalar(select(Message).where(
            Message.id == before_message_id, Message.conversation_id == conv_id,
        ))
        if not anchor or (my_cleared_at and anchor.created_at <= my_cleared_at):
            return []
        earlier = and_(Message.seq_id.is_(None), Message.id < anchor.id)
        if anchor.seq_id is not None:
            earlier = or_(
                Message.seq_id.is_(None), Message.seq_id < anchor.seq_id,
                and_(Message.seq_id == anchor.seq_id, Message.id < anchor.id),
            )
        m_query = m_query.where(or_(
            Message.created_at < anchor.created_at,
            and_(Message.created_at == anchor.created_at, earlier),
        ))
        offset = 0
    m_query = m_query.order_by(
        Message.created_at.desc(), Message.seq_id.desc().nulls_last(), Message.id.desc()
    ).offset(offset).limit(size)
    res = await db.execute(m_query)
    messages = res.scalars().all()
    # 按时间正序返回给前端渲染
    messages.reverse()

    if mark_read and before_message_id is None:
        # 兼容仍由首次读取消息触发已读的旧客户端。
        mark_stmt = (
            update(Message)
            .where(Message.conversation_id == conv_id, Message.sender_id != user.id, Message.is_read == False)
            .values(is_read=True)
        )
        await db.execute(mark_stmt)

        # 同步将对应的私信通知标记为已读
        notif_stmt = (
            update(Notification)
            .where(
                Notification.receiver_id == user.id,
                Notification.target_id == conv_id,
                Notification.action_type == "chat_message",
                Notification.is_read == False
            )
            .values(is_read=True)
        )
        await db.execute(notif_stmt)
        await db.commit()

    return [
        MessageResponse(
            id=m.id,
            client_msg_id=m.client_msg_id if m.sender_id == user.id else None,
            conversation_id=m.conversation_id,
            sender_id=m.sender_id,
            msg_type=m.msg_type,
            content="[该消息已撤回]" if m.is_recalled else m.content,
            seq_id=m.seq_id,
            is_read=m.is_read,
            is_recalled=m.is_recalled,
            created_at=m.created_at,
            reply_to_id=m.reply_to_id,
            reply_sender=m.reply_sender,
            # 历史快照里可能存着图片存储路径：读取时统一清洗
            reply_snippet=_reply_snippet_of(m.reply_snippet or ''),
        ) for m in messages
    ]

@router.post("/conversations/{conv_id}/read")
async def mark_conversation_read(
    conv_id: UUID,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db)
):
    """即时将指定私聊会话中对方发送的未读消息标记为已读"""
    # 必须校验会话归属，否则任何人可凭会话 ID 擦除他人的未读状态
    conv = (await db.execute(select(Conversation).where(Conversation.id == conv_id))).scalar_one_or_none()
    if not conv or (conv.user_small_id != user.id and conv.user_big_id != user.id):
        raise HTTPException(status_code=403, detail="无权操作该会话")

    await db.execute(
        update(Message)
        .where(Message.conversation_id == conv_id, Message.sender_id != user.id, Message.is_read == False)
        .values(is_read=True)
    )
    await db.execute(
        update(Notification)
        .where(
            Notification.receiver_id == user.id,
            Notification.target_id == conv_id,
            Notification.action_type == "chat_message",
            Notification.is_read == False
        )
        .values(is_read=True)
    )
    await db.commit()

    # 已读回执已下线：不再向对方广播「我读了」。
    # is_read 仅保留为未读计数的内部水位，接口本身仍负责清红点，不能删除。
    return {"success": True}

@router.post("/messages/{msg_id}/recall")
async def recall_message(
    msg_id: UUID,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db)
):
    """限时 2 分钟内消息撤回"""
    query = select(Message).options(selectinload(Message.conversation)).where(Message.id == msg_id)
    msg = (await db.execute(query)).scalar_one_or_none()
    if not msg:
        raise HTTPException(status_code=404, detail="消息不存在")

    if msg.sender_id != user.id and not _is_site_admin(user):
        raise HTTPException(status_code=403, detail="只能撤回自己发送的消息")

    now = datetime.now(timezone.utc)
    created_at = _as_utc(msg.created_at)
    if created_at and now - created_at > timedelta(minutes=2):
        raise HTTPException(status_code=400, detail="发送已超过 2 分钟，无法撤回")

    msg.is_recalled = True
    conv = msg.conversation
    # 同步更新会话最后一条预览为撤回提示，确保左侧会话列表依然可见且清楚展示状态
    if conv:
        conv.last_message_preview = "[该消息已撤回]"
    await db.commit()

    # WebSocket 实时广播撤回
    if conv:
        await ws_manager.broadcast_recall(str(conv.user_small_id), str(conv.user_big_id), str(conv.id), str(msg.id))
    return {"message": "撤回成功"}

@router.get("/messages/{msg_id}/original")
async def get_recalled_message_original(
    msg_id: UUID,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db)
):
    """撤回消息「重新编辑」：取回自己撤回的消息原文。

    撤回只打 is_recalled 标记，正文仍在库里；为了让 QQ 那种「重新编辑」
    在刷新/换设备后依然可用，这里给发送者一次性取回原文，其他人一律拒绝。
    """
    msg = (await db.execute(select(Message).where(Message.id == msg_id))).scalar_one_or_none()
    if not msg:
        raise HTTPException(status_code=404, detail="消息不存在")
    if msg.sender_id != user.id:
        raise HTTPException(status_code=403, detail="只能重新编辑自己发送的消息")
    if not msg.is_recalled:
        raise HTTPException(status_code=400, detail="该消息未撤回")
    return {"content": msg.content or ""}

def _outgoing_message_id(scope: str, target_id: UUID, user_id: UUID, token: str | None) -> UUID:
    if not token:
        return uuid.uuid4()
    return uuid.uuid5(uuid.NAMESPACE_URL, f"deepcommunity:{scope}:{target_id}:{user_id}:{token}")


async def _lock_outgoing_message(db: AsyncSession, message_id: UUID) -> None:
    from sqlalchemy import text

    await db.execute(text("SELECT pg_advisory_xact_lock(hashtextextended(:key, 0))"), {"key": str(message_id)})


@router.post("/{conv_id}/messages", response_model=MessageResponse)
async def send_message_http(
    conv_id: UUID,
    req: MessageCreateRequest,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db)
):
    """提交私信，按客户端发送编号去重。"""
    conv_q = select(Conversation).where(Conversation.id == conv_id)
    conv = (await db.execute(conv_q)).scalar_one_or_none()
    if not conv or (conv.user_small_id != user.id and conv.user_big_id != user.id):
        raise HTTPException(status_code=403, detail="无权在该会话发送消息")

    message_id = _outgoing_message_id("direct", conv_id, user.id, req.client_msg_id)
    if req.client_msg_id:
        await _lock_outgoing_message(db, message_id)
        existing = await db.get(Message, message_id)
        if existing:
            return MessageResponse.model_validate(existing, from_attributes=True)

    content = req.content.strip()
    if not content:
        raise HTTPException(status_code=400, detail="消息内容不能为空")

    if len(content) > MAX_MESSAGE_LEN:
        raise HTTPException(400, f"单条消息不能超过 {MAX_MESSAGE_LEN} 个字符")

    receiver_id = conv.user_big_id if conv.user_small_id == user.id else conv.user_small_id

    # 1. 检查黑名单双向拦截
    block_check = await db.execute(
        select(UserBlock).where(
            or_(
                and_(UserBlock.blocker_id == user.id, UserBlock.blocked_id == receiver_id),
                and_(UserBlock.blocker_id == receiver_id, UserBlock.blocked_id == user.id)
            )
        )
    )
    if block_check.scalar_one_or_none():
        raise HTTPException(status_code=403, detail="消息发送被拦截：由于黑名单或隐私保护设置，对方拒收您的私信")

    # 2. 检查免打扰
    rec_user = (await db.execute(select(User).where(User.id == receiver_id))).scalar_one_or_none()
    if rec_user and rec_user.dnd_enabled and user.role not in ["super_admin", "admin"]:
        f_check = await db.execute(
            select(Follow).where(Follow.follower_id == receiver_id, Follow.following_id == user.id)
        )
        if not f_check.scalar_one_or_none():
            raise HTTPException(status_code=403, detail="对方已开启免打扰模式，仅接收其已关注极客的私信")

    # 3. 敏感词过滤
    is_blocked, _, clean_content = sensitive_filter.scan(content)
    if is_blocked:
        raise HTTPException(status_code=400, detail="消息包含违规敏感词汇，发送被拦截")

    # 表情包刷屏保护：每分钟最多 5 个
    if is_sticker_content(clean_content) and not await _sticker_rate_ok(user.id):
        raise HTTPException(status_code=429, detail="表情发得太快啦，稍等几秒再发")

    if is_image_message(clean_content) and not is_sticker_content(clean_content):
        from app.services.image_quota import ImageQuotaExceeded, consume_image_quota

        try:
            await consume_image_quota(user, "direct")
        except ImageQuotaExceeded as exc:
            raise HTTPException(status_code=429, detail=str(exc))

    reply_to_id, reply_sender, reply_snippet = await _direct_reply_snapshot(
        db, conv_id, getattr(req, "reply_to_message_id", None)
    )

    new_msg = Message(
        client_msg_id=req.client_msg_id,
        id=message_id,
        conversation_id=conv_id,
        sender_id=user.id,
        content=clean_content,
        seq_id=await next_seq_id(),
        reply_to_id=reply_to_id,
        reply_sender=reply_sender,
        reply_snippet=reply_snippet,
    )
    db.add(new_msg)
    conv.last_message_preview = _preview_text(clean_content)
    conv.last_message_at = datetime.now(timezone.utc)
    # 新消息到达后恢复双方视图：任一方此前"删除会话"都应重新浮出
    conv.user_small_deleted_at = None
    conv.user_big_deleted_at = None

    # 写入系统消息通知中心
    notif = Notification(
        receiver_id=receiver_id,
        sender_id=user.id,
        action_type="chat_message",
        target_id=conv_id,
        brief=f"发来私信: {clean_content[:50]}"
    )
    db.add(notif)
    await db.commit()
    await db.refresh(new_msg)

    # 广播给接收方 (若在线)
    try:
        await ws_manager.send_personal_message({
            "type": "new_msg",
            "conversation_id": str(conv_id),
            "msg_id": str(new_msg.id),
            "sender_id": str(user.id),
            "content": clean_content,
            "seq_id": new_msg.seq_id,
            "created_at": format_utc_iso(new_msg.created_at),
            # 与 WS 通道保持一致：否则 WS 断开改用 HTTP 时，接收方引用块是空的
            "reply_to_id": str(reply_to_id) if reply_to_id else None,
            "reply_sender": reply_sender or "",
            "reply_snippet": reply_snippet or "",
        }, str(receiver_id))
    except Exception:
        pass

    return MessageResponse(
        client_msg_id=new_msg.client_msg_id,
        id=new_msg.id,
        conversation_id=new_msg.conversation_id,
        sender_id=new_msg.sender_id,
        msg_type=new_msg.msg_type,
        content=new_msg.content,
        seq_id=new_msg.seq_id,
        is_read=new_msg.is_read,
        is_recalled=new_msg.is_recalled,
        created_at=new_msg.created_at,
        reply_to_id=new_msg.reply_to_id,
        reply_sender=new_msg.reply_sender,
        reply_snippet=new_msg.reply_snippet,
    )

@router.delete("/conversations/{conv_id}")
async def delete_conversation(
    conv_id: UUID,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db)
):
    """删除私聊会话（单方软删除：仅对操作者隐藏，绝不删除对方的聊天记录）"""
    conv_q = select(Conversation).where(Conversation.id == conv_id)
    conv = (await db.execute(conv_q)).scalar_one_or_none()
    if not conv or (conv.user_small_id != user.id and conv.user_big_id != user.id):
        raise HTTPException(status_code=403, detail="无权操作该会话")

    # 只置位当前用户一侧的删除标记；对端会话与全部消息记录保持原样
    setattr(conv, _deleted_flag_for(conv, user.id), datetime.now(timezone.utc))
    await db.commit()
    return {"message": "会话已删除"}

@router.delete("/conversations/{conv_id}/messages")
async def clear_conversation_messages(
    conv_id: UUID,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db)
):
    """清空与某用户的聊天记录（单方清空：只对本人隐藏，不删除对方的聊天记录）"""
    conv_q = select(Conversation).where(Conversation.id == conv_id)
    conv = (await db.execute(conv_q)).scalar_one_or_none()
    if not conv or (conv.user_small_id != user.id and conv.user_big_id != user.id):
        raise HTTPException(status_code=403, detail="无权操作该会话")

    # 记录"本人可见的历史截止点"，而非物理删除消息；对方视图与数据完全不受影响
    setattr(conv, _cleared_flag_for(conv, user.id), datetime.now(timezone.utc))
    await db.commit()
    return {"message": "聊天记录已清空"}

# ==================== 多人群聊频道功能 ====================
@router.get("/groups/quota")
async def get_group_creation_quota(
    user: User = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db)
):
    """获取当前用户的群聊创建配额与权限信息"""
    is_mod = user.role in ["super_admin", "admin", "moderator"]
    pub_cnt = (await db.execute(
        select(func.count(GroupRoom.id)).where(GroupRoom.creator_id == user.id, GroupRoom.is_public == True)
    )).scalar() or 0
    priv_cnt = (await db.execute(
        select(func.count(GroupRoom.id)).where(GroupRoom.creator_id == user.id, GroupRoom.is_public == False)
    )).scalar() or 0
    return {
        "can_create_public": is_mod,
        "public_created_count": pub_cnt,
        "public_max_limit": 2 if user.role == "moderator" else (99 if is_mod else 0),
        "private_created_count": priv_cnt,
        "private_max_limit": 5,
        "user_role": user.role
    }

@router.get("/groups", response_model=List[GroupRoomResponse])
async def list_group_rooms(
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db)
):
    """获取群聊频道列表（包含全网公共频道，以及当前用户加入的私密好友群）"""
    if user.role in ["super_admin", "admin"]:
        query = select(GroupRoom).options(selectinload(GroupRoom.creator)).order_by(GroupRoom.created_at.desc())
    else:
        # 仅查询：1. 公开群聊；2. 当前用户已加入的私密群聊；3. 当前用户创建的私密群聊
        my_rooms_subq = select(GroupMember.room_id).where(GroupMember.user_id == user.id)
        query = (
            select(GroupRoom)
            .options(selectinload(GroupRoom.creator))
            .where(or_(
                GroupRoom.is_public == True,
                GroupRoom.creator_id == user.id,
                GroupRoom.id.in_(my_rooms_subq)
            ))
            .order_by(GroupRoom.is_public.desc(), GroupRoom.created_at.desc())
        )

    res = await db.execute(query)
    rooms = res.scalars().all()
    if not rooms:
        return []

    room_ids = [r.id for r in rooms]

    # ---- 批量聚合，彻底消除逐群 4 次查询的 N+1 问题 ----
    # 1. 成员数
    member_counts = dict((await db.execute(
        select(GroupMember.room_id, func.count(GroupMember.id))
        .where(GroupMember.room_id.in_(room_ids))
        .group_by(GroupMember.room_id)
    )).all())

    # 2. 当前用户的成员关系
    my_members = {
        m.room_id: m for m in (await db.execute(
            select(GroupMember).where(
                GroupMember.room_id.in_(room_ids),
                GroupMember.user_id == user.id
            )
        )).scalars().all()
    }

    # 3. 当前用户待审核的入群申请
    pending_rooms = set((await db.execute(
        select(GroupJoinRequest.room_id).where(
            GroupJoinRequest.room_id.in_(room_ids),
            GroupJoinRequest.user_id == user.id,
            GroupJoinRequest.status == "pending"
        )
    )).scalars().all())

    # 4. 每个群最新一条消息 (窗口函数，带容错保护)
    last_msgs = {}
    try:
        last_msg_sq = (
            select(
                GroupMessage.room_id.label("room_id"),
                GroupMessage.content.label("content"),
                GroupMessage.msg_type.label("msg_type"),
                GroupMessage.created_at.label("created_at"),
                GroupMessage.is_recalled.label("is_recalled"),
                func.row_number().over(
                    partition_by=GroupMessage.room_id,
                    order_by=(GroupMessage.created_at.desc(), GroupMessage.seq_id.desc().nulls_last())
                ).label("rn")
            )
            .where(
                GroupMessage.room_id.in_(room_ids),
                # 群活动卡片不参与「最新一条消息」判定，避免列表预览被 JSON 卡片刷掉
                GroupMessage.msg_type.notin_(ACTIVITY_MSG_TYPES),
            )
            .subquery()
        )
        last_msgs = {
            row.room_id: row
            for row in (await db.execute(select(last_msg_sq).where(last_msg_sq.c.rn == 1))).all()
        }
    except Exception as e:
        print(f"[Chat WARN] 查询群最新消息聚合降级: {e}")

    # 5. 未读数：只统计加入之后(或上次已读之后)产生的、非本人发送的消息 (带容错保护)
    unread_map = {}
    try:
        unread_map = dict((await db.execute(
            select(GroupMessage.room_id, func.count(GroupMessage.id))
            .join(GroupMember, and_(
                GroupMember.room_id == GroupMessage.room_id,
                GroupMember.user_id == user.id
            ))
            .where(
                GroupMessage.room_id.in_(room_ids),
                GroupMessage.sender_id != user.id,
                # 群活动卡片不计未读：接龙每人每答一次都算一条，会把红点刷爆
                GroupMessage.msg_type.notin_(ACTIVITY_MSG_TYPES),
                GroupMessage.created_at > func.coalesce(GroupMember.last_read_at, GroupMember.joined_at)
            )
            .group_by(GroupMessage.room_id)
        )).all())
    except Exception as e:
        print(f"[Chat WARN] 查询群聊未读数聚合降级: {e}")

    result = []
    for r in rooms:
        my_m = my_members.get(r.id)
        # 历史群聊缺少成员记录时，以创建者身份兜底展示，避免误判为「未加入」；
        # 这里只做只读兜底，不在 GET 请求中写库（避免并发唯一键冲突）。
        is_creator = bool(r.creator_id and r.creator_id == user.id)
        is_member = my_m is not None or is_creator
        my_role = my_m.role if my_m else ("owner" if is_creator else None)
        mem_cnt = member_counts.get(r.id, 0)
        if mem_cnt == 0 and is_creator:
            mem_cnt = 1

        last_m = last_msgs.get(r.id)
        is_rec = getattr(last_m, "is_recalled", False) if last_m else False
        last_c = getattr(last_m, "content", "") if last_m else ""
        last_at = getattr(last_m, "created_at", None) if last_m else None

        result.append(GroupRoomResponse(
            id=r.id,
            name=r.name,
            description=r.description or "",
            avatar_url=r.avatar_url or f"https://api.dicebear.com/7.x/identicon/svg?seed={r.name}",
            creator_id=r.creator_id,
            creator_username=r.creator.username if r.creator else "官方",
            is_public=r.is_public,
            announcement=r.announcement or "",
            announcement_updated_at=r.announcement_updated_at,
            member_count=mem_cnt,
            is_member=is_member,
            my_role=my_role,
            has_pending_apply=(r.id in pending_rooms) and not is_member,
            unread_count=unread_map.get(r.id, 0) if is_member else 0,
            last_message_preview=("[该消息已撤回]" if is_rec else _preview_text(last_c)),
            last_message_at=last_at if last_at else r.created_at,
            created_at=r.created_at
        ))

    # 按最后活跃时间倒序：有新消息的群自动上浮（与私聊会话列表保持一致）
    def _activity_ts(item: GroupRoomResponse) -> float:
        try:
            dt = _as_utc(item.last_message_at) or _as_utc(item.created_at)
            return dt.timestamp() if dt else 0.0
        except Exception:
            return 0.0

    result.sort(key=_activity_ts, reverse=True)
    return result

@router.post("/groups", response_model=GroupRoomResponse)
async def create_group_room(
    req: GroupRoomCreateRequest,
    user: User = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db)
):
    """
    创建新群聊频道：
    1. 公共频道 (is_public=True): 仅限板块版主 (moderator) 及以上创建，且每位版主最多创建 2 个；
    2. 私密群聊 (is_public=False): 所有正式会员均可创建好友私密群，每人最多可创建 5 个。
    """
    name = req.name.strip()
    if not name:
        raise HTTPException(status_code=400, detail="群聊名称不能为空")

    # 串行化同一用户的建群配额校验：并发请求不再同时通过 COUNT 检查而超额建群
    # (PostgreSQL 下为行级锁，SQLite 会忽略该子句，由单写者模型天然串行)
    await db.execute(select(User.id).where(User.id == user.id).with_for_update())

    is_public = bool(req.is_public)

    # 权限与配额严格限制
    if is_public:
        if user.role not in ["super_admin", "admin", "moderator"]:
            raise HTTPException(
                status_code=403,
                detail="公共群聊为社区开放公共资源，仅限板块版主 (Moderator) 及以上创建。您可以创建私密好友群聊。"
            )
        if user.role == "moderator":
            cnt_res = await db.execute(
                select(func.count(GroupRoom.id)).where(
                    GroupRoom.creator_id == user.id,
                    GroupRoom.is_public == True
                )
            )
            created_cnt = cnt_res.scalar() or 0
            if created_cnt >= 2:
                raise HTTPException(
                    status_code=400,
                    detail="配额超限：每位版主最多允许创建 2 个公共群聊频道，您已达到上限。"
                )
    else:
        # 私密群聊
        if user.role not in ["super_admin", "admin"]:
            cnt_res = await db.execute(
                select(func.count(GroupRoom.id)).where(
                    GroupRoom.creator_id == user.id,
                    GroupRoom.is_public == False
                )
            )
            created_cnt = cnt_res.scalar() or 0
            if created_cnt >= 5:
                raise HTTPException(
                    status_code=400,
                    detail="您创建的私密好友群已达上限 (最多 5 个)，可解散闲置群聊后再新建。"
                )

    avatar = f"https://api.dicebear.com/7.x/identicon/svg?seed={name}"
    room = GroupRoom(
        name=name,
        description=req.description.strip() if req.description else "",
        avatar_url=avatar,
        creator_id=user.id,
        is_public=is_public,
        announcement="",
        announcement_updated_at=None
    )
    db.add(room)
    await db.flush()

    # 将创建者设为群主
    owner_member = GroupMember(
        room_id=room.id,
        user_id=user.id,
        role="owner"
    )
    db.add(owner_member)
    await db.commit()
    await db.refresh(room)

    return GroupRoomResponse(
        id=room.id,
        name=room.name,
        description=room.description or "",
        avatar_url=room.avatar_url,
        creator_id=user.id,
        creator_username=user.username,
        is_public=room.is_public,
        announcement="",
        announcement_updated_at=None,
        member_count=1,
        is_member=True,
        my_role="owner",
        has_pending_apply=False,
        last_message_preview="",
        last_message_at=room.created_at,
        created_at=room.created_at
    )

@router.put("/groups/{room_id}", response_model=GroupRoomResponse)
async def update_group_info(
    room_id: UUID,
    req: GroupRoomUpdateRequest,
    request: Request = None,
    user: User = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db)
):
    """
    修改群聊信息与群公告：
    群主、管理员或超级管理员可修改群名称、描述以及群公告。
    """
    room_res = await db.execute(
        select(GroupRoom).options(selectinload(GroupRoom.creator)).where(GroupRoom.id == room_id)
    )
    room = room_res.scalar_one_or_none()
    if not room:
        raise HTTPException(status_code=404, detail="群聊不存在")

    is_super = user.role in ["super_admin", "admin"]
    my_member_res = await db.execute(
        select(GroupMember).where(GroupMember.room_id == room_id, GroupMember.user_id == user.id)
    )
    my_m = my_member_res.scalar_one_or_none()

    if not is_super and (not my_m or my_m.role not in ["owner", "admin"]):
        raise HTTPException(status_code=403, detail="仅群主或群管理员有权修改群聊信息与群公告")

    # 站长/管理员修改自己未加入的群资料属于穿透操作，必须留痕
    if is_super and (not my_m) and not room.is_public:
        if await log_group_penetration(db, room, user, "update_group",
                                       detail=f"name={bool(req.name)},announcement={bool(req.announcement)}",
                                       client_ip=request.client.host if request and request.client else ""):
            await db.commit()

    if req.name is not None:
        name = req.name.strip()
        if len(name) < 2 or len(name) > 50:
            raise HTTPException(status_code=400, detail="群聊名称长度需在 2 到 50 个字符之间")
        room.name = name

    if req.description is not None:
        room.description = req.description.strip()

    # 群公告：编辑框里改了内容就落一条新的历史公告（作者默认已读），
    # 旧字段只作为镜像，真正的置顶/历史由 group_announcements 驱动。
    new_announcement_text = None
    new_announcement_id = None
    if req.announcement is not None:
        text = req.announcement.strip()
        if text != (room.announcement or "").strip():
            now = datetime.now(timezone.utc)
            new_announcement_text = text
            room.announcement = text
            room.announcement_updated_at = now
            if text:
                new_announcement_id = uuid.uuid4()
                db.add(GroupAnnouncement(
                    id=new_announcement_id,
                    room_id=room.id,
                    content=text,
                    created_by=user.id,
                    created_at=now,
                ))
                # flush 保证先有公告行再写已读记录（避免外键顺序问题）
                await db.flush()
                db.add(GroupAnnouncementRead(
                    id=uuid.uuid4(), announcement_id=new_announcement_id, room_id=room.id, user_id=user.id, read_at=now
                ))
            else:
                # 在编辑框里清空公告 = 撤下当前所有公告（软删除，历史留痕）
                await db.execute(
                    update(GroupAnnouncement)
                    .where(
                        GroupAnnouncement.room_id == room.id,
                        GroupAnnouncement.is_deleted.is_(False),
                    )
                    .values(is_deleted=True, deleted_at=now, deleted_by=user.id)
                )

    # 群头像属于群的"门面"，只允许群主（或站长）更换，
    # 普通管理员即使传了也不会生效，避免几个人互相覆盖。
    if req.avatar_url is not None:
        is_owner = bool(my_m and my_m.role == "owner")
        if not (is_owner or is_super):
            raise HTTPException(status_code=403, detail="只有群主可以更换群头像")
        room.avatar_url = req.avatar_url.strip()

    room.updated_at = datetime.now(timezone.utc)
    await db.commit()
    await db.refresh(room)

    # 公告有变更（发布 / 清空）：实时通知群成员刷新置顶卡片与历史列表
    if new_announcement_text is not None:
        await push_group_event(db, room.id, room.is_public, {
            "type": "group_announcement",
            "room_id": str(room.id),
            "announcement_id": str(new_announcement_id) if new_announcement_id else None,
            "content": new_announcement_text,
            "sender_id": str(user.id),
            "sender": user.nickname or user.username,
            "created_at": format_utc_iso(room.announcement_updated_at),
        })

    # 统计成员数
    mem_cnt = (await db.execute(
        select(func.count(GroupMember.id)).where(GroupMember.room_id == room.id)
    )).scalar() or 0

    # 保留真实的最后一条消息，避免编辑群资料后列表预览被清空/时间被刷新
    last_m = (await db.execute(
        select(GroupMessage)
        .where(GroupMessage.room_id == room.id)
        .order_by(GroupMessage.created_at.desc(), GroupMessage.seq_id.desc().nulls_last())
        .limit(1)
    )).scalar_one_or_none()

    return GroupRoomResponse(
        id=room.id,
        name=room.name,
        description=room.description or "",
        avatar_url=room.avatar_url or f"https://api.dicebear.com/7.x/identicon/svg?seed={room.name}",
        creator_id=room.creator_id,
        creator_username=room.creator.username if room.creator else "官方",
        is_public=room.is_public,
        announcement=room.announcement or "",
        announcement_updated_at=room.announcement_updated_at,
        member_count=mem_cnt,
        is_member=my_m is not None or (room.creator_id == user.id),
        my_role=my_m.role if my_m else ("owner" if (is_super or room.creator_id == user.id) else None),
        has_pending_apply=False,
        last_message_preview=("[该消息已撤回]" if last_m and last_m.is_recalled else
                              _preview_text(last_m.content if last_m else "", msg_type=last_m.msg_type if last_m else None)),
        last_message_at=last_m.created_at if last_m else room.created_at,
        created_at=room.created_at
    )

@router.post("/groups/{room_id}/apply")
async def apply_to_join_group(
    room_id: UUID,
    req: GroupJoinApplyRequest,
    user: User = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db)
):
    """
    提交加入群聊申请：
    进群经过管理员审批同意后方可进群。
    """
    room_res = await db.execute(select(GroupRoom).where(GroupRoom.id == room_id))
    room = room_res.scalar_one_or_none()
    if not room:
        raise HTTPException(status_code=404, detail="群聊不存在")

    # 检查是否已经是群成员
    existing_member = (await db.execute(
        select(GroupMember).where(GroupMember.room_id == room_id, GroupMember.user_id == user.id)
    )).scalar_one_or_none()
    if existing_member:
        raise HTTPException(status_code=400, detail="您已在该群聊中")

    # 检查是否已有待审核申请
    existing_req = (await db.execute(
        select(GroupJoinRequest).where(
            GroupJoinRequest.room_id == room_id,
            GroupJoinRequest.user_id == user.id,
            GroupJoinRequest.status == "pending"
        )
    )).scalar_one_or_none()

    reason_text = req.reason.strip() if req.reason else ""
    if existing_req:
        existing_req.reason = reason_text
        existing_req.updated_at = datetime.now(timezone.utc)
        await db.commit()
        return {"message": "已更新您的入群申请，请耐心等待管理员审核"}

    new_apply = GroupJoinRequest(
        room_id=room_id,
        user_id=user.id,
        reason=reason_text,
        status="pending"
    )
    db.add(new_apply)

    # 查出群主及管理员，发送系统通知
    admin_members = (await db.execute(
        select(GroupMember.user_id).where(
            GroupMember.room_id == room_id,
            GroupMember.role.in_(["owner", "admin"])
        )
    )).scalars().all()

    applicant_name = user.nickname or user.username
    for admin_uid in admin_members:
        if admin_uid != user.id:
            notif = Notification(
                receiver_id=admin_uid,
                sender_id=user.id,
                action_type="group_apply",
                target_id=room_id,
                brief=f"用户「{applicant_name}」申请加入群聊「{room.name}」"
            )
            db.add(notif)

    try:
        await db.commit()
    except IntegrityError:
        # 并发重复提交被部分唯一索引拦下，视为"已在审核中"
        await db.rollback()
        return {"message": "已提交过入群申请，请耐心等待管理员审核"}
    return {"message": "入群申请已提交，请等待管理员审核"}

@router.get("/groups/{room_id}/requests", response_model=List[GroupJoinRequestResponse])
async def list_group_join_requests(
    room_id: UUID,
    user: User = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db)
):
    """
    获取群聊待审批申请列表（群主/管理员专属）
    """
    room_res = await db.execute(select(GroupRoom).where(GroupRoom.id == room_id))
    room = room_res.scalar_one_or_none()
    if not room:
        raise HTTPException(status_code=404, detail="群聊不存在")

    is_super = user.role in ["super_admin", "admin"]
    my_m = (await db.execute(
        select(GroupMember).where(GroupMember.room_id == room_id, GroupMember.user_id == user.id)
    )).scalar_one_or_none()

    if not is_super and (not my_m or my_m.role not in ["owner", "admin"]):
        raise HTTPException(status_code=403, detail="仅群主或群管理员有权查看入群申请")

    reqs = (await db.execute(
        select(GroupJoinRequest)
        .options(selectinload(GroupJoinRequest.user))
        .where(GroupJoinRequest.room_id == room_id, GroupJoinRequest.status == "pending")
        .order_by(GroupJoinRequest.created_at.desc())
    )).scalars().all()

    return [
        GroupJoinRequestResponse(
            id=r.id,
            room_id=r.room_id,
            user_id=r.user_id,
            username=r.user.username if r.user else "未知用户",
            nickname=r.user.nickname if r.user else None,
            avatar_url=r.user.avatar_url if r.user else "",
            level=r.user.level if r.user else 1,
            reason=r.reason or "",
            status=r.status,
            created_at=r.created_at
        )
        for r in reqs
    ]

@router.post("/groups/{room_id}/requests/{request_id}/approve")
async def approve_group_join_request(
    room_id: UUID,
    request_id: UUID,
    user: User = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db)
):
    """
    同意入群申请（群主/管理员专属）
    """
    room = (await db.execute(select(GroupRoom).where(GroupRoom.id == room_id))).scalar_one_or_none()
    if not room:
        raise HTTPException(status_code=404, detail="群聊不存在")

    is_super = user.role in ["super_admin", "admin"]
    my_m = (await db.execute(
        select(GroupMember).where(GroupMember.room_id == room_id, GroupMember.user_id == user.id)
    )).scalar_one_or_none()

    if not is_super and (not my_m or my_m.role not in ["owner", "admin"]):
        raise HTTPException(status_code=403, detail="仅群主或群管理员有权审批入群申请")

    join_req = (await db.execute(
        select(GroupJoinRequest).where(GroupJoinRequest.id == request_id, GroupJoinRequest.room_id == room_id)
    )).scalar_one_or_none()
    if not join_req:
        raise HTTPException(status_code=404, detail="入群申请记录不存在")

    if join_req.status != "pending":
        raise HTTPException(status_code=400, detail=f"该申请已处理 (当前状态: {join_req.status})")

    join_req.status = "approved"
    join_req.handled_by = user.id
    join_req.updated_at = datetime.now(timezone.utc)

    # 检查是否已是成员，若不是则加入
    already = (await db.execute(
        select(GroupMember).where(GroupMember.room_id == room_id, GroupMember.user_id == join_req.user_id)
    )).scalar_one_or_none()
    if not already:
        # last_read_at 置为当前时间：入群前的历史消息不计入未读
        db.add(GroupMember(
            room_id=room_id,
            user_id=join_req.user_id,
            role="member",
            last_read_at=datetime.now(timezone.utc)
        ))

    # 给申请人发送通知
    db.add(Notification(
        receiver_id=join_req.user_id,
        sender_id=user.id,
        action_type="group_apply_approved",
        target_id=room_id,
        brief=f"恭喜！您加入群聊「{room.name}」的申请已通过"
    ))

    try:
        await db.commit()
    except IntegrityError:
        # 两名管理员同时点"同意"时，后者会撞成员唯一键，按"已入群"处理即可
        await db.rollback()
        return {"message": "该用户已在群聊中"}

    # 通知申请人刷新群列表，并让群内其他客户端同步成员数/名单
    await ws_manager.send_personal_message({
        "type": "group_joined",
        "room_id": str(room_id),
        "room_name": room.name
    }, str(join_req.user_id))
    await notify_group_members_changed(db, room_id, room.is_public, "member_joined")
    return {"message": "已同意该用户的入群申请，已将其加入群聊"}

@router.post("/groups/{room_id}/requests/{request_id}/reject")
async def reject_group_join_request(
    room_id: UUID,
    request_id: UUID,
    user: User = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db)
):
    """
    拒绝入群申请（群主/管理员专属）
    """
    room = (await db.execute(select(GroupRoom).where(GroupRoom.id == room_id))).scalar_one_or_none()
    if not room:
        raise HTTPException(status_code=404, detail="群聊不存在")

    is_super = user.role in ["super_admin", "admin"]
    my_m = (await db.execute(
        select(GroupMember).where(GroupMember.room_id == room_id, GroupMember.user_id == user.id)
    )).scalar_one_or_none()

    if not is_super and (not my_m or my_m.role not in ["owner", "admin"]):
        raise HTTPException(status_code=403, detail="仅群主或群管理员有权审批入群申请")

    join_req = (await db.execute(
        select(GroupJoinRequest).where(GroupJoinRequest.id == request_id, GroupJoinRequest.room_id == room_id)
    )).scalar_one_or_none()
    if not join_req:
        raise HTTPException(status_code=404, detail="入群申请记录不存在")

    if join_req.status != "pending":
        raise HTTPException(status_code=400, detail=f"该申请已处理 (当前状态: {join_req.status})")

    join_req.status = "rejected"
    join_req.handled_by = user.id
    join_req.updated_at = datetime.now(timezone.utc)

    # 给申请人发送通知
    db.add(Notification(
        receiver_id=join_req.user_id,
        sender_id=user.id,
        action_type="group_apply_rejected",
        target_id=room_id,
        brief=f"很遗憾，您加入群聊「{room.name}」的申请已被管理员拒绝"
    ))

    await db.commit()
    return {"message": "已拒绝该用户的入群申请"}

@router.post("/groups/{room_id}/join")
async def join_group_room(
    room_id: UUID,
    user: User = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db)
):
    """主动加入群聊（仅超级管理员可直接加入，普通成员需提交入群申请）"""
    room = (await db.execute(select(GroupRoom).where(GroupRoom.id == room_id))).scalar_one_or_none()
    if not room:
        raise HTTPException(status_code=404, detail="群聊不存在")

    existing = (await db.execute(
        select(GroupMember).where(GroupMember.room_id == room_id, GroupMember.user_id == user.id)
    )).scalar_one_or_none()
    if existing:
        return {"message": "您已在群聊中"}

    if user.role not in ["super_admin", "admin"]:
        raise HTTPException(
            status_code=400,
            detail="进群需经过申请同意后方可加入，请使用申请入群功能"
        )

    new_member = GroupMember(
        room_id=room_id,
        user_id=user.id,
        role="member",
        last_read_at=datetime.now(timezone.utc)
    )
    db.add(new_member)
    await db.commit()

    await ws_manager.send_personal_message({
        "type": "group_joined",
        "room_id": str(room_id),
        "room_name": room.name
    }, str(user.id))
    await notify_group_members_changed(db, room_id, room.is_public, "member_joined")
    return {"message": "成功加入群聊"}

@router.post("/groups/{room_id}/invite")
async def invite_to_group(
    room_id: UUID,
    req: GroupInviteRequest,
    user: User = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db)
):
    """邀请用户加入群聊"""
    room = (await db.execute(select(GroupRoom).where(GroupRoom.id == room_id))).scalar_one_or_none()
    if not room:
        raise HTTPException(status_code=404, detail="群聊不存在")

    # 校验发起人必须在群内
    inviter = await get_group_member(db, room_id, user.id)
    is_super = _is_site_admin(user)
    if not inviter and not is_super:
        raise HTTPException(status_code=403, detail="您还不是该群成员，无法邀请他人")

    # 邀请制约束：公开群普通成员需走申请审批，私密群更是邀请+审批制。
    # 此前公开群任意普通成员可直接把任何人拉入群，完全绕过审批状态机。
    if not is_super and (not inviter or inviter.role not in ("owner", "admin")):
        raise HTTPException(status_code=403, detail="仅群主或群管理员可邀请成员，普通成员请让对方提交入群申请")

    # 查找目标用户
    target_username = req.username.strip()
    target_user = (await db.execute(
        select(User).where(User.username == target_username)
    )).scalar_one_or_none()
    if not target_user:
        raise HTTPException(status_code=404, detail=f"未找到用户「{target_username}」")

    if target_user.status == "banned":
        raise HTTPException(status_code=400, detail="该用户已被封禁，无法加入群聊")

    if target_user.id == user.id:
        raise HTTPException(status_code=400, detail="您已是该群成员，无需邀请自己")

    # 检查目标用户是否已在群内
    already_member = await get_group_member(db, room_id, target_user.id)
    if already_member:
        raise HTTPException(status_code=400, detail="该用户已是群成员")

    # 加入群聊（入群前的历史消息不计入未读）
    new_member = GroupMember(
        room_id=room_id,
        user_id=target_user.id,
        role="member",
        last_read_at=datetime.now(timezone.utc)
    )
    db.add(new_member)

    # 发送通知
    notif = Notification(
        receiver_id=target_user.id,
        sender_id=user.id,
        action_type="group_invite",
        target_id=room_id,
        brief=f"邀请你加入了群聊「{room.name}」"
    )
    db.add(notif)

    # 目标用户可能还留有 pending 申请，一并关闭，避免后续审批重复入群
    await db.execute(
        update(GroupJoinRequest)
        .where(
            GroupJoinRequest.room_id == room_id,
            GroupJoinRequest.user_id == target_user.id,
            GroupJoinRequest.status == "pending"
        )
        .values(status="approved", handled_by=user.id, updated_at=datetime.now(timezone.utc))
    )
    try:
        await db.commit()
    except IntegrityError:
        # 并发邀请撞 uq_group_room_user 唯一约束：对方已被其他人拉入
        await db.rollback()
        raise HTTPException(status_code=400, detail="该用户刚刚已加入群聊")

    # 实时通知被邀请人刷新群列表，并同步群内成员数变化
    await ws_manager.send_personal_message({
        "type": "group_joined",
        "room_id": str(room_id),
        "room_name": room.name
    }, str(target_user.id))
    await notify_group_members_changed(db, room_id, room.is_public, "member_invited")

    return {"message": f"已成功邀请 {target_user.username} 加入群聊"}

@router.post("/groups/{room_id}/kick")
async def kick_from_group(
    room_id: UUID,
    req: GroupKickRequest,
    request: Request,
    user: User = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db)
):
    """群主或管理员将成员移出群聊"""
    room = (await db.execute(select(GroupRoom).where(GroupRoom.id == room_id))).scalar_one_or_none()
    if not room:
        raise HTTPException(status_code=404, detail="群聊不存在")

    # 操作人权限校验
    operator_member = (await db.execute(
        select(GroupMember).where(GroupMember.room_id == room_id, GroupMember.user_id == user.id)
    )).scalar_one_or_none()
    is_super = user.role in ["super_admin", "admin"]
    if not is_super and (not operator_member or operator_member.role not in ["owner", "admin"]):
        raise HTTPException(status_code=403, detail="仅群主或群管理员有权移出成员")

    if req.user_id == user.id:
        raise HTTPException(status_code=400, detail="不能将自己踢出群聊，如需退出请使用退出功能")

    # 检查被踢成员
    target_member = (await db.execute(
        select(GroupMember).where(GroupMember.room_id == room_id, GroupMember.user_id == req.user_id)
    )).scalar_one_or_none()
    if not target_member:
        raise HTTPException(status_code=404, detail="该用户不在群聊中")

    if target_member.role == "owner":
        raise HTTPException(status_code=403, detail="无法将群主移出群聊")

    if not is_super and operator_member and operator_member.role == "admin" and target_member.role == "admin":
        raise HTTPException(status_code=403, detail="群管理员不可相互移出")

    await db.delete(target_member)
    # 权限回收必须同时生效于实时通道：成员关系删除后仍留着的订阅会继续收到私密群消息
    ws_manager.unsubscribe(str(req.user_id), str(room_id))

    await log_group_penetration(
        db, room, user, "kick",
        target_user_id=req.user_id,
        detail=f"移除成员 {req.user_id}",
        client_ip=request.client.host if request.client else ""
    )

    # 通知被移出的成员（target_id 置空：对方已无权进入该群，避免无效跳转）
    db.add(Notification(
        receiver_id=req.user_id,
        sender_id=user.id,
        action_type="group_kicked",
        target_id=None,
        brief=f"您已被移出群聊「{room.name}」"
    ))
    await db.commit()

    # 被踢成员客户端立即移除该群，其他成员同步成员数
    await ws_manager.send_personal_message({
        "type": "group_kicked",
        "room_id": str(room_id),
        "room_name": room.name
    }, str(req.user_id))
    await notify_group_members_changed(db, room_id, room.is_public, "member_kicked")
    return {"message": "已成功移出该成员"}

@router.get("/groups/{room_id}/members", response_model=List[GroupMemberResponse])
async def list_group_members(
    room_id: UUID,
    request: Request,
    user: User = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db)
):
    """获取指定群聊的全体成员列表"""
    room = (await db.execute(select(GroupRoom).where(GroupRoom.id == room_id))).scalar_one_or_none()
    if not room:
        raise HTTPException(status_code=404, detail="群聊不存在")

    # 私密群成员名单仅群内成员与站长可见，防止经接口枚举私密群成员
    if not room.is_public and not _is_site_admin(user):
        if not await get_group_member(db, room_id, user.id):
            raise HTTPException(status_code=403, detail="该群为私密好友群，仅群成员可查看成员名单")

    # 站长穿透查看他人私密群成员时留痕
    if await log_group_penetration(db, room, user, "list_members",
                                   client_ip=request.client.host if request.client else ""):
        await db.commit()

    # 查询成员列表并预加载用户资料
    q = (
        select(GroupMember)
        .options(joinedload(GroupMember.user))
        .where(GroupMember.room_id == room_id)
        .order_by(GroupMember.joined_at.asc())
    )
    res = await db.execute(q)
    members = list(res.scalars().all())

    # 历史群聊容错：若未记录群主，以创建者做只读兜底（不在 GET 中写库，避免并发唯一键冲突）
    if not any(m.role == "owner" for m in members) and room.creator_id:
        creator_u = (await db.execute(select(User).where(User.id == room.creator_id))).scalar_one_or_none()
        if creator_u:
            virtual_owner = GroupMember(
                room_id=room_id,
                user_id=room.creator_id,
                role="owner",
                joined_at=room.created_at
            )
            virtual_owner.user = creator_u
            members = [virtual_owner, *members]

    # 按 角色(群主>管理员>普通成员) 与 加入时间 排序
    role_priority = {"owner": 1, "admin": 2, "member": 3}
    # AI 机器人永远排最前（在群主/管理员之前），方便成员 @ 它
    members_sorted = sorted(
        members,
        key=lambda m: (
            0 if (m.user and getattr(m.user, "is_bot", False)) else 1,
            role_priority.get(m.role, 4),
            m.joined_at or datetime.min.replace(tzinfo=timezone.utc),
        )
    )

    return [
        GroupMemberResponse(
            user_id=m.user_id,
            username=m.user.username if m.user else "未知极客",
            nickname=m.user.nickname if m.user else None,
            avatar_url=m.user.avatar_url if m.user else "",
            level=m.user.level if m.user else 1,
            role=m.role,
            joined_at=m.joined_at,
            is_bot=bool(getattr(m.user, "is_bot", False)),
            # 等级以 exp 推导为准，避免历史行的 group_level 停留在旧值（列表与等级榜对不上）
            group_level=group_badge_of(m, is_bot=m.user.is_bot)[0],
            group_exp=int(getattr(m, "group_exp", 0) or 0),
            badge_id=getattr(m, "badge_id", None),
            badge_name=group_badge_of(m, is_bot=m.user.is_bot)[1],
            special_badge_name=getattr(m, "special_badge_name", None),
            badge_kind="special" if (getattr(m, "special_badge_name", None) or "").strip() else "level",
            fortune_ring_tier=m.fortune_ring_tier,
            fortune_ring_date=m.fortune_ring_date,
            muted_until=getattr(m, "muted_until", None),
        )
        for m in members_sorted if m.user
    ]

@router.post("/groups/{room_id}/members/{target_user_id}/role")
async def update_group_member_role(
    room_id: UUID,
    target_user_id: UUID,
    req: GroupMemberRoleRequest,
    request: Request,
    user: User = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db)
):
    """群主设为/撤销群管理员"""
    # 行锁：名额校验是「先 count 再改」，并发下会同时看到 count=4 一起放行 → 出现第 6 位管理员
    room = (await db.execute(
        select(GroupRoom).where(GroupRoom.id == room_id).with_for_update()
    )).scalar_one_or_none()
    if not room:
        raise HTTPException(status_code=404, detail="群聊不存在")

    # 检查操作者是否为群主或超级管理员
    is_super = user.role in ["super_admin", "admin"]
    operator_member = (await db.execute(
        select(GroupMember).where(GroupMember.room_id == room_id, GroupMember.user_id == user.id)
    )).scalar_one_or_none()

    if not is_super and (not operator_member or operator_member.role != "owner"):
        raise HTTPException(status_code=403, detail="仅群主有权设置或撤销管理员")

    if target_user_id == user.id:
        raise HTTPException(status_code=400, detail="不能更改自己的群主身份")

    target_member = (await db.execute(
        select(GroupMember).where(GroupMember.room_id == room_id, GroupMember.user_id == target_user_id)
    )).scalar_one_or_none()
    if not target_member:
        raise HTTPException(status_code=404, detail="目标用户不在该群聊中")

    if target_member.role == "owner":
        raise HTTPException(status_code=400, detail="不能更改群主的角色")

    # 管理员名额：1 位群主 + 最多 5 位管理员，所有入口（含站长操作）统一受限
    if req.role == "admin" and target_member.role != "admin":
        if await _count_group_admins(db, room_id) >= GROUP_ADMIN_LIMIT:
            raise HTTPException(
                status_code=400,
                detail=f"每个群最多 {GROUP_ADMIN_LIMIT} 位管理员（1 位群主 + {GROUP_ADMIN_LIMIT} 位管理员），请先撤销一位",
            )

    target_member.role = req.role
    await log_group_penetration(
        db, room, user, "role",
        target_user_id=target_user_id,
        detail=f"设置角色 {req.role}",
        client_ip=request.client.host if request.client else ""
    )
    await db.commit()

    # 群内所有客户端同步角色徽标与成员名单
    await notify_group_members_changed(db, room_id, room.is_public, "role_changed")
    role_name = "管理员" if req.role == "admin" else "普通成员"
    return {"message": f"已成功将该成员身份变更为「{role_name}」"}

@router.post("/groups/{room_id}/transfer-owner")
async def transfer_group_owner(
    room_id: UUID,
    req: GroupTransferOwnerRequest,
    request: Request,
    user: User = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db)
):
    """群主转让：把群主身份移交给指定成员，原群主自动降为管理员。

    群主长期不在线时，群会卡在"没人能管理"的状态，所以需要这条移交通道。
    原群主保留管理员权限，避免误操作后彻底失去管理能力。
    """
    # 与设置角色共用同一把群行锁，避免并发转让 + 并发设管理员把名额撑破
    room = (await db.execute(
        select(GroupRoom).where(GroupRoom.id == room_id).with_for_update()
    )).scalar_one_or_none()
    if not room:
        raise HTTPException(status_code=404, detail="群聊不存在")

    is_super = user.role in ["super_admin", "admin"]
    operator_member = (await db.execute(
        select(GroupMember).where(GroupMember.room_id == room_id, GroupMember.user_id == user.id)
    )).scalar_one_or_none()

    if not is_super and (not operator_member or operator_member.role != "owner"):
        raise HTTPException(status_code=403, detail="仅群主可以转让群主身份")

    if req.target_user_id == user.id:
        raise HTTPException(status_code=400, detail="群主身份已经在您身上了")

    target_member = (await db.execute(
        select(GroupMember).where(GroupMember.room_id == room_id, GroupMember.user_id == req.target_user_id)
    )).scalar_one_or_none()
    if not target_member:
        raise HTTPException(status_code=404, detail="目标用户不在该群聊中")

    target_user = (await db.execute(select(User).where(User.id == req.target_user_id))).scalar_one_or_none()
    if not target_user or target_user.status in ("banned", "deactivated", "deleting"):
        raise HTTPException(status_code=400, detail="该成员当前状态不支持接收群主")

    # 原群主降为管理员（不是普通成员），避免移交后立刻失去管理能力；
    # 但若管理员名额已满，只能降为普通成员，否则会出现第 6 位管理员
    demote_note = ""
    if operator_member:
        admin_count = await _count_group_admins(db, room_id)
        # 接收方本来是管理员时，会让出一个名额
        effective = admin_count - (1 if target_member.role == "admin" else 0)
        if effective >= GROUP_ADMIN_LIMIT:
            operator_member.role = "member"
            demote_note = "（管理员名额已满，您已降为普通成员）"
        else:
            operator_member.role = "admin"
    else:
        # 站长代操作：操作者通常不在群里，真正需要降级的是「原群主」。
        # 不处理会出现两个 owner，破坏 1 位群主的不变量。
        current_owner = (await db.execute(
            select(GroupMember).where(
                GroupMember.room_id == room_id,
                GroupMember.role == "owner",
                GroupMember.user_id != req.target_user_id,
            ).limit(1)
        )).scalar_one_or_none()
        if current_owner:
            admin_count = await _count_group_admins(db, room_id)
            effective = admin_count - (1 if target_member.role == "admin" else 0)
            current_owner.role = "member" if effective >= GROUP_ADMIN_LIMIT else "admin"
    target_member.role = "owner"
    room.creator_id = req.target_user_id
    room.updated_at = datetime.now(timezone.utc)

    await log_group_penetration(
        db, room, user, "transfer_owner",
        target_user_id=req.target_user_id,
        detail=f"群主转让给 {target_user.username}",
        client_ip=request.client.host if request.client else ""
    )
    await db.commit()

    # 广播成员变更，所有客户端刷新角色徽标
    await notify_group_members_changed(db, room_id, room.is_public, "owner_changed")
    return {
        "message": f"群主已转让{demote_note or '，您现在是群管理员'}",
        "new_owner_username": target_user.username,
        "new_owner_nickname": target_user.nickname,
    }


@router.post("/groups/{room_id}/leave")
async def leave_group_room(
    room_id: UUID,
    user: User = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db)
):
    """主动退出群聊"""
    room = (await db.execute(select(GroupRoom).where(GroupRoom.id == room_id))).scalar_one_or_none()
    if not room:
        raise HTTPException(status_code=404, detail="群聊不存在")

    my_member = (await db.execute(
        select(GroupMember).where(GroupMember.room_id == room_id, GroupMember.user_id == user.id)
    )).scalar_one_or_none()
    if not my_member:
        raise HTTPException(status_code=400, detail="您不在该群聊中")

    # 如果是群主退出
    if my_member.role == "owner":
        other_m = (await db.execute(
            select(GroupMember)
            .where(GroupMember.room_id == room_id, GroupMember.user_id != user.id)
            .order_by(GroupMember.joined_at.asc())
            .limit(1)
        )).scalar_one_or_none()
        if other_m:
            other_m.role = "owner"
            room.creator_id = other_m.user_id
            # 通知新群主接任，避免群主交接静默发生
            db.add(Notification(
                receiver_id=other_m.user_id,
                sender_id=user.id,
                action_type="group_owner_transferred",
                target_id=room_id,
                brief=f"原群主已退出，您已成为群聊「{room.name}」的新群主"
            ))
        else:
            # 只有群主一人，直接解散群
            ws_manager.unsubscribe(str(user.id), str(room_id))
            await db.delete(room)
            await db.commit()
            return {"message": "群聊已自动解散"}

    is_public = room.is_public
    await db.delete(my_member)
    ws_manager.unsubscribe(str(user.id), str(room_id))
    await db.commit()

    # 实时同步：让该成员自己的其他终端移除该群，并刷新其余成员的成员数
    await ws_manager.send_personal_message({
        "type": "group_left",
        "room_id": str(room_id)
    }, str(user.id))
    await notify_group_members_changed(db, room_id, is_public, "member_left")
    return {"message": "已成功退出群聊"}

@router.delete("/groups/{room_id}")
async def delete_group_room(
    room_id: UUID,
    request: Request,
    user: User = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db)
):
    """解散群聊频道（群主或超级管理员专属）"""
    room = (await db.execute(select(GroupRoom).where(GroupRoom.id == room_id))).scalar_one_or_none()
    if not room:
        raise HTTPException(status_code=404, detail="群聊不存在")

    is_super = _is_site_admin(user)
    is_owner = room.creator_id == user.id
    if not is_super and not is_owner:
        # 检查是否为群主角色
        my_m = await get_group_member(db, room_id, user.id)
        if not my_m or my_m.role != "owner":
            raise HTTPException(status_code=403, detail="仅群主或站长有权解散该群聊")

    is_public = room.is_public
    room_name = room.name
    # 站长越权解散他人私密群需留痕（日志与解散在同一事务内落库）
    await log_group_penetration(
        db, room, user, "dissolve",
        detail=f"解散群聊「{room_name}」",
        client_ip=request.client.host if request.client else ""
    )

    # 先取出成员列表：群删除后成员关系级联清空，届时无法再定位推送对象
    targets = set(await get_group_member_ids(db, room_id))
    if is_public:
        targets |= ws_manager.room_subscribers(str(room_id))

    await db.delete(room)
    await db.commit()

    # 群已解散：把该房间的所有内存订阅一并清空，避免残留订阅继续收到事件
    for uid in list(targets):
        ws_manager.unsubscribe(str(uid), str(room_id))

    # 实时通知相关在线用户：该群已解散，客户端需立即移除
    await ws_manager.send_to_users({
        "type": "group_closed",
        "room_id": str(room_id),
        "room_name": room_name
    }, targets)
    return {"message": "群聊已成功解散"}

@router.get("/groups/{room_id}/messages", response_model=List[GroupMessageResponse])
async def get_group_messages(
    room_id: UUID,
    request: Request,
    page: int = Query(1, ge=1),
    size: int = Query(50, ge=1, le=100),
    before_seq_id: Optional[int] = Query(None),
    response: Response = None,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
    before_cursor: Annotated[Optional[str], Query(max_length=256)] = None,
):
    """获取指定群聊频道的历史消息"""
    room_q = select(GroupRoom).where(GroupRoom.id == room_id)
    room = (await db.execute(room_q)).scalar_one_or_none()
    if not room:
        raise HTTPException(status_code=404, detail="群聊频道不存在")

    # 私密好友群：仅群成员、群主或全站管理员可拉取聊天记录
    if not room.is_public and user.role not in ["super_admin", "admin"]:
        is_member = await get_group_member(db, room_id, user.id)
        if not is_member and room.creator_id != user.id:
            raise HTTPException(status_code=403, detail="该群为私密好友群，仅群成员可查看历史记录")

    # 站长穿透读取他人私密群历史时留痕（仅站长的越权读取会产生记录）
    if await log_group_penetration(db, room, user, "read_messages",
                                   detail=f"page={page},size={size},cursor={before_cursor or before_seq_id}",
                                   client_ip=request.client.host if request.client else ""):
        await db.commit()

    q = (
        select(GroupMessage)
        .options(selectinload(GroupMessage.sender))
        .where(GroupMessage.room_id == room_id)
    )
    if before_cursor is not None:
        try:
            timestamp, cursor_seq, cursor_id = json.loads(before_cursor)
            cursor_time = datetime.fromisoformat(timestamp)
            cursor_id = UUID(cursor_id)
            if cursor_seq is not None and (type(cursor_seq) is not int or not -(2**63) <= cursor_seq < 2**63):
                raise ValueError("invalid sequence")
        except (ValueError, TypeError, AttributeError):
            raise HTTPException(status_code=422, detail="无效的聊天记录游标")
        seq = GroupMessage.seq_id
        same_sequence = seq.is_(None) if cursor_seq is None else seq == cursor_seq
        earlier_at_same_time = and_(same_sequence, GroupMessage.id < cursor_id)
        if cursor_seq is not None:
            earlier_at_same_time = or_(earlier_at_same_time, seq < cursor_seq, seq.is_(None))
        q = q.where(or_(
            GroupMessage.created_at < cursor_time,
            and_(GroupMessage.created_at == cursor_time, earlier_at_same_time),
        ))
    elif before_seq_id is not None:
        q = q.where(GroupMessage.seq_id < before_seq_id)
    else:
        q = q.offset((page - 1) * size)
    q = q.order_by(
        GroupMessage.created_at.desc(), GroupMessage.seq_id.desc().nulls_last(), GroupMessage.id.desc(),
    ).limit(size + 1)
    messages = list((await db.execute(q)).scalars().all())

    has_more = len(messages) > size
    messages = messages[:size]
    if response is not None:
        response.headers["X-Has-More"] = "1" if has_more else "0"
        response.headers["Access-Control-Expose-Headers"] = "X-Has-More, X-Next-Cursor, X-Next-History-Cursor"
        legacy_cursor = min((m.seq_id for m in messages if m.seq_id is not None), default=None)
        if legacy_cursor is not None:
            response.headers["X-Next-Cursor"] = str(legacy_cursor)
        if messages:
            oldest = messages[-1]
            response.headers["X-Next-History-Cursor"] = json.dumps(
                [oldest.created_at.isoformat(), oldest.seq_id, str(oldest.id)], separators=(",", ":"),
            )

    messages.reverse()

    return [
        GroupMessageResponse(
            id=m.id,
            client_msg_id=m.client_msg_id if m.sender_id == user.id else None,
            room_id=m.room_id,
            sender_id=m.sender_id,
            sender_username=m.sender.username if m.sender else "已注销用户",
            sender_nickname=m.sender.nickname if m.sender else None,
            sender_avatar=m.sender.avatar_url if m.sender else "",
            sender_level=m.sender.level if m.sender else 1,
            sender_is_bot=bool(m.sender and m.sender.is_bot),
            content="[该消息已撤回]" if getattr(m, 'is_recalled', False) else m.content,
            msg_type=getattr(m, 'msg_type', 'text') or 'text',
            seq_id=getattr(m, 'seq_id', None),
            is_recalled=getattr(m, 'is_recalled', False),
            is_mention_all=getattr(m, 'is_mention_all', False),
            created_at=m.created_at,
            reply_to_id=getattr(m, 'reply_to_id', None),
            reply_sender=getattr(m, 'reply_sender', '') or '',
            # 历史快照里可能存着图片存储路径：读取时统一再清洗一次，避免旧数据继续外泄
            reply_snippet=_reply_snippet_of(getattr(m, 'reply_snippet', '') or ''),
        ) for m in messages
    ]


@router.post("/groups/{room_id}/read")
async def mark_group_read(
    room_id: UUID,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
    through_message_id: Optional[UUID] = None,
):
    """将指定群聊标记为已读（更新成员的最后阅读时间，用于未读数计算）"""
    room = (await db.execute(select(GroupRoom).where(GroupRoom.id == room_id))).scalar_one_or_none()
    if not room:
        raise HTTPException(status_code=404, detail="群聊频道不存在")

    member = await get_group_member(db, room_id, user.id)
    if not member:
        # 非群成员没有未读概念，直接返回成功，避免前端轮询报错
        return {"success": True}

    # 客户端只确认已展示的消息；兼容未传消息 ID 的旧客户端。
    through = datetime.now(timezone.utc)
    if through_message_id is not None:
        through = await db.scalar(select(GroupMessage.created_at).where(
            GroupMessage.room_id == room_id, GroupMessage.id == through_message_id,
        ))
        if through is None:
            raise HTTPException(status_code=404, detail="已读消息不存在")

    # 多设备请求可能乱序到达。按消息时间单调推进，重复上报不写库。
    if through > (member.last_read_at or member.joined_at):
        await db.execute(
            update(GroupMember)
            .where(
                GroupMember.id == member.id,
                func.coalesce(GroupMember.last_read_at, GroupMember.joined_at) < through,
            )
            .values(last_read_at=through)
            .execution_options(synchronize_session=False)
        )
        await db.commit()
    # 已读后清掉该用户的未读缓存，下一次轮询立即拿到新数字，不等 5 秒 TTL
    redis = get_redis()
    if redis:
        try:
            await redis.delete(f"cache:chat:unread:{user.id}")
        except Exception:
            pass
    return {"success": True}

@router.post("/groups/{room_id}/share-post")
async def share_post_to_group(
    room_id: UUID,
    payload: dict,
    user: User = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db),
):
    """把文章以卡片消息分享到群聊。"""
    room = (await db.execute(select(GroupRoom).where(GroupRoom.id == room_id))).scalar_one_or_none()
    if not room:
        raise HTTPException(status_code=404, detail="群聊频道不存在")
    member = await get_group_member(db, room_id, user.id)
    if not member and room.creator_id != user.id and not _is_site_admin(user):
        raise HTTPException(status_code=403, detail="请先加入该群聊后再分享")

    post_id = payload.get("post_id")
    if not post_id:
        raise HTTPException(status_code=400, detail="缺少文章 ID")
    try:
        post_uuid = UUID(str(post_id))
    except (ValueError, TypeError):
        raise HTTPException(status_code=400, detail="文章 ID 无效")
    post = (await db.execute(
        select(Post).where(Post.id == post_uuid, Post.status == "published")
    )).scalar_one_or_none()
    if not post:
        raise HTTPException(status_code=404, detail="文章不存在或未发布")
    author = await db.get(User, post.author_id)
    summary = (post.content_md or "").replace("#", "").replace("*", "").strip()[:100]
    content = json.dumps({
        "post_id": str(post.id),
        "title": post.title,
        "author": author.nickname or author.username if author else "社区用户",
        "avatar": author.avatar_url or "" if author else "",
        "summary": summary,
    }, ensure_ascii=False)

    msg = GroupMessage(
        id=uuid.uuid4(), room_id=room_id, sender_id=user.id,
        content=content, msg_type="post_share", seq_id=await next_seq_id(),
        is_recalled=False, created_at=utc_now(),
    )
    db.add(msg)
    await db.commit()
    await db.refresh(msg)
    await push_group_event(db, room_id, room.is_public, {
        "type": "group_msg", "room_id": str(room_id), "msg_id": str(msg.id),
        "sender_id": str(user.id), "sender_username": user.username,
        "sender_nickname": user.nickname, "sender_avatar": user.avatar_url or "",
        "sender_level": user.level, "content": content, "msg_type": "post_share",
        "seq_id": msg.seq_id, "is_recalled": False, "is_mention_all": False,
        "created_at": format_utc_iso(msg.created_at),
    }, extra_target_id=str(user.id))
    return {"ok": True, "msg_id": str(msg.id)}


@router.post("/groups/{room_id}/messages/{msg_id}/recall")
async def recall_group_message(
    room_id: UUID,
    msg_id: UUID,
    user: User = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db)
):
    """限时撤回群聊消息 (发送者2分钟内可撤回，群主/管理员/超级管理员可随时撤回)"""
    room_q = select(GroupRoom).where(GroupRoom.id == room_id)
    room = (await db.execute(room_q)).scalar_one_or_none()
    if not room:
        raise HTTPException(status_code=404, detail="群聊频道不存在")

    msg_q = select(GroupMessage).where(GroupMessage.id == msg_id, GroupMessage.room_id == room_id)
    msg = (await db.execute(msg_q)).scalar_one_or_none()
    if not msg:
        raise HTTPException(status_code=404, detail="消息不存在")

    if msg.is_recalled:
        return {"message": "消息已撤回"}

    # 权限检查：群主/群管理员/站长可撤回任意群消息，普通成员只能撤回自己 2 分钟内的消息
    is_privileged = False
    if user.role in ["super_admin", "admin"]:
        is_privileged = True
    else:
        member = (await db.execute(
            select(GroupMember).where(GroupMember.room_id == room_id, GroupMember.user_id == user.id)
        )).scalar_one_or_none()
        if member and member.role in ["owner", "admin"]:
            is_privileged = True

    if not is_privileged:
        if msg.sender_id != user.id:
            raise HTTPException(status_code=403, detail="无权撤回他人的群消息")
        now = datetime.now(timezone.utc)
        created_at = _as_utc(msg.created_at)
        if created_at and now - created_at > timedelta(minutes=2):
            raise HTTPException(status_code=400, detail="发送已超过 2 分钟，无法撤回")

    msg.is_recalled = True
    await db.commit()

    # 通过 WebSocket 广播群消息撤回
    await push_group_event(db, room_id, room.is_public, {
        "type": "group_recall",
        "room_id": str(room_id),
        "message_id": str(msg.id),
        "operator_id": str(user.id),
        "operator_name": user.nickname or user.username
    })

    return {"message": "群消息已成功撤回"}

@router.get("/groups/{room_id}/messages/{msg_id}/original")
async def get_recalled_group_message_original(
    room_id: UUID,
    msg_id: UUID,
    user: User = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db)
):
    """群聊撤回消息「重新编辑」：仅发送者可取回原文。"""
    member = await get_group_member(db, room_id, user.id)
    if not member:
        raise HTTPException(status_code=403, detail="你不在该群聊中")

    msg = (await db.execute(
        select(GroupMessage).where(GroupMessage.id == msg_id, GroupMessage.room_id == room_id)
    )).scalar_one_or_none()
    if not msg:
        raise HTTPException(status_code=404, detail="消息不存在")
    if msg.sender_id != user.id:
        raise HTTPException(status_code=403, detail="只能重新编辑自己发送的消息")
    if not msg.is_recalled:
        raise HTTPException(status_code=400, detail="该消息未撤回")
    return {"content": msg.content or ""}

async def notify_group_mentions(
    db: AsyncSession,
    room: "GroupRoom",
    sender: User,
    content: str,
    msg_id,
    sender_name: str,
):
    """群消息里被 @ 的成员单独推一帧。

    是否提示由前端决定（群/私聊的免打扰设置存在本地，服务端不知道），
    这里只负责把「谁被 @ 了、在哪条消息」送达到在线终端。
    """
    text = content or ""
    if "@" not in text:
        return
    rows = (await db.execute(
        select(GroupMember.user_id, User.username, User.nickname)
        .join(User, User.id == GroupMember.user_id)
        .where(GroupMember.room_id == room.id)
    )).all()
    if not rows:
        return

    lower = text.lower()
    targets = set()
    for uid, username, nickname in rows:
        if str(uid) == str(sender.id):
            continue
        names = [n for n in (username, nickname) if n]
        if any(f"@{str(n).lower()}" in lower for n in names):
            targets.add(str(uid))

    for uid in targets:
        try:
            await ws_manager.send_personal_message(
                {
                    "type": "mention",
                    "room_id": str(room.id),
                    "room_name": room.name,
                    "msg_id": str(msg_id),
                    "sender": sender_name,
                    "snippet": text[:60],
                },
                uid,
            )
        except Exception:
            pass


@router.post("/groups/{room_id}/messages", response_model=GroupMessageResponse)
async def send_group_message_http(
    room_id: UUID,
    req: MessageCreateRequest,
    request: Request,
    user: User = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db)
):
    """向群聊频道发送消息 (HTTP 接口)"""
    room_q = select(GroupRoom).where(GroupRoom.id == room_id)
    room = (await db.execute(room_q)).scalar_one_or_none()
    if not room:
        raise HTTPException(status_code=404, detail="群聊频道不存在")

    # 校验发言者是否已在群内 (群主/创建者具有天然发言权)
    member = await get_group_member(db, room_id, user.id)
    if not member and room.creator_id != user.id and not _is_site_admin(user):
        if room.is_public:
            raise HTTPException(status_code=403, detail="您尚未加入该公开频道，请先点击加入后再发言")
        else:
            raise HTTPException(status_code=403, detail="您不是该私密好友群成员，无权发送消息")

    message_id = _outgoing_message_id("group", room_id, user.id, req.client_msg_id)
    if req.client_msg_id:
        await _lock_outgoing_message(db, message_id)
        existing = await db.get(GroupMessage, message_id)
        if existing:
            return _group_send_response(existing, user)

    # 禁言校验（与 WS 通道共用）
    mute_err = await _check_group_mute(room, user, member)
    if mute_err:
        raise HTTPException(status_code=403, detail=mute_err)

    # 站长以非成员身份向私密群发言需留痕
    if not member and room.creator_id != user.id:
        await log_group_penetration(
            db, room, user, "send_message",
            detail="以站长身份在非成员私密群发言",
            client_ip=request.client.host if request.client else ""
        )

    content = req.content.strip()
    if not content:
        raise HTTPException(status_code=400, detail="消息内容不能为空")
    if len(content) > MAX_MESSAGE_LEN:
        raise HTTPException(status_code=400, detail=f"单条消息不能超过 {MAX_MESSAGE_LEN} 个字符")

    is_blocked, _, clean_content = sensitive_filter.scan(content)
    if is_blocked:
        raise HTTPException(status_code=400, detail="消息包含违规敏感词汇，发送被拦截")

    # 表情包刷屏保护：每分钟最多 5 个
    if is_sticker_content(clean_content) and not await _sticker_rate_ok(user.id):
        raise HTTPException(status_code=429, detail="表情发得太快啦，稍等几秒再发")

    if is_image_message(clean_content) and not is_sticker_content(clean_content):
        from app.services.image_quota import ImageQuotaExceeded, consume_image_quota

        try:
            await consume_image_quota(user, "group")
        except ImageQuotaExceeded as exc:
            raise HTTPException(status_code=429, detail=str(exc))

    # @全体成员：权限 + 当日额度（群主/管理员每天 10 次）
    is_mention_all, mention_code, mention_error = await _check_mention_all(
        db, room, user, member, clean_content
    )
    if mention_error:
        raise HTTPException(status_code=mention_code or 400, detail=mention_error)

    reply_to_id, reply_sender, reply_snippet = await _group_reply_snapshot(
        db, room_id, getattr(req, "reply_to_message_id", None)
    )

    new_msg = GroupMessage(
        client_msg_id=req.client_msg_id,
        id=message_id,
        room_id=room_id,
        sender_id=user.id,
        content=clean_content,
        msg_type="text",
        seq_id=await next_seq_id(),
        is_recalled=False,
        is_mention_all=is_mention_all,
        created_at=datetime.now(timezone.utc),
        reply_to_id=reply_to_id,
        reply_sender=reply_sender,
        reply_snippet=reply_snippet,
    )
    checkin_type, checkin_exp, checkin_n, _checkin_reason = await maybe_group_checkin(db, room, member, clean_content)
    new_msg.msg_type = checkin_type
    db.add(new_msg)
    # 打卡消息本身不再重复计发言经验（打卡经验单独结算）
    exp_info = {"gain": 0, "level_up": False}
    if checkin_type != "checkin":
        exp_info = await award_group_exp(db, member, clean_content)
    await db.commit()
    await db.refresh(new_msg)

    group_payload = {
        "type": "group_msg",
        "room_id": str(room_id),
        "msg_id": str(new_msg.id),
        "sender_id": str(user.id),
        "sender_username": user.username,
        "sender_nickname": user.nickname,
        "sender_avatar": user.avatar_url or "",
        "sender_level": user.level,
        "content": clean_content,
        "msg_type": new_msg.msg_type,
        "seq_id": new_msg.seq_id,
        "is_recalled": False,
        "is_mention_all": is_mention_all,
        "client_msg_id": getattr(req, "client_msg_id", None) or None,
        "reply_to_id": str(reply_to_id) if reply_to_id else None,
        "reply_sender": reply_sender,
        "reply_snippet": reply_snippet,
        "created_at": format_utc_iso(new_msg.created_at),
        # 群等级/经验随消息一起下发：前端可即时更新铭牌，不必等重新拉成员列表
        "sender_group_level": int(exp_info.get("group_level") or (group_level_of(getattr(member, "group_exp", 0)) if member else 1)),
        "sender_group_exp": int(exp_info.get("group_exp") or (getattr(member, "group_exp", 0) if member else 0)),
        "sender_exp_gain": int(exp_info.get("gain") or 0),
        "sender_level_up": bool(exp_info.get("level_up")),
        "checkin_exp": int(checkin_exp or 0),
    }

    # 公共频道全网广播；私密好友群仅定向推送给群内成员与订阅者，确保发送方必能收到
    await push_group_event(db, room_id, room.is_public, group_payload, extra_target_id=str(user.id))

    # 飞花令：局内且消息含令字才判定；任何异常都不影响正常聊天
    try:
        from app.routers.group_activities import feihua_try_verse
        await feihua_try_verse(db, room, user, clean_content)
    except Exception:
        pass

    # @全体成员 → 全员提醒；普通 @ → 只提醒被点名的人
    if is_mention_all:
        await notify_group_mention_all(db, room, user, new_msg.id, user.nickname or user.username)
    else:
        await notify_group_mentions(
            db, room, user, clean_content, new_msg.id, user.nickname or user.username
        )

    return _group_send_response(new_msg, user)


def _group_send_response(new_msg: GroupMessage, user: User) -> GroupMessageResponse:
    return GroupMessageResponse(
        client_msg_id=new_msg.client_msg_id,
        id=new_msg.id,
        room_id=new_msg.room_id,
        sender_id=user.id,
        sender_username=user.username,
        sender_nickname=user.nickname,
        sender_avatar=user.avatar_url or "",
        sender_level=user.level,
        content=new_msg.content,
        msg_type=new_msg.msg_type,
        seq_id=new_msg.seq_id,
        is_recalled=new_msg.is_recalled,
        is_mention_all=new_msg.is_mention_all,
        created_at=new_msg.created_at,
        reply_to_id=new_msg.reply_to_id,
        reply_sender=new_msg.reply_sender,
        reply_snippet=new_msg.reply_snippet,
    )

# ==================== 群公告历史（置顶 / 已读确认 / 历史留存） ====================

def _announcement_readable(room: GroupRoom, user: User, member: Optional[GroupMember]) -> bool:
    """公开群允许非成员查看公告；私密群仅成员/群主/站内管理员可见。"""
    if _is_site_admin(user) or room.creator_id == user.id or member:
        return True
    return bool(room.is_public)


def _announcement_out(ann: GroupAnnouncement, author: Optional[User], read_at=None) -> GroupAnnouncementResponse:
    return GroupAnnouncementResponse(
        id=ann.id,
        room_id=ann.room_id,
        content=ann.content,
        created_by=ann.created_by,
        created_by_username=(author.username if author else None),
        created_by_nickname=(author.nickname if author else None),
        created_at=ann.created_at,
        is_read=read_at is not None,
        read_at=read_at,
    )


@router.get("/groups/{room_id}/announcements", response_model=List[GroupAnnouncementResponse])
async def list_group_announcements(
    room_id: UUID,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """群公告历史：按时间倒序返回，附带当前用户的已读状态。"""
    room = (await db.execute(select(GroupRoom).where(GroupRoom.id == room_id))).scalar_one_or_none()
    if not room:
        raise HTTPException(status_code=404, detail="群聊频道不存在或已解散")
    member = await get_group_member(db, room_id, user.id)
    if not _announcement_readable(room, user, member):
        raise HTTPException(status_code=403, detail="您不是该群成员，无法查看群公告")

    rows = (await db.execute(
        select(GroupAnnouncement, User)
        .outerjoin(User, User.id == GroupAnnouncement.created_by)
        .where(GroupAnnouncement.room_id == room_id, GroupAnnouncement.is_deleted.is_(False))
        .order_by(GroupAnnouncement.created_at.desc())
    )).all()

    read_map: dict = {}
    if rows:
        read_rows = (await db.execute(
            select(GroupAnnouncementRead.announcement_id, GroupAnnouncementRead.read_at).where(
                GroupAnnouncementRead.user_id == user.id,
                GroupAnnouncementRead.announcement_id.in_([a.id for a, _ in rows]),
            )
        )).all()
        read_map = {aid: rat for aid, rat in read_rows}

    return [_announcement_out(ann, author, read_map.get(ann.id)) for ann, author in rows]


@router.post("/groups/{room_id}/announcements", response_model=GroupAnnouncementResponse)
async def create_group_announcement(
    room_id: UUID,
    req: GroupAnnouncementCreateRequest,
    user: User = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db),
):
    """发布群公告：仅群主 / 群管理员 / 站内管理员。"""
    room = (await db.execute(select(GroupRoom).where(GroupRoom.id == room_id))).scalar_one_or_none()
    if not room:
        raise HTTPException(status_code=404, detail="群聊频道不存在或已解散")
    member = await get_group_member(db, room_id, user.id)
    if not _is_group_manager(room, user, member):
        raise HTTPException(status_code=403, detail="只有群主或管理员可以发布群公告")

    content = (req.content or "").strip()
    if not content:
        raise HTTPException(status_code=400, detail="公告内容不能为空")

    now = datetime.now(timezone.utc)
    ann = GroupAnnouncement(
        id=uuid.uuid4(),
        room_id=room_id,
        content=content,
        created_by=user.id,
        created_at=now,
    )
    db.add(ann)
    # 先落公告行，再写已读记录：两者没有 ORM 关系，flush 顺序不保证会撞外键
    await db.flush()
    # 发布者本人自动视为已读，避免刚发完就被自己的公告顶在聊天窗顶部
    db.add(GroupAnnouncementRead(
        id=uuid.uuid4(), announcement_id=ann.id, room_id=room_id, user_id=user.id, read_at=now
    ))
    # 旧字段继续同步，保证未升级的客户端/群资料卡片仍能展示最新公告
    room.announcement = content
    room.announcement_updated_at = now
    await db.commit()
    await db.refresh(ann)

    await push_group_event(db, room_id, room.is_public, {
        "type": "group_announcement",
        "room_id": str(room_id),
        "announcement_id": str(ann.id),
        "content": content,
        "sender_id": str(user.id),
        "sender": user.nickname or user.username,
        "created_at": format_utc_iso(now),
    })

    return _announcement_out(ann, user, now)


@router.delete("/groups/{room_id}/announcements/{announcement_id}")
async def delete_group_announcement(
    room_id: UUID,
    announcement_id: UUID,
    user: User = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db),
):
    """删除历史公告（软删除）：仅群主 / 群管理员 / 站内管理员。"""
    room = (await db.execute(select(GroupRoom).where(GroupRoom.id == room_id))).scalar_one_or_none()
    if not room:
        raise HTTPException(status_code=404, detail="群聊频道不存在或已解散")
    member = await get_group_member(db, room_id, user.id)
    if not _is_group_manager(room, user, member):
        raise HTTPException(status_code=403, detail="只有群主或管理员可以删除群公告")

    ann = (await db.execute(
        select(GroupAnnouncement).where(
            GroupAnnouncement.id == announcement_id,
            GroupAnnouncement.room_id == room_id,
            GroupAnnouncement.is_deleted.is_(False),
        )
    )).scalar_one_or_none()
    if not ann:
        raise HTTPException(status_code=404, detail="公告不存在或已被删除")

    now = datetime.now(timezone.utc)
    ann.is_deleted = True
    ann.deleted_at = now
    ann.deleted_by = user.id

    # 删的是最新一条时，把群资料里的旧字段回退到剩下的最新公告，避免展示已删除内容
    latest = (await db.execute(
        select(GroupAnnouncement)
        .where(
            GroupAnnouncement.room_id == room_id,
            GroupAnnouncement.is_deleted.is_(False),
            GroupAnnouncement.id != announcement_id,
        )
        .order_by(GroupAnnouncement.created_at.desc())
        .limit(1)
    )).scalar_one_or_none()
    room.announcement = (latest.content if latest else "")
    room.announcement_updated_at = now
    await db.commit()

    await push_group_event(db, room_id, room.is_public, {
        "type": "group_announcement_deleted",
        "room_id": str(room_id),
        "announcement_id": str(announcement_id),
    })
    return {"ok": True}


@router.post("/groups/{room_id}/announcements/{announcement_id}/read")
async def read_group_announcement(
    room_id: UUID,
    announcement_id: UUID,
    user: User = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db),
):
    """确认已读：写入已读记录后，该公告不再在聊天窗顶部置顶。"""
    room = (await db.execute(select(GroupRoom).where(GroupRoom.id == room_id))).scalar_one_or_none()
    if not room:
        raise HTTPException(status_code=404, detail="群聊频道不存在或已解散")
    member = await get_group_member(db, room_id, user.id)
    if not _announcement_readable(room, user, member):
        raise HTTPException(status_code=403, detail="您不是该群成员，无法确认群公告")

    ann = (await db.execute(
        select(GroupAnnouncement).where(
            GroupAnnouncement.id == announcement_id,
            GroupAnnouncement.room_id == room_id,
            GroupAnnouncement.is_deleted.is_(False),
        )
    )).scalar_one_or_none()
    if not ann:
        raise HTTPException(status_code=404, detail="公告不存在或已被删除")

    now = datetime.now(timezone.utc)
    existing = (await db.execute(
        select(GroupAnnouncementRead).where(
            GroupAnnouncementRead.announcement_id == announcement_id,
            GroupAnnouncementRead.user_id == user.id,
        )
    )).scalar_one_or_none()
    if existing:
        read_at = existing.read_at
    else:
        db.add(GroupAnnouncementRead(
            id=uuid.uuid4(), announcement_id=announcement_id, room_id=room_id, user_id=user.id, read_at=now
        ))
        try:
            await db.commit()
        except IntegrityError:
            await db.rollback()
        read_at = now
    return {"ok": True, "read_at": format_utc_iso(read_at)}


@router.get("/groups/{room_id}/mention-all-quota", response_model=MentionAllQuotaResponse)
async def get_mention_all_quota(
    room_id: UUID,
    user: User = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db),
):
    """查询当前用户今日剩余 @全体成员 次数（群主/管理员每天 10 次）。"""
    room = (await db.execute(select(GroupRoom).where(GroupRoom.id == room_id))).scalar_one_or_none()
    if not room:
        raise HTTPException(status_code=404, detail="群聊频道不存在或已解散")
    member = await get_group_member(db, room_id, user.id)
    used = await _mention_all_used_today(db, user.id)
    remaining = max(0, MENTION_ALL_DAILY_LIMIT - used)
    return MentionAllQuotaResponse(
        limit=MENTION_ALL_DAILY_LIMIT,
        used=used,
        remaining=remaining,
        can_use=_is_group_manager(room, user, member) and remaining > 0,
    )

# ==================== WebSocket 长连接通讯网关 ====================
async def _ws_send(websocket: WebSocket, payload: dict):
    """安全发送：连接已断开时静默忽略，避免二次抛错影响其他逻辑"""
    try:
        await websocket.send_text(json.dumps(payload, ensure_ascii=False))
    except Exception:
        pass


async def _ws_error(websocket: WebSocket, detail: str, client_msg_id: Optional[str] = None):
    payload = {"type": "error", "detail": detail}
    if client_msg_id:
        payload["client_msg_id"] = client_msg_id
    await _ws_send(websocket, payload)


async def _handle_private_message(websocket: WebSocket, user_uuid: UUID, data: dict):
    """私聊消息：必须严格校验发送者属于该会话，杜绝越权向他人会话注入消息"""
    conv_id_str = data.get("conversation_id")
    content = str(data.get("content") or "").strip()
    client_msg_id = data.get("client_msg_id")

    if not conv_id_str or not content:
        await _ws_error(websocket, "消息内容不能为空", client_msg_id)
        return
    if len(content) > MAX_MESSAGE_LEN:
        await _ws_error(websocket, f"单条消息不能超过 {MAX_MESSAGE_LEN} 个字符", client_msg_id)
        return

    try:
        conv_id = UUID(str(conv_id_str))
    except (ValueError, TypeError):
        await _ws_error(websocket, "会话 ID 不合法", client_msg_id)
        return

    is_blocked, _, clean_content = sensitive_filter.scan(content)
    if is_blocked:
        await _ws_error(websocket, "消息包含违规敏感词汇，发送被拦截", client_msg_id)
        return

    async with AsyncSessionLocal() as db:
        # 0. 发送者状态实时校验：连接建立后被封禁/注销的用户不得继续发送私信
        sender = (await db.execute(select(User).where(User.id == user_uuid))).scalar_one_or_none()
        if not sender or sender.status in ("banned", "deactivated", "deleting"):
            await _ws_error(websocket, "账号已被封禁，无法发送消息", client_msg_id)
            try:
                await websocket.close(code=4003)
            except Exception:
                pass
            return

        conv = (await db.execute(select(Conversation).where(Conversation.id == conv_id))).scalar_one_or_none()
        if not conv:
            await _ws_error(websocket, "会话不存在", client_msg_id)
            return

        # 关键权限校验：只允许会话双方发言
        if conv.user_small_id != user_uuid and conv.user_big_id != user_uuid:
            await _ws_error(websocket, "无权在该会话发送消息", client_msg_id)
            return

        receiver_uuid = conv.user_big_id if conv.user_small_id == user_uuid else conv.user_small_id
        receiver_id = str(receiver_uuid)

        # 1. 黑名单双向拦截
        block_hit = (await db.execute(
            select(UserBlock).where(
                or_(
                    and_(UserBlock.blocker_id == user_uuid, UserBlock.blocked_id == receiver_uuid),
                    and_(UserBlock.blocker_id == receiver_uuid, UserBlock.blocked_id == user_uuid)
                )
            )
        )).scalar_one_or_none()
        if block_hit:
            await _ws_error(websocket, "消息发送被拦截：由于黑名单或隐私保护设置，对方拒收您的私信", client_msg_id)
            return

        # 2. 接收方免打扰模式
        rec_user = (await db.execute(select(User).where(User.id == receiver_uuid))).scalar_one_or_none()
        if rec_user and rec_user.dnd_enabled:
            f_check = (await db.execute(
                select(Follow).where(Follow.follower_id == receiver_uuid, Follow.following_id == user_uuid)
            )).scalar_one_or_none()
            if not f_check:
                await _ws_error(websocket, "对方已开启免打扰模式，仅接收其已关注极客的私信", client_msg_id)
                return

        # 表情包刷屏保护：每分钟最多 5 个
        if is_sticker_content(clean_content) and not await _sticker_rate_ok(sender.id):
            await _ws_error(websocket, "表情发得太快啦，稍等几秒再发", data.get("client_msg_id"))
            return

        if is_image_message(clean_content) and not is_sticker_content(clean_content):
            from app.services.image_quota import ImageQuotaExceeded, consume_image_quota

            try:
                await consume_image_quota(await db.get(User, user_uuid) or user_uuid, "direct")
            except ImageQuotaExceeded as exc:
                await _ws_error(websocket, str(exc), client_msg_id)
                return

        reply_to_id, reply_sender, reply_snippet = await _direct_reply_snapshot(
            db, conv_id, data.get("reply_to_message_id")
        )

        new_msg = Message(
            conversation_id=conv_id,
            sender_id=user_uuid,
            content=clean_content,
            seq_id=await next_seq_id(),
            reply_to_id=reply_to_id,
            reply_sender=reply_sender,
            reply_snippet=reply_snippet,
        )
        db.add(new_msg)
        conv.last_message_preview = _preview_text(clean_content)
        conv.last_message_at = datetime.now(timezone.utc)
        # 新消息到达后恢复双方视图
        conv.user_small_deleted_at = None
        conv.user_big_deleted_at = None

        # 写入系统消息通知中心
        db.add(Notification(
            receiver_id=receiver_uuid,
            sender_id=user_uuid,
            action_type="chat_message",
            target_id=conv_id,
            brief=f"发来私信: {clean_content[:50]}"
        ))
        await db.commit()
        await db.refresh(new_msg)

        # 发送方 ACK (前端据此把乐观消息替换为真实消息)
        await _ws_send(websocket, {
            "type": "ack",
            "client_msg_id": client_msg_id,
            "seq_id": new_msg.seq_id,
            "msg_id": str(new_msg.id),
            "created_at": format_utc_iso(new_msg.created_at)
        })

        # 接收方推送
        await ws_manager.send_personal_message({
            "type": "new_msg",
            "conversation_id": str(conv_id),
            "msg_id": str(new_msg.id),
            "sender_id": str(user_uuid),
            "content": clean_content,
            "seq_id": new_msg.seq_id,
            "reply_to_id": str(reply_to_id) if reply_to_id else None,
            "reply_sender": reply_sender,
            "reply_snippet": reply_snippet,
            "created_at": format_utc_iso(new_msg.created_at)
        }, receiver_id)


async def _handle_group_message(websocket: WebSocket, user_uuid: UUID, data: dict):
    """群聊消息：校验成员身份、长度与房间有效性后落库并广播"""
    room_id_str = data.get("room_id")
    content = str(data.get("content") or "").strip()
    if not room_id_str or not content:
        return
    if len(content) > MAX_MESSAGE_LEN:
        await _ws_error(websocket, f"单条消息不能超过 {MAX_MESSAGE_LEN} 个字符")
        return

    try:
        room_id = UUID(str(room_id_str))
    except (ValueError, TypeError):
        await _ws_error(websocket, "群聊 ID 不合法")
        return

    is_blocked, _, clean_content = sensitive_filter.scan(content)
    if is_blocked:
        await _ws_error(websocket, "消息包含违规敏感词汇，发送被拦截")
        return

    async with AsyncSessionLocal() as db:
        room = (await db.execute(select(GroupRoom).where(GroupRoom.id == room_id))).scalar_one_or_none()
        if not room:
            await _ws_error(websocket, "群聊频道不存在或已解散")
            return

        sender = (await db.execute(select(User).where(User.id == user_uuid))).scalar_one_or_none()
        if not sender:
            await _ws_error(websocket, "账号状态异常，请重新登录")
            return
        if sender.status == "banned":
            await _ws_error(websocket, "该账号已被封禁")
            return

        member = await get_group_member(db, room_id, sender.id)
        if not member and room.creator_id != sender.id and not _is_site_admin(sender):
            err_msg = "您尚未加入该公开频道，请先加入后再发言" if room.is_public else "您不是该私密好友群成员，无法发言"
            await _ws_error(websocket, err_msg)
            return

        if not member and room.creator_id != sender.id:
            # 站长以非成员身份在私密群发言，同样留痕
            await log_group_penetration(db, room, sender, "send_message", detail="WS 通道站长非成员发言")

        # 禁言校验（与 HTTP 通道共用）
        mute_err = await _check_group_mute(room, sender, member)
        if mute_err:
            await _ws_error(websocket, mute_err, data.get("client_msg_id"))
            return

        # 表情包刷屏保护：每分钟最多 5 个
        if is_sticker_content(clean_content) and not await _sticker_rate_ok(user_uuid):
            await _ws_error(websocket, "表情发得太快啦，稍等几秒再发", data.get("client_msg_id"))
            return

        if is_image_message(clean_content) and not is_sticker_content(clean_content):
            from app.services.image_quota import ImageQuotaExceeded, consume_image_quota

            try:
                await consume_image_quota(sender, "group")
            except ImageQuotaExceeded as exc:
                await _ws_error(websocket, str(exc), data.get("client_msg_id"))
                return

        # @全体成员：权限 + 当日额度（群主/管理员每天 10 次）
        is_mention_all, _mention_code, mention_error = await _check_mention_all(
            db, room, sender, member, clean_content
        )
        if mention_error:
            await _ws_error(websocket, mention_error, data.get("client_msg_id"))
            return

        reply_to_id, reply_sender, reply_snippet = await _group_reply_snapshot(
            db, room_id, data.get("reply_to_message_id")
        )

        new_msg = GroupMessage(
            id=uuid.uuid4(),
            room_id=room_id,
            sender_id=sender.id,
            content=clean_content,
            msg_type="text",
            seq_id=await next_seq_id(),
            is_recalled=False,
            is_mention_all=is_mention_all,
            created_at=datetime.now(timezone.utc),
            reply_to_id=reply_to_id,
            reply_sender=reply_sender,
            reply_snippet=reply_snippet,
        )
        checkin_type, checkin_exp, checkin_n, _checkin_reason = await maybe_group_checkin(db, room, member, clean_content)
        new_msg.msg_type = checkin_type
        db.add(new_msg)
        exp_info = {"gain": 0, "level_up": False}
        if checkin_type != "checkin":
            exp_info = await award_group_exp(db, member, clean_content)
        await db.commit()
        await db.refresh(new_msg)

        payload = {
            "type": "group_msg",
            "room_id": str(room_id),
            "msg_id": str(new_msg.id),
            "sender_id": str(sender.id),
            "sender_username": sender.username,
            "sender_nickname": sender.nickname,
            "sender_avatar": sender.avatar_url or "",
            "sender_level": sender.level,
            "content": clean_content,
            "msg_type": new_msg.msg_type,
            "seq_id": new_msg.seq_id,
            "is_recalled": False,
            "is_mention_all": is_mention_all,
            "client_msg_id": data.get("client_msg_id"),
            "reply_to_id": str(reply_to_id) if reply_to_id else None,
            "reply_sender": reply_sender,
            "reply_snippet": reply_snippet,
            "created_at": format_utc_iso(new_msg.created_at),
            "sender_group_level": int(exp_info.get("group_level") or (group_level_of(getattr(member, "group_exp", 0)) if member else 1)),
            "sender_group_exp": int(exp_info.get("group_exp") or (getattr(member, "group_exp", 0) if member else 0)),
            "sender_exp_gain": int(exp_info.get("gain") or 0),
            "sender_level_up": bool(exp_info.get("level_up")),
            "checkin_exp": int(checkin_exp or 0),
        }
        await push_group_event(db, room_id, room.is_public, payload, extra_target_id=str(sender.id))

        # 飞花令：WS 通道与 HTTP 路径行为一致，仅局内且含令字才判定
        try:
            from app.routers.group_activities import feihua_try_verse
            await feihua_try_verse(db, room, sender, clean_content)
        except Exception:
            pass

        # WS 通道与 HTTP 路径保持一致：@全体成员 → 全员提醒；普通 @ → 只提醒被点名的人
        if is_mention_all:
            await notify_group_mention_all(db, room, sender, new_msg.id, sender.nickname or sender.username)
        else:
            await notify_group_mentions(
                db, room, sender, clean_content, new_msg.id, sender.nickname or sender.username
            )


async def _handle_typing(user_uuid: UUID, data: dict):
    """输入中状态：只有会话双方之间才会被转发，避免向任意用户推送骚扰帧"""
    conv_id_str = data.get("conversation_id")
    if not conv_id_str:
        return
    try:
        conv_id = UUID(str(conv_id_str))
    except (ValueError, TypeError):
        return

    async with AsyncSessionLocal() as db:
        conv = (await db.execute(select(Conversation).where(Conversation.id == conv_id))).scalar_one_or_none()
        if not conv or (conv.user_small_id != user_uuid and conv.user_big_id != user_uuid):
            return
        receiver_uuid = conv.user_big_id if conv.user_small_id == user_uuid else conv.user_small_id

    await ws_manager.broadcast_typing(str(user_uuid), str(receiver_uuid), str(conv_id))


async def _subscribe_room(user_uuid: UUID, room_id_str: Optional[str], send_json=None, websocket=None) -> Optional[str]:
    """订阅房间推送。返回房间 ID 表示成功；私密群非成员直接拒绝订阅。"""
    if not room_id_str:
        return None
    if str(room_id_str).startswith("battle:"):
        try:
            match_id = UUID(str(room_id_str).split(":", 1)[1])
        except (ValueError, TypeError):
            return None
        async with AsyncSessionLocal() as db:
            match = await db.get(BattleMatch, match_id)
            if not match or match.status != "playing" or user_uuid in (match.inviter_id, match.invitee_id):
                return None
            if match.game_code not in ("gomoku", "xiangqi"):
                return None
            session = await db.scalar(select(BattleSpectatorSession).where(
                BattleSpectatorSession.match_id == match_id,
                BattleSpectatorSession.user_id == user_uuid,
                BattleSpectatorSession.left_at.is_(None),
            ).with_for_update())
            if not session:
                return None
            now = utc_now()
            if session.last_seen_at < now - timedelta(minutes=2):
                session.joined_at = now
            if session.last_seen_at < now - timedelta(seconds=20):
                session.last_seen_at = now
                await db.flush()
            spectator_count = await db.scalar(select(func.count()).select_from(BattleSpectatorSession).where(
                BattleSpectatorSession.match_id == match_id,
                BattleSpectatorSession.left_at.is_(None),
                BattleSpectatorSession.last_seen_at >= now - timedelta(minutes=2),
            ))
            await db.commit()
        battle_room = f"battle:{match_id}"
        ws_manager.unsubscribe_all(str(user_uuid), except_room_id=battle_room)
        ws_manager.subscribe(str(user_uuid), battle_room)
        if send_json is not None:
            await send_json({"type": "battle_snapshot", "match_id": str(match_id), "payload": {
                "board_state": match.board_state, "move_seq": match.move_seq,
                "status": match.status, "game_code": match.game_code,
                "spectator_count": int(spectator_count or 0),
            }})
        return f"battle:{match_id}"
    try:
        room_id = UUID(str(room_id_str))
    except (ValueError, TypeError):
        return None

    async with AsyncSessionLocal() as db:
        room = (await db.execute(select(GroupRoom).where(GroupRoom.id == room_id))).scalar_one_or_none()
        if not room:
            return None
        if not room.is_public and not await get_group_member(db, room_id, user_uuid):
            return None

    # 一个连接同时只订阅一个房间，切换群聊时自动退订旧房间
    ws_manager.unsubscribe_all(str(user_uuid), except_room_id=str(room_id))
    ws_manager.subscribe(str(user_uuid), str(room_id))
    return str(room_id)


@router.websocket("/ws")
async def chat_websocket_endpoint(websocket: WebSocket):
    """
    鉴权令牌仅通过 Sec-WebSocket-Protocol 子协议传递：["access_token", "<JWT>"]。

    令牌绝不能出现在 URL query 中——nginx access_log 的 $request 会完整记录 query，
    WebSocket 握手同样会被记录，等于把长期有效的访问令牌写进日志与浏览器历史。
    """
    subprotocol = None
    token = None
    protocols = [
        p.strip()
        for p in (websocket.headers.get("sec-websocket-protocol") or "").split(",")
        if p.strip()
    ]
    if "access_token" in protocols:
        subprotocol = "access_token"
        idx = protocols.index("access_token")
        if idx + 1 < len(protocols):
            token = protocols[idx + 1]

    if not token:
        await websocket.close(code=4001)
        return

    payload = decode_token(token)
    if not payload or payload.get("type") != "access":
        await websocket.close(code=4001)
        return

    user_id = payload.get("sub")
    try:
        user_uuid = UUID(str(user_id))
    except (ValueError, TypeError):
        await websocket.close(code=4001)
        return

    # 建连前校验账号仍然有效：封禁/注销后旧 token 不应继续维持长连接
    async with AsyncSessionLocal() as db:
        current_user = (await db.execute(select(User).where(User.id == user_uuid))).scalar_one_or_none()
    if not current_user or current_user.status in ("banned", "deactivated", "deleting"):
        await websocket.close(code=4003)
        return

    # 强制改密期间与 HTTP 侧保持一致：只放行改密/登出/刷新，不允许建立长连接
    if getattr(current_user, "must_change_password", False):
        await websocket.close(code=4004)
        return

    # 令牌版本校验：与 deps.get_current_user_optional 保持一致，
    # 改密 / 封禁会自增 token_version，此处使旧令牌无法建立长连接
    token_ver = int(payload.get("ver", 0) or 0)
    if token_ver != int(getattr(current_user, "token_version", 0) or 0):
        await websocket.close(code=4001)
        return

    await ws_manager.connect(str(user_uuid), websocket, subprotocol=subprotocol)

    try:
        while True:
            data_text = await websocket.receive_text()

            # 报文解析失败只记录日志并跳过，不向对端发错误帧、更不断开连接
            try:
                data = json.loads(data_text)
            except (ValueError, TypeError):
                print(f"[WS WARN] 非法报文已忽略 user={user_uuid}")
                continue
            if not isinstance(data, dict):
                continue

            try:
                msg_type = data.get("type")

                # 1. 心跳探活
                if msg_type == "ping":
                    await _ws_send(websocket, {"type": "pong"})

                # 2. 输入中 (Typing...) 广播
                elif msg_type == "typing":
                    await _handle_typing(user_uuid, data)

                # 3. 房间订阅（公开频道非成员也可以实时接收）
                elif msg_type in ("join_group", "battle_subscribe"):
                    room = f"battle:{data.get('match_id')}" if msg_type == "battle_subscribe" else (data.get("group_id") or data.get("room_id"))
                    joined = await _subscribe_room(user_uuid, room, lambda payload: _ws_send(websocket, payload))
                    await _ws_send(websocket, {"type": "joined_group", "room_id": joined, "group_id": data.get("group_id")})

                # 退出房间订阅
                elif msg_type == "leave_group":
                    ws_manager.unsubscribe(str(user_uuid), str(data.get("room_id") or data.get("group_id") or ""))
                elif msg_type == "battle_ping":
                    await _ws_send(websocket, {"type": "pong", "match_id": data.get("match_id")})

                # 发送观战聊天
                elif msg_type == "spectator_chat":
                    match_id = data.get("match_id")
                    if getattr(current_user, "status", "") == "probation":
                        await _ws_error(websocket, "见习期内暂未开放观战聊天权限", data.get("client_msg_id"))
                        continue
                    if not match_id or ws_manager.room_subscribers(f"battle:{match_id}").isdisjoint({str(user_uuid)}):
                        await _ws_error(websocket, "请先进入该棋局观战再发言", data.get("client_msg_id"))
                        continue
                    try:
                        from app.routers.battles import spectator_chat as send_spectator_chat
                        async with AsyncSessionLocal() as battle_db:
                            response = await send_spectator_chat(
                                uuid.UUID(str(match_id)), {"message": data.get("message", "")},
                                current_user, battle_db,
                            )
                        await _ws_send(websocket, {"type": "spectator_chat_ack", "match_id": str(match_id), **response})
                    except HTTPException as exc:
                        await _ws_error(websocket, exc.detail, data.get("client_msg_id"))

                # 发送群聊消息
                elif msg_type == "group_msg":
                    # HTTP 群聊用 get_current_active_user（拒绝见习期），WS 必须一致，
                    # 否则见习生可以绕过 HTTP 限制直接通过长连接发言
                    if getattr(current_user, "status", "") == "probation":
                        await _ws_error(websocket, "见习期内暂未开放群聊发言权限", data.get("client_msg_id"))
                        continue
                    await _handle_group_message(websocket, user_uuid, data)

                # 5. 发送私聊消息
                elif msg_type == "msg":
                    await _handle_private_message(websocket, user_uuid, data)

            except WebSocketDisconnect:
                raise
            except Exception as exc:
                # 单帧解析/落库异常绝不能中断整条长连接，否则一次畸形报文就会导致掉线
                print(f"[WS WARN] 帧处理失败 user={user_uuid}: {exc}")
                await _ws_error(websocket, "消息处理失败，请稍后重试")

    except WebSocketDisconnect:
        pass
    except Exception:
        pass
    finally:
        ws_manager.disconnect(str(user_uuid), websocket)


# ==================== 消息搜索 / @我 ====================

def _escape_like(value: str) -> str:
    """转义 LIKE 通配符，避免用户输入 % 或 _ 时匹配过多。"""
    return value.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


def _group_search_filters(sender, day_from, day_until, kind):
    if day_from and day_until and day_from > day_until:
        raise HTTPException(422, "开始日期不能晚于结束日期")
    filters = []
    sender = sender.strip()
    if sender.startswith("@") and sender[1:].strip():
        filters.append(User.username == sender[1:].strip())
    elif sender:
        filters.append(or_(User.username.icontains(sender, autoescape=True),
                           User.nickname.icontains(sender, autoescape=True)))
    try:
        if day_from:
            start = datetime.combine(day_from, datetime.min.time(), SITE_TZ)
            filters.append(GroupMessage.created_at >= start.astimezone(timezone.utc))
        if day_until:
            end = datetime.combine(day_until + timedelta(days=1), datetime.min.time(), SITE_TZ)
            filters.append(GroupMessage.created_at < end.astimezone(timezone.utc))
    except (OverflowError, ValueError):
        raise HTTPException(422, "请检查查询日期")
    # 现在的聊天附件是正文后另起一行的上传路径，历史记录仍有单独的 image 类型。
    body = func.lower(GroupMessage.content)
    if kind == "image":
        attachment = body.regexp_match(r"(^|\s)(https?://[^/\s]+)?/uploads/(?!stickers/)[\w/.-]+\.(webp|gif|png|jpe?g)(\?|\s|$)")
        filters.append(or_(GroupMessage.msg_type == "image", and_(GroupMessage.msg_type == "text", attachment)))
    elif kind == "link":
        link = body.regexp_match(r"https?://[^/\s]+(/(?!uploads/)|\s|$|\?)")
        filters.append(or_(GroupMessage.msg_type == "post_share", and_(GroupMessage.msg_type == "text", link)))
    return filters


async def _search_window(db, model, scope, keyword, around_id, limit, *, filters=(), before_id=None):
    """Restrict both halves and the anchor to the same visible conversation."""
    from sqlalchemy import tuple_
    seq = func.coalesce(model.seq_id, -1)
    keys = (model.created_at, seq, model.id)
    query = select(model, User).join(User, User.id == model.sender_id).where(
        *scope, model.is_recalled.is_(False))
    if not around_id:
        if not keyword.strip() and not filters:
            raise HTTPException(422, "请输入搜索词或选择筛选条件")
        if before_id:
            anchor = (await db.execute(query.where(model.id == before_id))).one_or_none()
            if not anchor:
                raise HTTPException(409, "结果已变化，请重新搜索")
            tail = anchor[0]
            pivot = tuple_(tail.created_at, tail.seq_id if tail.seq_id is not None else -1, tail.id)
            query = query.where(tuple_(*keys) < pivot)
        if keyword.strip():
            pattern = f"%{_escape_like(keyword.strip())}%"
            query = query.where(model.content.ilike(pattern, escape=chr(92)))
        return (await db.execute(query.where(*filters).order_by(*(k.desc() for k in keys)).limit(limit))).all()
    anchor = (await db.execute(query.where(model.id == around_id))).one_or_none()
    if not anchor:
        raise HTTPException(404, "原消息已不可见")
    message = anchor[0]
    pivot = tuple_(message.created_at, message.seq_id if message.seq_id is not None else -1, message.id)
    before = (await db.execute(query.where(tuple_(*keys) < pivot)
                               .order_by(*(k.desc() for k in keys)).limit(10))).all()
    after = (await db.execute(query.where(tuple_(*keys) > pivot).order_by(*keys).limit(10))).all()
    return [*reversed(before), anchor, *after]


@router.get("/groups/{room_id}/messages/search")
async def search_group_messages(
    room_id: UUID,
    sender: Annotated[str, Query(max_length=64)] = "",
    day_from: date | None = None,
    day_until: date | None = None,
    kind: Literal["all", "image", "link"] = "all",
    before_id: UUID | None = None,
    q: str = Query("", max_length=50),
    around_id: Optional[UUID] = None,
    limit: int = Query(30, ge=1, le=100),
    request: Request = None,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """群内消息关键词搜索（仅当前可见消息，按时间倒序）。"""
    room = (await db.execute(select(GroupRoom).where(GroupRoom.id == room_id))).scalar_one_or_none()
    if not room:
        raise HTTPException(status_code=404, detail="群聊不存在")

    # 与 read_messages 保持完全一致的权限口径：
    # 私密群只有成员/群主/全站超级管理员与管理员可读，版主（moderator）不再放行。
    if not room.is_public and user.role not in ["super_admin", "admin"]:
        is_member = await get_group_member(db, room_id, user.id)
        if not is_member and room.creator_id != user.id:
            raise HTTPException(status_code=403, detail="该群为私密好友群，仅群成员可搜索历史记录")

    # 站长穿透搜索他人私密群时留痕（与读历史、发言路径一致）
    if await log_group_penetration(db, room, user, "search_messages",
                                   detail=f"q={q.strip()[:40]},limit={limit}",
                                   client_ip=request.client.host if request and request.client else ""):
        await db.commit()

    filters = [] if around_id else _group_search_filters(sender, day_from, day_until, kind)
    rows = await _search_window(db, GroupMessage, [GroupMessage.room_id == room_id], q, around_id, limit,
                                filters=filters, before_id=before_id)

    return [
        {
            "id": str(m.id),
            "content": m.content,
            "msg_type": m.msg_type,
            "seq_id": m.seq_id,
            "created_at": format_utc_iso(m.created_at),
            "sender_username": u.username if u else "",
            "sender_nickname": (u.nickname if u else "") or "",
            "sender_avatar": (u.avatar_url if u else "") or "",
            "room_id": str(room_id),
            "room_name": room.name,
        }
        for m, u in rows
    ]


@router.get("/conversations/{conv_id}/messages/search")
async def search_private_messages(
    conv_id: UUID,
    q: str = Query("", max_length=50),
    around_id: Optional[UUID] = None,
    limit: int = Query(30, ge=1, le=100),
    before_id: Optional[UUID] = None,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """私聊消息关键词搜索。"""
    conv = (await db.execute(select(Conversation).where(Conversation.id == conv_id))).scalar_one_or_none()
    if not conv or (conv.user_small_id != user.id and conv.user_big_id != user.id):
        raise HTTPException(status_code=403, detail="无权查看该会话")

    if getattr(conv, _deleted_flag_for(conv, user.id)):
        return []
    peer_id = conv.user_big_id if conv.user_small_id == user.id else conv.user_small_id
    peer = await db.get(User, peer_id)
    scope = [Message.conversation_id == conv_id]
    cleared = getattr(conv, _cleared_flag_for(conv, user.id))
    if cleared:
        scope.append(Message.created_at > cleared)
    rows = await _search_window(db, Message, scope, q, around_id, limit, before_id=before_id)
    return [{"id": str(m.id), "content": m.content, "seq_id": m.seq_id,
             "created_at": format_utc_iso(m.created_at), "sender_username": sender.username,
             "sender_nickname": sender.nickname or sender.username,
             "conversation_id": str(conv_id),
             "conversation_name": (peer.nickname or peer.username) if peer else ""}
            for m, sender in rows]


@router.get("/mentions")
async def my_group_mentions(
    limit: int = Query(30, ge=1, le=100),
    days: int = Query(30, ge=1, le=180),
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """「@我」的消息列表：扫描我所在群里最近提及我的消息。

    群聊的 @ 不进入通知表（通知表是评论/点赞那套），
    因此这里直接按「群成员 + 内容包含 @用户名 或 @昵称」查询。
    """
    room_rows = (await db.execute(
        select(GroupMember.room_id).where(GroupMember.user_id == user.id)
    )).all()
    room_ids = [r[0] for r in room_rows]
    if not room_ids:
        return []

    now = datetime.now(timezone.utc)
    since = now - timedelta(days=days)
    patterns = [f"%@{_escape_like(user.username)}%"]
    if user.nickname:
        patterns.append(f"%@{_escape_like(user.nickname)}%")

    rows = (await db.execute(
        select(GroupMessage, User, GroupRoom)
        .join(User, User.id == GroupMessage.sender_id)
        .join(GroupRoom, GroupRoom.id == GroupMessage.room_id)
        .where(
            GroupMessage.room_id.in_(room_ids),
            GroupMessage.sender_id != user.id,
            GroupMessage.is_recalled.is_(False),
            GroupMessage.created_at >= since,
            or_(*[GroupMessage.content.ilike(p) for p in patterns]),
        )
        .order_by(GroupMessage.created_at.desc())
        .limit(limit)
    )).all()

    return [
        {
            "id": str(m.id),
            "content": m.content,
            "seq_id": m.seq_id,
            "created_at": format_utc_iso(m.created_at),
            "sender_username": u.username if u else "",
            "sender_nickname": (u.nickname if u else "") or "",
            "sender_avatar": (u.avatar_url if u else "") or "",
            "room_id": str(room.id),
            "room_name": room.name,
        }
        for m, u, room in rows
    ]


# ==================== 群聊增强：禁言 / 铭牌 / 等级榜 ====================

@router.get("/groups/{room_id}/badges")
async def list_group_badges(
    room_id: UUID,
    user: User = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db),
):
    """群等级铭牌；50 级保留给群内 AI。"""
    return {
        "names": GROUP_BADGE_NAMES,
        "max_level": GROUP_LEVEL_MAX,
        "human_max_level": GROUP_HUMAN_LEVEL_MAX,
        "step_exp": GROUP_LEVEL_STEPS[2],
        "items": [
            {"level": i + 1, "badge_id": i + 1, "name": GROUP_BADGE_NAMES[i],
             "need_exp": sum(GROUP_LEVEL_STEPS[:i])}
            for i in range(GROUP_LEVEL_MAX)
        ],
    }


async def _require_group_manager(db: AsyncSession, room_id: UUID, user: User):
    room = (await db.execute(select(GroupRoom).where(GroupRoom.id == room_id))).scalar_one_or_none()
    if not room:
        raise HTTPException(status_code=404, detail="群聊频道不存在")
    member = await get_group_member(db, room_id, user.id)
    if not _is_group_manager(room, user, member):
        raise HTTPException(status_code=403, detail="仅群主或群管理员可执行此操作")
    return room, member


async def _mute_target(db: AsyncSession, room_id: UUID, target_user_id: UUID, operator: User):
    target = (await db.execute(
        select(GroupMember).where(GroupMember.room_id == room_id, GroupMember.user_id == target_user_id)
    )).scalar_one_or_none()
    if not target:
        raise HTTPException(status_code=404, detail="该成员不在群内")
    if target.user_id == operator.id:
        raise HTTPException(status_code=400, detail="不能对自己操作")
    if target.role == "owner":
        raise HTTPException(status_code=400, detail="不能对群主操作")
    op_member = await get_group_member(db, room_id, operator.id)
    if target.role == "admin" and not (
        _is_site_admin(operator) or (op_member and op_member.role == "owner")
    ):
        raise HTTPException(status_code=403, detail="仅群主可管理其他管理员")
    return target


@router.post("/groups/{room_id}/members/{target_user_id}/mute")
async def mute_group_member(
    room_id: UUID, target_user_id: UUID, req: GroupMuteRequest,
    user: User = Depends(get_current_active_user), db: AsyncSession = Depends(get_db),
):
    room, _ = await _require_group_manager(db, room_id, user)
    target = await _mute_target(db, room_id, target_user_id, user)
    target.muted_until = datetime.now(timezone.utc) + timedelta(minutes=req.duration_minutes)
    target.mute_reason = (req.reason or "").strip()[:200] or None
    await db.commit()
    await notify_group_members_changed(db, room_id, room.is_public, "member_muted")
    await ws_manager.send_personal_message({
        "type": "group_muted", "room_id": str(room_id),
        "minutes": req.duration_minutes, "reason": target.mute_reason,
    }, str(target_user_id))
    return {"ok": True, "muted_until": target.muted_until.isoformat()}


@router.post("/groups/{room_id}/members/{target_user_id}/unmute")
async def unmute_group_member(
    room_id: UUID, target_user_id: UUID,
    user: User = Depends(get_current_active_user), db: AsyncSession = Depends(get_db),
):
    room, _ = await _require_group_manager(db, room_id, user)
    target = await _mute_target(db, room_id, target_user_id, user)
    target.muted_until = None
    target.mute_reason = None
    await db.commit()
    await notify_group_members_changed(db, room_id, room.is_public, "member_unmuted")
    return {"ok": True}


@router.get("/groups/{room_id}/members/{target_user_id}/special-badges")
async def list_special_badges(
    room_id: UUID, target_user_id: UUID,
    user: User = Depends(get_current_active_user), db: AsyncSession = Depends(get_db),
):
    """查看某成员拥有的特殊名牌。本人或群主/管理员可查看。"""
    room = (await db.execute(select(GroupRoom).where(GroupRoom.id == room_id))).scalar_one_or_none()
    if not room:
        raise HTTPException(status_code=404, detail="群聊频道不存在")
    me = await get_group_member(db, room_id, user.id)
    is_manager = bool(me and getattr(me, "role", "member") in ("owner", "admin"))
    is_super = getattr(user, "role", "") in ("super_admin", "root")
    if str(user.id) != str(target_user_id) and not (is_manager or is_super):
        raise HTTPException(status_code=403, detail="没有权限查看他人的名牌")

    target = (await db.execute(
        select(GroupMember).where(GroupMember.room_id == room_id, GroupMember.user_id == target_user_id)
    )).scalar_one_or_none()
    rows = (await db.execute(
        select(GroupSpecialBadge)
        .where(GroupSpecialBadge.room_id == room_id, GroupSpecialBadge.user_id == target_user_id)
        .order_by(GroupSpecialBadge.created_at.asc())
    )).scalars().all()
    wearing = (getattr(target, "special_badge_name", None) or "").strip() if target else ""
    return {
        "items": [{
            "id": str(b.id), "name": b.name,
            "worn": bool(wearing) and wearing == b.name,
            "created_at": b.created_at,
        } for b in rows],
        "wearing": wearing or None,
        "group_level": group_level_of(getattr(target, "group_exp", 0)) if target else 1,
        "level_badge_name": GROUP_BADGE_NAMES[
            max(1, min(GROUP_LEVEL_MAX, group_level_of(getattr(target, "group_exp", 0)))) - 1
        ] if target else GROUP_BADGE_NAMES[0],
    }


@router.post("/groups/{room_id}/members/{target_user_id}/special-badges")
async def grant_special_badge(
    room_id: UUID, target_user_id: UUID, req: GroupSpecialBadgeRequest,
    user: User = Depends(get_current_active_user), db: AsyncSession = Depends(get_db),
):
    """授予特殊名牌（仅群主/管理员，或站长）。一人可拥有多个，可重复授予不同名。"""
    room, _ = await _require_group_manager(db, room_id, user)
    target = (await db.execute(
        select(GroupMember).where(GroupMember.room_id == room_id, GroupMember.user_id == target_user_id)
    )).scalar_one_or_none()
    if not target:
        raise HTTPException(status_code=404, detail="该成员不在群内")

    name = req.name.strip()[:32]
    if not name:
        raise HTTPException(status_code=400, detail="名牌名称不能为空")
    exists = (await db.execute(
        select(GroupSpecialBadge).where(
            GroupSpecialBadge.room_id == room_id,
            GroupSpecialBadge.user_id == target_user_id,
            GroupSpecialBadge.name == name,
        )
    )).scalar_one_or_none()
    if not exists:
        db.add(GroupSpecialBadge(
            id=uuid4(), room_id=room_id, user_id=target_user_id,
            name=name, granted_by=user.id,
        ))
        await db.commit()
    await notify_group_members_changed(db, room_id, room.is_public, "badge_changed")
    return {"ok": True, "name": name, "created": not bool(exists)}


@router.delete("/groups/{room_id}/special-badges/{badge_id}")
async def revoke_special_badge(
    room_id: UUID, badge_id: UUID,
    user: User = Depends(get_current_active_user), db: AsyncSession = Depends(get_db),
):
    """收回特殊名牌（仅群主/管理员）。若该成员正佩戴它，自动退回等级铭牌。"""
    room, _ = await _require_group_manager(db, room_id, user)
    row = (await db.execute(
        select(GroupSpecialBadge).where(
            GroupSpecialBadge.id == badge_id, GroupSpecialBadge.room_id == room_id,
        )
    )).scalar_one_or_none()
    if not row:
        raise HTTPException(status_code=404, detail="名牌不存在")
    target = (await db.execute(
        select(GroupMember).where(
            GroupMember.room_id == room_id, GroupMember.user_id == row.user_id,
        )
    )).scalar_one_or_none()
    if target and (getattr(target, "special_badge_name", None) or "").strip() == row.name:
        target.special_badge_name = None
    await db.delete(row)
    await db.commit()
    await notify_group_members_changed(db, room_id, room.is_public, "badge_changed")
    return {"ok": True}


@router.put("/groups/{room_id}/me/badge")
async def wear_my_badge(
    room_id: UUID, req: GroupWearBadgeRequest,
    user: User = Depends(get_current_active_user), db: AsyncSession = Depends(get_db),
):
    """本人选择佩戴：special_id=None → 等级铭牌；否则必须是已被授予的名牌。"""
    member = await get_group_member(db, room_id, user.id)
    if not member:
        raise HTTPException(status_code=403, detail="你不在该群内")
    if req.special_id is None:
        member.special_badge_name = None
    else:
        row = (await db.execute(
            select(GroupSpecialBadge).where(
                GroupSpecialBadge.id == req.special_id,
                GroupSpecialBadge.room_id == room_id,
                GroupSpecialBadge.user_id == user.id,
            )
        )).scalar_one_or_none()
        if not row:
            raise HTTPException(status_code=403, detail="该名牌未授予你")
        member.special_badge_name = row.name
    await db.commit()
    await notify_group_members_changed(db, room_id, True, "badge_mode_changed")
    return {
        "ok": True,
        "special_badge_name": member.special_badge_name,
        "badge_name": group_badge_of(member)[1],
    }


@router.get("/groups/{room_id}/levels")
async def group_level_leaderboard(
    room_id: UUID,
    request: Request,
    user: User = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db),
):
    """群聊等级榜（只展示群等级，不展示网站等级）。"""
    room = await db.get(GroupRoom, room_id)
    if not room:
        raise HTTPException(status_code=404, detail="群聊频道不存在")
    if not room.is_public and not _is_site_admin(user):
        if not await get_group_member(db, room_id, user.id):
            raise HTTPException(status_code=403, detail="该群为私密好友群，仅群成员可查看等级榜")
    if await log_group_penetration(db, room, user, "list_levels",
                                   client_ip=request.client.host if request.client else ""):
        await db.commit()

    my_exp = (await db.execute(
        select(GroupMember.group_exp).where(GroupMember.room_id == room_id, GroupMember.user_id == user.id)
    )).scalar_one_or_none()
    rows = (await db.execute(
        select(GroupMember, User.username, User.nickname, User.avatar_url, User.is_bot)
        .join(User, User.id == GroupMember.user_id)
        .where(GroupMember.room_id == room_id)
        .order_by(desc(User.is_bot), desc(GroupMember.group_exp))
        .limit(20)
    )).all()
    items = []
    for i, (member, username, nickname, avatar, is_bot) in enumerate(rows):
        progress = group_level_progress(member.group_exp, is_bot=is_bot)
        badge_id, badge_name = group_badge_of(member, is_bot=is_bot)
        items.append({
            "rank": i + 1, "user_id": str(member.user_id), "username": username,
            "nickname": nickname or username, "avatar_url": avatar or "",
            "group_level": progress["level"], "group_exp": progress["total"],
            "progress": progress,
            "badge_name": badge_name, "badge_id": badge_id,
            "badge_kind": "special" if (member.special_badge_name or "").strip() else "level",
        })
    return {"items": items, "my_progress": group_level_progress(my_exp) if my_exp is not None else None}


@router.post("/groups/{room_id}/dice")
async def roll_group_dice(
    room_id: UUID,
    user: User = Depends(get_current_active_user), db: AsyncSession = Depends(get_db),
):
    """服务端生成点数：普通文本消息无法伪造这种 msg_type，客户端只收到结果。"""
    room = (await db.execute(select(GroupRoom).where(GroupRoom.id == room_id))).scalar_one_or_none()
    if not room:
        raise HTTPException(status_code=404, detail="群聊频道不存在")
    member = await get_group_member(db, room_id, user.id)
    mute_err = await _check_group_mute(room, user, member)
    if mute_err:
        raise HTTPException(status_code=403, detail=mute_err)
    points = random.randint(1, 6)
    content = json.dumps({"points": points}, ensure_ascii=False)
    msg = GroupMessage(
        id=uuid4(), room_id=room_id, sender_id=user.id,
        content=content, msg_type="dice", seq_id=await next_seq_id(),
    )
    db.add(msg)
    exp_info = await award_group_exp(db, member, content)
    await db.commit()
    await db.refresh(msg)
    payload = {
        "type": "group_msg", "room_id": str(room_id), "msg_id": str(msg.id),
        "sender_id": str(user.id), "sender_username": user.username,
        "sender_nickname": user.nickname, "sender_avatar": user.avatar_url or "",
        "sender_level": user.level, "content": content, "msg_type": "dice",
        "seq_id": msg.seq_id, "is_recalled": False, "is_mention_all": False,
        "created_at": format_utc_iso(msg.created_at),
        "sender_group_level": int(exp_info.get("group_level") or (group_level_of(getattr(member, "group_exp", 0)) if member else 1)),
        "sender_group_exp": int(exp_info.get("group_exp") or (getattr(member, "group_exp", 0) if member else 0)),
        "sender_exp_gain": int(exp_info.get("gain") or 0),
        "sender_level_up": bool(exp_info.get("level_up")),
        "checkin_exp": 0,
    }
    await push_group_event(db, room_id, room.is_public, payload, extra_target_id=str(user.id))
    return {
        "ok": True, "points": points, "msg_id": str(msg.id),
        # 掷骰子按普通发言计经验：把实得经验回传，前端可提示「+N 群经验」
        "exp_gained": int(exp_info.get("gain") or 0),
        "group_exp": int(getattr(member, "group_exp", 0) or 0) if member else 0,
        "group_level": group_level_of(getattr(member, "group_exp", 0)) if member else 1,
        "level_up": bool(exp_info.get("level_up")),
        "daily_exp_left": int(exp_info.get("daily_left") or 0),
    }


@router.put("/groups/{room_id}/checkin-config")
async def update_group_checkin_config(
    room_id: UUID, req: GroupCheckinConfigRequest,
    user: User = Depends(get_current_active_user), db: AsyncSession = Depends(get_db),
):
    """管理员/群主设置群签到语与打卡时间段（次数与经验由平台统一规则决定）。"""
    room, _ = await _require_group_manager(db, room_id, user)
    room.checkin_text = req.text.strip()[:32]
    slots = []
    for item in (req.slots or []):
        name = (item.name or "").strip()[:16]
        start = (item.start or "").strip()[:5]
        end = (item.end or "").strip()[:5]
        if not name or not start or not end:
            continue
        slots.append({"name": name, "start": start, "end": end})
    room.checkin_slots = slots[:5]
    await db.commit()
    return {
        "ok": True,
        "text": room.checkin_text,
        "times_per_day": 3,
        "exp": CHECKIN_EXP_PER_TIME,
        "daily_exp_cap": CHECKIN_DAILY_EXP_CAP,
        "slots": room.checkin_slots,
    }


@router.get("/groups/{room_id}/checkin-status")
async def group_checkin_status(
    room_id: UUID,
    user: User = Depends(get_current_active_user), db: AsyncSession = Depends(get_db),
):
    room = (await db.execute(select(GroupRoom).where(GroupRoom.id == room_id))).scalar_one_or_none()
    if not room:
        raise HTTPException(status_code=404, detail="群聊频道不存在")
    used = int((await db.scalar(
        select(func.count()).select_from(GroupCheckin).where(
            GroupCheckin.room_id == room_id, GroupCheckin.user_id == user.id,
            GroupCheckin.checkin_date == _group_today(),
        )
    )) or 0)
    today_exp = int((await db.scalar(
        select(func.coalesce(func.sum(GroupCheckin.exp), 0)).where(
            GroupCheckin.room_id == room_id, GroupCheckin.user_id == user.id,
            GroupCheckin.checkin_date == _group_today(),
        )
    )) or 0)
    slots = list(getattr(room, "checkin_slots", None) or [])
    slot_name, in_slot = _match_checkin_slot(slots, _group_now_hm())
    done_slots = [r.slot_name for r in (await db.execute(
        select(GroupCheckin).where(
            GroupCheckin.room_id == room_id, GroupCheckin.user_id == user.id,
            GroupCheckin.checkin_date == _group_today(),
        )
    )).scalars().all()]
    return {
        "text": room.checkin_text or "签到",
        "times_per_day": 3,
        "exp": CHECKIN_EXP_PER_TIME,
        "daily_exp_cap": CHECKIN_DAILY_EXP_CAP,
        "used": used,
        "remaining": max(0, 3 - used),
        "today_exp": today_exp,
        "slots": slots,
        "current_slot": slot_name,
        "in_slot": in_slot,
        "done_slots": done_slots,
    }
