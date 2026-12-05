from io import BytesIO
import json
import logging
from pathlib import Path

import httpx
from PIL import Image
import pytest

from app.api.v1.routes import images as images_route
from app.core.config import Settings, settings
from app.main import app
from app.services.background_removal import (
    BackgroundRemovalError,
    RembgBackgroundRemover,
    configure_serverless_caches,
)
from app.services.storage import LocalTempStorageService


def _make_image_bytes(
    fmt: str,
    size: tuple[int, int] = (32, 32),
    color: tuple[int, int, int] = (249, 115, 22),
) -> bytes:
    buf = BytesIO()
    img = Image.new("RGB", size, color)
    img.save(buf, format=fmt)
    return buf.getvalue()


class _FakeRemover:
    """Fast deterministic remover for API validation and cleanup tests."""

    def remove_background_from_file(self, image_path: Path) -> bytes:
        assert image_path.exists()
        with Image.open(image_path) as img:
            rgba = img.convert("RGBA")
            # Make top-left pixel transparent to verify alpha preservation
            rgba.putpixel((0, 0), (0, 0, 0, 0))
            out = BytesIO()
            rgba.save(out, format="PNG")
            return out.getvalue()


class _FailingRemover:
    def remove_background_from_file(self, image_path: Path) -> bytes:
        raise BackgroundRemovalError(
            "Background removal could not be completed for this image."
        )


@pytest.fixture()
def anyio_backend() -> str:
    return "asyncio"


@pytest.fixture()
async def client(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> httpx.AsyncClient:
    temp_storage = LocalTempStorageService(tmp_path / "uploads")
    monkeypatch.setattr(images_route, "get_storage_service", lambda: temp_storage)
    monkeypatch.setattr(images_route, "get_background_remover", lambda: _FakeRemover())
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app),
        base_url="http://testserver",
    ) as async_client:
        yield async_client


@pytest.mark.anyio
async def test_health_endpoint_unchanged(client: httpx.AsyncClient) -> None:
    response = await client.get("/health")
    assert response.status_code == 200
    assert response.json() == {"status": "healthy", "app": "ClearCut AI"}


@pytest.mark.anyio
@pytest.mark.parametrize(
    ("fmt", "filename", "mime"),
    [
        ("JPEG", "sample.jpg", "image/jpeg"),
        ("PNG", "sample.png", "image/png"),
        ("WEBP", "sample.webp", "image/webp"),
    ],
)
async def test_remove_background_valid_formats_and_cleanup(
    client: httpx.AsyncClient,
    tmp_path: Path,
    fmt: str,
    filename: str,
    mime: str,
) -> None:
    payload = _make_image_bytes(fmt)
    response = await client.post(
        "/api/v1/images/remove-background",
        files={"file": (filename, payload, mime)},
    )
    assert response.status_code == 200
    assert response.headers["content-type"] == "image/png"
    assert (
        response.headers["content-disposition"]
        == 'attachment; filename="clearcut-output.png"'
    )
    assert response.headers["cache-control"] == "no-store"
    assert response.headers["x-content-type-options"] == "nosniff"

    with Image.open(BytesIO(response.content)) as output_img:
        assert output_img.format == "PNG"
        assert output_img.mode == "RGBA"
        assert output_img.getpixel((0, 0))[3] == 0

    # Verify temporary files were cleaned up
    storage_dir = tmp_path / "uploads"
    assert list(storage_dir.glob("*")) == []


@pytest.mark.anyio
async def test_rejects_empty_file(client: httpx.AsyncClient) -> None:
    response = await client.post(
        "/api/v1/images/remove-background",
        files={"file": ("empty.png", b"", "image/png")},
    )
    assert response.status_code == 400
    assert "empty" in response.json()["detail"].lower()


@pytest.mark.anyio
async def test_rejects_spoofed_extension_with_invalid_signature(
    client: httpx.AsyncClient,
) -> None:
    response = await client.post(
        "/api/v1/images/remove-background",
        files={"file": ("evil.png", b"%PDF-1.7 fake payload", "image/png")},
    )
    assert response.status_code == 400
    assert "unsupported" in response.json()["detail"].lower()


@pytest.mark.anyio
async def test_rejects_corrupted_png_payload(client: httpx.AsyncClient) -> None:
    corrupted = b"\x89PNG\r\n\x1a\n" + b"corrupted-bytes"
    response = await client.post(
        "/api/v1/images/remove-background",
        files={"file": ("broken.png", corrupted, "image/png")},
    )
    assert response.status_code == 400
    assert "corrupted" in response.json()["detail"].lower()


@pytest.mark.anyio
async def test_rejects_oversized_upload(
    client: httpx.AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(settings, "MAX_UPLOAD_SIZE_MB", 1)
    oversized = b"\x89PNG\r\n\x1a\n" + (b"\x00" * (1024 * 1024 + 64))
    response = await client.post(
        "/api/v1/images/remove-background",
        files={"file": ("big.png", oversized, "image/png")},
    )
    assert response.status_code == 413


@pytest.mark.anyio
async def test_rejects_oversized_dimensions(
    client: httpx.AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(settings, "MAX_IMAGE_WIDTH", 64)
    monkeypatch.setattr(settings, "MAX_IMAGE_HEIGHT", 64)
    wide_image = _make_image_bytes("PNG", size=(128, 32))
    response = await client.post(
        "/api/v1/images/remove-background",
        files={"file": ("wide.png", wide_image, "image/png")},
    )
    assert response.status_code == 400
    assert "dimensions" in response.json()["detail"].lower()


@pytest.mark.anyio
async def test_handles_ai_failure_without_exposing_paths(
    client: httpx.AsyncClient,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(
        images_route, "get_background_remover", lambda: _FailingRemover()
    )
    payload = _make_image_bytes("PNG")
    response = await client.post(
        "/api/v1/images/remove-background",
        files={"file": ("sample.png", payload, "image/png")},
    )
    assert response.status_code == 500
    detail = response.json()["detail"]
    assert "background removal" in detail.lower()
    assert str(tmp_path) not in detail
    # Ensure cleanup still ran after failure
    assert list((tmp_path / "uploads").glob("*")) == []


def test_ai_config_defaults(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("VERCEL", raising=False)
    fresh = Settings(_env_file=None)
    assert fresh.AI_MODEL_NAME == "isnet-general-use"
    assert fresh.AI_FALLBACK_MODEL_NAME == "u2netp"
    assert fresh.AI_CLEANUP_SHADOW_HALOS is False
    assert fresh.AI_MAX_CONCURRENT_JOBS == 1
    assert fresh.MAX_UPLOAD_SIZE_MB == 10
    assert fresh.MAX_IMAGE_WIDTH == 4096
    assert fresh.MAX_IMAGE_HEIGHT == 4096
    assert fresh.LOCAL_STORAGE_PATH == "./local_storage"
    assert fresh.AI_ORT_INTRA_OP_THREADS == 0
    assert fresh.AI_ORT_INTER_OP_THREADS == 1
    assert fresh.AI_ORT_ALLOW_SPINNING is False


def test_vercel_serverless_defaults_and_caches(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("VERCEL", "1")
    monkeypatch.delenv("REMBG_HOME", raising=False)
    monkeypatch.delenv("U2NET_HOME", raising=False)
    monkeypatch.delenv("NUMBA_CACHE_DIR", raising=False)

    vercel_settings = Settings(_env_file=None)
    assert vercel_settings.MAX_UPLOAD_SIZE_MB == 4
    assert vercel_settings.MAX_IMAGE_WIDTH == 2048
    assert vercel_settings.MAX_IMAGE_HEIGHT == 2048
    assert vercel_settings.LOCAL_STORAGE_PATH == "/tmp/clearcut_uploads"
    assert vercel_settings.resolved_local_storage_path.as_posix() == "/tmp/clearcut_uploads"
    assert vercel_settings.AI_ORT_INTRA_OP_THREADS == 2
    assert vercel_settings.AI_ORT_INTER_OP_THREADS == 1
    assert vercel_settings.AI_ORT_ALLOW_SPINNING is False

    configure_serverless_caches()
    import os

    assert os.environ["REMBG_HOME"] == "/tmp/.rembg"
    assert os.environ["U2NET_HOME"] == "/tmp/.rembg"
    assert os.environ["NUMBA_CACHE_DIR"] == "/tmp/.numba"


def _make_grey_halo_image(tmp_path: Path) -> Path:
    img = Image.new("RGBA", (32, 32), (242, 92, 26, 255))
    # Semi-transparent low-chroma grey pixel (shadow halo)
    img.putpixel((0, 0), (90, 90, 90, 120))
    path = tmp_path / "input.png"
    img.save(path, format="PNG")
    return path


def test_rembg_uses_isnet_primary_without_loading_fallback(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    loaded_models: list[str] = []
    input_path = _make_grey_halo_image(tmp_path)

    def fake_new_session(model_name: str, providers=None, sess_opts=None):
        loaded_models.append(model_name)
        return {"model": model_name}

    def fake_remove(img: Image.Image, session=None):
        return img.copy()

    remover = RembgBackgroundRemover()
    monkeypatch.setattr(remover, "_load_rembg_api", lambda: (fake_new_session, fake_remove))

    out_bytes = remover.remove_background_from_file(input_path)
    assert loaded_models == ["isnet-general-use"]
    with Image.open(BytesIO(out_bytes)) as out_img:
        assert out_img.mode == "RGBA"
        # Cleanup is disabled by default so semi-transparent pixel stays untouched
        assert out_img.getpixel((0, 0))[3] == 120


def test_rembg_falls_back_lazily_when_primary_session_fails(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    loaded_models: list[str] = []
    input_path = _make_grey_halo_image(tmp_path)

    def fake_new_session(model_name: str, providers=None, sess_opts=None):
        loaded_models.append(model_name)
        if model_name == "isnet-general-use":
            raise RuntimeError("Primary model failed to load")
        return {"model": model_name}

    def fake_remove(img: Image.Image, session=None):
        assert session == {"model": "u2netp"}
        out = img.copy()
        out.putpixel((1, 1), (0, 0, 0, 0))
        return out

    remover = RembgBackgroundRemover()
    monkeypatch.setattr(remover, "_load_rembg_api", lambda: (fake_new_session, fake_remove))

    out_bytes = remover.remove_background_from_file(input_path)
    assert loaded_models == ["isnet-general-use", "u2netp"]
    with Image.open(BytesIO(out_bytes)) as out_img:
        assert out_img.format == "PNG"
        assert out_img.mode == "RGBA"
        assert out_img.getpixel((1, 1))[3] == 0


def test_rembg_falls_back_when_primary_inference_fails(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    loaded_models: list[str] = []
    input_path = _make_grey_halo_image(tmp_path)

    def fake_new_session(model_name: str, providers=None, sess_opts=None):
        loaded_models.append(model_name)
        return {"model": model_name}

    def fake_remove(img: Image.Image, session=None):
        if session == {"model": "isnet-general-use"}:
            raise RuntimeError("Inference failed")
        return img.copy()

    remover = RembgBackgroundRemover()
    monkeypatch.setattr(remover, "_load_rembg_api", lambda: (fake_new_session, fake_remove))

    out_bytes = remover.remove_background_from_file(input_path)
    assert loaded_models == ["isnet-general-use", "u2netp"]
    assert remover._active_model_name == "u2netp"
    with Image.open(BytesIO(out_bytes)) as out_img:
        assert out_img.mode == "RGBA"


def test_rembg_raises_when_primary_and_fallback_fail(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    input_path = _make_grey_halo_image(tmp_path)

    def fake_new_session(model_name: str, providers=None, sess_opts=None):
        raise RuntimeError(f"Failed: {model_name}")

    remover = RembgBackgroundRemover()
    monkeypatch.setattr(remover, "_load_rembg_api", lambda: (fake_new_session, lambda img, session=None: img))

    with pytest.raises(BackgroundRemovalError):
        remover.remove_background_from_file(input_path)


def test_rembg_optional_shadow_cleanup_only_when_enabled(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    input_path = _make_grey_halo_image(tmp_path)

    remover = RembgBackgroundRemover(cleanup_shadow_halos=True)
    monkeypatch.setattr(
        remover,
        "_load_rembg_api",
        lambda: (
            lambda m, providers=None, sess_opts=None: {"model": m},
            lambda img, session=None: img.copy(),
        ),
    )

    out_bytes = remover.remove_background_from_file(input_path)
    with Image.open(BytesIO(out_bytes)) as out_img:
        assert out_img.getpixel((0, 0))[3] == 0
        assert out_img.getpixel((10, 10))[:3] == (242, 92, 26)


def test_ort_session_options_respect_vercel_and_local_config(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    import onnxruntime as ort

    captured: dict[str, object] = {}
    input_path = _make_grey_halo_image(tmp_path)

    def fake_new_session(model_name: str, providers=None, sess_opts=None):
        captured["providers"] = providers
        captured["sess_opts"] = sess_opts
        return {"model": model_name}

    monkeypatch.setattr(settings, "AI_ORT_INTRA_OP_THREADS", 2)
    monkeypatch.setattr(settings, "AI_ORT_INTER_OP_THREADS", 1)
    monkeypatch.setattr(settings, "AI_ORT_ALLOW_SPINNING", False)

    remover = RembgBackgroundRemover()
    monkeypatch.setattr(
        remover,
        "_load_rembg_api",
        lambda: (fake_new_session, lambda img, session=None: img.copy()),
    )
    remover.remove_background_from_file(input_path)

    sess_opts = captured["sess_opts"]
    assert captured["providers"] == ["CPUExecutionProvider"]
    assert isinstance(sess_opts, ort.SessionOptions)
    assert sess_opts.intra_op_num_threads == 2
    assert sess_opts.inter_op_num_threads == 1
    assert sess_opts.get_session_config_entry("session.intra_op.allow_spinning") == "0"
    assert sess_opts.graph_optimization_level == ort.GraphOptimizationLevel.ORT_ENABLE_ALL

    monkeypatch.setattr(settings, "AI_ORT_INTRA_OP_THREADS", 4)
    monkeypatch.setattr(settings, "AI_ORT_ALLOW_SPINNING", True)
    custom_opts = RembgBackgroundRemover()._build_ort_session_options()
    assert custom_opts.intra_op_num_threads == 4
    assert custom_opts.get_session_config_entry("session.intra_op.allow_spinning") == "1"


@pytest.mark.anyio
async def test_remove_background_logs_timings_cold_and_warm_with_vercel_id(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    class _FakeInnerSession:
        def run(self, _output_names, _inputs):
            return ["mask"]

    class _FakeRembgSession:
        def __init__(self) -> None:
            self.inner_session = _FakeInnerSession()

        def normalize(self, img: Image.Image):
            return {"input": img.size}

    def fake_new_session(model_name: str, providers=None, sess_opts=None):
        return _FakeRembgSession()

    def fake_remove(img: Image.Image, session=None):
        _ = session.normalize(img)
        _ = session.inner_session.run(None, {})
        return img.copy()

    remover = RembgBackgroundRemover()
    monkeypatch.setattr(remover, "_load_rembg_api", lambda: (fake_new_session, fake_remove))

    temp_storage = LocalTempStorageService(tmp_path / "uploads")
    monkeypatch.setattr(images_route, "get_storage_service", lambda: temp_storage)
    monkeypatch.setattr(images_route, "get_background_remover", lambda: remover)

    payload = _make_image_bytes("PNG")
    caplog.set_level(logging.INFO, logger="app")

    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app),
        base_url="http://testserver",
    ) as async_client:
        res_cold = await async_client.post(
            "/api/v1/images/remove-background",
            files={"file": ("sample.png", payload, "image/png")},
            headers={"X-Vercel-Id": "bom1::iad1::cold-123"},
        )
        res_warm = await async_client.post(
            "/api/v1/images/remove-background",
            files={"file": ("sample.png", payload, "image/png")},
            headers={"X-Vercel-Id": "bom1::iad1::warm-456"},
        )

    assert res_cold.status_code == 200
    assert res_warm.status_code == 200

    perf_records = [
        json.loads(record.getMessage().split("remove_background_perf ", 1)[1])
        for record in caplog.records
        if record.getMessage().startswith("remove_background_perf ")
    ]
    assert len(perf_records) == 2

    cold_log, warm_log = perf_records
    assert cold_log["cold_start"] is True
    assert cold_log["x_vercel_id"] == "bom1::iad1::cold-123"
    assert cold_log["model_name"] == "isnet-general-use"
    assert cold_log["fallback_used"] is False

    assert warm_log["cold_start"] is False
    assert warm_log["x_vercel_id"] == "bom1::iad1::warm-456"
    assert warm_log["timings_ms"]["model_import"] == 0.0
    assert warm_log["timings_ms"]["model_download"] == 0.0
    assert warm_log["timings_ms"]["session_init"] == 0.0

    expected_keys = {
        "upload_read",
        "validation_decode",
        "model_import",
        "model_download",
        "session_init",
        "preprocess",
        "onnx_inference",
        "postprocess",
        "png_encode",
        "total",
    }
    assert set(cold_log["timings_ms"].keys()) == expected_keys
    assert set(warm_log["timings_ms"].keys()) == expected_keys
    assert all(val >= 0.0 for val in cold_log["timings_ms"].values())
    assert all(val >= 0.0 for val in warm_log["timings_ms"].values())


def test_cors_allow_origins_normalizes_whitespace_and_trailing_slashes(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("FRONTEND_ORIGIN", " https://clearcut-ai-izd4.vercel.app/ ")
    configured = Settings(_env_file=None)
    assert configured.cors_allow_origins[0] == "https://clearcut-ai-izd4.vercel.app"


def test_encode_png_within_limit_compresses_or_scales_when_capped(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    import numpy as np

    rng = np.random.default_rng(7)
    noisy = rng.integers(0, 255, size=(900, 900, 4), dtype=np.uint8)
    img = Image.fromarray(noisy, mode="RGBA")

    monkeypatch.setattr(settings, "MAX_RESPONSE_PNG_BYTES", 1_200_000)
    out_bytes = RembgBackgroundRemover()._encode_png_within_limit(img)
    assert len(out_bytes) <= 1_200_000
    with Image.open(BytesIO(out_bytes)) as parsed:
        assert parsed.format == "PNG"
        assert parsed.mode == "RGBA"


def test_alpha_tail_calibration_removes_bleed_and_preserves_soft_edges(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    img = Image.new("RGBA", (8, 8), (200, 120, 60, 248))
    img.putpixel((0, 0), (140, 140, 140, 4))  # sub-visible haze -> 0
    img.putpixel((1, 0), (180, 100, 50, 120))  # soft edge / hair strand -> preserved
    path = tmp_path / "alpha_tails.png"
    img.save(path, format="PNG")

    remover = RembgBackgroundRemover()
    monkeypatch.setattr(
        remover,
        "_load_rembg_api",
        lambda: (
            lambda m, providers=None, sess_opts=None: {"model": m},
            lambda src, session=None: src.copy(),
        ),
    )

    out_bytes = remover.remove_background_from_file(path)
    with Image.open(BytesIO(out_bytes)) as out_img:
        assert out_img.getpixel((0, 0)) == (0, 0, 0, 0)
        assert out_img.getpixel((1, 0))[3] == 120
        assert out_img.getpixel((4, 4))[3] == 255


def test_direct_loader_avoids_heavy_rembg_bg_imports_for_built_in_models() -> None:
    import sys
    from app.services.background_removal import _direct_new_session, _direct_remove

    remover = RembgBackgroundRemover()
    new_session_fn, remove_fn = remover._load_rembg_api()
    assert new_session_fn is _direct_new_session
    assert remove_fn is _direct_remove
    assert "pymatting" not in sys.modules
    assert "numba" not in sys.modules


def test_direct_ort_session_normalize_and_predict_contract(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    import numpy as np
    from app.services.background_removal import _DirectOrtSession, _direct_remove

    class _MockInput:
        name = "input.1"

    class _MockOrt:
        def get_inputs(self):
            return [_MockInput()]

        def run(self, _output_names, inputs):
            tensor = inputs["input.1"]
            assert tensor.shape == (1, 3, 1024, 1024)
            assert tensor.dtype == np.float32
            out = np.zeros((1, 1, 1024, 1024), dtype=np.float32)
            out[:, :, 256:768, 256:768] = 1.0
            return [out]

    monkeypatch.setattr(
        "app.services.background_removal._download_direct_model",
        lambda _name: Path("dummy.onnx"),
    )
    monkeypatch.setattr(
        "onnxruntime.InferenceSession",
        lambda *args, **kwargs: _MockOrt(),
    )

    session = _DirectOrtSession("isnet-general-use", sess_opts=object())
    src = Image.new("RGBA", (64, 48), (249, 115, 22, 255))
    cutout = _direct_remove(src, session)
    assert cutout.size == (64, 48)
    assert cutout.mode == "RGBA"
    assert cutout.getpixel((0, 0))[3] == 0
    assert cutout.getpixel((32, 24))[3] == 255

