"use client";
/* eslint-disable @next/next/no-img-element */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  ArrowRight,
  Check,
  Columns2,
  Download,
  Image as ImageIcon,
  Loader2,
  Maximize2,
  Palette,
  RefreshCw,
  SlidersHorizontal,
  Sparkles,
  UploadCloud,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";

import { removeBackground } from "@/lib/api";
import {
  ACCEPTED_MIME_TYPES,
  MAX_IMAGE_DIMENSION,
  MAX_UPLOAD_SIZE_MB,
} from "@/lib/config";
import {
  buildDownloadFilename,
  type DownloadFormat,
  exportCutoutBlob,
  type ExportResult,
  formatBytes,
  type PreparedImage,
  prepareImageForUpload,
} from "@/lib/image-processing";
import {
  BeforeAfterSlider,
  getBackdropClass,
  getBackdropStyle,
  type PanOffset,
  type PreviewBackdrop,
} from "./BeforeAfterSlider";

type ViewMode = "slider" | "side-by-side" | "cutout";

interface SelectedImageState {
  prepared: PreparedImage;
  previewUrl: string;
}

interface CutoutResultState {
  url: string;
  blob: Blob;
  width: number;
  height: number;
}

interface CachedExportState {
  key: string;
  result: ExportResult;
}

const SAMPLE_IMAGES = [
  {
    id: "portrait",
    label: "Portrait",
    src: "/samples/hero-portrait.jpg",
    filename: "portrait-sample.jpg",
  },
  {
    id: "pet",
    label: "Pet",
    src: "/samples/sample-pet.jpg",
    filename: "pet-sample.jpg",
  },
  {
    id: "product",
    label: "Product",
    src: "/samples/sample-product.jpg",
    filename: "product-sample.jpg",
  },
  {
    id: "complex",
    label: "Complex",
    src: "/samples/sample-complex.jpg",
    filename: "complex-sample.jpg",
  },
] as const;

const HERO_SPECS = [
  "JPG, JPEG, PNG & WebP",
  `Up to ${MAX_UPLOAD_SIZE_MB} MB (${MAX_IMAGE_DIMENSION} px auto-fit)`,
  "PNG, WebP & JPEG exports",
];

const BACKDROP_OPTIONS: {
  id: PreviewBackdrop;
  label: string;
  swatchClass: string;
}[] = [
  { id: "checkerboard", label: "Dark Grid", swatchClass: "checkerboard-dark" },
  { id: "checkerboard-light", label: "Light Grid", swatchClass: "checkerboard-light" },
  { id: "white", label: "White", swatchClass: "bg-white" },
  { id: "dark", label: "Obsidian", swatchClass: "bg-[#09090B]" },
  { id: "amber", label: "Warm Tint", swatchClass: "bg-[#FFF7ED]" },
];

const JPEG_BG_PRESETS = [
  { label: "White", value: "#FFFFFF" },
  { label: "Soft Gray", value: "#F4F4F5" },
  { label: "Obsidian", value: "#09090B" },
  { label: "Warm Cream", value: "#FFF7ED" },
];

const FORMAT_OPTIONS: {
  id: DownloadFormat;
  label: string;
  badge: string;
  description: string;
}[] = [
  {
    id: "png",
    label: "PNG",
    badge: "Alpha",
    description: "Lossless · Preserves transparency",
  },
  {
    id: "webp",
    label: "WebP",
    badge: "Alpha",
    description: "Compact · Preserves transparency",
  },
  {
    id: "jpeg",
    label: "JPEG",
    badge: "Solid",
    description: "Smallest photo · Custom fill",
  },
];

const PROCESSING_STAGES = [
  "Preparing & uploading image",
  "Running ISNet edge segmentation",
  "Generating transparent PNG",
];

function getOrientationLabel(orientation: PreparedImage["orientation"]): string {
  if (orientation === "portrait") return "Portrait";
  if (orientation === "landscape") return "Landscape";
  return "Square";
}

export function BackgroundRemoverTool() {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const previewUrlRef = useRef<string | null>(null);
  const resultUrlRef = useRef<string | null>(null);
  const inFlightRef = useRef(false);
  const abortControllerRef = useRef<AbortController | null>(null);
  const panDragRef = useRef<{
    active: boolean;
    clientX: number;
    clientY: number;
    x: number;
    y: number;
  }>({ active: false, clientX: 0, clientY: 0, x: 0, y: 0 });

  const [selected, setSelected] = useState<SelectedImageState | null>(null);
  const [resultState, setResultState] = useState<CutoutResultState | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [isPreparing, setIsPreparing] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [elapsedMs, setElapsedMs] = useState(0);
  const [loadingSampleId, setLoadingSampleId] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Studio inspection controls
  const [viewMode, setViewMode] = useState<ViewMode>("slider");
  const [backdrop, setBackdrop] = useState<PreviewBackdrop>("checkerboard");
  const [customBackdropColor, setCustomBackdropColor] = useState("#F97316");
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState<PanOffset>({ x: 0, y: 0 });

  // Download & export controls (PNG, WebP, JPEG only)
  const [downloadFormat, setDownloadFormat] = useState<DownloadFormat>("png");
  const [exportQuality, setExportQuality] = useState(92);
  const [jpegBackground, setJpegBackground] = useState("#FFFFFF");
  const [cachedExport, setCachedExport] = useState<CachedExportState | null>(null);
  const [isDownloading, setIsDownloading] = useState(false);

  const revokeUrls = useCallback((preview?: string | null, processed?: string | null) => {
    if (preview) URL.revokeObjectURL(preview);
    if (processed) URL.revokeObjectURL(processed);
  }, []);

  // Revoke active object URLs and cancel any in-flight request on unmount
  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort();
      revokeUrls(previewUrlRef.current, resultUrlRef.current);
      previewUrlRef.current = null;
      resultUrlRef.current = null;
    };
  }, [revokeUrls]);

  // Live processing elapsed timer
  useEffect(() => {
    if (!isProcessing) return;
    const startedAt = Date.now();
    const timer = window.setInterval(() => {
      setElapsedMs(Date.now() - startedAt);
    }, 100);
    return () => window.clearInterval(timer);
  }, [isProcessing]);

  const currentExportKey = useMemo(() => {
    if (!resultState) return "";
    return `${resultState.url}|${downloadFormat}|${exportQuality}|${jpegBackground}`;
  }, [resultState, downloadFormat, exportQuality, jpegBackground]);

  // Compute live estimated output file size when format/quality/background changes
  useEffect(() => {
    if (!resultState || !currentExportKey) return;
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      try {
        const exported = await exportCutoutBlob(resultState.url, resultState.blob, {
          format: downloadFormat,
          quality: exportQuality,
          jpegBackground,
        });
        if (!cancelled) {
          setCachedExport({ key: currentExportKey, result: exported });
        }
      } catch {
        // Fallback handled cleanly at download click time
      }
    }, 70);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [resultState, currentExportKey, downloadFormat, exportQuality, jpegBackground]);

  const activeEstimate =
    cachedExport && cachedExport.key === currentExportKey ? cachedExport.result : null;
  const isEstimatingExport = Boolean(resultState && !activeEstimate);

  const resetViewport = useCallback(() => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  }, []);

  const loadSelectedFile = useCallback(
    async (file: File | undefined | null): Promise<SelectedImageState | null> => {
      if (!file || inFlightRef.current) return null;

      setErrorMessage(null);
      setIsPreparing(true);
      try {
        const prepared = await prepareImageForUpload(file);
        const nextPreviewUrl = URL.createObjectURL(prepared.uploadFile);

        revokeUrls(previewUrlRef.current, resultUrlRef.current);
        previewUrlRef.current = nextPreviewUrl;
        resultUrlRef.current = null;

        const nextState: SelectedImageState = {
          prepared,
          previewUrl: nextPreviewUrl,
        };
        setResultState(null);
        setCachedExport(null);
        setSelected(nextState);
        resetViewport();
        return nextState;
      } catch (err) {
        setErrorMessage(
          err instanceof Error
            ? err.message
            : "Could not read that image. Please choose a valid JPG, PNG, or WebP file."
        );
        return null;
      } finally {
        setIsPreparing(false);
      }
    },
    [resetViewport, revokeUrls]
  );

  const handleSelectFile = useCallback(
    async (file: File | undefined | null) => {
      await loadSelectedFile(file);
    },
    [loadSelectedFile]
  );

  // Clipboard Ctrl+V paste support
  useEffect(() => {
    const onPaste = (event: ClipboardEvent) => {
      if (inFlightRef.current || isPreparing) return;
      const items = event.clipboardData?.items;
      if (!items) return;
      for (const item of items) {
        if (item.kind === "file" && item.type.startsWith("image/")) {
          const pasted = item.getAsFile();
          if (pasted) {
            event.preventDefault();
            void loadSelectedFile(pasted);
            return;
          }
        }
      }
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [isPreparing, loadSelectedFile]);

  const runRemovalForState = useCallback(
    async (imageState: SelectedImageState) => {
      if (inFlightRef.current) return;

      const controller = new AbortController();
      abortControllerRef.current = controller;
      inFlightRef.current = true;
      setIsProcessing(true);
      setElapsedMs(0);
      setErrorMessage(null);

      try {
        const processedBlob = await removeBackground(imageState.prepared.uploadFile, {
          signal: controller.signal,
        });
        const nextResultUrl = URL.createObjectURL(processedBlob);

        if (previewUrlRef.current !== imageState.previewUrl) {
          URL.revokeObjectURL(nextResultUrl);
          return;
        }

        // Probe actual output dimensions in case server adjusted dimensions
        const probe = new Image();
        const dims = await new Promise<{ width: number; height: number }>((resolve) => {
          probe.onload = () =>
            resolve({
              width: probe.naturalWidth || imageState.prepared.processedWidth,
              height: probe.naturalHeight || imageState.prepared.processedHeight,
            });
          probe.onerror = () =>
            resolve({
              width: imageState.prepared.processedWidth,
              height: imageState.prepared.processedHeight,
            });
          probe.src = nextResultUrl;
        });

        if (previewUrlRef.current !== imageState.previewUrl) {
          URL.revokeObjectURL(nextResultUrl);
          return;
        }

        if (resultUrlRef.current) {
          URL.revokeObjectURL(resultUrlRef.current);
        }
        resultUrlRef.current = nextResultUrl;
        setCachedExport(null);
        setResultState({
          url: nextResultUrl,
          blob: processedBlob,
          width: dims.width,
          height: dims.height,
        });
        resetViewport();
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") {
          return;
        }
        if (previewUrlRef.current === imageState.previewUrl) {
          setErrorMessage(
            err instanceof Error
              ? err.message
              : "Something went wrong while removing the background."
          );
        }
      } finally {
        if (abortControllerRef.current === controller) {
          abortControllerRef.current = null;
        }
        inFlightRef.current = false;
        setIsProcessing(false);
      }
    },
    [resetViewport]
  );

  const handleCancelProcessing = useCallback(() => {
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    inFlightRef.current = false;
    setIsProcessing(false);
  }, []);

  const handleSelectSample = useCallback(
    async (sample: (typeof SAMPLE_IMAGES)[number]) => {
      if (inFlightRef.current || loadingSampleId !== null || isPreparing) return;

      setLoadingSampleId(sample.id);
      setErrorMessage(null);
      try {
        const response = await fetch(sample.src);
        if (!response.ok) {
          throw new Error("Could not load the sample image. Please try uploading your own.");
        }
        const blob = await response.blob();
        const sampleFile = new File([blob], sample.filename, {
          type: blob.type || "image/jpeg",
        });
        const nextState = await loadSelectedFile(sampleFile);
        if (nextState) {
          setLoadingSampleId(null);
          await runRemovalForState(nextState);
        }
      } catch (err) {
        setErrorMessage(
          err instanceof Error
            ? err.message
            : "Could not load the sample image. Please try another."
        );
      } finally {
        setLoadingSampleId(null);
      }
    },
    [isPreparing, loadSelectedFile, loadingSampleId, runRemovalForState]
  );

  const handleReset = useCallback(() => {
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    inFlightRef.current = false;
    setIsProcessing(false);
    revokeUrls(previewUrlRef.current, resultUrlRef.current);
    previewUrlRef.current = null;
    resultUrlRef.current = null;
    setSelected(null);
    setResultState(null);
    setCachedExport(null);
    setErrorMessage(null);
    resetViewport();
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
  }, [resetViewport, revokeUrls]);

  const handleRemoveBackground = useCallback(async () => {
    if (!selected || inFlightRef.current) return;
    await runRemovalForState(selected);
  }, [runRemovalForState, selected]);

  const handleDownload = useCallback(async () => {
    if (!resultState || !selected || isDownloading) return;
    setIsDownloading(true);
    setErrorMessage(null);
    try {
      const exported =
        activeEstimate ??
        (await exportCutoutBlob(resultState.url, resultState.blob, {
          format: downloadFormat,
          quality: exportQuality,
          jpegBackground,
        }));

      const downloadUrl =
        exported.blob === resultState.blob
          ? resultState.url
          : URL.createObjectURL(exported.blob);

      const anchor = document.createElement("a");
      anchor.href = downloadUrl;
      anchor.download = buildDownloadFilename(
        selected.prepared.originalName,
        exported.extension
      );
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();

      if (downloadUrl !== resultState.url) {
        window.setTimeout(() => URL.revokeObjectURL(downloadUrl), 1500);
      }
    } catch (err) {
      setErrorMessage(
        err instanceof Error
          ? err.message
          : "Could not prepare download. Please try another export format."
      );
    } finally {
      setIsDownloading(false);
    }
  }, [
    activeEstimate,
    downloadFormat,
    exportQuality,
    isDownloading,
    jpegBackground,
    resultState,
    selected,
  ]);

  const adjustZoom = useCallback((delta: number) => {
    setZoom((prev) => {
      const next = Math.min(3, Math.max(0.5, Number((prev + delta).toFixed(2))));
      if (next <= 1) {
        setPan({ x: 0, y: 0 });
      }
      return next;
    });
  }, []);

  const handleStagePointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (zoom <= 1) return;
      panDragRef.current = {
        active: true,
        clientX: e.clientX,
        clientY: e.clientY,
        x: pan.x,
        y: pan.y,
      };
      e.currentTarget.setPointerCapture(e.pointerId);
    },
    [pan.x, pan.y, zoom]
  );

  const handleStagePointerMove = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (!panDragRef.current.active) return;
      setPan({
        x: panDragRef.current.x + (e.clientX - panDragRef.current.clientX),
        y: panDragRef.current.y + (e.clientY - panDragRef.current.clientY),
      });
    },
    []
  );

  const handleStagePointerUp = useCallback(() => {
    panDragRef.current.active = false;
  }, []);

  const processingStageIndex =
    elapsedMs < 1200 ? 0 : elapsedMs < 4500 ? 1 : 2;

  const statusText = isPreparing
    ? "Optimizing image..."
    : isProcessing
      ? PROCESSING_STAGES[processingStageIndex]
      : resultState
        ? "Cutout ready for export"
        : selected
          ? "Image ready to process"
          : "Ready for your image";

  const statusDotClass = isPreparing || isProcessing
    ? "bg-[#F97316] animate-pulse"
    : resultState
      ? "bg-emerald-400"
      : selected
        ? "bg-[#F97316]"
        : "bg-zinc-500";

  const stageTransformStyle =
    zoom !== 1 || pan.x !== 0 || pan.y !== 0
      ? {
          transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
          transformOrigin: "center center",
        }
      : undefined;

  return (
    <div id="workspace" className="mx-auto w-full max-w-6xl">
      <input
        ref={fileInputRef}
        type="file"
        accept={`${ACCEPTED_MIME_TYPES.join(",")},.jpg,.jpeg,.png,.webp`}
        className="sr-only"
        aria-label="Upload a JPG, PNG, or WebP image file"
        onChange={(e) => {
          void handleSelectFile(e.target.files?.[0]);
        }}
        disabled={isProcessing || isPreparing}
      />

      {/* Idle Hero Mode: Direct Upload + Real Photographic Showcase */}
      {!selected && (
        <div className="grid grid-cols-1 items-center gap-10 lg:grid-cols-12 lg:gap-12">
          <div className="text-center lg:col-span-6 lg:text-left">
            <div className="inline-flex items-center gap-2 rounded-full border border-orange-500/30 bg-orange-500/10 px-3.5 py-1.5 text-xs font-semibold text-orange-300 shadow-sm">
              <Sparkles className="h-3.5 w-3.5 text-[#F97316]" />
              <span>AI Background Removal Studio</span>
            </div>

            <h1 className="mt-5 text-4xl font-bold tracking-[-0.035em] text-white sm:text-5xl lg:text-[56px] lg:leading-[1.06]">
              Remove backgrounds.
              <span className="mt-1 block bg-gradient-to-r from-[#FDBA74] via-[#F97316] to-[#EA580C] bg-clip-text text-[#F97316] supports-[background-clip:text]:text-transparent">
                Keep the focus.
              </span>
            </h1>

            <p className="mx-auto mt-4 max-w-xl text-base leading-relaxed text-zinc-400 sm:text-lg lg:mx-0">
              Precision edge cutouts for portraits, products, and logos—inspect at 300% zoom and download as PNG, WebP, or JPEG.
            </p>

            {errorMessage && (
              <div
                role="alert"
                className="animate-studio-fade-up mt-5 flex items-start gap-3 rounded-2xl border border-red-500/35 bg-red-500/10 px-4 py-3 text-left text-sm text-red-200"
              >
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-400" />
                <div className="flex-1">{errorMessage}</div>
              </div>
            )}

            {/* Direct Dropzone with Clipboard Paste Hint */}
            <div
              role="button"
              tabIndex={0}
              aria-label="Drop an image here, paste from clipboard, or press Enter to browse"
              onClick={() => {
                if (!isPreparing) fileInputRef.current?.click();
              }}
              onKeyDown={(e) => {
                if ((e.key === "Enter" || e.key === " ") && !isPreparing) {
                  e.preventDefault();
                  fileInputRef.current?.click();
                }
              }}
              onDragOver={(e) => {
                e.preventDefault();
                if (!isProcessing && !isPreparing) setIsDragging(true);
              }}
              onDragLeave={(e) => {
                e.preventDefault();
                setIsDragging(false);
              }}
              onDrop={(e) => {
                e.preventDefault();
                setIsDragging(false);
                void handleSelectFile(e.dataTransfer.files?.[0]);
              }}
              className={`group relative mt-7 flex cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed px-5 py-7 text-center transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FDBA74] ${
                isDragging
                  ? "scale-[0.995] border-[#F97316] bg-gradient-to-b from-orange-500/15 to-orange-500/5 shadow-[inset_0_0_32px_rgba(249,115,22,0.16)]"
                  : "border-white/[0.16] bg-[#111116]/90 hover:border-[#F97316]/75 hover:bg-orange-500/[0.06]"
              }`}
            >
              <span
                aria-hidden="true"
                className="pointer-events-none absolute left-3 top-3 h-3 w-3 rounded-tl border-l-2 border-t-2 border-orange-500/45 transition-colors group-hover:border-[#F97316]"
              />
              <span
                aria-hidden="true"
                className="pointer-events-none absolute right-3 top-3 h-3 w-3 rounded-tr border-r-2 border-t-2 border-orange-500/45 transition-colors group-hover:border-[#F97316]"
              />
              <span
                aria-hidden="true"
                className="pointer-events-none absolute bottom-3 left-3 h-3 w-3 rounded-bl border-b-2 border-l-2 border-orange-500/45 transition-colors group-hover:border-[#F97316]"
              />
              <span
                aria-hidden="true"
                className="pointer-events-none absolute bottom-3 right-3 h-3 w-3 rounded-br border-b-2 border-r-2 border-orange-500/45 transition-colors group-hover:border-[#F97316]"
              />

              <div className="flex w-full flex-col items-center gap-4 sm:flex-row sm:text-left">
                <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-orange-500/15 text-[#FB923C] ring-1 ring-orange-500/30 transition-transform duration-200 group-hover:scale-105">
                  {isPreparing ? (
                    <Loader2 className="h-6 w-6 animate-spin" />
                  ) : (
                    <UploadCloud className="h-6 w-6" />
                  )}
                </div>

                <div className="flex-1">
                  <p className="text-base font-semibold text-white">
                    {isPreparing
                      ? "Preparing your image..."
                      : isDragging
                        ? "Release to load your image"
                        : "Drop an image, paste (Ctrl+V), or browse"}
                  </p>
                  <p className="mt-0.5 text-xs text-zinc-400">
                    JPG, PNG, or WebP • Oversized photos resize safely
                  </p>
                </div>

                <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-gradient-to-r from-[#F97316] to-[#EA580C] px-5 py-2.5 text-sm font-semibold text-[#160A03] shadow-lg shadow-orange-500/25 transition-all duration-200 group-hover:brightness-110 group-hover:shadow-xl group-hover:shadow-orange-500/35">
                  Upload Image
                  <ArrowRight className="h-4 w-4" />
                </span>
              </div>
            </div>

            {/* Capability Pills */}
            <div className="mt-4 flex flex-wrap items-center justify-center gap-2 lg:justify-start">
              {HERO_SPECS.map((spec) => (
                <span
                  key={spec}
                  className="inline-flex items-center gap-1.5 rounded-full border border-white/[0.08] bg-white/[0.03] px-3 py-1 text-xs font-medium text-zinc-300"
                >
                  <Check className="h-3.5 w-3.5 text-[#F97316]" />
                  {spec}
                </span>
              ))}
            </div>

            {/* Clickable Sample Thumbnails */}
            <div className="mt-6">
              <p className="text-xs font-medium text-zinc-400">
                Or test live right now with a sample:
              </p>
              <div className="mt-2.5 flex flex-wrap items-center justify-center gap-2.5 lg:justify-start">
                {SAMPLE_IMAGES.map((sample) => {
                  const isSampleLoading = loadingSampleId === sample.id;
                  return (
                    <button
                      key={sample.id}
                      type="button"
                      onClick={() => void handleSelectSample(sample)}
                      disabled={isProcessing || isPreparing || loadingSampleId !== null}
                      className="group inline-flex items-center gap-2 rounded-xl border border-white/[0.1] bg-[#111116] p-1.5 pr-3 text-xs font-medium text-zinc-200 transition-all hover:border-orange-500/50 hover:bg-white/[0.06] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FDBA74] disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      <img
                        src={sample.src}
                        alt={`${sample.label} sample`}
                        className="h-9 w-9 rounded-lg object-cover transition-transform duration-200 group-hover:scale-105"
                      />
                      <span>{isSampleLoading ? "Loading..." : sample.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Right Column: Hero Showcase */}
          <div className="relative mx-auto w-full max-w-xl lg:col-span-6">
            <div
              aria-hidden="true"
              className="pointer-events-none absolute -inset-4 -z-10 rounded-[32px] bg-[radial-gradient(circle_at_60%_40%,rgba(249,115,22,0.22),transparent_65%)] blur-2xl"
            />
            <div className="overflow-hidden rounded-[26px] border border-white/[0.1] bg-[#111116] p-3 shadow-[0_30px_90px_-20px_rgba(0,0,0,0.9)] ring-1 ring-white/[0.04]">
              <div className="mb-2.5 flex items-center justify-between px-2 pt-0.5">
                <div className="flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-full bg-zinc-700" />
                  <span className="h-2.5 w-2.5 rounded-full bg-zinc-700" />
                  <span className="h-2.5 w-2.5 rounded-full bg-[#F97316]/85" />
                </div>
                <span className="text-[11px] font-medium text-zinc-400">
                  Drag slider • Live ClearCut AI showcase
                </span>
              </div>

              <BeforeAfterSlider
                beforeUrl="/samples/hero-portrait.jpg"
                afterUrl="/samples/hero-portrait-cutout.png"
                backdrop="checkerboard"
                aspectClass="aspect-[4/5] max-h-[520px]"
                imageClass="h-full w-full object-cover object-top"
                showScrubber={false}
                afterLabel="Transparent PNG"
                beforeAlt="Original portrait photo with room background"
                afterAlt="Portrait cutout with background removed by ClearCut AI"
              />
            </div>
          </div>
        </div>
      )}

      {/* Active Studio Editor Mode */}
      {selected && (
        <div className="animate-studio-fade-up overflow-hidden rounded-[28px] border border-white/[0.1] bg-[#111116] shadow-[0_32px_96px_-24px_rgba(0,0,0,0.9)] ring-1 ring-white/[0.04]">
          {/* Studio Top Toolbar */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.08] bg-[#0D0D12] px-4 py-3 sm:px-6">
            <div className="flex items-center gap-2.5">
              <span className={`h-2.5 w-2.5 rounded-full ${statusDotClass}`} />
              <span className="text-xs font-semibold tracking-wide text-zinc-100">
                {statusText}
              </span>
              {isProcessing && (
                <span className="rounded-full border border-orange-500/30 bg-orange-500/10 px-2 py-0.5 font-mono text-[11px] text-[#FB923C]">
                  {(elapsedMs / 1000).toFixed(1)}s
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded-full border border-white/[0.08] bg-white/[0.03] px-2.5 py-1 text-[11px] font-medium text-zinc-300">
                {getOrientationLabel(selected.prepared.orientation)}
              </span>
              <span className="hidden rounded-full border border-white/[0.08] bg-white/[0.03] px-2.5 py-1 font-mono text-[11px] text-zinc-300 sm:inline-flex">
                {resultState
                  ? `${resultState.width} × ${resultState.height} px`
                  : `${selected.prepared.processedWidth} × ${selected.prepared.processedHeight} px`}
              </span>
              <button
                type="button"
                onClick={handleReset}
                className="inline-flex items-center gap-1.5 rounded-full border border-white/[0.12] bg-white/[0.05] px-3 py-1 text-xs font-medium text-zinc-200 transition-colors hover:bg-white/[0.1] hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FDBA74]"
              >
                <X className="h-3.5 w-3.5" />
                New Image
              </button>
            </div>
          </div>

          <div className="p-4 sm:p-6">
            {errorMessage && (
              <div
                role="alert"
                className="animate-studio-fade-up mb-5 flex items-start gap-3 rounded-2xl border border-red-500/35 bg-red-500/10 px-4 py-3 text-left text-sm text-red-200"
              >
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-400" />
                <div className="flex-1">{errorMessage}</div>
              </div>
            )}

            {selected.prepared.wasResized && selected.prepared.resizeNote && (
              <div className="mb-5 flex items-start gap-2.5 rounded-2xl border border-orange-500/25 bg-orange-500/10 px-4 py-2.5 text-xs text-orange-200">
                <Sparkles className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#F97316]" />
                <span>{selected.prepared.resizeNote}</span>
              </div>
            )}

            <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
              {/* Left Canvas Stage (8 columns on desktop) */}
              <div className="space-y-4 lg:col-span-8">
                {/* Canvas View & Zoom Controls Bar */}
                <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-2xl border border-white/[0.08] bg-[#0D0D12] p-2">
                  {resultState ? (
                    <div
                      role="tablist"
                      aria-label="Comparison view mode"
                      className="inline-flex flex-wrap rounded-xl border border-white/[0.08] bg-[#14141A] p-1"
                    >
                      <button
                        type="button"
                        role="tab"
                        aria-selected={viewMode === "slider"}
                        onClick={() => setViewMode("slider")}
                        className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FDBA74] ${
                          viewMode === "slider"
                            ? "bg-[#F97316] text-[#160A03] shadow-sm shadow-orange-500/25"
                            : "text-zinc-400 hover:text-white"
                        }`}
                      >
                        <SlidersHorizontal className="h-3.5 w-3.5" />
                        Slider
                      </button>
                      <button
                        type="button"
                        role="tab"
                        aria-selected={viewMode === "side-by-side"}
                        onClick={() => setViewMode("side-by-side")}
                        className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FDBA74] ${
                          viewMode === "side-by-side"
                            ? "bg-[#F97316] text-[#160A03] shadow-sm shadow-orange-500/25"
                            : "text-zinc-400 hover:text-white"
                        }`}
                      >
                        <Columns2 className="h-3.5 w-3.5" />
                        Side by Side
                      </button>
                      <button
                        type="button"
                        role="tab"
                        aria-selected={viewMode === "cutout"}
                        onClick={() => setViewMode("cutout")}
                        className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FDBA74] ${
                          viewMode === "cutout"
                            ? "bg-[#F97316] text-[#160A03] shadow-sm shadow-orange-500/25"
                            : "text-zinc-400 hover:text-white"
                        }`}
                      >
                        <ImageIcon className="h-3.5 w-3.5" />
                        Cutout
                      </button>
                    </div>
                  ) : (
                    <span className="px-2 text-xs font-medium text-zinc-400">
                      Source Preview
                    </span>
                  )}

                  {/* Zoom & Fit Controls */}
                  <div className="flex items-center gap-1 rounded-xl border border-white/[0.08] bg-[#14141A] p-1">
                    <button
                      type="button"
                      onClick={() => adjustZoom(-0.25)}
                      disabled={zoom <= 0.5}
                      aria-label="Zoom out"
                      className="rounded-lg p-1.5 text-zinc-300 transition-colors hover:bg-white/[0.08] hover:text-white disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      <ZoomOut className="h-3.5 w-3.5" />
                    </button>
                    <span className="min-w-[48px] text-center font-mono text-[11px] font-semibold text-zinc-200">
                      {Math.round(zoom * 100)}%
                    </span>
                    <button
                      type="button"
                      onClick={() => adjustZoom(0.25)}
                      disabled={zoom >= 3}
                      aria-label="Zoom in"
                      className="rounded-lg p-1.5 text-zinc-300 transition-colors hover:bg-white/[0.08] hover:text-white disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      <ZoomIn className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={resetViewport}
                      aria-label="Fit image to canvas"
                      className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-semibold transition-colors ${
                        zoom === 1 && pan.x === 0 && pan.y === 0
                          ? "bg-white/[0.08] text-white"
                          : "text-zinc-300 hover:bg-white/[0.08] hover:text-white"
                      }`}
                    >
                      <Maximize2 className="h-3 w-3" />
                      Fit
                    </button>
                  </div>
                </div>

                {/* Pre-removal Preview Stage */}
                {!resultState && (
                  <div className="relative overflow-hidden rounded-2xl border border-white/[0.1] bg-[#0B0B0F]">
                    <div
                      onPointerDown={handleStagePointerDown}
                      onPointerMove={handleStagePointerMove}
                      onPointerUp={handleStagePointerUp}
                      onPointerCancel={handleStagePointerUp}
                      className={`checkerboard-dark flex h-[380px] w-full select-none items-center justify-center overflow-hidden p-1.5 sm:h-[480px] sm:p-2 lg:h-[560px] ${
                        zoom > 1 ? "cursor-grab touch-none active:cursor-grabbing" : ""
                      }`}
                    >
                      <img
                        src={selected.previewUrl}
                        alt="Selected image ready for background removal"
                        draggable={false}
                        style={stageTransformStyle}
                        className="h-full w-full object-contain will-change-transform"
                      />
                    </div>

                    {isProcessing && (
                      <div className="absolute inset-0 flex flex-col items-center justify-center overflow-hidden bg-[#09090B]/88 px-6 text-center backdrop-blur-md">
                        <div
                          aria-hidden="true"
                          className="animate-studio-scan pointer-events-none absolute inset-x-0 top-0 h-28 bg-gradient-to-b from-transparent via-orange-500/20 to-transparent"
                        />

                        <div className="relative mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-orange-500/15 text-[#FB923C] shadow-lg shadow-orange-500/15 ring-1 ring-orange-500/35">
                          <Loader2 className="h-6 w-6 animate-spin" />
                        </div>

                        <p className="relative text-base font-semibold text-white">
                          {PROCESSING_STAGES[processingStageIndex]}
                        </p>
                        <p className="relative mt-1 max-w-sm text-xs text-zinc-400 sm:text-sm">
                          Preserving subject edge fidelity while extracting a clean transparent cutout.
                        </p>

                        {/* Step Progress Pills */}
                        <div className="relative mt-5 flex flex-wrap items-center justify-center gap-2">
                          {PROCESSING_STAGES.map((stage, idx) => {
                            const done = idx < processingStageIndex;
                            const active = idx === processingStageIndex;
                            return (
                              <span
                                key={stage}
                                className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium ${
                                  done
                                    ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                                    : active
                                      ? "border-orange-500/40 bg-orange-500/15 text-[#FB923C]"
                                      : "border-white/[0.08] bg-white/[0.03] text-zinc-500"
                                }`}
                              >
                                {done ? (
                                  <Check className="h-3 w-3" />
                                ) : (
                                  <span className="h-1.5 w-1.5 rounded-full bg-current" />
                                )}
                                {idx + 1}. {stage.split(" ")[0]}
                              </span>
                            );
                          })}
                        </div>

                        <div className="relative mt-5 h-1.5 w-60 overflow-hidden rounded-full bg-white/10">
                          <div className="animate-studio-shimmer h-full w-1/2 rounded-full bg-gradient-to-r from-[#FDBA74] via-[#F97316] to-[#EA580C]" />
                        </div>

                        <button
                          type="button"
                          onClick={handleCancelProcessing}
                          className="relative mt-5 rounded-full border border-white/[0.14] bg-white/[0.05] px-4 py-1.5 text-xs font-medium text-zinc-200 transition-colors hover:bg-white/[0.1]"
                        >
                          Cancel Request
                        </button>
                      </div>
                    )}
                  </div>
                )}

                {/* Result Stage (Slider / Side-by-Side / Cutout Only) */}
                {resultState && viewMode === "slider" && (
                  <>
                    <BeforeAfterSlider
                      beforeUrl={selected.previewUrl}
                      afterUrl={resultState.url}
                      backdrop={backdrop}
                      customBackdropColor={customBackdropColor}
                      aspectClass="h-[380px] sm:h-[480px] lg:h-[560px]"
                      imageClass="h-full w-full object-contain p-1.5 sm:p-2"
                      afterLabel="Cutout Preview"
                      zoom={zoom}
                      pan={pan}
                      onPanChange={setPan}
                    />
                    {zoom > 1 && (
                      <p className="text-center text-[11px] text-zinc-400">
                        Zoomed at {Math.round(zoom * 100)}%: drag canvas to pan, drag the orange handle or scrubber to compare.
                      </p>
                    )}
                  </>
                )}

                {resultState && viewMode === "side-by-side" && (
                  <div className="grid gap-4 sm:grid-cols-2">
                    <div className="overflow-hidden rounded-2xl border border-white/[0.1] bg-[#0B0B0F]">
                      <div className="flex items-center justify-between border-b border-white/[0.08] bg-[#14141A] px-4 py-2.5">
                        <span className="text-xs font-semibold text-zinc-200">
                          Original
                        </span>
                        <span className="font-mono text-[11px] text-zinc-400">
                          {selected.prepared.processedWidth} × {selected.prepared.processedHeight}
                        </span>
                      </div>
                      <div
                        onPointerDown={handleStagePointerDown}
                        onPointerMove={handleStagePointerMove}
                        onPointerUp={handleStagePointerUp}
                        onPointerCancel={handleStagePointerUp}
                        className={`flex h-[300px] select-none items-center justify-center overflow-hidden p-1.5 sm:h-[400px] sm:p-2 ${
                          zoom > 1 ? "cursor-grab touch-none active:cursor-grabbing" : ""
                        }`}
                      >
                        <img
                          src={selected.previewUrl}
                          alt="Original uploaded image"
                          draggable={false}
                          style={stageTransformStyle}
                          className="h-full w-full object-contain will-change-transform"
                        />
                      </div>
                    </div>

                    <div className="overflow-hidden rounded-2xl border border-white/[0.1] bg-[#0B0B0F]">
                      <div className="flex items-center justify-between border-b border-white/[0.08] bg-[#14141A] px-4 py-2.5">
                        <span className="text-xs font-semibold text-[#FB923C]">
                          Cutout Result
                        </span>
                        <span className="rounded bg-orange-500/15 px-2 py-0.5 font-mono text-[10px] font-semibold text-[#FB923C]">
                          {resultState.width} × {resultState.height}
                        </span>
                      </div>
                      <div
                        onPointerDown={handleStagePointerDown}
                        onPointerMove={handleStagePointerMove}
                        onPointerUp={handleStagePointerUp}
                        onPointerCancel={handleStagePointerUp}
                        style={getBackdropStyle(backdrop, customBackdropColor)}
                        className={`flex h-[300px] select-none items-center justify-center overflow-hidden p-1.5 sm:h-[400px] sm:p-2 ${getBackdropClass(backdrop)} ${
                          zoom > 1 ? "cursor-grab touch-none active:cursor-grabbing" : ""
                        }`}
                      >
                        <img
                          src={resultState.url}
                          alt="Processed image with background removed"
                          draggable={false}
                          style={stageTransformStyle}
                          className="h-full w-full object-contain will-change-transform"
                        />
                      </div>
                    </div>
                  </div>
                )}

                {resultState && viewMode === "cutout" && (
                  <div
                    onPointerDown={handleStagePointerDown}
                    onPointerMove={handleStagePointerMove}
                    onPointerUp={handleStagePointerUp}
                    onPointerCancel={handleStagePointerUp}
                    style={getBackdropStyle(backdrop, customBackdropColor)}
                    className={`relative overflow-hidden rounded-2xl border border-white/[0.1] select-none ${getBackdropClass(backdrop)} ${
                      zoom > 1 ? "cursor-grab touch-none active:cursor-grabbing" : ""
                    }`}
                  >
                    <div className="flex h-[380px] w-full items-center justify-center overflow-hidden p-1.5 sm:h-[480px] sm:p-2 lg:h-[560px]">
                      <img
                        src={resultState.url}
                        alt="Isolated cutout preview"
                        draggable={false}
                        style={stageTransformStyle}
                        className="h-full w-full object-contain will-change-transform"
                      />
                    </div>
                    <span className="pointer-events-none absolute right-3 top-3 rounded-full border border-orange-400/40 bg-[#F97316] px-3 py-1 text-[11px] font-semibold text-[#160A03] shadow-sm">
                      Cutout Preview
                    </span>
                  </div>
                )}
              </div>

              {/* Right Studio Inspector Sidebar (4 columns on desktop) */}
              <aside className="flex flex-col gap-4 lg:col-span-4">
                {/* File Summary Card */}
                <div className="rounded-2xl border border-white/[0.08] bg-[#0D0D12] p-4">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                        Source File
                      </p>
                      <p className="mt-1 truncate text-sm font-semibold text-white">
                        {selected.prepared.originalName}
                      </p>
                    </div>
                    <span className="shrink-0 rounded-md border border-white/[0.08] bg-white/[0.04] px-2 py-0.5 text-[10px] font-semibold text-zinc-300">
                      {getOrientationLabel(selected.prepared.orientation)}
                    </span>
                  </div>

                  <div className="mt-3 grid grid-cols-2 gap-2 border-t border-white/[0.07] pt-3 text-xs">
                    <div>
                      <p className="text-[11px] text-zinc-400">Dimensions</p>
                      <p className="font-mono font-medium text-zinc-200">
                        {selected.prepared.processedWidth} × {selected.prepared.processedHeight}
                      </p>
                    </div>
                    <div>
                      <p className="text-[11px] text-zinc-400">Upload Size</p>
                      <p className="font-mono font-medium text-zinc-200">
                        {formatBytes(selected.prepared.uploadSize)}
                      </p>
                    </div>
                  </div>
                </div>

                {/* Backdrop Preview Selector */}
                {resultState && (
                  <div className="rounded-2xl border border-white/[0.08] bg-[#0D0D12] p-4">
                    <div className="flex items-center justify-between">
                      <p className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                        Preview Backdrop
                      </p>
                      <span className="text-[11px] font-medium text-zinc-300">
                        {backdrop === "custom"
                          ? customBackdropColor.toUpperCase()
                          : BACKDROP_OPTIONS.find((b) => b.id === backdrop)?.label}
                      </span>
                    </div>

                    <div className="mt-3 flex flex-wrap items-center gap-2.5">
                      {BACKDROP_OPTIONS.map((option) => (
                        <button
                          key={option.id}
                          type="button"
                          onClick={() => setBackdrop(option.id)}
                          title={option.label}
                          aria-label={`Preview on ${option.label} backdrop`}
                          className={`h-8 w-8 rounded-full border transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FDBA74] ${option.swatchClass} ${
                            backdrop === option.id
                              ? "scale-110 border-[#F97316] ring-2 ring-orange-500/40"
                              : "border-white/25 hover:scale-105"
                          }`}
                        />
                      ))}

                      <label
                        title="Custom preview backdrop color"
                        className={`relative flex h-8 w-8 cursor-pointer items-center justify-center rounded-full border transition-all ${
                          backdrop === "custom"
                            ? "scale-110 border-[#F97316] ring-2 ring-orange-500/40"
                            : "border-white/25 hover:scale-105"
                        }`}
                        style={{ backgroundColor: customBackdropColor }}
                      >
                        <Palette className="h-3.5 w-3.5 text-white drop-shadow" />
                        <input
                          type="color"
                          value={customBackdropColor}
                          onChange={(e) => {
                            setCustomBackdropColor(e.target.value);
                            setBackdrop("custom");
                          }}
                          aria-label="Choose custom preview backdrop color"
                          className="sr-only"
                        />
                      </label>
                    </div>
                  </div>
                )}

                {/* Action / Export Panel */}
                {!resultState ? (
                  <div className="mt-auto space-y-3 rounded-2xl border border-white/[0.08] bg-[#0D0D12] p-4">
                    <p className="text-xs leading-relaxed text-zinc-400">
                      Ready to isolate your subject with ClearCut AI. Temporary upload files are automatically deleted right after processing.
                    </p>
                    <button
                      type="button"
                      onClick={() => void handleRemoveBackground()}
                      disabled={isProcessing || isPreparing}
                      className="inline-flex w-full items-center justify-center gap-2 rounded-full bg-gradient-to-r from-[#F97316] to-[#EA580C] px-6 py-3 text-sm font-semibold text-[#160A03] shadow-lg shadow-orange-500/25 transition-all duration-200 hover:brightness-110 hover:shadow-xl hover:shadow-orange-500/35 active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FDBA74] disabled:cursor-not-allowed disabled:opacity-60"
                    >
                      {isProcessing ? (
                        <>
                          <Loader2 className="h-4 w-4 animate-spin" />
                          Processing...
                        </>
                      ) : (
                        <>
                          <Sparkles className="h-4 w-4" />
                          Remove Background
                        </>
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      disabled={isProcessing || isPreparing}
                      className="inline-flex w-full items-center justify-center gap-2 rounded-full border border-white/[0.12] bg-white/[0.04] px-4 py-2.5 text-xs font-medium text-zinc-200 transition-colors hover:bg-white/[0.09] hover:text-white disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      <RefreshCw className="h-3.5 w-3.5" />
                      Replace Image
                    </button>
                  </div>
                ) : (
                  <div className="space-y-4 rounded-2xl border border-orange-500/25 bg-[#0D0D12] p-4">
                    <div>
                      <p className="text-[11px] font-semibold uppercase tracking-wider text-[#F97316]">
                        Export Format
                      </p>
                      <div className="mt-2.5 grid grid-cols-3 gap-2">
                        {FORMAT_OPTIONS.map((fmt) => {
                          const selectedFmt = downloadFormat === fmt.id;
                          return (
                            <button
                              key={fmt.id}
                              type="button"
                              onClick={() => setDownloadFormat(fmt.id)}
                              className={`flex flex-col items-start rounded-xl border px-3 py-2 text-left transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FDBA74] ${
                                selectedFmt
                                  ? "border-[#F97316] bg-orange-500/15 text-white shadow-sm shadow-orange-500/15"
                                  : "border-white/[0.09] bg-white/[0.03] text-zinc-300 hover:border-white/25 hover:bg-white/[0.06]"
                              }`}
                            >
                              <span className="font-mono text-xs font-bold">
                                {fmt.label}
                              </span>
                              <span
                                className={`mt-0.5 text-[10px] font-medium ${
                                  selectedFmt ? "text-[#FB923C]" : "text-zinc-400"
                                }`}
                              >
                                {fmt.badge}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                      <p className="mt-2 text-xs text-zinc-400">
                        {FORMAT_OPTIONS.find((f) => f.id === downloadFormat)?.description}
                      </p>
                    </div>

                    {/* Quality Slider (WebP & JPEG) */}
                    {(downloadFormat === "webp" || downloadFormat === "jpeg") && (
                      <div className="space-y-2 border-t border-white/[0.07] pt-3">
                        <div className="flex items-center justify-between text-xs">
                          <label
                            htmlFor="export-quality-range"
                            className="font-medium text-zinc-300"
                          >
                            {downloadFormat === "webp" ? "WebP Quality" : "JPEG Quality"}
                          </label>
                          <span className="font-mono font-semibold text-[#FB923C]">
                            {exportQuality}%
                          </span>
                        </div>
                        <input
                          id="export-quality-range"
                          type="range"
                          min={60}
                          max={100}
                          step={1}
                          value={exportQuality}
                          onChange={(e) => setExportQuality(Number(e.target.value))}
                          className="studio-range w-full cursor-pointer"
                        />
                      </div>
                    )}

                    {/* JPEG Background Color Selector (White default) */}
                    {downloadFormat === "jpeg" && (
                      <div className="space-y-2.5 border-t border-white/[0.07] pt-3">
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-medium text-zinc-300">
                            JPEG Background Fill
                          </span>
                          <span className="font-mono text-[11px] text-zinc-400">
                            {jpegBackground.toUpperCase()}
                          </span>
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          {JPEG_BG_PRESETS.map((preset) => {
                            const active =
                              jpegBackground.toUpperCase() === preset.value.toUpperCase();
                            return (
                              <button
                                key={preset.value}
                                type="button"
                                onClick={() => setJpegBackground(preset.value)}
                                title={preset.label}
                                aria-label={`Set JPEG background to ${preset.label}`}
                                style={{ backgroundColor: preset.value }}
                                className={`h-7 w-7 rounded-full border transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FDBA74] ${
                                  active
                                    ? "scale-110 border-[#F97316] ring-2 ring-orange-500/40"
                                    : "border-white/25 hover:scale-105"
                                }`}
                              />
                            );
                          })}

                          <label
                            title="Custom JPEG background color"
                            className="relative flex h-7 w-7 cursor-pointer items-center justify-center rounded-full border border-white/25 transition-transform hover:scale-105"
                            style={{ backgroundColor: jpegBackground }}
                          >
                            <Palette className="h-3.5 w-3.5 text-zinc-700" />
                            <input
                              type="color"
                              value={jpegBackground}
                              onChange={(e) => setJpegBackground(e.target.value)}
                              aria-label="Choose custom JPEG background color"
                              className="sr-only"
                            />
                          </label>
                        </div>
                      </div>
                    )}

                    {/* Estimated Output Size & MIME Summary */}
                    <div className="flex items-center justify-between rounded-xl border border-white/[0.08] bg-[#14141A] px-3 py-2.5 text-xs">
                      <span className="text-zinc-400">Estimated size</span>
                      <span className="font-mono font-semibold text-zinc-100">
                        {isEstimatingExport
                          ? "Calculating..."
                          : activeEstimate
                            ? `${formatBytes(activeEstimate.blob.size)} · .${activeEstimate.extension}`
                            : `.${downloadFormat === "jpeg" ? "jpg" : downloadFormat}`}
                      </span>
                    </div>

                    <button
                      type="button"
                      onClick={() => void handleDownload()}
                      disabled={isDownloading}
                      className="inline-flex w-full items-center justify-center gap-2 rounded-full bg-gradient-to-r from-[#F97316] to-[#EA580C] px-6 py-3 text-sm font-semibold text-[#160A03] shadow-lg shadow-orange-500/25 transition-all duration-200 hover:brightness-110 hover:shadow-xl hover:shadow-orange-500/35 active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FDBA74] disabled:cursor-not-allowed disabled:opacity-60"
                    >
                      {isDownloading ? (
                        <>
                          <Loader2 className="h-4 w-4 animate-spin" />
                          Exporting...
                        </>
                      ) : (
                        <>
                          <Download className="h-4 w-4" />
                          Download {downloadFormat.toUpperCase()}
                        </>
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={handleReset}
                      className="inline-flex w-full items-center justify-center gap-2 rounded-full border border-white/[0.12] bg-white/[0.04] px-4 py-2.5 text-xs font-medium text-zinc-200 transition-colors hover:bg-white/[0.09] hover:text-white"
                    >
                      <RefreshCw className="h-3.5 w-3.5" />
                      Remove Another Background
                    </button>
                  </div>
                )}
              </aside>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
