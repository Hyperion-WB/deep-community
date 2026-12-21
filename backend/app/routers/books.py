from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, Response
from pydantic import BaseModel, Field
from sqlalchemy import delete, func, literal, or_, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.cache import invalidate_cache_pattern, invalidate_posts_cache
from app.core.database import get_db
from app.models.system import Notification
from app.models.post import BookBookmark, BookPosition, BookSubscription, Category, Post, PostImage, PostSeries, SeriesItem
from app.models.user import User
from app.routers.deps import get_current_user, get_current_user_optional
from app.schemas.post import BookDraft

router = APIRouter(prefix="/books", tags=["好文分享书架"])


def book_id_for_post(post_id):
    return (
        select(SeriesItem.series_id)
        .join(PostSeries, PostSeries.id == SeriesItem.series_id)
        .where(SeriesItem.post_id == post_id, PostSeries.kind.in_(("short", "long")))
        .limit(1)
        .scalar_subquery()
    )


def group_long_books(query):
    """保留每部长篇的首个公开章节作为信息流入口，排序使用整本书的最近发布时间。"""
    chapter_order = {"partition_by": SeriesItem.series_id}
    latest_order = {**chapter_order, "order_by": (SeriesItem.sort_order.desc(), SeriesItem.id.desc())}
    chapters = (
        select(
            SeriesItem.post_id, PostSeries.id.label("book_id"), PostSeries.title.label("book_title"),
            PostSeries.description.label("book_description"), PostSeries.cover_image.label("book_cover"),
            func.row_number().over(**chapter_order, order_by=(SeriesItem.sort_order, SeriesItem.id)).label("rank"),
            func.max(func.coalesce(Post.first_published_at, Post.created_at)).over(**chapter_order).label("book_updated"),
            func.count().over(**chapter_order).label("chapter_count"),
            func.first_value(SeriesItem.sort_order).over(**latest_order).label("latest_number"),
            func.first_value(Post.title).over(**latest_order).label("latest_title"),
        )
        .join(PostSeries, PostSeries.id == SeriesItem.series_id)
        .join(Post, Post.id == SeriesItem.post_id)
        .where(PostSeries.kind == "long", Post.status == "published")
        .subquery()
    )
    feed_time = func.coalesce(chapters.c.book_updated, Post.created_at).label("feed_time")
    query = query.outerjoin(chapters, chapters.c.post_id == Post.id).where(
        or_(chapters.c.rank.is_(None), chapters.c.rank == 1)
    )
    return query, chapters.c, feed_time


def clean_book_text(value: str) -> str:
    # Only called for bookshelf works belonging to the 好文分享 category.
    return value.strip()


async def attach_book_cover(db: AsyncSession, author_id: UUID, post_id: UUID, cover_image: str):
    image = await db.scalar(select(PostImage).where(
        PostImage.storage_path == cover_image,
        PostImage.uploader_id == author_id,
        PostImage.status.in_(("temp", "attached")),
    ).with_for_update())
    if not image:
        raise HTTPException(400, "请上传有效的作品封面")
    if image.status == "temp" or image.post_id is None:
        image.post_id = post_id
        image.status = "attached"


async def prepare_book(db: AsyncSession, data: BookDraft, author_id: UUID, post_title: str):
    if data.kind != "chapter":
        title = clean_book_text(data.title if data.kind == "long" else post_title)
        if not title or len(title) > 100:
            raise HTTPException(400, "请填写 1 至 100 字的作品名")
        book = PostSeries(
            author_id=author_id,
            title=title,
            description=clean_book_text(data.description),
            cover_image=data.cover_image,
            kind=data.kind,
        )
        db.add(book)
        await db.flush()
        return book, 1

    book = await db.scalar(
        select(PostSeries)
        .where(PostSeries.id == data.book_id, PostSeries.kind == "long", PostSeries.author_id == author_id)
        .with_for_update()
    )
    if not book:
        raise HTTPException(404, "找不到可续写的长篇作品")
    if book.completed:
        raise HTTPException(409, "请先将作品恢复为连载中")
    last_number = await db.scalar(select(func.max(SeriesItem.sort_order)).where(SeriesItem.series_id == book.id))
    return book, (last_number or 0) + 1


async def notify_new_chapter(db: AsyncSession, book: PostSeries, post: Post, number: int,
                             *, first_publication: bool) -> None:
    """仅追加章节的首次公开触发，以同一事务内的一条 INSERT SELECT 写站内信。"""
    if not first_publication or book.kind != "long" or post.status != "published" or number <= 1:
        return
    brief = f"《{book.title}》更新至第 {number} 章 · {post.title}"[:255]
    rows = select(
        func.gen_random_uuid(), BookSubscription.user_id, literal("book_chapter"),
        literal(post.id, type_=Post.id.type), literal(brief), literal(False), func.now(),
    ).where(BookSubscription.series_id == book.id, BookSubscription.user_id != book.author_id)
    await db.execute(insert(Notification).from_select(
        ["id", "receiver_id", "action_type", "target_id", "brief", "is_read", "created_at"],
        rows, include_defaults=False,
    ).on_conflict_do_nothing())


def _book_query():
    published = (
        select(
            SeriesItem.series_id,
            func.count().label("chapter_count"),
            func.max(SeriesItem.sort_order).label("last_number"),
            func.max(func.coalesce(Post.first_published_at, Post.created_at)).label("updated_at"),
        )
        .join(Post, Post.id == SeriesItem.post_id)
        .where(Post.status == "published")
        .group_by(SeriesItem.series_id)
        .subquery()
    )
    last_number = (
        select(func.max(SeriesItem.sort_order))
        .where(SeriesItem.series_id == PostSeries.id)
        .correlate(PostSeries)
        .scalar_subquery()
    )
    latest = (
        select(Post.title)
        .select_from(SeriesItem)
        .join(Post, Post.id == SeriesItem.post_id)
        .where(SeriesItem.series_id == PostSeries.id, SeriesItem.sort_order == published.c.last_number)
        .correlate(PostSeries, published)
    )
    return (
        select(
            PostSeries.id, PostSeries.title, PostSeries.description, PostSeries.cover_image,
            PostSeries.kind, PostSeries.completed, PostSeries.author_id,
            User.username.label("author_username"), User.nickname.label("author_nickname"),
            published.c.chapter_count, published.c.updated_at, latest.scalar_subquery().label("latest_title"),
            latest.with_only_columns(Post.id).scalar_subquery().label("latest_post_id"),
            (func.coalesce(last_number, 0) + 1).label("next_chapter"),
        )
        .join(User, User.id == PostSeries.author_id)
        .outerjoin(published, published.c.series_id == PostSeries.id)
        .where(PostSeries.kind.in_(("short", "long")))
    )


def _search(query, title, term: str):
    if not term.strip():
        return query
    return query.where(or_(*(field.icontains(term.strip(), autoescape=True)
                             for field in (title, User.username, User.nickname))))


@router.get("")
async def list_books(
    kind: str = Query("all", pattern="^(all|short|long|completed|ongoing)$"),
    page: int = Query(1, ge=1),
    size: int = Query(24, ge=1, le=60),
    db: AsyncSession = Depends(get_db),
    q: Annotated[str, Query(max_length=60)] = "", sort: Literal["recent", "chapters"] = "recent",
):
    query = _search(_book_query(), PostSeries.title, q)
    if kind in ("completed", "ongoing"):
        query = query.where(PostSeries.kind == "long", PostSeries.completed.is_(kind == "completed"))
    elif kind != "all":
        query = query.where(PostSeries.kind == kind)
    # 只有存在公开章节的作品显示在书架上。
    if sort == "chapters":
        query = query.order_by(query.selected_columns.chapter_count.desc())
    query = query.where(query.selected_columns.chapter_count > 0).order_by(
        query.selected_columns.updated_at.desc(), PostSeries.id.desc()
    )
    rows = (await db.execute(query.offset((page - 1) * size).limit(size + 1))).mappings().all()
    return {"items": [dict(row) for row in rows[:size]], "has_more": len(rows) > size}


@router.get("/following")
async def followed_books(
    response: Response, user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db),
    page: int = Query(1, ge=1), size: int = Query(24, ge=1, le=60),
    q: Annotated[str, Query(max_length=60)] = "", sort: Literal["recent", "chapters"] = "recent",
):
    response.headers["Cache-Control"] = "private, no-store"
    query = _search(_book_query(), PostSeries.title, q).join(
        BookSubscription, BookSubscription.series_id == PostSeries.id,
    ).where(BookSubscription.user_id == user.id, PostSeries.kind == "long")
    query = query.where(query.selected_columns.chapter_count > 0)
    if sort == "chapters":
        query = query.order_by(query.selected_columns.chapter_count.desc())
    query = query.order_by(query.selected_columns.updated_at.desc(), PostSeries.id.desc())
    rows = (await db.execute(query.offset((page - 1) * size).limit(size + 1))).mappings().all()
    return {"items": [dict(row) for row in rows[:size]], "has_more": len(rows) > size}


@router.get("/mine")
async def my_books(user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    query = _book_query().where(
        PostSeries.author_id == user.id, PostSeries.kind == "long"
    ).order_by(PostSeries.created_at.desc(), PostSeries.id.desc())
    return [dict(row) for row in (await db.execute(query)).mappings()]


@router.get("/history")
async def historical_shares(
    page: int = Query(1, ge=1),
    size: int = Query(24, ge=1, le=60),
    db: AsyncSession = Depends(get_db),
    q: Annotated[str, Query(max_length=60)] = "", sort: Literal["recent", "comments"] = "recent",
):
    query = (
        select(Post.id, Post.title, Post.author_id, Post.created_at, Post.comment_count,
               User.username.label("author_username"), User.nickname.label("author_nickname"))
        .join(Category, Category.id == Post.category_id)
        .join(User, User.id == Post.author_id)
        .where(Category.slug == "share", Post.status == "published", book_id_for_post(Post.id).is_(None))
    )
    query = _search(query, Post.title, q)
    if sort == "comments":
        query = query.order_by(Post.comment_count.desc())
    query = query.order_by(Post.created_at.desc(), Post.id.desc()).offset((page - 1) * size).limit(size + 1)
    rows = (await db.execute(query)).mappings().all()
    return {"items": [dict(row) for row in rows[:size]], "has_more": len(rows) > size}


def _public_catalog(book_id):
    return (select(Post.id, Post.title, Post.comment_count, SeriesItem.sort_order.label("number"))
            .join(SeriesItem, SeriesItem.post_id == Post.id)
            .where(SeriesItem.series_id == book_id, Post.status == "published"))


async def _chapter_index(db, catalog, anchor):
    number = await db.scalar(catalog.with_only_columns(SeriesItem.sort_order).where(Post.id == anchor))
    if number is None:
        return None
    before = catalog.where(or_(SeriesItem.sort_order < number,
                               (SeriesItem.sort_order == number) & (Post.id < anchor)))
    return await db.scalar(select(func.count()).select_from(before.subquery()))


@router.get("/{book_id}/chapters")
async def chapter_page(
    book_id: UUID, response: Response, db: AsyncSession = Depends(get_db),
    user: User | None = Depends(get_current_user_optional),
    page: Annotated[int, Query(ge=1)] = 1,
    size: Annotated[int, Query(ge=1, le=60)] = 40,
    q: Annotated[str, Query(max_length=60)] = "", bookmarks_only: bool = False, around: UUID | None = None,
):
    response.headers["Cache-Control"] = "private, no-store"
    if not await db.scalar(select(PostSeries.id).join(User, User.id == PostSeries.author_id)
                           .where(PostSeries.id == book_id, PostSeries.kind.in_(("short", "long")))):
        raise HTTPException(404, "作品暂无公开章节")
    query = _public_catalog(book_id)
    if bookmarks_only:
        if not user:
            raise HTTPException(401, "登录后查看书签")
        query = query.join(BookBookmark, BookBookmark.post_id == Post.id).where(BookBookmark.user_id == user.id)
    term = q.strip()
    if term:
        number = term.removeprefix("第").removesuffix("章").strip()
        title = Post.title.icontains(term, autoescape=True)
        if number.isdecimal() and len(number) <= 9:
            title = or_(title, SeriesItem.sort_order == int(number))
        query = query.where(title)
    if around:
        index = await _chapter_index(db, query, around)
        if index is not None:
            page = index // size + 1
    total = await db.scalar(select(func.count()).select_from(query.subquery()))
    page = min(page, max(1, (total + size - 1) // size))
    rows = (await db.execute(query.order_by(SeriesItem.sort_order, Post.id)
                             .offset((page - 1) * size).limit(size))).mappings().all()
    marks = []
    if user and rows:
        marks = list(await db.scalars(select(BookBookmark.post_id).where(
            BookBookmark.user_id == user.id, BookBookmark.post_id.in_([row.id for row in rows]))))
    return {"chapters": [dict(row) for row in rows], "bookmark_ids": marks, "total": total, "page": page}


@router.get("/{book_id}")
async def book_detail(
    book_id: UUID, response: Response, db: AsyncSession = Depends(get_db),
    user: User | None = Depends(get_current_user_optional),
    window_size: Annotated[int | None, Query(ge=1, le=60)] = None,
    around: UUID | None = None,
):
    response.headers["Cache-Control"] = "private, no-store"
    query = _book_query().where(PostSeries.id == book_id)
    book = (await db.execute(query)).mappings().one_or_none()
    if not book or not book.chapter_count:
        raise HTTPException(404, "作品暂无公开章节")
    catalog = _public_catalog(book_id)
    first = 0
    if window_size and around:
        # Always include both sides of the current chapter, including gaps after removals.
        index = await _chapter_index(db, catalog, around)
        first = max(0, (index or 0) - 1)
        window_size = max(window_size, 3)
    chapters = (await db.execute(catalog.order_by(SeriesItem.sort_order, Post.id)
                                 .offset(first).limit(window_size))).mappings().all()
    if not chapters:
        raise HTTPException(404, "作品暂无公开章节")
    bookmark_ids = []
    first_bookmark_id = None
    following = False
    position = None
    revision = 0
    if user and book.kind == "long":
        following = bool(await db.get(BookSubscription, (user.id, book_id)))
        saved = await db.get(BookPosition, (user.id, book_id), populate_existing=True)
        if saved:
            revision = saved.revision
            number = await db.scalar(catalog.with_only_columns(SeriesItem.sort_order).where(Post.id == saved.post_id))
            if number is not None:
                position = {"post_id": saved.post_id, **({"number": number} if window_size else {}),
                            "paragraph": saved.paragraph,
                            "fraction": saved.fraction, "fingerprint": saved.fingerprint}
        marks = (
            select(BookBookmark.post_id)
            .join(SeriesItem, SeriesItem.post_id == BookBookmark.post_id)
            .join(Post, Post.id == BookBookmark.post_id)
            .where(
                BookBookmark.user_id == user.id, SeriesItem.series_id == book_id, Post.status == "published",
            )
            .order_by(BookBookmark.created_at.desc(), BookBookmark.post_id)
        )
        if window_size:
            first_bookmark_id = await db.scalar(marks.limit(1))
            marks = marks.where(Post.id.in_([chapter.id for chapter in chapters]))
        bookmark_ids = list(await db.scalars(marks))
    return {**book, "following": following, "position": position, "position_revision": revision,
            "window_size": window_size, "first_bookmark_id": first_bookmark_id,
            "chapters": [dict(chapter) for chapter in chapters], "bookmark_ids": bookmark_ids}


class PositionUpdate(BaseModel):
    owner_id: UUID
    post_id: UUID
    paragraph: int = Field(ge=0, le=1000000)
    fraction: int = Field(ge=0, le=1000)
    fingerprint: str = Field(pattern=r"^[0-9a-f]{8}$")
    revision: int = Field(ge=0, lt=2147483647)


@router.put("/{book_id}/position")
async def save_position(book_id: UUID, payload: PositionUpdate, user: User = Depends(get_current_user),
                        db: AsyncSession = Depends(get_db)):
    if payload.owner_id != user.id:
        raise HTTPException(409, "账号已切换")
    chapter = await db.scalar(select(SeriesItem.id)
                              .join(PostSeries, SeriesItem.series_id == PostSeries.id)
                              .join(Post, SeriesItem.post_id == Post.id)
                              .where(PostSeries.id == book_id, PostSeries.kind == "long",
                                     Post.id == payload.post_id, Post.status == "published"))
    if not chapter:
        raise HTTPException(404, "本章已不可用")
    # 同一账号的旧标签页不能用过期位置覆盖另一台设备刚保存的进度。
    values = payload.model_dump(exclude={"owner_id", "revision"})
    values["revision"] = payload.revision + 1
    stmt = insert(BookPosition).values(user_id=user.id, series_id=book_id, **values)
    result = await db.scalar(stmt.on_conflict_do_update(
        index_elements=[BookPosition.user_id, BookPosition.series_id], set_=values,
        where=BookPosition.revision == payload.revision,
    ).returning(BookPosition.revision))
    if not result:
        raise HTTPException(409, "阅读进度已有更新，请刷新")
    await db.commit()
    return {"revision": result}


@router.put("/{book_id}/follow")
async def follow_book(book_id: UUID, user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    # 与续写的 FOR UPDATE 串行化：先追更才收到本次更新，不补发历史章节。
    public = (select(SeriesItem.id).join(Post, Post.id == SeriesItem.post_id)
              .where(SeriesItem.series_id == PostSeries.id, Post.status == "published").exists())
    book = await db.scalar(select(PostSeries).where(
        PostSeries.id == book_id, PostSeries.kind == "long", public,
    ).with_for_update(read=True))
    if not book:
        raise HTTPException(404, "找不到已公开的长篇作品")
    if book.author_id == user.id:
        raise HTTPException(400, "无需追更自己的作品")
    await db.execute(insert(BookSubscription).values(user_id=user.id, series_id=book_id).on_conflict_do_nothing())
    await db.commit()
    return {"following": True}


@router.delete("/{book_id}/follow")
async def unfollow_book(book_id: UUID, user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    await db.scalar(select(PostSeries.id).where(PostSeries.id == book_id).with_for_update(read=True))
    await db.execute(delete(BookSubscription).where(
        BookSubscription.user_id == user.id, BookSubscription.series_id == book_id))
    await db.commit()
    return {"following": False}


@router.put("/{book_id}/bookmarks/{post_id}")
async def add_bookmark(
    book_id: UUID, post_id: UUID, user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db),
):
    chapter_id = await db.scalar(
        select(Post.id)
        .join(SeriesItem, SeriesItem.post_id == Post.id)
        .join(PostSeries, PostSeries.id == SeriesItem.series_id)
        .where(PostSeries.id == book_id, PostSeries.kind == "long", Post.id == post_id, Post.status == "published")
    )
    if not chapter_id:
        raise HTTPException(404, "找不到可添加书签的章节")
    await db.execute(insert(BookBookmark).values(user_id=user.id, post_id=chapter_id).on_conflict_do_nothing())
    await db.commit()
    return {"bookmarked": True}


@router.delete("/{book_id}/bookmarks/{post_id}")
async def remove_bookmark(
    book_id: UUID, post_id: UUID, user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db),
):
    await db.execute(delete(BookBookmark).where(
        BookBookmark.user_id == user.id, BookBookmark.post_id == post_id,
        select(SeriesItem.id).where(SeriesItem.post_id == post_id, SeriesItem.series_id == book_id).exists(),
    ))
    await db.commit()
    return {"bookmarked": False}


class BookUpdate(BaseModel):
    completed: bool | None = None
    cover_image: str | None = Field(None, max_length=500)


@router.patch("/{book_id}")
async def update_book(
    book_id: UUID, payload: BookUpdate, user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db),
):
    book = await db.scalar(select(PostSeries).where(
        PostSeries.id == book_id, PostSeries.author_id == user.id, PostSeries.kind.in_(("long", "short")),
    ).with_for_update())
    if not book:
        raise HTTPException(404, "找不到可编辑的作品")
    if book.kind == "long" and payload.completed is not None:
        book.completed = payload.completed
    if "cover_image" in payload.model_fields_set:
        book.cover_image = payload.cover_image
        if payload.cover_image:
            post_id = await db.scalar(select(SeriesItem.post_id).where(
                SeriesItem.series_id == book.id
            ).order_by(SeriesItem.sort_order).limit(1))
            if post_id:
                await attach_book_cover(db, user.id, post_id, payload.cover_image)
    await db.commit()
    await invalidate_posts_cache()
    return {"ok": True}


@router.post("/history/{post_id}", status_code=201)
async def shelve_share(
    post_id: UUID, payload: BookDraft, user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db),
):
    post = await db.scalar(
        select(Post).join(Category, Category.id == Post.category_id).where(
            Post.id == post_id, Post.author_id == user.id, Post.status == "published", Category.slug == "share",
        ).with_for_update(of=Post)
    )
    if not post:
        raise HTTPException(404, "找不到可收录的好文")
    existing = await db.scalar(select(book_id_for_post(post.id)))
    if existing:
        return {"id": existing}
    book, number = await prepare_book(db, payload, user.id, post.title)
    if payload.kind != "chapter" and not book.cover_image:
        book.cover_image = post.cover_image
    db.add(SeriesItem(series_id=book.id, post_id=post.id, sort_order=number))
    if payload.cover_image and payload.kind != "chapter":
        await attach_book_cover(db, user.id, post.id, payload.cover_image)
    await db.commit()
    await invalidate_posts_cache()
    await invalidate_cache_pattern(f"cache:post:{post.id}:*")
    return {"id": book.id}
