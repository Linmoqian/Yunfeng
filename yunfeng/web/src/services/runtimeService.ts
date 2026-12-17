// 从本机运行时读取与当前任务版本匹配的用量，写入不进入读取重试流程。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import { fetchRead } from "./recovery";
import { readJson, type TaskState } from "./taskService";

export interface Counter {
  used: number; reserved: number; unknown: number; remaining?: number; limit?: number;
}

export interface BudgetCounters {
  tokens: Counter; requests: Counter; experiments: Counter; retries: Counter; concurrency: Counter;
  activeMs: Counter; writeBytes: Counter;
}

export interface SharedBudget extends BudgetCounters {
  scope: "global" | "agent"; agentId?: string; version: number;
}

export interface RuntimeBudget extends BudgetCounters {
  taskId: string; version: number; shared?: SharedBudget[];
  money: { status: string; unknownAttempts: number }; deadline?: string;
}

export async function loadBudget(task: TaskState, signal: AbortSignal) {
  const path = "/api/runtime/tasks/" + encodeURIComponent(task.id) + "/budget";
  const budget = await readJson<RuntimeBudget>(await fetchRead(path, { signal }));
  if (budget.taskId !== task.id || budget.version !== task.runtime?.version) {
    throw new Error("任务已更新，请核对最新用量");
  }
  const shared = budget.shared?.filter(row => row.scope === "global" || row.agentId === task.runtime?.agentId);
  return { ...budget, shared };
}

export interface RuntimeControl {
  id: string; scope: "task" | "agent" | "global" | "activity";
  taskId?: string; activityId?: string; agentId?: string;
  action: "takeover" | "emergency" | "cancel" | "disable" | "pause";
  status: "requesting" | "stopped" | "unknown" | "released";
  summary: string;
}

export interface ControlResult {
  control?: RuntimeControl;
  inFlight: { activityId: string; kind: string; status: "running" | "unknown" | "stopped" }[];
}

export async function postRuntime<T>(resource: string, body: object, signal?: AbortSignal) {
  const response = await fetch("/api/runtime/" + resource, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal,
  });
  return readJson<T>(response);
}

export interface ProjectAgent {
  id: string; name: string; source: "local_registration"; version: number;
  declarations: { kind: string; ref: string; version: number }[];
  availability: { kind: string; ref: string; status: "unverified" }[];
}

export async function availableAgents(cwd: string, signal: AbortSignal) {
  const data = await postRuntime<{ agents?: ProjectAgent[] }>("agents", { action: "available", cwd }, signal);
  return data.agents?.filter(row => row.source === "local_registration" && row.id && row.name) ?? [];
}
