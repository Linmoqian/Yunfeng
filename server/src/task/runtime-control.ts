// 本机控制先提交停止意图，再等待业务执行器的实际停止结果。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import { json } from "../routes.js";
import { getResearchService } from "../research/service.js";
import { activities, reconcile, requestStop, sameTarget, scopeKey, stopAction, type ControlRecord, type Target } from "../runtime/control.js";
import { disableWorkflow, pauseWorkflow, resumeWorkflow } from "./personal-workflow.js";
import { holding, controlBlock, readControl, writeControl } from "../runtime/storage/control.js";
import { currentGeneration } from "../runtime/storage/owner.js";
import { getTaskContext } from "./task-context.js";
import type { TaskState } from "./types.js";

function view(record?: ControlRecord) {
  return json({ control: record?.control, inFlight: record?.inFlight ?? [] });
}

async function haltSession(task: TaskState, cancel: boolean) {
  const { runtime } = getTaskContext();
  const busy = task.status === "running" || task.status === "waiting_approval";
  runtime.invalidateInterventionsForTask(task.id);
  if (busy) await runtime.execCommand(task.id, { type: "abort" });
  if (cancel) await runtime.execCommand(task.id, { type: "archive" });
}

async function halt(task: TaskState, control: ControlRecord["control"]) {
  if (task.mode !== "research" && !task.workflow) return haltSession(task, control.action === "cancel");
  if (control.action === "cancel") {
    if (task.workflow) return disableWorkflow(task);
    return getResearchService().command(task.id, { type: "archive" });
  }
  if (task.mode === "research") return getResearchService().pause(task.id, control.summary);
  if (task.workflow) pauseWorkflow(task, true);
}

async function settle(record: ControlRecord, tasks: TaskState[]) {
  const { store } = getTaskContext();
  const results = await Promise.allSettled(tasks.map(task => halt(task, record.control)));
  const finished = reconcile(record, tasks, results.some(result => result.status === "rejected"));
  writeControl(store.checkpoints, scopeKey(record.control), finished, record.control.id);
}

type Body = Record<string, unknown>;
function identifier(value: unknown): value is string {
  return typeof value === "string" && /^[a-zA-Z0-9_.:-]{1,128}$/.test(value);
}

function targetOf(body: Body): Target | undefined {
  if (!body) return;
  const { scope, taskId, activityId, agentId } = body;
  if (scope === "global") return { scope };
  if (scope === "agent" && identifier(agentId)) return { scope, agentId };
  if (scope === "task" && identifier(taskId)) return { scope, taskId };
  if (scope === "activity" && identifier(taskId) && identifier(activityId)) return { scope, taskId, activityId };
}

function shapeMatches(target: Target, body: Body) {
  const keys = ["action", ...Object.keys(target)];
  if (body.action !== "inspect" && target.taskId) keys.push("expectedVersion");
  if (body.action === "resume" || body.action === "return") keys.push("controlId");
  return Object.keys(body).every(key => keys.includes(key));
}

function conflict() {
  return json({ error: { code: "control_conflict", message: "任务版本或控制状态已变化，请刷新核对", retryable: false } }, 409);
}

function selected(target: Target) {
  const tasks = getTaskContext().store.findAll();
  return tasks.filter(task => (!target.taskId || task.id === target.taskId)
    && (!target.agentId || target.agentId === task.runtime?.agentId)
    && !["archived", "completed", "failed"].includes(task.status));
}

function stale(target: Target, tasks: TaskState[], body: Body) {
  if (!target.taskId) return false;
  if (!tasks.length) return true;
  if (body.action === "emergency" && body.expectedVersion === undefined) return false;
  return body.expectedVersion !== tasks[0]!.runtime?.version;
}

async function restart(taskId: string) {
  const { store } = getTaskContext();
  const task = store.get(taskId);
  if (!task || controlBlock(store.checkpoints, task)) return;
  if (task.workflow) return resumeWorkflow(task, false, false, undefined, true);
  if (task.mode === "research") await getResearchService().returnControl(taskId);
}

function mayRelease(control: ControlRecord["control"], body: Body) {
  if (control.action === "cancel" && control.taskId) return false;
  const expected = control.action === "takeover" ? "return" : "resume";
  return body.action === expected && control.id === body.controlId && control.status !== "requesting" && !control.endedAt;
}

async function resume(record: ControlRecord, body: Body) {
  const { control } = record;
  if (!mayRelease(control, body)) return conflict();
  const { store } = getTaskContext();
  const summary = control.status === "unknown" ? "控制已归还，未知作业需人工核对" : "控制已归还，重新观察现场";
  const released: ControlRecord = {
    ...record, control: { ...control, status: "released", endedAt: new Date().toISOString(), summary },
  };
  if (!writeControl(store.checkpoints, scopeKey(control), released, control.id)) return conflict();
  if (control.status === "stopped") await Promise.all(record.tasks.map(restart));
  return view(released);
}

function stop(target: Target, action: ControlRecord["control"]["action"], tasks: TaskState[], current?: ControlRecord) {
  if (current && !current.control.endedAt) {
    return sameTarget(current.control, target) && current.control.action === action ? view(current) : conflict();
  }
  if (target.activityId && !activities(tasks[0]!).some(row => row.activityId === target.activityId && row.status === "running")) {
    return conflict();
  }
  const record = requestStop(target, action, tasks, currentGeneration());
  if (!writeControl(getTaskContext().store.checkpoints, scopeKey(target), record, current?.control.id)) return conflict();
  void settle(record, tasks).catch(() => console.error("[runtime] 停止结果仍待核对"));
  return view(record);
}

function invalid() {
  return json({ error: { code: "invalid_control", message: "无效控制请求", retryable: false } }, 400);
}

function inspect(target: Target, current?: ControlRecord) {
  const { store } = getTaskContext();
  const task = target.taskId && store.get(target.taskId);
  if (target.activityId && (!task || !activities(task).some(row => row.activityId === target.activityId))) return conflict();
  return view(task ? holding(store.checkpoints, task) ?? current : current);
}

export async function controlRequest(body: Body) {
  const target = targetOf(body);
  if (!target || !shapeMatches(target, body)) return invalid();
  const current = readControl(getTaskContext().store.checkpoints, scopeKey(target));
  if (body.action === "inspect") return inspect(target, current);
  const tasks = selected(target);
  if (stale(target, tasks, body)) return conflict();
  if (body.action === "resume" || body.action === "return") {
    return current && sameTarget(current.control, target) ? resume(current, body) : conflict();
  }
  if (!stopAction(body.action)) return invalid();
  return stop(target, body.action, tasks, current);
}
