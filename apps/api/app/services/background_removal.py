from io import BytesIO
import os
from pathlib import Path
import threading
from typing import Any, Protocol

import numpy as np
from PIL import Image

from app.core.config import settings


def configure_serverless_caches() -> None:
    """Ensure rembg and Numba use writable /tmp cache paths on Vercel."""
    if os.getenv("VERCEL"):
        os.environ.setdefault("REMBG_HOME", "/tmp/.rembg")
        os.environ.setdefault("U2NET_HOME", "/tmp/.rembg")
        os.environ.setdefault("NUMBA_CACHE_DIR", "/tmp/.numba")


configure_serverless_caches()


class BackgroundRemovalError(Exception):
    """Raised when AI background removal fails."""


class BackgroundRemover(Protocol):
    """Modular interface so AI model backends can be swapped without changing routes."""

    def remove_background_from_file(self, image_path: Path) -> bytes:
        """Process an image file on disk and return transparent PNG bytes."""
        ...


def _cleanup_shadow_halos(rgba_img: Image.Image) -> Image.Image:
    """Optional post-process to strip low-chroma grey shadow halos while preserving color edges."""
    arr = np.asarray(rgba_img).copy()
    r = arr[:, :, 0].astype(np.int16)
    g = arr[:, :, 1].astype(np.int16)
    b = arr[:, :, 2].astype(np.int16)
    a = arr[:, :, 3].astype(np.int16)

    chroma = np.maximum(np.maximum(r, g), b) - np.minimum(np.minimum(r, g), b)
    shadow_halo = (a < 210) & (chroma < 28)
    arr[shadow_halo, 3] = 0

    faint_fringe = (a < 40) & (chroma < 45)
    arr[faint_fringe, 3] = 0

    return Image.fromarray(arr, mode="RGBA")


class RembgBackgroundRemover:
    """CPU background remover backed by rembg and ONNX Runtime with lazy fallback."""

    def __init__(
        self,
        model_name: str | None = None,
        fallback_model_name: str | None = None,
        max_concurrent_jobs: int | None = None,
        cleanup_shadow_halos: bool | None = None,
    ) -> None:
        self._model_name = model_name if model_name is not None else settings.AI_MODEL_NAME
        self._fallback_model_name = (
            fallback_model_name
            if fallback_model_name is not None
            else settings.AI_FALLBACK_MODEL_NAME
        )
        concurrency = (
            max_concurrent_jobs
            if max_concurrent_jobs is not None
            else settings.AI_MAX_CONCURRENT_JOBS
        )
        self._cleanup_shadow_halos = (
            cleanup_shadow_halos
            if cleanup_shadow_halos is not None
            else settings.AI_CLEANUP_SHADOW_HALOS
        )

        self._active_model_name: str | None = None
        self._active_session: Any = None
        self._remove_fn: Any = None
        self._session_lock = threading.Lock()
        self._concurrency_guard = threading.BoundedSemaphore(max(1, concurrency))

    def _load_rembg_api(self) -> tuple[Any, Any]:
        """Lazily import rembg so app startup and /health stay fast."""
        configure_serverless_caches()
        from rembg import new_session, remove

        return new_session, remove

    def _get_session_for_model(self, target_model: str) -> tuple[Any, Any]:
        """Lazily load and cache a single CPU ONNX Runtime session at a time."""
        if (
            self._active_session is not None
            and self._active_model_name == target_model
            and self._remove_fn is not None
        ):
            return self._active_session, self._remove_fn

        with self._session_lock:
            if (
                self._active_session is not None
                and self._active_model_name == target_model
                and self._remove_fn is not None
            ):
                return self._active_session, self._remove_fn

            # Release any previous model before loading another so both do not occupy RAM together
            self._active_session = None
            self._active_model_name = None

            new_session_fn, remove_fn = self._load_rembg_api()
            session = new_session_fn(
                target_model,
                providers=["CPUExecutionProvider"],
            )
            self._active_session = session
            self._active_model_name = target_model
            self._remove_fn = remove_fn
            return session, remove_fn

    def _run_with_model(self, source_rgba: Image.Image, target_model: str) -> Image.Image:
        session, remove_fn = self._get_session_for_model(target_model)
        result_img = remove_fn(source_rgba, session=session)
        if result_img.mode != "RGBA":
            result_img = result_img.convert("RGBA")
        return result_img

    def remove_background_from_file(self, image_path: Path) -> bytes:
        """Remove background using primary model with lazy fallback if primary fails."""
        with self._concurrency_guard:
            try:
                with Image.open(image_path) as source_img:
                    source_rgba = source_img.convert("RGBA")

                try:
                    result_img = self._run_with_model(source_rgba, self._model_name)
                except Exception as primary_exc:
                    has_distinct_fallback = (
                        bool(self._fallback_model_name)
                        and self._fallback_model_name != self._model_name
                    )
                    if not has_distinct_fallback:
                        raise primary_exc

                    # Clear primary session reference before loading lightweight fallback
                    with self._session_lock:
                        self._active_session = None
                        self._active_model_name = None

                    result_img = self._run_with_model(
                        source_rgba, self._fallback_model_name
                    )

                if self._cleanup_shadow_halos:
                    result_img = _cleanup_shadow_halos(result_img)

                output_buffer = BytesIO()
                result_img.save(output_buffer, format="PNG")
                return output_buffer.getvalue()
            except Exception as exc:
                raise BackgroundRemovalError(
                    "Background removal could not be completed for this image."
                ) from exc
