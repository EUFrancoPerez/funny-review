import { describe, expect, it } from "vitest";
import { DEFAULT_REVIEW_POSTS_PER_DAY, isRepoAllowed, reviewPostRepos, reviewPostsPerDay } from "./gate";

describe("REVIEW_POST_REPOS", () => {
  it("is empty by default, so posting is off everywhere", () => {
    expect(reviewPostRepos({}).size).toBe(0);
    expect(isRepoAllowed({ owner: "brewly", repo: "brewly-web" }, {})).toBe(false);
    expect(isRepoAllowed({ owner: "brewly", repo: "brewly-web" }, { REVIEW_POST_REPOS: "  " })).toBe(false);
  });

  it("reads comma-separated owner/repo entries, case-insensitively", () => {
    const env = { REVIEW_POST_REPOS: " Brewly/Brewly-Web ,acme/shop.js,,  junk, a/b/c, /nope" };
    expect([...reviewPostRepos(env)]).toEqual(["brewly/brewly-web", "acme/shop.js"]);
    expect(isRepoAllowed({ owner: "BREWLY", repo: "brewly-web" }, env)).toBe(true);
    expect(isRepoAllowed({ owner: "acme", repo: "shop" }, env)).toBe(false);
  });
});

describe("REVIEW_POSTS_PER_DAY", () => {
  it("defaults to 10 and accepts whole numbers, 0 included", () => {
    expect(DEFAULT_REVIEW_POSTS_PER_DAY).toBe(10);
    expect(reviewPostsPerDay({})).toBe(10);
    expect(reviewPostsPerDay({ REVIEW_POSTS_PER_DAY: "3" })).toBe(3);
    expect(reviewPostsPerDay({ REVIEW_POSTS_PER_DAY: "0" })).toBe(0);
    expect(reviewPostsPerDay({ REVIEW_POSTS_PER_DAY: "many" })).toBe(10);
    expect(reviewPostsPerDay({ REVIEW_POSTS_PER_DAY: "-1" })).toBe(10);
  });
});
