// 按已保存的科研活动展示用量，缩减预算时核对任务版本并使旧计划失效。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import { invalidatePlan } from "../research/recovery.js";
import { json, type RouteResult } from "../routes.js";
import { BudgetBlocked, parseBudget } from "../runtime/budget.js";
import { listLimits, readBudget, setLimits } from "../runtime/storage/budget.js";
import { listProfiles } from "../runtime/storage/profiles.js";
import { getTaskContext } from "./task-context.js";
import type { TaskState } from "./types.js";

function problem(code: string, status: number, message: string) {
  return json({ error: { code, message, retryable: false } }, status);
}

function validReduction(body: Record<string, unknown>) {
  return body?.action === "reduce" && Object.keys(body).length === 3 && Number.isSafeInteger(body.expectedVersion)
    && typeof body.decisionBudget === "number" && Number.isFinite(body.decisionBudget) && body.decisionBudget > 0;
}

function hasUnfinishedAction(task: TaskState) {
  const state = task.autonomy;
  return task.status !== "waiting_input" || state?.phase !== "PAUSED" || state.approvalId || state.jobId
    || state.modelActivities?.some(row => row.status === "running");
}

function reduce(task: TaskState, body: Record<string, unknown>) {
  if (!validReduction(body)) return problem("invalid_budget", 400, "请提供有效的决策预算与版本");
  const from = task.autonomy?.decision?.budget.limit;
  const to = Number(body.decisionBudget);
  const previousVersion = task.runtime?.version;
  if (!from || to >= from || !previousVersion || previousVersion !== body.expectedVersion || hasUnfinishedAction(task)) {
    return problem("budget_conflict", 409, "请先暂停任务，核对最新版本并降低原预算");
  }
  getTaskContext().store.update(task.id, current => {
    const state = current.autonomy!;
    const change = { from, to, previousVersion, occurredAt: new Date().toISOString() };
    const budget = state.budget ??= {};
    (budget.changes ??= []).push(change);
    const decision = state.decision!;
    decision.budget.limit = to;
    decision.horizon = [];
    delete decision.selectedId;
    delete state.authorizedPlan;
    invalidatePlan(state);
    state.reason = "预算已下调，继续后按新余额重新规划";
    current.currentAction = state.reason;
  });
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

export function budgetRequest(method: string, taskId: string | undefined, body: Record<string, unknown>): RouteResult {
  const { store } = getTaskContext();
  if (taskId === undefined) return sharedBudget(method, body);
  const task = store.get(taskId);
  if (!task?.runtime || !task.autonomy) return problem("budget_not_found", 404, "未找到受支持的科研任务");
  if (method === "POST") {
    const denied = reduce(task, body);
    if (denied) return denied;
  } else if (method !== "GET") return problem("invalid_budget", 400, "不支持此操作");
  return json({ ...readBudget(store.checkpoints, task), version: task.runtime.version });
}
