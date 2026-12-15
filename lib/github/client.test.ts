import { beforeEach, describe, expect, it, vi } from "vitest";

const { execFileSync } = vi.hoisted(() => ({ execFileSync: vi.fn() }));
vi.mock("node:child_process", () => ({ execFileSync }));

/** Fresh module per test: the `gh auth token` result is cached at module level. */
async function loadClient() {
  vi.resetModules();
  return import("./client");
}

describe("resolveGithubToken", () => {
  beforeEach(() => {
    execFileSync.mockReset();
  });

  it("prefers GITHUB_TOKEN and never shells out", async () => {
    const { resolveGithubToken } = await loadClient();
    expect(resolveGithubToken({ GITHUB_TOKEN: " ghp_env ", NODE_ENV: "development" })).toBe("ghp_env");
    expect(execFileSync).not.toHaveBeenCalled();
  });

  it("falls back to `gh auth token` outside production, once per process", async () => {
    execFileSync.mockReturnValue("gho_cli\n");
    const { resolveGithubToken } = await loadClient();
    const env = { NODE_ENV: "development" } as NodeJS.ProcessEnv;

    expect(resolveGithubToken(env)).toBe("gho_cli");
    expect(resolveGithubToken(env)).toBe("gho_cli");
    expect(execFileSync).toHaveBeenCalledTimes(1);
    expect(execFileSync).toHaveBeenCalledWith("gh", ["auth", "token"], expect.any(Object));
  });

  it("ignores a failing gh CLI", async () => {
    execFileSync.mockImplementation(() => {
      throw new Error("gh: not found");
    });
    const { resolveGithubToken } = await loadClient();
    expect(resolveGithubToken({ NODE_ENV: "test" } as NodeJS.ProcessEnv)).toBeUndefined();
  });

  it("never uses the gh CLI in production", async () => {
    const { resolveGithubToken } = await loadClient();
    expect(resolveGithubToken({ NODE_ENV: "production" } as NodeJS.ProcessEnv)).toBeUndefined();
    expect(execFileSync).not.toHaveBeenCalled();
  });
});
