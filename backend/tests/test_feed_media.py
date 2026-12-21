from io import BytesIO

from PIL import Image, ImageDraw

from app.services.image_service import process_and_compress_image, validate_image_header


def test_flat_alpha_and_ui_text():
    source = Image.new("RGBA", (450, 240))
    draw = ImageDraw.Draw(source)
    draw.rectangle((20, 18, 415, 210), fill=(25, 50, 175, 160))
    draw.text((30, 100), "DeepCommunity 12345", fill="white")
    raw = BytesIO()
    source.save(raw, "PNG")
    encoded = process_and_compress_image(raw.getvalue())
    assert validate_image_header(encoded) == "image/webp"
    actual = Image.open(BytesIO(encoded))
    assert actual.getchannel("A").tobytes() == source.getchannel("A").tobytes()
    assert actual.convert("RGBA").tobytes() == source.tobytes()


def test_gif_preserved_orientation_and_avatar():
    image = Image.new("RGB", (320, 160), "#123456")
    gif = BytesIO()
    image.save(gif, "GIF", save_all=True, append_images=[Image.new("RGB", image.size, "red")], duration=90)
    assert process_and_compress_image(gif.getvalue()) == gif.getvalue()
    exif = Image.Exif()
    exif[274] = 6
    jpg = BytesIO()
    image.save(jpg, "JPEG", exif=exif)
    assert Image.open(BytesIO(process_and_compress_image(jpg.getvalue()))).size == (160, 320)
    assert Image.open(BytesIO(process_and_compress_image(jpg.getvalue(), is_avatar=True))).size == (512, 512)
