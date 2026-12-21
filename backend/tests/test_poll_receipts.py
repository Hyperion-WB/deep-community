from datetime import timedelta
from types import SimpleNamespace
from uuid import uuid4

import pytest
from sqlalchemy import select, func
from sqlalchemy.ext.asyncio import create_async_engine, async_sessionmaker
from app.core.timezone import utc_now
from app.routers import polls
from app.models.poll import Poll, PollOption, PollVote


@pytest.mark.asyncio
async def test_multiselect_retries_return_the_original_receipt(monkeypatch):
    async def visible(*args):
        return None
    monkeypatch.setattr(polls, "_assert_poll_post_visible", visible)
    engine = create_async_engine("sqlite+aiosqlite://")
    try:
        async with engine.begin() as con:
            for model in (Poll, PollOption, PollVote):
                await con.run_sync(model.__table__.create)
        async with async_sessionmaker(engine, expire_on_commit=False)() as db:
            user = SimpleNamespace(id=uuid4(), status="active")
            poll = Poll(id=uuid4(), post_id=uuid4(), title="test", is_multiple=True, max_choices=2,
                        expires_at=utc_now() + timedelta(days=1))
            db.add(poll)
            db.add_all([PollOption(id=i, poll_id=poll.id, option_text=str(i)) for i in (1, 2, 3)])
            await db.commit()
            first = await polls.vote_poll(poll.id, [1, 2], user, db)
            assert not first["already_voted"] and first["poll"].has_voted
            again = await polls.vote_poll(poll.id, [3], user, db)
            assert again["already_voted"] and again["poll"].total_votes == 2
            assert [o.id for o in again["poll"].options if o.is_voted] == [1, 2]
            assert await db.scalar(select(func.count(PollVote.id))) == 2
    finally:
        await engine.dispose()


@pytest.mark.asyncio
async def test_only_pending_polls_start_at_actual_publication():
    from app.services.polls import poll_window, sync_poll_window
    engine = create_async_engine("sqlite+aiosqlite://")
    try:
        async with engine.begin() as con:
            await con.run_sync(Poll.__table__.create)
        async with async_sessionmaker(engine, expire_on_commit=False)() as db:
            now = utc_now()
            post = SimpleNamespace(id=uuid4(), status="published", scheduled_at=now)
            poll = Poll(post_id=post.id, title="later", **poll_window("scheduled", now, 3, now))
            db.add(poll)
            await db.flush()
            assert poll.pending_days == 3
            actual = now + timedelta(hours=3)
            await sync_poll_window(db, post, actual)
            await db.flush()
            assert poll.opens_at == actual and poll.expires_at == actual + timedelta(days=3)
            await sync_poll_window(db, post, actual + timedelta(days=9))
            assert poll.pending_days is None and poll.expires_at == actual + timedelta(days=3)
    finally:
        await engine.dispose()
