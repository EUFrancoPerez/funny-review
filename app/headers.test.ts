import { describe, expect, it } from "vitest";
import nextConfig from "@/next.config";
import robots from "./robots";

/* Response headers from next.config.ts and /robots.txt. */

describe("next.config headers", () => {
  it("sends the security headers on every path", async () => {
    const rules = await nextConfig.headers!();
    expect(rules).toHaveLength(1);
    const [rule] = rules;
    expect(rule!.source).toBe("/:path*");
    expect(Object.fromEntries(rule!.headers.map((h) => [h.key, h.value]))).toEqual({
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "strict-origin-when-cross-origin",
      "X-Frame-Options": "DENY",
      "Content-Security-Policy": "frame-ancestors 'none'",
      "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
    });
  });

  it("keeps the CSP to frame-ancestors, so Next's inline scripts still run", async () => {
    const [rule] = await nextConfig.headers!();
    const csp = rule!.headers.find((h) => h.key === "Content-Security-Policy")!.value;
    expect(csp).not.toMatch(/script-src|style-src|default-src/);
  });

  it("leaves speech alone: Play mode narrates with the Web Speech API", async () => {
    const [rule] = await nextConfig.headers!();
    const policy = rule!.headers.find((h) => h.key === "Permissions-Policy")!.value;
    expect(policy).not.toMatch(/speaker|speech|autoplay/);
  });
});

describe("app/robots", () => {
  it("lets every crawler in, with no sitemap", () => {
    expect(robots()).toEqual({ rules: { userAgent: "*", allow: "/" } });
  });
});
