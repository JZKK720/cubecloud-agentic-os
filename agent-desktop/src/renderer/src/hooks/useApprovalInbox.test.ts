import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useApprovalInbox } from "./useApprovalInbox";

const approval = (id: string, status = "pending") => ({
  id,
  sessionId: "s1",
  toolName: "shell",
  command: "ls",
  reason: "test",
  status,
  createdAt: Date.now(),
  resolvedAt: null,
});

describe("useApprovalInbox", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("polls once and counts only pending entries", async () => {
    const list = vi
      .fn()
      .mockResolvedValue([
        approval("a1"),
        approval("a2", "resolved"),
        approval("a3"),
      ]);
    Object.defineProperty(window, "hermesAPI", {
      configurable: true,
      value: { approvalList: list },
    });

    const { result } = renderHook(() => useApprovalInbox(1000));
    await act(async () => {
      await Promise.resolve();
    });
    expect(result.current.entries).toHaveLength(3);
    expect(result.current.pendingCount).toBe(2);

    await act(async () => {
      vi.advanceTimersByTime(1000);
      await Promise.resolve();
    });
    expect(list).toHaveBeenCalledTimes(2);
  });

  it("refresh returns the latest list and ignores a slower poll response", async () => {
    let resolvePoll: (value: unknown[]) => void = () => {};
    const list = vi
      .fn()
      .mockImplementationOnce(
        () => new Promise((resolve) => (resolvePoll = resolve)),
      )
      .mockResolvedValueOnce([approval("a1", "resolved")])
      .mockResolvedValueOnce([approval("a2")]);
    Object.defineProperty(window, "hermesAPI", {
      configurable: true,
      value: { approvalList: list },
    });

    const { result } = renderHook(() => useApprovalInbox(1000));
    await act(async () => {
      await Promise.resolve();
    });

    await act(async () => {
      const refreshed = await result.current.refresh();
      expect(refreshed).toEqual([approval("a1", "resolved")]);
    });
    expect(result.current.pendingCount).toBe(0);

    await act(async () => {
      resolvePoll([approval("stale")]);
      await Promise.resolve();
    });
    // The older poll started before refresh, so its late response is ignored.
    expect(result.current.entries).toEqual([approval("a1", "resolved")]);

    await act(async () => {
      const refreshed = await result.current.refresh();
      expect(refreshed).toEqual([approval("a2")]);
    });
    expect(result.current.pendingCount).toBe(1);
  });
});
