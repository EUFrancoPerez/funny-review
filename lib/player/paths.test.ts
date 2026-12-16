import { describe, expect, it } from "vitest";
import { decodeSegment, refFromSegments } from "./paths";

describe("refFromSegments", () => {
  it("accepts what the home input accepts", () => {
    expect(refFromSegments("vercel", "next.js", "123")).toEqual({ owner: "vercel", repo: "next.js", number: 123 });
    expect(refFromSegments("acme", "shop", "007")).toEqual({ owner: "acme", repo: "shop", number: 7 });
    expect(refFromSegments("my-org", "my_repo", "1")).toEqual({ owner: "my-org", repo: "my_repo", number: 1 });
  });

  it("rejects segments that aren't a PR", () => {
    expect(refFromSegments("acme", "shop", "abc")).toBeNull();
    expect(refFromSegments("acme", "shop", "0")).toBeNull();
    expect(refFromSegments("-acme", "shop", "1")).toBeNull();
  });

  it.each([
    ["x%2Fy%2Fpull%2F5", "files", "1"],
    ["x%5Cy", "pull", "5"],
    ["acme", "shop", "5%2Ffiles"],
    ["acme", "shop", "5%3Fx"],
    ["acme", "shop", "5%23x"],
    ["acme", "..", "5"],
  ])("rejects /r/%s/%s/%s, which would smuggle in another address", (owner, repo, number) => {
    expect(refFromSegments(owner, repo, number)).toBeNull();
  });
});

describe("decodeSegment", () => {
  it("decodes percent-encoding and keeps malformed input as-is", () => {
    expect(decodeSegment("next.js")).toBe("next.js");
    expect(decodeSegment("a%20b")).toBe("a b");
    expect(decodeSegment("%E0%A4%A")).toBe("%E0%A4%A");
  });
});
