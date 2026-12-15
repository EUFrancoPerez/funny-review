import { describe, expect, it } from "vitest";
import { parsePrUrl, prUrl } from "./parsePrUrl";

const ref = { owner: "vercel", repo: "next.js", number: 74123 };

describe("parsePrUrl", () => {
  it.each([
    "https://github.com/vercel/next.js/pull/74123",
    "https://www.github.com/vercel/next.js/pull/74123",
    "https://github.com/vercel/next.js/pull/74123/",
    "https://github.com/vercel/next.js/pull/74123/files",
    "https://github.com/vercel/next.js/pull/74123/files/",
    "https://github.com/vercel/next.js/pull/74123/commits",
    "https://github.com/vercel/next.js/pull/74123/commits/4f9c2e1",
    "https://github.com/vercel/next.js/pull/74123/checks",
    "https://github.com/vercel/next.js/pull/74123/changes",
    "https://github.com/vercel/next.js/pull/74123?diff=split",
    "https://github.com/vercel/next.js/pull/74123/files?w=1#diff-abc123",
    "https://github.com/vercel/next.js/pull/74123#issuecomment-1",
    "  https://github.com/vercel/next.js/pull/74123  ",
    "github.com/vercel/next.js/pull/74123",
    "HTTPS://GitHub.com/vercel/next.js/pull/74123",
  ])("accepts %s", (input) => {
    expect(parsePrUrl(input)).toEqual({ ok: true, ref });
  });

  it("keeps owner and repo as typed, with dots, dashes and underscores", () => {
    expect(parsePrUrl("https://github.com/my-org/my_repo.v2/pull/7")).toEqual({
      ok: true,
      ref: { owner: "my-org", repo: "my_repo.v2", number: 7 },
    });
  });

  it.each([
    ["", "empty"],
    ["   ", "empty"],
    ["not a url at all", "invalid_url"],
    ["https://", "invalid_url"],
    ["https://gitlab.com/vercel/next.js/pull/1", "not_github"],
    ["https://github.com.evil.example/vercel/next.js/pull/1", "not_github"],
    ["https://gist.github.com/vercel/next.js/pull/1", "not_github"],
    ["https://api.github.com/repos/vercel/next.js/pulls/1", "not_github"],
    ["http://github.com/vercel/next.js/pull/1", "not_https"],
    ["ftp://github.com/vercel/next.js/pull/1", "not_https"],
    ["https://github.com/vercel/next.js/issues/74123", "not_a_pull_request"],
    ["https://github.com/vercel/next.js/pulls", "not_a_pull_request"],
    ["https://github.com/vercel/next.js", "not_a_pull_request"],
    ["https://github.com/vercel", "not_a_pull_request"],
    ["https://github.com/vercel/next.js/pull/74123/blame", "not_a_pull_request"],
    ["https://github.com/vercel/next.js/pull", "missing_number"],
    ["https://github.com/vercel/next.js/pull/", "missing_number"],
    ["https://github.com/vercel/next.js/pull/?x=1", "missing_number"],
    ["https://github.com/vercel/next.js/pull/abc", "invalid_number"],
    ["https://github.com/vercel/next.js/pull/12abc", "invalid_number"],
    ["https://github.com/vercel/next.js/pull/-3", "invalid_number"],
    ["https://github.com/vercel/next.js/pull/0", "invalid_number"],
    ["https://github.com/vercel/next.js/pull/1.5", "invalid_number"],
    ["https://github.com/vercel/next.js/pull/99999999999999999999", "invalid_number"],
  ])("rejects %j as %s", (input, code) => {
    const result = parsePrUrl(input);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.code).toBe(code);
    // Friendly: a full sentence with an example, no stack trace or internals.
    expect(result.error.message).toMatch(/^[A-Z].*\.$/);
    expect(result.error.message).not.toMatch(/Error|undefined|TypeError/);
  });

  it("builds the canonical URL back from a ref", () => {
    expect(prUrl(ref)).toBe("https://github.com/vercel/next.js/pull/74123");
  });
});
