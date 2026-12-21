"""Visit taxonomy and cross-worker idempotency without a live DB."""
import asyncio
from unittest.mock import AsyncMock

from app.routers.ops import visit_category, VisitPayload
from app.services import ops_service as s


def test_visit_categories_hide_private_path():
    assert visit_category("/p/private-post", False) == ("/view/article", "/p/private-post")
    assert visit_category("/u/private-user", False) == ("/profile", "/u/private-user")
    assert visit_category("/secret/custom", False) == ("/other", "/other")
    assert visit_category("/u/private-user", True) is None
    assert visit_category("/game/group/undercover", True) == ("/game/group/undercover", "/game/group/undercover")
    assert visit_category("/view/farm/workshop", True) is None
    assert visit_category("/game/arcade/snake", True) == ("/game/arcade/snake", "/game/arcade/snake")
    assert VisitPayload(path="/home").event_id is None


def test_new_events_distinguish_real_revisits(monkeypatch):
    class Redis:
        def __init__(self):
            self.seen = set()
        async def eval(self, script, count, event_key, rate_key, limit):
            assert count == 2 and limit == 120 and "EXISTS" in script
            if event_key in self.seen:
                return 0
            self.seen.add(event_key); return 1
    redis = Redis()
    monkeypatch.setattr(s, "get_redis", lambda: redis)
    async def run():
        assert await s._allow_event("anonymous", "one")
        assert not await s._allow_event("anonymous", "one")
        assert await s._allow_event("anonymous", "two")
    asyncio.run(run())


def test_redis_down_event_fallback(monkeypatch):
    class Unavailable:
        eval = AsyncMock(side_effect=OSError())
    monkeypatch.setattr(s, "get_redis", lambda: Unavailable())
    monkeypatch.setattr(s, "_dedupe_fallback", {})
    monkeypatch.setattr(s, "_event_rate_fallback", {})
    async def run():
        assert await s._allow_event("anonymous", "one")
        assert not await s._allow_event("anonymous", "one")
        for i in range(119):
            assert await s._allow_event("anonymous", str(i))
        assert not await s._allow_event("anonymous", "too-many")
    asyncio.run(run())
