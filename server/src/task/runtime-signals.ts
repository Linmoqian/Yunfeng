// 将本地外部事实与已授权的个人工作流关联，早到事实由存储恢复。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import { realpathSync, statSync } from "node:fs";
import { isAbsolute } from "node:path";
import { json, jsonError } from "../routes.js";
import { atDeadline } from "../runtime/deadlines.js";
import { label, signalScope, validDeadline, type SignalTrigger } from "../runtime/signals.js";
import { activeSignals, receiveSignal } from "../runtime/storage/signals.js";
import { projectAgent } from "../runtime/storage/profiles.js";
import { getTaskContext } from "./task-context.js";
import type { TaskState } from "./types.js";

const subscriptions = new Map<string, Set<() => void>>();

export function subscribeSignal(task: TaskState, trigger: SignalTrigger, wake: (ids: string[]) => void, expire: () => void) {
  const scope = signalScope(task.cwd, task.runtime?.agentId, trigger.subject);
  const listeners = subscriptions.get(scope) ?? new Set();
  const due = trigger.deadline ? Date.parse(trigger.deadline) : Infinity;
  let stop: (() => void) | undefined;
  const check = () => {
    if (!listeners.has(check)) return;
    stop?.();
    const ids = activeSignals(getTaskContext().store.checkpoints, scope, trigger, task.id);
    if (typeof ids === "number") stop = atDeadline(ids, check);
    else if (ids.length) wake(ids);
    else if (Date.now() >= due) expire();
    else if (trigger.deadline) stop = atDeadline(due, check);
  };
  listeners.add(check);
  subscriptions.set(scope, listeners);
  queueMicrotask(check);
  return () => {
    stop?.();
    listeners.delete(check);
    if (!listeners.size) subscriptions.delete(scope);
  };
}

function stream(body: Record<string, unknown>, subject: string) {
  if (typeof body.cwd !== "string" || !isAbsolute(body.cwd)) return;
  const project = realpathSync.native(body.cwd);
  if (!statSync(project).isDirectory()) return;
  const id = projectAgent(getTaskContext().store.checkpoints, body.agentId, project);
  return signalScope(project, id, subject);
}

function notifyWaiters(scope: string) {
  subscriptions.get(scope)?.forEach(notify => queueMicrotask(notify));
}

function validVersion(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

function optionalValue(value: unknown): value is number | undefined {
  return value === undefined || (typeof value === "number" && Number.isFinite(value));
}

function parseFact(body: Record<string, unknown>) {
  const { subject, name, version, expiresAt, causeId, value } = body;
  const allowed = ["cwd", "agentId", "subject", "name", "version", "expiresAt", "causeId", "value"];
  if (Object.keys(body).some(key => !allowed.includes(key))) return;
  if (!label(subject) || !label(name) || !validVersion(version)) return;
  if (expiresAt !== undefined && !validDeadline(expiresAt)) return;
  if (causeId !== undefined && !label(causeId)) return;
  if (!optionalValue(value)) return;
  return { subject, name, version, expiresAt, causeId, value };
}

/** 只接收已发生的事实。调用方不能借信号注入指令、项目内容或审批。 */
export function signalRequest(method: string, body: Record<string, unknown>) {
  const fact = method === "POST" && parseFact(body);
  if (!fact) return jsonError("信号标识、版本或内容无效", 400);
  let scope;
  try { scope = stream(body, fact.subject); } catch { return jsonError("信号超出项目范围", 403); }
  if (!scope) return jsonError("信号项目无效", 400);
  const saved = receiveSignal(getTaskContext().store.checkpoints, scope, fact);
  if (!saved) return jsonError("同一版本的信号内容不能改变", 409);
  if (saved.status === "received" && !saved.duplicate) notifyWaiters(scope);
  return json(saved);
}
