import { fileURLToPath } from "node:url";
import { configDefaults, defineConfig } from "vitest/config";

const root = fileURLToPath(new URL("./", import.meta.url));

export default defineConfig({
  resolve: {
    alias: [
      { find: /^@\//, replacement: root },
      // `server-only` throws outside a React Server bundle; tests run server code in plain Node.
      { find: /^server-only$/, replacement: fileURLToPath(new URL("./node_modules/server-only/empty.js", import.meta.url)) },
    ],
  },
  // tsconfig says `jsx: "preserve"` (Next compiles JSX itself); tests need esbuild to compile it.
  esbuild: { jsx: "automatic" },
  test: {
    // Node by default. Component tests opt into the DOM with a `// @vitest-environment jsdom` docblock.
    environment: "node",
    include: ["**/*.test.{ts,tsx}"],
    exclude: [...configDefaults.exclude, ".next/**"],
  },
});
