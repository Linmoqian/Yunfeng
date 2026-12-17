// 限制本机运行时管理和显式派工请求的来源，复用原任务路由。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import { json, jsonError, type RouteResult } from "../routes.js";
import { controlBlock } from "../runtime/storage/control.js";
import { currentGeneration } from "../runtime/storage/owner.js";
import { watchedDirectories } from "../runtime/directory-watch.js";
import { reserveCommand, settleCommand } from "../runtime/storage/command.js";
import { previewMigration } from "../runtime/storage/legacy.js";
import { getTaskContext } from "./task-context.js";
import { getYunfengDataDir } from "./task-store.js";
import { handleTaskCreate, handleTaskPatch } from "./task-routes.js";

/** 命令行和进程内请求可省略 Origin，浏览器只接受本机前端。 */
export function acceptsLocalOrigin(origin: string | undefined): boolean {
  return origin === undefined || /^(?:https?|tauri):\/\/(?:localhost|127\.0\.0\.1|tauri\.localhost|\[::1\])(?::\d+)?$/.test(origin);
}

/** 任务创建与后续写操作使用同一来源检查。 */
export function submitTask(body: Record<string, unknown>, origin?: string, signed = false) {
  if (!acceptsLocalOrigin(origin)) return jsonError("禁止跨站创建任务", 403);
  const assignment = body?.assignment;
  if (!signed && assignment && typeof assignment === "object" && "target" in assignment) {
    return json({ error: { code: "service_auth_required", message: "原件写入需要已验证的本机用户服务" } }, 403);
  }
  return handleTaskCreate(body);
}

function blockedByControl(id: string, scope: string, input: Record<string, unknown>) {
  const allowed = ["abort", "archive", "complete", "getQueue", "pauseWorkflow", "disableWorkflow"];
  if (scope === "command" && allowed.includes(String(input.type))) return;
  if (scope.startsWith("approval:") && input.decision === "reject") return;
  const { store } = getTaskContext();
  const task = store.get(id);
  if (task && controlBlock(store.checkpoints, task)) {
    return json({ error: { code: "control_held", message: "任务受本机控制，请先核对停止状态", retryable: false } }, 409);
  }
}

/** 新客户端可以附带读取时的服务代次，旧连接不能把过期写入带到新进程。 */
export function guardedWrite(
  action: typeof handleTaskPatch,
  id: string, body: Record<string, unknown>, origin?: string, scope = action === handleTaskPatch ? "patch" : "command",
) {
  if (!acceptsLocalOrigin(origin)) return jsonError("禁止跨站提交任务操作", 403);
  const { expectedGeneration, idempotencyKey, ...input } = body;
  if (expectedGeneration !== undefined && expectedGeneration !== currentGeneration()) {
    return json({ error: { code: "stale_generation", message: "服务已换代，请刷新任务后核对", retryable: false } }, 409);
  }
  const held = blockedByControl(id, scope, input);
  if (held) return held;
  if (idempotencyKey === undefined) return action(id, input);
  if (typeof idempotencyKey !== "string" || !/^[a-zA-Z0-9_.:-]{1,128}$/.test(idempotencyKey)) return jsonError("无效请求标识", 400);
  return keyedWrite(action, id, input, idempotencyKey, scope);
}

async function keyedWrite(action: typeof handleTaskPatch, id: string, input: Record<string, unknown>, key: string, scope: string) {
  const { store } = getTaskContext();
  if (!store.get(id)?.runtime) return jsonError("需要可恢复任务", 409);
  const reservation = reserveCommand(store.checkpoints, id, key, { scope, input });
  if (!reservation) return json({ error: { code: "idempotency_conflict", message: "请求标识已绑定其他内容", retryable: false } }, 409);
  const { duplicate, activity } = reservation;
  if (duplicate) return repeatCommand(activity);
  let result: RouteResult;
  try { result = await action(id, input); }
  catch (error) {
    settleCommand(store.checkpoints, id, activity, "unknown");
    throw error;
  }
  settleCommand(store.checkpoints, id, activity, result.status < 400 ? "succeeded" : "failed");
  const payload = result.body;
  if (payload && typeof payload === "object") return { ...result, body: { ...payload, activityId: activity.activityId } };
  return result;
}

function repeatCommand({ activityId, status }: import("../runtime/activity.js").Activity) {
  if (status === "succeeded") return json({ ok: true, duplicate: true, activityId });
  if (status === "running") return json({ pending: true, duplicate: true, activityId }, 202);
  return json({ activityId, error: { code: "command_" + status, message: "请核对原命令状态", retryable: false } }, 409);
}

function runtimeRead(path: string) {
  const tasks = getTaskContext().store.findAll();
  if (path === "/runtime/migration") {
    const registered = tasks.filter(task => task.runtime).map(task => task.id);
    return json(previewMigration(getYunfengDataDir(), new Set(registered)));
  }
  if (path === "/runtime/metrics") {
    const { heapUsed, rss } = process.memoryUsage();
    const waits = tasks.filter(task => task.workflow?.armed && !task.workflow.paused).length;
    const active = tasks.filter(task => task.runtime?.actual === "running").length;
    const modelAttempts = tasks.reduce((sum, task) => sum + (task.autonomy?.modelActivities?.length ?? 0), 0);
    return json({ waits, active, modelAttempts, heapUsed, rss, watchedDirectories: watchedDirectories() });
  }
  return jsonError("Not found", 404);
}

/** 所有运行时读写共用本机来源检查，路由按需装入。 */
export async function runtimeRequest(
  method: string, path: string, origin: string | undefined, read: () => Promise<Record<string, unknown>>, signed = false,
) {
  if (!acceptsLocalOrigin(origin)) return jsonError("禁止跨站访问运行时", 403);
  if (method === "POST") {
    if (path === "/runtime/branches") {
      const { branchRequest } = await import("./runtime-branches.js");
      return branchRequest(await read());
    }
    if (path === "/runtime/goals") {
      const { goalRequest } = await import("./runtime-goals.js");
      return goalRequest(await read());
    }
    if (path === "/runtime/control") {
      const { controlRequest } = await import("./runtime-control.js");
      return controlRequest(await read());
    }
    if (path === "/runtime/authority") {
      const { authorityRequest } = await import("./runtime-authority.js");
      return authorityRequest(await read());
    }
    if (path === "/runtime/team") {
      const { teamRequest } = await import("./runtime-team.js");
      return teamRequest(await read(), signed);
    }
    if (path === "/runtime/skills") {
      const { skillsRequest } = await import("./runtime-skills.js");
      return skillsRequest(await read());
    }
  }
  return dispatchRuntime(method, path, method === "POST" ? read : () => ({}));
}

async function dispatchRuntime(
  method: string, path: string, input: () => Record<string, unknown> | Promise<Record<string, unknown>>,
) {
  if (path === "/runtime/memory") {
    const { memoryRequest } = await import("./runtime-memory.js");
    return memoryRequest(method, await input());
  }
  const budget = path.match(/^\/runtime\/(?:tasks\/([^/]+)\/)?budget$/);
  if (budget) {
    const { budgetRequest } = await import("./runtime-budget.js");
    return budgetRequest(method, budget[1] && decodeURIComponent(budget[1]), await input());
  }
  if (path === "/runtime/signals") {
    const { signalRequest } = await import("./runtime-signals.js");
    return signalRequest(method, await input());
  }
  if (path === "/runtime/agents") {
    const { profilesRequest } = await import("./runtime-profiles.js");
    return profilesRequest(method, await input());
  }
  const delivery = path.match(/^\/runtime\/tasks\/([^/]+)\/deliveries$/);
  if (delivery) {
    const { deliveryRequest } = await import("./runtime-delivery.js");
    return deliveryRequest(method, decodeURIComponent(delivery[1]), await input());
  }
  return method === "GET" ? runtimeRead(path) : jsonError("Not found", 404);
}
