"""Whole dictionary changes require an explicit current scope; no live DB access."""
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest
from fastapi import HTTPException

from app.routers import sensitive_words_admin as words


@pytest.mark.asyncio
async def test_rejects_whole_dictionary_requests_without_count():
    db = AsyncMock()
    for callback, payload in (
        (words.clear_all_sensitive_words, words._ClearAllPayload(confirm="清空敏感词库")),
        (words.bulk_update_action, words._BulkActionPayload(all=True, action="warn")),
    ):
        with pytest.raises(HTTPException) as caught:
            await callback(payload, admin=object(), db=db)
        assert caught.value.status_code == 400
    db.execute.assert_not_called()
    db.commit.assert_not_called()


@pytest.mark.asyncio
async def test_mismatched_expected_count_does_not_mutate():
    db = AsyncMock()
    db.scalar.return_value = 3
    with pytest.raises(HTTPException) as caught:
        await words.bulk_update_action(words._BulkActionPayload(all=True, action="warn", expected_total=1),
                                       admin=object(), db=db)
    assert caught.value.status_code == 409
    assert str(db.execute.await_args.args[0]).startswith("LOCK TABLE")
    db.commit.assert_not_called()


@pytest.mark.asyncio
async def test_matching_scope_and_explicit_ids_use_separate_paths(monkeypatch):
    monkeypatch.setattr(words, "_reload_sensitive_now", AsyncMock())
    db = AsyncMock()
    db.scalar.return_value = 3
    db.execute.return_value = SimpleNamespace(rowcount=3)
    out = await words.clear_all_sensitive_words(words._ClearAllPayload(confirm="清空敏感词库", expected_total=3),
                                                admin=object(), db=db)
    assert out == {"deleted": 3}
    assert str(db.execute.await_args_list[0].args[0]).startswith("LOCK TABLE")
    assert str(db.execute.await_args_list[1].args[0]).startswith("DELETE FROM sensitive_words")
    assert db.commit.await_count == 1
    db = AsyncMock()
    db.execute.return_value = SimpleNamespace(rowcount=1)
    out = await words.bulk_update_action(words._BulkActionPayload(ids=[7], action="warn"),
                                       admin=object(), db=db)
    assert out["updated"] == 1 and " WHERE " in str(db.execute.await_args.args[0])
    db.scalar.assert_not_called()
