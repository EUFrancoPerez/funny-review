import { describe, expect, it } from "vitest";
import { ReplaySchema } from "@/lib/replay/schema";
import demo from "@/fixtures/replay-demo.json";
import { chapterFileGroups, parseHunkText } from "./diff";

const replay = ReplaySchema.parse(demo);

describe("parseHunkText", () => {
  it("numbers old and new lines from the @@ header", () => {
    const text = ["@@ -10,4 +20,5 @@ fn()", " keep", "-old", "+new", "+added", " tail"].join("\n");
    const { header, rows } = parseHunkText(text);

    expect(header).toBe("@@ -10,4 +20,5 @@ fn()");
    expect(rows.map((r) => [r.kind, r.oldNo, r.newNo])).toEqual([
      ["context", 10, 20],
      ["del", 11, null],
      ["add", null, 21],
      ["add", null, 22],
      ["context", 12, 23],
    ]);
  });

  it("starts a new file at line 1 and keeps each raw line, prefix included", () => {
    const { rows } = parseHunkText("@@ -0,0 +1,2 @@\n+a\n+  b");
    expect(rows).toEqual([
      { kind: "add", text: "+a", oldNo: null, newNo: 1 },
      { kind: "add", text: "+  b", oldNo: null, newNo: 2 },
    ]);
  });

  it("treats '\\ No newline at end of file' as an unnumbered meta row", () => {
    const { rows } = parseHunkText("@@ -1 +1 @@\n-a\n\\ No newline at end of file\n+b\n\\ No newline at end of file");
    expect(rows.map((r) => [r.kind, r.oldNo, r.newNo])).toEqual([
      ["del", 1, null],
      ["meta", null, null],
      ["add", null, 1],
      ["meta", null, null],
    ]);
  });

  it("drops CRLF carriage returns, including the last line's", () => {
    const { header, rows } = parseHunkText("@@ -1,2 +1,2 @@ x\r\n-a\r\n+b\r");
    expect(header).toBe("@@ -1,2 +1,2 @@ x");
    expect(rows.map((r) => r.text)).toEqual(["-a", "+b"]);
  });

  it("rebuilds every fixture hunk's text exactly", () => {
    for (const hunk of replay.hunks) {
      const { header, rows } = parseHunkText(hunk.text);
      expect([header, ...rows.map((r) => r.text)].join("\n"), hunk.id).toBe(hunk.text);
      expect(rows.filter((r) => r.kind === "add")).toHaveLength(hunk.additions);
      expect(rows.filter((r) => r.kind === "del")).toHaveLength(hunk.deletions);
    }
  });
});

describe("chapterFileGroups", () => {
  it("returns only the chapter's hunks, files in the chapter's build order", () => {
    const c1 = replay.chapters[0]!; // hunkIds H17 (schema.prisma), H16 (migration.sql), H14 (types.ts)
    const groups = chapterFileGroups(replay, c1);

    expect(groups.map((g) => g.path)).toEqual([
      "prisma/schema.prisma",
      "prisma/migrations/20261201093000_coffee_subscriptions/migration.sql",
      "lib/subscriptions/types.ts",
    ]);
    expect(groups.flatMap((g) => g.hunks.map((h) => h.id))).toEqual(["H17", "H16", "H14"]);
    expect(groups[0]!.file?.status).toBe("modified");
    expect(groups[0]).toMatchObject({ additions: 24, deletions: 0 });
  });

  it("keeps a file's hunks in patch order, skipping unknown and repeated ids", () => {
    const groups = chapterFileGroups(replay, { hunkIds: ["H6", "H404", "H5", "H6"] });
    expect(groups).toHaveLength(1);
    expect(groups[0]!.path).toBe("lib/payments/client.ts");
    expect(groups[0]!.hunks.map((h) => h.id)).toEqual(["H5", "H6"]);
    expect(groups[0]).toMatchObject({ additions: 28, deletions: 12 });
  });
});
