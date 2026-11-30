import { MAX_UPLOAD_SIZE_MB, REMOVE_BACKGROUND_ENDPOINT } from "./config";

interface ApiErrorPayload {
  detail?: string;
}

export async function removeBackground(file: File): Promise<Blob> {
  const formData = new FormData();
  formData.append("file", file);

  let response: Response;
  try {
    response = await fetch(REMOVE_BACKGROUND_ENDPOINT, {
      method: "POST",
      body: formData,
    });
  } catch {
    throw new Error(
      "Could not reach the ClearCut AI backend. Please verify the API server is running locally."
    );
  }

  if (!response.ok) {
    let message =
      response.status === 413
        ? `File is too large. Maximum allowed size is ${MAX_UPLOAD_SIZE_MB} MB.`
        : `Processing failed (HTTP ${response.status}). Please try another image.`;
    try {
      const payload = (await response.json()) as ApiErrorPayload;
      if (typeof payload.detail === "string" && payload.detail.trim().length > 0) {
        message = payload.detail;
      }
    } catch {
      // Fall back to generic status message when response body is not JSON
    }
    throw new Error(message);
  }

  const blob = await response.blob();
  if (blob.size === 0) {
    throw new Error("The server returned an empty image. Please try again.");
  }

  return blob;
}
