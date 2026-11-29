"""桌宠规则。所有结算时间由调用方从服务端取得；JSON 状态不可由客户端覆盖。"""
from datetime import datetime, time, timedelta
import logging
from random import choice, random, randint
import re
import unicodedata
from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.timezone import SITE_TZ, utc_now
from app.models.desktop_pet import DesktopPet, DesktopPetDrop
from app.models.post import Category, Post

logger = logging.getLogger(__name__)

HOUR = 3_600_000
MIN = 60_000
CAP = 10
LEVELS = (0, 20, 60, 150, 300, 600, 1200)
PERSONALITIES = frozenset(("tsundere", "sharp", "lazy"))
# 购买价格、饱食、心情、精力、EXP
FOOD = {
    "coffee": (10, 0, 10, 25, 0), "burger": (25, 40, 15, 0, 2),
    "cake": (20, 20, 30, 0, 5), "noodles": (15, 35, 0, 10, 2),
    "candy": (None, 0, 20, 0, 6), "sesame": (15, 20, 0, 15, 0),
    "spicy": (10, 25, -5, 30, 0), "bug": (None, 5, -15, 0, 0),
}
# 时长（分钟）、饱食消耗、精力消耗、EXP、DC币
JOBS = {
    "coder": (60, 20, 20, 5, 30), "barista": (60, 15, 15, 5, 25),
    "delivery": (30, 10, 10, 2, 12), "cleaner": (30, 10, 10, 2, 12),
    "streamer": (120, 24, 25, 5, 80), "ops": (60, 30, 35, 9, 30),
    "miner": (60, 15, 18, 0, 42), "guard": (30, 8, 6, 2, 14),
}
FORTUNES = (
    "上上签 · 大吉｜宜：小步部署、顺手备份｜忌：跳过发布检查",
    "宜：重构祖传代码、摸鱼喝咖啡 | 忌：周五下班前合并主分支",
    "宜：补测试、早点下班 | 忌：用 a1、a2 给变量排队",
    "宜：写注释、准点吃饭 | 忌：直接在生产环境试一试",
    "宜：小步提交、午休散步 | 忌：一口气重写全部模块",
    "宜：整理收藏、分享踩坑经验 | 忌：把临时方案当永久方案",
)
SOUVENIRS = {"开源森林": "开源森林·发光松果", "深夜网吧": "深夜网吧·像素键帽", "极客集市": "极客集市·稀有贴纸"}


class PetError(ValueError):
    pass


def site_time(ms: int) -> datetime:
    return datetime.fromtimestamp(ms / 1000, SITE_TZ)


def day(ms: int) -> str:
    return site_time(ms).date().isoformat()


def new_pet(now: int) -> dict:
    return {
        "name": "D小妹", "personality": "tsundere", "satiety": 80, "mood": 70,
        "energy": 100, "exp": 0, "coins": 30, "renameCount": 0,
        "inventory": {"coffee": 0, "cake": 0, "bug": 0}, "accessories": [],
        "accessory": None, "badge": None, "communityBadge": None, "souvenirs": [], "jobExp": 0,
        "dailyDay": day(now), "pets": 0, "coffeeClaims": 0, "gameRewarded": False,
        "fortune": None, "activity": None, "game": None, "updatedAt": now,
        "lastFedAt": now, "lastPetAt": None, "noodleShopDay": None,
    }


def level(exp: int) -> int:
    return sum(exp >= threshold for threshold in LEVELS)


def reset_daily(s: dict, at: int) -> None:
    today = day(at)
    if s["dailyDay"] != today:
        s.update(dailyDay=today, jobExp=0, pets=0, coffeeClaims=0, gameRewarded=False, fortune=None, lastFedAt=at)


def change(s: dict, key: str, delta: float) -> None:
    s[key] = min(100, max(0, s[key] + delta))


def advance(s: dict, now: int, *, test_mode: bool = False) -> None:
    if test_mode:
        s.update(satiety=100, mood=100, energy=100, updatedAt=max(now, s["updatedAt"]))
        return
    start = s["updatedAt"]
    if now <= start:
        return
    elapsed = (now - start) / HOUR
    change(s, "satiety", -3 * elapsed)
    sleep_hours = 0.0
    if elapsed < 12.5 and s["activity"] is None:
        first = site_time(start).date()
        for offset in (0, 1):
            sleep_day = first + timedelta(days=offset)
            a = datetime.combine(sleep_day, time(1), SITE_TZ).timestamp() * 1000
            b = datetime.combine(sleep_day, time(7), SITE_TZ).timestamp() * 1000
            sleep_hours += max(0, min(now, b) - max(start, a)) / HOUR
    change(s, "energy", 8 * (elapsed + sleep_hours))
    s["updatedAt"] = now


def add_food(s: dict, key: str) -> None:
    bag = s["inventory"]
    bag[key] = bag.get(key, 0) + 1


def take_food(s: dict, key: str) -> None:
    bag = s["inventory"]
    if bag.get(key, 0) <= 0:
        raise PetError("背包里没有这份食物。")
    bag[key] -= 1
    if not bag[key]:
        del bag[key]


def spend(s: dict, price: int) -> None:
    if s["coins"] < price:
        raise PetError("DC币不够。")
    s["coins"] -= price


def finish_activity(s: dict, end: int, recalled: bool = False, *, test_mode: bool = False) -> str:
    a = s["activity"]
    kind = a["kind"]
    s["activity"] = None
    if kind == "work":
        minutes, _, _, base_exp, coins = JOBS[a["key"]]
        elapsed = max(0, min(end, a["end"]) - a["start"])
        if elapsed >= 15 * MIN:
            duration = minutes * MIN
            multiplier = 6 if a.get("bonus") else 5
            reward = base_exp * elapsed * multiplier // (5 * duration) if test_mode else min(CAP - s["jobExp"], base_exp * elapsed * multiplier // (5 * duration))
            s["jobExp"] += reward
            s["exp"] += reward
            s["coins"] += coins * elapsed // duration
            if not test_mode and elapsed == duration and a["key"] == "streamer":
                s["coins"] += 35
            if not test_mode and elapsed == duration and a["key"] == "guard":
                s["coins"] += 6
            if not test_mode and elapsed == duration and a["key"] == "coder" and a.get("bonus") and random() < 0.2:
                add_food(s, choice(("coffee", "cake", "candy")))
        return "workRecalled" if recalled else "workDone"
    if kind == "sleep":
        s["energy"] = min(100, s["energy"] + 64)
        return "sleepDone"
    if kind == "travel":
        prize = SOUVENIRS[a["key"]]
        if prize not in s["souvenirs"]:
            s["souvenirs"].append(prize)
        s["coins"] += randint(15, 45)
        s["exp"] += 5
        return "travelDone"
    change(s, "energy", 100 - s["energy"])
    s["exp"] += 8
    return "teaDone"


def settle(s: dict, now: int, *, test_mode: bool = False) -> str | None:
    now = max(now, s["updatedAt"])
    event = None
    a = s["activity"]
    if a is not None and a["kind"] == "work" and a["start"] < now:
        midnight = int((site_time(a["start"]).replace(hour=0, minute=0, second=0, microsecond=0).replace(day=site_time(a["start"]).day) + timedelta(days=1)).timestamp() * 1000)
        if a["start"] < midnight < min(now, a["end"]):
            advance(s, midnight, test_mode=test_mode)
            finish_activity(s, midnight, test_mode=test_mode)
            reset_daily(s, midnight)
            s["activity"] = dict(a, start=midnight)
            a = s["activity"]
    if a is not None and a["end"] <= now:
        advance(s, a["end"], test_mode=test_mode)
        reset_daily(s, a["end"])
        event = finish_activity(s, a["end"], test_mode=test_mode)
    advance(s, now, test_mode=test_mode)
    reset_daily(s, now)
    if s["game"] and now > s["game"]["end"] + 5 * MIN:
        s["game"] = None
    return event


def clean_name(value: str) -> str:
    name = unicodedata.normalize("NFC", value.strip())
    plain = unicodedata.normalize("NFKC", name).casefold()
    compact = re.sub(r"[\W_]", "", plain)
    if not 1 <= len(name) <= 10 or any(unicodedata.category(c).startswith("C") for c in name):
        raise PetError("名字须为 1～10 个字符，不能包含控制字符。")
    if any(word in compact for word in ("管理员", "官方客服", "操你", "傻逼", "妈的", "fuck", "shit")):
        raise PetError("这个名字不符合社区命名规则。")
    return name


def work_block_reason(s: dict, job: str, *, test_mode: bool = False) -> str | None:
    if s["activity"] or s["game"]:
        return "请先结束当前活动。"
    if not test_mode and job == "streamer" and level(s["exp"]) < 3:
        return "Lv.3 解锁。"
    if not test_mode and job in ("streamer", "ops", "guard") and s["jobExp"] >= CAP:
        return "今日打工经验已满。"
    minutes, satiety, energy, _, _ = JOBS[job]
    if s["satiety"] < max(satiety, 30 if minutes == 60 and job != "miner" else 0) or s["energy"] < energy:
        return "饱食或精力不足。"
    return None


def apply_action(s: dict, action: str, value: str, now: int, *, test_mode: bool = False) -> str:
    """在已结算的状态上应用一项命令。失败时调用方丢弃工作副本。"""
    now = max(now, s["updatedAt"])
    if action == "adopt":
        return "adopted"
    if action == "rename":
        name = clean_name(value)
        if s["name"] != name:
            if s["renameCount"]:
                spend(s, 15)
            s.update(name=name, renameCount=s["renameCount"] + 1)
        return "renamed"
    if action == "personality" and value in PERSONALITIES:
        s["personality"] = value
        return action
    if action == "pet":
        if s["pets"] >= 5 or (s.get("lastPetAt") is not None and now - s["lastPetAt"] < 3000):
            return "petLimit"
        s.update(pets=s["pets"] + 1, exp=s["exp"] + 1, lastPetAt=now)
        return "petted"
    if action == "sleep":
        if s["activity"] or s["game"]:
            raise PetError("当前活动还没结束。")
        s["activity"] = {"kind": "sleep", "key": "sleep", "start": now, "end": now + 8 * HOUR}
        return "sleepStarted"
    if action == "coffee":
        if s["coffeeClaims"] >= 2:
            raise PetError("今天的两杯冰美式已经领完了。")
        s["coffeeClaims"] += 1
        add_food(s, "coffee")
        return action
    if action == "buyFood" and value in FOOD:
        price = FOOD[value][0]
        if price is None:
            raise PetError("这份零食只能通过社区掉落获得。")
        if value == "noodles":
            stamp = site_time(now)
            if 6 <= stamp.hour < 22:
                raise PetError("深夜泡面在 22:00–06:00 供应。")
            night = stamp.date() - timedelta(days=int(stamp.hour < 6))
            if s.get("noodleShopDay") == night.isoformat():
                raise PetError("这一夜的泡面已经买过了。")
            s["noodleShopDay"] = night.isoformat()
        spend(s, price)
        add_food(s, value)
        return "boughtFood"
    if action == "feed" and value in FOOD:
        take_food(s, value)
        _, satiety, mood, energy, exp = FOOD[value]
        for key, delta in (("satiety", satiety), ("mood", mood), ("energy", energy)):
            change(s, key, delta)
        if s["satiety"] >= 15:
            s["lastFedAt"] = now
        s["exp"] += exp
        if s["satiety"] >= 15:
            s["lastFedAt"] = now
        if s["satiety"] < 15:
            s["satiety"] = 15
        return "fed"
    if action in ("startTravel", "tea", "startGame") and (s["activity"] or s["game"]):
        raise PetError("当前活动还没结束。")
    if action == "restCancel":
        if not s["activity"] or s["activity"]["kind"] == "work":
            raise PetError("当前没有可取消的活动。")
        s["activity"] = None
        return "activityCancelled"
    if action == "startWork" and value in JOBS:
        if reason := work_block_reason(s, value, test_mode=test_mode):
            raise PetError(reason)
        minutes, satiety, energy, _, _ = JOBS[value]
        change(s, "satiety", -satiety)
        change(s, "energy", -energy)
        s["activity"] = dict(kind="work", key=value, start=now, end=now + minutes * MIN, bonus=s["mood"] > 85)
        return "workCap" if not test_mode and s["jobExp"] >= CAP else "workStarted"
    if action == "recall":
        if not s["activity"] or s["activity"]["kind"] != "work":
            raise PetError("当前没有可提前结束的打工。")
        return finish_activity(s, now, recalled=True)
    if action == "startTravel" and value in FOOD:
        if s["energy"] < 20:
            raise PetError("游历需要 20 点精力。")
        take_food(s, value)
        change(s, "energy", -20)
        s["activity"] = dict(kind="travel", key=choice(tuple(SOUVENIRS)), start=now, end=now + 2 * HOUR)
        return "travelStarted"
    if action == "tea":
        take_food(s, "cake")
        take_food(s, "coffee")
        s["activity"] = dict(kind="tea", key="tea", start=now, end=now + 5 * MIN)
        return "teaStarted"
    if action == "fortune":
        if not s["fortune"]:
            s["fortune"] = choice(FORTUNES)
        return action
    if action == "badge":
        if value and value not in tuple(map(str, range(1, level(s["exp"]) + 1))):
            raise PetError("还没有解锁这枚勋章。")
        s["badge"] = int(value) if value else None
        return action
    if action == "startGame":
        if s["energy"] < 5:
            raise PetError("抓 Bug 需要 5 点精力。")
        change(s, "energy", -5)
        s["game"] = dict(start=now, end=now + 15_000)
        return "gameStarted"
    if action == "finishGame":
        game = s["game"]
        if game is None or now < game["end"] or now - game["end"] > 5 * MIN:
            raise PetError("没有可结算的抓 Bug 游戏。")
        s["game"] = None
        if not s["gameRewarded"]:
            s.update(gameRewarded=True, coins=s["coins"] + 20, exp=s["exp"] + 2)
            change(s, "mood", 15)
            return "gameReward"
        return "gameDone"
    raise PetError("不支持的操作或选项。")


# source: (概率, 每日掉落上限, 每日抽取上限, 奖池)
_DROP_RULES = {
    "tech_post": (0.45, 2, 5, ("candy",)),
    "post_like": (0.20, 2, 20, ("cake",)),
    "post_view": (0.08, 1, 30, ("bug",)),
    "comment": (0.20, 3, 20, ("coffee", "burger", "noodles", "sesame", "spicy")),
}


async def award_community_drop(
    db: AsyncSession, user_id: UUID, source: str, event_key: str,
) -> bool:
    """同事务结算；False 表示没有写入，True 包含已记录的未中奖事件。"""
    rule = _DROP_RULES.get(source)
    if rule is None:
        return False
    chance, daily_limit, attempt_limit, items = rule
    # begin_nested() 会自动 flush；先显式刷出原请求的写入，不把原请求失败当掉落失败。
    await db.flush()
    try:
        async with db.begin_nested():
            pet = await db.scalar(
                select(DesktopPet).where(DesktopPet.user_id == user_id)
                .with_for_update().execution_options(populate_existing=True)
            )
            if pet is None:
                return False

            today = utc_now().astimezone(SITE_TZ).date()
            if await db.get(DesktopPetDrop, (user_id, source, event_key)) is not None:
                return False
            attempts, awarded = (await db.execute(
                select(func.count(), func.count(DesktopPetDrop.item)).where(
                    DesktopPetDrop.user_id == user_id,
                    DesktopPetDrop.source == source,
                    DesktopPetDrop.day == today,
                )
            )).one()
            if attempts >= attempt_limit or awarded >= daily_limit:
                return False

            item = choice(items) if random() < chance else None
            db.add(DesktopPetDrop(user_id=user_id, source=source, event_key=event_key, day=today, item=item))
            if item:
                state = {**pet.state, "inventory": dict(pet.state["inventory"])}
                add_food(state, item)
                pet.state = state
        return True
    except SQLAlchemyError:
        logger.warning("桌宠社区掉落结算失败：%s", source, exc_info=True)
        return False


async def award_tech_post_drop(db: AsyncSession, post: Post) -> None:
    if post.post_type != "post" or post.category_id is None:
        return
    try:
        async with db.begin_nested():
            slug = await db.scalar(select(Category.slug).where(Category.id == post.category_id))
    except SQLAlchemyError:
        logger.warning("无法获取桌宠掉落的帖子分类", exc_info=True)
        return
    if slug in ("tech", "backend"):
        await award_community_drop(db, post.author_id, "tech_post", str(post.id))
