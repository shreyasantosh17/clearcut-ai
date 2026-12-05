import {
  ACCEPTED_FILE_EXTENSIONS,
  ACCEPTED_MIME_TYPES,
  MAX_IMAGE_DIMENSION,
  MAX_UPLOAD_SIZE_BYTES,
  MAX_UPLOAD_SIZE_MB,
} from "./config";

export type ImageOrientation = "portrait" | "landscape" | "square";
export type DownloadFormat = "png" | "webp" | "jpeg";

export interface PreparedImage {
  uploadFile: File;
  originalName: string;
  originalSize: number;
  uploadSize: number;
  originalWidth: number;
  originalHeight: number;
  processedWidth: number;
  processedHeight: number;
  orientation: ImageOrientation;
  wasResized: boolean;
  resizeNote: string | null;
}

export interface ExportOptions {
  format: DownloadFormat;
  quality: number; // 60..100 for WebP and JPEG
  jpegBackground: string; // Hex color used for JPEG background fill (white default)
}

export interface ExportResult {
  blob: Blob;
  mimeType: string;
  extension: string;
  width: number;
  height: number;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function getOrientation(width: number, height: number): ImageOrientation {
  if (width === height) return "square";
  return height > width ? "portrait" : "landscape";
}

export function buildDownloadFilename(originalName: string, extension: string): string {
  const base = originalName.replace(/\.[^/.]+$/, "").replace(/[^a-zA-Z0-9_-]+/g, "-");
  const cleanBase = base.replace(/^-+|-+$/g, "") || "image";
  return `clearcut-${cleanBase}.${extension}`;
}

export function isSupportedImageFile(file: File): boolean {
  const lowerName = file.name.toLowerCase();
  const hasValidExt = ACCEPTED_FILE_EXTENSIONS.some((ext) => lowerName.endsWith(ext));
  const hasValidMime = (ACCEPTED_MIME_TYPES as readonly string[]).includes(file.type);
  return hasValidMime || hasValidExt;
}

export function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = "async";
    img.onload = () => resolve(img);
    img.onerror = () =>
      reject(
        new Error(
          "This file could not be decoded as a valid image. Please upload a valid JPG, PNG, or WebP file."
        )
      );
    img.src = src;
  });
}

function canvasToBlob(
  canvas: HTMLCanvasElement,
  mimeType: string,
  quality?: number
): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          reject(new Error(`Browser could not export ${mimeType} output.`));
          return;
        }
        resolve(blob);
      },
      mimeType,
      quality
    );
  });
}

function replaceExtension(filename: string, ext: string): string {
  const stem = filename.replace(/\.[^/.]+$/, "") || "image";
  return `${stem}.${ext}`;
}

async function encodeWithinUploadLimit(
  img: HTMLImageElement,
  initialWidth: number,
  initialHeight: number,
  preferAlpha: boolean,
  originalMime: string
): Promise<{ blob: Blob; width: number; height: number; mimeType: string }> {
  const safeByteTarget = Math.floor(MAX_UPLOAD_SIZE_BYTES * 0.94);
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("Could not initialize image canvas for resizing.");
  }

  let width = Math.max(1, initialWidth);
  let height = Math.max(1, initialHeight);

  const drawScaled = (w: number, h: number) => {
    canvas.width = w;
    canvas.height = h;
    ctx.clearRect(0, 0, w, h);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(img, 0, 0, w, h);
  };

  drawScaled(width, height);

  // Preserve lossless PNG only when input was PNG and encoded output stays within upload cap
  if (originalMime === "image/png") {
    const pngBlob = await canvasToBlob(canvas, "image/png");
    if (pngBlob.size <= safeByteTarget) {
      return { blob: pngBlob, width, height, mimeType: "image/png" };
    }
  }

  const candidateMime = preferAlpha ? "image/webp" : "image/jpeg";
  const qualitySteps = [0.95, 0.9, 0.84];

  for (let scaleAttempt = 0; scaleAttempt < 4; scaleAttempt += 1) {
    if (scaleAttempt > 0) {
      width = Math.max(256, Math.round(width * 0.84));
      height = Math.max(256, Math.round(height * 0.84));
      drawScaled(width, height);
    }

    for (const quality of qualitySteps) {
      const encoded = await canvasToBlob(canvas, candidateMime, quality);
      if (encoded.size <= safeByteTarget) {
        return {
          blob: encoded,
          width,
          height,
          mimeType: encoded.type || candidateMime,
        };
      }
    }
  }

  throw new Error(
    `Could not optimize image below the ${MAX_UPLOAD_SIZE_MB} MB upload limit. Please try a smaller file.`
  );
}

export async function prepareImageForUpload(file: File): Promise<PreparedImage> {
  if (file.size === 0) {
    throw new Error("The selected file is empty. Please choose a valid image.");
  }

  if (!isSupportedImageFile(file)) {
    throw new Error("Unsupported format. Please upload a JPG, JPEG, PNG, or WebP image.");
  }

  const tempUrl = URL.createObjectURL(file);
  try {
    const img = await loadImageElement(tempUrl);
    const originalWidth = img.naturalWidth;
    const originalHeight = img.naturalHeight;

    if (originalWidth <= 0 || originalHeight <= 0) {
      throw new Error("The selected image has invalid dimensions.");
    }

    const orientation = getOrientation(originalWidth, originalHeight);
    const exceedsDimension =
      originalWidth > MAX_IMAGE_DIMENSION || originalHeight > MAX_IMAGE_DIMENSION;
    const exceedsBytes = file.size > MAX_UPLOAD_SIZE_BYTES;

    if (!exceedsDimension && !exceedsBytes) {
      return {
        uploadFile: file,
        originalName: file.name,
        originalSize: file.size,
        uploadSize: file.size,
        originalWidth,
        originalHeight,
        processedWidth: originalWidth,
        processedHeight: originalHeight,
        orientation,
        wasResized: false,
        resizeNote: null,
      };
    }

    const scale = exceedsDimension
      ? MAX_IMAGE_DIMENSION / Math.max(originalWidth, originalHeight)
      : 1;
    const targetWidth = Math.max(1, Math.round(originalWidth * scale));
    const targetHeight = Math.max(1, Math.round(originalHeight * scale));

    const lowerName = file.name.toLowerCase();
    const isAlphaCapable =
      file.type === "image/png" ||
      file.type === "image/webp" ||
      lowerName.endsWith(".png") ||
      lowerName.endsWith(".webp");
    const effectiveMime =
      file.type || (lowerName.endsWith(".png") ? "image/png" : lowerName.endsWith(".webp") ? "image/webp" : "image/jpeg");

    const optimized = await encodeWithinUploadLimit(
      img,
      targetWidth,
      targetHeight,
      isAlphaCapable,
      effectiveMime
    );

    const ext =
      optimized.mimeType === "image/png"
        ? "png"
        : optimized.mimeType === "image/webp"
          ? "webp"
          : "jpg";
    const uploadFile = new File(
      [optimized.blob],
      replaceExtension(file.name, ext),
      { type: optimized.mimeType }
    );

    const resizeNote =
      optimized.width !== originalWidth || optimized.height !== originalHeight
        ? `Safely resized from ${originalWidth} × ${originalHeight} to ${optimized.width} × ${optimized.height} px (${formatBytes(uploadFile.size)}) to preserve compatibility.`
        : `Safely optimized from ${formatBytes(file.size)} to ${formatBytes(uploadFile.size)} to fit the ${MAX_UPLOAD_SIZE_MB} MB limit.`;

    return {
      uploadFile,
      originalName: file.name,
      originalSize: file.size,
      uploadSize: uploadFile.size,
      originalWidth,
      originalHeight,
      processedWidth: optimized.width,
      processedHeight: optimized.height,
      orientation,
      wasResized: true,
      resizeNote,
    };
  } finally {
    URL.revokeObjectURL(tempUrl);
  }
}

export async function exportCutoutBlob(
  resultUrl: string,
  originalPngBlob: Blob,
  options: ExportOptions
): Promise<ExportResult> {
  const img = await loadImageElement(resultUrl);
  const width = img.naturalWidth;
  const height = img.naturalHeight;

  if (options.format === "png") {
    return {
      blob: originalPngBlob,
      mimeType: "image/png",
      extension: "png",
      width,
      height,
    };
  }

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d", { alpha: options.format !== "jpeg" });
  if (!ctx) {
    throw new Error("Could not initialize image canvas for export.");
  }

  const normalizedQuality = Math.min(1, Math.max(0.1, options.quality / 100));

  if (options.format === "jpeg") {
    ctx.fillStyle = options.jpegBackground || "#FFFFFF";
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(img, 0, 0, width, height);
    const blob = await canvasToBlob(canvas, "image/jpeg", normalizedQuality);
    return {
      blob,
      mimeType: "image/jpeg",
      extension: "jpg",
      width,
      height,
    };
  }

  // WebP preserves transparency
  ctx.clearRect(0, 0, width, height);
  ctx.drawImage(img, 0, 0, width, height);
  const webpBlob = await canvasToBlob(canvas, "image/webp", normalizedQuality);
  const actualMime = webpBlob.type || "image/webp";
  return {
    blob: webpBlob,
    mimeType: actualMime,
    extension: actualMime === "image/png" ? "png" : "webp",
    width,
    height,
  };
}
