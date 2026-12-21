"""Regression for the drawing card's persisted millisecond deadline."""

import asyncio
from datetime import datetime, timezone
from types import SimpleNamespace
from unittest.mock import AsyncMock
from uuid import UUID

from fastapi import Response

from app.routers import draw_guess, group_activities


def test_group_game_overview_queries_drawings_in_ms_and_returns_seconds(monkeypatch):
    now_ms = 1_797_496_072_250
    monkeypatch.setattr(draw_guess, "_now", lambda: now_ms)
    monkeypatch.setattr(group_activities, "utc_now", lambda: datetime.fromtimestamp(now_ms / 1000, timezone.utc))
    monkeypatch.setattr(draw_guess, "_viewer", AsyncMock())
    room, user, board, last_tick = (UUID(int=i) for i in (1, 2, 3, 4))

    def query(sql):
        sql_text = str(sql)
        compiled = sql.compile()
        if "draw_guess_boards" in sql_text:
            assert now_ms in compiled.params.values()
            assert now_ms // 1000 not in compiled.params.values()
            return SimpleNamespace(all=lambda: [
                (last_tick, user, {str(user): "测试玩家"}, now_ms + 1),
                (board, user, {str(user): "测试玩家"}, now_ms + 120_000),
            ])
        assert now_ms not in compiled.params.values()
        return SimpleNamespace(first=lambda: None, all=lambda: [])

    result = asyncio.run(group_activities.game_overview(
        room, Response(), user=SimpleNamespace(id=user), db=SimpleNamespace(execute=AsyncMock(side_effect=query)),
    ))
    assert [entry["remaining"] for entry in result["games"]] == [1, 120]
    assert [entry["id"] for entry in result["games"]] == [str(last_tick), str(board)]
    draw_guess._viewer.assert_awaited_once()
