from app.routers.users import NotificationPreferences


def test_defaults_categories_and_quiet_midnight():
    defaults = NotificationPreferences()
    assert not defaults.muted_types() and not defaults.is_quiet("23:59")
    opts = NotificationPreferences(quiet=True, replies=False)
    assert all(opts.is_quiet(t) for t in ("22:00", "23:59", "00:00", "07:59"))
    assert not opts.is_quiet("08:00")
    assert {"reply"} <= set(opts.muted_types())
    assert "mention" not in opts.muted_types()
    midday = NotificationPreferences(quiet=True, start="12:00", end="13:00")
    assert midday.is_quiet("12:00") and not midday.is_quiet("13:00")
