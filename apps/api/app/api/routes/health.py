from fastapi import APIRouter

router = APIRouter(tags=["health"])


@router.get("/health")
def health_check() -> dict[str, str]:
    """Return a basic health status response for the API."""
    return {
        "status": "healthy",
        "app": "ClearCut AI",
    }
