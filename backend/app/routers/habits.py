from datetime import date, datetime, timedelta
from io import BytesIO
from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, Response, UploadFile
from PIL import Image, ImageOps, UnidentifiedImageError
from sqlalchemy import and_, case, delete, func, or_, select, tuple_
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession
from starlette.concurrency import run_in_threadpool

from app.core.database import get_db
from app.core.timezone import SITE_TZ, utc_now
from app.models.habit import HabitCheckin, HabitComment, HabitFollow, HabitGoal, HabitImage, HabitLike
from app.models.user import User
from app.routers.deps import get_current_user
from app.schemas.habit import (
    CommentCreate, CommentView, EntryView, FollowView, GoalCreate, GoalUpdate, GoalView,
    HabitUserView, LikeView, PersonalGoalView, RankView,
)
from app.services.checkin_rewards import credit_daily_task
from app.services.habit_calendar import monday, month_bounds, month_row, personal_progress, plan_at, set_plan, site_day
from app.services.sensitive_service import sensitive_filter

router = APIRouter(prefix="/habits", tags=["自律打卡"])
Db = Annotated[AsyncSession, Depends(get_db)]
Offset = Annotated[int, Query(ge=0)]
Limit = Annotated[int, Query(ge=1, le=100)]
_DISABLED = ("banned", "deactivated", "deleting")
_MAX_IMAGE_BYTES = 5 * 1024 * 1024


async def _habit_user(user: Annotated[User, Depends(get_current_user)]) -> User:
    if user.status == "deleting" or user.is_bot:
        raise HTTPException(403, "该账号不可使用自律打卡")
    return user


Viewer = Annotated[User, Depends(_habit_user)]


def _today() -> date:
    return utc_now().astimezone(SITE_TZ).date()


def _clean(text: str) -> str:
    if "\x00" in text:
        raise HTTPException(400, "文本包含无效字符")
    blocked, _, cleaned = sensitive_filter.scan(text)
    if blocked:
        raise HTTPException(400, "文本包含违规内容")
    return cleaned


def _visible_user():
    return and_(User.status.not_in(_DISABLED), User.is_bot.is_(False))


def _public_goal():
    return and_(HabitGoal.visibility == "public", _visible_user())


def _readable_checkin(viewer_id: UUID):
    return or_(
        HabitGoal.owner_id == viewer_id,
        and_(_public_goal(), HabitCheckin.is_public.is_(True)),
    )


def _stats(goal: HabitGoal, today: date, *, public: bool) -> tuple[int, int, bool]:
    if public:
        last, streak, longest = goal.public_last_date, goal.public_streak, goal.public_longest_streak
    else:
        last, streak, longest = goal.last_date, goal.streak, goal.longest_streak
    return streak if last in (today, today - timedelta(days=1)) else 0, longest, last == today


def _record_day(goal: HabitGoal, today: date, *, public: bool) -> None:
    yesterday = today - timedelta(days=1)
    goal.streak = goal.streak + 1 if goal.last_date == yesterday else 1
    goal.longest_streak = max(goal.longest_streak, goal.streak)
    goal.last_date = today
    if public:
        goal.public_streak = goal.public_streak + 1 if goal.public_last_date == yesterday else 1
        goal.public_longest_streak = max(goal.public_longest_streak, goal.public_streak)
        goal.public_last_date = today


def _user_view(user: User) -> HabitUserView:
    return HabitUserView(id=user.id, username=user.username, nickname=user.nickname, avatar_url=user.avatar_url)


def _goal_view(goal: HabitGoal, owner: User, following: bool, today: date, *, public: bool) -> GoalView:
    current, longest, done = _stats(goal, today, public=public)
    return GoalView(
        id=goal.id, owner=_user_view(owner), title=goal.title, description=goal.description,
        visibility=goal.visibility, current_streak=current, longest_streak=longest,
        checked_in_today=done, is_following=following, created_at=goal.created_at,
    )


def _following(viewer_id: UUID):
    return select(HabitFollow.goal_id).where(
        HabitFollow.goal_id == HabitGoal.id, HabitFollow.user_id == viewer_id,
    ).exists()


def _liked(viewer_id: UUID):
    return select(HabitLike.checkin_id).where(
        HabitLike.checkin_id == HabitCheckin.id, HabitLike.user_id == viewer_id,
    ).exists()


def _like_count():
    return select(func.count()).select_from(HabitLike).where(
        HabitLike.checkin_id == HabitCheckin.id,
    ).correlate(HabitCheckin).scalar_subquery()


def _comment_count():
    return select(func.count()).select_from(HabitComment).join(User, User.id == HabitComment.author_id).where(
        HabitComment.checkin_id == HabitCheckin.id, _visible_user(),
    ).correlate(HabitCheckin).scalar_subquery()


def _comment_view(comment: HabitComment, author: User, owner_id: UUID, viewer_id: UUID) -> CommentView:
    return CommentView(
        id=comment.id, author=_user_view(author), content=comment.content,
        can_delete=viewer_id in (comment.author_id, owner_id), created_at=comment.created_at,
    )


async def _owned_goal(goal_id: UUID, viewer_id: UUID, db: AsyncSession) -> HabitGoal:
    goal = await db.scalar(select(HabitGoal).where(
        HabitGoal.id == goal_id, HabitGoal.owner_id == viewer_id,
    ).with_for_update())
    if goal is None:
        raise HTTPException(404, "目标不存在")
    return goal


async def _checkin(checkin_id: UUID, viewer_id: UUID, db: AsyncSession, *, lock: bool = False):
    stmt = (select(HabitCheckin, HabitGoal)
            .join(HabitGoal, HabitGoal.id == HabitCheckin.goal_id)
            .join(User, User.id == HabitGoal.owner_id)
            .where(HabitCheckin.id == checkin_id, _readable_checkin(viewer_id)))
    if lock:
        stmt = stmt.with_for_update(of=HabitGoal)
    row = (await db.execute(stmt)).one_or_none()
    if row is None:
        raise HTTPException(404, "打卡不存在")
    return row


def _encode_image(raw: bytes) -> bytes:
    try:
        with Image.open(BytesIO(raw), formats=("JPEG", "PNG", "WEBP", "GIF")) as source:
            if source.width * source.height > 12_000_000:
                raise HTTPException(400, "图片分辨率过大")
            picture = ImageOps.exif_transpose(source)
            picture.thumbnail((1600, 1600))
            # 重编码为单帧且不保留 EXIF/定位，不按请求声明的 MIME 直接回放原文件。
            mode = "RGBA" if "A" in picture.getbands() or "transparency" in picture.info else "RGB"
            output = BytesIO()
            picture.convert(mode).save(output, format="WEBP", quality=85)
            return output.getvalue()
    except (UnidentifiedImageError, Image.DecompressionBombError, OSError, ValueError, SyntaxError) as exc:
        raise HTTPException(400, "请上传有效的 JPG、PNG、WebP 或 GIF 图片") from exc


async def _personal_goals(db, viewer, *, active_only=False):
    query = (select(HabitGoal).join(User, User.id == HabitGoal.owner_id)
             .where(HabitGoal.owner_id == viewer.id, _visible_user()))
    if active_only:
        query = query.where(HabitGoal.archived.is_(False))
    return (await db.scalars(query.order_by(HabitGoal.created_at.desc(), HabitGoal.id))).all()


async def _records(db, goals, start, end):
    records = {goal.id: {} for goal in goals}
    if records:
        rows = await db.execute(select(HabitCheckin.goal_id, HabitCheckin.checkin_date, HabitCheckin.created_at)
                                .where(HabitCheckin.goal_id.in_(records), HabitCheckin.checkin_date.between(start, end)))
        for goal_id, day, created in rows:
            records[goal_id][day] = day < site_day(created)
    return records


async def _personal_views(db, viewer, goals, today):
    records = await _records(db, goals, monday(today), today)
    return [PersonalGoalView(**_goal_view(goal, viewer, False, today, public=False).model_dump(),
                             **personal_progress(goal, today, records[goal.id])) for goal in goals]


@router.get("/pet-today")
async def pet_today(db: Db, viewer: Viewer):
    today = _today()
    goals = await _personal_goals(db, viewer, active_only=True)
    records = await _records(db, goals, monday(today - timedelta(days=30)), today)
    items = []
    for goal in goals:
        hits = records[goal.id]
        if today in hits or not personal_progress(goal, today, hits)["due_today"]:
            continue
        missed = 0
        for offset in range(1, 31):
            day = today - timedelta(days=offset)
            if day < site_day(goal.created_at) or day in hits or plan_at(goal, day)["archived"]:
                break
            # Evaluate the quota as it stood on that day, excluding subsequent check-ins.
            if personal_progress(goal, day, {d for d in hits if d < day})["due_today"]:
                missed += 1
        items.append({"id": str(goal.id), "title": goal.title, "missed": missed})
    return {"day": today.isoformat(), "items": items}


@router.get("/today")
async def today_progress(db: Db, viewer: Viewer):
    active = await _personal_views(db, viewer, await _personal_goals(db, viewer, active_only=True), _today())
    scheduled = [goal for goal in active if goal.due_today or goal.checked_in_today]
    return {"total": len(scheduled), "completed": sum(goal.checked_in_today for goal in scheduled),
            "active": len(active)}


@router.get("/calendar")
async def calendar_month(db: Db, viewer: Viewer, month: str | None = None):
    today = _today()
    try:
        first = date.fromisoformat(month + "-01") if month else today.replace(day=1)
    except ValueError:
        raise HTTPException(400, "月份格式应为 YYYY-MM")
    if first.year < 2000 or first > today or first.day != 1:
        raise HTTPException(400, "月份超出可查看范围")
    goals = await _personal_goals(db, viewer)
    records = await _records(db, goals, *month_bounds(first))
    rows = [month_row(goal, first, today, records[goal.id]) for goal in goals]
    earliest = min((site_day(goal.created_at) for goal in goals), default=today)
    return {"month": first.strftime("%Y-%m"), "today": today, "earliest": earliest.strftime("%Y-%m"),
            "goals": [row for row in rows if row["days"]]}


@router.get("/goals", response_model=list[PersonalGoalView])
async def my_goals(db: Db, viewer: Viewer):
    return await _personal_views(db, viewer, await _personal_goals(db, viewer), _today())


@router.post("/goals", response_model=PersonalGoalView, status_code=201)
async def create_goal(payload: GoalCreate, db: Db, viewer: Viewer):
    goal = HabitGoal(owner_id=viewer.id, title=_clean(payload.title),
                     description=_clean(payload.description), visibility=payload.visibility, schedule={}, created_at=utc_now())
    set_plan(goal, site_day(goal.created_at), payload)
    db.add(goal)
    await db.commit()
    return (await _personal_views(db, viewer, [goal], _today()))[0]


@router.patch("/goals/{goal_id}", response_model=PersonalGoalView)
async def update_goal(goal_id: UUID, payload: GoalUpdate, db: Db, viewer: Viewer):
    goal = await _owned_goal(goal_id, viewer.id, db)
    set_plan(goal, _today(), payload)
    if payload.title is not None:
        goal.title = _clean(payload.title)
    if payload.description is not None:
        goal.description = _clean(payload.description)
    if payload.visibility is not None:
        goal.visibility = payload.visibility
    await db.commit()
    return (await _personal_views(db, viewer, [goal], _today()))[0]


@router.get("/feed", response_model=list[EntryView])
async def feed(db: Db, viewer: Viewer, scope: Literal["public", "mine", "following"] = "public",
               offset: Offset = 0, limit: Limit = 20, goal_id: UUID | None = None,
               q: Annotated[str, Query(max_length=60)] = "", today_only: bool = False, with_image: bool = False,
               before_at: datetime | None = None, before_id: UUID | None = None):
    # 游标必须使用上一页的完整时间戳和 UUID；旧客户端仍可单独使用 offset。
    if (before_at is None) != (before_id is None) or (before_at is not None and (offset or before_at.tzinfo is None)):
        raise HTTPException(422, "请提供完整的带时区分页游标，不可与偏移量混用")
    today = _today()
    following = _following(viewer.id)
    has_image = select(HabitImage.checkin_id).where(HabitImage.checkin_id == HabitCheckin.id).exists()
    stmt = (select(HabitCheckin, HabitGoal, User, following, has_image, _liked(viewer.id),
                   _like_count(), _comment_count())
            .join(HabitGoal, HabitGoal.id == HabitCheckin.goal_id)
            .join(User, User.id == HabitGoal.owner_id))
    if scope == "mine":
        stmt = stmt.where(HabitGoal.owner_id == viewer.id, _visible_user())
    else:
        stmt = stmt.where(_public_goal(), HabitCheckin.is_public.is_(True))
        if scope == "following":
            stmt = stmt.where(following)
    if goal_id is not None:
        stmt = stmt.where(HabitCheckin.goal_id == goal_id)
    if today_only:
        stmt = stmt.where(HabitCheckin.checkin_date == today)
    if with_image:
        stmt = stmt.where(has_image)
    if term := q.strip():
        stmt = stmt.where(or_(*(field.icontains(term, autoescape=True) for field in (
            HabitGoal.title, HabitCheckin.content, User.nickname, User.username
        ))))
    if before_at is not None:
        stmt = stmt.where(tuple_(HabitCheckin.created_at, HabitCheckin.id) < tuple_(before_at, before_id))
    elif offset:
        stmt = stmt.offset(offset)
    rows = (await db.execute(stmt.order_by(HabitCheckin.created_at.desc(), HabitCheckin.id.desc())
                             .limit(limit))).all()
    return [EntryView(
        id=entry.id, goal=_goal_view(goal, owner, follows, today, public=scope != "mine"),
        checkin_date=entry.checkin_date, content=entry.content, has_image=image, liked=liked,
        is_makeup=entry.checkin_date < site_day(entry.created_at), is_public=entry.is_public,
        like_count=likes, comment_count=comments, created_at=entry.created_at,
    ) for entry, goal, owner, follows, image, liked, likes, comments in rows]


async def _read_image(image: UploadFile | None) -> bytes | None:
    if image is None:
        return None
    raw = await image.read(_MAX_IMAGE_BYTES + 1)
    if len(raw) > _MAX_IMAGE_BYTES:
        raise HTTPException(413, "图片不能超过 5 MiB")
    return await run_in_threadpool(_encode_image, raw)


def _makeup_window(goal: HabitGoal, today: date) -> list[date]:
    if goal.archived:
        return []
    start = site_day(goal.created_at)
    return [day for i in range(1, 8) if (day := today - timedelta(days=i)) >= start
            and not plan_at(goal, day)["archived"]]


@router.get("/goals/{goal_id}/makeup-days")
async def makeup_days(goal_id: UUID, db: Db, viewer: Viewer) -> list[date]:
    goal = await db.scalar(select(HabitGoal).where(HabitGoal.id == goal_id, HabitGoal.owner_id == viewer.id))
    if goal is None:
        raise HTTPException(404, "目标不存在")
    days = _makeup_window(goal, _today())
    recorded = set(await db.scalars(select(HabitCheckin.checkin_date).where(
        HabitCheckin.goal_id == goal.id, HabitCheckin.checkin_date.in_(days))))
    return [day for day in days if day not in recorded]


async def _recount_personal(db: AsyncSession, goal: HabitGoal):
    days = await db.scalars(select(HabitCheckin.checkin_date).where(
        HabitCheckin.goal_id == goal.id).order_by(HabitCheckin.checkin_date))
    previous = None
    streak = longest = 0
    for day in days:
        streak = streak + 1 if previous and day - previous == timedelta(days=1) else 1
        longest = max(longest, streak)
        previous = day
    goal.last_date, goal.streak, goal.longest_streak = previous, streak, longest


@router.post("/goals/{goal_id}/checkins", response_model=EntryView, status_code=201)
async def create_checkin(goal_id: UUID, db: Db, viewer: Viewer,
                         content: Annotated[str, Form(max_length=500)] = "",
                         image: Annotated[UploadFile | None, File()] = None,
                         makeup_date: Annotated[date | None, Form()] = None):
    text = _clean(content.strip())
    image_bytes = await _read_image(image)

    # 目标行锁将同一目标的打卡、连续天数更新及隐私变更串行；唯一约束为最终保障。
    goal = await _owned_goal(goal_id, viewer.id, db)
    now = utc_now()
    today = now.astimezone(SITE_TZ).date()
    if goal.archived:
        raise HTTPException(400, "目标已归档，请先恢复")
    if makeup_date and makeup_date not in _makeup_window(goal, today):
        raise HTTPException(400, "只能补记目标创建后、过去 7 天内的日期")
    day = makeup_date or today
    public = not makeup_date and goal.visibility == "public"
    entry_id = await db.scalar(insert(HabitCheckin).values(
        goal_id=goal.id, checkin_date=day, content=text, is_public=public, created_at=now,
    ).on_conflict_do_nothing(index_elements=[HabitCheckin.goal_id, HabitCheckin.checkin_date]).returning(HabitCheckin.id))
    if entry_id is None:
        raise HTTPException(409, "该日期已打卡" if makeup_date else "今天已打卡")
    if image_bytes is not None:
        db.add(HabitImage(checkin_id=entry_id, data=image_bytes))
    if makeup_date:
        await _recount_personal(db, goal)
    else:
        _record_day(goal, today, public=public)
        await credit_daily_task(db, viewer.id, "habit", today)
    await db.commit()
    return EntryView(
        id=entry_id, goal=_goal_view(goal, viewer, False, today, public=False),
        checkin_date=day, is_makeup=bool(makeup_date), is_public=public,
        content=text, has_image=image_bytes is not None, liked=False,
        like_count=0, comment_count=0, created_at=now,
    )


@router.patch("/checkins/{checkin_id}")
async def edit_checkin(checkin_id: UUID, db: Db, viewer: Viewer,
                       content: Annotated[str | None, Form(max_length=500)] = None,
                       image: Annotated[UploadFile | None, File()] = None,
                       remove_image: Annotated[bool, Form()] = False,
                       clear_content: Annotated[bool, Form()] = False):
    if image is not None and remove_image:
        raise HTTPException(400, "不能同时移除和更换图片")
    image_bytes = await _read_image(image)
    entry = await db.scalar(select(HabitCheckin).join(HabitGoal).where(
        HabitCheckin.id == checkin_id, HabitGoal.owner_id == viewer.id).with_for_update(of=HabitCheckin))
    if entry is None:
        raise HTTPException(404, "打卡不存在")
    if clear_content or content is not None:
        entry.content = "" if clear_content else _clean(content.strip())
    if remove_image:
        await db.execute(delete(HabitImage).where(HabitImage.checkin_id == checkin_id))
    elif image_bytes is not None:
        await db.execute(insert(HabitImage).values(checkin_id=checkin_id, data=image_bytes)
                         .on_conflict_do_update(index_elements=[HabitImage.checkin_id], set_={"data": image_bytes}))
    has_image = await db.scalar(select(HabitImage.checkin_id).where(HabitImage.checkin_id == checkin_id))
    await db.commit()
    return {"content": entry.content, "has_image": has_image is not None}


@router.get("/checkins/{checkin_id}/image", response_class=Response)
async def checkin_image(checkin_id: UUID, db: Db, viewer: Viewer):
    data = await db.scalar(select(HabitImage.data)
                           .join(HabitCheckin, HabitCheckin.id == HabitImage.checkin_id)
                           .join(HabitGoal, HabitGoal.id == HabitCheckin.goal_id)
                           .join(User, User.id == HabitGoal.owner_id)
                           .where(HabitCheckin.id == checkin_id, _readable_checkin(viewer.id), _visible_user()))
    if data is None:
        raise HTTPException(404, "图片不存在或不可见")
    return Response(data, media_type="image/webp", headers={
        "Cache-Control": "no-store, private", "X-Content-Type-Options": "nosniff",
    })


async def _set_follow(goal_id: UUID, db: AsyncSession, viewer_id: UUID, *, enabled: bool) -> FollowView:
    goal = await db.scalar(select(HabitGoal).join(User, User.id == HabitGoal.owner_id).where(
        HabitGoal.id == goal_id, _public_goal(),
    ).with_for_update(of=HabitGoal))
    if goal is None:
        raise HTTPException(404, "目标不存在")
    if goal.owner_id == viewer_id:
        raise HTTPException(400, "不能关注自己的目标")
    if enabled:
        await db.execute(insert(HabitFollow).values(goal_id=goal_id, user_id=viewer_id).on_conflict_do_nothing())
    else:
        await db.execute(delete(HabitFollow).where(HabitFollow.goal_id == goal_id, HabitFollow.user_id == viewer_id))
    await db.commit()
    return FollowView(is_following=enabled)


@router.put("/goals/{goal_id}/follow", response_model=FollowView)
async def follow_goal(goal_id: UUID, db: Db, viewer: Viewer):
    return await _set_follow(goal_id, db, viewer.id, enabled=True)


@router.delete("/goals/{goal_id}/follow", response_model=FollowView)
async def unfollow_goal(goal_id: UUID, db: Db, viewer: Viewer):
    return await _set_follow(goal_id, db, viewer.id, enabled=False)


async def _set_like(checkin_id: UUID, db: AsyncSession, viewer_id: UUID, *, enabled: bool) -> LikeView:
    await _checkin(checkin_id, viewer_id, db, lock=True)
    if enabled:
        await db.execute(insert(HabitLike).values(
            checkin_id=checkin_id, user_id=viewer_id,
        ).on_conflict_do_nothing())
    else:
        await db.execute(delete(HabitLike).where(
            HabitLike.checkin_id == checkin_id, HabitLike.user_id == viewer_id,
        ))
    count = await db.scalar(select(func.count()).select_from(HabitLike).where(HabitLike.checkin_id == checkin_id))
    await db.commit()
    return LikeView(liked=enabled, like_count=count)


@router.put("/checkins/{checkin_id}/like", response_model=LikeView)
async def like_checkin(checkin_id: UUID, db: Db, viewer: Viewer):
    return await _set_like(checkin_id, db, viewer.id, enabled=True)


@router.delete("/checkins/{checkin_id}/like", response_model=LikeView)
async def unlike_checkin(checkin_id: UUID, db: Db, viewer: Viewer):
    return await _set_like(checkin_id, db, viewer.id, enabled=False)


@router.get("/checkins/{checkin_id}/comments", response_model=list[CommentView])
async def list_comments(checkin_id: UUID, db: Db, viewer: Viewer,
                        offset: Offset = 0, limit: Limit = 20):
    # 单条查询做可见性判定与分页；外人无法通过评论端点探测私密记录。
    visible = (select(HabitCheckin.id, HabitGoal.owner_id)
               .join(HabitGoal, HabitGoal.id == HabitCheckin.goal_id)
               .join(User, User.id == HabitGoal.owner_id)
               .where(HabitCheckin.id == checkin_id, _readable_checkin(viewer.id)).cte())
    comments = (select(HabitComment, User).join(User, User.id == HabitComment.author_id)
                .where(HabitComment.checkin_id == checkin_id, _visible_user())
                .order_by(HabitComment.created_at, HabitComment.id).offset(offset).limit(limit).subquery())
    from sqlalchemy.orm import aliased
    comment = aliased(HabitComment, comments)
    author = aliased(User, comments)
    rows = (await db.execute(select(visible.c.owner_id, comment, author)
                             .outerjoin(comments, comment.checkin_id == visible.c.id)
                             .order_by(comment.created_at, comment.id))).all()
    if not rows:
        raise HTTPException(404, "打卡不存在")
    return [_comment_view(comment, author, owner_id, viewer.id)
            for owner_id, comment, author in rows if comment is not None]


@router.post("/checkins/{checkin_id}/comments", response_model=CommentView, status_code=201)
async def create_comment(checkin_id: UUID, payload: CommentCreate, db: Db, viewer: Viewer):
    _, goal = await _checkin(checkin_id, viewer.id, db, lock=True)
    comment = HabitComment(checkin_id=checkin_id, author_id=viewer.id, content=_clean(payload.content))
    db.add(comment)
    await db.commit()
    return _comment_view(comment, viewer, goal.owner_id, viewer.id)


@router.delete("/checkins/{checkin_id}/comments/{comment_id}", status_code=204)
async def delete_comment(checkin_id: UUID, comment_id: UUID, db: Db, viewer: Viewer):
    _, goal = await _checkin(checkin_id, viewer.id, db, lock=True)
    stmt = delete(HabitComment).where(HabitComment.id == comment_id, HabitComment.checkin_id == checkin_id)
    if goal.owner_id != viewer.id:
        stmt = stmt.where(HabitComment.author_id == viewer.id)
    deleted = await db.scalar(stmt.returning(HabitComment.id))
    if deleted is None:
        raise HTTPException(404, "评论不存在或不可删除")
    await db.commit()
    return Response(status_code=204)


@router.get("/leaderboard", response_model=list[RankView])
async def leaderboard(db: Db, viewer: Viewer, offset: Offset = 0, limit: Limit = 50):
    today = _today()
    streak = HabitGoal.public_streak
    best = (select(HabitGoal.id.label("goal_id"), streak.label("days"), func.row_number().over(
        partition_by=HabitGoal.owner_id, order_by=(streak.desc(), HabitGoal.created_at, HabitGoal.id),
    ).label("choice"))
            .join(User, User.id == HabitGoal.owner_id)
            .where(_public_goal(), HabitGoal.archived.is_(False), HabitGoal.public_last_date.in_((today, today - timedelta(days=1))), streak > 0)
            .subquery())
    ranked = (select(best.c.goal_id, func.rank().over(order_by=best.c.days.desc()).label("rank"))
              .where(best.c.choice == 1).subquery())
    rows = (await db.execute(select(ranked.c.rank, HabitGoal, User, _following(viewer.id))
                             .join(HabitGoal, HabitGoal.id == ranked.c.goal_id)
                             .join(User, User.id == HabitGoal.owner_id)
                             .order_by(ranked.c.rank, HabitGoal.owner_id).offset(offset).limit(limit))).all()
    return [RankView(rank=rank, goal=_goal_view(goal, owner, follows, today, public=True))
            for rank, goal, owner, follows in rows]
