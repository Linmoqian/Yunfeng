// 限制本机运行时管理和显式派工请求的来源，复用原任务路由。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import { json, jsonError, type RouteResult } from "../routes.js";
import { currentGeneration } from "../runtime/storage/owner.js";
import { previewMigration } from "../runtime/storage/legacy.js";
import { getTaskContext } from "./task-context.js";
import { getYunfengDataDir } from "./task-store.js";
import { handleTaskCreate } from "./task-routes.js";

/** 命令行和进程内请求可省略 Origin，浏览器只接受本机前端。 */
export function acceptsLocalOrigin(origin: string | undefined): boolean {
  return origin === undefined || /^(?:https?|tauri):\/\/(?:localhost|127\.0\.0\.1|tauri\.localhost|\[::1\])(?::\d+)?$/.test(origin);
}

/** 正式派工额外执行来源检查，保留原有任务创建协议。 */
export function submitTask(body: Record<string, unknown>, origin?: string) {
  if (body.assignment !== undefined && !acceptsLocalOrigin(origin)) return jsonError("禁止跨站派工", 403);
  return handleTaskCreate(body);
}

/** 新客户端可以附带读取时的服务代次，旧连接不能把过期写入带到新进程。 */
export function guardedWrite(
  action: (id: string, body: Record<string, unknown>) => Promise<RouteResult>,
  id: string, body: Record<string, unknown>,
) {
  const { expectedGeneration, ...input } = body;
  if (expectedGeneration !== undefined && expectedGeneration !== currentGeneration()) {
    return json({ error: { code: "stale_generation", message: "服务已换代，请刷新任务后核对", retryable: false } }, 409);
  }
  return action(id, input);
}

/** 仅接受本机的只读版本预览。 */
export function runtimeRequest(method: string, path: string, origin?: string) {
  if (!acceptsLocalOrigin(origin)) return jsonError("禁止跨站访问运行时", 403);
  if (method === "GET" && path === "/runtime/migration") {
    const registered = getTaskContext().store.findAll().filter(task => task.runtime).map(task => task.id);
    return json(previewMigration(getYunfengDataDir(), new Set(registered)));
  }
  return jsonError("Not found", 404);
}
