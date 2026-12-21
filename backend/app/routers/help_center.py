"""Community-maintained tutorial catalog and reviewed revisions."""
import re
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import Column, DateTime, ForeignKey, Index, Integer, String, Text, func, or_, select, update
from sqlalchemy.dialects.postgresql import UUID as PG_UUID
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import Base, get_db
from app.core.timezone import utc_now
from app.models.post import PostImage
from app.models.user import User
from app.models.system import Notification
from app.routers.deps import get_current_active_user, get_current_user, get_current_user_optional

router = APIRouter(prefix="/help", tags=["帮助中心"])


class HelpFolder(Base):
    __tablename__ = "help_folders"
    id = Column(PG_UUID(as_uuid=True), primary_key=True, default=uuid4)
    parent_id = Column(PG_UUID(as_uuid=True), ForeignKey("help_folders.id"), index=True)
    owner_id = Column(PG_UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"))
    title = Column(String(80), nullable=False)
    status = Column(String(12), nullable=False, default="pending")


class HelpGuide(Base):
    __tablename__ = "help_guides"
    id = Column(PG_UUID(as_uuid=True), primary_key=True, default=uuid4)
    folder_id = Column(PG_UUID(as_uuid=True), ForeignKey("help_folders.id"), nullable=False, index=True)
    author_id = Column(PG_UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"))
    title = Column(String(100), nullable=False)
    published_number = Column(Integer)
    updated_at = Column(DateTime(timezone=True), nullable=False, default=utc_now)


class HelpVersion(Base):
    __tablename__ = "help_versions"
    guide_id = Column(PG_UUID(as_uuid=True), ForeignKey("help_guides.id", ondelete="CASCADE"), primary_key=True)
    number = Column(Integer, primary_key=True)
    title = Column(String(100), nullable=False)
    body = Column(Text, nullable=False)
    status = Column(String(12), nullable=False)
    created_at = Column(DateTime(timezone=True), nullable=False, default=utc_now)
    __table_args__ = (Index("ix_help_versions_status", "status", "guide_id"),)


class HelpStaleReport(Base):
    __tablename__ = "help_stale_reports"
    guide_id = Column(PG_UUID(as_uuid=True), ForeignKey("help_guides.id", ondelete="CASCADE"), primary_key=True)
    number = Column(Integer, primary_key=True)
    reporter_id = Column(PG_UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)


class FolderInput(BaseModel):
    title: str = Field(min_length=1, max_length=80)
    parent_id: UUID | None = None


class GuideInput(BaseModel):
    title: str = Field(min_length=1, max_length=100)
    body: str = Field(max_length=60000)
    submit: bool = True
    base_number: int | None = Field(None, ge=1)


class GuideCreate(GuideInput):
    folder_id: UUID


def staff(user: User | None) -> bool:
    return bool(user and user.role in {"super_admin", "admin", "moderator"})


async def help_writer(user: User = Depends(get_current_user)) -> User:
    if user.status == "deleting":
        raise HTTPException(403, "账号正在注销")
    if user.role == "super_admin":
        return user
    return await get_current_active_user(user)


def can_revise(user: User | None, guide: HelpGuide) -> bool:
    return bool(user and (user.id == guide.author_id or user.role == "super_admin"))


def manages(user: User | None, folder: HelpFolder, root: HelpFolder | None = None) -> bool:
    return staff(user) or bool(user and (user.id == folder.owner_id or (root and user.id == root.owner_id)))


def title_of(title: str) -> str:
    title = " ".join(title.split())
    if not title:
        raise HTTPException(422, "请输入标题")
    return title


async def folder_context(db: AsyncSession, folder_id: UUID):
    folder = await db.get(HelpFolder, folder_id)
    if not folder:
        raise HTTPException(404, "专栏不存在")
    root = await db.get(HelpFolder, folder.parent_id) if folder.parent_id else None
    return folder, root


def public_folder(folder: HelpFolder, root: HelpFolder | None) -> bool:
    return folder.status == "published" and (not root or root.status == "published")


@router.get("/catalog")
async def catalog(user: User | None = Depends(get_current_user_optional), db: AsyncSession = Depends(get_db)):
    folders = (await db.scalars(select(HelpFolder).where(HelpFolder.status != "rejected")
                                .order_by(HelpFolder.title, HelpFolder.id))).all()
    by_id = {folder.id: folder for folder in folders}
    visible = {}
    for folder in folders:
        root = by_id.get(folder.parent_id)
        if public_folder(folder, root) or manages(user, folder, root):
            if not folder.parent_id or root:
                visible[folder.id] = folder

    if not visible:
        return {"folders": [], "guides": []}
    query = select(HelpGuide, User.username).outerjoin(User, User.id == HelpGuide.author_id)
    query = query.where(HelpGuide.folder_id.in_(visible))
    reviewable = [folder.id for folder in visible.values() if manages(user, folder, by_id.get(folder.parent_id))]
    filters = [HelpGuide.published_number.is_not(None)]
    pending = select(HelpVersion.guide_id).where(HelpVersion.status == "pending")
    if user:
        filters.extend([HelpGuide.author_id == user.id,
                        HelpGuide.folder_id.in_(reviewable) & HelpGuide.id.in_(pending)])
    rows = (await db.execute(query.where(or_(*filters)).order_by(HelpGuide.updated_at.desc()))).all()
    pending_ids = set((await db.scalars(pending.where(HelpVersion.guide_id.in_([guide.id for guide, _ in rows])))).all())
    return {
        "folders": [{"id": f.id, "parent_id": f.parent_id, "title": f.title, "status": f.status,
                     "can_manage": manages(user, f, by_id.get(f.parent_id)), "can_review": bool(user and user.role == "super_admin") and f.status == "pending"} for f in visible.values()],
        "guides": [{"id": g.id, "folder_id": g.folder_id, "title": g.title, "author": author,
                    "updated_at": g.updated_at, "published": g.published_number is not None,
                    "pending": g.id in pending_ids and bool(user and (user.id == g.author_id or g.folder_id in reviewable)),
                    "can_manage": manages(user, by_id.get(g.folder_id), by_id.get(by_id.get(g.folder_id).parent_id) if by_id.get(g.folder_id) else None)}
                   for g, author in rows],
    }


@router.post("/folders", status_code=201)
async def create_folder(data: FolderInput, user: User = Depends(help_writer), db: AsyncSession = Depends(get_db)):
    from sqlalchemy import text

    title = title_of(data.title)
    parent = None
    if data.parent_id:
        parent, root = await folder_context(db, data.parent_id)
        if root or not manages(user, parent):
            raise HTTPException(403, "只有专栏维护者可创建一级子分类")
    # Concurrent submissions for the same normalized folder name share one lock.
    key = f"help-folder:{data.parent_id}:{title.lower()}"
    await db.execute(text("SELECT pg_advisory_xact_lock(hashtextextended(:key, 0))"), {"key": key})
    existing = await db.scalar(select(HelpFolder.id).where(HelpFolder.parent_id == data.parent_id,
                               func.lower(HelpFolder.title) == title.lower(), HelpFolder.status != "rejected"))
    if existing:
        raise HTTPException(409, "已有同名专栏或子分类")
    folder = HelpFolder(owner_id=user.id, parent_id=data.parent_id, title=title,
                        status="published" if parent or user.role == "super_admin" else "pending")
    db.add(folder)
    await db.flush()
    if folder.status == "pending":
        applicant = user.nickname or user.username
        supers = (await db.scalars(select(User).where(User.role == "super_admin", User.id != user.id))).all()
        for admin in supers:
            db.add(Notification(
                receiver_id=admin.id, sender_id=user.id,
                action_type="help_folder_request", target_id=folder.id,
                brief=f"{applicant} 申请添加新专栏「{title}」，等待超级管理员审核",
            ))
    result = {"id": folder.id, "status": folder.status}
    await db.commit()
    return result


class ReviewInput(BaseModel):
    approve: bool


@router.post("/folders/{folder_id}/review")
async def review_folder(folder_id: UUID, data: ReviewInput, user: User = Depends(help_writer),
                        db: AsyncSession = Depends(get_db)):
    if user.role != "super_admin":
        raise HTTPException(403, "只有超级管理员可以审核新专栏")
    folder = await db.scalar(select(HelpFolder).where(HelpFolder.id == folder_id).with_for_update())
    if not folder or folder.status != "pending":
        raise HTTPException(404, "没有待审核的专栏")
    folder.status = "published" if data.approve else "rejected"
    if folder.owner_id and folder.owner_id != user.id:
        db.add(Notification(
            receiver_id=folder.owner_id, sender_id=user.id,
            action_type="help_folder_review", target_id=folder.id,
            brief=f"你申请的新专栏「{folder.title}」已{'通过审核' if data.approve else '被退回'}",
        ))
    await db.commit()
    return {"status": folder.status}


async def _edit_guide(db: AsyncSession, guide: HelpGuide, data: GuideInput, user: User,
                      folder: HelpFolder, root: HelpFolder | None):
    title = title_of(data.title)
    if data.submit and not data.body.strip():
        raise HTTPException(422, "提交审核前请填写教程正文")
    # Lock the guide before allocating a revision or reviewing it.
    number = (await db.scalar(select(func.max(HelpVersion.number)).where(HelpVersion.guide_id == guide.id)) or 0) + 1
    status = "draft"
    if data.submit:
        status = "published" if manages(user, folder, root) and public_folder(folder, root) else "pending"
    # An administrator revising another member's work must not replace a private draft.
    previous = (await db.scalars(select(HelpVersion).where(
        HelpVersion.guide_id == guide.id, HelpVersion.status.in_(["pending", "draft"])))).all()
    for item in previous:
        if guide.author_id == user.id or (item.status == "pending" and item.number == data.base_number):
            item.status = "superseded"
    db.add(HelpVersion(guide_id=guide.id, number=number, title=title, body=data.body, status=status))
    # Only claim the author's exact temporary uploads, including draft images.
    urls = set(re.findall(r"""(?:https?://[^\s)"'<>]+)?/uploads/[^\s)"'<>]+""", data.body))
    if urls:
        await db.execute(update(PostImage).where(
            PostImage.uploader_id == user.id, PostImage.status == "temp",
            PostImage.storage_path.in_(urls),
        ).values(status="attached"))
    if status == "published":
        guide.published_number = number
        guide.title = title
        guide.updated_at = utc_now()
    elif guide.published_number is None:
        guide.title = title
    await db.commit()
    return {"id": guide.id, "status": status}


@router.post("/guides", status_code=201)
async def create_guide(data: GuideCreate, user: User = Depends(help_writer), db: AsyncSession = Depends(get_db)):
    folder, root = await folder_context(db, data.folder_id)
    if (not public_folder(folder, root) and not manages(user, folder, root)) or "rejected" in {folder.status, root.status if root else ""}:
        raise HTTPException(404, "专栏尚不可投稿")
    guide = HelpGuide(folder_id=folder.id, author_id=user.id, title=title_of(data.title))
    db.add(guide)
    await db.flush()
    return await _edit_guide(db, guide, data, user, folder, root)


@router.put("/guides/{guide_id}")
async def edit_guide(guide_id: UUID, data: GuideInput, user: User = Depends(help_writer), db: AsyncSession = Depends(get_db)):
    guide = await db.scalar(select(HelpGuide).where(HelpGuide.id == guide_id).with_for_update())
    if not guide:
        raise HTTPException(404, "教程不存在")
    folder, root = await folder_context(db, guide.folder_id)
    if "rejected" in {folder.status, root.status if root else ""} or not can_revise(user, guide):
        raise HTTPException(403, "无法编辑这篇教程")
    if guide.author_id != user.id:
        if not data.submit:
            raise HTTPException(403, "只有原作者可以保存私人草稿")
        pending = await db.scalar(select(HelpVersion.number).where(
            HelpVersion.guide_id == guide.id, HelpVersion.status == "pending"))
        if not pending and not guide.published_number:
            raise HTTPException(404, "没有可编辑的公开版本或待审核稿件")
        if data.base_number is None:
            data.base_number = pending or guide.published_number
        if data.base_number not in (pending, guide.published_number):
            raise HTTPException(409, "稿件已更新，请刷新后重试")
    return await _edit_guide(db, guide, data, user, folder, root)


@router.get("/guides/{guide_id}")
async def read_guide(guide_id: UUID, user: User | None = Depends(get_current_user_optional), db: AsyncSession = Depends(get_db)):
    guide = await db.get(HelpGuide, guide_id)
    if not guide:
        raise HTTPException(404, "教程不存在")
    folder, root = await folder_context(db, guide.folder_id)
    can_manage = manages(user, folder, root)
    can_edit = can_revise(user, guide)
    if "rejected" in {folder.status, root.status if root else ""}:
        raise HTTPException(404, "教程不存在")
    published = await db.get(HelpVersion, (guide.id, guide.published_number)) if guide.published_number and public_folder(folder, root) else None
    latest = None
    if can_edit or can_manage:
        query = select(HelpVersion).where(HelpVersion.guide_id == guide.id)
        if guide.author_id != user.id:
            query = query.where(HelpVersion.status.in_(["pending", "published"]))
        # Keep outstanding submissions and author drafts accessible after an admin update.
        latest = await db.scalar(query.order_by(
            HelpVersion.status.in_(["pending", "draft"]).desc(), HelpVersion.number.desc()).limit(1))
    if not (published or latest):
        raise HTTPException(404, "教程尚未发布")
    history = []
    if can_manage:
        history = (await db.execute(select(HelpVersion.number, HelpVersion.created_at).where(
            HelpVersion.guide_id == guide.id, HelpVersion.status == "published",
        ).order_by(HelpVersion.number.desc()).limit(30))).all()
    def view(item):
        return {"number": item.number, "title": item.title, "body": item.body, "status": item.status} if item else None
    stale_reports = 0
    reported_stale = False
    if published and user:
        reported_stale = await db.get(HelpStaleReport, (guide.id, published.number, user.id)) is not None
        if can_manage:
            stale_reports = await db.scalar(select(func.count()).select_from(HelpStaleReport).where(
                HelpStaleReport.guide_id == guide.id, HelpStaleReport.number == published.number,
            )) or 0
    return {"id": guide.id, "folder_id": folder.id, "published": view(published), "latest": view(latest),
            "can_edit": can_edit, "can_save_draft": bool(user and user.id == guide.author_id),
            "can_review": can_manage and public_folder(folder, root),
            "reported_stale": reported_stale, "stale_reports": stale_reports,
            "history": [{"number": number, "created_at": date} for number, date in history]}


@router.post("/guides/{guide_id}/versions/{number}/review")
async def review_guide(guide_id: UUID, number: int, data: ReviewInput, user: User = Depends(help_writer),
                       db: AsyncSession = Depends(get_db)):
    guide = await db.scalar(select(HelpGuide).where(HelpGuide.id == guide_id).with_for_update())
    if not guide:
        raise HTTPException(404, "教程不存在")
    folder, root = await folder_context(db, guide.folder_id)
    if not manages(user, folder, root) or not public_folder(folder, root):
        raise HTTPException(403, "当前无法审核或恢复版本")
    version = await db.get(HelpVersion, (guide.id, number))
    if not version or version.status not in {"pending", "published"} or (not data.approve and version.status != "pending"):
        raise HTTPException(409, "该版本状态已变化")
    version.status = "published" if data.approve else "rejected"
    if data.approve:
        guide.published_number = number
        guide.title = version.title
        guide.updated_at = utc_now()
    await db.commit()
    return {"status": version.status}

@router.delete("/guides/{guide_id}")
async def delete_guide(guide_id: UUID, user: User = Depends(help_writer), db: AsyncSession = Depends(get_db)):
    guide = await db.get(HelpGuide, guide_id)
    if not guide:
        raise HTTPException(404, "教程不存在")
    folder, root = await folder_context(db, guide.folder_id)
    if not manages(user, folder, root) or (not guide.published_number and not await db.scalar(
        select(HelpVersion.number).where(HelpVersion.guide_id == guide.id, HelpVersion.status == "pending")
    )):
        raise HTTPException(403, "只能由维护者删除已发布或待审核教程")
    await db.delete(guide)
    await db.commit()
    return {"deleted": True}


@router.post("/guides/{guide_id}/versions/{number}/stale")
async def report_stale(guide_id: UUID, number: int, user: User = Depends(help_writer),
                       db: AsyncSession = Depends(get_db)):
    from sqlalchemy.dialects.postgresql import insert

    guide = await db.get(HelpGuide, guide_id)
    if not guide or guide.published_number != number:
        raise HTTPException(404, "该版本已更新，请刷新教程")
    folder, root = await folder_context(db, guide.folder_id)
    if not public_folder(folder, root):
        raise HTTPException(404, "教程尚未发布")
    await db.execute(insert(HelpStaleReport).values(guide_id=guide_id, number=number, reporter_id=user.id)
                     .on_conflict_do_nothing())
    await db.commit()
    return {"reported": True}


class HelpMessage(Base):
    __tablename__ = "help_messages"
    id = Column(PG_UUID(as_uuid=True), primary_key=True, default=uuid4)
    guide_id = Column(PG_UUID(as_uuid=True), ForeignKey("help_guides.id", ondelete="CASCADE"))
    parent_id = Column(PG_UUID(as_uuid=True), ForeignKey("help_messages.id", ondelete="CASCADE"), index=True)
    author_id = Column(PG_UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"))
    number = Column(Integer)
    line = Column(Integer)
    quote = Column(String(240))
    body = Column(Text, nullable=False)
    accepted_id = Column(PG_UUID(as_uuid=True))
    created_at = Column(DateTime(timezone=True), nullable=False, default=utc_now)
    __table_args__ = (Index("ix_help_threads", "guide_id", "parent_id", "created_at"),)


class MessageInput(BaseModel):
    body: str = Field(min_length=1, max_length=2000)
    number: int | None = Field(None, ge=1)
    line: int | None = Field(None, ge=1)


async def discussion_context(db, guide_id, user):
    if guide_id is None:
        return None, staff(user)
    guide = await db.get(HelpGuide, guide_id)
    if not guide or not guide.published_number:
        raise HTTPException(404, "教程尚未发布")
    folder, root = await folder_context(db, guide.folder_id)
    if not public_folder(folder, root):
        raise HTTPException(404, "专栏尚未发布")
    return guide, manages(user, folder, root)


@router.get("/questions")
async def questions(guide_id: UUID | None = None, page: int = 1,
                    user: User | None = Depends(get_current_user_optional), db: AsyncSession = Depends(get_db)):
    _, moderate = await discussion_context(db, guide_id, user)
    query = select(HelpMessage, User.username).outerjoin(User, User.id == HelpMessage.author_id)
    rows = (await db.execute(query.where(HelpMessage.guide_id == guide_id, HelpMessage.parent_id.is_(None))
                             .order_by(HelpMessage.created_at.desc(), HelpMessage.id)
                             .offset(max(0, page - 1) * 10).limit(11))).all()

    def view(item, author):
        return dict(id=item.id, author=author, body=item.body, created_at=item.created_at,
                    can_delete=moderate or bool(user and item.author_id == user.id))

    threads = {q.id: dict(**view(q, name), quote=q.quote, line=q.line, number=q.number,
                          can_accept=bool(user and user.id == q.author_id), accepted_id=q.accepted_id,
                          answers=[]) for q, name in rows[:10]}
    if threads:
        answers = await db.execute(query.where(HelpMessage.parent_id.in_(threads)).order_by(HelpMessage.created_at))
        for answer, name in answers:
            threads[answer.parent_id]["answers"].append(view(answer, name))
    return {"items": list(threads.values()), "more": len(rows) > 10}


def message_text(data):
    if not data.body.strip():
        raise HTTPException(422, "请输入内容")
    return data.body.strip()


@router.post("/questions", status_code=201)
async def ask(data: MessageInput, guide_id: UUID | None = None, user: User = Depends(help_writer),
              db: AsyncSession = Depends(get_db)):
    guide, _ = await discussion_context(db, guide_id, user)
    if data.number != (guide.published_number if guide else None):
        raise HTTPException(409, "教程版本已更新，请刷新后重新提问")
    question = HelpMessage(guide_id=guide_id, author_id=user.id, number=data.number, body=message_text(data))
    if data.line:
        version = await db.get(HelpVersion, (guide_id, data.number)) if guide else None
        lines = version.body.split("\n") if version else []
        if data.line > len(lines) or not lines[data.line - 1].strip():
            raise HTTPException(422, "请选择有效段落")
        question.line = data.line
        question.quote = lines[data.line - 1].strip()[:240]
    db.add(question)
    await db.commit()
    return {"created": True}


async def locked_question(db, question_id, user):
    question = await db.scalar(select(HelpMessage).where(
        HelpMessage.id == question_id, HelpMessage.parent_id.is_(None)).with_for_update())
    if not question:
        raise HTTPException(404, "问题不存在")
    _, moderate = await discussion_context(db, question.guide_id, user)
    return question, moderate


@router.post("/questions/{question_id}/answers", status_code=201)
async def answer_question(question_id: UUID, data: MessageInput, user: User = Depends(help_writer),
                          db: AsyncSession = Depends(get_db)):
    question, _ = await locked_question(db, question_id, user)
    db.add(HelpMessage(guide_id=question.guide_id, parent_id=question.id, author_id=user.id, body=message_text(data)))
    await db.commit()
    return {"created": True}


@router.put("/questions/{question_id}/accept/{answer_id}")
async def accept_answer(question_id: UUID, answer_id: UUID, user: User = Depends(help_writer),
                        db: AsyncSession = Depends(get_db)):
    question, _ = await locked_question(db, question_id, user)
    if user.id != question.author_id:
        raise HTTPException(403, "仅提问者可以采纳解答")
    answer = await db.get(HelpMessage, answer_id)
    if not answer or answer.parent_id != question.id:
        raise HTTPException(404, "解答不存在")
    question.accepted_id = answer_id
    await db.commit()
    return {"accepted": True}


@router.delete("/questions/{question_id}")
async def delete_message(question_id: UUID, answer_id: UUID | None = None,
                         user: User = Depends(help_writer), db: AsyncSession = Depends(get_db)):
    question, moderate = await locked_question(db, question_id, user)
    item = await db.get(HelpMessage, answer_id) if answer_id else question
    if not item or (answer_id and item.parent_id != question.id):
        raise HTTPException(404, "解答不存在")
    if item.author_id != user.id and not moderate:
        raise HTTPException(403, "无权删除此内容")
    if answer_id and question.accepted_id == answer_id:
        question.accepted_id = None
    await db.delete(item)
    await db.commit()
    return {"deleted": True}
