// 区分工作流、运行和主体身份，按业务事实记录期望与实际进度。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import { randomUUID } from "node:crypto";

export interface RuntimeProgress {
  schemaVersion: 1;
  business: "development" | "personal" | "team" | "research";
  agentId: string;
  goalId: string;
  workflowId: string;
  runId: string;
  version: number;
  generation: number;
  desired: "active" | "paused" | "stopped";
  actual: "running" | "waiting" | "approval" | "paused" | "completed" | "failed" | "archived" | "reconciling";
}

/** 每个显式工作流分配独立目标、编排与运行身份，保留原任务和会话 ID。 */
export function createProgress(business: RuntimeProgress["business"], agentId = "local"): RuntimeProgress {
  return {
    schemaVersion: 1, business, agentId, version: 0, generation: 0,
    goalId: randomUUID(), workflowId: randomUUID(), runId: randomUUID(),
    desired: "active", actual: "waiting",
  };
}

interface ObservedTask {
  status: "running" | "waiting_input" | "waiting_approval" | "failed" | "completed" | "archived";
  workflow?: { paused?: boolean };
  autonomy?: { phase: string };
}

function observed(task: ObservedTask): RuntimeProgress["actual"] {
  if (task.status === "archived" || task.status === "completed" || task.status === "failed") return task.status;
  if (task.workflow?.paused || task.autonomy?.phase === "PAUSED") return "paused";
  if (task.status === "waiting_approval") return "approval";
  if (task.status === "waiting_input" || task.autonomy?.phase === "WAITING") return "waiting";
  return "running";
}

/** 业务状态仍由编排器决定。版本在快照提交成功后推进一次。 */
export function nextProgress(task: ObservedTask, prior: RuntimeProgress, generation: number): RuntimeProgress {
  const actual = observed(task);
  const stopped = actual === "archived" || actual === "completed" || actual === "failed";
  const desired = stopped ? "stopped" : actual === "paused" ? "paused" : "active";
  return { ...prior, version: prior.version + 1, generation, desired, actual };
}
