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
    // Blank out the shell's deploy settings: code that reads process.env (demo mode, the Upstash
    // store, the share URL) must behave like a local run in every test, on CI and in Vercel builds.
    env: {
      VERCEL_ENV: "",
      VERCEL_PROJECT_PRODUCTION_URL: "",
      SITE_URL: "",
      FUNNY_REVIEW_DEMO_MODE: "",
      UPSTASH_REDIS_REST_URL: "",
      UPSTASH_REDIS_REST_TOKEN: "",
      KV_REST_API_URL: "",
      KV_REST_API_TOKEN: "",
      // Review posting (WO5) is off unless a test turns it on.
      REVIEW_POST_REPOS: "",
      REVIEW_POSTS_PER_DAY: "",
    },
  },
});
