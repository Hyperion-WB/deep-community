from time import time
from types import SimpleNamespace
from unittest.mock import AsyncMock
from uuid import uuid4

from fastapi import Response
import pytest

from app.routers import undercover


@pytest.mark.asyncio
@pytest.mark.parametrize(("player_count", "expected"), [(6, 1), (7, 2), (10, 2)])
async def test_opening_assigns_undercover_roles(monkeypatch, player_count, expected):
    room_id, game_id = uuid4(), uuid4()
    players = {str(uuid4()): f"player{i}" for i in range(player_count)}
    host = next(iter(players))
    entry = undercover.UndercoverGame(id=game_id, room_id=room_id, state={
        "id": str(game_id), "host": host, "phase": "lobby", "round": 0, "mode": "free",
        "players": players, "alive": [], "history": [], "deadline": int(time()) + 60,
    })
    monkeypatch.setattr(undercover, "_viewer", AsyncMock(return_value=SimpleNamespace(role="owner")))
    monkeypatch.setattr(undercover, "_load", AsyncMock(return_value=entry))
    monkeypatch.setattr(undercover, "_pick_words", AsyncMock(return_value=("苹果", "梨")))
    monkeypatch.setattr(undercover, "_publish", AsyncMock())
    user = SimpleNamespace(id=host, username=players[host], nickname=None, is_bot=False)

    result = await undercover.change_game(
        room_id, undercover.GameAction(action="start", game_id=game_id), Response(), user, AsyncMock(),
    )

    assert result["two_undercovers_min_players"] == 7
    assert result["phase"] == "speaking"
    assert len(set(entry.state["undercovers"])) == expected
    assert set(entry.state["undercovers"]) <= players.keys()


def _playing(mode="free", phase="voting", members=None):
    members = members or [str(uuid4()) for _ in range(4)]
    return {
        "id": str(uuid4()), "phase": phase, "mode": mode, "round": 1,
        "host": members[0], "players": {p: f"P{i}" for i, p in enumerate(members)},
        "alive": list(members), "seat_order": list(members), "turn_order": list(members),
        "turn_index": 0, "speeches": {}, "votes": {}, "discussion": [],
        "history": [{"round": 1}], "deadline": int(time()) + 120,
        "words": ("苹果", "梨"), "undercover": members[2], "undercovers": members[2:4],
    }


@pytest.mark.parametrize("mode", ["free", "turns"])
def test_double_undercover_parity_can_vote_and_civilians_can_win(mode):
    now = int(time())
    state = _playing(mode, phase="speaking")
    a, b, spy_1, spy_2 = state["alive"]
    undercover._start_voting(state, now)
    assert state["phase"] == "voting"
    state["votes"] = {a: spy_1, b: spy_1, spy_1: a, spy_2: b}
    undercover._record_vote(state, now)
    assert state["phase"] == "speaking"
    assert state["alive"] == [a, b, spy_2]
    assert state["history"][0]["eliminated"] == spy_1
    undercover._start_voting(state, now)
    state["votes"] = {a: spy_2, b: spy_2, spy_2: a}
    undercover._record_vote(state, now)
    assert state["winner"] == "civilians"
    assert all("votes" not in outcome and "tie_votes" not in outcome for outcome in state["history"])


@pytest.mark.parametrize("mode", ["free", "turns"])
def test_second_tie_does_not_remove_first_voted_player(mode):
    now = int(time())
    state = _playing(mode)
    a, b, spy_1, spy_2 = state["alive"]
    state["votes"] = {a: spy_1, b: spy_1, spy_1: a, spy_2: a}
    undercover._record_vote(state, now)
    assert state["phase"] == "tie_speaking"
    assert set(state["tie_candidates"]) == {spy_1, a}
    undercover._start_voting(state, now)
    state["votes"] = {a: spy_1, b: spy_1, spy_1: a, spy_2: a}
    undercover._record_vote(state, now, tie=True)
    assert state["phase"] == "speaking"
    assert state["alive"] == [a, b, spy_1, spy_2]
    assert state["history"][0]["eliminated"] is None
    assert state["history"][0]["no_elimination_reason"] == "tie"


def test_empty_votes_keep_everyone_and_one_vs_one_finishes():
    state = _playing()
    now = int(time())
    undercover._record_vote(state, now)
    assert len(state["alive"]) == 4
    assert state["history"][0]["no_elimination_reason"] == "no_votes"
    state["alive"] = [state["alive"][0], state["undercovers"][0]]
    undercover._start_voting(state, now)
    assert state["winner"] == "undercover"


@pytest.mark.parametrize("phase", ["voting", "tie_voting", "finished"])
@pytest.mark.parametrize("can_manage", [False, True])
def test_secret_ballot_hides_even_legacy_targets_and_own_choice(phase, can_manage):
    state = _playing(phase=phase)
    a, b, spy_1, spy_2 = state["alive"]
    state["votes"] = {b: spy_1, a: spy_2}
    state["history"][0].update(votes={a: spy_1}, tie_votes={b: spy_2}, counts={spy_2: 2})
    result = undercover._view(state, a, int(time()), can_manage=can_manage)
    assert not ({"public_votes", "votes"} & result.keys())
    assert result["voted_ids"] == ([a, b] if phase != "finished" else [])
    assert result["has_voted"] == (phase != "finished")
    assert result["my_vote"] == ("anonymous" if phase != "finished" else None)
    assert result["my_vote"] not in state["players"]
    assert result["history"] == [{"round": 1, "counts": {spy_2: 2}}]


@pytest.mark.asyncio
@pytest.mark.parametrize("mode", ["free", "turns"])
async def test_only_accepted_speeches_use_group_exp(monkeypatch, mode):
    from fastapi import HTTPException
    state = _playing(mode, phase="speaking")
    a, b, spy_1, spy_2 = state["alive"]
    entry = undercover.UndercoverGame(id=uuid4(), room_id=uuid4(), state=state)
    entry.id = undercover.UUID(state["id"])
    member = SimpleNamespace(role="member")
    monkeypatch.setattr(undercover, "_viewer", AsyncMock(return_value=member))
    monkeypatch.setattr(undercover, "_load", AsyncMock(return_value=entry))
    monkeypatch.setattr(undercover, "_publish", AsyncMock())
    award = AsyncMock(return_value=2)
    monkeypatch.setattr(undercover, "_award_speech_exp", award)
    user = SimpleNamespace(id=a, username="P0", nickname=None, is_bot=False)
    db = AsyncMock()

    async def action(name, **fields):
        return await undercover.change_game(
            entry.room_id, undercover.GameAction(action=name, game_id=entry.id,
                round=1, **fields), Response(), user, db)

    turn = undercover._turn_key(state)
    result = await action("speak", text="放在桌上的东西", turn=turn)
    assert result["speech_exp_gain"] == 2
    award.assert_awaited_once_with(db, member, "放在桌上的东西")
    with pytest.raises(HTTPException) as duplicate:
        await action("speak", text="放在桌上的东西", turn=turn)
    assert duplicate.value.status_code == 409
    undercover._start_voting(state, int(time()))
    result = await action("discuss", text="大家可以再想想", turn=undercover._turn_key(state))
    assert "speech_exp_gain" not in result
    result = await action("vote", target=spy_1, turn=undercover._turn_key(state))
    assert "speech_exp_gain" not in result
    assert result["has_voted"] is True
    assert result["voted_ids"] == [a]
    assert "public_votes" not in result
    assert award.await_count == 1


def test_both_undercover_players_use_secret_word_filter():
    from fastapi import HTTPException
    state = _playing()
    for spy in state["undercovers"]:
        with pytest.raises(HTTPException) as error:
            undercover._public_text(state, spy, "我说的是梨")
        assert error.value.status_code == 400


def test_today_history_midnight_is_beijing_not_utc():
    from datetime import datetime, timezone
    previous = datetime(2026, 12, 14, 15, 59, 59, tzinfo=timezone.utc)
    start, end = undercover._history_day(previous)
    assert start.isoformat() == "2026-12-14T00:00:00+08:00"
    assert end.isoformat() == "2026-12-15T00:00:00+08:00"
    assert undercover._history_day(end.astimezone(timezone.utc))[0] == end


@pytest.mark.asyncio
async def test_history_lists_only_summary_and_paginates(monkeypatch):
    from datetime import datetime, timezone
    from sqlalchemy.dialects import postgresql
    room_id = uuid4()
    query = AsyncMock(return_value=SimpleNamespace(all=lambda: [
        SimpleNamespace(id=uuid4(), created_at=datetime.now(timezone.utc),
            state={**_playing(phase="finished"), "winner": "civilians", "reason": "结算"}) for _ in range(13)
    ]))
    db = SimpleNamespace(scalars=query)
    guard = AsyncMock()
    monkeypatch.setattr(undercover, "_viewer", guard)
    response = Response()
    user = SimpleNamespace(id=uuid4())
    payload = await undercover.today_history(room_id, response, 2, user, db)
    guard.assert_awaited_once_with(room_id, response, db, user)
    assert len(payload["items"]) == 12 and payload["has_more"] and payload["page"] == 2
    assert {"id", "created_at", "round", "mode", "winner", "reason", "players"} == payload["items"][0].keys()
    sql = str(query.await_args.args[0].compile(dialect=postgresql.dialect(), compile_kwargs={"literal_binds": True}))
    assert str(room_id) in sql and "finished" in sql and "LIMIT 13 OFFSET 12" in sql
