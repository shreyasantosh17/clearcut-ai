import json
import logging
import time
from typing import Any

from fastapi import APIRouter, File, HTTPException, Request, Response, UploadFile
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
async def remove_image_background(
    request: Request,
    file: UploadFile = File(...),
) -> Response:
    """Validate an uploaded image, remove its background, and return a transparent PNG."""
    request_start = time.perf_counter()
    x_vercel_id = request.headers.get("x-vercel-id")

    upload_start = time.perf_counter()
    try:
        raw_bytes = await _read_upload_with_limit(file, settings.max_upload_bytes)
    finally:
        await file.close()
    upload_read_ms = (time.perf_counter() - upload_start) * 1000.0
    input_bytes = len(raw_bytes)

    validation_start = time.perf_counter()
    try:
        validated = validate_uploaded_image(
            raw_bytes=raw_bytes,
            max_bytes=settings.max_upload_bytes,
            max_width=settings.MAX_IMAGE_WIDTH,
            max_height=settings.MAX_IMAGE_HEIGHT,
        )
    except ImageValidationError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.message) from exc
    finally:
        del raw_bytes
    validation_ms = (time.perf_counter() - validation_start) * 1000.0

    storage = get_storage_service()
    remover = get_background_remover()
    input_format = validated.format_name
    input_width = validated.width
    input_height = validated.height
    upload_ext = validated.extension
    upload_payload = [validated.data]
    del validated

    def _process_in_temp_storage() -> tuple[bytes, dict[str, Any]]:
        payload_bytes = upload_payload.pop()
        with storage.temporary_upload(payload_bytes, upload_ext) as temp_path:
            del payload_bytes
            timed_fn = getattr(remover, "remove_background_with_timings", None)
            if callable(timed_fn):
                return timed_fn(temp_path)
            return remover.remove_background_from_file(temp_path), {}

    try:
        png_bytes, stage_timings = await run_in_threadpool(_process_in_temp_storage)
    except BackgroundRemovalError as exc:
        total_ms = (time.perf_counter() - request_start) * 1000.0
        logger.warning(
            "Background removal failed for %s (%dx%d) x_vercel_id=%s total_ms=%.2f.",
            input_format,
            input_width,
            input_height,
            x_vercel_id,
            total_ms,
        )
        raise HTTPException(status_code=500, detail=str(exc)) from exc

    total_ms = (time.perf_counter() - request_start) * 1000.0
    perf_payload = {
        "event": "remove_background_timing",
        "cold_start": bool(stage_timings.get("cold_start", False)),
        "model_downloaded": bool(stage_timings.get("model_downloaded", False)),
        "model_name": stage_timings.get("model_name"),
        "fallback_used": bool(stage_timings.get("fallback_used", False)),
        "x_vercel_id": x_vercel_id,
        "input_format": input_format,
        "input_width": input_width,
        "input_height": input_height,
        "input_bytes": input_bytes,
        "output_bytes": len(png_bytes),
        "timings_ms": {
            "upload_read": round(upload_read_ms, 2),
            "validation_decode": round(
                validation_ms + float(stage_timings.get("image_decode_ms", 0.0)), 2
            ),
            "model_import": round(float(stage_timings.get("model_import_ms", 0.0)), 2),
            "model_download": round(float(stage_timings.get("model_download_ms", 0.0)), 2),
            "session_init": round(float(stage_timings.get("session_init_ms", 0.0)), 2),
            "preprocess": round(float(stage_timings.get("preprocess_ms", 0.0)), 2),
            "onnx_inference": round(float(stage_timings.get("onnx_inference_ms", 0.0)), 2),
            "postprocess": round(float(stage_timings.get("postprocess_ms", 0.0)), 2),
            "png_encode": round(float(stage_timings.get("png_encode_ms", 0.0)), 2),
            "total": round(total_ms, 2),
        },
    }
    logger.info("remove_background_perf %s", json.dumps(perf_payload, sort_keys=True))

    return Response(
        content=png_bytes,
        media_type="image/png",
        headers={
            "Content-Disposition": 'attachment; filename="clearcut-output.png"',
            "Cache-Control": "no-store",
            "X-Content-Type-Options": "nosniff",
        },
    )
