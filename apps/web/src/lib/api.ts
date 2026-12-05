import {
  IS_VERCEL_BUILD,
  MAX_UPLOAD_SIZE_MB,
  REMOVE_BACKGROUND_ENDPOINT,
} from "./config";

interface ApiErrorPayload {
  detail?: string;
}

interface RemoveBackgroundOptions {
  signal?: AbortSignal;
}

export async function removeBackground(
  file: File,
  options?: RemoveBackgroundOptions
): Promise<Blob> {
  if (!REMOVE_BACKGROUND_ENDPOINT) {
    throw new Error(
      "API endpoint is not configured for this deployment. Set NEXT_PUBLIC_API_BASE_URL and rebuild."
    );
  }

  const formData = new FormData();
  formData.append("file", file);

  let response: Response;
  try {
    response = await fetch(REMOVE_BACKGROUND_ENDPOINT, {
      method: "POST",
      body: formData,
      signal: options?.signal,
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") {
      throw err;
    }
    console.error("ClearCut AI request failed:", err);
    throw new Error(
      IS_VERCEL_BUILD
        ? "Could not reach the ClearCut AI processing service. Check your connection or backend CORS configuration and try again."
        : "Could not reach the ClearCut AI backend. Verify the API server is running and CORS is enabled."
    );
  }

  if (!response.ok) {
    let message =
      response.status === 413
        ? `File is too large. Maximum allowed upload size is ${MAX_UPLOAD_SIZE_MB} MB.`
        : response.status >= 500
          ? "The processing server encountered a temporary error. Please retry in a few seconds."
          : `Processing failed (HTTP ${response.status}). Please try another image.`;
    try {
      const payload = (await response.json()) as ApiErrorPayload;
      if (typeof payload.detail === "string" && payload.detail.trim().length > 0) {
        message = payload.detail;
      }
    } catch {
      // Fall back to status-based message when response body is not JSON
    }
    throw new Error(message);
  }

  const blob = await response.blob();
  if (blob.size === 0) {
    throw new Error("The server returned an empty image. Please try again.");
  }

  return blob;
}
