import type { NextConfig } from "next";

const isVercel = Boolean(process.env.VERCEL);
const configuredApiBaseUrl =
  process.env.NEXT_PUBLIC_API_BASE_URL?.trim().replace(/\/+$/, "") || "";

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  env: {
    NEXT_PUBLIC_IS_VERCEL: isVercel ? "true" : "false",
    NEXT_PUBLIC_MAX_UPLOAD_SIZE_MB:
      process.env.NEXT_PUBLIC_MAX_UPLOAD_SIZE_MB ?? (isVercel ? "4" : "10"),
    NEXT_PUBLIC_MAX_IMAGE_DIMENSION:
      process.env.NEXT_PUBLIC_MAX_IMAGE_DIMENSION ?? (isVercel ? "2048" : "4096"),
  },
  async rewrites() {
    if (!configuredApiBaseUrl) {
      return [];
    }
    return [
      {
        source: "/api/proxy/v1/:path*",
        destination: `${configuredApiBaseUrl}/api/v1/:path*`,
      },
    ];
  },
};

export default nextConfig;
