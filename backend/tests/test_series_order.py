from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock
from uuid import uuid4

import pytest
from fastapi import HTTPException

from app.routers import posts


@pytest.mark.asyncio
async def test_reorder_preserves_hidden_slots_and_rotates_public_cache(monkeypatch):
    author = SimpleNamespace(id=uuid4(), role="user")
    series = SimpleNamespace(id=uuid4(), author_id=author.id)
    entries = [SimpleNamespace(post_id=uuid4(), sort_order=0) for _ in range(4)]
    a, hidden, b, c = [item.post_id for item in entries]
    rows = [(item, "draft" if item.post_id == hidden else "published") for item in entries]
    first, second = Mock(), Mock()
    first.scalar_one_or_none.return_value = series
    second.all.return_value = rows
    db = AsyncMock()
    db.execute.side_effect = [first, second]
    store = AsyncMock()
    monkeypatch.setattr(posts, "set_cached_json", store)

    payload = posts.SeriesOrderPayload(post_ids=[c, a, b], expected_post_ids=[a, b, c])
    await posts.reorder_series_items(series.id, payload, author, db)
    assert [item.sort_order for item in entries] == [2, 1, 3, 0]
    db.commit.assert_awaited_once()
    store.assert_awaited_once()
    assert store.await_args.args[0] == "generation:series:public"


@pytest.mark.asyncio
async def test_reorder_rejects_stale_foreign_duplicate_and_unauthorized():
    author = SimpleNamespace(id=uuid4(), role="user")
    series = SimpleNamespace(id=uuid4(), author_id=author.id)
    a, b, foreign = uuid4(), uuid4(), uuid4()
    for ids, expected, user, code in [
        ([b, a], [b, a], author, 409),
        ([a, foreign], None, author, 409),
        ([a], None, author, 409),
        ([a, a], None, author, 400),
        ([b, a], None, SimpleNamespace(id=uuid4(), role="user"), 403),
    ]:
        db = AsyncMock()
        first, second = Mock(), Mock()
        first.scalar_one_or_none.return_value = series
        second.all.return_value = [(SimpleNamespace(post_id=pid), "published") for pid in [a, b]]
        db.execute.side_effect = [first, second]
        payload = posts.SeriesOrderPayload(post_ids=ids, expected_post_ids=expected)
        with pytest.raises(HTTPException) as error:
            await posts.reorder_series_items(series.id, payload, user, db)
        assert error.value.status_code == code
        db.commit.assert_not_awaited()
