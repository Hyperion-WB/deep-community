from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock
from uuid import uuid4
import pytest

from app.routers.posts import copy_edit_to_draft


@pytest.mark.asyncio
async def test_copy_creates_fresh_draft_without_editing_live_body():
    source = SimpleNamespace(id=uuid4(), content_md="online", category_id=3, content_type="markdown")
    edit = SimpleNamespace(old_title="早期版本", old_content_md="old")
    row = Mock()
    row.one_or_none.return_value = (source, edit)
    db = SimpleNamespace(execute=AsyncMock(return_value=row), add=Mock(), commit=AsyncMock())
    author = SimpleNamespace(id=uuid4())
    await copy_edit_to_draft(source.id, 1, author, db)
    draft = db.add.call_args.args[0]
    assert draft.status == "draft" and draft.author_id == author.id
    assert draft.content_md == "old" and draft is not source and source.content_md == "online"
