"""Personal habit plans use site-local dates and Monday-to-Sunday weeks."""
from calendar import monthrange
from datetime import date, datetime, timedelta, timezone
from itertools import groupby

from app.core.timezone import SITE_TZ

DAY = timedelta(days=1)
DEFAULT = {"frequency": "daily", "weekly_target": 3, "archived": False}


def site_day(value: datetime) -> date:
    return (value if value.tzinfo else value.replace(tzinfo=timezone.utc)).astimezone(SITE_TZ).date()


def monday(day: date) -> date:
    return day - timedelta(days=day.weekday())


def plan_at(goal, day: date):
    key = max((key for key in goal.schedule if key <= day.isoformat()), default=None)
    return goal.schedule[key] if key else DEFAULT


def set_plan(goal, day: date, payload):
    current = plan_at(goal, day)
    plan = {key: current[key] if getattr(payload, key, None) is None else getattr(payload, key)
            for key in DEFAULT}
    goal.archived = plan["archived"]
    if current != plan:
        goal.schedule = {**goal.schedule, day.isoformat(): plan}


def week_segments(goal, start: date):
    created = site_day(goal.created_at)
    days = [start + DAY * i for i in range(7) if start + DAY * i >= created]
    for plan, group in groupby(days, key=lambda d: plan_at(goal, d)):
        yield plan, list(group)


def personal_progress(goal, today, recorded):
    plan, days = next((p, days) for p, days in week_segments(goal, monday(today)) if today in days)
    frequency = plan["frequency"]
    count = sum(d in recorded for d in days)
    quota = min(plan["weekly_target"], len(days))
    if frequency == "weekly":
        # A flexible goal only becomes mandatory when no spare day remains.
        before = count - int(today in recorded)
        due = quota - before >= sum(d >= today for d in days)
    else:
        due = frequency == "daily" or today.weekday() < 5
    return {**plan, "week_count": count, "week_quota": quota, "due_today": due and not goal.archived}


def month_bounds(first: date):
    last = first.replace(day=monthrange(first.year, first.month)[1])
    return monday(first), monday(last) + DAY * 6


def month_row(goal, first: date, today: date, records: dict):
    """Allocate weekly credits once, including weeks crossing month boundaries."""
    start, end = month_bounds(first)
    cells = []
    done = missed = pending = 0
    while start <= end:
        for plan, days in week_segments(goal, start):
            hits = [d for d in days if d in records]
            if plan["archived"]:
                required = set(hits) if plan["frequency"] != "weekdays" else {d for d in hits if d.weekday() < 5}
            elif plan["frequency"] == "weekly":
                quota = min(plan["weekly_target"], 7 - days[0].weekday())
                # Give priority to actual check-ins, defer unmet slots to the last available days.
                spare = [d for d in reversed(days) if d not in records]
                # Ending the plan midweek must not turn past flexible days into misses.
                unused_days = 6 - days[-1].weekday()
                required = set(hits[:quota] + spare[:max(0, quota - len(hits) - unused_days)])
            else:
                required = {d for d in days if plan["frequency"] == "daily" or d.weekday() < 5}
            for day in days:
                if day.month != first.month or (plan["archived"] and day not in records):
                    continue
                if day in records:
                    state = "done" if day in required else "extra"
                    done += int(state == "done")
                elif day not in required:
                    state = "rest"
                elif day < today:
                    state = "missed"
                    missed += 1
                elif day == today:
                    state = "pending"
                    pending += 1
                else:
                    state = "future"
                cells.append({"day": day.day, "state": state, "makeup": records.get(day, False)})
        start += DAY * 7
    return {"id": goal.id, "title": goal.title, "archived": goal.archived, "days": cells,
            "done": done, "missed": missed, "required": done + missed + pending}

