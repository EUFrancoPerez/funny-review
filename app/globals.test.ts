import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { compile } from "tailwindcss";
import { describe, expect, it } from "vitest";

const appDir = fileURLToPath(new URL("./", import.meta.url));
const tailwindDir = fileURLToPath(new URL("../node_modules/tailwindcss/", import.meta.url));

/** Compiles app/globals.css with Tailwind and returns the CSS generated for `candidates`. */
async function buildGlobals(candidates: string[]): Promise<string> {
  const css = await readFile(resolve(appDir, "globals.css"), "utf8");
  const compiler = await compile(css, {
    base: appDir,
    loadStylesheet: async (id, base) => {
      const path = id === "tailwindcss" ? resolve(tailwindDir, "index.css") : resolve(base, id);
      return { path, base: dirname(path), content: await readFile(path, "utf8") };
    },
  });
  return compiler.build(candidates);
}

describe("app/globals.css", () => {
  it("ties dark: utilities to the .dark class on <html>, not to the OS setting", async () => {
    const out = await buildGlobals(["dark:bg-ink"]);
    expect(out).toContain("&:where(.dark, .dark *)");
    expect(out).not.toContain("prefers-color-scheme");
  });
});
