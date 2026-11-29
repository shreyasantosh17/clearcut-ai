import { BackgroundRemoverTool } from "@/components/BackgroundRemoverTool";
import { Header } from "@/components/Header";
import { Footer, MarketingSections } from "@/components/MarketingSections";

export default function Home() {
  return (
    <div className="relative flex min-h-screen flex-col overflow-x-clip bg-[#09090B] text-[#FAFAFA]">
      <Header />

      <main className="flex-1">
        {/* Hero + Immediate Interactive Upload Workspace */}
        <section className="relative px-4 pb-16 pt-10 sm:px-6 sm:pb-20 sm:pt-14">
          {/* Subtle Ambient Dark Studio Glow */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 top-0 -z-10 h-[640px] overflow-hidden"
          >
            <div className="studio-grid-bg absolute inset-0 opacity-70 [mask-image:radial-gradient(ellipse_at_top,black_25%,transparent_75%)]" />
            <div className="absolute left-1/2 top-[-140px] h-[440px] w-[860px] -translate-x-1/2 rounded-full bg-[radial-gradient(circle,rgba(249,115,22,0.18)_0%,rgba(234,88,12,0.06)_45%,transparent_72%)] blur-3xl" />
          </div>

          <BackgroundRemoverTool />
        </section>

        <MarketingSections />
      </main>

      <Footer />
    </div>
  );
}
