export const IS_VERCEL_BUILD = process.env.NEXT_PUBLIC_IS_VERCEL === "true";

const configuredApiBaseUrl =
  process.env.NEXT_PUBLIC_API_BASE_URL?.trim().replace(/\/+$/, "") || "";

export const API_BASE_URL =
  configuredApiBaseUrl || (IS_VERCEL_BUILD ? "" : "http://127.0.0.1:8000");

// On Vercel builds, route through the same-origin Next.js rewrite so platform 500/504/413
// responses preserve exact HTTP status codes instead of triggering opaque browser CORS blocks.
export const REMOVE_BACKGROUND_ENDPOINT =
  IS_VERCEL_BUILD && configuredApiBaseUrl
    ? "/api/proxy/v1/images/remove-background"
    : API_BASE_URL
      ? `${API_BASE_URL}/api/v1/images/remove-background`
      : "";

export const REQUEST_TIMEOUT_MS = 55_000;

const parsedMaxMb = Number(process.env.NEXT_PUBLIC_MAX_UPLOAD_SIZE_MB);
export const MAX_UPLOAD_SIZE_MB =
  Number.isFinite(parsedMaxMb) && parsedMaxMb > 0 ? parsedMaxMb : 10;

export const MAX_UPLOAD_SIZE_BYTES = MAX_UPLOAD_SIZE_MB * 1024 * 1024;

const parsedMaxDimension = Number(process.env.NEXT_PUBLIC_MAX_IMAGE_DIMENSION);
export const MAX_IMAGE_DIMENSION =
  Number.isFinite(parsedMaxDimension) && parsedMaxDimension > 0
    ? parsedMaxDimension
    : 4096;

export const ACCEPTED_MIME_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
] as const;

export const ACCEPTED_FILE_EXTENSIONS = [".jpg", ".jpeg", ".png", ".webp"] as const;
