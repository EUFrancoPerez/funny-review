import { describe, expect, it } from "vitest";
import { buildHunks, parseHunkHeader, splitPatch } from "./hunks";

const PATCH = [
  "@@ -1,3 +1,4 @@",
  ' import { a } from "./a";',
  '+import { b } from "./b";',
  " ",
  " export const x = 1;",
  "@@ -10,6 +11,5 @@ export function foo() {",
  "   const y = 2;",
  "-  const z = 3;",
  "-  return y + z;",
  "+  return y;",
  " }",
  " ",
  " // end",
  "@@ -40 +39 @@ export const last = true;",
  "-export const version = 1;",
  "+export const version = 2;",
  "\\ No newline at end of file",
].join("\n");

describe("parseHunkHeader", () => {
  it("reads all four numbers", () => {
    expect(parseHunkHeader("@@ -10,6 +11,5 @@ export function foo() {")).toEqual({
      oldStart: 10,
      oldLines: 6,
      newStart: 11,
      newLines: 5,
    });
  });

  it("defaults a missing count to 1", () => {
    expect(parseHunkHeader("@@ -40 +39 @@")).toEqual({ oldStart: 40, oldLines: 1, newStart: 39, newLines: 1 });
  });

  it("reads a new file's header", () => {
    expect(parseHunkHeader("@@ -0,0 +1,12 @@")).toEqual({ oldStart: 0, oldLines: 0, newStart: 1, newLines: 12 });
  });

  it("returns null for anything else", () => {
    expect(parseHunkHeader("@@ nope @@")).toBeNull();
    expect(parseHunkHeader("+@@ -1,2 +1,2 @@")).toBeNull();
  });
});

describe("splitPatch", () => {
  const hunks = splitPatch("src/foo.ts", PATCH);

  it("makes one hunk per @@ block", () => {
    expect(hunks).toHaveLength(3);
    expect(hunks.map((h) => h.file)).toEqual(["src/foo.ts", "src/foo.ts", "src/foo.ts"]);
  });

  it("carries each block's header and line ranges", () => {
    expect(hunks.map(({ header, oldStart, oldLines, newStart, newLines }) => ({ header, oldStart, oldLines, newStart, newLines }))).toEqual([
      { header: "@@ -1,3 +1,4 @@", oldStart: 1, oldLines: 3, newStart: 1, newLines: 4 },
      { header: "@@ -10,6 +11,5 @@ export function foo() {", oldStart: 10, oldLines: 6, newStart: 11, newLines: 5 },
      { header: "@@ -40 +39 @@ export const last = true;", oldStart: 40, oldLines: 1, newStart: 39, newLines: 1 },
    ]);
  });

  it("counts additions and deletions per hunk", () => {
    expect(hunks.map((h) => [h.additions, h.deletions])).toEqual([
      [1, 0],
      [1, 2],
      [1, 1],
    ]);
  });

  it("keeps each hunk's text as an exact slice of the patch, @@ line included", () => {
    for (const h of hunks) {
      expect(h.text.startsWith(h.header)).toBe(true);
      expect(PATCH.includes(h.text)).toBe(true);
    }
    expect(hunks[2]!.text).toContain("\\ No newline at end of file");
    expect(hunks.map((h) => h.text).join("\n")).toBe(PATCH);
  });

  it("keeps CRLF patches byte-identical", () => {
    const crlf = PATCH.replaceAll("\n", "\r\n");
    const split = splitPatch("src/foo.ts", crlf);
    expect(split).toHaveLength(3);
    expect(split.map((h) => h.text).join("\n")).toBe(crlf);
    expect(split.map((h) => h.header)).toEqual(hunks.map((h) => h.header));
    expect(split.map((h) => [h.additions, h.deletions])).toEqual([
      [1, 0],
      [1, 2],
      [1, 1],
    ]);
  });

  it("keeps a CRLF file's \\r on every hunk's last line, as GitHub sends it", () => {
    // Git ends patch lines with \n. A CRLF file's lines carry their own \r; the @@ lines don't.
    const patch = ["@@ -1,2 +1,3 @@", " a\r", "+b\r", " c\r", "@@ -20,2 +21,2 @@", "-d\r", "+e\r"].join("\n");
    const split = splitPatch("win.txt", patch);
    expect(split.map((h) => h.text)).toEqual(["@@ -1,2 +1,3 @@\n a\r\n+b\r\n c\r", "@@ -20,2 +21,2 @@\n-d\r\n+e\r"]);
    expect(split.map((h) => h.text).join("\n")).toBe(patch);
  });

  it("rebuilds a patch with mixed line endings exactly", () => {
    const patch = ["@@ -1 +1 @@", "-x\r", "+x", "@@ -9 +9 @@\r", "-y", "+y\r"].join("\n");
    const split = splitPatch("mixed.txt", patch);
    expect(split.map((h) => h.header)).toEqual(["@@ -1 +1 @@", "@@ -9 +9 @@"]);
    expect(split.map((h) => h.text).join("\n")).toBe(patch);
  });

  it("doesn't treat '@@' inside changed lines as a header", () => {
    const patch = ["@@ -1,2 +1,3 @@", " model A {", "+  @@index([b])", " }"].join("\n");
    const split = splitPatch("schema.prisma", patch);
    expect(split).toHaveLength(1);
    expect(split[0]!.additions).toBe(1);
  });

  it("returns no hunks without a patch", () => {
    expect(splitPatch("logo.png", undefined)).toEqual([]);
    expect(splitPatch("logo.png", null)).toEqual([]);
    expect(splitPatch("logo.png", "")).toEqual([]);
    expect(splitPatch("weird.txt", "Binary files differ")).toEqual([]);
  });
});

describe("buildHunks", () => {
  const files = [
    { path: "a.ts", patch: PATCH },
    { path: "image.png" },
    { path: "b.ts", patch: "@@ -0,0 +1,2 @@\n+export const b = 1;\n+export const c = 2;" },
  ];

  it("numbers hunks H1..Hn in file order, then patch order", () => {
    const hunks = buildHunks(files);
    expect(hunks.map((h) => `${h.id}:${h.file}:${h.oldStart}`)).toEqual([
      "H1:a.ts:1",
      "H2:a.ts:10",
      "H3:a.ts:40",
      "H4:b.ts:0",
    ]);
  });

  it("is deterministic across runs", () => {
    expect(buildHunks(files)).toEqual(buildHunks(structuredClone(files)));
  });
});
