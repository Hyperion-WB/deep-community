from collections import Counter
from datetime import datetime, time as day_time, timedelta, timezone
from secrets import choice, randbelow
from random import sample
from time import time
from typing import Literal
from unicodedata import normalize
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, HTTPException, Query, Response
from pydantic import BaseModel, Field
from sqlalchemy import BigInteger, Column, DateTime, ForeignKey, Index, String, cast, or_, select, text
from sqlalchemy.dialects.postgresql import JSONB, UUID as PG_UUID, insert as pg_insert
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm.attributes import flag_modified

from app.core.database import Base, get_db
from app.core.timezone import SITE_TZ, format_utc_iso, utc_now
from app.models.chat import GroupMember, GroupRoom
from app.models.user import User
from app.routers.deps import get_current_active_user
from app.routers.draw_guess import _viewer
from app.services.sensitive_service import sensitive_filter
from app.services.undercover_match import (
    MATCH_MIN, MATCH_TARGET, MatchEvent, MatchQueue, advance_match, confirm_retry, enqueue, withdraw,
)

router = APIRouter(prefix="/chat/groups/{room_id}/undercover", tags=["群互动"])
_WORD_GROUPS = (
    ("臭豆腐", "榴莲", "螺蛳粉"), ("奶茶", "咖啡", "果汁"), ("饺子", "馄饨", "包子"),
    ("馒头", "面包", "蛋糕"), ("太阳", "月亮", "星星"), ("北极熊", "企鹅", "海豹"),
    ("电梯", "扶梯", "楼梯"), ("书包", "行李箱", "背包"), ("手电筒", "台灯", "蜡烛"),
    ("围棋", "五子棋", "象棋"), ("橘子", "橙子", "柚子"), ("雪糕", "冰淇淋", "冰棍"),
    ("章鱼", "鱿鱼", "墨鱼"), ("钢琴", "电子琴", "风琴"), ("浴缸", "泳池", "温泉"),
    ("公交车", "地铁", "高铁"), ("毛笔", "画笔", "钢笔"), ("足球", "篮球", "排球"),
    ("猫头鹰", "啄木鸟", "鸽子"), ("烧烤", "火锅", "串串"), ("瀑布", "喷泉", "溪流"),
    ("向日葵", "雏菊", "玫瑰"), ("微波炉", "烤箱", "空气炸锅"), ("雨伞", "雨衣", "雨鞋"),
    ("自行车", "电动车", "摩托车"), ("长颈鹿", "斑马", "大象"), ("红绿灯", "路灯", "霓虹灯"),
    ("风筝", "气球", "风车"), ("西瓜", "哈密瓜", "葡萄"), ("火山", "地震", "台风"),
    ("海豚", "鲸鱼", "鲨鱼"), ("螃蟹", "龙虾", "扇贝"), ("帐篷", "蒙古包", "房车"),
    ("热气球", "飞机", "滑翔伞"), ("望远镜", "显微镜", "放大镜"), ("闹钟", "手表", "日历"),
    ("灯塔", "信号塔", "电视塔"), ("大熊猫", "考拉", "浣熊"), ("仙人掌", "竹子", "荷花"),
    ("积木", "拼图", "魔方"), ("滑板", "溜冰鞋", "冲浪板"), ("机器人", "人工智能", "计算器"),
    ("扫把", "拖把", "吸尘器"), ("牙刷", "梳子", "毛巾"), ("三明治", "汉堡", "热狗"),
    ("雪花", "雨滴", "露珠"), ("葫芦", "南瓜", "西瓜"), ("磁铁", "电池", "遥控器"),
    ("口琴", "笛子", "小提琴"), ("树屋", "城堡", "帐篷"), ("医生", "护士", "药剂师"),
    ("老师", "教练", "导游"), ("图书馆", "书店", "博物馆"), ("电影院", "剧院", "音乐厅"),
    ("手机", "平板", "电脑"), ("微信", "短信", "邮件"), ("火车站", "机场", "码头"),
    ("早餐", "午餐", "晚餐"), ("春天", "秋天", "冬天"), ("红色", "橙色", "黄色"),
    ("开心", "兴奋", "激动"), ("草莓", "樱桃", "蓝莓"), ("沙发", "床", "躺椅"),
    # 补充词库：尽量不复用已有词，降低短期内抽到重复题的概率
    ("豆浆", "牛奶", "酸奶"), ("铅笔", "橡皮", "直尺"), ("橡树", "柳树", "枫树"),
    ("麻雀", "燕子", "喜鹊"), ("火箭", "卫星", "飞船"), ("沙漠", "草原", "森林"),
    ("豆浆机", "榨汁机", "破壁机"), ("拖鞋", "凉鞋", "棉鞋"), ("望远镜片", "镜头", "滤镜"),
    ("包子铺", "面馆", "烧烤摊"), ("打工", "上学", "创业"), ("游泳池", "跳水池", "温泉池"),
    ("围棋盘", "棋盘", "沙盘"), ("山泉", "井水", "自来水"), ("护手霜", "洗面奶", "防晒霜"),
    ("投影仪", "幻灯机", "显示器"), ("演唱会", "音乐节", "livehouse"),
    ("出租车", "网约车", "顺风车"), ("火锅店", "烤肉店", "自助餐"), ("跑步", "骑行", "游泳"),
    ("雨林", "湿地", "沼泽"), ("冰箱", "冷柜", "冰桶"), ("烤箱手套", "隔热垫", "围裙"),
    ("橙汁", "苹果汁", "葡萄汁"), ("月季", "牡丹", "梅花"), ("木马", "秋千", "滑梯"),
    ("单反", "微单", "拍立得"), ("蓝牙耳机", "有线耳机", "头戴耳机"), ("朋友圈", "空间", "微博"),
    ("话剧", "相声", "脱口秀"), ("咖啡豆", "茶叶", "可可粉"), ("电饭煲", "高压锅", "砂锅"),
    # 热梗与生活场景扩充：更贴近群聊、便于互相描述
    ("显眼包", "社牛", "社恐"), ("躺平", "摆烂", "内卷"), ("破防", "上头", "无语"),
    ("周报", "日报", "月报"), ("摸鱼", "划水", "带薪如厕"), ("甲方", "乙方", "外包"),
    ("奶茶", "咖啡", "能量饮料"), ("外卖", "快递", "跑腿"), ("早八", "晚自习", "加班"),
    ("排位", "匹配", "人机"), ("抽卡", "保底", "十连"), ("剧本杀", "密室", "桌游"),
    ("食堂", "小卖部", "外卖柜"), ("宿舍", "教室", "图书馆"), ("军训", "体测", "期末周"),
    ("程序员", "产品经理", "测试"), ("服务器", "路由器", "交换机"), ("充电宝", "数据线", "充电头"),
    ("猫砂", "猫粮", "猫抓板"), ("遛狗", "铲屎", "撸猫"), ("共享单车", "公交", "步行"),
    ("短视频", "直播", "播客"), ("演唱会", "音乐节", "livehouse"), ("火锅", "烤肉", "自助餐"),
)
WORD_PAIRS = tuple((a, b) for group in _WORD_GROUPS for i, a in enumerate(group) for b in group[i + 1:])
MIN_PLAYERS, MAX_PLAYERS = 3, 10
TWO_UNDERCOVERS_MIN_PLAYERS = 7
LOBBY_SECONDS, SPEECH_SECONDS, VOTE_SECONDS = 1200, 90, 30
TIE_SPEECH_SECONDS, TIE_VOTE_SECONDS, MAX_ROUNDS = 30, 30, 12
TURN_START_SECONDS, TURN_SECONDS = 10, 30
SPEECH_PHASES = {"speaking", "tie_speaking"}
VOTE_PHASES = {"voting", "tie_voting"}


class UndercoverGame(Base):
    __tablename__ = "group_undercover_sessions"
    id = Column(PG_UUID(as_uuid=True), primary_key=True, default=uuid4)
    room_id = Column(PG_UUID(as_uuid=True), ForeignKey("group_rooms.id", ondelete="CASCADE"), nullable=False, index=True)
    state = Column(JSONB, nullable=False)
    created_at = Column(DateTime(timezone=True), default=utc_now, nullable=False)
    __table_args__ = (Index("ix_undercover_sessions_room_created", "room_id", "created_at"),)


class UndercoverMatchQueue(Base):
    __tablename__ = "group_undercover_match_queues"
    room_id = Column(PG_UUID(as_uuid=True), ForeignKey("group_rooms.id", ondelete="CASCADE"), primary_key=True)
    phase = Column(String(16), nullable=False, server_default="idle")
    deadline = Column(BigInteger, nullable=False, server_default="0")
    round_id = Column(PG_UUID(as_uuid=True), nullable=True)
    members = Column(JSONB, nullable=False, server_default=text("'[]'::jsonb"))
    continued = Column(JSONB, nullable=False, server_default=text("'[]'::jsonb"))
    __table_args__ = (Index("ix_undercover_match_due", "deadline", postgresql_where=text("deadline > 0")),)


class MatchAction(BaseModel):
    action: Literal["join", "continue", "leave"]
    round_id: UUID | None = None


class GameAction(BaseModel):
    action: Literal["create", "join", "leave", "start", "typing", "speak", "vote", "discuss", "end"]
    mode: Literal["free", "turns"] = "free"
    turn: str | None = Field(default=None, max_length=40)
    game_id: UUID | None = None
    creation_id: UUID | None = None
    round: int | None = Field(default=None, ge=1, le=MAX_ROUNDS)
    text: str = Field(default="", max_length=100)
    target: UUID | None = None


def _spies(state: dict) -> list:
    spies = state.get("undercovers")
    if spies:
        return list(spies)
    single = state.get("undercover")
    return [single] if single else []


def _spy_count(players: int) -> int:
    return 2 if players >= TWO_UNDERCOVERS_MIN_PLAYERS else 1


def _spy_win(state: dict) -> bool:
    alive_spies = [uid for uid in _spies(state) if uid in state["alive"]]
    civilian_count = len(state["alive"]) - len(alive_spies)
    # At 2 vs 2 a secret ballot can still eliminate a spy. At 1 vs 1
    # self-voting is prohibited and another vote cannot break the tie.
    return bool(alive_spies) and (len(alive_spies) > civilian_count or
                                 len(alive_spies) == civilian_count == 1)


def _new_speech(state: dict, now: int, *, tie=False) -> None:
    state["phase"] = "tie_speaking" if tie else "speaking"
    if not tie:
        state["round"] += 1
        state["history"].append({"round": state["round"], "speeches": {}, "counts": {}})
        state.pop("tie_candidates", None)
    order = state.get("seat_order") or state["alive"]
    state["turn_order"] = [uid for uid in order if uid in state["alive"]]
    state["turn_index"] = 0
    state["speeches"], state["votes"], state["discussion"] = {}, {}, []
    _set_speech_deadline(state, now)


def _finish(state: dict, winner: str, reason: str) -> None:
    state.update(phase="finished", winner=winner, reason=reason, deadline=None, votes={})


def _record_vote(state: dict, now: int, *, tie=False) -> None:
    counts = Counter(state["votes"].values())
    highest = max(counts.values(), default=0)
    leaders = [uid for uid, count in counts.items() if count == highest]
    history = state["history"][-1]
    # Store the outcome and aggregates only. Individual ballots are needed
    # in the active round, never in the permanent replay.
    history["tie_counts" if tie else "counts"] = dict(counts)
    if len(leaders) > 1 and not tie:
        state["tie_candidates"] = leaders
        state["turn_order"], state["turn_index"] = leaders, 0
        state["phase"] = "tie_speaking"
        state["speeches"], state["votes"], state["discussion"] = {}, {}, []
        _set_speech_deadline(state, now)
        history["tie_candidates"] = leaders
        return
    # A tied run-off or no valid ballots means no elimination. Never break
    # ties by request order; a fast vote should not eliminate anyone.
    eliminated = leaders[0] if len(leaders) == 1 else None
    history["eliminated"] = eliminated
    if not eliminated:
        history["no_elimination_reason"] = "tie" if leaders else "no_votes"
    if eliminated:
        state["alive"] = [uid for uid in state["alive"] if uid != eliminated]
    alive_spies = [uid for uid in _spies(state) if uid in state["alive"]]
    if not alive_spies:
        _finish(state, "civilians", "卧底全部被投出")
    elif _spy_win(state):
        _finish(state, "undercover", "卧底已占据人数优势，或进入无法决胜的残局")
    elif state["round"] >= MAX_ROUNDS:
        _finish(state, "undercover", "达到回合上限，卧底未全部出局")
    else:
        _new_speech(state, now)


def _current_speaker(state: dict) -> str | None:
    order = state.get("turn_order", [])
    index = state.get("turn_index", 0)
    if state.get("mode") == "turns" and state.get("phase") in SPEECH_PHASES and index < len(order):
        return order[index]
    return None


def _turn_key(state: dict) -> str:
    return f"{state['round']}:{state['phase']}:{state.get('turn_index', 0)}"


def _set_speech_deadline(state: dict, now: int) -> None:
    if state.get("mode") == "turns":
        state.update(deadline=now + TURN_START_SECONDS, turn_ends_at=now + TURN_SECONDS, turn_started=False)
    else:
        state.update(deadline=now + (TIE_SPEECH_SECONDS if state["phase"] == "tie_speaking" else SPEECH_SECONDS),
                     turn_ends_at=None, turn_started=False)


def _start_voting(state: dict, now: int) -> None:
    tie = state["phase"] == "tie_speaking"
    state["history"][-1]["tie_speeches" if tie else "speeches"] = dict(state["speeches"])
    alive_spies = [uid for uid in _spies(state) if uid in state["alive"]]
    if not alive_spies:
        _finish(state, "civilians", "卧底因发言超时出局")
    elif _spy_win(state):
        _finish(state, "undercover", "剩余玩家不足以继续投票")
    else:
        state.update(phase="tie_voting" if tie else "voting",
                     deadline=now + (TIE_VOTE_SECONDS if tie else VOTE_SECONDS), votes={}, discussion=[])


def _next_turn(state: dict, now: int) -> None:
    order = state["turn_order"]
    position = state["turn_index"] + 1
    while position < len(order) and order[position] not in state["alive"]:
        position += 1
    state["turn_index"] = position
    if position < len(order):
        _set_speech_deadline(state, now)
    else:
        _start_voting(state, now)


def _advance(state: dict, now: int) -> bool:
    advanced = False
    while (deadline := state.get("deadline")) and now >= deadline:
        phase = state["phase"]
        if phase == "lobby":
            _finish(state, "cancelled", "开局等待超时")
        elif phase in SPEECH_PHASES:
            speaker = _current_speaker(state)
            if speaker is not None:
                state["alive"].remove(speaker)
                state["history"][-1].setdefault("timed_out", []).append(speaker)
                _next_turn(state, deadline)
            else:
                _start_voting(state, deadline)
        elif phase in VOTE_PHASES:
            _record_vote(state, deadline, tie=phase == "tie_voting")
        else:
            break
        advanced = True
    return advanced


_VISIBLE_ROUND_KEYS = (
    "round", "speeches", "counts", "timed_out", "eliminated",
    "tie_candidates", "tie_speeches", "tie_counts", "no_elimination_reason",
)


def _history_view(state: dict) -> list[dict]:
    # Allowlist even for games saved by the old server and for room admins.
    return [{key: entry[key] for key in _VISIBLE_ROUND_KEYS if key in entry}
            for entry in state.get("history", [])]


def _view(state: dict, viewer: str, now: int, *, can_manage=False) -> dict:
    player_limits = {
        "min_players": MIN_PLAYERS,
        "max_players": MAX_PLAYERS,
        "two_undercovers_min_players": TWO_UNDERCOVERS_MIN_PLAYERS,
    }
    if not state:
        return {"phase": "idle", "server_time": now, **player_limits}
    players, phase = state["players"], state["phase"]
    words, assigned = state.get("words"), None
    if words and viewer in state["alive"] and phase not in {"lobby", "finished"}:
        assigned = words[1] if viewer in _spies(state) else words[0]
    current = _current_speaker(state)
    eligible = viewer in state["alive"] and viewer in state.get("turn_order", [])
    can_speak = phase in SPEECH_PHASES and eligible and viewer not in state.get("speeches", {}) and (current is None or current == viewer)
    reveal = phase == "finished" and words and state.get("winner") != "cancelled"
    votes = state.get("votes", {}) if phase in VOTE_PHASES else {}
    # Seat order, not submission order. Do not expose a candidate, even for
    # the caller's own ballot. Released Android clients still check my_vote
    # for a non-null receipt, so give them a fixed non-player value.
    voters = [uid for uid in (state.get("seat_order") or players) if uid in votes]
    return {
        "id": state["id"], "phase": phase, "round": state["round"], "viewer_id": viewer,
        **player_limits, "server_time": now, "deadline": state.get("deadline"),
        "mode": state.get("mode", "free"), "turn": _turn_key(state),
        "turn_started": bool(state.get("turn_started")), "turn_ends_at": state.get("turn_ends_at"),
        "can_speak": can_speak, "discussion": state.get("discussion", []),
        "vote_targets": [uid for uid in state["alive"] if uid != viewer and (phase != "tie_voting" or uid in state.get("tie_candidates", state["alive"]))],
        "current_speaker": current, "players": [{"id": uid, "name": name, "alive": uid in state["alive"]} for uid, name in players.items()],
        "joined": viewer in players, "is_host": state["host"] == viewer, "can_manage": can_manage or state["host"] == viewer,
        "alive": viewer in state["alive"], "my_word": assigned, "has_voted": viewer in votes,
        "my_vote": "anonymous" if viewer in votes else None,
        "spoke": viewer in state.get("speeches", {}), "vote_count": len(voters), "voted_ids": voters,
        "speeches": [{"id": uid, "text": value} for uid, value in state.get("speeches", {}).items()],
        "history": _history_view(state), "winner": state.get("winner"), "reason": state.get("reason"),
        "solution": {"civilian": words[0], "undercover_word": words[1],
                     "undercover_id": (_spies(state) or [None])[0], "undercover_ids": _spies(state)} if reveal else None,
    }


async def _load(db, room_id: UUID, game_id: UUID | None = None, *, lock=False):
    q = select(UndercoverGame).where(UndercoverGame.room_id == room_id)
    if game_id:
        q = q.where(UndercoverGame.id == game_id)
    q = q.order_by(UndercoverGame.created_at.desc()).limit(1)
    if lock:
        q = q.with_for_update().execution_options(populate_existing=True)
    return await db.scalar(q)


async def _publish(db, room_id: UUID) -> None:
    from app.routers.chat import push_group_event
    try:
        public = await db.scalar(select(GroupRoom.is_public).where(GroupRoom.id == room_id))
        await push_group_event(db, room_id, bool(public), {"type": "undercover_update", "room_id": str(room_id)})
    except Exception:
        pass


async def _pick_words(db: AsyncSession) -> tuple[str, str]:
    await db.execute(text("SELECT pg_advisory_xact_lock(hashtextextended('undercover-word-pool', 0))"))
    await db.execute(text("DELETE FROM undercover_word_uses WHERE used_at < now() - interval '30 minutes'"))
    used = set((await db.execute(text("SELECT word FROM undercover_word_uses WHERE used_at >= now() - interval '30 minutes'"))).scalars().all())
    candidates = [pair for pair in WORD_PAIRS if pair[0] not in used and pair[1] not in used]
    first, second = choice(candidates or list(WORD_PAIRS))
    await db.execute(text("INSERT INTO undercover_word_uses(word, used_at) VALUES (:a, now()), (:b, now()) ON CONFLICT (word) DO UPDATE SET used_at=excluded.used_at"), {"a": first, "b": second})
    return (second, first) if randbelow(2) else (first, second)


async def _deal_game(db: AsyncSession, state: dict, now: int) -> None:
    """Use exactly the same word, role, and first-turn rules for both modes."""
    state["words"] = await _pick_words(db)
    state["alive"] = list(state["players"])
    state["seat_order"] = list(state["alive"])
    state["undercovers"] = sample(state["alive"], _spy_count(len(state["alive"])))
    state["undercover"] = state["undercovers"][0]
    _new_speech(state, now)


def _public_text(state: dict, player: str, value: str) -> str:
    clue = " ".join(value.split())
    word = state["words"][1 if player in _spies(state) else 0]
    if not clue or normalize("NFKC", word).casefold().replace(" ", "") in normalize("NFKC", clue).casefold().replace(" ", ""):
        raise HTTPException(400, "请用自己的话描述，避免直接写出你拿到的词")
    blocked, _, cleaned = sensitive_filter.scan(clue)
    if blocked or not cleaned.strip():
        raise HTTPException(400, "这条描述无法发布")
    return cleaned.strip()


async def advance_expired_games(db: AsyncSession) -> None:
    now = int(time())
    deadline = cast(UndercoverGame.state["deadline"].astext, BigInteger)
    games = (await db.scalars(select(UndercoverGame).where(deadline <= now)
        .order_by(deadline).limit(32).with_for_update(skip_locked=True))).all()
    rooms = set()
    for game in games:
        if _advance(game.state, now):
            flag_modified(game, "state")
            rooms.add(game.room_id)
    if rooms:
        await db.commit()
        for room_id in rooms:
            await _publish(db, room_id)


@router.get("/reminders")
async def game_reminders(room_id: UUID, response: Response, user: User = Depends(get_current_active_user),
                         db: AsyncSession = Depends(get_db)):
    await _viewer(room_id, response, db, user)
    viewer = str(user.id)
    games = (await db.scalars(select(UndercoverGame).where(
        UndercoverGame.room_id == room_id, UndercoverGame.state["players"].has_key(viewer),
        UndercoverGame.state["phase"].astext.in_(SPEECH_PHASES | VOTE_PHASES),
    ).order_by(UndercoverGame.created_at.desc()))).all()
    reminders = []
    now = int(time())
    for game in games:
        state = game.state
        if state["deadline"] <= now or viewer not in state["alive"]:
            continue
        if _current_speaker(state) == viewer:
            reminders.append({"game_id": str(game.id), "turn": _turn_key(state), "kind": "speak", "deadline": state["deadline"], "server_time": now})
        elif state["phase"] in VOTE_PHASES and viewer not in state["votes"]:
            reminders.append({"game_id": str(game.id), "turn": _turn_key(state), "kind": "vote", "deadline": state["deadline"], "server_time": now})
    return reminders


async def _active_games(db: AsyncSession, room_id: UUID, now: int):
    return (await db.scalars(select(UndercoverGame).where(
        UndercoverGame.room_id == room_id,
        UndercoverGame.state["phase"].astext.in_({"lobby"} | SPEECH_PHASES | VOTE_PHASES),
        cast(UndercoverGame.state["deadline"].astext, BigInteger) > now,
    ).order_by(UndercoverGame.created_at.desc(), UndercoverGame.id.desc()))).all()


def _history_day(now: datetime) -> tuple[datetime, datetime]:
    start = datetime.combine(now.astimezone(SITE_TZ).date(), day_time.min, tzinfo=SITE_TZ)
    return start, start + timedelta(days=1)


@router.get("/history")
async def today_history(room_id: UUID, response: Response, page: int = Query(1, ge=1, le=1000),
                        user: User = Depends(get_current_active_user), db: AsyncSession = Depends(get_db)):
    await _viewer(room_id, response, db, user)
    start, end = _history_day(utc_now())
    size = 12
    sessions = (await db.scalars(select(UndercoverGame).where(
        UndercoverGame.room_id == room_id,
        UndercoverGame.created_at >= start,
        UndercoverGame.created_at < end,
        UndercoverGame.state["phase"].astext == "finished",
        cast(UndercoverGame.state["round"].astext, BigInteger) > 0,
    ).order_by(UndercoverGame.created_at.desc(), UndercoverGame.id.desc())
      .offset((page - 1) * size).limit(size + 1))).all()
    return {
        "date": start.date().isoformat(), "page": page, "has_more": len(sessions) > size,
        "items": [{
            "id": str(entry.id), "created_at": format_utc_iso(entry.created_at),
            "mode": entry.state.get("mode", "free"), "round": entry.state["round"],
            "winner": entry.state.get("winner"), "reason": entry.state.get("reason"),
            "players": [{"id": uid, "name": name, "alive": uid in entry.state["alive"]}
                        for uid, name in entry.state["players"].items()],
        } for entry in sessions[:size]],
    }


async def _award_speech_exp(db, member, clue: str) -> int:
    # Same daily quota, heat, @ and buffer/DB fallback as an ordinary group
    # message. This game does not create another chat message to count twice.
    from app.routers.chat import award_group_exp
    result = await award_group_exp(db, member, clue)
    return int(result.get("gain", 0))


@router.get("/state")
async def get_state(room_id: UUID, response: Response, game_id: UUID | None = Query(None), user: User = Depends(get_current_active_user), db: AsyncSession = Depends(get_db)):
    member = await _viewer(room_id, response, db, user)
    now, viewer = int(time()), str(user.id)
    sessions = await _active_games(db, room_id, now)
    if game_id is None:
        entry = next((session for session in sessions if viewer in session.state["players"]), None)
        entry = entry or (sessions[0] if sessions else await _load(db, room_id))
    else:
        entry = next((session for session in sessions if session.id == game_id), None)
        entry = entry or await _load(db, room_id, game_id)
    state = entry.state if entry else {}
    if state.get("deadline") and now >= state["deadline"]:
        entry = await _load(db, room_id, entry.id, lock=True)
        state = entry.state if entry else {}
        now = int(time())
        if _advance(state, now):
            flag_modified(entry, "state")
            await db.commit()
            await _publish(db, room_id)
    result = _view(state, viewer, now, can_manage=member.role in {"owner", "admin"})
    result["active_games"] = [
        {"id": str(session.id), "phase": session.state["phase"],
         "players": len(session.state["players"]), "round": session.state["round"],
         "mode": session.state.get("mode", "free"), "joined": viewer in session.state["players"],
         "host": session.state["players"].get(session.state["host"], "群友")}
        for session in sessions
    ]
    return result


@router.post("/action")
async def change_game(room_id: UUID, payload: GameAction, response: Response, user: User = Depends(get_current_active_user), db: AsyncSession = Depends(get_db)):
    member = await _viewer(room_id, response, db, user)
    if user.is_bot:
        raise HTTPException(403, "群内 AI 不参与卧底游戏")
    now, player, name = int(time()), str(user.id), user.nickname or user.username
    speech_exp_gain = None
    if payload.action == "create":
        # Scope retries to the creator. Other players can create independent games.
        await db.execute(text("SELECT pg_advisory_xact_lock(hashtextextended(:key, 0))"),
                         {"key": f"undercover-create:{room_id}:{player}"})
        now = int(time())
        previous = select(UndercoverGame).where(
            UndercoverGame.room_id == room_id,
        )
        if payload.creation_id is not None:
            previous = previous.where(
                UndercoverGame.state["creator"].astext == player,
                UndercoverGame.state["creation_id"].astext == str(payload.creation_id),
            )
        else:
            previous = previous.where(
                UndercoverGame.state["host"].astext == player,
                UndercoverGame.state["phase"].astext == "lobby",
                cast(UndercoverGame.state["deadline"].astext, BigInteger) > now,
            )
        entry = await db.scalar(previous.order_by(UndercoverGame.created_at.desc()).limit(1).with_for_update())
        if entry:
            state = entry.state
        else:
            entry = UndercoverGame(id=uuid4(), room_id=room_id)
            state = {"id": str(entry.id), "host": player, "phase": "lobby", "round": 0, "mode": payload.mode,
                     "players": {player: name}, "alive": [], "history": [], "deadline": now + LOBBY_SECONDS}
            if payload.creation_id is not None:
                state["creation_id"] = str(payload.creation_id)
                state["creator"] = player
            db.add(entry)
    else:
        entry = await _load(db, room_id, payload.game_id, lock=True)
        if not entry:
            raise HTTPException(404, "这局游戏不存在")
        now = int(time())
        state = entry.state
        if _advance(state, now):
            flag_modified(entry, "state")
            await db.commit()
            await _publish(db, room_id)
            raise HTTPException(409, "游戏已进入下一阶段，请按最新状态操作")
        if str(payload.game_id) != state.get("id"):
            raise HTTPException(409, "游戏已更新，请刷新")
        action, can_manage = payload.action, member.role in {"owner", "admin"} or state["host"] == player
        if action in {"start", "end"} and not can_manage:
            raise HTTPException(403, "仅房主或群管理员可操作")
        if action == "join" and state["phase"] == "lobby":
            if len(state["players"]) >= MAX_PLAYERS: raise HTTPException(409, "本局人数已满")
            state["players"][player] = name
        elif action == "leave" and state["phase"] == "lobby":
            state["players"].pop(player, None)
            if player == state["host"] and state["players"]: state["host"] = next(iter(state["players"]))
            if not state["players"]: _finish(state, "cancelled", "所有玩家已离开")
        elif action == "start" and state["phase"] == "lobby":
            if len(state["players"]) < MIN_PLAYERS: raise HTTPException(409, f"至少需要 {MIN_PLAYERS} 名玩家")
            await _deal_game(db, state, now)
        elif action == "end" and state["phase"] not in {"finished", "idle"}:
            _finish(state, "cancelled", "房主结束了本局")
        elif action in {"typing", "speak", "vote", "discuss"}:
            if payload.round != state["round"] or player not in state["alive"]:
                raise HTTPException(409, "当前不能进行此操作")
            if (payload.turn is not None or action in {"speak", "vote"}) and payload.turn != _turn_key(state):
                raise HTTPException(409, "游戏已进入下一阶段")
            phase = state["phase"]
            if action in {"typing", "speak"}:
                if not _view(state, player, now)["can_speak"]:
                    raise HTTPException(409, "当前无法发送描述，请等待本轮发言机会")
                if action == "typing":
                    if state.get("mode") != "turns" or payload.turn is None:
                        raise HTTPException(409, "当前无需记录输入")
                    state["turn_started"] = True
                    state["deadline"] = state["turn_ends_at"]
                else:
                    clue = _public_text(state, player, payload.text)
                    state["speeches"][player] = clue
                    # Only accepted speech in either mode earns experience.
                    # The row lock and stage check guard normal retries.
                    speech_exp_gain = await _award_speech_exp(db, member, clue)
                    if state.get("mode") == "turns":
                        _next_turn(state, now)
                    elif all(uid in state["speeches"] for uid in state["turn_order"] if uid in state["alive"]):
                        _start_voting(state, now)
            elif phase not in VOTE_PHASES:
                raise HTTPException(409, "当前不是投票阶段")
            elif action == "discuss":
                entries = state.setdefault("discussion", [])
                if any(entry["id"] == player and now - entry["ts"] < 2 for entry in entries[-12:]):
                    raise HTTPException(429, "请稍等两秒再发言")
                entries.append({"key": str(uuid4()), "id": player, "text": _public_text(state, player, payload.text), "ts": now})
                state["discussion"] = entries[-40:]
            else:
                target = str(payload.target)
                if target == player or target not in state["alive"] or (phase == "tie_voting" and target not in state.get("tie_candidates", state["alive"])):
                    raise HTTPException(400, "请选择本轮可被投票的其他玩家")
                if player in state["votes"]:
                    raise HTTPException(409, "本轮已投票")
                state["votes"][player] = target
                if len(state["votes"]) == len(state["alive"]):
                    _record_vote(state, now, tie=phase == "tie_voting")
        else:
            raise HTTPException(409, "游戏已进入下一阶段")
    entry.state = state; flag_modified(entry, "state"); await db.commit(); await _publish(db, room_id)
    view = _view(state, player, now, can_manage=member.role in {"owner", "admin"})
    if speech_exp_gain is not None:
        view["speech_exp_gain"] = speech_exp_gain
    return view

def _queue_state(row: UndercoverMatchQueue | None) -> MatchQueue:
    if row is None:
        return MatchQueue()
    return MatchQueue(row.phase, row.deadline, str(row.round_id) if row.round_id else None,
                      tuple(row.members), tuple(row.continued))


def _store_queue(row: UndercoverMatchQueue, queue: MatchQueue) -> None:
    row.phase = queue.phase
    row.deadline = queue.deadline
    row.round_id = UUID(queue.round_id) if queue.round_id else None
    row.members = list(queue.members)
    row.continued = list(queue.continued)


_MATCH_GAME_PHASES = SPEECH_PHASES | VOTE_PHASES


async def _viewer_match_game(db: AsyncSession, room_id: UUID, player: str):
    return (await db.execute(select(UndercoverGame.id, UndercoverGame.state).where(
        UndercoverGame.room_id == room_id,
        UndercoverGame.state["phase"].astext.in_(_MATCH_GAME_PHASES),
        UndercoverGame.state["match_round_id"].astext.is_not(None),
        UndercoverGame.state["players"].has_key(player),
    ).order_by(UndercoverGame.created_at.desc(), UndercoverGame.id.desc()).limit(1))).first()


async def _eligible_match_members(db: AsyncSession, room_id: UUID, requested: tuple[str, ...], now: int):
    if not requested:
        return {}
    ids = [UUID(user_id) for user_id in requested]
    q = select(User.id, User.nickname, User.username).join(GroupMember, GroupMember.user_id == User.id).where(
        GroupMember.room_id == room_id, User.id.in_(ids), User.status == "active",
        User.is_bot.is_(False), User.must_change_password.is_not(True),
        or_(GroupMember.muted_until.is_(None),
            GroupMember.muted_until <= datetime.fromtimestamp(now, timezone.utc)),
    )
    names = {str(uid): nickname or username for uid, nickname, username in (await db.execute(q)).all()}
    if not names:
        return names
    # An eligible member cannot simultaneously be queued and playing another
    # matched game in this room. Existing manually opened lobbies stay independent.
    active_states = (await db.scalars(select(UndercoverGame.state).where(
        UndercoverGame.room_id == room_id,
        UndercoverGame.state["phase"].astext.in_(_MATCH_GAME_PHASES),
        UndercoverGame.state["match_round_id"].astext.is_not(None),
    ))).all()
    for state in active_states:
        for player in state.get("players", {}):
            names.pop(player, None)
    return names


async def _load_match(db: AsyncSession, room_id: UUID, *, lock=False, skip_locked=False):
    q = select(UndercoverMatchQueue).where(UndercoverMatchQueue.room_id == room_id)
    if lock:
        q = q.with_for_update(skip_locked=skip_locked).execution_options(populate_existing=True)
    return await db.scalar(q)


async def _settle_match_event(db: AsyncSession, room_id: UUID, event: MatchEvent | None,
                              names: dict[str, str], now: int):
    if event is None:
        return None
    if event.phase == "retry":
        return event, None
    game_id = uuid4()
    state = {
        "id": str(game_id), "host": event.members[0], "phase": "lobby", "round": 0, "mode": "free",
        "players": {member: names[member] for member in event.members},
        "alive": [], "history": [], "match_round_id": event.round_id,
    }
    await _deal_game(db, state, now)
    db.add(UndercoverGame(id=game_id, room_id=room_id, state=state))
    # State and game commit together. A waiting duplicate only sees the queue
    # after it is cleared and the game is visible to legitimate participants.
    await db.flush()
    return event, game_id


async def _publish_match(db: AsyncSession, room_id: UUID, notices=()):
    from app.routers.chat import push_group_event
    from app.services.ws_manager import ws_manager
    payload = {"room_id": str(room_id)}
    try:
        # Membership is required for /match; a public-page visitor needs no event.
        await push_group_event(db, room_id, False, {"type": "undercover_match_updated", **payload})
    except Exception:
        pass  # authenticated status snapshots are still available
    for event, game_id in notices:
        try:
            await ws_manager.send_to_users(
                {"type": "undercover_match_notice", **payload, "phase": event.phase,
                 "round_id": event.round_id, "game_id": str(game_id) if game_id else None},
                event.members,
            )
        except Exception:
            pass
        if game_id:
            await _publish(db, room_id)


def _match_view(queue: MatchQueue, player: str, now: int, matched=None):
    if matched:
        game_id, state = matched
        return {"phase": "matched", "count": len(state["players"]), "target": MATCH_TARGET, "min": MATCH_MIN,
                "remaining_seconds": max(0, state["deadline"] - now), "joined": True,
                "game_id": str(game_id), "round_id": state["match_round_id"], "confirmed": False}
    return {"phase": queue.phase, "count": len(queue.members), "target": MATCH_TARGET, "min": MATCH_MIN,
            "remaining_seconds": max(0, queue.deadline - now), "joined": player in queue.members,
            "game_id": None, "round_id": queue.round_id, "confirmed": player in queue.continued}


async def _settle_queue(db: AsyncSession, row: UndercoverMatchQueue, now: int,
                        names: dict[str, str] | None = None):
    """Called only after SELECT .. FOR UPDATE. Return private notices after commit."""
    before = _queue_state(row)
    if names is None:
        names = await _eligible_match_members(db, row.room_id, before.members, now)
    queue, event = advance_match(before, now, set(names), str(uuid4()))
    if queue != before:
        _store_queue(row, queue)
    notice = await _settle_match_event(db, row.room_id, event, names, now)
    return queue, notice


@router.get("/match")
async def match_status(room_id: UUID, response: Response,
                       user: User = Depends(get_current_active_user), db: AsyncSession = Depends(get_db)):
    await _viewer(room_id, response, db, user)
    player = str(user.id)
    now = int(time())
    row = await _load_match(db, room_id)
    # Polling can also settle a due row if a deployment deliberately disables
    # its scheduler. Ordinary reads do not take a lock or write anything.
    if row and row.deadline and row.deadline <= now:
        row = await _load_match(db, room_id, lock=True)
        if row and row.deadline and row.deadline <= (now := int(time())):
            _, notice = await _settle_queue(db, row, now)
            queue = _queue_state(row)
            result = _match_view(queue, player, now, await _viewer_match_game(db, room_id, player))
            await db.commit()
            await _publish_match(db, room_id, [notice] if notice else [])
            return result
    return _match_view(_queue_state(row), player, now, await _viewer_match_game(db, room_id, player))


@router.post("/match")
async def change_match(room_id: UUID, payload: MatchAction, response: Response,
                       user: User = Depends(get_current_active_user), db: AsyncSession = Depends(get_db)):
    member = await _viewer(room_id, response, db, user)
    if user.is_bot:
        raise HTTPException(403, "群内 AI 不参与卧底游戏")
    player = str(user.id)
    if payload.action == "join" and member.muted_until is not None and member.muted_until > utc_now():
        raise HTTPException(403, "当前禁言中，暂不能加入匹配")
    if payload.action == "join":
        await db.execute(pg_insert(UndercoverMatchQueue).values(room_id=room_id).on_conflict_do_nothing(
            index_elements=[UndercoverMatchQueue.room_id]))
    row = await _load_match(db, room_id, lock=True)
    now = int(time())
    if row is None:
        return _match_view(MatchQueue(), player, now, await _viewer_match_game(db, room_id, player))

    before = _queue_state(row)
    requested = tuple(dict.fromkeys(before.members + ((player,) if payload.action == "join" else ())))
    names = await _eligible_match_members(db, room_id, requested, now)
    queue, notice = await _settle_queue(db, row, now, names)
    notices = [notice] if notice else []
    matched = await _viewer_match_game(db, room_id, player)
    failure = None
    if not matched:
        if payload.round_id and queue.round_id != str(payload.round_id) and payload.action == "continue":
            failure = HTTPException(409, "匹配轮次已更新，请查看最新状态")
        elif payload.action == "join":
            if player not in names:
                failure = HTTPException(403, "当前没有加入匹配的权限")
            elif len(queue.members) >= MATCH_TARGET and player not in queue.members:
                failure = HTTPException(409, "当前队列已满，请稍候刷新")
            else:
                joined_queue = enqueue(queue, player, now, str(uuid4()))
                if joined_queue != queue:
                    _store_queue(row, joined_queue)
                    queue, start_notice = await _settle_queue(db, row, now, names)
                    if start_notice:
                        notices.append(start_notice)
                        matched = await _viewer_match_game(db, room_id, player)
        elif payload.action == "leave":
            # Honor exit even if a 10-second prompt crossed into the new
            # search. We never withdraw a player already seated in a game.
            left_queue = withdraw(queue, player)
            if left_queue != queue:
                _store_queue(row, left_queue)
                queue = left_queue
        else:
            continuing = confirm_retry(queue, player)
            if continuing != queue:
                _store_queue(row, continuing)
                queue = continuing

    result = _match_view(queue, player, now, matched)
    changed = queue != before or bool(notices)
    # A no-op join may still have provisioned the row. Commit releases locks
    # before notifying clients. A stale button must not discard a due transition.
    await db.commit()
    if changed:
        await _publish_match(db, room_id, notices)
    if failure:
        raise failure
    return result


async def advance_expired_matches(db: AsyncSession) -> None:
    """The same locked transition is run even when nobody has the panel open."""
    now = int(time())
    rooms = (await db.scalars(select(UndercoverMatchQueue.room_id).where(
        UndercoverMatchQueue.deadline > 0, UndercoverMatchQueue.deadline <= now,
    ).order_by(UndercoverMatchQueue.deadline).limit(32))).all()
    for room_id in rooms:
        row = await _load_match(db, room_id, lock=True, skip_locked=True)
        now = int(time())
        if row and 0 < row.deadline <= now:
            _, notice = await _settle_queue(db, row, now)
            await db.commit()
            await _publish_match(db, room_id, [notice] if notice else [])
        else:
            # No pending writes; release locks if the checked row is no longer due.
            await db.rollback()
