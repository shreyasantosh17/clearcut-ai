import {
  ArrowRight,
  Camera,
  CheckCircle2,
  Cpu,
  Download,
  Layers,
  ShieldCheck,
  ShoppingBag,
  Sparkles,
  Upload,
  Zap,
} from "lucide-react";
import { BrandMark } from "./Header";
import { MAX_IMAGE_DIMENSION, MAX_UPLOAD_SIZE_MB } from "@/lib/config";

const STEPS = [
  {
    step: "01",
    title: "Drop or paste your photo",
    description: `Upload any JPG, JPEG, PNG, or WebP up to ${MAX_UPLOAD_SIZE_MB} MB—large photos above ${MAX_IMAGE_DIMENSION} px resize safely in-browser.`,
    badge: "JPG · PNG · WebP",
    icon: Upload,
  },
  {
    step: "02",
    title: "AI isolates crisp edges",
    description:
      "ISNet segmentation separates foreground subjects cleanly—preserving fine hair, product contours, and sharp logos.",
    badge: "ISNet Precision",
    icon: Cpu,
  },
  {
    step: "03",
    title: "Inspect, zoom & export",
    description:
      "Compare before and after with zoom and custom backdrops, then export as transparent PNG, WebP, or custom-background JPEG.",
    badge: "PNG · WebP · JPEG",
    icon: Download,
  },
];

const USE_CASES = [
  {
    tag: "E-Commerce",
    title: "Storefront & catalog cutouts",
    description:
      "Convert cluttered studio or tabletop shots into clean transparent PNG/WebP assets or crisp white-background JPEGs ready for marketplaces.",
    badgeClass: "border-orange-500/30 bg-orange-500/10 text-orange-300",
    icon: ShoppingBag,
  },
  {
    tag: "Portraits",
    title: "Headshots & team profiles",
    description:
      "Lift portraits onto custom brand colors, dark Obsidian decks, or bright profile tiles while preserving natural edge detail.",
    badgeClass: "border-white/15 bg-white/[0.06] text-zinc-200",
    icon: Camera,
  },
  {
    tag: "Creative",
    title: "Logos, thumbnails & social",
    description:
      "Extract clean graphic marks and hero subjects with zero halo clutter—inspect at up to 300% zoom before downloading.",
    badgeClass: "border-orange-500/30 bg-orange-500/10 text-orange-300",
    icon: Sparkles,
  },
];

export function MarketingSections() {
  return (
    <>
      {/* How It Works */}
      <section id="how-it-works" className="mx-auto max-w-6xl px-4 py-16 sm:px-6 sm:py-22">
        <div className="mx-auto max-w-2xl text-center">
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-[#F97316]">
            How It Works
          </p>
          <h2 className="mt-2.5 text-2xl font-bold tracking-tight text-white sm:text-3xl">
            From raw image to production-ready cutout in seconds
          </h2>
          <p className="mt-3 text-sm leading-relaxed text-zinc-400 sm:text-base">
            No manual lasso paths or clunky desktop plugins—upload, verify details at zoom, and download the exact format you need.
          </p>
        </div>

        <div className="relative mt-12 grid gap-6 md:grid-cols-3">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute left-[16%] right-[16%] top-11 hidden h-px border-t border-dashed border-orange-500/35 md:block"
          />

          {STEPS.map((item) => {
            const Icon = item.icon;
            return (
              <div
                key={item.step}
                className="relative flex flex-col justify-between rounded-2xl border border-white/[0.09] bg-[#111116] p-6 shadow-lg transition-all duration-200 hover:-translate-y-0.5 hover:border-orange-500/40"
              >
                <div>
                  <div className="flex items-center justify-between">
                    <span className="inline-flex h-11 w-11 items-center justify-center rounded-xl bg-orange-500/15 text-[#FB923C] ring-1 ring-orange-500/30">
                      <Icon className="h-5 w-5" />
                    </span>
                    <span className="rounded-full border border-white/[0.1] bg-white/[0.04] px-2.5 py-0.5 font-mono text-[11px] font-semibold text-zinc-300">
                      STEP {item.step}
                    </span>
                  </div>

                  <h3 className="mt-5 text-base font-semibold text-white">
                    {item.title}
                  </h3>
                  <p className="mt-2 text-sm leading-relaxed text-zinc-400">
                    {item.description}
                  </p>
                </div>

                <div className="mt-5 border-t border-white/[0.07] pt-3.5">
                  <span className="text-xs font-medium text-zinc-300">
                    {item.badge}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Features Bento Grid */}
      <section id="features" className="border-y border-white/[0.07] bg-[#0C0C10]">
        <div className="mx-auto max-w-6xl px-4 py-16 sm:px-6 sm:py-22">
          <div className="mx-auto max-w-2xl text-center">
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-[#F97316]">
              Studio Capabilities
            </p>
            <h2 className="mt-2.5 text-2xl font-bold tracking-tight text-white sm:text-3xl">
              Built like a desktop cutout studio, streamlined for the web
            </h2>
          </div>

          <div className="mt-12 grid grid-cols-1 gap-5 md:grid-cols-12">
            {/* Wide Spotlight: Flexible Multi-Format Exports */}
            <div className="flex flex-col justify-between rounded-3xl border border-orange-500/25 bg-gradient-to-br from-[#19130F] via-[#121217] to-[#111116] p-6 shadow-xl sm:p-7 md:col-span-7">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <span className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-orange-500/15 text-[#FB923C] ring-1 ring-orange-500/30">
                  <Layers className="h-5 w-5" />
                </span>
                <span className="rounded-full border border-orange-500/30 bg-orange-500/10 px-3 py-1 text-[11px] font-semibold text-orange-300">
                  PNG · WebP · JPEG
                </span>
              </div>

              <div className="mt-6">
                <h3 className="text-lg font-bold tracking-tight text-white">
                  Instant multi-format export with live file-size preview
                </h3>
                <p className="mt-2 max-w-lg text-sm leading-relaxed text-zinc-400">
                  Download lossless transparent PNG, compact transparent WebP with quality tuning, or solid-background JPEG (defaulting to clean white or any custom color)—generated locally in your browser without re-uploading.
                </p>
              </div>

              <div className="mt-6 grid grid-cols-3 gap-2.5 rounded-2xl border border-white/[0.08] bg-[#0B0B0F] p-3 text-center">
                <div className="rounded-xl border border-white/[0.07] bg-white/[0.03] px-2 py-2.5">
                  <p className="font-mono text-xs font-bold text-white">PNG</p>
                  <p className="mt-0.5 text-[11px] text-zinc-400">Alpha lossless</p>
                </div>
                <div className="rounded-xl border border-orange-500/25 bg-orange-500/10 px-2 py-2.5">
                  <p className="font-mono text-xs font-bold text-[#FB923C]">WebP</p>
                  <p className="mt-0.5 text-[11px] text-zinc-300">Alpha compact</p>
                </div>
                <div className="rounded-xl border border-white/[0.07] bg-white/[0.03] px-2 py-2.5">
                  <p className="font-mono text-xs font-bold text-white">JPEG</p>
                  <p className="mt-0.5 text-[11px] text-zinc-400">Custom fill</p>
                </div>
              </div>
            </div>

            {/* Security & Safe High-Res Handling */}
            <div className="flex flex-col justify-between rounded-3xl border border-white/[0.1] bg-[#14141B] p-6 shadow-xl sm:p-7 md:col-span-5">
              <div className="flex items-center justify-between">
                <span className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-white/[0.06] text-[#FB923C] ring-1 ring-white/[0.1]">
                  <ShieldCheck className="h-5 w-5" />
                </span>
                <span className="rounded-full border border-white/[0.12] bg-white/[0.05] px-3 py-1 text-[11px] font-semibold text-zinc-200">
                  Smart Compatibility
                </span>
              </div>

              <div className="mt-6">
                <h3 className="text-lg font-bold tracking-tight text-white">
                  Safe auto-resize & instant temp cleanup
                </h3>
                <p className="mt-2 text-sm leading-relaxed text-zinc-400">
                  Portrait, landscape, square, and oversized photos are automatically fitted within safe dimensions while preserving aspect ratio. Uploaded files are validated and deleted immediately after processing.
                </p>
              </div>

              <div className="mt-6 flex flex-wrap gap-2">
                <span className="rounded-lg border border-white/[0.08] bg-white/[0.04] px-2.5 py-1 text-[11px] font-medium text-zinc-300">
                  Aspect-locked resize
                </span>
                <span className="rounded-lg border border-white/[0.08] bg-white/[0.04] px-2.5 py-1 text-[11px] font-medium text-zinc-300">
                  No permanent storage
                </span>
              </div>
            </div>

            {/* Zero Friction Browser Workflow */}
            <div className="flex flex-col justify-between rounded-3xl border border-white/[0.09] bg-[#111116] p-6 sm:p-7 md:col-span-5">
              <span className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-white/[0.06] text-[#FB923C] ring-1 ring-white/[0.08]">
                <Zap className="h-5 w-5" />
              </span>
              <div className="mt-5">
                <h3 className="text-base font-bold text-white">
                  Paste, drop, or test with samples
                </h3>
                <p className="mt-2 text-sm leading-relaxed text-zinc-400">
                  Start immediately by pasting from your clipboard, dropping a photo, or running one of four real sample cutouts directly in the studio.
                </p>
              </div>
            </div>

            {/* Zoom, Pan & Custom Backdrops */}
            <div className="flex flex-col justify-between rounded-3xl border border-white/[0.09] bg-gradient-to-br from-[#14141A] via-[#111116] to-[#1A130F] p-6 sm:p-7 md:col-span-7">
              <div className="flex items-center justify-between gap-3">
                <span className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-orange-500/15 text-[#FB923C] ring-1 ring-orange-500/30">
                  <CheckCircle2 className="h-5 w-5" />
                </span>
                <div className="flex items-center gap-1.5">
                  <span className="checkerboard-dark h-4 w-4 rounded-full border border-white/25" />
                  <span className="checkerboard-light h-4 w-4 rounded-full border border-white/25" />
                  <span className="h-4 w-4 rounded-full border border-white/25 bg-white" />
                  <span className="h-4 w-4 rounded-full border border-white/25 bg-[#09090B]" />
                  <span className="h-4 w-4 rounded-full border border-white/25 bg-[#FFF7ED]" />
                </div>
              </div>

              <div className="mt-5">
                <h3 className="text-base font-bold text-white">
                  Zoom up to 300% & inspect on custom backdrops
                </h3>
                <p className="mt-2 text-sm leading-relaxed text-zinc-400">
                  Switch smoothly between split slider, side-by-side, and cutout-only views. Zoom in to inspect edges over dark grid, light grid, white, obsidian, warm tint, or any custom hex color.
                </p>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Use Cases */}
      <section id="use-cases" className="mx-auto max-w-6xl px-4 py-16 sm:px-6 sm:py-22">
        <div className="mx-auto max-w-2xl text-center">
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-[#F97316]">
            Use Cases
          </p>
          <h2 className="mt-2.5 text-2xl font-bold tracking-tight text-white sm:text-3xl">
            Built for everyday creative and commerce workflows
          </h2>
        </div>

        <div className="mt-12 grid gap-6 md:grid-cols-3">
          {USE_CASES.map((item) => {
            const Icon = item.icon;
            return (
              <div
                key={item.title}
                className="group rounded-2xl border border-white/[0.09] bg-[#111116] p-6 shadow-lg transition-all duration-200 hover:-translate-y-0.5 hover:border-orange-500/40"
              >
                <div className="flex items-center justify-between">
                  <span className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-orange-500/15 text-[#FB923C] ring-1 ring-orange-500/25 transition-transform duration-200 group-hover:scale-105">
                    <Icon className="h-5 w-5" />
                  </span>
                  <span
                    className={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${item.badgeClass}`}
                  >
                    {item.tag}
                  </span>
                </div>
                <h3 className="mt-5 text-base font-semibold text-white">
                  {item.title}
                </h3>
                <p className="mt-2 text-sm leading-relaxed text-zinc-400">
                  {item.description}
                </p>
              </div>
            );
          })}
        </div>
      </section>

      {/* Final CTA */}
      <section className="relative overflow-hidden px-4 pb-16 pt-4 sm:px-6 sm:pb-22">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute left-1/2 top-1/2 -z-10 h-[320px] w-[720px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-[radial-gradient(circle,rgba(249,115,22,0.18)_0%,rgba(234,88,12,0.05)_48%,transparent_72%)] blur-3xl"
        />
        <div className="mx-auto flex max-w-4xl flex-col items-center justify-between gap-6 rounded-3xl border border-white/[0.1] bg-[#111116]/90 px-6 py-9 text-center shadow-2xl sm:flex-row sm:px-10 sm:text-left">
          <div>
            <h2 className="text-xl font-bold tracking-tight text-white sm:text-2xl">
              Ready to create your next clean cutout?
            </h2>
            <p className="mt-1.5 text-sm text-zinc-400">
              Upload any photo and download as PNG, WebP, or JPEG in seconds.
            </p>
          </div>
          <a
            href="#workspace"
            className="inline-flex shrink-0 items-center justify-center gap-2 rounded-full bg-gradient-to-r from-[#F97316] to-[#EA580C] px-6 py-3 text-sm font-semibold text-[#160A03] shadow-lg shadow-orange-500/25 transition-all duration-200 hover:brightness-110 hover:shadow-xl hover:shadow-orange-500/35 active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FDBA74] focus-visible:ring-offset-2 focus-visible:ring-offset-[#111116]"
          >
            Open Upload Studio
            <ArrowRight className="h-4 w-4" />
          </a>
        </div>
      </section>
    </>
  );
}

export function Footer() {
  return (
    <footer className="mt-auto border-t border-white/[0.08] bg-[#09090B]">
      <div className="mx-auto flex max-w-6xl flex-col items-start justify-between gap-6 px-4 py-10 sm:flex-row sm:items-center sm:px-6">
        <div className="flex items-center gap-3">
          <BrandMark />
          <div>
            <p className="text-sm font-bold text-white">
              ClearCut <span className="text-[#F97316]">AI</span>
            </p>
            <p className="text-xs text-zinc-400">
              Remove the background. Keep what matters.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-5 text-xs font-medium text-zinc-400">
          <a href="#workspace" className="transition-colors hover:text-white">
            Workspace
          </a>
          <a href="#how-it-works" className="transition-colors hover:text-white">
            How It Works
          </a>
          <a href="#features" className="transition-colors hover:text-white">
            Features
          </a>
          <a href="#use-cases" className="transition-colors hover:text-white">
            Use Cases
          </a>
        </div>
      </div>
    </footer>
  );
}
