import io

from PIL import Image, ImageDraw

from app.services.image_service import process_and_compress_image, validate_image_header


def _encoded(image, fmt, **options):
    with io.BytesIO() as output:
        image.save(output, fmt, **options)
        return output.getvalue()


def test_compact_webp_is_not_lossily_encoded_twice():
    image = Image.new("RGB", (1024, 640), "#18212b")
    ImageDraw.Draw(image).text((44, 40), "Readable sharp text 123", fill="white")
    webp = _encoded(image, "WEBP", quality=83)
    assert process_and_compress_image(webp) == webp


def test_webp_metadata_removed_and_inexact_container_reencoded():
    image = Image.new("RGB", (256, 160), "#ffcb00")
    exif = Image.Exif()
    exif[270] = "Private metadata"
    webp = _encoded(image, "WEBP", exif=exif)
    output = process_and_compress_image(webp)
    assert output != webp
    assert not Image.open(io.BytesIO(output)).getexif()
    clean = _encoded(image, "WEBP")
    output = process_and_compress_image(clean + b"extra trailing content")
    assert output != clean + b"extra trailing content"
    assert validate_image_header(output) == "image/webp"


def test_oversized_webp_and_avatar_still_resized():
    source = Image.new("RGB", (2200, 1000), "red")
    webp = _encoded(source, "WEBP", lossless=True)
    regular = Image.open(io.BytesIO(process_and_compress_image(webp)))
    avatar = Image.open(io.BytesIO(process_and_compress_image(webp, is_avatar=True)))
    assert max(regular.size) <= 1920
    assert avatar.size == (512, 512)


def test_animation_webp_png_gif_are_not_flattened():
    for fmt in ("WEBP", "PNG", "GIF"):
        frames = [Image.new("RGB", (128, 96), c) for c in ("red", "blue")]
        raw = _encoded(frames[0], fmt, save_all=True, append_images=frames[1:], duration=80, loop=0)
        assert process_and_compress_image(raw) == raw
        assert Image.open(io.BytesIO(raw)).n_frames == 2


def test_small_screenshot_and_alpha_keep_sharp_pixels():
    source = Image.new("RGBA", (450, 240))
    draw = ImageDraw.Draw(source)
    draw.rectangle((20, 18, 415, 210), fill=(25, 50, 175, 160))
    draw.text((30, 100), "Sharp text 12345", fill="white")
    raw = _encoded(source, "PNG")
    out = Image.open(io.BytesIO(process_and_compress_image(raw)))
    assert out.convert("RGBA").tobytes() == source.tobytes()

def test_canvas_style_srgb_profile_stripped_without_touching_pixels():
    from PIL import ImageCms
    source = Image.new("RGB", (512, 288), "#efb322")
    ImageDraw.Draw(source).text((15, 5), "Chromium canvas WebP", fill="blue")
    srgb = ImageCms.ImageCmsProfile(ImageCms.createProfile("sRGB")).tobytes()
    raw = _encoded(source, "WEBP", quality=84, icc_profile=srgb)
    result = process_and_compress_image(raw)
    with Image.open(io.BytesIO(raw)) as original, Image.open(io.BytesIO(result)) as actual:
        assert actual.info.get("icc_profile") is None
        assert actual.tobytes() == original.tobytes()
