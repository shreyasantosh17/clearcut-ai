from io import BytesIO
import os
from pathlib import Path
import threading
import time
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


def _calibrate_alpha_tails(rgba_img: Image.Image) -> Image.Image:
    """Eliminate mask truncation bleed in solid regions and sub-visible background haze.

    rembg's mask uint8 truncation leaves solid foreground subjects around alpha 242-254
    (causing faint backdrop bleed-through on checkerboards) and LANCZOS resampling
    leaves <= 6 alpha noise. Snapping only the extreme confidence tails keeps all soft
    hair strands and boundary transitions (alpha 7..241) untouched.
    """
    arr = np.asarray(rgba_img).copy()
    alpha = arr[:, :, 3]
    noise_bg = alpha <= 6
    solid_fg = alpha >= 242
    if not (noise_bg.any() or solid_fg.any()):
        return rgba_img
    arr[noise_bg] = 0
    arr[solid_fg, 3] = 255
    return Image.fromarray(arr, mode="RGBA")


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


_TIMING_CTX = threading.local()


class _TimedOrtSessionProxy:
    """Transparent proxy around InferenceSession to time ONNX inference without altering rembg."""

    def __init__(self, inner_session: Any) -> None:
        self._inner_session = inner_session

    def run(self, *args: Any, **kwargs: Any) -> Any:
        start = time.perf_counter()
        try:
            return self._inner_session.run(*args, **kwargs)
        finally:
            metrics = getattr(_TIMING_CTX, "current", None)
            if metrics is not None:
                metrics["inference_s"] += time.perf_counter() - start

    def __getattr__(self, name: str) -> Any:
        return getattr(self._inner_session, name)


class RembgBackgroundRemover:
    """CPU background remover backed by rembg and ONNX Runtime with lazy fallback."""

    def __init__(
        self,
        model_name: str | None = None,
        fallback_model_name: str | None = None,
        max_concurrent_jobs: int | None = None,
        cleanup_shadow_halos: bool | None = None,
        ort_intra_op_threads: int | None = None,
        ort_inter_op_threads: int | None = None,
        ort_allow_spinning: bool | None = None,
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
        self._ort_intra_op_threads = ort_intra_op_threads
        self._ort_inter_op_threads = ort_inter_op_threads
        self._ort_allow_spinning = ort_allow_spinning

        self._active_model_name: str | None = None
        self._active_session: Any = None
        self._remove_fn: Any = None
        self._session_lock = threading.Lock()
        self._concurrency_guard = threading.BoundedSemaphore(max(1, concurrency))

    def _build_ort_session_options(self) -> Any:
        """Build CPU ONNX Runtime SessionOptions preserving default graph optimizations."""
        import onnxruntime as ort

        intra_threads = (
            self._ort_intra_op_threads
            if self._ort_intra_op_threads is not None
            else settings.AI_ORT_INTRA_OP_THREADS
        )
        inter_threads = (
            self._ort_inter_op_threads
            if self._ort_inter_op_threads is not None
            else settings.AI_ORT_INTER_OP_THREADS
        )
        allow_spinning = (
            self._ort_allow_spinning
            if self._ort_allow_spinning is not None
            else settings.AI_ORT_ALLOW_SPINNING
        )

        sess_opts = ort.SessionOptions()
        sess_opts.intra_op_num_threads = max(0, intra_threads)
        sess_opts.inter_op_num_threads = max(0, inter_threads)
        sess_opts.add_session_config_entry(
            "session.intra_op.allow_spinning",
            "1" if allow_spinning else "0",
        )
        return sess_opts

    def _load_rembg_api(self) -> tuple[Any, Any]:
        """Lazily import rembg so app startup and /health stay fast."""
        configure_serverless_caches()
        from rembg import new_session, remove

        return new_session, remove

    def _ensure_model_downloaded(
        self, target_model: str, new_session_fn: Any
    ) -> tuple[bool, float]:
        """Download model weights separately when missing so cold download time is observable."""
        if not getattr(new_session_fn, "__module__", "").startswith("rembg."):
            return False, 0.0

        try:
            from rembg.session_factory import sessions_class
        except ImportError:
            return False, 0.0

        session_cls = next(
            (sc for sc in sessions_class if sc.name() == target_model),
            None,
        )
        if session_cls is None or not hasattr(session_cls, "resolve_existing"):
            return False, 0.0

        if session_cls.resolve_existing(f"{target_model}.onnx") is not None:
            return False, 0.0

        download_start = time.perf_counter()
        session_cls.download_models()
        return True, (time.perf_counter() - download_start) * 1000.0

    def _instrument_session(self, session: Any) -> Any:
        """Attach lightweight timing wrappers onto rembg BaseSession hooks once."""
        if (
            getattr(session, "_clearcut_instrumented", False)
            or not hasattr(session, "normalize")
            or not hasattr(session, "inner_session")
            or not hasattr(session.inner_session, "run")
        ):
            return session

        orig_normalize = session.normalize

        def timed_normalize(*args: Any, **kwargs: Any) -> Any:
            start = time.perf_counter()
            try:
                return orig_normalize(*args, **kwargs)
            finally:
                metrics = getattr(_TIMING_CTX, "current", None)
                if metrics is not None:
                    metrics["preprocess_s"] += time.perf_counter() - start

        session.normalize = timed_normalize
        session.inner_session = _TimedOrtSessionProxy(session.inner_session)
        session._clearcut_instrumented = True
        return session

    def _get_session_for_model(
        self, target_model: str
    ) -> tuple[Any, Any, dict[str, Any]]:
        """Lazily load and cache a single CPU ONNX Runtime session at a time."""
        if (
            self._active_session is not None
            and self._active_model_name == target_model
            and self._remove_fn is not None
        ):
            return (
                self._active_session,
                self._remove_fn,
                {
                    "cold_start": False,
                    "model_downloaded": False,
                    "model_import_ms": 0.0,
                    "model_download_ms": 0.0,
                    "session_init_ms": 0.0,
                },
            )

        with self._session_lock:
            if (
                self._active_session is not None
                and self._active_model_name == target_model
                and self._remove_fn is not None
            ):
                return (
                    self._active_session,
                    self._remove_fn,
                    {
                        "cold_start": False,
                        "model_downloaded": False,
                        "model_import_ms": 0.0,
                        "model_download_ms": 0.0,
                        "session_init_ms": 0.0,
                    },
                )

            # Release any previous model before loading another so both do not occupy RAM together
            self._active_session = None
            self._active_model_name = None

            import_start = time.perf_counter()
            new_session_fn, remove_fn = self._load_rembg_api()
            model_import_ms = (time.perf_counter() - import_start) * 1000.0

            model_downloaded, model_download_ms = self._ensure_model_downloaded(
                target_model, new_session_fn
            )

            init_start = time.perf_counter()
            sess_opts = self._build_ort_session_options()
            session = new_session_fn(
                target_model,
                providers=["CPUExecutionProvider"],
                sess_opts=sess_opts,
            )
            session = self._instrument_session(session)
            session_init_ms = (time.perf_counter() - init_start) * 1000.0

            self._active_session = session
            self._active_model_name = target_model
            self._remove_fn = remove_fn
            return (
                session,
                remove_fn,
                {
                    "cold_start": True,
                    "model_downloaded": model_downloaded,
                    "model_import_ms": model_import_ms,
                    "model_download_ms": model_download_ms,
                    "session_init_ms": session_init_ms,
                },
            )

    def _run_with_model(
        self, source_rgba: Image.Image, target_model: str
    ) -> tuple[Image.Image, dict[str, Any]]:
        session, remove_fn, init_metrics = self._get_session_for_model(target_model)
        stage_s = {"preprocess_s": 0.0, "inference_s": 0.0}
        _TIMING_CTX.current = stage_s
        remove_start = time.perf_counter()
        try:
            result_img = remove_fn(source_rgba, session=session)
            if result_img.mode != "RGBA":
                result_img = result_img.convert("RGBA")
        finally:
            _TIMING_CTX.current = None
        total_remove_s = time.perf_counter() - remove_start

        preprocess_s = stage_s["preprocess_s"]
        inference_s = stage_s["inference_s"]
        postprocess_s = max(0.0, total_remove_s - preprocess_s - inference_s)
        run_metrics = {
            **init_metrics,
            "preprocess_ms": preprocess_s * 1000.0,
            "onnx_inference_ms": inference_s * 1000.0,
            "postprocess_ms": postprocess_s * 1000.0,
        }
        return result_img, run_metrics

    def remove_background_with_timings(
        self, image_path: Path
    ) -> tuple[bytes, dict[str, Any]]:
        """Remove background and return PNG bytes alongside per-stage timing telemetry."""
        with self._concurrency_guard:
            try:
                decode_start = time.perf_counter()
                with Image.open(image_path) as source_img:
                    source_rgba = source_img.convert("RGBA")
                image_decode_ms = (time.perf_counter() - decode_start) * 1000.0

                used_model = self._model_name
                fallback_used = False
                try:
                    result_img, run_metrics = self._run_with_model(
                        source_rgba, self._model_name
                    )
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

                    used_model = self._fallback_model_name
                    fallback_used = True
                    result_img, run_metrics = self._run_with_model(
                        source_rgba, self._fallback_model_name
                    )

                if self._cleanup_shadow_halos:
                    cleanup_start = time.perf_counter()
                    result_img = _cleanup_shadow_halos(result_img)
                    run_metrics["postprocess_ms"] += (
                        time.perf_counter() - cleanup_start
                    ) * 1000.0

                cal_start = time.perf_counter()
                result_img = _calibrate_alpha_tails(result_img)
                run_metrics["postprocess_ms"] += (
                    time.perf_counter() - cal_start
                ) * 1000.0

                del source_rgba

                png_start = time.perf_counter()
                png_bytes = self._encode_png_within_limit(result_img)
                png_encode_ms = (time.perf_counter() - png_start) * 1000.0

                timings = {
                    **run_metrics,
                    "image_decode_ms": image_decode_ms,
                    "png_encode_ms": png_encode_ms,
                    "model_name": used_model,
                    "fallback_used": fallback_used,
                }
                return png_bytes, timings
            except Exception as exc:
                raise BackgroundRemovalError(
                    "Background removal could not be completed for this image."
                ) from exc

    def _encode_png_within_limit(self, result_img: Image.Image) -> bytes:
        """Encode RGBA PNG and fit within serverless payload cap if configured."""
        output_buffer = BytesIO()
        result_img.save(output_buffer, format="PNG")
        png_bytes = output_buffer.getvalue()

        max_bytes = settings.MAX_RESPONSE_PNG_BYTES
        if max_bytes <= 0 or len(png_bytes) <= max_bytes:
            return png_bytes

        # Try stronger lossless zlib compression first before touching dimensions
        opt_buffer = BytesIO()
        result_img.save(opt_buffer, format="PNG", optimize=True, compress_level=9)
        png_bytes = opt_buffer.getvalue()
        if len(png_bytes) <= max_bytes:
            return png_bytes

        current = result_img
        for _ in range(6):
            width, height = current.size
            if max(width, height) <= 256:
                break
            next_w = max(1, int(width * 0.82))
            next_h = max(1, int(height * 0.82))
            resized = current.resize((next_w, next_h), Image.Resampling.LANCZOS)
            step_buffer = BytesIO()
            resized.save(step_buffer, format="PNG", optimize=True, compress_level=9)
            png_bytes = step_buffer.getvalue()
            current = resized
            if len(png_bytes) <= max_bytes:
                break

        return png_bytes

    def remove_background_from_file(self, image_path: Path) -> bytes:
        """Remove background using primary model with lazy fallback if primary fails."""
        png_bytes, _ = self.remove_background_with_timings(image_path)
        return png_bytes
