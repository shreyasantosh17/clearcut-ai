from fastapi import FastAPI

from app.api.routes.health import router as health_router

app = FastAPI(
    title="ClearCut AI",
    description="Backend API for ClearCut AI background removal.",
    version="0.1.0",
)

app.include_router(health_router)
