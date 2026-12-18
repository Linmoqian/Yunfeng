// 当前会话先确认服务代次和任务快照，普通历史会话继续兼容原订阅。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import { loadCurrentTask, loadTask, loadTaskInterventions, subscribeTaskEvents, type TaskState, type TaskStreamEvent } from "../../../services/taskService";
import type { ApprovalInfo } from "../components/ConversationLog";
import { recoveryDelay } from "../../../services/recovery";

const subscribeWorkspace: typeof subscribeTaskEvents = (taskId, receive, connection, after) => {
  const notify = (revision?: number) => window.dispatchEvent(new CustomEvent("yunfeng:bio", { detail: { taskId, revision } }));
  return subscribeTaskEvents(taskId, event => {
    if (event.type === "bio_updated") notify((event.data as { revision?: number } | undefined)?.revision);
    receive(event);
  }, connected => {
    if (connected) notify();
    connection?.(connected);
  }, after);
};

interface Watch {
  approvals: (items: ApprovalInfo[]) => void;
  task: TaskState;
  signal: AbortSignal;
  receive: (event: TaskStreamEvent, initialSeq: number) => void;
  connection: (connected: boolean) => void;
  snapshot: (value: TaskState) => void;
  error: (text: string) => void;
}

export async function pending(task: TaskState, signal: AbortSignal) {
  const ids = task.runtime && new Set(task.pendingApprovalIds);
  if (ids?.size === 0) return [];
  const raw = await loadTaskInterventions(task.id, signal) as (Partial<ApprovalInfo> & { id: string })[];
  const result = new Map<string, ApprovalInfo>();
  for (const item of raw) {
    if (!item.id || item.status !== "pending") continue;
    if (ids && !ids.has(item.id)) continue;
    const { id, kind = "confirm", title = "审批", message = "", safeLabel, impact, options } = item;
    result.set(id, { requestId: id, kind, title, message, safeLabel, impact, options, status: "pending" });
  }
  return Array.from(result.values());
}

/** 连续检查点合并读取。完整状态事件已经赶上时无需重复拉取。 */
function follow(value: TaskState, signal: AbortSignal, receive: Watch["receive"], connected: Watch["connection"]) {
  let cursor = value.lastEventSeq;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let closed = false;
  let version = value.runtime!.version;
  async function refresh() {
    try {
      const next = await loadTask(value.id, signal);
      if (closed || signal.aborted || next.lastEventSeq < cursor) return;
      if (!sameRun(next.runtime) || next.id !== value.id) return connected(false);
      receive({ type: "task_updated", data: next, seq: next.lastEventSeq }, value.lastEventSeq);
    } catch { if (!closed && !signal.aborted) connected(false); }
  }
  function sameRun(runtime?: TaskState["runtime"]) {
    return runtime?.generation === value.serviceGeneration && runtime?.workflowId === value.runtime?.workflowId;
  }
  function checkpoint(runtime?: TaskState["runtime"]) {
    if (!sameRun(runtime)) return connected(false);
    clearTimeout(timer);
    version = runtime!.version;
    timer = setTimeout(refresh, 80);
  }
  const close = subscribeWorkspace(value.id, event => {
    if (event.taskId !== value.id || event.seq === undefined || event.seq <= cursor) return;
    cursor = event.seq;
    if (event.type === "runtime_checkpoint") return checkpoint(event.data as TaskState["runtime"]);
    if (event.type === "task_updated") {
      const next = event.data as Partial<TaskState>;
      if (next?.id && next.id !== value.id) return;
      if (next?.runtime && next.runtime.version >= version) clearTimeout(timer);
    }
    receive(event, value.lastEventSeq);
  }, connected, cursor);
  return () => { closed = true; clearTimeout(timer); close(); };
}

export function watchWorkspace({ task, signal, receive, connection, snapshot, error, approvals }: Watch) {
  if (!task.runtime) {
    void pending(task, signal).then(rows => { if (!signal.aborted && rows.length) approvals(rows); })
      .catch(() => { /* 旧会话保留原事件补发。 */ });
    return subscribeWorkspace(task.id, event => receive(event, task.lastEventSeq), connection, Math.max(0, task.lastEventSeq - 120));
  }
  let close: (() => void) | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let attempt = 0;
  function connected(online: boolean) {
    if (signal.aborted) return;
    connection(online);
    if (online) { attempt = 0; return; }
    close?.();
    clearTimeout(timer);
    timer = setTimeout(connect, recoveryDelay(attempt++));
  }
  async function connect() {
    try {
      const value = await loadCurrentTask(task, signal);
      const rows = await pending(value, signal);
      if (signal.aborted) return;
      approvals(rows);
      snapshot(value);
      close = follow(value, signal, receive, connected);
    } catch (failure) {
      if (!signal.aborted) error(failure instanceof Error ? failure.message : "无法核对当前任务");
    }
  }
  void connect();
  return () => { clearTimeout(timer); close?.(); };
}
