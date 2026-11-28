# ClearCut AI

ClearCut AI is a production-oriented AI background removal SaaS web application.

## Architecture Overview

- `apps/web` — Next.js (TypeScript, Tailwind CSS, shadcn/ui) frontend
- `apps/api` — Python FastAPI modular monolith backend & Celery AI worker
- `infra` — Local Docker Compose & deployment configuration

## Local-First Development Philosophy

- **Lightweight by default:** Frontend (`Node.js`) and Backend/AI (`Python venv`) run directly on localhost, using lightweight local defaults (`u2netp`, local storage/SQLite) during early milestones.
- **Production-ready boundaries:** Database (`DATABASE_URL`), object storage (`STORAGE_BACKEND`), background queues (`CELERY_BROKER_URL`), and AI model selection (`AI_MODEL_NAME`) are abstracted behind environment variables so moving to PostgreSQL, Redis, MinIO/Cloudflare R2, and cloud hosting requires configuration changes rather than application rewrites.
- **Security & Privacy:** Secrets live only in `.env` (gitignored). Uploaded images are strictly validated and never logged to product analytics.
