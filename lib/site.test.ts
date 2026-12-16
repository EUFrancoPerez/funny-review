import { describe, expect, it } from "vitest";
import { siteUrl } from "./site";

describe("siteUrl", () => {
  it("uses the Vercel production domain over https", () => {
    expect(siteUrl({ VERCEL_PROJECT_PRODUCTION_URL: "funny-review.vercel.app" }).href).toBe("https://funny-review.vercel.app/");
    expect(siteUrl({ VERCEL_PROJECT_PRODUCTION_URL: " https://funny-review.vercel.app/ " }).href).toBe(
      "https://funny-review.vercel.app/",
    );
    expect(siteUrl({ VERCEL_PROJECT_PRODUCTION_URL: "http://funny-review.vercel.app" }).href).toBe("https://funny-review.vercel.app/");
  });

  it("prefers an explicit SITE_URL on any host, keeping its scheme", () => {
    expect(siteUrl({ SITE_URL: "https://review.example.com/" }).href).toBe("https://review.example.com/");
    expect(siteUrl({ SITE_URL: "review.example.com" }).href).toBe("https://review.example.com/");
    expect(siteUrl({ SITE_URL: "http://10.0.0.5:8080" }).href).toBe("http://10.0.0.5:8080/");
    expect(
      siteUrl({ SITE_URL: "https://review.example.com", VERCEL_PROJECT_PRODUCTION_URL: "funny-review.vercel.app" }).href,
    ).toBe("https://review.example.com/");
  });

  it("skips a blank or unusable SITE_URL", () => {
    expect(siteUrl({ SITE_URL: "  ", VERCEL_PROJECT_PRODUCTION_URL: "funny-review.vercel.app" }).href).toBe(
      "https://funny-review.vercel.app/",
    );
    expect(siteUrl({ SITE_URL: "https://exa mple.com" }).href).toBe("http://localhost:3000/");
  });

  it("falls back to localhost:3000", () => {
    expect(siteUrl({}).href).toBe("http://localhost:3000/");
    expect(siteUrl({ VERCEL_PROJECT_PRODUCTION_URL: "  " }).href).toBe("http://localhost:3000/");
  });
});
