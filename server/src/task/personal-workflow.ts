/* 手动选篇与本地证据验收，状态和结果只由 TaskStore 持有。
 * Created on 2026-12-17
 * @author: https://github.com/Linmoqian
 */
import { randomUUID, createHash } from "node:crypto";
import { beginActivity, finishActivity } from "../runtime/activity.js";
import { digest, watchWorkflow } from "./workflow-watch.js";
import { realpath } from "node:fs/promises";
import { getMemoryContext, memoryPlugin } from "../plugins/memory/index.js";
import { getTaskContext } from "./task-context.js";
import { projectPath, readProjectText } from "../research/project.js";
import type { TaskState } from "./types.js";
import { watchClock } from "./workflow-clock.js";
import { controlBlock } from "../runtime/storage/control.js";
import { subscribeSignal } from "./runtime-signals.js";
import { parseWorkflow, type PersonalWorkflow } from "./workflow-definition.js";
export type { PersonalWorkflow, WorkflowInput } from "./workflow-definition.js";

function workflowBlocked(task: TaskState) {
  return controlBlock(getTaskContext().store.checkpoints, task);
}

function mayAdvance(task: TaskState) {
  return task.status !== "archived" && !task.workflow?.paused && !workflowBlocked(task);
}

function mayResume(task: TaskState): task is TaskState & { workflow: PersonalWorkflow } {
  return !!task.workflow && task.status === "waiting_input" && !task.pendingApprovalIds.length && !workflowBlocked(task);
}

export async function createWorkflow(cwd: string, input: unknown, agentId?: string) {
  const workflow = parseWorkflow(input);
  const root = await realpath(cwd);
  const { store } = getTaskContext();
  if (workflow.trigger?.kind === "time" && workflow.trigger.missed?.kind === "verify") {
    await projectPath(root, workflow.trigger.missed.path);
  }
  if (workflow.trigger?.kind === "file") workflow.trigger.digest = await digest(root, workflow.trigger.path);
  if (workflow.trigger?.kind === "task" && store.get(workflow.trigger.taskId)?.projectKey !== root)
    throw Error("来源任务不在当前项目");
  if (workflow.armed && atCapacity(workflow.trigger)) throw Error("触发规则已满");
  const task = store.create({
    sessionId: "workflow-" + randomUUID(),
    cwd: root,
    title: workflow.steps[0].id,
    business: "personal",
    agentId,
    source: "task",
  });
  store.update(task.id, (s) => {
    s.workflow = workflow;
    s.projectKey = root;
  });
  if (!workflow.armed) await advance(task);
  else bindWorkflow(task);
  return task;
}

async function advance(task: TaskState): Promise<void> {
  const { store, runtime, hub } = getTaskContext();
  const flow = task.workflow!;
  if (!mayAdvance(task)) return;
  const step = flow.steps[flow.cursor];
  if (step?.action === "notify") {
    const id = task.id + "-" + step.id;
    const activity = beginActivity("notification", id);
    store.update(task.id, (s) => {
      (s.workflow!.activities ??= []).push(finishActivity(activity, "succeeded", id));
      s.workflow!.results.push({
        id: step.id,
        step: step.id,
        passed: true,
        excerpt: step.message,
        sha256: createHash("sha256").update(step.message).digest("hex"),
      });
      s.workflow!.cursor++;
    });
    await hub.emit(task.id, "message_completed", {
      message: { id, role: "assistant", content: step.message },
    });
    return advance(task);
  }
  if (step) {
    store.update(task.id, (s) => {
      s.status = "waiting_input";
      s.currentAction = step.id;
    });
    await runtime.createIntervention(task.id, {
      kind: "select",
      title: step.id,
      options: step.items.filter((i) => !flow.selected || flow.selected.includes(i.id)).map((i) => i.id),
      message: step.items.map((i) => i.id + " · " + i.path + " · 包含 " + i.contains).join("\n"),
    });
    return;
  }
  const passed =
    flow.required.every((id) => flow.results.some((r) => r.step === id && r.passed)) &&
    flow.results.every((r) => r.passed);
  store.update(task.id, (s) => {
    s.status = passed ? "completed" : "failed";
    if (flow.trigger?.kind === "signal") flow.trigger.status = "handled";
    s.phase = passed ? "done" : "verifying";
    s.currentAction = passed ? "证据验收通过" : "证据不满足验收条件";
    if (passed) s.completedAt = new Date().toISOString();
  });
  if (memoryPlugin.enabled && task.projectKey && flow.steps.some((s) => s.action === "select")) {
    const { service } = getMemoryContext();
    if (!service.list({ projectKey: task.projectKey }).some((m) => m.refId === task.id)) {
      const failures = flow.results.filter((r) => !r.passed).map((r) => r.id);
      service.add(
        {
          kind: "episode",
          content: passed ? "工作流验收通过" : "工作流验收失败",
          lesson: failures.length ? "未取得符合条件的证据：" + failures.join("、") : "已核对选中文件的验收条件",
        },
        { scope: "project", projectKey: task.projectKey, refId: task.id, source: "observed" },
      );
    }
  }
  await hub.emit(task.id, "task_updated", { status: task.status, currentAction: task.currentAction });
}

export async function approveWorkflow(task: TaskState, requestId: string, approve: boolean, value: unknown) {
  const { store, runtime } = getTaskContext();
  const flow = task.workflow!;
  const step = flow.steps[flow.cursor];
  if (
    step?.action !== "select" ||
    task.status !== "waiting_approval" ||
    !task.pendingApprovalIds.includes(requestId)
  )
    return false;
  let ids: unknown = value;
  if (typeof value === "string") {
    try {
      ids = JSON.parse(value);
    } catch {
      ids = [value];
    }
  }
  const chosen = step.items.filter((i) => Array.isArray(ids) && ids.includes(i.id));
  if (approve && (!Array.isArray(ids) || !chosen.length || chosen.length !== ids.length)) return false;
  if (approve && flow.selected && chosen.some((i) => !flow.selected!.includes(i.id))) return false;
  if (!runtime.resolveIntervention(task.id, requestId, approve ? JSON.stringify(ids) : false).ok) return false;
  if (!approve) return true;
  store.update(task.id, (s) => {
    s.status = "running";
    s.workflow!.approval = requestId;
    s.workflow!.selected = chosen.map((i) => i.id);
  });
  for (const item of chosen) {
    if (flow.paused || flow.approval !== requestId) return true;
    if (flow.results.some((r) => r.step === step.id && r.id === item.id)) continue;
    let content: string;
    try {
      await projectPath(task.cwd, item.path);
      content = await readProjectText(task.cwd, item.path);
    } catch {
      content = "";
    }
    if (flow.paused || flow.approval !== requestId) return true;
    const index = content.indexOf(item.contains);
    const result = {
      id: item.id,
      step: step.id,
      passed: index >= 0,
      sha256: createHash("sha256").update(content).digest("hex"),
      excerpt: index < 0 ? "" : content.slice(Math.max(0, index - 80), index + item.contains.length + 80),
    };
    store.update(task.id, (s) => {
      s.workflow!.results.push(result);
    });
  }
  store.update(task.id, (s) => {
    s.workflow!.cursor++;
    delete s.workflow!.selected;
  });
  await advance(task);
  return true;
}

const bindings = new Map<string, () => void>();
const signals = new Map<string, () => void>();
function atCapacity(trigger: PersonalWorkflow["trigger"]) {
  return trigger?.kind === "signal" ? signals.size >= 4096 : bindings.size >= 64;
}

function unbind(id: string) {
  signals.get(id)?.();
  signals.delete(id);
  bindings.get(id)?.();
  bindings.delete(id);
}

export function pauseWorkflow(task: TaskState, controlled = false) {
  const waiting = task.workflow?.armed && task.workflow.trigger?.kind === "signal" && !task.workflow.paused;
  if (!task.workflow || (!controlled && task.status !== "running" && !waiting)) return false;
  const { store, hub, runtime } = getTaskContext();
  unbind(task.id);
  if (controlled) runtime.invalidateInterventionsForTask(task.id);
  store.update(task.id, (s) => {
    s.workflow!.paused = true;
    if (waiting && s.workflow!.trigger?.kind === "signal") s.workflow!.trigger.status = "deferred";
    delete s.workflow!.approval;
    s.status = "waiting_input";
    s.currentAction = "已暂停，继续时重新核对范围";
  });
  void hub.emit(task.id, "task_updated", { status: task.status, currentAction: task.currentAction });
  return true;
}

export function disableWorkflow(task: TaskState) {
  if (!task.workflow || ["completed", "archived", "failed"].includes(task.status)) return false;
  const { runtime, store, hub } = getTaskContext();
  unbind(task.id);
  runtime.invalidateInterventionsForTask(task.id);
  store.update(task.id, (s) => {
    s.status = "archived";
    s.workflow!.armed = false;
    if (s.workflow!.trigger?.kind === "signal") s.workflow!.trigger.status = "cancelled";
    s.workflow!.paused = true;
    s.currentAction = "已停用";
  });
  void hub.emit(task.id, "task_updated", { status: task.status });
  return true;
}

function expireWait(task: TaskState) {
  const { store, hub } = getTaskContext();
  unbind(task.id);
  store.update(task.id, current => {
    current.status = "failed";
    current.currentAction = "等待信号超时";
    const flow = current.workflow!;
    flow.armed = false;
    if (flow.trigger?.kind === "signal") flow.trigger.status = "expired";
  });
  void hub.emit(task.id, "task_updated", { status: task.status, currentAction: task.currentAction });
}

function missedTime(task: TaskState, review: boolean) {
  if (!review) return disableWorkflow(task);
  const { store, hub } = getTaskContext();
  unbind(task.id);
  store.update(task.id, s => {
    s.workflow!.armed = false;
    s.workflow!.paused = true;
    s.currentAction = "已错过计划时间，请复核后继续";
  });
  void hub.emit(task.id, "task_updated", { status: task.status, currentAction: task.currentAction });
}

function bindWorkflow(task: TaskState) {
  const { hub, store } = getTaskContext();
  const trigger = task.workflow?.trigger;
  if (!task.workflow?.armed || task.workflow.paused || bindings.has(task.id) || signals.has(task.id)) return;
  const wake = (ids?: string[]) => {
    if (!task.workflow?.armed || task.status !== "waiting_input" || store.get(task.id) !== task) return;
    void resumeWorkflow(task, true, true, ids).catch(() => disableWorkflow(task));
  };
  if (trigger?.kind === "signal") signals.set(task.id, subscribeSignal(task, trigger, wake, () => expireWait(task)));
  if (trigger?.kind === "time") {
    const stop = watchClock(task.cwd, trigger, wake, review => missedTime(task, review));
    if (stop) bindings.set(task.id, stop);
  }
  if (trigger?.kind === "file") {
    bindings.set(task.id, watchWorkflow(task.cwd, trigger, wake, () => disableWorkflow(task)));
  }
  if (trigger?.kind === "task") {
    let completed = store.get(trigger.taskId)?.status === "completed";
    const stop = hub.subscribeTask(trigger.taskId, (event) => {
      if (event.type !== "task_updated") return;
      const source = store.get(trigger.taskId);
      const previous = completed;
      completed = source?.status === "completed";
      if (!previous && completed && source?.projectKey === task.projectKey) wake();
    });
    bindings.set(task.id, stop);
  }
}

function resumeWait(task: TaskState, controlled: boolean) {
  const flow = task.workflow!;
  if ((!controlled && flow.trigger?.kind !== "signal") || !flow.paused || atCapacity(flow.trigger)) return false;
  getTaskContext().store.update(task.id, s => {
    s.workflow!.paused = false;
    if (flow.trigger?.kind === "signal") flow.trigger.status = "pending";
  });
  bindWorkflow(task);
  return true;
}

export async function resumeWorkflow(task: TaskState, start = false, automatic = false, ids?: string[], controlled = false) {
  if (!mayResume(task)) return false;
  if (!start && task.workflow.armed) return resumeWait(task, controlled);
  if (start !== Boolean(task.workflow.armed) || (start && !automatic && task.workflow.trigger?.kind !== "manual"))
    return false;
  unbind(task.id);
  getTaskContext().store.update(task.id, (s) => {
    s.workflow!.paused = false;
    if (ids && s.workflow!.trigger?.kind === "signal") {
      s.workflow!.trigger.eventIds = ids;
      s.workflow!.trigger.status = "processing";
    }
    s.workflow!.armed = false;
    s.status = "running";
  });
  await advance(task);
  return true;
}

/** 只恢复已授权的一次性规则。过期时点和中断的审批不自动重放。 */
export async function recoverWorkflows() {
  for (const task of getTaskContext().store.findAll()) {
    if (!task.workflow?.armed || task.status !== "waiting_input") continue;
    if (workflowBlocked(task)) continue;
    const trigger = task.workflow.trigger;
    try {
      if (atCapacity(trigger)) throw Error("触发器容量不足");
      if (trigger?.kind === "file") {
        const current = await digest(task.cwd, trigger.path);
        trigger.digest = current;
      }
      bindWorkflow(task);
    } catch {
      disableWorkflow(task);
    }
  }
}

export function closeWorkflows() {
  for (const id of bindings.keys()) unbind(id);
  for (const id of signals.keys()) unbind(id);
}
