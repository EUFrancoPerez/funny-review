import { describe, expect, it, vi } from "vitest";
import { isDemoMode, isDeployed } from "./demoMode";

const UPSTASH = { UPSTASH_REDIS_REST_URL: "https://eu1-example.upstash.io", UPSTASH_REDIS_REST_TOKEN: "t0ken" };
const VERCEL_KV = { KV_REST_API_URL: "https://eu1-example.upstash.io", KV_REST_API_TOKEN: "t0ken" };

describe("isDeployed", () => {
  it("is true on Vercel production and preview deployments only", () => {
    expect(isDeployed({ VERCEL_ENV: "production" })).toBe(true);
    expect(isDeployed({ VERCEL_ENV: "preview" })).toBe(true);
    expect(isDeployed({ VERCEL_ENV: "development" })).toBe(false);
    expect(isDeployed({ NODE_ENV: "production" })).toBe(false);
    expect(isDeployed({})).toBe(false);
  });
});

describe("isDemoMode", () => {
  it("is on for a deployed site without Upstash", () => {
    expect(isDemoMode({ VERCEL_ENV: "production" })).toBe(true);
    expect(isDemoMode({ VERCEL_ENV: "preview" })).toBe(true);
    // Half a pair is no Redis.
    expect(isDemoMode({ VERCEL_ENV: "production", UPSTASH_REDIS_REST_URL: UPSTASH.UPSTASH_REDIS_REST_URL })).toBe(true);
    expect(isDemoMode({ VERCEL_ENV: "production", UPSTASH_REDIS_REST_URL: " ", UPSTASH_REDIS_REST_TOKEN: " " })).toBe(true);
  });

  it("is off for a deployed site with Upstash (either naming): the shared daily cap applies", () => {
    expect(isDemoMode({ VERCEL_ENV: "production", ...UPSTASH })).toBe(false);
    expect(isDemoMode({ VERCEL_ENV: "preview", ...VERCEL_KV })).toBe(false);
  });

  it("is off locally, where the in-memory counter is enough", () => {
    expect(isDemoMode({})).toBe(false);
    expect(isDemoMode({ NODE_ENV: "production" })).toBe(false);
    expect(isDemoMode({ VERCEL_ENV: "development" })).toBe(false);
  });

  it("FUNNY_REVIEW_DEMO_MODE=1 or true forces it on anywhere, even with Upstash", () => {
    expect(isDemoMode({ FUNNY_REVIEW_DEMO_MODE: "1" })).toBe(true);
    expect(isDemoMode({ FUNNY_REVIEW_DEMO_MODE: "true" })).toBe(true);
    expect(isDemoMode({ FUNNY_REVIEW_DEMO_MODE: " TRUE ", VERCEL_ENV: "development" })).toBe(true);
    expect(isDemoMode({ FUNNY_REVIEW_DEMO_MODE: "1", VERCEL_ENV: "production", ...UPSTASH })).toBe(true);
  });

  it("can't turn it off on a deployed site without Upstash: 0, false and empty leave it to the deployment", () => {
    for (const value of ["0", "false", " FALSE ", "", "  "]) {
      expect(isDemoMode({ FUNNY_REVIEW_DEMO_MODE: value, VERCEL_ENV: "production" }), value).toBe(true);
      expect(isDemoMode({ FUNNY_REVIEW_DEMO_MODE: value, VERCEL_ENV: "preview" }), value).toBe(true);
      expect(isDemoMode({ FUNNY_REVIEW_DEMO_MODE: value, VERCEL_ENV: "production", ...UPSTASH }), value).toBe(false);
      expect(isDemoMode({ FUNNY_REVIEW_DEMO_MODE: value }), value).toBe(false);
    }
  });

  it("reads any other value as on (the safe side of a typo) and warns once per value", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(isDemoMode({ FUNNY_REVIEW_DEMO_MODE: "yes" })).toBe(true);
    expect(isDemoMode({ FUNNY_REVIEW_DEMO_MODE: "on", VERCEL_ENV: "production", ...UPSTASH })).toBe(true);
    expect(isDemoMode({ FUNNY_REVIEW_DEMO_MODE: "yes" })).toBe(true);
    expect(warn).toHaveBeenCalledTimes(2);
    expect(warn.mock.calls[0]![0]).toMatch(/FUNNY_REVIEW_DEMO_MODE="yes".*demo mode is on/);
    warn.mockRestore();
  });
});
