"""DeepCommunity 桌宠 API。客户端只能提交命令，所有状态与奖励在服务端结算。"""
from copy import deepcopy
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db
from app.core.timezone import utc_now
from app.models.desktop_pet import DesktopPet, DesktopPetAction
from app.models.user import User
from app.routers.deps import get_current_user
from app.services.desktop_pet import FOOD, JOBS, PetError, apply_action, new_pet, settle, work_block_reason

router = APIRouter(prefix="/desktop-pet", tags=["桌面宠物"])


class PetCommand(BaseModel):
    action: str = Field(min_length=1, max_length=32)
    value: str = Field(default="", max_length=64)
    requestId: UUID

    model_config = {"populate_by_name": True, "extra": "forbid"}


def now_ms() -> int:
    return int(utc_now().timestamp() * 1000)


def apply_test_mode(state: dict, enabled: bool) -> None:
    if not enabled:
        return
    state.update(satiety=100, mood=100, energy=100, coins=2_147_483_647)
    state["inventory"] = dict.fromkeys(FOOD, 999999)


def response(state: dict, now: int, event: str | None = None, test_mode: bool = False) -> dict:
    result = {"state": state, "serverNow": now, "testMode": test_mode,
              "workBlocks": {key: work_block_reason(state, key, test_mode=test_mode) for key in JOBS}}
    if event:
        result["settledEvent"] = event
        result["event"] = event
        if event == "actionError":
            result["actionError"] = "不能开始这项活动，请查看打工限制说明。"
    return result


async def locked_pet(db: AsyncSession, user_id: UUID, now: int) -> tuple[DesktopPet, bool]:
    row = await db.scalar(select(DesktopPet).where(DesktopPet.user_id == user_id).with_for_update())
    if row is not None:
        return row, False
    state = new_pet(now)
    if await db.scalar(select(User.role).where(User.id == user_id)) == "super_admin":
        apply_test_mode(state, True)
    row = DesktopPet(user_id=user_id, state=state)
    db.add(row)
    await db.flush()
    return row, True


@router.get("")
async def get_pet(user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    now = now_ms()
    row, created = await locked_pet(db, user.id, now)
    state = deepcopy(row.state)
    event = "adopted" if created else settle(state, now, test_mode=user.role == "super_admin")
    apply_test_mode(state, user.role == "super_admin")
    state["communityBadge"] = state.get("badge")
    public_state = {key: value for key, value in state.items() if key != "badge"}
    row.state = state
    await db.commit()
    return response(public_state, now, event, user.role == "super_admin")


@router.post("")
async def pet_action(command: PetCommand, user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    now = now_ms()
    row, _ = await locked_pet(db, user.id, now)
    prior = await db.get(DesktopPetAction, (user.id, command.requestId))
    if prior:
        state = deepcopy(row.state)
        event = prior.event
        settled = settle(state, now, test_mode=user.role == "super_admin")
        apply_test_mode(state, user.role == "super_admin")
        state["communityBadge"] = state.get("badge")
        public_state = {key: value for key, value in state.items() if key != "badge"}
        event = settled or event
        row.state = state
        await db.commit()
        return response(public_state, now, event, user.role == "super_admin")

    state = deepcopy(row.state)
    event = settle(state, now, test_mode=user.role == "super_admin")
    apply_test_mode(state, user.role == "super_admin")
    state["communityBadge"] = state.get("badge")
    candidate = deepcopy(state)
    try:
        action_event = apply_action(candidate, command.action, command.value, now, test_mode=user.role == "super_admin")
    except PetError as exc:
        test_mode = user.role == "super_admin"
        await db.rollback()
        public_state = {key: value for key, value in state.items() if key != "badge"}
        result = response(public_state, now, "actionError", test_mode)
        result["actionError"] = str(exc)
        return result
    state = candidate
    apply_test_mode(state, user.role == "super_admin")
    event = action_event or event
    row.state = state
    public_state = {key: value for key, value in state.items() if key != "badge"}
    await db.flush()
    await db.execute(insert(DesktopPetAction).values(
        user_id=user.id, request_id=command.requestId,
        action=command.action, value=command.value, event=event,
    ).on_conflict_do_nothing(index_elements=[DesktopPetAction.user_id, DesktopPetAction.request_id]))
    await db.commit()
    return response(public_state, now, event, user.role == "super_admin")
