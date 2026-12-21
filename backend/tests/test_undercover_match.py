from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock
from uuid import UUID, uuid4

from fastapi import HTTPException, Response
import pytest

from app.routers import undercover
from app.services.undercover_match import MatchQueue, advance_match, confirm_retry, enqueue, withdraw


def _search(count: int, now: int = 100) -> MatchQueue:
    queue = MatchQueue()
    round_id = str(uuid4())
    for _ in range(count):
        queue = enqueue(queue, str(uuid4()), now, round_id)
    return queue


@pytest.mark.parametrize("count", [5, 6, 9])
def test_undercover_match_starts_at_three_minutes_not_before(count):
    queue = _search(count)
    now = 100 + 180
    unchanged, notice = advance_match(queue, now - 1, set(queue.members), "next")
    assert (unchanged, notice) == (queue, None)
    cleared, notice = advance_match(queue, now, set(queue.members), "next")
    assert cleared == MatchQueue()
    assert notice is not None and notice.phase == "matched"
    assert notice.round_id == queue.round_id and notice.members == queue.members


def test_undercover_retry_selection_and_automatic_round_reset():
    queue = _search(4)
    now = 100 + 180
    retry, notice = advance_match(queue, now, set(queue.members), "next")
    assert retry.deadline == now + 10
    assert retry.phase == "retry" and notice.phase == "retry"
    assert retry.round_id == notice.round_id == queue.round_id
    continue_uid, leave_uid, *auto_uids = queue.members
    retry = confirm_retry(retry, continue_uid)
    retry = withdraw(retry, leave_uid)
    assert retry.continued == (continue_uid,)
    assert leave_uid not in retry.members
    assert advance_match(retry, now + 9, set(queue.members), "next") == (retry, None)
    revived, notice = advance_match(retry, now + 10, set(queue.members), "next")
    assert notice is None
    assert (revived.phase, revived.deadline, revived.round_id) == ("searching", now + 190, "next")
    assert set(revived.members) == {continue_uid, *auto_uids}
    assert revived.continued == ()


def test_undercover_reaching_ten_dedupes_and_starts_immediately_even_in_retry():
    queue = _search(4)
    four = set(queue.members)
    assert enqueue(queue, queue.members[0], 100, "duplicate") == queue
    retry, _ = advance_match(queue, 280, four, "next")
    for _ in range(6):
        retry = enqueue(retry, str(uuid4()), 281, "not-used")
    assert enqueue(retry, str(uuid4()), 281, "full") == retry
    cleared, notice = advance_match(retry, 281, set(retry.members), "next")
    assert len(set(notice.members)) == 10 and notice.phase == "matched"
    assert cleared == MatchQueue()
    assert advance_match(cleared, 282, set(retry.members), "next") == (MatchQueue(), None)


def test_undercover_ineligible_members_do_not_start_or_receive_matched_state():
    queue = _search(5)
    banned, *allowed = queue.members
    retry, notice = advance_match(queue, 280, set(allowed), "next")
    assert notice.phase == "retry"
    assert banned not in notice.members and banned not in retry.members
    assert advance_match(retry, 290, set(), "next") == (MatchQueue(), None)
    public = undercover._match_view(retry, banned, 282)
    assert public == {"phase": "retry", "count": 4, "target": 10, "min": 5, "remaining_seconds": 8,
                      "joined": False, "game_id": None, "round_id": queue.round_id, "confirmed": False}


@pytest.mark.asyncio
async def test_settled_game_uses_original_rules_and_only_private_matched_summary(monkeypatch):
    queue = _search(10)
    room = uuid4()
    row = SimpleNamespace(room_id=room, phase=queue.phase, deadline=queue.deadline,
                          round_id=UUID(queue.round_id), members=list(queue.members), continued=[])
    names = {uid: f"P{i}" for i, uid in enumerate(queue.members)}
    db = AsyncMock()
    db.add = Mock()
    monkeypatch.setattr(undercover, "_pick_words", AsyncMock(return_value=("甲词", "乙词")))
    cleared, (notice, game_id) = await undercover._settle_queue(db, row, 101, names)
    assert notice.phase == "matched" and cleared == MatchQueue()
    game, = db.add.call_args.args
    assert game.room_id == room and game.id == game_id
    assert game.state["players"] == names and game.state["phase"] == "speaking"
    assert len(game.state["undercovers"]) == 2
    assert game.state["words"] == ("甲词", "乙词")
    private = undercover._match_view(cleared, queue.members[0], 101, (game_id, game.state))
    assert private["game_id"] == str(game_id) and private["phase"] == "matched"
    for hidden in ("words", "undercovers", "host", "players"):
        assert hidden not in private
    assert (await undercover._settle_queue(db, row, 102, names)) == (MatchQueue(), None)
    db.add.assert_called_once()


@pytest.mark.asyncio
async def test_unauthorized_members_cannot_read_status_or_create_queue(monkeypatch):
    db = AsyncMock()
    monkeypatch.setattr(undercover, "_viewer", AsyncMock(side_effect=HTTPException(403)))
    with pytest.raises(HTTPException, match="403"):
        await undercover.match_status(uuid4(), Response(), SimpleNamespace(id=uuid4()), db)
    with pytest.raises(HTTPException, match="403"):
        await undercover.change_match(uuid4(), undercover.MatchAction(action="join"), Response(),
                                      SimpleNamespace(id=uuid4()), db)
    db.execute.assert_not_awaited()
    db.commit.assert_not_awaited()
