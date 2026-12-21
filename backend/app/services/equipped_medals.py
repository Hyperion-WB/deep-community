from datetime import datetime
import json

from sqlalchemy import and_, or_, select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.achievement import AchievementDef, UserAchievement
from app.models.desktop_pet import DesktopPet
from app.models.user import User
from app.services.desktop_pet import level
from app.services.festival import SITE_TZ


def public_medals(user: User | None) -> list[dict[str, str]]:
    """Serialize the single worn medal from the already-loaded author."""
    if not user or not user.equipped_medals:
        return []
    today = None
    medals = []
    for medal in user.equipped_medals[:1]:
        if medal.get("day"):
            today = today or datetime.now(SITE_TZ).date().isoformat()
            if medal["day"] != today:
                continue
        medals.append({key: medal[key] for key in ("code", "name", "icon")})
    return medals


def first_pet_medal(medals: list[dict[str, str]]) -> int | None:
    for medal in medals:
        if medal["code"].startswith("desktop_pet_"):
            return int(medal["code"].rsplit("_", 1)[1])
    return None


def pet_medal(rank: int) -> dict[str, str]:
    return {"code": f"desktop_pet_{rank}", "name": f"桌宠勋章 Lv.{rank}", "icon": "award", "category": "pet"}


async def available_medals(db: AsyncSession, user: User, codes: list[str] | None = None) -> list[dict[str, str]]:
    if codes == []:
        return []
    today = datetime.now(SITE_TZ).date()
    medals = []
    if codes is None or any(code.startswith("desktop_pet_") for code in codes):
        exp = await db.scalar(select(DesktopPet.state["exp"]).where(DesktopPet.user_id == user.id))
        if isinstance(exp, int):
            for rank in range(1, min(level(exp), 7) + 1):
                code = f"desktop_pet_{rank}"
                if codes is None or code in codes:
                    medals.append(pet_medal(rank))
    query = (
        select(AchievementDef, UserAchievement.unlocked_at)
        .outerjoin(UserAchievement, and_(
            UserAchievement.code == AchievementDef.code, UserAchievement.user_id == user.id,
            UserAchievement.revoked_at.is_(None),
        ))
        .where(AchievementDef.active.is_(True))
        .order_by(AchievementDef.category, AchievementDef.sort, AchievementDef.tier.desc(), AchievementDef.code)
    )
    if user.role == "super_admin":
        query = query.where(or_(UserAchievement.id.is_not(None), AchievementDef.hidden.is_(True)))
    else:
        query = query.where(UserAchievement.id.is_not(None))
    if codes is not None:
        query = query.where(AchievementDef.code.in_(codes))
    for definition, unlocked_at in (await db.execute(query)).all():
        category = {"hidden": "egg", "series": "normal", "festival": "limited", "special": "special", "custom": "custom"}.get(definition.category, "normal")
        view = {"code": definition.code, "name": definition.name, "icon": definition.icon, "category": category}
        if definition.code.startswith("festival_"):
            if not unlocked_at or unlocked_at.astimezone(SITE_TZ).date() != today:
                continue
            view["day"] = today.isoformat()
        medals.append(view)
    return medals
