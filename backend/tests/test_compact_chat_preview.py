"""Group previews used by both clients, without a live chat or user data."""

import pytest

from app.routers.chat import _preview_text


@pytest.mark.parametrize(("kind", "content", "label"), [
    ("poll", '{"title":"周末去哪？","id":"opaque"}', "[群投票] 周末去哪？"),
    ("post_share", '{"post_id":"opaque","title":"读书会"}', "[文章分享] 读书会"),
    ("dice", '{"points":4}', "[掷骰子] 4 点"),
    ("chain", '{"kind":"accept","user_word":"水到渠成"}', "[成语接龙] 水到渠成"),
    ("feihua", '{"text":"令字：花"}', "[飞花令] 令字：花"),
    ("fortune", '{"text":"平安"}', "[每日求签] 平安"),
    ("fortune_card", '{"label":"吉"}', "[签文分享] 吉"),
    ("checkin", "今天来了", "[群签到] 今天来了"),
    ("poll", '{"title":', "[群投票]"),
])
def test_preview_for_compact_chat(kind, content, label):
    assert _preview_text(content, msg_type=kind) == label
    assert len(_preview_text(content, msg_type=kind, limit=6)) <= 6


def test_non_card_preview():
    assert _preview_text("普通消息", msg_type="text") == "普通消息"
