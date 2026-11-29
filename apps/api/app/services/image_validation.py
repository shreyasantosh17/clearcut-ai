from dataclasses import dataclass
from io import BytesIO

from PIL import Image, ImageOps, UnidentifiedImageError

SUPPORTED_FORMATS = {
    "JPEG": "jpg",
    "PNG": "png",
    "WEBP": "webp",
}


class ImageValidationError(Exception):
    """Raised when an uploaded image fails security or format validation."""

    def __init__(self, message: str, status_code: int = 400) -> None:
        super().__init__(message)
        self.message = message
        self.status_code = status_code


@dataclass(frozen=True, slots=True)
class ValidatedImage:
    """Metadata and safe normalized bytes for a validated image upload."""

    data: bytes
    format_name: str
    extension: str
    width: int
    height: int


def _detect_magic_format(data: bytes) -> str | None:
    """Inspect magic bytes so file type validation never trusts extensions alone."""
    if data.startswith(b"\xff\xd8\xff"):
        return "JPEG"
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return "PNG"
    if len(data) >= 12 and data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "WEBP"
    return None


def validate_uploaded_image(
    raw_bytes: bytes,
    max_bytes: int,
    max_width: int,
    max_height: int,
) -> ValidatedImage:
    """Validate upload size, magic signature, image integrity, and dimensions."""
    if not raw_bytes:
        raise ImageValidationError("Uploaded file is empty.", status_code=400)

    if len(raw_bytes) > max_bytes:
        max_mb = max_bytes // (1024 * 1024)
        raise ImageValidationError(
            f"File exceeds the maximum allowed size of {max_mb} MB.",
            status_code=413,
        )

    detected_magic = _detect_magic_format(raw_bytes)
    if detected_magic is None:
        raise ImageValidationError(
            "Unsupported file format. Please upload a valid JPEG, PNG, or WEBP image.",
            status_code=400,
        )

    # Guard Pillow against decompression bombs while allowing max valid dimensions
    previous_max_pixels = Image.MAX_IMAGE_PIXELS
    Image.MAX_IMAGE_PIXELS = max(max_width * max_height * 2, 1)
    try:
        with Image.open(BytesIO(raw_bytes)) as probe:
            probe.verify()

        with Image.open(BytesIO(raw_bytes)) as img:
            parsed_format = img.format
            if parsed_format not in SUPPORTED_FORMATS or parsed_format != detected_magic:
                raise ImageValidationError(
                    "Image file signature does not match a supported JPEG, PNG, or WEBP image.",
                    status_code=400,
                )

            orientation = img.getexif().get(274, 1)
            transposed = ImageOps.exif_transpose(img) if orientation != 1 else img
            width, height = transposed.size
            if width <= 0 or height <= 0:
                raise ImageValidationError("Image has invalid dimensions.", status_code=400)
            if width > max_width or height > max_height:
                raise ImageValidationError(
                    f"Image dimensions ({width}x{height}) exceed the maximum allowed {max_width}x{max_height} pixels.",
                    status_code=400,
                )

            # Force full pixel decode now so truncated streams fail cleanly here
            transposed.load()

            # Re-encode only when EXIF orientation actually rotated/flipped the image
            output_bytes = raw_bytes
            if orientation != 1:
                buf = BytesIO()
                transposed.save(buf, format=parsed_format)
                output_bytes = buf.getvalue()

            return ValidatedImage(
                data=output_bytes,
                format_name=parsed_format,
                extension=SUPPORTED_FORMATS[parsed_format],
                width=width,
                height=height,
            )
    except ImageValidationError:
        raise
    except (UnidentifiedImageError, OSError, SyntaxError, ValueError, Image.DecompressionBombError) as exc:
        if isinstance(exc, Image.DecompressionBombError):
            raise ImageValidationError(
                f"Image dimensions exceed the maximum allowed {max_width}x{max_height} pixels.",
                status_code=400,
            ) from exc
        raise ImageValidationError(
            "Uploaded file appears to be corrupted or is not a valid image.",
            status_code=400,
        ) from exc
    finally:
        Image.MAX_IMAGE_PIXELS = previous_max_pixels
