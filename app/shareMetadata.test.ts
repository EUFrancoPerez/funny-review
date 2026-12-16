import { describe, expect, it } from "vitest";
import { SITE_NAME, TAGLINE, siteUrl } from "@/lib/site";
import { metadata } from "./layout";
import * as og from "./opengraph-image";

/* The share card: app/opengraph-image's route fields and the root layout's metadata around it. */

describe("app/opengraph-image", () => {
  it("is a 1200x630 PNG whose alt text carries the tagline", () => {
    expect(og.size).toEqual({ width: 1200, height: 630 });
    expect(og.contentType).toBe("image/png");
    expect(og.alt).toContain(TAGLINE);
    expect(og.alt).toContain(SITE_NAME);
    expect(typeof og.default).toBe("function");
  });
});

describe("app/layout metadata", () => {
  it("makes og:image absolute from siteUrl() and asks for a large Twitter card", () => {
    expect(metadata.metadataBase).toEqual(siteUrl());
    expect(metadata.twitter).toMatchObject({ card: "summary_large_image", title: SITE_NAME, description: TAGLINE });
    expect(metadata.openGraph).toMatchObject({ siteName: SITE_NAME, title: SITE_NAME, description: TAGLINE });
    expect(metadata.title).toBe(SITE_NAME);
    expect(metadata.description).toBe(TAGLINE);
  });
});
