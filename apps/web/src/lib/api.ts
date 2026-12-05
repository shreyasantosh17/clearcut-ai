import {
  IS_VERCEL_BUILD,
  MAX_UPLOAD_SIZE_MB,
  REMOVE_BACKGROUND_ENDPOINT,
  REQUEST_TIMEOUT_MS,
} from "./config";

interface ApiErrorPayload {
  detail?: string;
}

interface RemoveBackgroundOptions {
  signal?: AbortSignal;
}

class ClassifiedRequestError extends Error {
  readonly retryable: boolean;

  constructor(message: string, retryable: boolean) {
    super(message);
    this.name = "ClassifiedRequestError";
    this.retryable = retryable;
  }
}

function sleepWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException("Aborted", "AbortError"));
      return;
    }
    const timer = window.setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      window.clearTimeout(timer);
      reject(new DOMException("Aborted", "AbortError"));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

async function performSingleRequest(
  file: File,
  externalSignal?: AbortSignal
): Promise<Blob> {
  if (externalSignal?.aborted) {
    throw new DOMException("Aborted", "AbortError");
  }

  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    throw new ClassifiedRequestError(
      "You appear to be offline. Reconnect to the internet and try again.",
      false
    );
  }

  const formData = new FormData();
  formData.append("file", file);

  const timeoutController = new AbortController();
  let timedOut = false;
  const timeoutId = window.setTimeout(() => {
    timedOut = true;
    timeoutController.abort();
  }, REQUEST_TIMEOUT_MS);

  const onExternalAbort = () => {
    timeoutController.abort();
  };
  externalSignal?.addEventListener("abort", onExternalAbort, { once: true });

  let response: Response;
  try {
    response = await fetch(REMOVE_BACKGROUND_ENDPOINT, {
      method: "POST",
      body: formData,
      signal: timeoutController.signal,
    });
  } catch (err) {
    window.clearTimeout(timeoutId);
    externalSignal?.removeEventListener("abort", onExternalAbort);

    if (externalSignal?.aborted) {
      throw new DOMException("Aborted", "AbortError");
    }

    if (timedOut) {
      throw new ClassifiedRequestError(
        "The server took too long to respond while processing this image. Please try again.",
        true
      );
    }

    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      throw new ClassifiedRequestError(
        "Connection lost during upload. Check your network and try again.",
        false
      );
    }

    console.error("ClearCut AI network request failed:", err);
    throw new ClassifiedRequestError(
      IS_VERCEL_BUILD
        ? "Network connection to the processing service failed or was interrupted. Please try again."
        : "Could not reach the ClearCut AI backend. Verify the local API server is running.",
      true
    );
  } finally {
    window.clearTimeout(timeoutId);
    externalSignal?.removeEventListener("abort", onExternalAbort);
  }

  if (!response.ok) {
    if (response.status === 413) {
      throw new ClassifiedRequestError(
        `File is too large. Maximum allowed upload size is ${MAX_UPLOAD_SIZE_MB} MB.`,
        false
      );
    }

    let detailMessage: string | null = null;
    try {
      const payload = (await response.json()) as ApiErrorPayload;
      if (typeof payload.detail === "string" && payload.detail.trim().length > 0) {
        detailMessage = payload.detail;
      }
    } catch {
      // Response body is non-JSON (e.g. edge gateway 502/504/500)
    }

    if (response.status === 502 || response.status === 503 || response.status === 504) {
      throw new ClassifiedRequestError(
        detailMessage ??
          `The processing server timed out or was temporarily unavailable (HTTP ${response.status}). Please retry.`,
        true
      );
    }

    if (response.status >= 500) {
      throw new ClassifiedRequestError(
        detailMessage ??
          `Server error while processing this image (HTTP ${response.status}). Please try again.`,
        detailMessage === null
      );
    }

    throw new ClassifiedRequestError(
      detailMessage ??
        `Processing failed (HTTP ${response.status}). Please try another image.`,
      false
    );
  }

  const blob = await response.blob();
  if (blob.size === 0) {
    throw new ClassifiedRequestError(
      "The server returned an empty image. Please try again.",
      true
    );
  }

  return blob;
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

  const maxRetries = 1;
  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    try {
      return await performSingleRequest(file, options?.signal);
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        throw err;
      }
      const isRetryable = err instanceof ClassifiedRequestError && err.retryable;
      if (!isRetryable || attempt >= maxRetries) {
        throw err instanceof Error
          ? err
          : new Error("Background removal failed. Please try again.");
      }
      await sleepWithAbort(800, options?.signal);
    }
  }

  throw new Error("Background removal failed. Please try again.");
}
