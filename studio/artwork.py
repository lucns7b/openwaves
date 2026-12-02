from io import BytesIO
import warnings

from .store import Invalid


MAX_UPLOAD = 8 * 1024 * 1024
MAX_COVER = 384 * 1024


def normalize(data):
    from PIL import Image, ImageOps

    try:
        with warnings.catch_warnings():
            warnings.simplefilter("error", Image.DecompressionBombWarning)
            with Image.open(BytesIO(data), formats=["JPEG", "PNG", "WEBP"]) as source:
                if source.width * source.height > 16_000_000 or getattr(source, "is_animated", False):
                    raise Invalid("Use uma imagem estática de até 16 megapixels.")
                source.thumbnail((1280, 1280))
                resized = ImageOps.exif_transpose(source)
                mode = "RGBA" if "A" in resized.getbands() or "transparency" in resized.info else "RGB"
                image = resized.convert(mode)
                for quality in (84, 68, 50):
                    output = BytesIO()
                    image.save(output, "WEBP", quality=quality)
                    if output.tell() <= MAX_COVER:
                        return output.getvalue()
    except (Image.DecompressionBombError, Image.DecompressionBombWarning):
        raise Invalid("Use uma imagem de até 16 megapixels.") from None
    except (OSError, SyntaxError, ValueError) as error:
        if isinstance(error, Invalid):
            raise
        raise Invalid("Escolha uma imagem JPG, PNG ou WebP válida.") from None
    raise Invalid("A imagem ficou muito grande. Escolha um arquivo menor.")
