"use client";
/* eslint-disable @next/next/no-img-element */

import { useCallback, useRef, useState } from "react";
import { MoveHorizontal } from "lucide-react";

export type PreviewBackdrop = "checkerboard" | "white" | "dark" | "orange";

interface BeforeAfterSliderProps {
  beforeUrl: string;
  afterUrl: string;
  backdrop: PreviewBackdrop;
  aspectClass?: string;
  imageClass?: string;
  initialPosition?: number;
  showScrubber?: boolean;
  beforeAlt?: string;
  afterAlt?: string;
}

const BACKDROP_CLASS: Record<PreviewBackdrop, string> = {
  checkerboard: "checkerboard-dark",
  white: "bg-white",
  dark: "bg-[#09090B]",
  orange: "bg-orange-50",
};

export function BeforeAfterSlider({
  beforeUrl,
  afterUrl,
  backdrop,
  aspectClass = "aspect-[4/3]",
  imageClass = "h-full w-full object-contain p-4",
  initialPosition = 50,
  showScrubber = true,
  beforeAlt = "Original uploaded image",
  afterAlt = "Processed image with background removed",
}: BeforeAfterSliderProps) {
  const [position, setPosition] = useState(initialPosition);
  const containerRef = useRef<HTMLDivElement>(null);
  const draggingRef = useRef(false);

  const updateFromClientX = useCallback((clientX: number) => {
    const el = containerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) return;
    const rawPercent = ((clientX - rect.left) / rect.width) * 100;
    const clamped = Math.min(100, Math.max(0, rawPercent));
    setPosition(Math.round(clamped));
  }, []);

  return (
    <div className="space-y-3">
      <div
        ref={containerRef}
        onPointerDown={(e) => {
          draggingRef.current = true;
          e.currentTarget.setPointerCapture(e.pointerId);
          updateFromClientX(e.clientX);
        }}
        onPointerMove={(e) => {
          if (draggingRef.current) {
            updateFromClientX(e.clientX);
          }
        }}
        onPointerUp={() => {
          draggingRef.current = false;
        }}
        onPointerCancel={() => {
          draggingRef.current = false;
        }}
        className={`relative w-full select-none overflow-hidden rounded-2xl border border-white/[0.1] shadow-inner cursor-ew-resize touch-none ${aspectClass} ${BACKDROP_CLASS[backdrop]}`}
      >
        {/* Processed transparent PNG (base layer) */}
        <img
          src={afterUrl}
          alt={afterAlt}
          draggable={false}
          className={imageClass}
        />

        {/* Original image (clipped by slider position) */}
        <div
          className="absolute inset-0 overflow-hidden bg-[#14141A]"
          style={{ clipPath: `inset(0 ${100 - position}% 0 0)` }}
        >
          <img
            src={beforeUrl}
            alt={beforeAlt}
            draggable={false}
            className={imageClass}
          />
        </div>

        {/* High-contrast floating studio labels */}
        <span className="pointer-events-none absolute left-3 top-3 rounded-full border border-white/15 bg-black/75 px-3 py-1 text-[11px] font-semibold tracking-wide text-zinc-100 shadow-sm backdrop-blur-md">
          Original
        </span>
        <span className="pointer-events-none absolute right-3 top-3 rounded-full border border-orange-400/40 bg-[#F97316] px-3 py-1 text-[11px] font-semibold tracking-wide text-[#160A03] shadow-sm">
          Transparent PNG
        </span>

        {/* Divider hairline & tactile handle */}
        <div
          className="pointer-events-none absolute inset-y-0 w-0.5 bg-[#F97316] shadow-[0_0_14px_rgba(249,115,22,0.7)]"
          style={{ left: `${position}%` }}
        >
          <div className="absolute left-1/2 top-1/2 flex h-10 w-10 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border-2 border-white bg-[#F97316] text-[#160A03] shadow-lg shadow-orange-500/35 ring-4 ring-orange-500/20">
            <MoveHorizontal className="h-4 w-4" />
          </div>
        </div>
      </div>

      {/* Keyboard-accessible range control */}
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
            aria-label="Before and after comparison slider"
            className="h-1.5 w-full cursor-pointer accent-[#F97316]"
          />
          <span className="w-9 text-right font-mono text-[11px] font-semibold text-zinc-200">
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
