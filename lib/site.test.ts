import { describe, expect, it } from "vitest";
import { siteUrl } from "./site";

describe("siteUrl", () => {
  it("uses the Vercel production domain over https", () => {
    expect(siteUrl({ VERCEL_PROJECT_PRODUCTION_URL: "funny-review.vercel.app" }).href).toBe("https://funny-review.vercel.app/");
    expect(siteUrl({ VERCEL_PROJECT_PRODUCTION_URL: " https://funny-review.vercel.app/ " }).href).toBe(
      "https://funny-review.vercel.app/",
    );
  });

  it("falls back to localhost:3000", () => {
    expect(siteUrl({}).href).toBe("http://localhost:3000/");
    expect(siteUrl({ VERCEL_PROJECT_PRODUCTION_URL: "  " }).href).toBe("http://localhost:3000/");
  });
});
