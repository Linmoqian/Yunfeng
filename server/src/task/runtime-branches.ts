// 在同一父任务检查点分配额度，按依赖关系启动隔离的科研分支。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import { json } from "../routes.js";
import { controlBlock } from "../runtime/storage/control.js";
import { parseBranches, type Branch, type ChildBranch } from "../research/branches.js";
import { emptyBranch, prepareBatch, readReceipt } from "../research/branches-files.js";
import { splitBudget } from "../research/branches-budget.js";
import { verifyModelUse } from "../research/authority.js";
import { invalidatePlan } from "../research/recovery.js";
import { getResearchService, publicResearchTask } from "../research/service.js";
import { getTaskContext } from "./task-context.js";
import type { TaskState } from "./types.js";

function invalid() {
  return json({ error: { code: "invalid_branch", message: "请核对分支、依赖、预算和产物路径", retryable: false } }, 400);
}

function conflict() {
  return json({ error: { code: "branch_conflict", message: "分支条件已变化，请暂停任务后核对", retryable: false } }, 409);
}

function snapshot(task: TaskState) {
  return json({ taskId: task.id, version: task.runtime!.version, ...task.autonomy!.branches });
}

function eligible(task: TaskState, version: unknown) {
  const state = task.autonomy!;
  if (task.runtime?.version !== version || task.status !== "waiting_input" || state.phase !== "PAUSED") return false;
  if (task.pendingApprovalIds.length || state.jobId || state.termination || state.origin || state.branches) return false;
  return !controlBlock(getTaskContext().store.checkpoints, task);
}

function available(task: TaskState, proposals: Branch[]) {
  const state = task.autonomy!;
  verifyModelUse(state);
  if (state.authority && !["L3", "L4", "L5"].includes(state.authority.level)) return;
  if (task.model) return splitBudget(task, proposals);
}

async function launch(task: TaskState, row: ChildBranch) {
  const batch = task.autonomy!.branches!;
  const { store } = getTaskContext();
  const options = {
    agentId: task.runtime!.agentId, decisionBudget: row.decisionBudget, maxCycles: 3, budget: row.budget,
    decisionModel: task.autonomy!.decisionModel,
    permissions: { commands: [], writeRoots: [".lin/experiments"] },
    authority: { level: "L3", uses: ["read", "process", "model", "persist"] },
  };
  const origin = {
    kind: "branch" as const, parentTaskId: task.id, rootTaskId: task.id, ordinal: batch.branches.indexOf(row) + 1,
    key: "branch:" + batch.id + ":" + row.key, artifact: row.artifact, folderId: row.folderId,
  };
  try {
    // 子任务先提交、父任务尚未关联时遇到强杀，按稳定身份找回原件。
    const prior = store.findAll().find(item => item.autonomy?.origin?.key === origin.key);
    const child = prior ?? await getResearchService().create(await emptyBranch(task, row), row.goal, task.model, options, origin);
    store.update(task.id, () => { row.childTaskId = child.id; });
  } catch {
    store.update(task.id, () => { row.blocked = "子任务未启动，请核对主体、权限与目录"; });
  }
}

const pending = new Set<string>();
const dirty = new Set<string>();

function active(task: TaskState) {
  return task.autonomy?.branches?.status === "active" && task.autonomy.phase === "PAUSED"
    && !controlBlock(getTaskContext().store.checkpoints, task);
}

async function ready(task: TaskState, branch: ChildBranch) {
  const { store } = getTaskContext();
  for (const key of branch.dependsOn) {
    const prior = task.autonomy!.branches!.branches.find(row => row.key === key);
    const child = prior?.childTaskId && store.get(prior.childTaskId);
    if (!child || !prior || child.status !== "completed") return false;
    if (!await readReceipt(task, prior, child).catch(() => undefined)) return false;
  }
  return true;
}

async function launchReady(task: TaskState) {
  const rows = task.autonomy!.branches!.branches;
  for (const row of rows) {
    if (row.childTaskId || row.blocked || !await ready(task, row)) continue;
    if (active(task)) await launch(task, row);
  }
}

async function mergeNext(task: TaskState) {
  const { store } = getTaskContext();
  const batch = task.autonomy!.branches!;
  const row = batch.branches[batch.merged.length];
  const child = row?.childTaskId && store.get(row.childTaskId);
  if (!child || !["completed", "failed", "archived"].includes(child.status)) return false;
  const version = child.runtime?.version;
  const receipt = await readReceipt(task, row, child).catch(() => undefined);
  if (!active(task) || child.runtime?.version !== version) return false;
  if (!receipt && row.blocked) return false;
  store.update(task.id, current => {
    const state = current.autonomy!;
    if (!receipt) {
      row.blocked = "分支尚无可信的验收与产物回执，请核对原件";
      current.currentAction = state.reason = row.blocked;
      return;
    }
    delete row.blocked;
    batch.merged.push(receipt);
    if (batch.merged.length === batch.branches.length) batch.status = "completed";
    current.currentAction = state.reason = "已核验分支 " + batch.merged.length + "/" + batch.branches.length;
  });
  return !!receipt;
}

function release(task: TaskState) {
  pending.delete(task.id);
  if (dirty.delete(task.id)) enqueue(task);
}

async function reconcile(task: TaskState) {
  if (!active(task)) return;
  if (pending.has(task.id)) { dirty.add(task.id); return; }
  pending.add(task.id);
  try {
    const before = task.runtime!.version;
    await launchReady(task);
    while (active(task) && await mergeNext(task)) { /* 每次确认一个前缀，最多四个。 */ }
    if (task.runtime!.version !== before) await getTaskContext().hub.emit(task.id, "task_updated", publicResearchTask(task));
  } finally { release(task); }
}

function enqueue(task?: TaskState) {
  if (!task) return;
  void reconcile(task).catch(() => console.error("[research] 分支核对未完成，原检查点保留"));
}

async function stopChildren(task: TaskState) {
  const { store } = getTaskContext();
  for (const child of store.findAll()) {
    const origin = child.autonomy?.origin;
    if (origin?.kind !== "branch" || origin.parentTaskId !== task.id || child.autonomy?.termination) continue;
    await getResearchService().command(child.id, { type: "archive" });
  }
}

async function cancelBatch(task: TaskState, version: unknown) {
  const { store, hub } = getTaskContext();
  const batch = task.autonomy!.branches;
  if (!batch || !["active", "cancelling"].includes(batch.status) || pending.has(task.id)) return conflict();
  if (task.runtime!.version !== version) return conflict();
  pending.add(task.id);
  try {
    if (batch.status !== "cancelling") store.update(task.id, () => { batch.status = "cancelling"; });
    await stopChildren(task);
    store.update(task.id, current => {
      batch.status = "cancelled";
      current.currentAction = current.autonomy!.reason = "批次已取消，保留已核验产物与原分配记录";
    });
    await hub.emit(task.id, "task_updated", publicResearchTask(task));
    return snapshot(task);
  } catch { return conflict(); }
  finally { release(task); }
}

const subscribed = new WeakSet<ReturnType<typeof getTaskContext>["hub"]>();

export function recoverBranches() {
  const { store, hub } = getTaskContext();
  if (subscribed.has(hub)) return;
  subscribed.add(hub);
  hub.subscribeGlobal(event => {
    if (event.type !== "runtime_checkpoint") return;
    const child = store.get(event.taskId);
    const origin = child?.autonomy?.origin;
    if (origin?.kind === "branch" && ["completed", "failed", "archived"].includes(child!.status)) {
      enqueue(store.get(origin.parentTaskId));
    }
  });
  for (const task of store.findAll()) {
    const status = task.autonomy?.branches?.status;
    if (status === "active") enqueue(task);
    if (status === "cancelling") void cancelBatch(task, task.runtime?.version);
  }
}

async function start(task: TaskState, version: unknown, branches: Branch[]) {
  if (!eligible(task, version) || pending.has(task.id)) return conflict();
  pending.add(task.id);
  const { store, hub } = getTaskContext();
  try {
    const allocation = available(task, branches);
    if (!allocation) return conflict();
    const batch = await prepareBatch(task, branches, allocation.child);
    if (!eligible(task, version)) return conflict();
    store.update(task.id, current => {
      const state = current.autonomy!;
      state.branches = batch;
      state.decision!.budget.spent = allocation.spent;
      if (state.budget) state.budget = allocation.parent;
      invalidatePlan(state);
      delete state.authorizedPlan;
      current.currentAction = state.reason = "已分配子任务预算，等待按序核对产物";
    });
    await launchReady(task);
    await hub.emit(task.id, "task_updated", publicResearchTask(task));
    return snapshot(task);
  } catch { return conflict(); }
  finally { release(task); }
}

export async function branchRequest(body: Record<string, unknown>) {
  if (!body || typeof body.taskId !== "string") return invalid();
  const task = getTaskContext().store.get(body.taskId);
  if (!task?.runtime || !task.autonomy || task.mode !== "research") return conflict();
  const size = Object.keys(body).length;
  if (body.action === "inspect" && size === 2) return snapshot(task);
  return change(task, body);
}

async function inspectAgain(task: TaskState, version: unknown) {
  if (!active(task) || pending.has(task.id) || task.runtime!.version !== version) return conflict();
  await reconcile(task);
  return snapshot(task);
}

function change(task: TaskState, body: Record<string, unknown>) {
  if (!Number.isSafeInteger(body.expectedVersion)) return invalid();
  const size = Object.keys(body).length;
  if (body.action === "cancel" && size === 3) return cancelBatch(task, body.expectedVersion);
  if (body.action === "reconcile" && size === 3) return inspectAgain(task, body.expectedVersion);
  if (body.action !== "start" || size !== 4) return invalid();
  try {
    return start(task, body.expectedVersion, parseBranches(body.branches));
  } catch { return invalid(); }
}
