from fastapi import APIRouter

from app.api.v1.routes.images import router as images_router

api_v1_router = APIRouter()
api_v1_router.include_router(images_router)
