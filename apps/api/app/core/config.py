from functools import lru_cache
import os
from pathlib import Path
from typing import Literal

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict

# Resolve apps/api and the repository root regardless of working directory
API_DIR = Path(__file__).resolve().parents[2]
REPO_ROOT = API_DIR.parent.parent


def _is_vercel() -> bool:
    return bool(os.getenv("VERCEL"))


def _default_max_upload_size_mb() -> int:
    # Vercel Hobby functions enforce a hard 4.5 MB inbound payload cap
    return 4 if _is_vercel() else 10


def _default_max_image_dimension() -> int:
    # Cap dimensions on 2 GB serverless instances to prevent OOM while keeping 4096 px locally
    return 2048 if _is_vercel() else 4096


def _default_local_storage_path() -> str:
    # Only /tmp is writable in Vercel Serverless Functions
    return "/tmp/clearcut_uploads" if _is_vercel() else "./local_storage"


def _default_ort_intra_op_threads() -> int:
    # Cap intra-op threads on Vercel to avoid CPU quota throttling while keeping ORT auto locally
    return 2 if _is_vercel() else 0


class Settings(BaseSettings):
    """Application settings loaded from environment variables and optional .env files."""

    APP_NAME: str = "ClearCut AI"
    APP_DESCRIPTION: str = "Backend API for ClearCut AI background removal."
    APP_VERSION: str = "0.1.0"
    APP_ENV: Literal["development", "staging", "production"] = "development"
    API_V1_PREFIX: str = "/api/v1"
    LOG_LEVEL: Literal["DEBUG", "INFO", "WARNING", "ERROR", "CRITICAL"] = "INFO"
    FRONTEND_ORIGIN: str = "http://localhost:3000"
    CORS_ORIGINS: list[str] = ["http://localhost:3000", "http://127.0.0.1:3000"]
    CORS_ORIGIN_REGEX: str | None = None

    # Upload security & image limits (10 MB / 4096 px locally; 4 MB / 2048 px on Vercel)
    MAX_UPLOAD_SIZE_MB: int = Field(default_factory=_default_max_upload_size_mb)
    MAX_IMAGE_WIDTH: int = Field(default_factory=_default_max_image_dimension)
    MAX_IMAGE_HEIGHT: int = Field(default_factory=_default_max_image_dimension)
    # Keep serverless PNG responses safely under Vercel's 4.5 MB response limit (0 = unlimited)
    MAX_RESPONSE_PNG_BYTES: int = Field(
        default_factory=lambda: 4_300_000 if _is_vercel() else 0
    )

    # Storage (local temporary storage for MVP; uses /tmp on Vercel)
    STORAGE_BACKEND: Literal["local"] = "local"
    LOCAL_STORAGE_PATH: str = Field(default_factory=_default_local_storage_path)

    # AI segmentation (higher-accuracy default with lightweight u2netp fallback)
    AI_MODEL_NAME: str = "isnet-general-use"
    AI_FALLBACK_MODEL_NAME: str = "u2netp"
    AI_MAX_CONCURRENT_JOBS: int = 1
    AI_CLEANUP_SHADOW_HALOS: bool = False
    AI_ORT_INTRA_OP_THREADS: int = Field(default_factory=_default_ort_intra_op_threads)
    AI_ORT_INTER_OP_THREADS: int = 1
    AI_ORT_ALLOW_SPINNING: bool = False

    model_config = SettingsConfigDict(
        env_file=(REPO_ROOT / ".env", API_DIR / ".env"),
        env_file_encoding="utf-8",
        case_sensitive=False,
        extra="ignore",
    )

    @property
    def max_upload_bytes(self) -> int:
        """Maximum permitted upload size in bytes."""
        return self.MAX_UPLOAD_SIZE_MB * 1024 * 1024

    @property
    def cors_allow_origins(self) -> list[str]:
        """Deduplicated, normalized list of allowed CORS origins."""
        normalized = [
            origin.strip().rstrip("/")
            for origin in [self.FRONTEND_ORIGIN, *self.CORS_ORIGINS]
            if isinstance(origin, str) and origin.strip()
        ]
        return list(dict.fromkeys(normalized))

    @property
    def resolved_local_storage_path(self) -> Path:
        """Resolve LOCAL_STORAGE_PATH relative to apps/api when not absolute."""
        path = Path(self.LOCAL_STORAGE_PATH)
        if path.is_absolute() or self.LOCAL_STORAGE_PATH.startswith("/"):
            return path
        return (API_DIR / path).resolve()


@lru_cache
def get_settings() -> Settings:
    """Return a cached Settings instance so configuration is loaded once."""
    return Settings()


settings = get_settings()
