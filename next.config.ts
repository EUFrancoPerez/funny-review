import type { NextConfig } from "next";

/**
 * Sent on every response. The CSP only sets `frame-ancestors` (the modern X-Frame-Options): a
 * script/style policy would block the inline scripts Next.js streams into each page. The
 * Permissions-Policy turns off hardware the app never asks for; Play mode only needs speech
 * synthesis, which no permission covers.
 */
export const SECURITY_HEADERS = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
] as const;

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  async headers() {
    return [{ source: "/:path*", headers: SECURITY_HEADERS.map((h) => ({ ...h })) }];
  },
};

export default nextConfig;
