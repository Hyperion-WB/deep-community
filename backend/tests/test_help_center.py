"""Exercise help permissions and image lifecycle without a production database."""
from types import SimpleNamespace
from uuid import uuid4

import pytest
import pytest_asyncio
from fastapi import HTTPException
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.routers import help_center as h


def member():
    return SimpleNamespace(id=uuid4(), role="user")


@pytest_asyncio.fixture
async def db():
    engine = create_async_engine("sqlite+aiosqlite://")
    async with engine.begin() as conn:
        await conn.execute(text("CREATE TABLE users (id CHAR(32) PRIMARY KEY, username TEXT)"))
        for model in (h.HelpFolder, h.HelpGuide, h.HelpVersion, h.HelpStaleReport, h.HelpMessage, h.PostImage):
            await conn.run_sync(model.__table__.create)
    async with async_sessionmaker(engine, expire_on_commit=False)() as session:
        yield session
    await engine.dispose()


@pytest.mark.asyncio
async def test_draft_images_and_review(db):
    author, owner = member(), member()
    folder = h.HelpFolder(title="专栏", owner_id=owner.id, status="published")
    db.add(folder)
    paths = ["/uploads/a.webp", "https://cdn.example.org/uploads/b.png", "/uploads/c.png", "/uploads/d.png"]
    images = [h.PostImage(storage_path=url, file_size=10, uploader_id=owner.id if i == 2 else author.id)
              for i, url in enumerate(paths)]
    db.add_all(images)
    await db.flush()
    body = "第一段\n\n" + " ".join(f"![图]({path})" for path in paths[:3])
    data = h.GuideCreate(folder_id=folder.id, title="指南", body=body, submit=False)
    gid = (await h.create_guide(data, author, db))["id"]
    assert [img.status for img in images] == ["attached", "attached", "temp", "temp"]
    with pytest.raises(HTTPException) as error:
        await h.read_guide(gid, owner, db)
    assert error.value.status_code == 404
    with pytest.raises(HTTPException):
        await h.edit_guide(gid, data, owner, db)
    with pytest.raises(HTTPException):
        await h.delete_guide(gid, owner, db)
    data.submit = True
    assert (await h.edit_guide(gid, data, author, db))["status"] == "pending"
    with pytest.raises(HTTPException):
        await h.ask(h.MessageInput(body="?", number=2), gid, owner, db)
    with pytest.raises(HTTPException):
        await h.review_guide(gid, 2, h.ReviewInput(approve=True), author, db)
    await h.review_guide(gid, 2, h.ReviewInput(approve=True), owner, db)
    assert (await h.read_guide(gid, None, db))["published"]["body"] == body
    with pytest.raises(HTTPException):
        await h.ask(h.MessageInput(body="?", number=1, line=1), gid, author, db)
    await h.ask(h.MessageInput(body="纠错", number=2, line=1), gid, author, db)
    thread = (await h.questions(gid, 1, owner, db))["items"][0]
    assert thread["quote"] == "第一段" and thread["can_delete"] and not thread["can_accept"]


@pytest.mark.asyncio
async def test_answer_ownership_and_scope(db):
    author, helper, other = member(), member(), member()
    data = h.MessageInput(body="问题")
    await h.ask(data, None, author, db)
    await h.ask(data, None, other, db)
    first, second = (await db.scalars(select(h.HelpMessage))).all()
    await h.answer_question(first.id, h.MessageInput(body="答复"), helper, db)
    answer = await db.scalar(select(h.HelpMessage).where(h.HelpMessage.parent_id == first.id))
    with pytest.raises(HTTPException):
        await h.accept_answer(first.id, answer.id, helper, db)
    with pytest.raises(HTTPException):
        await h.accept_answer(second.id, answer.id, other, db)
    with pytest.raises(HTTPException):
        await h.delete_message(first.id, answer.id, other, db)
    await h.accept_answer(first.id, answer.id, author, db)
    assert first.accepted_id == answer.id
    await h.delete_message(first.id, answer.id, helper, db)
    assert first.accepted_id is None
    assert all(not q["can_delete"] for q in (await h.questions(None, 1, None, db))["items"])


@pytest.mark.asyncio
async def test_http_upload_and_question_access(db, monkeypatch, tmp_path):
    from io import BytesIO
    from unittest.mock import AsyncMock

    import httpx
    from fastapi import FastAPI
    from PIL import Image

    from app.routers import posts
    from app.services import image_service

    app = FastAPI()
    app.include_router(posts.router)
    app.include_router(h.router)
    user = member()
    user.status = "active"
    app.dependency_overrides[h.get_db] = lambda: db
    app.dependency_overrides[h.get_current_user_optional] = lambda: user
    monkeypatch.setattr(posts, "_check_upload_quota", AsyncMock(return_value=None))
    monkeypatch.setattr(image_service.settings, "UPLOAD_DIR", str(tmp_path))
    monkeypatch.setattr(image_service.settings, "S3_ENABLED", False)
    monkeypatch.setattr(image_service, "is_mirror_enabled", lambda: False)
    folder = h.HelpFolder(title="指南", status="published")
    db.add(folder)
    await db.flush()
    buf = BytesIO()
    Image.new("RGB", (100, 100), "red").save(buf, "PNG")
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
        response = await client.post("/posts/upload-image", files={"file": ("test.png", buf.getvalue(), "image/png")})
        assert response.status_code == 200, response.text
        url = response.json()["url"]
        assert (tmp_path / url.removeprefix("/uploads/")).is_file()
        draft = await client.post("/help/guides", json={
            "folder_id": str(folder.id), "title": "图片", "body": f"![图片]({url})", "submit": False,
        })
        assert draft.status_code == 201, draft.text
        assert await db.scalar(select(h.PostImage.status)) == "attached"
        user.status = "probation"
        assert (await client.post("/help/questions", json={"body": "提问"})).status_code == 403
        app.dependency_overrides[h.get_current_user_optional] = lambda: None
        assert (await client.post("/help/questions", json={"body": "提问"})).status_code == 401
        assert (await client.get("/help/questions")).status_code == 200


@pytest.mark.asyncio
async def test_super_admin_can_publish_and_revise_without_overwriting_author_draft(db):
    author, admin, manager = member(), member(), member()
    admin.role = "super_admin"
    admin.status = "probation"
    assert await h.help_writer(admin) is admin
    folder = h.HelpFolder(title="公开专栏", owner_id=manager.id, status="published")
    db.add(folder)
    await db.flush()
    data = h.GuideCreate(folder_id=folder.id, title="管理指南", body="正文")
    assert (await h.create_guide(data, admin, db))["status"] == "published"
    gid = (await h.create_guide(data, author, db))["id"]
    assert (await h.read_guide(gid, admin, db))["can_edit"]
    assert not (await h.read_guide(gid, manager, db))["can_edit"]
    revised = h.GuideInput(title="管理指南", body="修订后", base_number=1)
    assert (await h.edit_guide(gid, revised, admin, db))["status"] == "published"
    assert (await h.read_guide(gid, None, db))["published"]["body"] == "修订后"
    draft = h.GuideInput(title="私人草稿", body="未公开", submit=False)
    await h.edit_guide(gid, draft, author, db)
    view = await h.read_guide(gid, admin, db)
    assert view["latest"]["number"] == 2 and not view["can_save_draft"]
    with pytest.raises(HTTPException) as conflict:
        await h.edit_guide(gid, revised, admin, db)
    assert conflict.value.status_code == 409
    with pytest.raises(HTTPException):
        await h.edit_guide(gid, draft, admin, db)
    revised.base_number = 2
    revised.body = "再次修订"
    await h.edit_guide(gid, revised, admin, db)
    view = await h.read_guide(gid, author, db)
    assert view["latest"]["body"] == "未公开" and view["published"]["body"] == "再次修订"
    assert (await db.get(h.HelpGuide, gid)).author_id == author.id
    private = await h.create_guide(h.GuideCreate(folder_id=folder.id, title="私人", body="", submit=False), author, db)
    with pytest.raises(HTTPException) as hidden:
        await h.edit_guide(private["id"], revised, admin, db)
    assert hidden.value.status_code == 404
