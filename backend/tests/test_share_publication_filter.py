"""The exemption uses persisted category slug, not a request flag or user role."""
from datetime import datetime, timezone
from types import SimpleNamespace
from unittest.mock import Mock, AsyncMock
from uuid import uuid4

import pytest
from fastapi import HTTPException
from app.models.post import Category, Post, PostEdit, PostSeries
from app.routers import posts, books
from app.schemas.post import PostCreateRequest, PostUpdateRequest, PostMoveCategoryRequest, BookDraft
from app.services import sensitive_service as words

BLOCK="虚构拦截测试词"
MASK="虚构替换测试词"
RAW=f"第一章：{BLOCK}与{MASK}"
REPLACE=f"第一章：{MASK}"

class StopAfterWrite(Exception):
    pass

@pytest.fixture(autouse=True)
def test_word_bank(monkeypatch):
    filter_=words.SensitiveFilter()
    filter_.add_word(BLOCK,"block")
    filter_.add_word(MASK,"replace")
    monkeypatch.setattr(words,"sensitive_filter",filter_)

def category(slug,id):
    return Category(id=id,slug=slug,name=slug)

def viewer():
    return SimpleNamespace(id=uuid4(),role="super_admin",status="active")

def result(obj):
    return SimpleNamespace(scalar_one_or_none=lambda:obj)

def test_scope_and_byte_preservation():
    raw=RAW+"\n\n **文本** 😀"
    assert words.scan_publication_text(raw,"share")== (False,[],raw)
    for slug in ("general","tech","news","Share",None):
        blocked,hits,masked=words.scan_publication_text(raw,slug)
        assert blocked and BLOCK in hits and MASK in hits and MASK not in masked
    # Non-publication callers are unchanged.
    assert words.sensitive_filter.scan(raw)[0]

@pytest.mark.asyncio
async def test_new_book_title_description_and_chapter_preserved():
    user=viewer()
    share=category("share",1)
    db=Mock()
    db.get=AsyncMock(return_value=share)
    db.flush=AsyncMock(side_effect=[None,StopAfterWrite()])
    req=PostCreateRequest(category_id=1,title=RAW,content_md=RAW+"\n\n<script>alert(1)</script>",
        source_type="original",source_ack=True,book=BookDraft(kind="long",title=RAW,description=RAW))
    with pytest.raises(StopAfterWrite):
        await posts.create_post(req,None,user,db)
    objects=[a.args[0] for a in db.add.call_args_list]
    book=next(o for o in objects if isinstance(o,PostSeries))
    post=next(o for o in objects if isinstance(o,Post))
    assert book.title==RAW and book.description==RAW
    assert post.title==RAW and RAW in post.content_md
    assert "<script>" not in post.content_html and RAW in post.content_html

@pytest.mark.asyncio
async def test_ordinary_post_still_blocks():
    user=viewer();db=Mock();db.get=AsyncMock(return_value=category("general",2))
    req=PostCreateRequest(category_id=2,title=RAW,content_md=RAW)
    with pytest.raises(HTTPException) as e:
        await posts.create_post(req,None,user,db)
    assert e.value.status_code==400
    db.add.assert_not_called()

def existing(user,cat,title=RAW,body=RAW):
    post=Post(id=uuid4(),author_id=user.id,category_id=cat.id,title=title,content_md=body,content_html=body,
              status="published",image_urls=None,post_type="post",declaration="",first_published_at=datetime.now(timezone.utc))
    post.category=cat
    return post

def update_db(post,target=None):
    db=Mock();db.execute=AsyncMock(return_value=result(post));db.scalar=AsyncMock(return_value=None)
    db.get=AsyncMock(return_value=target);db.commit=AsyncMock(side_effect=StopAfterWrite());db.flush=AsyncMock()
    return db

@pytest.mark.asyncio
async def test_edit_share_preserves_and_sanitizes(monkeypatch):
    user=viewer();post=existing(user,category("share",1),title="旧标题",body="旧正文")
    db=update_db(post);monkeypatch.setattr(posts,"mark_images_attached",AsyncMock())
    req=PostUpdateRequest(title=RAW,content_md=RAW+"\n<script>alert(1)</script>")
    with pytest.raises(StopAfterWrite):
        await posts.update_post(post.id,req,user,db)
    assert post.title==RAW and RAW in post.content_md and "<script>" not in post.content_html

@pytest.mark.asyncio
async def test_leave_share_rechecks_unchanged_title_and_body(monkeypatch):
    user=viewer();post=existing(user,category("share",1));db=update_db(post,category("tech",2))
    with pytest.raises(HTTPException) as e:
        await posts.update_post(post.id,PostUpdateRequest(category_id=2),user,db)
    assert e.value.status_code==400
    assert post.category_id==1
    db.commit.assert_not_awaited()
    # Replacement-only content can be moved, but must be masked and history kept.
    post.title=post.content_md=REPLACE;db=update_db(post,category("tech",2))
    monkeypatch.setattr(posts,"mark_images_attached",AsyncMock())
    with pytest.raises(StopAfterWrite):
        await posts.update_post(post.id,PostUpdateRequest(category_id=2),user,db)
    assert post.category_id==2 and MASK not in post.title and MASK not in post.content_md
    assert any(isinstance(c.args[0],PostEdit) for c in db.add.call_args_list)

@pytest.mark.asyncio
async def test_direct_category_move_does_not_bypass_other_category():
    user=viewer();share=category("share",1);tech=category("tech",2);post=existing(user,share);db=Mock()
    db.execute=AsyncMock(side_effect=[result(post),result(tech),result(share)])
    db.scalar=AsyncMock(return_value=None);db.commit=AsyncMock()
    with pytest.raises(HTTPException) as e:
        await posts.move_post_category(post.id,PostMoveCategoryRequest(category_id=2),user,db)
    assert e.value.status_code==400 and post.category_id==1
    db.commit.assert_not_awaited()

@pytest.mark.asyncio
async def test_share_draft_publication_does_not_rescan(monkeypatch):
    user=viewer();post=existing(user,category("share",1));post.status="draft"
    db=update_db(post);monkeypatch.setattr(posts,"mark_images_attached",AsyncMock())
    monkeypatch.setattr(posts,"record_user_activity",AsyncMock())
    monkeypatch.setattr(posts,"sync_poll_window",AsyncMock())
    with pytest.raises(StopAfterWrite):
        await posts.update_post(post.id,PostUpdateRequest(status="published"),user,db)
    assert post.status=="published" and post.title==RAW and post.content_md==RAW

@pytest.mark.asyncio
async def test_scheduled_publish_uses_resolved_category(monkeypatch):
    from contextlib import asynccontextmanager
    from app.tasks import scheduler as task
    from app.services import polls, ai_service
    user=viewer()
    share=existing(user,category("share",1))
    blocked=existing(user,category("tech",2))
    masked=existing(user,category("tech",2),REPLACE,REPLACE)
    for post in (share,blocked,masked): post.status="scheduled"
    db=Mock()
    db.execute=AsyncMock(side_effect=[SimpleNamespace(all=lambda:[(share,"share"),(blocked,"tech"),(masked,"tech")]),None])
    db.commit=AsyncMock()
    @asynccontextmanager
    async def sessions():
        yield db
    monkeypatch.setattr(task,"AsyncSessionLocal",sessions)
    monkeypatch.setattr(task,"acquire_job_lock",AsyncMock(return_value=True))
    monkeypatch.setattr(polls,"sync_poll_window",AsyncMock())
    monkeypatch.setattr(ai_service,"schedule_ai_comment",Mock())
    await task.publish_scheduled_posts()
    assert share.status=="published" and share.title==RAW and share.content_md==RAW
    assert blocked.status=="draft"
    assert masked.status=="published" and MASK not in masked.content_md
    assert db.execute.await_count==2  # one select, one review-queue insert for ordinary blocked article
