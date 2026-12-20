// KanbanPanel.tsx — the Kanban task board (restored).
//
// The board UI was deleted in `40f487e` and its replacement (moo-tasks) was
// retired in `7bbe284`; a later merge resurrected the moo-tasks sidecar with no
// UI at all, so no board was reachable anywhere. The backend never went away:
// `src/main/kanban.ts` wraps the `hermes kanban` CLI, which is still shipped and
// still works. This panel exposes that backend again: boards, tasks, and the
// create/complete/block actions Plans dispatch already uses.
//
// Cubecloud original work (2026). Distributed under the repo's dual license
// per `LICENSE`; see `BRANDING_AND_LICENSE.md` for provenance.

import { useCallback, useEffect, useState } from "react";
import { useI18n } from "../../components/useI18n";

interface KanbanBoardShape {
  slug: string;
  name?: string;
  current?: boolean;
}

interface KanbanTaskShape {
  id: string;
  title: string;
  status?: string;
  assignee?: string | null;
  priority?: number;
}

interface KanbanResultShape<T> {
  success: boolean;
  data?: T;
  error?: string;
}

interface KanbanPanelProps {
  profile?: string;
  visible?: boolean;
}

const STATUS_TABS = ["ready", "running", "review", "done"] as const;

function KanbanPanel({
  profile,
  visible = true,
}: KanbanPanelProps): React.JSX.Element {
  const { t } = useI18n();
  const [boards, setBoards] = useState<KanbanBoardShape[]>([]);
  const [current, setCurrent] = useState<string>("");
  const [tasks, setTasks] = useState<KanbanTaskShape[]>([]);
  const [status, setStatus] = useState<string>("ready");
  const [newTitle, setNewTitle] = useState("");
  const [error, setError] = useState<string>("");
  const [busy, setBusy] = useState(false);

  const reload = useCallback(async (): Promise<void> => {
    try {
      const api = window.hermesAPI as unknown as {
        kanbanListBoards?: (
          includeArchived?: boolean,
          profile?: string,
        ) => Promise<KanbanResultShape<KanbanBoardShape[]>>;
        kanbanCurrentBoard?: (
          profile?: string,
        ) => Promise<KanbanResultShape<string>>;
        kanbanListTasks?: (opts?: {
          status?: string;
          profile?: string;
        }) => Promise<KanbanResultShape<KanbanTaskShape[]>>;
      };
      const b = await api.kanbanListBoards?.(false, profile);
      if (b?.success && Array.isArray(b.data)) setBoards(b.data);
      const c = await api.kanbanCurrentBoard?.(profile);
      if (c?.success && typeof c.data === "string") setCurrent(c.data);
      const tk = await api.kanbanListTasks?.({ status, profile });
      if (tk?.success && Array.isArray(tk.data)) setTasks(tk.data);
      setError("");
    } catch (err) {
      setError((err as Error).message?.slice(0, 200) || "load failed");
    }
  }, [profile, status]);

  useEffect(() => {
    if (visible) void reload();
  }, [reload, visible]);

  async function handleCreate(): Promise<void> {
    const title = newTitle.trim();
    if (!title) return;
    setBusy(true);
    try {
      const api = window.hermesAPI as unknown as {
        kanbanCreateTask: (
          input: { title: string },
          profile?: string,
        ) => Promise<KanbanResultShape<{ id: string }>>;
      };
      const res = await api.kanbanCreateTask({ title }, profile);
      if (!res?.success) {
        setError(res?.error ?? "create failed");
      } else {
        setNewTitle("");
        await reload();
      }
    } catch (err) {
      setError((err as Error).message?.slice(0, 200) || "create failed");
    } finally {
      setBusy(false);
    }
  }

  async function handleComplete(taskId: string): Promise<void> {
    setBusy(true);
    try {
      const api = window.hermesAPI as unknown as {
        kanbanCompleteTask?: (
          taskId: string,
          result?: string,
          profile?: string,
        ) => Promise<KanbanResultShape<void>>;
      };
      await api.kanbanCompleteTask?.(taskId, undefined, profile);
      await reload();
    } finally {
      setBusy(false);
    }
  }

  async function handleBlock(taskId: string): Promise<void> {
    setBusy(true);
    try {
      const api = window.hermesAPI as unknown as {
        kanbanBlockTask?: (
          taskId: string,
          reason?: string,
          profile?: string,
        ) => Promise<KanbanResultShape<void>>;
      };
      await api.kanbanBlockTask?.(taskId, undefined, profile);
      await reload();
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="plans-kanban" data-testid="plans-kanban">
      <div className="plans-kanban-head">
        <h2 className="plans-section-title">
          {t("plans.kanban.title")}
          {current ? ` · ${current}` : ""}
        </h2>
        <div className="plans-kanban-tabs">
          {STATUS_TABS.map((s) => (
            <button
              key={s}
              type="button"
              className={`plans-kanban-tab ${status === s ? "active" : ""}`}
              onClick={() => setStatus(s)}
            >
              {s}
            </button>
          ))}
        </div>
      </div>

      {boards.length > 0 && (
        <p className="plans-kanban-boards">
          {boards.map((b) => b.slug).join(" · ")}
        </p>
      )}

      <div className="plans-kanban-compose">
        <input
          type="text"
          className="plans-title-input"
          placeholder={t("plans.kanban.placeholder")}
          value={newTitle}
          onChange={(e) => setNewTitle(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") void handleCreate();
          }}
        />
        <button
          type="button"
          className="plans-parse"
          onClick={() => void handleCreate()}
          disabled={busy || !newTitle.trim()}
        >
          {t("plans.kanban.add")}
        </button>
      </div>

      {error && <p className="plans-error-inline">{error}</p>}

      {tasks.length === 0 ? (
        <p className="plans-empty">{t("plans.kanban.empty")}</p>
      ) : (
        <ul className="plans-kanban-tasks">
          {tasks.map((task) => (
            <li key={task.id} className="plans-kanban-task">
              <span className="plans-kanban-task-title">{task.title}</span>
              <span className="plans-kanban-task-meta">
                {task.assignee ?? "unassigned"}
              </span>
              <span className="plans-kanban-task-actions">
                <button
                  type="button"
                  onClick={() => void handleComplete(task.id)}
                  disabled={busy}
                >
                  {t("plans.kanban.complete")}
                </button>
                <button
                  type="button"
                  onClick={() => void handleBlock(task.id)}
                  disabled={busy}
                >
                  {t("plans.kanban.block")}
                </button>
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export default KanbanPanel;
