"use client";
/* eslint-disable @next/next/no-img-element */

import { type CSSProperties, useCallback, useRef, useState } from "react";
import { MoveHorizontal } from "lucide-react";

export type PreviewBackdrop =
  | "checkerboard"
  | "checkerboard-light"
  | "white"
  | "dark"
  | "amber"
  | "custom";

export interface PanOffset {
  x: number;
  y: number;
}

interface BeforeAfterSliderProps {
  beforeUrl: string;
  afterUrl: string;
  backdrop: PreviewBackdrop;
  customBackdropColor?: string;
  aspectClass?: string;
  imageClass?: string;
  initialPosition?: number;
  showScrubber?: boolean;
  afterLabel?: string;
  beforeAlt?: string;
  afterAlt?: string;
  zoom?: number;
  pan?: PanOffset;
  onPanChange?: (next: PanOffset) => void;
}

export function getBackdropClass(backdrop: PreviewBackdrop): string {
  switch (backdrop) {
    case "checkerboard":
      return "checkerboard-dark";
    case "checkerboard-light":
      return "checkerboard-light";
    case "white":
      return "bg-white";
    case "dark":
      return "bg-[#09090B]";
    case "amber":
      return "bg-[#FFF7ED]";
    case "custom":
      return "";
  }
}

export function getBackdropStyle(
  backdrop: PreviewBackdrop,
  customColor?: string
): CSSProperties | undefined {
  if (backdrop === "custom" && customColor) {
    return { backgroundColor: customColor };
  }
  return undefined;
}

export function BeforeAfterSlider({
  beforeUrl,
  afterUrl,
  backdrop,
  customBackdropColor,
  aspectClass = "aspect-[4/3]",
  imageClass = "h-full w-full object-contain p-2",
  initialPosition = 50,
  showScrubber = true,
  afterLabel = "Cutout",
  beforeAlt = "Original uploaded image",
  afterAlt = "Processed image with background removed",
  zoom = 1,
  pan = { x: 0, y: 0 },
  onPanChange,
}: BeforeAfterSliderProps) {
  const [position, setPosition] = useState(initialPosition);
  const containerRef = useRef<HTMLDivElement>(null);
  const dragModeRef = useRef<"split" | "pan" | null>(null);
  const panOriginRef = useRef<{ clientX: number; clientY: number; x: number; y: number }>({
    clientX: 0,
    clientY: 0,
    x: 0,
    y: 0,
  });

  const updateFromClientX = useCallback((clientX: number) => {
    const el = containerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) return;
    const rawPercent = ((clientX - rect.left) / rect.width) * 100;
    const clamped = Math.min(100, Math.max(0, rawPercent));
    setPosition(Math.round(clamped));
  }, []);

  const transformStyle: CSSProperties =
    zoom !== 1 || pan.x !== 0 || pan.y !== 0
      ? {
          transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
          transformOrigin: "center center",
        }
      : {};

  const isPannable = zoom > 1 && Boolean(onPanChange);

  const handleSliderKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const step = e.shiftKey ? 10 : 2;
    if (e.key === "ArrowLeft") {
      e.preventDefault();
      setPosition((prev) => Math.max(0, prev - step));
    } else if (e.key === "ArrowRight") {
      e.preventDefault();
      setPosition((prev) => Math.min(100, prev + step));
    } else if (e.key === "Home") {
      e.preventDefault();
      setPosition(0);
    } else if (e.key === "End") {
      e.preventDefault();
      setPosition(100);
    }
  };

  return (
    <div className="space-y-3">
      <div
        ref={containerRef}
        style={getBackdropStyle(backdrop, customBackdropColor)}
        onPointerDown={(e) => {
          const target = e.target as HTMLElement;
          const clickedHandle = Boolean(target.closest("[data-slider-handle='true']"));
          if (isPannable && !clickedHandle) {
            dragModeRef.current = "pan";
            panOriginRef.current = {
              clientX: e.clientX,
              clientY: e.clientY,
              x: pan.x,
              y: pan.y,
            };
          } else {
            dragModeRef.current = "split";
            updateFromClientX(e.clientX);
          }
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => {
          if (dragModeRef.current === "split") {
            updateFromClientX(e.clientX);
          } else if (dragModeRef.current === "pan" && onPanChange) {
            const dx = e.clientX - panOriginRef.current.clientX;
            const dy = e.clientY - panOriginRef.current.clientY;
            onPanChange({
              x: panOriginRef.current.x + dx,
              y: panOriginRef.current.y + dy,
            });
          }
        }}
        onPointerUp={() => {
          dragModeRef.current = null;
        }}
        onPointerCancel={() => {
          dragModeRef.current = null;
        }}
        className={`relative w-full select-none overflow-hidden rounded-2xl border border-white/[0.1] shadow-inner touch-none ${
          isPannable ? "cursor-grab active:cursor-grabbing" : "cursor-ew-resize"
        } ${aspectClass} ${getBackdropClass(backdrop)}`}
      >
        {/* Processed transparent cutout (base layer) */}
        <div
          className="h-full w-full will-change-transform"
          style={transformStyle}
        >
          <img
            src={afterUrl}
            alt={afterAlt}
            draggable={false}
            className={imageClass}
          />
        </div>

        {/* Original image (clipped cleanly by slider position) */}
        <div
          className="absolute inset-0 overflow-hidden bg-[#14141A]"
          style={{ clipPath: `inset(0 ${100 - position}% 0 0)` }}
        >
          <div
            className="h-full w-full will-change-transform"
            style={transformStyle}
          >
            <img
              src={beforeUrl}
              alt={beforeAlt}
              draggable={false}
              className={imageClass}
            />
          </div>
        </div>

        {/* Floating corner badges */}
        <span className="pointer-events-none absolute left-3 top-3 rounded-full border border-white/15 bg-black/75 px-3 py-1 text-[11px] font-semibold tracking-wide text-zinc-100 shadow-sm backdrop-blur-md">
          Original
        </span>
        <span className="pointer-events-none absolute right-3 top-3 rounded-full border border-orange-400/40 bg-[#F97316] px-3 py-1 text-[11px] font-semibold tracking-wide text-[#160A03] shadow-sm">
          {afterLabel}
        </span>

        {/* Divider hairline (clamped inside frame so visible at 0% and 100%) */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-0 w-0.5 bg-[#F97316] shadow-[0_0_14px_rgba(249,115,22,0.7)]"
          style={{
            left: `clamp(0px, calc(${position}% - 1px), calc(100% - 2px))`,
          }}
        />

        {/* Accessible handle (kept unclipped inside viewport at 0% and 100%) */}
        <div
          role="slider"
          tabIndex={0}
          data-slider-handle="true"
          aria-label="Drag or use left and right arrow keys to compare original and cutout"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={position}
          onKeyDown={handleSliderKeyDown}
          style={{
            left: `clamp(20px, ${position}%, calc(100% - 20px))`,
          }}
          className="pointer-events-auto absolute top-1/2 flex h-10 w-10 -translate-x-1/2 -translate-y-1/2 cursor-ew-resize items-center justify-center rounded-full border-2 border-white bg-[#F97316] text-[#160A03] shadow-lg shadow-orange-500/35 ring-4 ring-orange-500/20 transition-transform hover:scale-105 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FDBA74]"
        >
          <MoveHorizontal className="h-4 w-4" />
        </div>
      </div>

      {/* Tactile range scrubber */}
      {showScrubber && (
        <div className="flex items-center gap-3 rounded-xl border border-white/[0.08] bg-[#0D0D12] px-3.5 py-2.5">
          <span className="text-[11px] font-semibold uppercase tracking-wide text-zinc-400">
            Original
          </span>
          <input
            type="range"
            min={0}
            max={100}
            value={position}
            onChange={(e) => setPosition(Number(e.target.value))}
            aria-label="Before and after comparison percentage"
            className="studio-range w-full cursor-pointer"
          />
          <span className="w-10 text-right font-mono text-[11px] font-semibold text-zinc-200">
            {position}%
          </span>
          <span className="text-[11px] font-semibold uppercase tracking-wide text-[#F97316]">
            Cutout
          </span>
        </div>
      )}
    </div>
  );
}
