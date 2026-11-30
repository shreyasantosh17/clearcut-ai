from io import BytesIO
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


def test_vercel_serverless_defaults_and_caches(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("VERCEL", "1")
    monkeypatch.delenv("REMBG_HOME", raising=False)
    monkeypatch.delenv("U2NET_HOME", raising=False)
    monkeypatch.delenv("NUMBA_CACHE_DIR", raising=False)

    vercel_settings = Settings(_env_file=None)
    assert vercel_settings.MAX_UPLOAD_SIZE_MB == 4
    assert vercel_settings.MAX_IMAGE_WIDTH == 2560
    assert vercel_settings.MAX_IMAGE_HEIGHT == 2560
    assert vercel_settings.LOCAL_STORAGE_PATH == "/tmp/clearcut_uploads"
    assert vercel_settings.resolved_local_storage_path.as_posix() == "/tmp/clearcut_uploads"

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

    def fake_new_session(model_name: str, providers=None):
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

    def fake_new_session(model_name: str, providers=None):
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

    def fake_new_session(model_name: str, providers=None):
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

    def fake_new_session(model_name: str, providers=None):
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
        lambda: (lambda m, providers=None: {"model": m}, lambda img, session=None: img.copy()),
    )

    out_bytes = remover.remove_background_from_file(input_path)
    with Image.open(BytesIO(out_bytes)) as out_img:
        assert out_img.getpixel((0, 0))[3] == 0
        assert out_img.getpixel((10, 10))[:3] == (242, 92, 26)

