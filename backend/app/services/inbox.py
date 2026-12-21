"""Aggregate only object-scoped events. A page boundary never splits a stack."""
from datetime import datetime, timedelta, timezone

from fastapi import HTTPException
from sqlalchemy import BigInteger, case, cast, func, select, tuple_

from app.core.timezone import SITE_TZ, format_utc_iso
from app.models.system import Notification as N
from app.models.user import User


OBJECT_EVENTS = ("like_post", "comment")
MIXED_READ_EVENTS = ("comment",)
VISIT_GAP = timedelta(minutes=5)


def _day(db):
    if db.get_bind().dialect.name == "sqlite":
        # Truncate rather than letting SQLite round 23:59:59.999999 to tomorrow.
        return func.date(func.substr(N.created_at, 1, 19), "+8 hours")
    return func.date(func.timezone("Asia/Shanghai", N.created_at))



def _ranked(db, conditions):
    topic = case((N.action_type.in_(OBJECT_EVENTS), N.target_id),
                 (N.action_type == "like_comment", N.comment_id))
    read_bucket = case((N.action_type.in_(MIXED_READ_EVENTS), False), else_=N.is_read)
    parts = (N.action_type, read_bucket, _day(db), func.coalesce(topic, N.id))
    return (select(
        N.id, func.row_number().over(partition_by=parts, order_by=(N.created_at.desc(), N.id.desc())).label("position"),
        func.count().over(partition_by=parts).label("group_total"),
        func.sum(case((N.is_read, 0), else_=1)).over(partition_by=parts).label("group_unread_count"),
    ).where(*conditions).subquery())


async def _anchor(db, owner, event_id):
    row = await db.scalar(select(N).where(N.id == event_id, N.receiver_id == owner).execution_options(populate_existing=True))
    if not row:
        raise HTTPException(409, "通知已变化，请刷新")
    return row


def _point(event):
    return tuple_(event.created_at, event.id)


async def members(db, owner, event_id):
    head = await _anchor(db, owner, event_id)
    if head.action_type == "like_comment" and head.comment_id:
        topic = N.comment_id == head.comment_id
    elif head.action_type in OBJECT_EVENTS and head.target_id:
        topic = N.target_id == head.target_id
    else:
        raise HTTPException(409, "这条通知不能归组")
    instant = head.created_at
    if instant.tzinfo is None:
        instant = instant.replace(tzinfo=timezone.utc)
    day = instant.astimezone(SITE_TZ).date()
    start = datetime.combine(day, datetime.min.time(), SITE_TZ).astimezone(timezone.utc)
    # Never mark a later arrival as read just because it has the same topic.
    conditions = [N.receiver_id == owner, N.action_type == head.action_type, topic,
                  N.created_at >= start, N.created_at < start + timedelta(days=1),
                  _point(N) <= _point(head)]
    if head.action_type not in MIXED_READ_EVENTS:
        conditions.append(N.is_read.is_(head.is_read))
    return conditions


async def page(db, owner, conditions, size, *, before=None, offset=0, details=False):
    keys = (N.created_at.desc(), N.id.desc())
    columns = (N.id, N.action_type, N.target_id, N.comment_id, N.brief, N.is_read, N.created_at,
               User.username.label("sender_username"), User.nickname.label("sender_nickname"),
               User.avatar_url.label("sender_avatar"))
    if details:
        stmt = select(*columns).select_from(N).where(*conditions)
    else:
        ranked = _ranked(db, [N.receiver_id == owner, *conditions])
        stmt = (select(*columns, ranked.c.group_total, ranked.c.group_unread_count).select_from(N)
                .join(ranked, ranked.c.id == N.id).where(ranked.c.position == 1))
    if before:
        stmt = stmt.where(_point(N) < _point(await _anchor(db, owner, before)))
    stmt = (stmt.outerjoin(User, User.id == N.sender_id).order_by(*keys)
            .offset(0 if before else offset).limit(size + 1))
    rows = (await db.execute(stmt)).mappings().all()
    items = [{**row, "created_at": format_utc_iso(row.created_at)} for row in rows[:size]]
    if not details:
        for item in items:
            # The most recent event can be read while older members are not.
            item["is_read"] = item["group_unread_count"] == 0
    return {"items": items, "has_more": len(rows) > size}
