from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic_settings import BaseSettings, SettingsConfigDict

# Resolve apps/api and the repository root regardless of working directory
API_DIR = Path(__file__).resolve().parents[2]
REPO_ROOT = API_DIR.parent.parent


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

    # Upload security & image limits
    MAX_UPLOAD_SIZE_MB: int = 10
    MAX_IMAGE_WIDTH: int = 4096
    MAX_IMAGE_HEIGHT: int = 4096

    # Storage (local temporary storage for MVP; replaceable with S3 later)
    STORAGE_BACKEND: Literal["local"] = "local"
    LOCAL_STORAGE_PATH: str = "./local_storage"

    # AI segmentation (higher-accuracy default with lightweight u2netp fallback)
    AI_MODEL_NAME: str = "isnet-general-use"
    AI_FALLBACK_MODEL_NAME: str = "u2netp"
    AI_MAX_CONCURRENT_JOBS: int = 1
    AI_CLEANUP_SHADOW_HALOS: bool = False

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
        """Deduplicated list of allowed CORS origins."""
        return list(dict.fromkeys([self.FRONTEND_ORIGIN, *self.CORS_ORIGINS]))

    @property
    def resolved_local_storage_path(self) -> Path:
        """Resolve LOCAL_STORAGE_PATH relative to apps/api when not absolute."""
        path = Path(self.LOCAL_STORAGE_PATH)
        return path if path.is_absolute() else (API_DIR / path).resolve()


@lru_cache
def get_settings() -> Settings:
    """Return a cached Settings instance so configuration is loaded once."""
    return Settings()


settings = get_settings()
