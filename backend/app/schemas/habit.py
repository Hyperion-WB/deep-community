from datetime import date, datetime
from typing import Annotated, Literal
from uuid import UUID

from pydantic import BaseModel, Field, StringConstraints


Visibility = Literal["public", "private"]
Frequency = Literal["daily", "weekdays", "weekly"]
WeeklyTarget = Annotated[int, Field(ge=1, le=7)]
Title = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=60)]
Description = Annotated[str, StringConstraints(strip_whitespace=True, max_length=300)]
CommentText = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=500)]


class GoalCreate(BaseModel):
    frequency: Frequency = "daily"
    weekly_target: WeeklyTarget = 3
    title: Title
    description: Description = ""
    visibility: Visibility = "private"


class GoalUpdate(BaseModel):
    frequency: Frequency | None = None
    weekly_target: WeeklyTarget | None = None
    archived: bool | None = None
    title: Title | None = None
    description: Description | None = None
    visibility: Visibility | None = None


class CommentCreate(BaseModel):
    content: CommentText


class HabitUserView(BaseModel):
    id: UUID
    username: str
    nickname: str | None
    avatar_url: str | None


class GoalView(BaseModel):
    id: UUID
    owner: HabitUserView
    title: str
    description: str
    visibility: Visibility
    current_streak: int
    longest_streak: int
    checked_in_today: bool
    is_following: bool
    created_at: datetime


class PersonalGoalView(GoalView):
    frequency: Frequency
    weekly_target: WeeklyTarget
    archived: bool
    week_count: int
    week_quota: int
    due_today: bool


class EntryView(BaseModel):
    id: UUID
    goal: GoalView
    checkin_date: date
    is_makeup: bool
    is_public: bool
    content: str
    has_image: bool
    liked: bool
    like_count: int
    comment_count: int
    created_at: datetime


class CommentView(BaseModel):
    id: UUID
    author: HabitUserView
    content: str
    can_delete: bool
    created_at: datetime


class FollowView(BaseModel):
    is_following: bool


class LikeView(BaseModel):
    liked: bool
    like_count: int


class RankView(BaseModel):
    rank: int
    goal: GoalView
