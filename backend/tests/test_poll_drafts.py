from app.schemas.post import PostDraftRequest


def test_partial_ballot_survives_draft_round_trip_and_legacy_omission():
    data = {"enabled": True, "title": "哪天见面", "options": ["周一", ""],
            "is_multiple": True, "max_choices": 2, "duration_days": 3}
    saved = PostDraftRequest(poll_draft=data)
    assert PostDraftRequest.model_validate_json(saved.model_dump_json()).poll_draft.model_dump() == data
    assert "poll_draft" not in PostDraftRequest(title="legacy").model_fields_set
    assert "poll_draft" in PostDraftRequest(poll_draft=None).model_fields_set
