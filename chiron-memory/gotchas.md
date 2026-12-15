# gotcha

A non-obvious pitfall or trap, learned the hard way.

## Vitest 3 pulls Vite 7, which needs Node 22.12+

**What:** `vitest@3` accepts `vite ^5 || ^6 || ^7`, so a plain install picks Vite 7, whose engines require Node `^20.19 || >=22.12`. Local Node is 22.9, so `vite@^6` is pinned as a direct devDependency.
**Why:** Without the pin, npm installs a Vite whose engines exclude the local Node, and the tests run on an unsupported toolchain.
**Where:** `package.json` devDependencies (`vite`), `vitest.config.mts`.
**Learned:** Keep `vite@6` until local Node is 22.12 or newer. The config is `.mts` because the package isn't `"type": "module"`, and a `.ts` config loads Vite's deprecated CJS API with a warning. `server-only` throws outside a React Server bundle, so the Vitest config aliases it to `server-only/empty.js`. The `eslint-visitor-keys@5` EBADENGINE warning from typescript-eslint on Node 22.9 is harmless.
