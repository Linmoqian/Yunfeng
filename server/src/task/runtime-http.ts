// 限制本机运行时管理和显式派工请求的来源，复用原任务路由。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import { json, jsonError, type RouteResult } from "../routes.js";
import { currentGeneration } from "../runtime/storage/owner.js";
import { reserveCommand, settleCommand } from "../runtime/storage/command.js";
import { previewMigration } from "../runtime/storage/legacy.js";
import { getTaskContext } from "./task-context.js";
import { getYunfengDataDir } from "./task-store.js";
import { handleTaskCreate, handleTaskPatch } from "./task-routes.js";

/** 命令行和进程内请求可省略 Origin，浏览器只接受本机前端。 */
export function acceptsLocalOrigin(origin: string | undefined): boolean {
  return origin === undefined || /^(?:https?|tauri):\/\/(?:localhost|127\.0\.0\.1|tauri\.localhost|\[::1\])(?::\d+)?$/.test(origin);
}

/** 正式派工额外执行来源检查，保留原有任务创建协议。 */
export function submitTask(body: Record<string, unknown>, origin?: string) {
  if ((body.assignment !== undefined || body.agentId !== undefined) && !acceptsLocalOrigin(origin)) return jsonError("禁止跨站操作主体", 403);
  return handleTaskCreate(body);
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

/** 仅允许本机来源预览旧版本或确认本地消费者的待办。 */
export async function runtimeRequest(
  method: string, path: string, origin: string | undefined, read: () => Promise<Record<string, unknown>>,
) {
  if (!acceptsLocalOrigin(origin)) return jsonError("禁止跨站访问运行时", 403);
  if (path === "/runtime/agents") {
    const { profilesRequest } = await import("./runtime-profiles.js");
    return profilesRequest(method, method === "POST" ? await read() : {});
  }
  const delivery = path.match(/^\/runtime\/tasks\/([^/]+)\/deliveries$/);
  if (delivery) {
    const { deliveryRequest } = await import("./runtime-delivery.js");
    return deliveryRequest(method, decodeURIComponent(delivery[1]), method === "POST" ? await read() : {});
  }
  if (method === "GET" && path === "/runtime/migration") {
    const registered = getTaskContext().store.findAll().filter(task => task.runtime).map(task => task.id);
    return json(previewMigration(getYunfengDataDir(), new Set(registered)));
  }
  return jsonError("Not found", 404);
}
