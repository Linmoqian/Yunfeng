/* 手动选篇与本地证据验收，状态和结果只由 TaskStore 持有。
 * Created on 2026-12-17
 * @author: https://github.com/Linmoqian
 */
import { randomUUID, createHash } from "node:crypto";
import { beginActivity, finishActivity, type Activity } from "../runtime/activity.js";
import { digest, watchWorkflow } from "./workflow-watch.js";
import { realpath } from "node:fs/promises";
import { getMemoryContext, memoryPlugin } from "../plugins/memory/index.js";
import { getTaskContext } from "./task-context.js";
import { projectPath, readProjectText } from "../research/project.js";
import type { TaskState } from "./types.js";
import { timeTrigger, watchClock, type TimeTrigger } from "./workflow-clock.js";
import { signalTrigger, type SignalTrigger } from "../runtime/signals.js";
import { subscribeSignal } from "./runtime-signals.js";

type Item = { id: string; path: string; contains: string };
type Step = { id: string; action: "select"; items: Item[] } | { id: string; action: "notify"; message: string };
export type WorkflowInput = Pick<PersonalWorkflow, "version" | "steps" | "required"> & {
  trigger?: Exclude<PersonalWorkflow["trigger"], { kind: "file" }> | { kind: "file"; path: string };
};

export interface PersonalWorkflow {
  activities?: Activity[];
  version: 1;
  steps: Step[];
  trigger?:
    | { kind: "manual" }
    | SignalTrigger
    | { kind: "task"; taskId: string }
    | { kind: "file"; path: string; digest: string }
    | TimeTrigger;
  armed?: boolean;
  required: string[];
  cursor: number;
  selected?: string[];
  paused?: boolean;
  approval?: string;
  results: Array<{ id: string; step: string; excerpt: string; sha256: string; passed: boolean }>;
}
function text(value: unknown): value is string {
  return typeof value === "string" && !!value.trim() && value.length <= 300;
}
function parseTrigger(trigger: PersonalWorkflow["trigger"]) {
  if (trigger === undefined) return;
  if (trigger.kind === "signal") return signalTrigger(trigger);
  if (trigger.kind === "manual") return { kind: "manual" } as const;
  if (trigger.kind === "task" && text(trigger.taskId)) return { kind: "task", taskId: trigger.taskId } as const;
  if (trigger.kind === "file" && text(trigger.path)) return { kind: "file", path: trigger.path, digest: "" } as const;
  if (trigger.kind === "time") return timeTrigger(trigger);
  throw Error("未知触发方式");
}

function parse(input: unknown): PersonalWorkflow {
  const value = input as PersonalWorkflow;
  if (
    value?.version !== 1 ||
    !Array.isArray(value.steps) ||
    !value.steps.length ||
    value.steps.length > 32 ||
    !Array.isArray(value.required) ||
    !value.required.length
  )
    throw Error("无效工作流");
  const trigger = parseTrigger(value.trigger);
  const steps: Step[] = value.steps.map((step) => {
    if (text(step?.id) && step.action === "notify" && text(step.message))
      return { id: step.id, action: step.action, message: step.message };
    if (
      !text(step?.id) ||
      step.action !== "select" ||
      !Array.isArray(step.items) ||
      !step.items.length ||
      step.items.length > 100
    )
      throw Error("无效选篇步骤");
    const items = step.items.map((item) => {
      if (!text(item?.id) || !text(item.path) || !text(item.contains)) throw Error("需要选篇标识、文件和验收条件");
      return { id: item.id, path: item.path, contains: item.contains };
    });
    if (new Set(items.map((item) => item.id)).size !== items.length) throw Error("选篇标识重复");
    return { id: step.id, action: step.action, items };
  });
  const ids = new Set(steps.map((s) => s.id));
  if (ids.size !== steps.length || value.required.some((id) => !ids.has(id))) throw Error("验收步骤无效");
  return {
    version: 1,
    steps,
    ...(trigger ? { trigger, armed: true } : {}),
    required: [...value.required],
    cursor: 0,
    results: [],
  };
}

export async function createWorkflow(cwd: string, input: unknown, agentId?: string) {
  const workflow = parse(input);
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
  if (flow.paused || task.status === "archived") return;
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

export function pauseWorkflow(task: TaskState) {
  const waiting = task.workflow?.armed && task.workflow.trigger?.kind === "signal" && !task.workflow.paused;
  if (!task.workflow || (task.status !== "running" && !waiting)) return false;
  const { store, hub } = getTaskContext();
  unbind(task.id);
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

function resumeWait(task: TaskState) {
  const flow = task.workflow!;
  if (flow.trigger?.kind !== "signal" || !flow.paused || atCapacity(flow.trigger)) return false;
  getTaskContext().store.update(task.id, s => {
    s.workflow!.paused = false;
    if (flow.trigger?.kind === "signal") flow.trigger.status = "pending";
  });
  bindWorkflow(task);
  return true;
}

export async function resumeWorkflow(task: TaskState, start = false, automatic = false, ids?: string[]) {
  if (!task.workflow || task.status !== "waiting_input" || task.pendingApprovalIds.length) return false;
  if (!start && task.workflow.armed) return resumeWait(task);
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
