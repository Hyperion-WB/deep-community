from datetime import date, datetime
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.timezone import SITE_TZ


TASKS = {
    "checkin": ("完成今日签到", 2),
    "habit": ("完成任意一项自律打卡", 1),
    "like": ("点赞一篇他人的帖子", 1),
    "comment": ("评论一篇他人的帖子", 2),
    "post": ("首次发布一篇帖子", 3),
}
CARD_COST = 30


async def credit_daily_task(
    db: AsyncSession, user_id: UUID, code: str, day: date | None = None
) -> None:
    await db.execute(
        text("""
            WITH earned AS (
                INSERT INTO checkin_task_credits (user_id, task_day, task_code, points)
                VALUES (:uid, :day, :code, :points)
                ON CONFLICT (user_id, task_day, task_code) DO NOTHING
                RETURNING user_id, points
            )
            INSERT INTO checkin_task_wallets (user_id, points)
            SELECT user_id, points FROM earned
            ON CONFLICT (user_id) DO UPDATE
            SET points = checkin_task_wallets.points + EXCLUDED.points
        """),
        {
            "uid": user_id,
            "day": day if day is not None else datetime.now(SITE_TZ).date(),
            "code": code,
            "points": TASKS[code][1],
        },
    )


async def get_reward_balance(db: AsyncSession, user_id: UUID) -> tuple[int, int]:
    row = (await db.execute(
        text("SELECT points, cards FROM checkin_task_wallets WHERE user_id = :uid"),
        {"uid": user_id},
    )).one_or_none()
    return (row.points, row.cards) if row else (0, 0)


async def get_daily_rewards(db: AsyncSession, user_id: UUID, day: date) -> dict:
    points, cards = await get_reward_balance(db, user_id)
    completed = set((await db.execute(
        text("SELECT task_code FROM checkin_task_credits WHERE user_id = :uid AND task_day = :day"),
        {"uid": user_id, "day": day},
    )).scalars())
    return {
        "day": day.isoformat(),
        "points": points,
        "cards": cards,
        "card_cost": CARD_COST,
        "tasks": [
            {"code": code, "label": label, "points": reward, "done": code in completed}
            for code, (label, reward) in TASKS.items()
        ],
    }


async def redeem_card(db: AsyncSession, user_id: UUID, request_id: UUID) -> bool:
    # The caller serializes redemptions and makeup operations for this user.
    recorded = await db.scalar(
        text("""
            SELECT 1 FROM checkin_card_redemptions
            WHERE user_id = :uid AND request_id = :request
        """),
        {"uid": user_id, "request": request_id},
    )
    if recorded:
        return True
    redeemed = await db.scalar(
        text("""
            UPDATE checkin_task_wallets SET points = points - :cost, cards = cards + 1
            WHERE user_id = :uid AND points >= :cost RETURNING cards
        """),
        {"uid": user_id, "cost": CARD_COST},
    )
    if redeemed is None:
        return False
    await db.execute(
        text("""
            INSERT INTO checkin_card_redemptions (user_id, request_id, points)
            VALUES (:uid, :request, :cost)
        """),
        {"uid": user_id, "request": request_id, "cost": CARD_COST},
    )
    return True


async def use_reward_card(db: AsyncSession, user_id: UUID) -> bool:
    cards = await db.scalar(
        text("""
            UPDATE checkin_task_wallets SET cards = cards - 1
            WHERE user_id = :uid AND cards > 0 RETURNING cards
        """),
        {"uid": user_id},
    )
    return cards is not None
