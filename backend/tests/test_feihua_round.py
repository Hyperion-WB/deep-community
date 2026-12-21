from types import SimpleNamespace
from unittest.mock import AsyncMock
from uuid import uuid4

import pytest
from fastapi import HTTPException
from sqlalchemy.dialects import postgresql

from app.routers import group_activities as games


@pytest.mark.asyncio
async def test_previous_round_answer_is_rejected(monkeypatch):
    db = AsyncMock()
    db.scalar.return_value = SimpleNamespace(id=uuid4())
    monkeypatch.setattr(games, "_room", AsyncMock())
    req = games.FeihuaAnswer(verse="举头望明月", game_id=uuid4())
    with pytest.raises(HTTPException) as error:
        await games.feihua_answer(uuid4(), req, SimpleNamespace(), db)
    assert error.value.status_code == 409
    query = db.scalar.await_args.args[0]
    assert "FOR UPDATE" in str(query.compile(dialect=postgresql.dialect()))
    db.commit.assert_not_awaited()


@pytest.mark.asyncio
async def test_chat_submission_cannot_cross_rounds(monkeypatch):
    db = AsyncMock()
    db.scalar.side_effect = [
        SimpleNamespace(id=uuid4(), state_json={"flag": "月"}),
        SimpleNamespace(id=uuid4(), state_json={"flag": "月"}),
    ]
    submit = AsyncMock()
    monkeypatch.setattr(games, "_feihua_submit", submit)
    assert await games.feihua_try_verse(db, SimpleNamespace(id=uuid4()), None, "床前明月光") is None
    submit.assert_not_awaited()


@pytest.mark.asyncio
async def test_finish_uses_latest_locked_score_once(monkeypatch):
    db = AsyncMock()
    original = SimpleNamespace(id=uuid4(), state_json={})
    locked = SimpleNamespace(id=original.id, state_json={
        "flag": "月", "scores": {"u": {"user": "阿清", "ok": 3, "wrong": 0, "first": 1}},
    })
    db.scalar.side_effect = [locked, None]
    say = AsyncMock()
    monkeypatch.setattr(games, "_bot_say", say)
    monkeypatch.setattr(games, "_push_feihua_update", AsyncMock())
    await games._finish_feihua(db, None, original)
    assert locked.state_json["result"]["total_ok"] == 3
    assert await games._finish_feihua(db, None, original) is None
    db.commit.assert_awaited_once()
    say.assert_awaited_once()
