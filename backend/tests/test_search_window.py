from uuid import uuid4

import pytest
from sqlalchemy import create_engine, text
from sqlalchemy.orm import Session
from app.routers.chat import _search_window, GroupMessage, User


@pytest.mark.asyncio
async def test_anchor_in_large_conversation_orders_neighbours():
    engine = create_engine("sqlite://")
    with Session(engine) as session:
        for model in (GroupMessage, User):
            cols = ",".join(f'"{c.name}" ' + ("INTEGER" if c.name in ("seq_id", "is_recalled") else "TEXT")
                            for c in model.__table__.columns)
            session.execute(text(f"CREATE TABLE {model.__tablename__} ({cols})"))
        user, room = uuid4(), uuid4()
        session.execute(text("INSERT INTO users(id) VALUES (:u)"), {"u": user.hex})
        ids = [uuid4() for _ in range(100)]
        for i, msg in enumerate(ids):
            session.execute(text("INSERT INTO group_messages(id,room_id,sender_id,seq_id,created_at,is_recalled) "
                                 "VALUES (:id,:room,:u,:seq,:at,0)"),
                            dict(id=msg.hex,room=room.hex,u=user.hex,seq=i,at="2026-01-01 12:00:00.000000"))
        class Local:
            async def execute(self, stmt):
                return session.execute(stmt)
        rows = await _search_window(Local(), GroupMessage, [GroupMessage.room_id == room], "", ids[25], 30)
        assert [m.seq_id for m, _ in rows] == list(range(15,36))


@pytest.mark.asyncio
async def test_group_search_filters_and_stable_older_page():
    from datetime import date
    from app.routers.chat import _group_search_filters
    engine = create_engine("sqlite://")
    with Session(engine) as session:
        for model in (GroupMessage, User):
            cols = ",".join(f'"{c.name}" ' + ("INTEGER" if c.name in ("seq_id", "is_recalled") else "TEXT")
                            for c in model.__table__.columns)
            session.execute(text(f"CREATE TABLE {model.__tablename__} ({cols})"))
        room, user = uuid4(), uuid4()
        session.execute(text("INSERT INTO users(id, username, nickname) VALUES (:u, 'reader', '小山')"),
                        {"u": user.hex})
        def add(seq, content, at="2026-01-01 16:00:00.123456", recalled=False):
            session.execute(text("INSERT INTO group_messages(id,room_id,sender_id,seq_id,created_at,is_recalled,content,msg_type) "
                                 "VALUES (:id,:room,:u,:seq,:at,:recalled,:body,'text')"),
                            dict(id=uuid4().hex, room=room.hex, u=user.hex, seq=seq, at=at, recalled=recalled, body=content))
        add(0, "/uploads/a.jpg", "2026-01-01 15:59:59.000000")
        add(1, "山景\n/uploads/a.jpg")
        add(2, "https://example.invalid/news")
        add(3, "/uploads/stickers/cat.webp")
        add(4, "山景\nhttps://example.invalid/uploads/a.png")
        add(5, "/uploads/b.webp", recalled=True)
        add(6, "/uploads/c.png", "2026-01-02 16:00:00.000000")

        class Local:
            async def execute(self, stmt):
                return session.execute(stmt)

        async def find(kind, sender, q="", before=None):
            day = date(2026, 1, 2)
            return await _search_window(Local(), GroupMessage, [GroupMessage.room_id == room], q, None, 1,
                                        filters=_group_search_filters(sender, day, day, kind), before_id=before)
        page = await find("image", "小山")
        assert page[0][0].seq_id == 4
        add(7, "/uploads/new.png")
        assert (await find("image", "@reader", "山景", page[0][0].id))[0][0].seq_id == 1
        assert (await find("link", "read"))[0][0].seq_id == 2
        assert not await find("image", "@nobody")
