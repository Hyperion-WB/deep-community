"""Festival calendar and theme metadata (site dates use Asia/Shanghai)."""
from datetime import date, datetime, time, timedelta
from typing import Optional
from zoneinfo import ZoneInfo

from lunar_python import Solar

SITE_TZ = ZoneInfo("Asia/Shanghai")
FESTIVALS = {
    "newyear": {"code": "festival_newyear", "name": "元旦", "icon": "✨", "wish": "新年新气象，愿你的每一天都闪闪发光！"},
    "valentine": {"code": "festival_valentine", "name": "情人节", "icon": "💝", "wish": "愿爱意与温柔常伴左右。"},
    "aprilfool": {"code": "festival_aprilfool", "name": "愚人节", "icon": "🤡", "wish": "愿今天充满轻松和笑声！"},
    "labor": {"code": "festival_labor", "name": "劳动节", "icon": "🌷", "wish": "辛苦了，愿你享受属于自己的假期时光。"},
    "children": {"code": "festival_children", "name": "儿童节", "icon": "🎈", "wish": "愿你永远保有好奇与童心。"},
    "halloween": {"code": "festival_halloween", "name": "万圣节", "icon": "🎃", "wish": "愿今天有趣又不吓人！"},
    "singles": {"code": "festival_singles", "name": "双十一", "icon": "🛍️", "wish": "愿你喜欢的都如愿以偿。"},
    "xmas_eve": {"code": "festival_xmas_eve", "name": "平安夜", "icon": "🎄", "wish": "愿你平安喜乐，夜夜好梦。"},
    "christmas": {"code": "festival_christmas", "name": "圣诞节", "icon": "🎅", "wish": "愿圣诞的喜悦陪伴你整个冬天。"},
    "spring": {"code": "festival_spring", "name": "春节", "icon": "🧧", "wish": "新春快乐，万事顺遂，阖家安康！"},
    "lantern": {"code": "festival_lantern", "name": "元宵节", "icon": "🏮", "wish": "愿团圆和甜蜜常伴左右。"},
    "dragonboat": {"code": "festival_dragonboat", "name": "端午节", "icon": "🐉", "wish": "端午安康，愿生活清爽顺意。"},
    "qixi": {"code": "festival_qixi", "name": "七夕", "icon": "🌌", "wish": "愿每份真挚的心意都被珍惜。"},
    "midautumn": {"code": "festival_midautumn", "name": "中秋节", "icon": "🌕", "wish": "月圆人团圆，愿你心中常有圆满。"},
    "double_ninth": {"code": "festival_double_ninth", "name": "重阳节", "icon": "🍂", "wish": "愿秋日安康，常伴美好风景。"},
    "winter_solstice": {"code": "festival_winter_solstice", "name": "冬至", "icon": "🥟", "wish": "冬至添岁，愿你三餐有暖，四季皆安。"},
    "laba": {"code": "festival_laba", "name": "腊八节", "icon": "🥣", "wish": "一碗腊八粥，暖胃也暖心。"},
    "spring_eve": {"code": "festival_spring_eve", "name": "除夕", "icon": "🧨", "wish": "灯火照团圆，辞旧迎新岁。"},
    "lichun": {"code": "festival_lichun", "name": "立春", "icon": "🌱", "wish": "春风有信，万物生长。"},
    "qingming": {"code": "festival_qingming", "name": "清明", "icon": "🌿", "wish": "清风寄思念，愿故人安息，生者安康。"},
}
SOLAR_DAYS = {(1, 1): "newyear", (2, 14): "valentine", (4, 1): "aprilfool", (5, 1): "labor", (6, 1): "children", (10, 31): "halloween", (11, 11): "singles", (12, 24): "xmas_eve", (12, 25): "christmas"}
LUNAR_DAYS = {(1, 1): "spring", (1, 15): "lantern", (5, 5): "dragonboat", (7, 7): "qixi", (8, 15): "midautumn", (9, 9): "double_ninth", (12, 8): "laba"}
SOLAR_TERMS = {"冬至": "winter_solstice", "立春": "lichun", "清明": "qingming"}


def all_festival_defs() -> list[dict]:
    return list(FESTIVALS.values())


def festival_on(today: date) -> Optional[dict]:
    solar_key = SOLAR_DAYS.get((today.month, today.day))
    lunar = Solar.fromYmd(today.year, today.month, today.day).getLunar()
    lunar_key = LUNAR_DAYS.get((lunar.getMonth(), lunar.getDay())) if lunar.getMonth() > 0 else None
    if lunar_key:
        return FESTIVALS[lunar_key]
    # 除夕可能在腊月廿九或三十，按农历库判定。
    if lunar.getMonth() == 12 and "除夕" in lunar.getFestivals():
        return FESTIVALS["spring_eve"]
    term = SOLAR_TERMS.get(lunar.getJieQi())
    if term:
        return FESTIVALS[term]
    return FESTIVALS.get(solar_key) if solar_key else None


def today_festival(today: Optional[date] = None) -> Optional[dict]:
    local_today = today or datetime.now(SITE_TZ).date()
    if isinstance(local_today, datetime):
        local_today = local_today.astimezone(SITE_TZ).date() if local_today.tzinfo else local_today.date()
    return festival_on(local_today)


def _next_festival_date(today: date) -> date:
    for offset in range(1, 371):
        candidate = today + timedelta(days=offset)
        if festival_on(candidate):
            return candidate
    return today + timedelta(days=371)


def next_festival_datetime(today: Optional[date] = None) -> datetime:
    target = _next_festival_date(today or datetime.now(SITE_TZ).date())
    return datetime.combine(target, time.min, SITE_TZ)
