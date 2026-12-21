"""Pure, timestamp-driven transitions for one group's undercover queue."""
from dataclasses import dataclass, replace
from typing import Literal

MATCH_SECONDS = 180
RETRY_SECONDS = 10
MATCH_MIN, MATCH_TARGET = 5, 10


@dataclass(frozen=True)
class MatchQueue:
    phase: Literal["idle", "searching", "retry"] = "idle"
    deadline: int = 0
    round_id: str | None = None
    members: tuple[str, ...] = ()
    continued: tuple[str, ...] = ()


@dataclass(frozen=True)
class MatchEvent:
    phase: Literal["retry", "matched"]
    round_id: str
    members: tuple[str, ...]


def advance_match(queue: MatchQueue, now: int, eligible: set[str], next_round_id: str):
    """No clock reads or database I/O; caller advances under a row lock."""
    members = tuple(dict.fromkeys(member for member in queue.members if member in eligible))[:MATCH_TARGET]
    if not members or not queue.round_id:
        return MatchQueue(), None
    queue = replace(queue, members=members,
                    continued=tuple(member for member in queue.continued if member in members))
    # Reaching ten is an immediate start even while the retry prompt is visible.
    if len(members) >= MATCH_TARGET:
        return MatchQueue(), MatchEvent("matched", queue.round_id, members)
    if queue.phase == "retry":
        if now < queue.deadline:
            return queue, None
        queue = MatchQueue("searching", now + MATCH_SECONDS, next_round_id, members)
    if now >= queue.deadline and len(members) >= MATCH_MIN:
        return MatchQueue(), MatchEvent("matched", queue.round_id, members)
    if now >= queue.deadline:
        return (
            replace(queue, phase="retry", deadline=now + RETRY_SECONDS, continued=()),
            MatchEvent("retry", queue.round_id, members),
        )
    return queue, None


def enqueue(queue: MatchQueue, player: str, now: int, next_round_id: str) -> MatchQueue:
    if player in queue.members or len(queue.members) >= MATCH_TARGET:
        return queue
    if queue.phase == "idle":
        return MatchQueue("searching", now + MATCH_SECONDS, next_round_id, (player,))
    return replace(queue, members=queue.members + (player,))


def withdraw(queue: MatchQueue, player: str) -> MatchQueue:
    rest = tuple(member for member in queue.members if member != player)
    if not rest:
        return MatchQueue()
    return replace(queue, members=rest, continued=tuple(member for member in queue.continued if member != player))


def confirm_retry(queue: MatchQueue, player: str) -> MatchQueue:
    if queue.phase != "retry" or player not in queue.members or player in queue.continued:
        return queue
    return replace(queue, continued=queue.continued + (player,))
