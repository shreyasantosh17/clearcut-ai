# ClearCut AI

**Remove the background. Keep what matters.**

ClearCut AI is a full-stack AI background-removal web application with a dark creative-studio frontend (Next.js) and a FastAPI + ONNX Runtime CPU backend.

## Features

- **Instant Hero Upload & Samples:** Drag-and-drop, file picker, or one-click sample images (`Portrait`, `Pet`, `Product`, `Complex`).
- **AI Background Removal:** Automatic subject isolation returning transparent RGBA PNGs.
- **Interactive Before / After Studio:** Comparison slider, side-by-side mode, and preview backdrops (`Transparent`, `White`, `Obsidian`, `Warm Tint`).
- **One-Click PNG Download:** Clean transparent PNG export with automatic memory cleanup.
- **Upload Validation & Auto Temp Cleanup:** Validates file size (`10 MB` max), magic-byte image signature (`JPEG`, `PNG`, `WEBP`), integrity, and dimensions (`4096 × 4096` max), and deletes temporary upload files right after processing.

## Tech Stack

- **Frontend:** Next.js 16 (App Router, TypeScript), Tailwind CSS v4, Lucide Icons
- **Backend:** Python 3.13, FastAPI, Uvicorn, Pydantic Settings
- **AI & Imaging:** `rembg` (ONNX Runtime CPU), Pillow, NumPy

## Screenshots

> _Add screenshots or GIFs of the ClearCut AI hero showcase and before/after studio workspace here once captured._
>
> - `docs/screenshots/hero-studio.png` — Split hero & live sample comparison
> - `docs/screenshots/before-after-workspace.png` — Interactive slider & backdrop swatches

## Project Structure

```text
ClearCut-AI/
├── apps/
│   ├── api/                 # FastAPI backend, image validation, AI service & pytest suite
│   └── web/                 # Next.js TypeScript + Tailwind CSS frontend
├── infra/                   # Reserved for deployment & container configuration
├── .env.example             # Root backend environment template
└── .gitignore
```

## Local Setup & Run Instructions

### Prerequisites

- **Python 3.11–3.13** (verified with Python 3.13.5)
- **Node.js 20+** and **npm** (verified with Node v22.14.0)

### 1. Backend (`apps/api`)

```powershell
cd C:\Projects\ClearCut-AI\apps\api
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
```

Start the FastAPI server:

```powershell
.\.venv\Scripts\python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8000
```

Run backend tests (`requirements-dev.txt`):

```powershell
.\.venv\Scripts\python.exe -m pip install -r requirements-dev.txt
.\.venv\Scripts\python.exe -m pytest -v tests
```

### 2. Frontend (`apps/web`)

```powershell
cd C:\Projects\ClearCut-AI\apps\web
npm install
# Optional: copy .env.local.example to .env.local to override NEXT_PUBLIC_API_BASE_URL
npm run dev
```

Open **`http://localhost:3000`** in your browser.

## API Endpoints

- **`GET /health`** — Unversioned health check returning `{"status": "healthy", "app": "ClearCut AI"}`.
- **`POST /api/v1/images/remove-background`** — Accepts `multipart/form-data` (`file`), validates image signature/size/dimensions, removes background, cleans up temporary file, and returns `image/png` (`Content-Disposition: attachment; filename="clearcut-output.png"`).
- **Interactive Docs:** `http://127.0.0.1:8000/docs`

## AI Model Information

- **Primary Model (`AI_MODEL_NAME=isnet-general-use`):** `1024 × 1024` input resolution (`~170.4 MB` model file, `~1.01 GB` peak RAM on CPU), selected for sharp edges on portraits, products, and graphic logos.
- **Automatic Fallback (`AI_FALLBACK_MODEL_NAME=u2netp`):** Lightweight `320 × 320` model (`~4.4 MB` model file, `~493 MB` peak RAM). Lazily loaded only if the primary model fails to initialize or run, while releasing the primary session reference first.
- **Concurrency Guard:** `AI_MAX_CONCURRENT_JOBS=1` prevents simultaneous CPU inference spikes on 8 GB RAM machines.
- **Optional Shadow Cleanup:** `AI_CLEANUP_SHADOW_HALOS=false` by default (can be enabled via environment configuration).

## Deployment Notes

- Set `NEXT_PUBLIC_API_BASE_URL` on the frontend to your deployed FastAPI API URL, and set `FRONTEND_ORIGIN` / `CORS_ORIGINS` on the backend to your frontend origin.
- When deploying both apps on **Vercel Hobby**:
  - Create two Vercel projects from this repository (`Root Directory`: `apps/web` and `apps/api`).
  - On `VERCEL=1`, backend temporary storage (`LOCAL_STORAGE_PATH=/tmp/clearcut_uploads`) and model/JIT caches (`REMBG_HOME=/tmp/.rembg`, `U2NET_HOME=/tmp/.rembg`, `NUMBA_CACHE_DIR=/tmp/.numba`) automatically use writable `/tmp`, while upload limits automatically adjust to `4 MB` / `2048 px` (matching Vercel Hobby's `4.5 MB` request body cap and `2 GB` instance RAM).
  - Set `VERCEL_SUPPORT_LARGE_FUNCTIONS=1` on the backend Vercel project if the uncompressed Python dependency bundle approaches `500 MB`.
- On container hosts with persistent disks or larger memory, you can pre-cache `~/.rembg` in the image and keep `MAX_UPLOAD_SIZE_MB=10` and `MAX_IMAGE_WIDTH=4096`.
