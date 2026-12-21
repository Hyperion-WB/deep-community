from typing import Optional, List, Union
from uuid import UUID
from datetime import datetime, timezone
from pydantic import BaseModel
from fastapi import APIRouter, Depends, HTTPException, Body
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import selectinload
from app.core.database import get_db
from app.models.poll import Poll, PollOption, PollVote
from app.services.polls import build_poll_detail_response, poll_window
from app.models.post import Post
from app.models.user import User
from app.schemas.interaction import PollCreateRequest, PollDetailResponse
from app.routers.deps import get_current_user, get_current_user_optional, is_admin_role

router = APIRouter(prefix="/polls", tags=["投票系统"])

class PollVoteRequest(BaseModel):
    option_ids: List[int]


async def _assert_poll_post_visible(db: AsyncSession, poll: Poll, user: Optional[User]) -> None:
    """投票可见性跟随所属文章：草稿/定时/已删除内容不对外暴露读投能力"""
    post = (await db.execute(select(Post).where(Post.id == poll.post_id))).scalar_one_or_none()
    if not post or post.status == "deleted":
        raise HTTPException(status_code=404, detail="投票所在的文章不可用")
    if post.status != "published":
        privileged = bool(user and (post.author_id == user.id or is_admin_role(user.role)))
        if not privileged:
            raise HTTPException(status_code=404, detail="投票所在的文章不可用")

@router.post("", response_model=PollDetailResponse)
async def create_poll(
    req: PollCreateRequest,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db)
):
    post_q = select(Post).where(Post.id == req.post_id)
    post = (await db.execute(post_q)).scalar_one_or_none()
    if not post or (post.author_id != user.id and not is_admin_role(user.role)):
        raise HTTPException(status_code=400, detail="只能为自己发布的帖子创建投票")

    exist_q = select(Poll).where(Poll.post_id == req.post_id)
    if (await db.execute(exist_q)).scalar_one_or_none():
        raise HTTPException(status_code=400, detail="该帖子已存在投票")

    window = poll_window(post.status, post.scheduled_at, req.expires_in_days, datetime.now(timezone.utc))

    poll = Poll(
        post_id=req.post_id,
        title=req.title,
        is_multiple=req.is_multiple,
        max_choices=req.max_choices if req.is_multiple else 1,
        **window
    )
    db.add(poll)
    await db.flush()

    options = []
    for opt in req.options:
        o = PollOption(poll_id=poll.id, option_text=opt.option_text)
        db.add(o)
        options.append(o)

    await db.flush()
    snapshot = await build_poll_detail_response(poll, user, db)
    await db.commit()
    from app.core.cache import invalidate_cache_pattern
    await invalidate_cache_pattern(f"cache:post:{post.id}:*")
    return snapshot


@router.get("/post/{post_id}", response_model=PollDetailResponse)
async def get_post_poll(
    post_id: UUID,
    user: Optional[User] = Depends(get_current_user_optional),
    db: AsyncSession = Depends(get_db)
):
    query = select(Poll).options(selectinload(Poll.options)).where(Poll.post_id == post_id)
    poll = (await db.execute(query)).scalar_one_or_none()
    if not poll:
        raise HTTPException(status_code=404, detail="该帖子无附加投票")

    await _assert_poll_post_visible(db, poll, user)

    return await build_poll_detail_response(poll, user, db)


@router.post("/{poll_id}/vote")
async def vote_poll(
    poll_id: UUID,
    payload: Union[PollVoteRequest, List[int], int] = Body(...),
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db)
):
    if user.status == "probation":
        raise HTTPException(
            status_code=403,
            detail="当前为见习会员，累计活跃 5 天后自动转正解锁参与投票特权"
        )

    if isinstance(payload, PollVoteRequest):
        option_ids = payload.option_ids
    elif isinstance(payload, int):
        option_ids = [payload]
    else:
        option_ids = payload

    if not option_ids:
        raise HTTPException(status_code=400, detail="请至少选择一个选项进行投票")

    # 去重：客户端重复提交同一选项会撞唯一约束并导致 500，也会让票数被重复累加
    option_ids = list(dict.fromkeys(option_ids))

    # Lock the parent before reading choices: concurrent submissions see the winner's complete ballot.
    query = select(Poll).where(Poll.id == poll_id).with_for_update().options(selectinload(Poll.options))
    poll = (await db.execute(query)).scalar_one_or_none()
    if not poll:
        raise HTTPException(status_code=404, detail="投票不存在")

    await _assert_poll_post_visible(db, poll, user)

    async def receipt(duplicate: bool):
        snapshot = await build_poll_detail_response(poll, user, db)
        return {"message": "已投过，保留原选择" if duplicate else "投票成功",
                "already_voted": duplicate, "poll": snapshot}

    existing = select(PollVote.id).where(PollVote.poll_id == poll.id, PollVote.user_id == user.id).limit(1)
    if await db.scalar(existing) is not None:
        return await receipt(True)

    if poll.pending_days is not None:
        raise HTTPException(status_code=400, detail="投票将在帖子公开时开放")
    exp = poll.expires_at if poll.expires_at.tzinfo else poll.expires_at.replace(tzinfo=timezone.utc)
    if exp <= datetime.now(timezone.utc):
        raise HTTPException(status_code=400, detail="该投票已截止")

    if not poll.is_multiple and len(option_ids) > 1:
        raise HTTPException(status_code=400, detail="单选投票仅允许选择一个选项")
    if poll.is_multiple and len(option_ids) > poll.max_choices:
        raise HTTPException(status_code=400, detail=f"最多仅允许选择 {poll.max_choices} 个选项")

    if not set(option_ids).issubset({o.id for o in poll.options}):
        raise HTTPException(status_code=400, detail="无效的投票选项")
    try:
        async with db.begin_nested():
            await db.execute(update(PollOption).where(
                PollOption.poll_id == poll.id, PollOption.id.in_(option_ids)
            ).values(vote_count=PollOption.vote_count + 1))
            db.add_all([PollVote(poll_id=poll.id, option_id=opt, user_id=user.id) for opt in option_ids])
            await db.flush()
    except IntegrityError:
        # A legacy writer may not take our lock. Roll back the whole ballot and its counters.
        if await db.scalar(existing) is not None:
            return await receipt(True)
        raise
    result = await receipt(False)
    await db.commit()
    return result
