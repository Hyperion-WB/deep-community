"""Exercise the production board SQL with integer calendar days on isolated SQLite.
PostgreSQL DATE + INTEGER adds days; ordinal day numbers give SQLite the same arithmetic.
"""
import sqlite3
from datetime import date

from sqlalchemy.dialects import postgresql

from app.routers.stats import _ACTIVE_BOARD, _STREAK_BOARD


def fixture():
    db = sqlite3.connect(":memory:")
    db.row_factory = sqlite3.Row
    db.executescript("""
        CREATE TABLE users(id INT, role TEXT, status TEXT, active_days INT,
                           username TEXT, nickname TEXT, avatar_url TEXT, level INT);
        CREATE TABLE checkins(user_id INT, checkin_date INT);
        CREATE TABLE checkin_makeups(user_id INT, target_date INT);
        CREATE TABLE posts(author_id INT, created_at INT, status TEXT);
        CREATE TABLE comments(author_id INT, created_at INT, status TEXT);
        CREATE TABLE group_messages(sender_id INT, created_at INT);
    """)
    db.executemany("INSERT INTO users(id, role, status, active_days) VALUES(?,?,?,?)",
                   [(i, "super_admin" if i == 9 else "user", "banned" if i == 10 else "active", i) for i in range(1, 11)])
    return db


def test_current_streak_holes_overlap_today_yesterday_ties_and_top_five():
    db = fixture()
    today = date(2026, 3, 1).toordinal()
    for user, offsets in {1: [0, 1, 3, 4], 2: [1, 2], 3: [2, 3], 4: [0, 2],
                          5: [0], 6: [0], 7: [0], 8: [-1], 9: range(5)}.items():
        db.executemany("INSERT INTO checkins VALUES(?,?)", [(user, today - n) for n in offsets])
    db.executemany("INSERT INTO checkin_makeups VALUES(?,?)", [(4, today - 1), (1, today - 1)])
    rows = db.execute(str(_STREAK_BOARD), {"start": today - 400, "today": today, "yesterday": today - 1})
    assert [(r["id"], r["streak"]) for r in rows] == [(4, 3), (1, 2), (2, 2), (5, 1), (6, 1)]
    assert "LIMIT 5" in str(_STREAK_BOARD.compile(dialect=postgresql.dialect()))
    db.close()


def test_activity_weights_filters_and_deterministic_ties():
    db = fixture()
    db.executescript("""
        INSERT INTO posts VALUES (1,10,'published'),(1,10,'deleted'),(2,9,'published'),(9,10,'published'),(10,10,'published');
        INSERT INTO comments VALUES (1,10,'visible'),(1,10,'hidden'),(2,10,'visible');
        INSERT INTO group_messages VALUES (1,10),(2,10),(3,10),(3,10),(3,10);
        INSERT INTO checkins VALUES (1,10),(2,9);
    """)
    rows = db.execute(str(_ACTIVE_BOARD), {"since": 10, "since_date": 10})
    assert [(r["id"], r["score"]) for r in rows] == [(1, 8), (3, 3), (2, 3)]
    assert "LIMIT 5" in str(_ACTIVE_BOARD.compile(dialect=postgresql.dialect()))
    db.close()
