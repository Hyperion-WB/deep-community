"""Check search, visibility and ordering on isolated SQLite data."""
from datetime import timedelta
from types import SimpleNamespace
from uuid import uuid4

import pytest
import pytest_asyncio
from sqlalchemy import text
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.routers import books, habits


@pytest_asyncio.fixture
async def discovery():
    engine = create_async_engine("sqlite+aiosqlite://")
    user = SimpleNamespace(id=uuid4())
    async with engine.begin() as conn:
        # Only the columns used by discovery need values. User also has PostgreSQL-only types.
        columns = ", ".join(f'"{column.name}" TEXT' for column in habits.User.__table__.columns
                            if column.name != "is_bot")
        await conn.execute(text(f"CREATE TABLE users ({columns}, is_bot BOOLEAN)"))
        await conn.execute(text("INSERT INTO users (id,username,status,is_bot) VALUES (:id,'Reader','active',0)"),
                           {"id": user.id.hex})
        await conn.execute(text("CREATE TABLE posts (id TEXT, title TEXT, status TEXT, first_published_at DATETIME,"
                                "created_at DATETIME, author_id TEXT, category_id INTEGER, comment_count INTEGER)"))
        await conn.execute(text("CREATE TABLE categories (id INTEGER, slug TEXT)"))
        await conn.execute(text("INSERT INTO categories VALUES (1, 'share')"))
        for model in (habits.HabitGoal, habits.HabitCheckin, habits.HabitImage, habits.HabitFollow,
                      habits.HabitLike, habits.HabitComment, books.PostSeries, books.SeriesItem, books.BookSubscription,
                      books.BookPosition, books.BookBookmark, books.Notification):
            await conn.run_sync(model.__table__.create)
        raw = await conn.get_raw_connection()
        await raw.driver_connection.create_function("gen_random_uuid", 0, lambda: uuid4().hex)
        await conn.execute(text("CREATE UNIQUE INDEX uq_chapter_notice ON notifications (receiver_id, target_id) "
                                "WHERE action_type = 'book_chapter'"))
    async with async_sessionmaker(engine, expire_on_commit=False)() as db:
        yield db, user
    await engine.dispose()


@pytest.mark.asyncio
async def test_square_filters_keep_private_entries_hidden(discovery):
    db, user = discovery
    for visibility, public, image, days in [
        ("public", True, True, 0), ("private", True, True, 0), ("public", False, True, 0),
        ("public", True, False, 0), ("public", True, True, 1),
    ]:
        goal = habits.HabitGoal(owner_id=user.id, title="步行", visibility=visibility)
        db.add(goal)
        await db.flush()
        entry = habits.HabitCheckin(goal_id=goal.id, checkin_date=habits._today() - timedelta(days=days),
                                    content="公园", is_public=public)
        db.add(entry)
        await db.flush()
        if image:
            db.add(habits.HabitImage(checkin_id=entry.id, data=b"image"))
    assert len(await habits.feed(db, user, q="公园")) == 3
    assert len(await habits.feed(db, user, q="reader", today_only=True, with_image=True)) == 1
    assert not await habits.feed(db, user, scope="following", q="步行")
    assert not await habits.feed(db, user, q="%")


@pytest.mark.asyncio
async def test_books_search_and_order_before_pagination(discovery):
    db, user = discovery
    for count, completed in [(1, False), (3, False), (4, True)]:
        book = books.PostSeries(title=f"旅行{count}", author_id=user.id, kind="long", completed=completed)
        db.add(book)
        await db.flush()
        for number in range(count):
            post_id = uuid4()
            await db.execute(text("INSERT INTO posts (id, title, status) VALUES (:id,'章节','published')"),
                             {"id": post_id.hex})
            db.add(books.SeriesItem(series_id=book.id, post_id=post_id, sort_order=number))
    result = await books.list_books("ongoing", 1, 1, db, q="reader", sort="chapters")
    assert result["has_more"] and result["items"][0]["title"] == "旅行3"
    assert not (await books.list_books("all", 1, 10, db, q="_"))["items"]
    for comments in [2, 8]:
        await db.execute(text("INSERT INTO posts (id,title,status,category_id,author_id,comment_count) "
                              "VALUES (:id,'旧文','published',1,:uid,:n)"),
                         {"id": uuid4().hex, "uid": user.id.hex, "n": comments})
    history = await books.historical_shares(1, 1, db, q="旧文", sort="comments")
    assert history["items"][0]["comment_count"] == 8 and history["has_more"]


@pytest.mark.asyncio
async def test_makeup_and_edit_preserve_public_streak_and_rewards(discovery, monkeypatch):
    from io import BytesIO
    from unittest.mock import AsyncMock

    import httpx
    from fastapi import FastAPI
    from PIL import Image

    db, viewer = discovery
    viewer.username, viewer.nickname, viewer.avatar_url = "Reader", None, None
    viewer.status, viewer.is_bot = "active", False
    now = habits.utc_now()
    monkeypatch.setattr(habits, "utc_now", lambda: now)
    credit = AsyncMock()
    monkeypatch.setattr(habits, "credit_daily_task", credit)
    monkeypatch.setattr(habits.sensitive_filter, "scan", lambda value: (False, [], value))
    today = habits._today()
    goal = habits.HabitGoal(owner_id=viewer.id, title="阅读", visibility="public", created_at=now - timedelta(days=4))
    db.add(goal)
    await db.flush()
    app = FastAPI()
    app.include_router(habits.router)
    app.dependency_overrides[habits.get_db] = lambda: db
    app.dependency_overrides[habits.get_current_user] = lambda: viewer
    base = f"/habits/goals/{goal.id}"
    days = [(today - timedelta(days=i)).isoformat() for i in range(1, 5)]
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
        assert (await client.get(base + "/makeup-days")).json() == days
        async def record(day):
            return await client.post(base + "/checkins", data={"makeup_date": day, "content": "阅读"})
        for day in [today, today + timedelta(days=1), today - timedelta(days=5)]:
            assert (await record(day.isoformat())).status_code == 400
        assert (await record(days[1])).status_code == 201
        assert (await client.post(base + "/checkins", data={"content": "今日"})).status_code == 201
        filled = (await record(days[0])).json()
        assert filled["is_makeup"] and not filled["is_public"]
        assert filled["goal"]["current_streak"] == filled["goal"]["longest_streak"] == 3
        assert (await record(days[0])).status_code == 409
        assert (await client.get(base + "/makeup-days")).json() == days[2:]
        assert len((await client.get("/habits/feed")).json()) == 1
        path = "/habits/checkins/" + filled["id"]
        buf = BytesIO()
        Image.new("RGB", (30, 30), "blue").save(buf, "PNG")
        result = await client.patch(path, data={"content": "修订"}, files={"image": ("test.png", buf.getvalue(), "image/png")})
        assert result.json() == {"content": "修订", "has_image": True}
        assert (await client.get(path + "/image")).status_code == 200
        result = await client.patch(path, data={"clear_content": "true", "remove_image": "true"})
        assert result.json() == {"content": "", "has_image": False}
        assert goal.public_streak == 1 and goal.streak == 3
        credit.assert_awaited_once()
        viewer.id = uuid4()
        assert (await client.patch(path, data={"content": "越权"})).status_code == 404
        assert (await client.get(base + "/makeup-days")).status_code == 404
        assert (await record(days[2])).status_code == 404


@pytest.mark.asyncio
async def test_frequency_calendar_archive_and_restore(discovery, monkeypatch):
    from datetime import date, datetime, timezone
    from unittest.mock import AsyncMock

    import httpx
    from fastapi import FastAPI

    db, viewer = discovery
    viewer.username, viewer.nickname, viewer.avatar_url = "Reader", None, None
    viewer.status, viewer.is_bot = "active", False
    now = datetime(2026, 11, 30, 4, tzinfo=timezone.utc)
    monkeypatch.setattr(habits, "utc_now", lambda: now)
    monkeypatch.setattr(habits.sensitive_filter, "scan", lambda value: (False, [], value))
    monkeypatch.setattr(habits, "credit_daily_task", AsyncMock())
    app = FastAPI()
    app.include_router(habits.router)
    app.dependency_overrides[habits.get_db] = lambda: db
    app.dependency_overrides[habits.get_current_user] = lambda: viewer
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test/habits/") as client:
        payload = {"title": "阅读", "frequency": "weekly", "visibility": "public"}
        assert (await client.post("goals", json={**payload, "weekly_target": 8})).status_code == 422
        goal = (await client.post("goals", json=payload)).json()
        assert not goal["due_today"] and goal["week_quota"] == 3
        path = "goals/" + goal["id"]
        assert (await client.post(path + "/checkins")).status_code == 201
        now += timedelta(days=4)
        assert (await client.get("today")).json()["total"] == 0
        now += timedelta(days=1)
        assert (await client.get("today")).json()["total"] == 1
        assert (await client.get("pet-today")).json()["items"] == [
            {"id": goal["id"], "title": "阅读", "missed": 0}]
        assert (await client.post(path + "/checkins")).status_code == 201
        assert (await client.get("pet-today")).json()["items"] == []
        now += timedelta(days=2)
        november = (await client.get("calendar?month=2026-11")).json()["goals"][0]
        assert november["done"] == november["required"] == 1
        december = (await client.get("calendar")).json()["goals"][0]
        assert (december["done"], december["missed"]) == (1, 1)
        assert (await client.get("calendar?month=2027-01")).status_code == 400
        assert (await client.patch(path, json={"frequency": "weekdays"})).json()["due_today"]
        assert (await client.get("pet-today")).json()["items"][0]["missed"] == 1
        now += timedelta(days=5)
        assert not (await client.get("goals")).json()[0]["due_today"]
        assert (await client.get("calendar")).json()["goals"][0]["missed"] == 6
        assert (await client.post(path + "/checkins")).status_code == 201
        assert len((await client.get("leaderboard")).json()) == 1
        assert (await client.patch(path, json={"archived": True})).json()["archived"]
        assert (await client.get("today")).json()["active"] == 0
        assert (await client.get("pet-today")).json()["items"] == []
        assert (await client.get("leaderboard")).json() == []
        assert (await client.get(path + "/makeup-days")).json() == []
        assert (await client.post(path + "/checkins")).status_code == 400
        assert len((await client.get("feed?scope=mine")).json()) == 3
        now += timedelta(days=4)
        goal = (await client.patch(path, json={"archived": False})).json()
        assert goal["frequency"] == "weekdays" and goal["due_today"]
        row = (await client.get("calendar")).json()["goals"][0]
        assert not any(d["day"] in (13, 14, 15) for d in row["days"])
        assert date(2026, 12, 14).isoformat() not in (await client.get(path + "/makeup-days")).json()
        assert (await client.get("calendar?month=2026-11")).json()["goals"][0] == november
        viewer.id = uuid4()
        assert (await client.get("calendar")).json()["goals"] == []
        assert (await client.patch(path, json={"archived": True})).status_code == 404


@pytest.mark.asyncio
async def test_feed_cursor_ties_new_rows_filters_and_legacy_offset(discovery):
    from datetime import datetime, timezone
    from uuid import UUID
    from fastapi import FastAPI
    import httpx

    db, viewer = discovery
    viewer.status, viewer.is_bot = "active", False
    goal = habits.HabitGoal(owner_id=viewer.id, title="运动", visibility="public")
    db.add(goal)
    await db.flush()
    stamp = datetime(2026, 7, 2, 13, 15, 31, 987654, tzinfo=timezone.utc)

    base = 0xa << 124  # SQLite must retain text affinity for UUIDs with numeric suffixes.

    async def insert(i, public=True):
        db.add(habits.HabitCheckin(id=UUID(int=base + i), goal_id=goal.id, checkin_date=stamp.date() - timedelta(days=i),
                                   created_at=stamp, content="散步" if i != 3 else "跑步", is_public=public))
        await db.flush()

    for i in range(1, 8):
        await insert(i, i != 4)
    app = FastAPI()
    app.include_router(habits.router)
    app.dependency_overrides[habits.get_db] = lambda: db
    app.dependency_overrides[habits.get_current_user] = lambda: viewer
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
        url = "/habits/feed"
        params = {"limit": 2, "q": "散步"}
        first = (await client.get(url, params=params)).json()
        assert [UUID(row["id"]).int - base for row in first] == [7, 6]
        await insert(8)
        cursor = {"before_at": stamp.isoformat(), "before_id": first[-1]["id"]}
        second = (await client.get(url, params={**params, **cursor})).json()
        assert [UUID(row["id"]).int - base for row in second] == [5, 2]
        legacy = (await client.get(url, params={**params, "offset": 2})).json()
        assert [UUID(row["id"]).int - base for row in legacy] == [6, 5]
        for invalid in ({"before_at": stamp.isoformat()}, {"before_id": cursor["before_id"]},
                        {**cursor, "offset": 1}, {**cursor, "before_at": stamp.replace(tzinfo=None).isoformat()}):
            assert (await client.get(url, params=invalid)).status_code == 422


@pytest.mark.asyncio
async def test_follow_serial_and_inbox_only_on_first_publication(discovery):
    import httpx
    from fastapi import FastAPI
    db, author = discovery
    reader = SimpleNamespace(id=uuid4())
    app = FastAPI()
    app.include_router(books.router)
    app.dependency_overrides[books.get_current_user] = lambda: reader
    app.dependency_overrides[books.get_current_user_optional] = lambda: reader
    app.dependency_overrides[books.get_db] = lambda: db
    book = books.PostSeries(title="山行", author_id=author.id, kind="long")
    db.add(book)
    await db.flush()
    first = uuid4()
    await db.execute(text("INSERT INTO posts (id,title,status) VALUES (:id,'第一章','published')"), {"id": first.hex})
    db.add(books.SeriesItem(series_id=book.id, post_id=first, sort_order=1))
    db.add(books.BookBookmark(user_id=reader.id, post_id=first))
    await db.commit()
    path = f"/books/{book.id}"
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://fixture") as client:
        assert not (await client.get(path)).json()["following"]
        for _ in range(2):
            assert (await client.put(path + "/follow")).json()["following"]
        detail = (await client.get(path)).json()
        assert detail["following"] and detail["bookmark_ids"] == [str(first)]
        assert (await client.get("/books/following")).json()["items"][0]["title"] == "山行"
        chapter = SimpleNamespace(status="draft", id=uuid4(), title="山泉")
        await books.notify_new_chapter(db, book, chapter, 2, first_publication=True)
        chapter.status = "published"
        await books.notify_new_chapter(db, book, chapter, 2, first_publication=False)
        assert (await db.execute(text("SELECT count(*) FROM notifications"))).scalar() == 0
        for _ in range(2):
            await books.notify_new_chapter(db, book, chapter, 2, first_publication=True)
        rows = (await db.scalars(books.select(books.Notification))).all()
        assert len(rows) == 1 and rows[0].receiver_id == reader.id and rows[0].target_id == chapter.id
        assert rows[0].action_type == "book_chapter" and "山泉" in rows[0].brief
        assert not (await client.delete(path + "/follow")).json()["following"]
        assert (await client.get(path)).json()["bookmark_ids"] == [str(first)]
        assert not (await client.get("/books/following")).json()["items"]
        chapter.id = uuid4()
        await books.notify_new_chapter(db, book, chapter, 3, first_publication=True)
        assert (await db.execute(text("SELECT count(*) FROM notifications"))).scalar() == 1


@pytest.mark.asyncio
async def test_stacks_before_paging_details_and_snapshot_read(discovery):
    from datetime import datetime, timezone
    import httpx
    from fastapi import FastAPI
    from app.routers import users
    db, reader = discovery
    app = FastAPI()
    app.include_router(users.router)
    app.dependency_overrides[users.get_current_user] = lambda: reader
    app.dependency_overrides[users.get_db] = lambda: db
    path = "/users/me/notifications"
    at = datetime(2026, 12, 12, 16, 0, tzinfo=timezone.utc)
    post, plot, other_plot, other_reader = (uuid4() for _ in range(4))

    def add(kind, target, second, read=False, owner=reader.id, comment=None):
        item = books.Notification(receiver_id=owner, sender_id=uuid4(), action_type=kind, target_id=target,
                                  comment_id=comment, brief=f"{kind} {second}", is_read=read,
                                  created_at=at + timedelta(seconds=second))
        db.add(item)
        return item

    for i in range(125):
        add("like_post", post, i)
    add("like_post", post, -1)
    add("like_post", post, 75, read=True)
    add("like_post", post, 78, owner=other_reader)
    for i in range(2):
        add("system", None, i)
        add("chat_message", post, i)
        add("like_comment", post, i, comment=uuid4())
    await db.commit()
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://fixture") as client:
        query = {"paged": True, "size": 1}
        page = (await client.get(path, params=query)).json()
        head = page["items"][0]
        assert page["has_more"] and head["group_total"] == 125 and not head["is_read"]
        more = (await client.get(path, params={**query, "before_id": head["id"], "size": 50})).json()
        assert not more["has_more"] and len(more["items"]) == 8
        add("like_post", post, 126)
        await db.commit()
        detail = path + "/" + head["id"] + "/details"
        first = (await client.get(detail)).json()
        next_page = (await client.get(detail, params={"before_id": first["items"][-1]["id"]})).json()
        assert first["has_more"] and len(first["items"]) == len(next_page["items"]) == 6
        assert [d["brief"] for d in first["items"] + next_page["items"]] == [
            f"like_post {n}" for n in range(124, 112, -1)]
        marked = (await client.put(path + "/read-group", json={"anchor_id": head["id"]})).json()
        assert marked["updated"] == 125
        assert (await client.put(path + "/read-group", json={"anchor_id": head["id"]})).json()["updated"] == 0
        after = (await client.get(path, params=query)).json()["items"][0]
        assert not after["is_read"] and after["group_total"] == 1
        assert after["brief"] == "like_post 126"


@pytest_asyncio.fixture
async def inbox_api(discovery):
    from datetime import datetime, timezone
    import httpx
    from fastapi import FastAPI
    from app.routers import users

    db, reader = discovery
    app = FastAPI()
    app.include_router(users.router)
    app.dependency_overrides[users.get_current_user] = lambda: reader
    app.dependency_overrides[users.get_db] = lambda: db
    at = datetime(2026, 12, 13, 14, tzinfo=timezone.utc)  # 22:00 Shanghai

    def add(kind, sender, target, seconds, *, read=False, recipient=reader.id, comment=None):
        notice = books.Notification(id=uuid4(), receiver_id=recipient, sender_id=sender, action_type=kind,
                                    target_id=target, comment_id=comment, brief=str(seconds), is_read=read,
                                    created_at=at + timedelta(seconds=seconds))
        db.add(notice)
        return str(notice.id)

    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app),
                                base_url="http://fixture/users/me/notifications/") as client:
        async def cards(category, size=20, before=None):
            await db.commit()
            params = {"category": category, "paged": True, "size": size}
            if before:
                params["before_id"] = before
            response = await client.get("", params=params, follow_redirects=True)
            assert response.status_code == 200, response.text
            return response.json()

        yield add, cards, client






@pytest.mark.asyncio
async def test_inbox_post_comments_keep_each_destination_and_anonymous_identity(inbox_api):
    add, cards, client = inbox_api
    post, first_comment, second_comment = uuid4(), uuid4(), uuid4()
    add("comment", uuid4(), post, 0, comment=first_comment)
    head = add("comment", None, post, 1, comment=second_comment, read=True)
    add("comment", uuid4(), post, 2, recipient=uuid4())
    add("comment", uuid4(), uuid4(), 3)
    add("reply", uuid4(), post, 4, comment=first_comment)
    add("mention", uuid4(), post, 5, comment=first_comment)
    add("comment", uuid4(), post, 7200)
    add("comment", uuid4(), None, 6)
    add("comment", uuid4(), None, 7)
    page = await cards("interaction")
    assert [c["group_total"] for c in page["items"]] == [1] * 6 + [2]
    group = page["items"][-1]
    assert group["id"] == head and group["group_unread_count"] == 1 and not group["is_read"]
    assert group["sender_username"] is None and "sender_id" not in group
    add("comment", uuid4(), post, 8, comment=uuid4())
    await cards("all")
    pair = (await client.get(head + "/details")).json()["items"]
    assert [item["comment_id"] for item in pair] == [str(second_comment), str(first_comment)]
    assert (await client.put("read-group", json={"anchor_id": head})).json()["updated"] == 1
    latest = next(c for c in (await cards("interaction"))["items"] if c["group_total"] == 3)
    assert latest["group_unread_count"] == 1
    await client.put("read-group", json={"anchor_id": latest["id"]})
    final = await cards("interaction")
    assert [c["group_unread_count"] for c in final["items"] if c["group_total"] == 3] == [0]
    assert all(not c["is_read"] for c in final["items"] if c["group_total"] == 1)


@pytest.mark.asyncio
async def test_feedback_pages_ties_and_new_activity(discovery):
    import httpx
    from fastapi import FastAPI
    from datetime import datetime, timezone
    from app.routers import feedback
    db, reader = discovery
    app = FastAPI()
    app.include_router(feedback.router)
    app.dependency_overrides[feedback.get_current_user_optional] = lambda: None
    app.dependency_overrides[feedback.get_db] = lambda: db
    conn = await db.connection()
    await conn.run_sync(feedback.Feedback.__table__.create)
    at = datetime(2026, 12, 12, 16, 0, tzinfo=timezone.utc)
    for i in range(42):
        db.add(feedback.Feedback(user_id=uuid4(), title=f"功能 {i}", content="测试内容",
                                 created_at=at, is_draft=i >= 40))
    await db.commit()
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://fixture") as client:
        query = {"sort_by": "latest", "size": 20}
        url = "/feedbacks"
        first = await client.get(url, params=query)
        assert first.headers["x-has-more"] == "1" and len(first.json()) == 20
        db.add(feedback.Feedback(user_id=reader.id, title="插入", content="新反馈", created_at=at + timedelta(hours=1)))
        await db.commit()
        second = await client.get(url, params={**query, "before_id": first.json()[-1]["id"]})
        assert second.headers["x-has-more"] == "0" and len(second.json()) == 20
        assert len({f["id"] for f in first.json() + second.json()}) == 40


@pytest.mark.asyncio
async def test_book_position_is_personal_versioned_and_only_for_visible_chapters(discovery):
    import httpx
    from fastapi import FastAPI
    db, reader = discovery
    app = FastAPI()
    app.include_router(books.router)
    viewer = SimpleNamespace(id=reader.id)
    app.dependency_overrides[books.get_current_user] = lambda: viewer
    app.dependency_overrides[books.get_current_user_optional] = lambda: viewer
    app.dependency_overrides[books.get_db] = lambda: db
    book = books.PostSeries(title="山", author_id=reader.id, kind="long")
    db.add(book)
    await db.flush()
    for number in (1, 2):
        post_id = uuid4()
        await db.execute(text("INSERT INTO posts (id,title,status) VALUES (:id,'正文','published')"), {"id": post_id.hex})
        db.add(books.SeriesItem(series_id=book.id, post_id=post_id, sort_order=number))
    await db.commit()
    path = f"/books/{book.id}"
    update = {"post_id": str(post_id), "paragraph": 17, "fraction": 220, "fingerprint": "a123bcde",
              "revision": 0, "owner_id": str(reader.id)}
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://fixture") as client:
        assert (await client.put(path + "/position", json=update)).json() == {"revision": 1}
        assert (await client.put(path + "/position", json=update)).status_code == 409
        update["revision"] = 1
        update["paragraph"] = 25
        assert (await client.put(path + "/position", json=update)).json() == {"revision": 2}
        assert (await client.get(path)).json()["position"]["paragraph"] == 25
        viewer.id = uuid4()
        assert (await client.get(path)).json()["position"] is None
        viewer.id = reader.id
        await db.execute(text("UPDATE posts SET status='draft' WHERE id=:id"), {"id": post_id.hex})
        await db.commit()
        assert (await client.get(path)).json()["position"] is None
        assert (await client.put(path + "/position", json=update)).status_code == 404


@pytest.mark.asyncio
async def test_operation_log_projects_only_labels_and_current_operator(discovery):
    from datetime import datetime, timezone
    import httpx
    from fastapi import FastAPI
    from app.routers import admin
    db, reader = discovery
    reader.role = "super_admin"
    app = FastAPI()
    app.include_router(admin.router)
    app.dependency_overrides[admin.get_current_user] = lambda: reader
    app.dependency_overrides[admin.get_db] = lambda: db
    conn = await db.connection()
    await conn.run_sync(admin.AdminAuditLog.__table__.create)
    at = datetime(2026, 12, 12, 16, 0, tzinfo=timezone.utc)
    for i in range(4):
        db.add(admin.AdminAuditLog(admin_id=reader.id, target_real_user_id=uuid4(), ip_address="192.0.2.11",
                                   reason="[update_settings] internal-fixture", target_comment_id=uuid4() if i == 1 else None,
                                   created_at=at - timedelta(seconds=1 if i == 0 else 0)))
    await db.commit()
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://fixture") as client:
        path = "/admin/operation-log"
        q = {"day_from": "2026-12-13", "day_until": "2026-12-13", "operator": "@read", "size": 2}
        first = await client.get(path, params=q)
        assert first.headers["cache-control"] == "private, no-store"
        assert "192.0.2" not in first.text and "internal-fixture" not in first.text
        latest = first.json()
        assert latest["has_more"] and [row["id"] for row in latest["items"]] == ["4", "3"]
        assert set(latest["items"][0]) == {"operator", "action", "created_at", "id"}
        rest = (await client.get(path, params={**q, "before_id": "3"})).json()
        assert rest["items"][0]["action"] == "restricted" and not rest["has_more"]
        filtered = (await client.get(path, params={**q, "action": "update_settings"})).json()
        assert len(filtered["items"]) == 2 and not filtered["has_more"]


@pytest.mark.asyncio
async def test_large_catalog_search_bookmarks_and_neighbors(discovery):
    from fastapi import Response
    db, user = discovery
    book = books.PostSeries(title="千里", author_id=user.id, kind="long")
    db.add(book)
    await db.flush()
    ids = [uuid4() for _ in range(1200)]
    await db.execute(text("INSERT INTO posts (id,title,status) VALUES (:id,:title,:status)"), [
        {"id": uid.hex, "title": "灯塔" if n > 1195 else "旅途", "status": "draft" if n == 1199 else "published"}
        for n, uid in enumerate(ids, 1)])
    await db.execute(books.SeriesItem.__table__.insert(), [
        {"series_id": book.id, "post_id": uid, "sort_order": n} for n, uid in enumerate(ids, 1)])
    db.add(books.BookBookmark(user_id=user.id, post_id=ids[-1]))
    await db.flush()
    detail = await books.book_detail(book.id, Response(), db, user, 3, ids[-3])
    assert [row["number"] for row in detail["chapters"]] == [1197, 1198, 1200]
    assert detail["first_bookmark_id"] == ids[-1]
    page = await books.chapter_page(book.id, Response(), db, user, around=ids[-1])
    assert page["total"] == 1199 and page["page"] == 30 and len(page["chapters"]) == 39
    assert (await books.chapter_page(book.id, Response(), db, user, q="灯塔"))["total"] == 4
    assert (await books.chapter_page(book.id, Response(), db, user, q="第 1200 章"))["total"] == 1
    assert (await books.chapter_page(book.id, Response(), db, user, bookmarks_only=True))["total"] == 1


@pytest.mark.asyncio
async def test_cursor_and_following_filters_keep_ties_and_legacy_counts(discovery, monkeypatch):
    from datetime import datetime, timezone
    from uuid import UUID
    from fastapi import FastAPI
    from sqlalchemy.dialects.postgresql import asyncpg
    import httpx
    from app.routers import posts
    from app.core import cache
    db, author = discovery
    viewer = SimpleNamespace(id=uuid4(), followed_topics=["游记"])
    monkeypatch.setattr(cache, "get_redis", lambda: None)
    existing = {row[1] for row in (await db.execute(text("PRAGMA table_info(posts)")))}
    for column in posts.Post.__table__.columns:
        if column.name not in existing:
            kind = "INTEGER" if column.name in ("is_pinned", "is_essence", "like_count", "view_count", "read_minutes") else "TEXT"
            await db.execute(text(f"ALTER TABLE posts ADD COLUMN {column.name} {kind}"))
    await db.execute(text("UPDATE users SET level = 1"))
    await db.execute(text("CREATE TABLE polls (" + ",".join(c.name + " TEXT" for c in posts.Poll.__table__.columns) + ")"))
    await db.execute(text("CREATE TABLE follows (follower_id TEXT, following_id TEXT)"))
    await db.execute(text("INSERT INTO follows VALUES (:v,:a)"), {"v": viewer.id.hex, "a": author.id.hex})

    async def insert(n):
        await db.execute(text("INSERT INTO posts (id,title,author_id,created_at,status,content_md,post_type,tags,"
                              "is_pinned,is_essence,view_count,comment_count,like_count,declaration) VALUES ("
                              ":id,:title,:a,'2026-11-30 00:00:00.000000','published',:body,'post','游记',"
                              ":pin,0,1,1,1,'')"),
                         {"id": UUID(int=n).hex, "title": "Book " + str(n), "a": author.id.hex,
                          "body": "旅途" if n == 1 else "正文", "pin": int(n <= 2)})
    for n in range(1, 113):
        await insert(n)
    app = FastAPI()
    app.include_router(posts.router)
    app.dependency_overrides[posts.get_current_user] = lambda: viewer
    app.dependency_overrides[posts.get_db] = lambda: db
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://fixture") as client:
        first = await client.get("/posts", params={"compact": True, "size": 3})
        assert first.status_code == 200 and "X-Total-Count" not in first.headers
        assert [UUID(p["id"]).int for p in first.json()] == [2, 1, 112]
        await insert(113)
        page2 = await client.get("/posts", params={"compact": True, "size": 3, "cursor": first.headers["X-Next-Cursor"]})
        assert [UUID(p["id"]).int for p in page2.json()] == [111, 110, 109]
        exact = await client.get("/posts", params={"size": 10})
        assert exact.headers["X-Total-Count"] == "113" and "X-Next-Cursor" not in exact.headers
        following = await client.get("/posts/feed/following", params={"size": 24, "page": 5})
        assert len(following.json()) == 17 and following.headers["X-Has-More"] == "0"
        body = await client.get("/posts/feed/following", params={"source": "topics", "topic": "游记", "q": "旅途"})
        assert [UUID(p["id"]).int for p in body.json()] == [1]
        for order in ("comments", "oldest", "relevance"):
            options = {"size": 1, "compact": True, "q": "Book", "sort_by": order}
            first = await client.get("/posts", params=options)
            second = await client.get("/posts", params={**options, "cursor": first.headers["X-Next-Cursor"]})
            assert [UUID(p.json()[0]["id"]).int for p in (first, second)] == [2, 1]
    stamp = datetime.now(timezone.utc)
    hot = posts._ordered_feed(posts.select(posts.Post), "hot", None, posts.Post.created_at, as_of=stamp)
    assert "hot_rank" in str(hot.compile(dialect=asyncpg.dialect()))
    item = SimpleNamespace(id=uuid4(), content_md="测试")
    assert posts._feed_minutes(item) == 1
    item.content_md = "章节" * 1000
    assert posts._feed_minutes(item) == posts.extract_toc_and_reading_time(item.content_md)[1] > 1


@pytest.mark.asyncio
async def test_persisted_read_time_updates_on_publish_and_edit(discovery):
    from sqlalchemy import select
    from app.routers import posts
    db, author = discovery
    existing = {row[1] for row in (await db.execute(text("PRAGMA table_info(posts)")))}
    for column in posts.Post.__table__.columns:
        if column.name not in existing:
            kind = "INTEGER" if column.name == "read_minutes" else "TEXT"
            await db.execute(text(f"ALTER TABLE posts ADD COLUMN {column.name} {kind}"))
    item = posts.Post(author_id=author.id, title="标题", content_md="短文", content_html="", status="scheduled")
    db.add(item)
    await db.flush()
    assert item.read_minutes == 1
    item.status = "published"
    item.content_md = "中文" * 1000
    await db.flush()
    stored = await db.scalar(select(posts.Post.read_minutes).where(posts.Post.id == item.id))
    assert stored == posts.extract_toc_and_reading_time(item.content_md)[1] == 6
    item.content_md = "简短编辑"
    await db.flush()
    assert await db.scalar(select(posts.Post.read_minutes).where(posts.Post.id == item.id)) == 1
