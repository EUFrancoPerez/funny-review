// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readStoredVerdicts, useVerdicts, VerdictsProvider, verdictsStorageKey, type VerdictsApi } from "./verdicts";

const REPLAY_ID = "brewly/brewly-web#482@9f3c2a7";

let api: VerdictsApi;
function Probe() {
  api = useVerdicts();
  return <pre data-testid="state">{JSON.stringify(api.verdicts)}</pre>;
}

const state = () => JSON.parse(screen.getByTestId("state").textContent ?? "{}");

beforeEach(() => sessionStorage.clear());
afterEach(cleanup);

describe("VerdictsProvider / useVerdicts", () => {
  it("approves, rejects with a reason, and clears", () => {
    render(
      <VerdictsProvider replayId={REPLAY_ID}>
        <Probe />
      </VerdictsProvider>,
    );

    act(() => api.approve("c1"));
    act(() => api.reject("c4", "  Retries   charge twice  "));
    expect(state()).toEqual({ c1: { status: "approved" }, c4: { status: "rejected", reason: "Retries charge twice" } });

    act(() => api.clear("c1"));
    expect(state()).toEqual({ c4: { status: "rejected", reason: "Retries charge twice" } });
  });

  it("ignores a rejection without a reason", () => {
    render(
      <VerdictsProvider replayId={REPLAY_ID}>
        <Probe />
      </VerdictsProvider>,
    );
    act(() => api.reject("c2", "   "));
    expect(state()).toEqual({});
  });

  it("persists to sessionStorage per replay and restores after a remount", () => {
    const { unmount } = render(
      <VerdictsProvider replayId={REPLAY_ID}>
        <Probe />
      </VerdictsProvider>,
    );
    act(() => api.reject("c4", "Double charge"));
    expect(JSON.parse(sessionStorage.getItem(verdictsStorageKey(REPLAY_ID))!)).toEqual({
      c4: { status: "rejected", reason: "Double charge" },
    });
    unmount();

    render(
      <VerdictsProvider replayId={REPLAY_ID}>
        <Probe />
      </VerdictsProvider>,
    );
    expect(state()).toEqual({ c4: { status: "rejected", reason: "Double charge" } });
    expect(readStoredVerdicts("another/replay#1@abc1234")).toEqual({});
  });

  it("drops malformed stored entries", () => {
    sessionStorage.setItem(
      verdictsStorageKey(REPLAY_ID),
      JSON.stringify({ c1: { status: "approved" }, c2: { status: "rejected" }, c3: "yes", c4: { status: "maybe" } }),
    );
    expect(readStoredVerdicts(REPLAY_ID)).toEqual({ c1: { status: "approved" } });

    sessionStorage.setItem(verdictsStorageKey(REPLAY_ID), "{not json");
    expect(readStoredVerdicts(REPLAY_ID)).toEqual({});
  });

  it("throws a clear error outside the provider", () => {
    const quiet = console.error;
    console.error = () => {};
    try {
      expect(() => render(<Probe />)).toThrow(/VerdictsProvider/);
    } finally {
      console.error = quiet;
    }
  });
});
