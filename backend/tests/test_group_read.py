import asyncio
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock
from uuid import uuid4

import pytest
from fastapi import HTTPException

from app.routers import chat


@pytest.fixture
def reader(monkeypatch):
    now = datetime.now(timezone.utc)
    member = SimpleNamespace(id=uuid4(), joined_at=now - timedelta(days=1), last_read_at=now)
    db = SimpleNamespace(execute=AsyncMock(return_value=MagicMock()), scalar=AsyncMock(), commit=AsyncMock())
    monkeypatch.setattr(chat, "get_group_member", AsyncMock(return_value=member))
    monkeypatch.setattr(chat, "get_redis", lambda: None)
    return member, db


def test_read_advances_within_five_seconds(reader):
    member, db = reader
    room, message = uuid4(), uuid4()
    db.scalar.return_value = member.last_read_at + timedelta(milliseconds=200)
    asyncio.run(chat.mark_group_read(room, SimpleNamespace(id=uuid4()), db, message))
    lookup = db.scalar.await_args.args[0].compile().params
    assert room in lookup.values() and message in lookup.values()
    update = db.execute.await_args.args[0]
    assert update.is_update and update.compile().params["last_read_at"] == db.scalar.return_value
    assert "coalesce" in str(update.whereclause)
    db.commit.assert_awaited_once()


@pytest.mark.parametrize("delay", [0, 10])
def test_duplicate_or_late_read_does_not_rewind(reader, delay):
    member, db = reader
    db.scalar.return_value = member.last_read_at - timedelta(seconds=delay)
    asyncio.run(chat.mark_group_read(uuid4(), SimpleNamespace(id=uuid4()), db, uuid4()))
    db.commit.assert_not_awaited()


def test_missing_or_other_room_message_cannot_advance_read(reader):
    _, db = reader
    db.scalar.return_value = None
    with pytest.raises(HTTPException) as exc:
        asyncio.run(chat.mark_group_read(uuid4(), SimpleNamespace(id=uuid4()), db, uuid4()))
    assert exc.value.status_code == 404
    db.commit.assert_not_awaited()


def test_legacy_read_without_message_id(reader):
    member, db = reader
    member.last_read_at -= timedelta(seconds=1)
    asyncio.run(chat.mark_group_read(uuid4(), SimpleNamespace(id=uuid4()), db))
    db.scalar.assert_not_awaited()
    db.commit.assert_awaited_once()
