// 校验本机主体的登记请求，只向前端返回公开档案。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import { realpathSync, statSync } from "node:fs";
import { isAbsolute } from "node:path";
import { json, type RouteResult } from "../routes.js";
import { newProfile, publicProfile } from "../runtime/profiles.js";
import { listProfiles, registeredAgent, registerProfile } from "../runtime/storage/profiles.js";
import { getTaskContext } from "./task-context.js";

function projectOf(value: unknown) {
  if (typeof value !== "string" || !isAbsolute(value)) return;
  try {
    const project = realpathSync.native(value);
    if (statSync(project).isDirectory()) return project;
  } catch {
    return;
  }
}

function withinTaskScope(body: Record<string, unknown>, agentId: unknown) {
  if (typeof agentId !== "string") return false;
  const allowed = ["agentId", "cwd", "mode", "message", "model", "allowedTools", "workflow"];
  if (body.mode === "research") allowed.push("skills", "decisionModel", "decisionBudget", "permissions", "maxCycles", "budget");
  if (Object.keys(body).some(key => !allowed.includes(key))) return false;
  if (agentId === "local") return true;
  const project = projectOf(body.cwd);
  return !!project && registeredAgent(getTaskContext().store.checkpoints, agentId, project);
}

/** 任务开始前验证选择的主体。没有选择时保留旧调用的本机身份。 */
export function validateTaskAgent(body: Record<string, unknown>): RouteResult | undefined {
  const { agentId } = body;
  if (agentId !== undefined && !withinTaskScope(body, agentId)) {
    return json({ error: { code: "agent_scope_denied", message: "当前项目无法使用此主体", retryable: false } }, 403);
  }
}

/** 由运行时路由统一校验本机来源。 */
export function profilesRequest(method: string, body: Record<string, unknown>): RouteResult {
  const { checkpoints } = getTaskContext().store;
  if (method === "GET") {
    const agents = listProfiles(checkpoints).map(publicProfile);
    return json({ defaultAgentId: "local", agents, total: agents.length });
  }
  const name = typeof body?.name === "string" ? body.name.trim() : "";
  const project = projectOf(body?.cwd);
  const profile = newProfile(name, body?.declarations, body?.memberships);
  const fields = ["name", "cwd", "declarations", "memberships"];
  if (method !== "POST" || !name || !project || !profile || Object.keys(body).some(key => !fields.includes(key))) {
    return json({ error: { code: "invalid_profile", message: "请提供主体名称和有效项目", retryable: false } }, 400);
  }
  return json({ agent: publicProfile(registerProfile(checkpoints, project, profile)) });
}
