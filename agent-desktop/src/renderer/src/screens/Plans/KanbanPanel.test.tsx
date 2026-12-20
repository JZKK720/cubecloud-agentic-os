import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../components/useI18n", () => ({
  useI18n: () => ({
    t: (key: string) => key,
    locale: "en",
    setLocale: () => {},
  }),
}));

import KanbanPanel from "./KanbanPanel";

function installApi(overrides: Record<string, unknown> = {}) {
  const api = {
    kanbanListBoards: vi.fn().mockResolvedValue({
      success: true,
      data: [{ slug: "default", name: "Default", current: true }],
    }),
    kanbanCurrentBoard: vi.fn().mockResolvedValue({ success: true, data: "default" }),
    kanbanListTasks: vi.fn().mockResolvedValue({
      success: true,
      data: [
        { id: "t1", title: "First task", status: "ready", assignee: "alice" },
      ],
    }),
    kanbanCreateTask: vi.fn().mockResolvedValue({ success: true, data: { id: "t2" } }),
    kanbanCompleteTask: vi.fn().mockResolvedValue({ success: true }),
    kanbanBlockTask: vi.fn().mockResolvedValue({ success: true }),
    ...overrides,
  };
  Object.defineProperty(window, "hermesAPI", {
    configurable: true,
    value: api,
  });
  return api;
}

describe("KanbanPanel", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("loads and renders boards and tasks from the kanban IPC", async () => {
    installApi();
    render(<KanbanPanel profile="default" visible />);
    await waitFor(() => expect(screen.getByText("First task")).toBeInTheDocument());
    expect(screen.getByTestId("plans-kanban")).toBeInTheDocument();
  });

  it("creates a task through kanbanCreateTask", async () => {
    const api = installApi();
    render(<KanbanPanel profile="default" visible />);
    await waitFor(() => expect(api.kanbanListTasks).toHaveBeenCalled());

    const input = screen.getByPlaceholderText("plans.kanban.placeholder");
    fireEvent.change(input, { target: { value: "New task" } });
    fireEvent.click(screen.getByText("plans.kanban.add"));

    await waitFor(() =>
      expect(api.kanbanCreateTask).toHaveBeenCalledWith({ title: "New task" }, "default"),
    );
  });
});
