from fastapi import FastAPI

from app.api.routes.health import router as health_router
from app.api.v1.router import api_v1_router
from app.core.config import settings

app = FastAPI(
    title=settings.APP_NAME,
    description=settings.APP_DESCRIPTION,
    version=settings.APP_VERSION,
)

# Unversioned health check endpoint (GET /health)
app.include_router(health_router)

# Versioned API v1 endpoints (mounted at settings.API_V1_PREFIX, e.g. /api/v1)
app.include_router(api_v1_router, prefix=settings.API_V1_PREFIX)
