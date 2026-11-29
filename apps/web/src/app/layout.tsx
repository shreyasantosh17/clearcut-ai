import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "ClearCut AI — Remove backgrounds. Keep the focus.",
  description:
    "Remove the background. Keep what matters. Turn any image into a clean, transparent cutout with AI.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className="h-full antialiased">
      <body className="min-h-full flex flex-col overflow-x-hidden bg-[#09090B] text-[#FAFAFA] selection:bg-orange-500/25 selection:text-orange-200">
        {children}
      </body>
    </html>
  );
}
