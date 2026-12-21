"""Group card density survives a new session and stays private."""
from uuid import uuid4

import pytest
from sqlalchemy import text
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.core.migrations import MIGRATIONS
from app.routers import auth, users
from app.schemas.user import PrivacyUpdateRequest


def test_card_modes_have_independent_upgrade_steps():
    versions = dict(MIGRATIONS)
    for field in ("compact_chat_cards", "plain_chat_cards"):
        statements = versions[f"20261213_{field}"]
        assert any(f"ADD COLUMN IF NOT EXISTS {field} BOOLEAN NOT NULL DEFAULT FALSE" in sql for sql in statements)


@pytest.mark.asyncio
async def test_compact_cards_account_preference(monkeypatch):
    monkeypatch.setattr(users, "get_redis", lambda: None)
    monkeypatch.setattr(auth, "get_redis", lambda: None)
    engine = create_async_engine("sqlite+aiosqlite://")
    sessions = async_sessionmaker(engine)
    uid = uuid4()
    try:
        async with engine.begin() as conn:
            # SQLite cannot create PostgreSQL JSONB columns. Use a minimal profile.
            fields = ", ".join(f'"{c.name}"' for c in users.User.__table__.columns)
            await conn.execute(text(f"CREATE TABLE users ({fields})"))
            await conn.execute(text("""
                INSERT INTO users (id, username, email, bio, role, status, level, experience,
                                   active_days, created_at, compact_chat_cards, plain_chat_cards, hide_followers)
                VALUES (:id, 'reader', 'reader@example.test', '', 'user', 'active', 1, 0,
                        0, CURRENT_TIMESTAMP, 0, 0, 1)
            """), {"id": uid.hex})
            for table in ("follows (follower_id, following_id)", "posts (id, author_id, status, like_count)",
                          "comments (id, author_id, status)", "checkins (id, user_id, checkin_date)"):
                await conn.execute(text(f"CREATE TABLE {table}"))
        for changes, expected in [
            ({"compact_chat_cards": True}, (True, False)),
            ({"plain_chat_cards": True}, (False, True)),
            ({"hide_ip_location": True}, (False, True)),
            ({"compact_chat_cards": True}, (True, False)),
            ({"compact_chat_cards": False, "plain_chat_cards": False}, (False, False)),
        ]:
            async with sessions() as db:
                me = await db.get(users.User, uid)
                result = await users.update_privacy(PrivacyUpdateRequest(**changes), me, db)
                assert (result.compact_chat_cards, result.plain_chat_cards) == expected
                assert result.hide_followers
            async with sessions() as db:
                me = await db.get(users.User, uid)
                profile = await auth.get_me(me, db)
                assert (profile.compact_chat_cards, profile.plain_chat_cards) == expected
                public = await users.get_public_profile("reader", None, db)
                assert not public.compact_chat_cards and not public.plain_chat_cards
    finally:
        await engine.dispose()
