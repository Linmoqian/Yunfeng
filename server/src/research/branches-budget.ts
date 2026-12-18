// 从父任务剩余额度中固定切出每支配额，共享账本仍按真实活动计量。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import { budgetSummary, checkReservation, countKeys, type BudgetPolicy, type CountKey } from "../runtime/budget.js";
import { JOB_TIMEOUT_MS, MODEL_TIMEOUT_MS } from "../runtime/budget-meter.js";
import type { TaskModelRef, TaskState } from "../task/types.js";
import type { Branch } from "./branches.js";

// 单个分支只写一个文件，另有一次整体验收，有限重试仍受所有上级限制。
const ceiling: Record<CountKey, number> = {
  requests: 6, experiments: 2, retries: 1, concurrency: 1, writeBytes: 65536,
  activeMs: 2 * JOB_TIMEOUT_MS + 6 * MODEL_TIMEOUT_MS, tokens: Number.MAX_SAFE_INTEGER,
};
const minimum: Record<CountKey, number> = {
  requests: 4, experiments: 2, retries: 0, concurrency: 1, writeBytes: 1,
  activeMs: JOB_TIMEOUT_MS + 1, tokens: 1,
};

function perModel(task: TaskState, ref: TaskModelRef) {
  const last = task.autonomy!.modelActivities?.filter(({ model }) =>
    model.provider === ref.provider && model.modelId === ref.modelId).at(-1);
  return last?.tokenCeiling ?? Infinity;
}

function coversTokens(task: TaskState, limit?: number) {
  if (limit === undefined) return true;
  const model = task.model!;
  // 一次选点、一次规划和两次反思，实际登记时还要重新核对当前模型的上界。
  return limit >= perModel(task, task.autonomy!.decisionModel ?? model) + 3 * perModel(task, model);
}

export function splitBudget(task: TaskState, proposals: Branch[]) {
  const state = task.autonomy!;
  const parent = structuredClone(state.budget ?? {});
  if (parent.period || parent.pending || !state.decision) return;
  const before = budgetSummary(task);
  checkReservation(before);
  const previous = state.decision.budget;
  const spent = Number(proposals.reduce((sum, row) => sum + row.decisionBudget, previous.spent).toFixed(6));
  if (spent > previous.limit) return;
  const child = allocateCounts(parent, before, proposals.length);
  if (child && coversTokens(task, child.tokens)) return { spent, parent, child };
}

function allocateCounts(parent: BudgetPolicy, before: ReturnType<typeof budgetSummary>, count: number) {
  const child: BudgetPolicy = {};
  if (parent.deadline) child.deadline = parent.deadline;
  for (const key of countKeys) {
    const remaining = before[key].remaining;
    if (key === "tokens" && remaining === undefined) continue;
    const available = remaining === undefined ? ceiling[key] : Math.floor(remaining / count);
    if (available < minimum[key]) return;
    const amount = Math.min(available, ceiling[key]);
    child[key] = amount;
    // 同一时间只会有子任务或已解除冻结的父任务运行，结束即可归还并发槽。
    if (parent[key] !== undefined && key !== "concurrency") parent[key] -= amount * count;
  }
  return child;
}
