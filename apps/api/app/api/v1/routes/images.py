import logging

from fastapi import APIRouter, File, HTTPException, Response, UploadFile
from starlette.concurrency import run_in_threadpool

from app.core.config import settings
from app.services.background_removal import (
    BackgroundRemovalError,
    BackgroundRemover,
    RembgBackgroundRemover,
)
from app.services.image_validation import ImageValidationError, validate_uploaded_image
from app.services.storage import LocalTempStorageService, StorageService

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/images", tags=["images"])

_storage_service: StorageService = LocalTempStorageService(
    settings.resolved_local_storage_path
)
_background_remover: BackgroundRemover = RembgBackgroundRemover(
    model_name=settings.AI_MODEL_NAME,
    max_concurrent_jobs=settings.AI_MAX_CONCURRENT_JOBS,
)

_READ_CHUNK_SIZE = 1024 * 1024  # 1 MB chunks to reject huge uploads early


async def _read_upload_with_limit(upload: UploadFile, max_bytes: int) -> bytes:
    """Read upload stream in chunks and stop immediately if it exceeds max_bytes."""
    chunks: list[bytes] = []
    total_read = 0
    while True:
        chunk = await upload.read(_READ_CHUNK_SIZE)
        if not chunk:
            break
        total_read += len(chunk)
        if total_read > max_bytes:
            max_mb = max_bytes // (1024 * 1024)
            raise HTTPException(
                status_code=413,
                detail=f"File exceeds the maximum allowed size of {max_mb} MB.",
            )
        chunks.append(chunk)
    return b"".join(chunks)


def get_storage_service() -> StorageService:
    """Return the active storage service (overrideable in tests)."""
    return _storage_service


def get_background_remover() -> BackgroundRemover:
    """Return the active background removal service (overrideable in tests)."""
    return _background_remover


@router.post("/remove-background")
async def remove_image_background(file: UploadFile = File(...)) -> Response:
    """Validate an uploaded image, remove its background, and return a transparent PNG."""
    try:
        raw_bytes = await _read_upload_with_limit(file, settings.max_upload_bytes)
    finally:
        await file.close()

    try:
        validated = validate_uploaded_image(
            raw_bytes=raw_bytes,
            max_bytes=settings.max_upload_bytes,
            max_width=settings.MAX_IMAGE_WIDTH,
            max_height=settings.MAX_IMAGE_HEIGHT,
        )
    except ImageValidationError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.message) from exc

    storage = get_storage_service()
    remover = get_background_remover()

    def _process_in_temp_storage() -> bytes:
        with storage.temporary_upload(validated.data, validated.extension) as temp_path:
            return remover.remove_background_from_file(temp_path)

    try:
        png_bytes = await run_in_threadpool(_process_in_temp_storage)
    except BackgroundRemovalError as exc:
        logger.warning("Background removal failed for %s (%dx%d).", validated.format_name, validated.width, validated.height)
        raise HTTPException(status_code=500, detail=str(exc)) from exc

    return Response(
        content=png_bytes,
        media_type="image/png",
        headers={
            "Content-Disposition": 'attachment; filename="clearcut-output.png"',
            "Cache-Control": "no-store",
            "X-Content-Type-Options": "nosniff",
        },
    )
