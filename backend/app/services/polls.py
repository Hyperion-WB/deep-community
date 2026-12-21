"""One poll snapshot for post detail, standalone reads and idempotent writes."""
from datetime import datetime, timezone, timedelta
from typing import Optional

from sqlalchemy import select, func
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.poll import Poll, PollOption, PollVote
from app.models.user import User
from app.schemas.interaction import PollDetailResponse, PollOptionResponse


def poll_window(status, planned, days, now):
    start = planned if status == "scheduled" else now if status == "published" else None
    return dict(pending_days=None if status == "published" else days, opens_at=start,
                expires_at=(start or now) + timedelta(days=days))


async def sync_poll_window(db, post, now):
    poll = await db.scalar(select(Poll).where(Poll.post_id == post.id,
                                             Poll.pending_days.is_not(None)).with_for_update())
    if poll is None:
        return
    for key, value in poll_window(post.status, post.scheduled_at, poll.pending_days, now).items():
        setattr(poll, key, value)


async def build_poll_detail_response(poll: Optional[Poll], user: Optional[User], db: AsyncSession) -> Optional[PollDetailResponse]:
    if not poll:
        return None
    # 显式异步载入全部选项，避免 relationship lazyload MissingGreenlet 错误
    opt_q = select(PollOption).where(PollOption.poll_id == poll.id).order_by(PollOption.id.asc()).execution_options(populate_existing=True)
    opt_res = await db.execute(opt_q)
    options = opt_res.scalars().all()
    now = datetime.now(timezone.utc)
    exp = poll.expires_at if (poll.expires_at and poll.expires_at.tzinfo) else (poll.expires_at.replace(tzinfo=timezone.utc) if poll.expires_at else now)
    is_expired = poll.pending_days is None and exp <= now
    voters = await db.scalar(select(func.count(func.distinct(PollVote.user_id))).where(PollVote.poll_id == poll.id))

    user_voted_options = set()
    has_voted = False
    if user:
        v_q = select(PollVote.option_id).where(PollVote.poll_id == poll.id, PollVote.user_id == user.id)
        v_res = await db.execute(v_q)
        user_voted_options = set(v_res.scalars().all())
        has_voted = len(user_voted_options) > 0

    total_votes = sum(o.vote_count for o in options)
    options_res = []
    for o in options:
        pct = round((o.vote_count / total_votes * 100), 1) if total_votes > 0 else 0.0
        options_res.append(PollOptionResponse(
            id=o.id,
            option_text=o.option_text,
            vote_count=o.vote_count,
            percentage=pct,
            is_voted=(o.id in user_voted_options)
        ))

    return PollDetailResponse(
        id=poll.id,
        title=poll.title,
        is_multiple=poll.is_multiple,
        max_choices=poll.max_choices,
        expires_at=poll.expires_at,
        is_expired=is_expired,
        total_votes=total_votes,
        voter_count=voters or 0, opens_at=poll.opens_at, pending=poll.pending_days is not None,
        has_voted=has_voted,
        options=options_res
    )
