from dataclasses import dataclass
import gc
from io import BytesIO
import os
from pathlib import Path
import threading
import time
from typing import Any, Protocol

import numpy as np
from PIL import Image, ImageOps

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


@dataclass(frozen=True, slots=True)
class _DirectModelSpec:
    """Model weight source and normalization constants matching rembg."""

    url: str
    md5: str
    mean: tuple[float, float, float]
    std: tuple[float, float, float]
    input_size: tuple[int, int]


_DIRECT_MODELS: dict[str, _DirectModelSpec] = {
    "isnet-general-use": _DirectModelSpec(
        url="https://github.com/danielgatis/rembg/releases/download/v0.0.0/isnet-general-use.onnx",
        md5="md5:fc16ebd8b0c10d971d3513d564d01e29",
        mean=(0.5, 0.5, 0.5),
        std=(1.0, 1.0, 1.0),
        input_size=(1024, 1024),
    ),
    "u2netp": _DirectModelSpec(
        url="https://github.com/danielgatis/rembg/releases/download/v0.0.0/u2netp.onnx",
        md5="md5:8e83ca70e441ab06c318d82300c84806",
        mean=(0.485, 0.456, 0.406),
        std=(0.229, 0.224, 0.225),
        input_size=(320, 320),
    ),
}


def _rembg_root_dirs() -> tuple[Path, Path]:
    """Resolve model cache root directories consistently with rembg."""
    legacy_root = Path(
        os.path.expanduser(
            os.getenv("U2NET_HOME")
            or os.path.join(os.getenv("XDG_DATA_HOME", "~"), ".u2net")
        )
    )
    if os.getenv("U2NET_HOME"):
        rembg_root = legacy_root
    else:
        xdg = os.getenv("XDG_DATA_HOME")
        default_rembg = os.path.join(xdg, "rembg") if xdg else os.path.join("~", ".rembg")
        rembg_root = Path(os.path.expanduser(os.getenv("REMBG_HOME", default_rembg)))
    return rembg_root, legacy_root


def _resolve_existing_model_path(target_model: str) -> Path | None:
    """Return an existing cached ONNX file path for target_model, or None."""
    rembg_root, legacy_root = _rembg_root_dirs()
    fname = f"{target_model}.onnx"
    candidates = [
        rembg_root / "models" / target_model / fname,
        legacy_root / fname,
    ]
    for path in candidates:
        if path.exists():
            return path
    return None


def _download_direct_model(target_model: str) -> Path:
    """Download ONNX weights via pooch when not cached on disk."""
    existing = _resolve_existing_model_path(target_model)
    if existing is not None:
        return existing

    spec = _DIRECT_MODELS[target_model]
    rembg_root, _ = _rembg_root_dirs()
    model_dir = rembg_root / "models" / target_model
    model_dir.mkdir(parents=True, exist_ok=True)
    known_hash = None if os.getenv("MODEL_CHECKSUM_DISABLED") is not None else spec.md5

    import pooch

    pooch.retrieve(
        spec.url,
        known_hash,
        fname=f"{target_model}.onnx",
        path=str(model_dir),
        progressbar=False,
    )
    return model_dir / f"{target_model}.onnx"


class _DirectOrtSession:
    """Lightweight ONNX Runtime session matching rembg ISNet/U2NetP without pymatting/numba."""

    def __init__(
        self,
        model_name: str,
        sess_opts: Any,
        providers: list[str] | None = None,
    ) -> None:
        import onnxruntime as ort

        self.model_name = model_name
        self._spec = _DIRECT_MODELS[model_name]
        model_path = _download_direct_model(model_name)
        self.inner_session = ort.InferenceSession(
            str(model_path),
            sess_options=sess_opts,
            providers=providers or ["CPUExecutionProvider"],
        )
        self._input_name = self.inner_session.get_inputs()[0].name

    def normalize(self, img: Image.Image) -> dict[str, np.ndarray]:
        rgb = img.convert("RGB")
        resized = rgb.resize(self._spec.input_size, Image.Resampling.LANCZOS)
        if rgb is not img:
            rgb.close()
        ary = np.array(resized)
        resized.close()
        max_val = max(float(np.max(ary)), 1e-6)
        ary_norm = ary / max_val
        del ary

        h, w = ary_norm.shape[0], ary_norm.shape[1]
        tmp = np.zeros((h, w, 3), dtype=np.float64)
        for idx in range(3):
            tmp[:, :, idx] = (ary_norm[:, :, idx] - self._spec.mean[idx]) / self._spec.std[idx]
        del ary_norm

        chw = tmp.transpose((2, 0, 1))
        tensor = np.expand_dims(chw, 0).astype(np.float32)
        del tmp, chw
        return {self._input_name: tensor}

    def predict(self, img: Image.Image) -> list[Image.Image]:
        inputs = self.normalize(img)
        ort_outs = self.inner_session.run(None, inputs)
        del inputs
        pred = ort_outs[0][:, 0, :, :]
        del ort_outs

        ma = float(np.max(pred))
        mi = float(np.min(pred))
        denom = ma - mi
        scaled = (pred - mi) / denom if denom > 1e-12 else np.zeros_like(pred)
        del pred

        squeezed = np.squeeze(scaled)
        del scaled
        mask_u8 = (squeezed * 255).astype("uint8")
        del squeezed

        mask_small = Image.fromarray(mask_u8, mode="L")
        del mask_u8
        mask = mask_small.resize(img.size, Image.Resampling.LANCZOS)
        mask_small.close()
        return [mask]


def _direct_new_session(
    model_name: str,
    providers: list[str] | None = None,
    sess_opts: Any = None,
) -> _DirectOrtSession:
    if sess_opts is None:
        import onnxruntime as ort

        sess_opts = ort.SessionOptions()
    return _DirectOrtSession(model_name, sess_opts=sess_opts, providers=providers)


def _direct_remove(img: Image.Image, session: Any) -> Image.Image:
    fixed = ImageOps.exif_transpose(img)
    mask = session.predict(fixed)[0]
    empty = Image.new("RGBA", fixed.size, 0)
    cutout = Image.composite(fixed, empty, mask)
    empty.close()
    mask.close()
    if fixed is not img:
        fixed.close()
    return cutout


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
        """Load direct ONNX Runtime inference for built-in models, avoiding heavy unused rembg imports."""
        configure_serverless_caches()
        primary_direct = self._model_name in _DIRECT_MODELS
        fallback_direct = (
            not self._fallback_model_name or self._fallback_model_name in _DIRECT_MODELS
        )
        if primary_direct and fallback_direct:
            return _direct_new_session, _direct_remove

        from rembg import new_session, remove

        return new_session, remove

    def _ensure_model_downloaded(
        self, target_model: str, new_session_fn: Any
    ) -> tuple[bool, float]:
        """Download model weights separately when missing so cold download time is observable."""
        if new_session_fn is _direct_new_session and target_model in _DIRECT_MODELS:
            if _resolve_existing_model_path(target_model) is not None:
                return False, 0.0
            download_start = time.perf_counter()
            _download_direct_model(target_model)
            return True, (time.perf_counter() - download_start) * 1000.0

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
            if self._active_session is not None:
                self._active_session = None
                self._active_model_name = None
                gc.collect()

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
                    gc.collect()

                    used_model = self._fallback_model_name
                    fallback_used = True
                    result_img, run_metrics = self._run_with_model(
                        source_rgba, self._fallback_model_name
                    )

                if source_rgba is not result_img:
                    source_rgba.close()
                del source_rgba

                if self._cleanup_shadow_halos:
                    cleanup_start = time.perf_counter()
                    cleaned = _cleanup_shadow_halos(result_img)
                    if cleaned is not result_img:
                        result_img.close()
                        result_img = cleaned
                    run_metrics["postprocess_ms"] += (
                        time.perf_counter() - cleanup_start
                    ) * 1000.0

                cal_start = time.perf_counter()
                calibrated = _calibrate_alpha_tails(result_img)
                if calibrated is not result_img:
                    result_img.close()
                    result_img = calibrated
                run_metrics["postprocess_ms"] += (
                    time.perf_counter() - cal_start
                ) * 1000.0

                png_start = time.perf_counter()
                png_bytes = self._encode_png_within_limit(result_img)
                result_img.close()
                del result_img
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
            if current is not result_img:
                current.close()
            step_buffer = BytesIO()
            resized.save(step_buffer, format="PNG", optimize=True, compress_level=9)
            png_bytes = step_buffer.getvalue()
            step_buffer.close()
            current = resized
            if len(png_bytes) <= max_bytes:
                break

        if current is not result_img:
            current.close()
        return png_bytes

    def remove_background_from_file(self, image_path: Path) -> bytes:
        """Remove background using primary model with lazy fallback if primary fails."""
        png_bytes, _ = self.remove_background_with_timings(image_path)
        return png_bytes
