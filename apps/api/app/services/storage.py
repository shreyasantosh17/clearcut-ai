from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path
from typing import Protocol
import uuid


class StorageService(Protocol):
    """Storage abstraction so local temporary storage can be swapped for S3 later."""

    @contextmanager
    def temporary_upload(self, data: bytes, extension: str) -> Iterator[Path]:
        """Persist upload data safely for processing and guarantee cleanup."""
        ...


class LocalTempStorageService:
    """Stores temporary uploads under a local directory using random UUID filenames."""

    def __init__(self, base_dir: Path) -> None:
        self._base_dir = base_dir.resolve()

    def _safe_temp_path(self, extension: str) -> Path:
        clean_ext = extension.lower().lstrip(".")
        if not clean_ext.isalnum():
            clean_ext = "bin"
        self._base_dir.mkdir(parents=True, exist_ok=True)
        candidate = (self._base_dir / f"{uuid.uuid4().hex}.{clean_ext}").resolve()
        if candidate.parent != self._base_dir:
            raise ValueError("Resolved storage path escapes base directory.")
        return candidate

    @contextmanager
    def temporary_upload(self, data: bytes, extension: str) -> Iterator[Path]:
        """Write upload bytes to a random temporary file and delete it after use."""
        temp_path = self._safe_temp_path(extension)
        try:
            temp_path.write_bytes(data)
            yield temp_path
        finally:
            try:
                temp_path.unlink(missing_ok=True)
            except OSError:
                pass
