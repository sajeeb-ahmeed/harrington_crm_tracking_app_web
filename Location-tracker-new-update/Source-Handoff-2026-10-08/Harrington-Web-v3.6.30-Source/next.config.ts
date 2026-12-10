import type { NextConfig } from "next";
import { readFileSync } from "node:fs";

const releaseVersion = String(JSON.parse(
  readFileSync(new URL("./package.json", import.meta.url), "utf8"),
).version || "development").trim();
const productionAssetPrefix = `/__harrington-assets/v${releaseVersion}`;

const allowedDevOrigins = [...new Set([
  "127.0.0.1",
  "localhost",
  ...(process.env.ALLOWED_ORIGINS || "")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean)
    .flatMap((value) => {
      try { return [new URL(value).hostname]; } catch { return []; }
    }),
])];
const scriptPolicy = process.env.NODE_ENV === "production"
  ? "script-src 'self' 'unsafe-inline'"
  : "script-src 'self' 'unsafe-inline' 'unsafe-eval'";
const contentSecurityPolicy = `default-src 'self'; base-uri 'self'; object-src 'none'; frame-ancestors 'none'; ${scriptPolicy} https://maps.googleapis.com https://maps.gstatic.com; script-src-attr 'none'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https://tile.openstreetmap.org https://maps.googleapis.com https://maps.gstatic.com; connect-src 'self' ws: wss: https://maps.googleapis.com https://maps.gstatic.com; font-src 'self' data: https://fonts.gstatic.com; form-action 'self'; upgrade-insecure-requests`;

const nextConfig: NextConfig = {
  poweredByHeader: false,
  allowedDevOrigins,
  // Every production release gets a new asset namespace. This prevents a CDN
  // browser-challenge response (or any other poisoned immutable response) from
  // being reused after a corrected deployment. Next 15+ serves relative asset
  // prefixes directly, so the custom server does not need a parallel CDN host.
  assetPrefix: process.env.NODE_ENV === "production" ? productionAssetPrefix : undefined,
  generateBuildId: async () => `harrington-v${releaseVersion}`,
  async headers() {
    return [{
      source: "/:path*",
      headers: [
        { key: "Content-Security-Policy", value: contentSecurityPolicy },
        { key: "X-Frame-Options", value: "DENY" },
        { key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" },
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
        { key: "Permissions-Policy", value: "geolocation=(self), camera=(), microphone=()" },
      ],
    }];
  },
};

export default nextConfig;
