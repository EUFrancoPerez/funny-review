import type { MetadataRoute } from "next";

/** /robots.txt: everything may be crawled. Bad player addresses opt out with a noindex meta tag. */
export default function robots(): MetadataRoute.Robots {
  return { rules: { userAgent: "*", allow: "/" } };
}
