/* 识别旧版本首次认证失败且从未产生回复的任务，不把历史丢失当成空会话。
 * Created on 2026-10-28
 * @author: https://github.com/Linmoqian
 */
import type { TaskEvent, TaskState } from "./types.js";

/** 必须有首轮认证失败证据，且不能有回复、工具执行或上下文变更记录。 */
export function isUnwrittenTaskSession(task: TaskState, events: TaskEvent[]): boolean {
  if (task.source !== "task" || task.mode === "research") return false;
  const historyEvents = new Set(["message_delta", "thinking_delta", "message_completed", "tool_started",
    "tool_updated", "tool_finished", "context_updated", "compaction_started", "compaction_finished", "artifact_changed"]);
  if (events.some((event) => historyEvents.has(event.type))) return false;
  return events.some((event) => {
    if (event.type !== "run_failed" || !event.data || typeof event.data !== "object") return false;
    const data = event.data as { reason?: unknown; action?: unknown };
    return data.reason === "prompt_error" && typeof data.action === "string"
      && /No API key found|No models available|No model selected/i.test(data.action);
  });
}
