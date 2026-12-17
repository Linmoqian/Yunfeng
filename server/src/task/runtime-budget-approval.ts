// 预算追加必须由工程师在当前任务逐项确认，审批与科研计划分开。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import { invalidatePlan } from "../research/recovery.js";
import { branchResumeBlocked } from "../research/branches.js";
import { json } from "../routes.js";
import { countKey, type BudgetProposal, type BudgetField } from "../runtime/budget.js";
import { controlBlock } from "../runtime/storage/control.js";
import { grantShared, sharedPolicy } from "../runtime/storage/budget.js";
import { getTaskContext } from "./task-context.js";
import type { TaskState } from "./types.js";

const labels: Record<BudgetField, string> = {
  decisionBudget: "决策成本",
  maxCycles: "最大轮次",
  activeMs: "活跃时长（毫秒）",
  writeBytes: "实验文件写入量（字节）",
  requests: "请求次数", tokens: "令牌数", concurrency: "并发数", retries: "重试次数", experiments: "实验次数",
};

function conflict() {
  return json({ error: { code: "budget_conflict", message: "请暂停任务，核对当前额度和审批版本", retryable: false } }, 409);
}

type Change = Pick<BudgetProposal, "field" | "from" | "to" | "previousVersion">;

function validLimit(field: unknown, limit: unknown): { field: BudgetField; limit: number } | undefined {
  if (typeof limit !== "number" || !Number.isFinite(limit)) return;
  if (field === "decisionBudget" || field === "maxCycles") {
    if (limit <= 0 || limit > 1000) return;
    if (field === "maxCycles" && !Number.isInteger(limit)) return;
    return { field, limit };
  }
  return countLimit(field, limit);
}

function countLimit(field: unknown, limit: number) {
  if (typeof field === "string" && countKey(field) && Number.isSafeInteger(limit) && limit >= 0) return { field, limit };
}

type Target = Pick<BudgetProposal, "scope" | "scopeVersion">;

function checkedInput(body: Record<string, unknown>): (Target & { field: BudgetField; limit: number }) | undefined {
  if (!body || !Number.isSafeInteger(body.expectedVersion)) return;
  const size = Object.keys(body).length;
  if (body.action === "reduce" && size === 3) return validLimit("decisionBudget", body.decisionBudget);
  if (body.action !== "requestIncrease" && body.action !== "reduce") return;
  const input = validLimit(body.field, body.limit);
  if (!input || size === 4) return input;
  if (size === 6) return forScope(input, body);
}

function forScope(input: { field: BudgetField; limit: number }, body: Record<string, unknown>): (Target & typeof input) | undefined {
  if (body.action !== "requestIncrease" || !countKey(input.field) || !Number.isSafeInteger(body.scopeVersion)) return;
  if (body.scope !== "global" && body.scope !== "agent") return;
  return { ...input, scope: body.scope, scopeVersion: Number(body.scopeVersion) };
}

function scopeName(target: Target) {
  if (target.scope === "agent") return "当前主体共享";
  return target.scope === "global" ? "全局共享" : "本任务";
}

function currentLimit(task: TaskState, field: BudgetField, target: Target) {
  if (field === "decisionBudget") return task.autonomy?.decision?.budget.limit;
  if (field === "maxCycles") return task.autonomy?.maxCycles;
  if (target.scope) {
    const scope = target.scope === "global" ? "global" : task.runtime!.agentId;
    const config = sharedPolicy(getTaskContext().store.checkpoints, scope);
    return config?.version === target.scopeVersion ? config?.limits[field] : undefined;
  }
  return task.autonomy?.budget?.[field];
}

function applyChange(task: TaskState, change: Change) {
  const state = task.autonomy!;
  const budget = state.budget ??= {};
  if (change.field === "decisionBudget") state.decision!.budget.limit = change.to;
  else if (change.field === "maxCycles") state.maxCycles = change.to;
  else budget[change.field] = change.to;
  (budget.changes ??= []).push({ ...change, occurredAt: new Date().toISOString() });
  if (state.decision) {
    state.decision.horizon = [];
    delete state.decision.selectedId;
  }
  delete state.authorizedPlan;
  invalidatePlan(state);
}

function reduce(task: TaskState, change: Change) {
  if (change.to >= change.from) return conflict();
  getTaskContext().store.update(task.id, current => {
    applyChange(current, change);
    current.currentAction = current.autonomy!.reason = "预算已下调，继续后按新余额重新规划";
  });
}

function allocationConflict(task: TaskState) {
  const origin = task.autonomy?.origin;
  if (origin?.kind === "branch" || branchResumeBlocked(task.autonomy)) {
    return { code: "branch_conflict", message: "分支额度已固定，请在批次结束后核对父任务预算" };
  }
  if (origin) return { code: "budget_conflict", message: "后续任务额度已固定，请核对原任务授权" };
}

export async function adjustBudget(task: TaskState, body: Record<string, unknown>, busy: boolean) {
  const input = checkedInput(body);
  if (!input) return json({ error: { code: "invalid_budget", message: "请指定一项可核实的额度", retryable: false } }, 400);
  const { field, limit } = input;
  const { store, runtime } = getTaskContext();
  const from = currentLimit(task, field, input);
  const previousVersion = task.runtime?.version;
  if (busy || !previousVersion || previousVersion !== body.expectedVersion || from === undefined) return conflict();
  if (body.action === "reduce") return reduce(task, { field, from, to: limit, previousVersion });
  const blocked = allocationConflict(task);
  if (blocked) return json({ error: { ...blocked, retryable: false } }, 409);
  if (limit <= from || controlBlock(store.checkpoints, task)) return conflict();
  const approval = await runtime.createIntervention(task.id, {
    kind: "confirm", title: "追加" + scopeName(input) + "预算",
    message: labels[field] + "上限从 " + from + " 增至 " + limit + "，原消耗和预留不变。本次批准不会自动继续任务。",
  });
  store.update(task.id, current => {
    const approvalVersion = current.runtime!.version + 1;
    const budget = current.autonomy!.budget ??= {};
    const agentId = input.scope === "agent" ? current.runtime!.agentId : undefined;
    budget.pending = { field, scope: input.scope, scopeVersion: input.scopeVersion, agentId,
      requestId: approval.id, from, to: limit, previousVersion, approvalVersion };
  });
}

function grant(task: TaskState, proposal: BudgetProposal) {
  const { store } = getTaskContext();
  if (allocationConflict(task)) return false;
  if (task.runtime?.version !== proposal.approvalVersion || controlBlock(store.checkpoints, task)) return false;
  if (proposal.scope === "agent" && task.runtime.agentId !== proposal.agentId) return false;
  if (proposal.scope) return grantShared(store.checkpoints, proposal.agentId ?? proposal.scope, proposal);
  return currentLimit(task, proposal.field, proposal) === proposal.from;
}

export function resolveBudgetApproval(task: TaskState, proposal: BudgetProposal, approved: boolean, body: Record<string, unknown>) {
  const { runtime, store } = getTaskContext();
  const { requestId } = proposal;
  if (Object.keys(body).length !== 1 || task.status !== "waiting_approval" || task.autonomy?.phase !== "PAUSED"
    || !task.pendingApprovalIds.includes(requestId) || !runtime.listInterventions(task.id).some(i => i.id === requestId)) return conflict();
  if (approved && !grant(task, proposal)) return conflict();
  if (!runtime.resolveIntervention(task.id, requestId, approved).ok) return conflict();
  store.update(task.id, current => {
    const state = current.autonomy!;
    delete state.budget!.pending;
    if (approved && !proposal.scope) applyChange(current, proposal);
    current.status = "waiting_input";
    current.currentAction = state.reason = approved ? "预算已追加，等待继续" : "已拒绝追加，保留原预算";
  });
  return json({ ok: true });
}
