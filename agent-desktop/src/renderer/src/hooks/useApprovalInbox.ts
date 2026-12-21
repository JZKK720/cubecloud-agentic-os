import { useCallback, useEffect, useRef, useState } from "react";

export interface ApprovalInboxEntry {
  id: string;
  sessionId: string;
  toolName: string;
  command: string;
  reason: string;
  status: string;
  createdAt: number;
  resolvedAt: number | null;
  timeoutMs?: number;
}

interface ApprovalInboxState {
  entries: ApprovalInboxEntry[];
  pendingCount: number;
  refresh: () => Promise<ApprovalInboxEntry[] | null>;
}

export function countPendingApprovals(
  entries: ReadonlyArray<ApprovalInboxEntry>,
): number {
  return entries.filter((entry) => entry.status === "pending").length;
}

/**
 * Single polling loop for the shell's approval inbox. Both the sidebar badge
 * and the chat header read from this state so they cannot drift apart.
 */
export function useApprovalInbox(intervalMs = 5_000): ApprovalInboxState {
  const [entries, setEntries] = useState<ApprovalInboxEntry[]>([]);
  // Poll and manual refresh share a sequence so a slow poll cannot overwrite
  // the verdict a refresh just fetched.
  const requestSeq = useRef(0);

  const refresh = useCallback(async (): Promise<ApprovalInboxEntry[] | null> => {
    const seq = ++requestSeq.current;
    try {
      const next = await window.hermesAPI.approvalList(false);
      const list = Array.isArray(next) ? next : [];
      if (seq === requestSeq.current) setEntries(list);
      return list;
    } catch {
      // IPC may be unavailable in tests or before the main process boots.
      return null;
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    const poll = async (): Promise<void> => {
      const seq = ++requestSeq.current;
      try {
        const next = await window.hermesAPI.approvalList(false);
        if (!cancelled && seq === requestSeq.current) {
          setEntries(Array.isArray(next) ? next : []);
        }
      } catch {
        // Keep the previous snapshot on transient IPC failure.
      }
    };
    void poll();
    const timer = window.setInterval(() => void poll(), intervalMs);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [intervalMs]);

  return {
    entries,
    pendingCount: countPendingApprovals(entries),
    refresh,
  };
}
