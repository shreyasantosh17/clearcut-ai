"use client";
/* eslint-disable @next/next/no-img-element */

import { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  ArrowRight,
  Check,
  Columns2,
  Download,
  Loader2,
  RefreshCw,
  SlidersHorizontal,
  Sparkles,
  UploadCloud,
} from "lucide-react";

import { removeBackground } from "@/lib/api";
import {
  ACCEPTED_MIME_TYPES,
  MAX_IMAGE_DIMENSION,
  MAX_UPLOAD_SIZE_BYTES,
  MAX_UPLOAD_SIZE_MB,
} from "@/lib/config";
import { BeforeAfterSlider, type PreviewBackdrop } from "./BeforeAfterSlider";

type ViewMode = "slider" | "side-by-side";

interface SelectedImageMeta {
  file: File;
  previewUrl: string;
  width: number | null;
  height: number | null;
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
  "JPEG, PNG, WEBP",
  `Up to ${MAX_UPLOAD_SIZE_MB} MB`,
  "Transparent PNG output",
];

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function buildDownloadFilename(originalName: string): string {
  const base = originalName.replace(/\.[^/.]+$/, "").replace(/[^a-zA-Z0-9_-]+/g, "-");
  const cleanBase = base.replace(/^-+|-+$/g, "") || "image";
  return `clearcut-${cleanBase}.png`;
}

const BACKDROP_OPTIONS: { id: PreviewBackdrop; label: string; swatchClass: string }[] = [
  { id: "checkerboard", label: "Transparent", swatchClass: "checkerboard-dark" },
  { id: "white", label: "White", swatchClass: "bg-white" },
  { id: "dark", label: "Obsidian", swatchClass: "bg-[#09090B]" },
  { id: "orange", label: "Warm Tint", swatchClass: "bg-orange-100" },
];

const BACKDROP_PANEL_CLASS: Record<PreviewBackdrop, string> = {
  checkerboard: "checkerboard-dark",
  white: "bg-white",
  dark: "bg-[#09090B]",
  orange: "bg-orange-50",
};

export function BackgroundRemoverTool() {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const previewUrlRef = useRef<string | null>(null);
  const resultUrlRef = useRef<string | null>(null);
  const inFlightRef = useRef(false);

  const [selected, setSelected] = useState<SelectedImageMeta | null>(null);
  const [resultUrl, setResultUrl] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [loadingSampleId, setLoadingSampleId] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<ViewMode>("slider");
  const [backdrop, setBackdrop] = useState<PreviewBackdrop>("checkerboard");

  const revokeUrls = useCallback((preview?: string | null, processed?: string | null) => {
    if (preview) URL.revokeObjectURL(preview);
    if (processed) URL.revokeObjectURL(processed);
  }, []);

  // Only revoke active object URLs when the component unmounts
  useEffect(() => {
    return () => {
      revokeUrls(previewUrlRef.current, resultUrlRef.current);
      previewUrlRef.current = null;
      resultUrlRef.current = null;
    };
  }, [revokeUrls]);

  const selectValidatedFile = useCallback(
    (file: File | undefined | null): SelectedImageMeta | null => {
      if (!file || inFlightRef.current) return null;

      setErrorMessage(null);

      if (file.size === 0) {
        setErrorMessage("The selected file is empty. Please choose a valid image.");
        return null;
      }

      if (file.size > MAX_UPLOAD_SIZE_BYTES) {
        setErrorMessage(
          `File is too large (${formatBytes(file.size)}). Maximum allowed size is ${MAX_UPLOAD_SIZE_MB} MB.`
        );
        return null;
      }

      const lowerName = file.name.toLowerCase();
      const hasValidExt =
        lowerName.endsWith(".jpg") ||
        lowerName.endsWith(".jpeg") ||
        lowerName.endsWith(".png") ||
        lowerName.endsWith(".webp");
      const hasValidMime = (ACCEPTED_MIME_TYPES as readonly string[]).includes(file.type);

      if (!hasValidMime && !hasValidExt) {
        setErrorMessage("Unsupported file type. Please upload a JPEG, PNG, or WEBP image.");
        return null;
      }

      const nextPreviewUrl = URL.createObjectURL(file);

      // Clear previous object URLs cleanly and update refs synchronously
      revokeUrls(previewUrlRef.current, resultUrlRef.current);
      previewUrlRef.current = nextPreviewUrl;
      resultUrlRef.current = null;

      const nextMeta: SelectedImageMeta = {
        file,
        previewUrl: nextPreviewUrl,
        width: null,
        height: null,
      };
      setResultUrl(null);
      setSelected(nextMeta);

      // Read natural image dimensions client-side for preview metadata & quick guard
      const probe = new Image();
      probe.onload = () => {
        if (
          probe.naturalWidth > MAX_IMAGE_DIMENSION ||
          probe.naturalHeight > MAX_IMAGE_DIMENSION
        ) {
          setErrorMessage(
            `Image dimensions (${probe.naturalWidth} × ${probe.naturalHeight}) exceed the ${MAX_IMAGE_DIMENSION} × ${MAX_IMAGE_DIMENSION} px limit.`
          );
        }
        setSelected((prev) =>
          prev && prev.previewUrl === nextPreviewUrl
            ? { ...prev, width: probe.naturalWidth, height: probe.naturalHeight }
            : prev
        );
      };
      probe.onerror = () => {
        setErrorMessage("This file could not be decoded as a valid image.");
      };
      probe.src = nextPreviewUrl;

      return nextMeta;
    },
    [revokeUrls]
  );

  const handleSelectFile = useCallback(
    (file: File | undefined | null) => {
      selectValidatedFile(file);
    },
    [selectValidatedFile]
  );

  const runRemovalForFile = useCallback(
    async (fileToProcess: File, expectedPreviewUrl: string) => {
      if (inFlightRef.current) return;

      inFlightRef.current = true;
      setIsProcessing(true);
      setErrorMessage(null);

      try {
        const processedBlob = await removeBackground(fileToProcess);
        const nextResultUrl = URL.createObjectURL(processedBlob);

        // Guard against stale completion if the user reset or switched images
        if (previewUrlRef.current !== expectedPreviewUrl) {
          URL.revokeObjectURL(nextResultUrl);
          return;
        }

        if (resultUrlRef.current) {
          URL.revokeObjectURL(resultUrlRef.current);
        }
        resultUrlRef.current = nextResultUrl;
        setResultUrl(nextResultUrl);
      } catch (err) {
        if (previewUrlRef.current === expectedPreviewUrl) {
          const message =
            err instanceof Error
              ? err.message
              : "Something went wrong while removing the background.";
          setErrorMessage(message);
        }
      } finally {
        inFlightRef.current = false;
        setIsProcessing(false);
      }
    },
    []
  );

  const handleSelectSample = useCallback(
    async (sample: (typeof SAMPLE_IMAGES)[number]) => {
      if (inFlightRef.current || loadingSampleId !== null) return;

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
        const meta = selectValidatedFile(sampleFile);
        if (meta) {
          setLoadingSampleId(null);
          await runRemovalForFile(meta.file, meta.previewUrl);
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
    [loadingSampleId, runRemovalForFile, selectValidatedFile]
  );

  const handleReset = useCallback(() => {
    if (inFlightRef.current) return;
    revokeUrls(previewUrlRef.current, resultUrlRef.current);
    previewUrlRef.current = null;
    resultUrlRef.current = null;
    setSelected(null);
    setResultUrl(null);
    setErrorMessage(null);
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
  }, [revokeUrls]);

  const handleRemoveBackground = useCallback(async () => {
    if (!selected || inFlightRef.current) return;

    if (
      selected.width !== null &&
      selected.height !== null &&
      (selected.width > MAX_IMAGE_DIMENSION || selected.height > MAX_IMAGE_DIMENSION)
    ) {
      setErrorMessage(
        `Image dimensions (${selected.width} × ${selected.height}) exceed the ${MAX_IMAGE_DIMENSION} × ${MAX_IMAGE_DIMENSION} px limit.`
      );
      return;
    }

    await runRemovalForFile(selected.file, selected.previewUrl);
  }, [runRemovalForFile, selected]);

  const handleDownload = useCallback(() => {
    if (!resultUrl || !selected) return;
    const anchor = document.createElement("a");
    anchor.href = resultUrl;
    anchor.download = buildDownloadFilename(selected.file.name);
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
  }, [resultUrl, selected]);

  const statusText = isProcessing
    ? "Removing background..."
    : resultUrl
      ? "Cutout ready"
      : selected
        ? "Image loaded"
        : "Ready for your image";

  const statusDotClass = isProcessing
    ? "bg-[#F97316] animate-pulse"
    : resultUrl
      ? "bg-emerald-400"
      : selected
        ? "bg-[#F97316]"
        : "bg-zinc-500";

  return (
    <div id="workspace" className="mx-auto w-full max-w-6xl">
      <input
        ref={fileInputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp"
        className="sr-only"
        aria-label="Upload an image file"
        onChange={(e) => handleSelectFile(e.target.files?.[0])}
        disabled={isProcessing}
      />

      {/* Idle Hero Mode: Immediate Upload on Left + Real Portrait Showcase on Right */}
      {!selected && (
        <div className="grid grid-cols-1 items-center gap-10 lg:grid-cols-12 lg:gap-12">
          {/* Left Column: Headline + Direct Upload Dropzone + Clickable Samples */}
          <div className="text-center lg:col-span-6 lg:text-left">
            <div className="inline-flex items-center gap-2 rounded-full border border-orange-500/25 bg-orange-500/10 px-3.5 py-1.5 text-xs font-semibold text-orange-300">
              <Sparkles className="h-3.5 w-3.5 text-[#F97316]" />
              <span>AI Background Remover</span>
            </div>

            <h1 className="mt-5 text-4xl font-bold tracking-[-0.035em] text-white sm:text-5xl lg:text-[56px] lg:leading-[1.06]">
              Remove backgrounds.
              <span className="mt-1 block text-[#F97316] bg-gradient-to-r from-[#FDBA74] via-[#F97316] to-[#EA580C] bg-clip-text supports-[background-clip:text]:text-transparent">
                Keep the focus.
              </span>
            </h1>

            <p className="mx-auto mt-4 max-w-xl text-base leading-relaxed text-zinc-400 sm:text-lg lg:mx-0">
              Turn any image into a clean, transparent cutout with AI—ready for products, portraits, and creative projects.
            </p>

            {errorMessage && (
              <div
                role="alert"
                className="animate-studio-fade-up mt-5 flex items-start gap-3 rounded-2xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-left text-sm text-red-200"
              >
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-400" />
                <div className="flex-1">{errorMessage}</div>
              </div>
            )}

            {/* Direct Hero Dropzone */}
            <div
              role="button"
              tabIndex={0}
              onClick={() => fileInputRef.current?.click()}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  fileInputRef.current?.click();
                }
              }}
              onDragOver={(e) => {
                e.preventDefault();
                if (!isProcessing) setIsDragging(true);
              }}
              onDragLeave={(e) => {
                e.preventDefault();
                setIsDragging(false);
              }}
              onDrop={(e) => {
                e.preventDefault();
                setIsDragging(false);
                handleSelectFile(e.dataTransfer.files?.[0]);
              }}
              className={`group relative mt-7 flex cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed px-5 py-7 text-center transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FDBA74] ${
                isDragging
                  ? "scale-[0.995] border-[#F97316] bg-gradient-to-b from-orange-500/15 to-orange-500/5 shadow-[inset_0_0_32px_rgba(249,115,22,0.14)]"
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

              <div className="flex flex-col items-center gap-4 sm:flex-row sm:text-left">
                <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-orange-500/15 text-[#FB923C] ring-1 ring-orange-500/30 transition-transform duration-200 group-hover:scale-105">
                  <UploadCloud className="h-6 w-6" />
                </div>

                <div className="flex-1">
                  <p className="text-base font-semibold text-white">
                    {isDragging
                      ? "Release to load your image"
                      : "Drop an image here, or browse"}
                  </p>
                  <p className="mt-0.5 text-xs text-zinc-400">
                    JPEG, PNG, or WEBP • Up to {MAX_UPLOAD_SIZE_MB} MB
                  </p>
                </div>

                <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-gradient-to-r from-[#F97316] to-[#EA580C] px-5 py-2.5 text-sm font-semibold text-[#160A03] shadow-lg shadow-orange-500/25 transition-all duration-200 group-hover:brightness-110 group-hover:shadow-xl group-hover:shadow-orange-500/35">
                  Upload Your Image
                  <ArrowRight className="h-4 w-4" />
                </span>
              </div>
            </div>

            {/* Supporting info pills */}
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

            {/* Clickable Real Sample Thumbnails */}
            <div className="mt-6">
              <p className="text-xs font-medium text-zinc-400">
                No image handy? Try a sample:
              </p>
              <div className="mt-2.5 flex flex-wrap items-center justify-center gap-2.5 lg:justify-start">
                {SAMPLE_IMAGES.map((sample) => {
                  const isSampleLoading = loadingSampleId === sample.id;
                  return (
                    <button
                      key={sample.id}
                      type="button"
                      onClick={() => handleSelectSample(sample)}
                      disabled={isProcessing || loadingSampleId !== null}
                      className="group inline-flex items-center gap-2 rounded-xl border border-white/[0.1] bg-[#111116] p-1.5 pr-3 text-xs font-medium text-zinc-200 transition-all hover:border-orange-500/50 hover:bg-white/[0.06] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FDBA74] disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      <img
                        src={sample.src}
                        alt={`${sample.label} sample`}
                        className="h-9 w-9 rounded-lg object-cover"
                      />
                      <span>{isSampleLoading ? "Loading..." : sample.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Right Column: Real Photographic Before/After Showcase */}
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
                  Drag slider • Real ClearCut AI cutout
                </span>
              </div>

              <BeforeAfterSlider
                beforeUrl="/samples/hero-portrait.jpg"
                afterUrl="/samples/hero-portrait-cutout.png"
                backdrop="checkerboard"
                aspectClass="aspect-[4/5] max-h-[520px]"
                imageClass="h-full w-full object-cover object-top"
                showScrubber={false}
                beforeAlt="Original portrait photo with room background"
                afterAlt="Portrait cutout with background removed by ClearCut AI"
              />
            </div>
          </div>
        </div>
      )}

      {/* Active Studio Editor Mode: Preview, Processing, and Before/After Result */}
      {selected && (
        <div className="animate-studio-fade-up mx-auto w-full max-w-5xl overflow-hidden rounded-[28px] border border-white/[0.1] bg-[#111116] shadow-[0_32px_96px_-24px_rgba(0,0,0,0.9)] ring-1 ring-white/[0.04]">
          {/* Studio Top Toolbar */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.08] bg-[#0D0D12] px-5 py-3.5 sm:px-7">
            <div className="flex items-center gap-2.5">
              <span className={`h-2 w-2 rounded-full ${statusDotClass}`} />
              <span className="text-xs font-semibold tracking-wide text-zinc-100">
                {statusText}
              </span>
            </div>
            <div className="flex items-center gap-2 text-[11px] font-medium text-zinc-400">
              <span className="rounded-md border border-white/[0.08] bg-white/[0.03] px-2.5 py-0.5 text-zinc-300">
                JPEG, PNG, WEBP
              </span>
              <span className="hidden rounded-md border border-white/[0.08] bg-white/[0.03] px-2.5 py-0.5 text-zinc-300 sm:inline-block">
                Max {MAX_UPLOAD_SIZE_MB} MB
              </span>
            </div>
          </div>

          <div className="p-5 sm:p-7">
            {errorMessage && (
              <div
                role="alert"
                className="animate-studio-fade-up mb-5 flex items-start gap-3 rounded-2xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-left text-sm text-red-200"
              >
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-400" />
                <div className="flex-1">{errorMessage}</div>
              </div>
            )}

            {/* State 2: Selected Image Preview / Processing */}
            {!resultUrl && (
              <div className="space-y-6">
                <div className="relative overflow-hidden rounded-2xl border border-white/[0.1] bg-[#0B0B0F]">
                  <div className="checkerboard-dark flex aspect-[16/10] max-h-[480px] w-full items-center justify-center p-5">
                    <img
                      src={selected.previewUrl}
                      alt="Preview of selected image"
                      className="max-h-full max-w-full rounded-xl object-contain shadow-2xl"
                    />
                  </div>

                  {isProcessing && (
                    <div className="absolute inset-0 flex flex-col items-center justify-center overflow-hidden bg-[#09090B]/85 px-6 text-center backdrop-blur-md">
                      <div
                        aria-hidden="true"
                        className="animate-studio-scan pointer-events-none absolute inset-x-0 top-0 h-28 bg-gradient-to-b from-transparent via-orange-500/20 to-transparent"
                      />

                      <div className="relative mb-3.5 flex h-14 w-14 items-center justify-center rounded-2xl bg-orange-500/15 text-[#FB923C] shadow-lg shadow-orange-500/15 ring-1 ring-orange-500/35">
                        <Loader2 className="h-6 w-6 animate-spin" />
                      </div>
                      <p className="relative text-base font-semibold text-white">
                        Removing background with ClearCut AI...
                      </p>
                      <p className="relative mt-1.5 max-w-sm text-sm text-zinc-400">
                        AI is removing the background and preparing your transparent PNG.
                      </p>
                      <div className="relative mt-5 h-1.5 w-60 overflow-hidden rounded-full bg-white/10">
                        <div className="h-full w-1/2 animate-pulse rounded-full bg-gradient-to-r from-[#FDBA74] via-[#F97316] to-[#EA580C]" />
                      </div>
                    </div>
                  )}
                </div>

                <div className="flex flex-col items-start justify-between gap-4 border-t border-white/[0.08] pt-4 sm:flex-row sm:items-center">
                  <div className="text-left">
                    <p className="max-w-xs truncate text-sm font-semibold text-white sm:max-w-md">
                      {selected.file.name}
                    </p>
                    <p className="mt-0.5 font-mono text-xs text-zinc-400">
                      {formatBytes(selected.file.size)}
                      {selected.width && selected.height
                        ? ` • ${selected.width} × ${selected.height} px`
                        : ""}
                    </p>
                  </div>

                  <div className="flex w-full flex-wrap items-center gap-3 sm:w-auto">
                    <button
                      type="button"
                      onClick={handleReset}
                      disabled={isProcessing}
                      className="inline-flex flex-1 items-center justify-center gap-2 rounded-full border border-white/[0.12] bg-white/[0.04] px-4 py-2.5 text-sm font-medium text-zinc-200 transition-colors hover:bg-white/[0.09] hover:text-white disabled:cursor-not-allowed disabled:opacity-50 sm:flex-none"
                    >
                      <RefreshCw className="h-4 w-4" />
                      Change Image
                    </button>
                    <button
                      type="button"
                      onClick={handleRemoveBackground}
                      disabled={isProcessing}
                      className="inline-flex flex-1 items-center justify-center gap-2 rounded-full bg-gradient-to-r from-[#F97316] to-[#EA580C] px-6 py-2.5 text-sm font-semibold text-[#160A03] shadow-lg shadow-orange-500/25 transition-all duration-200 hover:brightness-110 hover:shadow-xl hover:shadow-orange-500/35 active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FDBA74] focus-visible:ring-offset-2 focus-visible:ring-offset-[#111116] disabled:cursor-not-allowed disabled:opacity-60 sm:flex-none"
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
                  </div>
                </div>
              </div>
            )}

            {/* State 3: Result & Before/After Comparison */}
            {resultUrl && (
              <div className="space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-white/[0.08] bg-[#0D0D12] p-2.5">
                  <div className="inline-flex rounded-full border border-white/[0.08] bg-[#14141A] p-1">
                    <button
                      type="button"
                      onClick={() => setViewMode("slider")}
                      className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-semibold transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FDBA74] ${
                        viewMode === "slider"
                          ? "bg-[#F97316] text-[#160A03] shadow-sm shadow-orange-500/25"
                          : "text-zinc-400 hover:text-white"
                      }`}
                    >
                      <SlidersHorizontal className="h-3.5 w-3.5" />
                      Comparison Slider
                    </button>
                    <button
                      type="button"
                      onClick={() => setViewMode("side-by-side")}
                      className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-semibold transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FDBA74] ${
                        viewMode === "side-by-side"
                          ? "bg-[#F97316] text-[#160A03] shadow-sm shadow-orange-500/25"
                          : "text-zinc-400 hover:text-white"
                      }`}
                    >
                      <Columns2 className="h-3.5 w-3.5" />
                      Side by Side
                    </button>
                  </div>

                  <div className="flex items-center gap-2 px-1.5">
                    <span className="text-xs font-medium text-zinc-400">Backdrop:</span>
                    {BACKDROP_OPTIONS.map((option) => (
                      <button
                        key={option.id}
                        type="button"
                        onClick={() => setBackdrop(option.id)}
                        title={option.label}
                        aria-label={`Preview on ${option.label} background`}
                        className={`h-6 w-6 rounded-full border transition-transform ${option.swatchClass} ${
                          backdrop === option.id
                            ? "scale-110 border-[#F97316] ring-2 ring-orange-500/40"
                            : "border-white/25 hover:scale-105"
                        }`}
                      />
                    ))}
                  </div>
                </div>

                {viewMode === "slider" ? (
                  <BeforeAfterSlider
                    beforeUrl={selected.previewUrl}
                    afterUrl={resultUrl}
                    backdrop={backdrop}
                  />
                ) : (
                  <div className="grid gap-4 sm:grid-cols-2">
                    <div className="overflow-hidden rounded-2xl border border-white/[0.1] bg-[#0B0B0F]">
                      <div className="flex items-center justify-between border-b border-white/[0.08] bg-[#14141A] px-4 py-2.5">
                        <span className="text-xs font-semibold text-zinc-200">
                          Original Image
                        </span>
                        {selected.width && selected.height && (
                          <span className="font-mono text-[11px] text-zinc-400">
                            {selected.width} × {selected.height}
                          </span>
                        )}
                      </div>
                      <div className="flex aspect-[4/3] items-center justify-center p-4">
                        <img
                          src={selected.previewUrl}
                          alt="Original uploaded image"
                          className="max-h-full max-w-full rounded-lg object-contain"
                        />
                      </div>
                    </div>

                    <div
                      className={`overflow-hidden rounded-2xl border border-white/[0.1] ${BACKDROP_PANEL_CLASS[backdrop]}`}
                    >
                      <div className="flex items-center justify-between border-b border-white/[0.08] bg-[#14141A] px-4 py-2.5">
                        <span className="text-xs font-semibold text-[#FB923C]">
                          Processed Transparent PNG
                        </span>
                        <span className="rounded bg-orange-500/15 px-2 py-0.5 text-[10px] font-semibold text-[#FB923C]">
                          Transparent PNG
                        </span>
                      </div>
                      <div className="flex aspect-[4/3] items-center justify-center p-4">
                        <img
                          src={resultUrl}
                          alt="Processed image with transparent background"
                          className="max-h-full max-w-full rounded-lg object-contain"
                        />
                      </div>
                    </div>
                  </div>
                )}

                <div className="flex flex-col items-stretch justify-between gap-3 border-t border-white/[0.08] pt-4 sm:flex-row sm:items-center">
                  <p className="text-left text-xs text-zinc-400">
                    Transparent PNG ready • Temporary files are automatically deleted
                  </p>
                  <div className="flex flex-col gap-3 sm:flex-row">
                    <button
                      type="button"
                      onClick={handleReset}
                      className="inline-flex items-center justify-center gap-2 rounded-full border border-white/[0.12] bg-white/[0.04] px-5 py-2.5 text-sm font-medium text-zinc-200 transition-colors hover:bg-white/[0.09] hover:text-white"
                    >
                      <RefreshCw className="h-4 w-4" />
                      Remove Another Background
                    </button>
                    <button
                      type="button"
                      onClick={handleDownload}
                      className="inline-flex items-center justify-center gap-2 rounded-full bg-gradient-to-r from-[#F97316] to-[#EA580C] px-6 py-2.5 text-sm font-semibold text-[#160A03] shadow-lg shadow-orange-500/25 transition-all duration-200 hover:brightness-110 hover:shadow-xl hover:shadow-orange-500/35 active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FDBA74] focus-visible:ring-offset-2 focus-visible:ring-offset-[#111116]"
                    >
                      <Download className="h-4 w-4" />
                      Download PNG
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
