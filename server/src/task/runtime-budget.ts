// 按已保存的科研活动展示用量，缩减预算时核对任务版本并使旧计划失效。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import { json, type RouteResult } from "../routes.js";
import { BudgetBlocked, parseBudget } from "../runtime/budget.js";
import { applicableLimits, listLimits, readBudget, setLimits } from "../runtime/storage/budget.js";
import { listProfiles } from "../runtime/storage/profiles.js";
import { getTaskContext } from "./task-context.js";
import { adjustBudget } from "./runtime-budget-approval.js";
import type { TaskState } from "./types.js";

function problem(code: string, status: number, message: string) {
  return json({ error: { code, message, retryable: false } }, status);
}

function hasUnfinishedAction(task: TaskState) {
  const state = task.autonomy;
  return task.status !== "waiting_input" || state?.phase !== "PAUSED" || state.approvalId || state.jobId
    || state.modelActivities?.some(row => row.status === "running");
}

function target(body: Record<string, unknown>) {
  if (body?.action !== "limit" || !Number.isSafeInteger(body.expectedVersion)) return;
  if (body.scope === "global" && Object.keys(body).length === 4) return "global";
  if (body.scope !== "agent" || Object.keys(body).length !== 5) return;
  const id = body.agentId;
  if (id === "local") return id;
  return listProfiles(getTaskContext().store.checkpoints).find(profile => profile.id === id)?.id;
}

function sharedBudget(method: string, body: Record<string, unknown>) {
  const { store } = getTaskContext();
  if (method === "GET") return json(listLimits(store.checkpoints));
  const invalid = () => problem("invalid_budget", 400, "请核对共享预算的范围、限额与版本");
  const scope = method === "POST" && target(body);
  if (!scope) return invalid();
  try {
    const limits = parseBudget(body.limits);
    if (!limits || !Object.keys(limits).length || limits.money) return invalid();
    const result = setLimits(store.checkpoints, store.findAll(), scope, Number(body.expectedVersion), limits);
    return result ? json(result) : problem("budget_conflict", 409, "共享预算版本已变化或超出当前授权");
  } catch (error) {
    if (error instanceof BudgetBlocked) return invalid();
    throw error;
  }
}

export async function budgetRequest(method: string, taskId: string | undefined, body: Record<string, unknown>): Promise<RouteResult> {
  const { store } = getTaskContext();
  if (taskId === undefined) return sharedBudget(method, body);
  const task = store.get(taskId);
  if (!task?.runtime || !task.autonomy) return problem("budget_not_found", 404, "未找到受支持的科研任务");
  if (method === "POST") {
    const denied = await adjustBudget(task, body, Boolean(hasUnfinishedAction(task)));
    if (denied) return denied;
  } else if (method !== "GET") return problem("invalid_budget", 400, "不支持此操作");
  const proposal = task.autonomy.budget?.pending;
  const pending = proposal && task.pendingApprovalIds.includes(proposal.requestId) ? proposal : undefined;
  const shared = applicableLimits(store.checkpoints, task.runtime.agentId);
  return json({ ...readBudget(store.checkpoints, task), version: task.runtime.version, pending, shared });
}
