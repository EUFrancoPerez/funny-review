// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { postedReviewKey, readPostedReview, savePostedReview } from "./postedReview";

const ID = "brewly/brewly-web#482@9f3c2a71e4b85d06c1a7f29e3b4d58a6c0e1f7b2";
const REVIEW = { url: "https://github.com/brewly/brewly-web/pull/482#pullrequestreview-80", event: "REQUEST_CHANGES" as const };

beforeEach(() => sessionStorage.clear());
afterEach(() => vi.restoreAllMocks());

describe("posted review memory", () => {
  it("keeps the posted review per replay id in sessionStorage", () => {
    expect(readPostedReview(ID)).toBeNull();
    savePostedReview(ID, REVIEW);
    expect(JSON.parse(sessionStorage.getItem(postedReviewKey(ID))!)).toEqual(REVIEW);
    expect(readPostedReview(ID)).toEqual(REVIEW);
    expect(readPostedReview(`${ID}-other`)).toBeNull();
  });

  it("ignores junk in storage", () => {
    sessionStorage.setItem(postedReviewKey("junk"), "{not json");
    expect(readPostedReview("junk")).toBeNull();
    sessionStorage.setItem(postedReviewKey("odd"), JSON.stringify({ url: "javascript:alert(1)", event: "APPROVE" }));
    expect(readPostedReview("odd")).toBeNull();
  });

  it("remembers it for the page view when storage can't keep it", () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("QuotaExceededError", "QuotaExceededError");
    });
    savePostedReview("full", REVIEW);
    expect(sessionStorage.getItem(postedReviewKey("full"))).toBeNull();
    expect(readPostedReview("full")).toEqual(REVIEW);
  });
});
