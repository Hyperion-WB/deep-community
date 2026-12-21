"""Save validated AI profile avatars outside the temporary post image lifecycle."""
from fastapi import HTTPException, UploadFile

AVATAR_MAX_BYTES = 5 * 1024 * 1024
AVATAR_TYPES = {"image/png", "image/jpeg", "image/webp", "image/gif"}


async def save_ai_profile_avatar(file: UploadFile, owner_id: str) -> str:
    from PIL import Image, UnidentifiedImageError
    from app.services.image_service import save_upload_image

    if file.content_type not in AVATAR_TYPES:
        raise HTTPException(415, "请选择 PNG、JPEG、WebP 或 GIF 图片。")
    if file.size is not None and file.size > AVATAR_MAX_BYTES:
        raise HTTPException(413, "头像图片不能超过 5 MiB。")
    try:
        url, _ = await save_upload_image(file, owner_id, is_avatar=True)
    except (UnidentifiedImageError, Image.DecompressionBombError, SyntaxError):
        raise HTTPException(422, "图片无法解码或尺寸太大，请换一张。") from None
    return url
